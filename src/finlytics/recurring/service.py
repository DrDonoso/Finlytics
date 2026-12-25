"""The same live payment matches feed the calendar and both notification sources."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Literal

from sqlalchemy.ext.asyncio import AsyncSession

from finlytics.db.models import RecurringPayment
from finlytics.db.queries import recurring as queries
from finlytics.mortgage.schedule import add_months
from finlytics.recurring.engine import (
    POSTING_WINDOW,
    History,
    Increase,
    Pattern,
    Suggestion,
    current_price,
    discover,
    reconcile,
)

type Source = Literal["renewal", "price_increase"]


def pattern_of(row: RecurringPayment) -> Pattern:
    return Pattern(
        row.account_id, row.currency, row.match_text, row.interval_months, row.anchor_date,
    )


def matches_decision(pattern: Pattern, row: RecurringPayment) -> bool:
    return pattern.key == row.pattern_key or pattern.overlaps(pattern_of(row))


async def suggestions(
    db: AsyncSession, rows: list[RecurringPayment], today: date,
) -> list[Suggestion]:
    charges = await queries.debits(db, since=add_months(today, -36), through=today)
    reviewed = reconcile({row.id: pattern_of(row) for row in rows}, charges, {}) if rows else {}
    used = {charge["id"] for history in reviewed.values() for charge in history.values()}
    return [
        item for item in discover(charges)
        if not any(matches_decision(item.pattern, row) for row in rows)
        and not any(charge["id"] in used for charge in item.history.values())
    ]


async def _histories(
    db: AsyncSession, rows: list[RecurringPayment], today: date, *, since: date | None = None,
) -> dict[int, History]:
    charges = await queries.debits(
        db, through=today, since=since, accounts={row.account_id for row in rows},
    )
    return reconcile(
        {row.id: pattern_of(row) for row in rows},
        charges,
        {row.id: row.inactive_on for row in rows if row.inactive_on is not None},
    )


def _price(row: RecurringPayment, history: History) -> tuple[Decimal, Increase | None]:
    return current_price(
        history, amount=row.amount, variable=row.variable,
        interval=row.interval_months, reviewed=row.reviewed_through,
    )


async def review_price(
    db: AsyncSession, row: RecurringPayment, rows: list[RecurringPayment], today: date,
    *, edited_amount: Decimal | None = None, resuming: bool = False,
) -> None:
    related = [
        other for other in rows
        if other.account_id == row.account_id and other.status != "dismissed"
    ]
    history = (await _histories(db, related, today))[row.id]
    if edited_amount is not None:
        # Editing a name or reminder must not erase an observed increase. The
        # editor shows the current fixed price, not the original baseline.
        previous = row.amount if row.variable else _price(row, history)[0]
        if edited_amount == previous:
            return
        row.amount = edited_amount
    through = max(history, default=today - timedelta(days=1))
    if resuming:
        if not row.variable:
            row.amount, _ = _price(row, history)
        through = max(through, today - timedelta(days=1))
    row.reviewed_through = through


@dataclass(frozen=True)
class Snapshot:
    payment: RecurringPayment
    history: History
    price: Decimal
    increase: Increase | None
    next_date: date | None

    @property
    def annual_cost(self) -> Decimal:
        return self.price * (12 // self.payment.interval_months)


async def snapshots(
    db: AsyncSession, user_id: int, today: date, *, source: Source | None = None,
) -> list[Snapshot]:
    rows = [
        row for row in await queries.decisions(db, user_id, lock=source is not None)
        if row.status != "dismissed"
    ]
    selected = rows
    since = None
    if source is not None:
        selected = [
            row for row in rows if row.status == "active"
            and (row.reminder_days is not None if source == "renewal" else not row.variable)
        ]
        if not selected:
            return []
        # A reminder only needs to know about early payments. Price comparisons start
        # at the reviewed price. Neither background check performs discovery.
        start = today if source == "renewal" else min(
            row.reviewed_through or row.anchor_date for row in selected
        )
        since = start - timedelta(days=POSTING_WINDOW)
        accounts = {row.account_id for row in selected}
        rows = [row for row in rows if row.account_id in accounts]
    if not rows:
        return []
    histories = await _histories(db, rows, today, since=since)
    result = []
    for row in selected:
        history = histories[row.id]
        price, increase = _price(row, history)
        active = row.status == "active"
        upcoming = pattern_of(row).next_due(today, history) if active else None
        result.append(Snapshot(row, history, price, increase if active else None, upcoming))
    return result
