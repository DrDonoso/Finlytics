"""Read personal decisions and eligible evidence from the shared ledger."""

from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from finlytics.db.models import RecurringPayment, Transaction, User
from finlytics.db.queries._filters import _apply_filters
from finlytics.db.queries.types import RecurringChargeRow


async def decisions(
    db: AsyncSession, user_id: int, *, lock: bool = False,
) -> list[RecurringPayment]:
    if lock:
        # Lock the owner, not just existing series: the first confirmation can race too.
        await db.scalar(select(User.id).where(User.id == user_id).with_for_update(key_share=True))
    rows = await db.scalars(
        select(RecurringPayment).where(RecurringPayment.user_id == user_id)
        .order_by(RecurringPayment.id)
    )
    return list(rows)


async def debits(
    db: AsyncSession, *, through: date, since: date | None = None,
    accounts: set[int] | None = None,
) -> list[RecurringChargeRow]:
    stmt = _apply_filters(
        select(
            Transaction.id, Transaction.account_id, Transaction.currency,
            Transaction.transaction_date, Transaction.amount, Transaction.merchant,
            Transaction.description, Transaction.detail,
        ),
        from_date=since, to_date=through, flow="expense",
    )
    if accounts is not None:
        stmt = stmt.where(Transaction.account_id.in_(accounts))
    rows = await db.execute(stmt)
    return [
        {
            "id": row.id, "account_id": row.account_id, "currency": row.currency.upper(),
            "date": row.transaction_date, "amount": -row.amount, "merchant": row.merchant,
            "description": row.description, "detail": row.detail,
        }
        for row in rows
    ]
