"""Internal transfer proposals and decisions over the single-owner ledger."""

from __future__ import annotations

import re
from datetime import date
from typing import Literal

from sqlalchemy import ColumnElement, and_, case, delete, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from finlytics.contracts import TransferStatus
from finlytics.db.models import Account, Transaction, TransferPair, User
from finlytics.db.queries._filters import _apply_filters, confirmed_transfer_ids
from finlytics.db.queries.types import TransferLegRow, TransferRow
from finlytics.extraction.redaction import redact_pii

MAX_DAYS = 5
ACCOUNT_TYPES = ("bank", "checking", "savings")


class TransferConflict(Exception):
    """The pair is stale or a transaction is already linked."""


async def lock_ledger(db: AsyncSession) -> None:
    # Two concurrent imports cannot see each other's uncommitted rows. Take the
    # owner's lock before the matching statement acquires its READ COMMITTED snapshot.
    await db.scalar(select(User.id).order_by(User.id).limit(1).with_for_update(key_share=True))


def _available() -> ColumnElement[bool]:
    return and_(
        TransferPair.debit_id.not_in(confirmed_transfer_ids()),
        TransferPair.credit_id.not_in(confirmed_transfer_ids()),
    )


def _reviewable() -> ColumnElement[bool]:
    return and_(TransferPair.status == "pending", _available())


async def pending_summary(db: AsyncSession) -> tuple[int, int | None]:
    count, newest = (await db.execute(
        select(func.count(), func.max(TransferPair.id)).where(_reviewable())
    )).one()
    return count, newest


def _candidates(anchor: ColumnElement[bool]):
    other = aliased(Transaction)
    accounts = select(Account.id).where(Account.type.in_(ACCOUNT_TYPES))
    debit = Transaction.amount < 0
    day = Transaction.transaction_date
    return (
        select(
            case((debit, Transaction.id), else_=other.id).label("debit_id"),
            case((debit, other.id), else_=Transaction.id).label("credit_id"),
        )
        .select_from(Transaction)
        .join(other, and_(
            other.account_id != Transaction.account_id,
            other.amount == -Transaction.amount,
            func.upper(other.currency) == func.upper(Transaction.currency),
            other.transaction_date.between(day - MAX_DAYS, day + MAX_DAYS),
        ))
        .where(
            anchor, Transaction.is_system.is_(False), other.is_system.is_(False),
            Transaction.amount != 0, Transaction.account_id.in_(accounts), other.account_id.in_(accounts),
        )
    )


async def _propose(db: AsyncSession, anchor: ColumnElement[bool]) -> None:
    # Keep competing pairs even when hidden by a confirmation, so undo or
    # deleting the confirmed counterpart immediately restores the alternatives.
    await db.execute(
        insert(TransferPair)
        .from_select(["debit_id", "credit_id"], _candidates(anchor))
        .on_conflict_do_nothing(index_elements=["debit_id", "credit_id"])
    )


async def propose_import(db: AsyncSession, import_run_id: int) -> int:
    await lock_ledger(db)
    anchor = Transaction.import_run_id == import_run_id
    await _propose(db, anchor)
    new_ids = select(Transaction.id).where(anchor)
    return (await db.execute(
        select(func.count()).select_from(TransferPair).where(
            or_(TransferPair.debit_id.in_(new_ids), TransferPair.credit_id.in_(new_ids)),
            _reviewable(),
        )
    )).scalar_one()


async def refresh_amount(db: AsyncSession, transaction_id: int) -> None:
    affected = or_(TransferPair.debit_id == transaction_id, TransferPair.credit_id == transaction_id)
    if await db.scalar(select(TransferPair.id).where(affected, TransferPair.status == "confirmed")):
        raise TransferConflict("Unlink this transfer before changing its amount.")
    await db.execute(delete(TransferPair).where(affected))
    await _propose(db, Transaction.id == transaction_id)


async def statuses(db: AsyncSession, ids: list[int]) -> dict[int, TransferStatus]:
    if not ids:
        return {}
    rows = await db.scalars(select(TransferPair).where(
        or_(TransferPair.debit_id.in_(ids), TransferPair.credit_id.in_(ids)),
        or_(TransferPair.status != "pending", _available()),
    ))
    result: dict[int, TransferStatus] = {}
    priority = {"confirmed": 3, "pending": 2, "rejected": 1}
    for pair in rows:
        for ident in (pair.debit_id, pair.credit_id):
            if ident not in result or priority[pair.status] > priority[result[ident]]:
                result[ident] = pair.status
    return result


def _leg(tx: Transaction, account: Account) -> TransferLegRow:
    return {
        "transaction_id": tx.id, "account": redact_pii(account.name),
        "transaction_date": tx.transaction_date, "amount": float(tx.amount),
        "currency": tx.currency.upper(),
        "description": redact_pii(" · ".join(filter(None, (tx.description, tx.detail)))),
    }


def _mentions(tx: Transaction, account: Account) -> bool:
    memo = f"{tx.description} {tx.detail or ''}".casefold()
    if account.name and re.search(rf"(?<!\w){re.escape(account.name.casefold())}(?!\w)", memo):
        return True
    if not account.account_number:
        return False
    number = "".join(account.account_number.upper().split())
    compact = "".join(memo.upper().split())
    return bool(number) and (number in compact or redact_pii(number) in compact)


async def list_pairs(
    db: AsyncSession, status: TransferStatus, *, transaction_id: int | None, limit: int, offset: int,
    from_date: date | None = None, to_date: date | None = None, account_id: int | None = None,
    category_id: int | None = None, flow: Literal["expense", "income"] | None = None,
    tags: list[str] | None = None, merchant: str | None = None,
) -> tuple[list[TransferRow], int]:
    debit, credit = aliased(Transaction), aliased(Transaction)
    source, destination = aliased(Account), aliased(Account)
    matches = select(
        TransferPair.id,
        TransferPair.debit_id,
        TransferPair.credit_id,
        func.count().over(partition_by=TransferPair.debit_id).label("debit_count"),
        func.count().over(partition_by=TransferPair.credit_id).label("credit_count"),
    ).where(_reviewable() if status == "pending" else TransferPair.status == status)
    # Count competitors before narrowing the review to one transaction or page.
    pairs = matches.subquery()
    stmt = (
        select(pairs, debit, credit, source, destination)
        .join(debit, debit.id == pairs.c.debit_id)
        .join(credit, credit.id == pairs.c.credit_id)
        .join(source, source.id == debit.account_id)
        .join(destination, destination.id == credit.account_id)
    )
    if transaction_id is not None:
        stmt = stmt.where(or_(debit.id == transaction_id, credit.id == transaction_id))
    if any((from_date, to_date, account_id, category_id, flow, tags, merchant)):
        # If one leg contributed to the count, show both, even across a month boundary.
        in_scope = _apply_filters(
            select(Transaction.id), from_date=from_date, to_date=to_date, account_id=account_id,
            category_id=category_id, flow=flow, tags=tags, merchant=merchant,
        )
        stmt = stmt.where(or_(debit.id.in_(in_scope), credit.id.in_(in_scope)))
    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar_one()
    rows = await db.execute(stmt.order_by(
        debit.transaction_date.desc(), debit.id.desc(), credit.transaction_date, credit.id,
    ).limit(limit).offset(offset))
    items: list[TransferRow] = [
        {
            "id": ident, "status": status, "debit": _leg(outgoing, sender), "credit": _leg(incoming, receiver),
            "days_apart": abs((incoming.transaction_date - outgoing.transaction_date).days),
            "account_reference": _mentions(outgoing, receiver) or _mentions(incoming, sender),
            "competing": status == "pending" and (out_count > 1 or in_count > 1),
        }
        for ident, _, _, out_count, in_count, outgoing, incoming, sender, receiver in rows
    ]
    return items, total


async def available(db: AsyncSession, pair: TransferPair) -> bool:
    matches = _candidates(Transaction.id == pair.debit_id).subquery()
    valid = await db.scalar(select(TransferPair.id).join(
        matches, and_(TransferPair.debit_id == matches.c.debit_id,
                      TransferPair.credit_id == matches.c.credit_id),
    ).where(TransferPair.id == pair.id, _available()))
    return valid is not None


async def decide(
    db: AsyncSession, ident: int, expected: TransferStatus, status: TransferStatus,
) -> bool:
    async with db.begin():
        await lock_ledger(db)
        pair = await db.get(TransferPair, ident, with_for_update=True)
        if pair is None:
            return False
        if pair.status != expected:
            raise TransferConflict("The transfer changed. Review its current status.")
        if expected == status or (expected != "pending" and status != "pending"):
            raise TransferConflict("Undo the current decision before making another one.")
        if expected == "pending" and not await available(db, pair):
            raise TransferConflict("This match is no longer available.")
        pair.status = status
    return True
