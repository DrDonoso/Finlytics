"""Recurring payment decisions and read-only forecasts over the ledger."""

from __future__ import annotations

from collections import defaultdict
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from finlytics.api.deps import get_current_user, get_db
from finlytics.api.schemas import (
    PriceIncreaseOut,
    RecurringChargeOut,
    RecurringCreate,
    RecurringDismiss,
    RecurringOverviewOut,
    RecurringPaymentOut,
    RecurringSaved,
    RecurringStatusIn,
    RecurringStoredTerms,
    RecurringSuggestionOut,
    RecurringTerms,
    RecurringTotalOut,
)
from finlytics.clock import today as local_today
from finlytics.db.models import Account, RecurringPayment, User
from finlytics.db.queries.recurring import decisions
from finlytics.recurring import service
from finlytics.recurring.engine import CENT, History, Pattern, Suggestion, variable_estimate

router = APIRouter(prefix="/recurring-payments", tags=["recurring-payments"])


def _history(history: History) -> list[RecurringChargeOut]:
    return [
        RecurringChargeOut(
            transaction_id=row["id"], charged_on=row["date"],
            description=" · ".join(filter(None, (row["description"], row["detail"]))),
            amount=float(row["amount"]),
        )
        for row in reversed(history.values())
    ]


@router.get("")
async def overview(
    month: date | None = None,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> RecurringOverviewOut:
    today = local_today()
    snapshots = await service.snapshots(db, user.id, today)
    first_due = min((s.next_date for s in snapshots if s.next_date), default=today)
    month = (month or first_due).replace(day=1)
    totals: dict[str, Decimal] = defaultdict(Decimal)
    series = []
    for snapshot in snapshots:
        row = snapshot.payment
        due = snapshot.next_date
        if due is not None:
            totals[row.currency] += snapshot.annual_cost
        change = snapshot.increase
        series.append(RecurringPaymentOut(
            **RecurringStoredTerms.model_validate(row, from_attributes=True).model_dump(),
            history=_history(snapshot.history),
            current_amount=float(snapshot.price),
            annual_cost=float(snapshot.annual_cost) if due else None,
            next_date=due, due_in_month=service.pattern_of(row).in_month(month, due) if due else None,
            increase=PriceIncreaseOut(
                previous=float(change.previous), current=float(change.current),
                annual_delta=float(change.annual_delta),
            ) if change else None,
        ))
    return RecurringOverviewOut(
        today=today, month=month, series=series,
        totals=[
            RecurringTotalOut(
                currency=currency, annual=float(annual),
                monthly=float((annual / 12).quantize(CENT, rounding=ROUND_HALF_UP)),
            )
            for currency, annual in sorted(totals.items())
        ],
    )


def _suggested_terms(item: Suggestion) -> RecurringTerms:
    pattern = item.pattern
    return RecurringTerms(
        name=pattern.match_text[:160], match_text=pattern.match_text,
        account_id=pattern.account_id, currency=pattern.currency, interval_months=pattern.interval,
        anchor_date=pattern.anchor, amount=float(variable_estimate(item.history)),
        variable=item.variable,
    )


@router.get("/suggestions")
async def get_suggestions(
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
) -> list[RecurringSuggestionOut]:
    today = local_today()
    rows = await decisions(db, user.id)
    return [
        RecurringSuggestionOut(
            **_suggested_terms(item).model_dump(), suggestion_key=item.review_key,
            history=_history(item.history), next_date=item.pattern.next_due(today, item.history),
        )
        for item in await service.suggestions(db, rows, today)
    ]


async def _review(
    db: AsyncSession, rows: list[RecurringPayment], key: str, today: date,
) -> Suggestion:
    for item in await service.suggestions(db, rows, today):
        if item.review_key == key:
            return item
    raise HTTPException(status_code=409, detail="Suggestion changed or already reviewed.")


def _existing(rows: list[RecurringPayment], ident: int) -> RecurringPayment:
    for row in rows:
        if row.id == ident and row.status != "dismissed":
            return row
    raise HTTPException(status_code=404, detail="Recurring payment not found.")


async def _save(
    db: AsyncSession, user_id: int, terms: RecurringTerms, *,
    ident: int | None = None, suggestion_key: str | None = None,
) -> RecurringSaved:
    today = local_today()
    async with db.begin():
        rows = await decisions(db, user_id, lock=True)
        row = _existing(rows, ident) if ident is not None else None
        if row and row.status == "ended":
            raise HTTPException(status_code=409, detail="This series has ended.")
        origin = None
        if suggestion_key is not None:
            origin = await _review(db, rows, suggestion_key, today)
        pattern = Pattern(
            terms.account_id, terms.currency, terms.match_text, terms.interval_months,
            terms.anchor_date,
        )
        if not pattern.party[2]:
            raise HTTPException(status_code=422, detail="Use a meaningful merchant or description.")
        if await db.get(Account, terms.account_id, with_for_update={"read": True}) is None:
            raise HTTPException(status_code=404, detail="Account not found.")
        for other in rows:
            if other is row or not service.matches_decision(pattern, other):
                continue
            if other.status == "dismissed" and row is None:
                row = other
            else:
                raise HTTPException(status_code=409, detail="This series already exists.")
        if row is None:
            row = RecurringPayment(
                user_id=user_id, pattern_key=origin.pattern.key if origin else pattern.key,
                status="active",
            )
            rows.append(row)
            db.add(row)
        amount = Decimal(str(terms.amount))
        new_pattern = (
            row.id is None or row.status == "dismissed"
            or row.variable != terms.variable or service.pattern_of(row) != pattern
        )
        if row.status == "dismissed":
            row.status = "active"
        row.account_id, row.currency = terms.account_id, terms.currency
        row.name, row.match_text = terms.name, terms.match_text
        row.interval_months, row.anchor_date = terms.interval_months, terms.anchor_date
        if new_pattern:
            row.amount = amount
        row.variable = terms.variable
        row.reminder_days = terms.reminder_days
        await db.flush()
        await service.review_price(db, row, rows, today, edited_amount=None if new_pattern else amount)
    return RecurringSaved(id=row.id)


@router.post("", status_code=201)
async def create_payment(
    body: RecurringCreate, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
) -> RecurringSaved:
    return await _save(db, user.id, body, suggestion_key=body.suggestion_key)


@router.post("/dismissals")
async def dismiss_suggestion(
    body: RecurringDismiss, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
) -> RecurringSaved:
    async with db.begin():
        rows = await decisions(db, user.id, lock=True)
        item = await _review(db, rows, body.suggestion_key, local_today())
        row = RecurringPayment(
            user_id=user.id, pattern_key=item.pattern.key, status="dismissed",
            **_suggested_terms(item).model_dump(),
        )
        db.add(row)
        await db.flush()
    return RecurringSaved(id=row.id)


@router.put("/{ident}")
async def edit_payment(
    ident: int, body: RecurringTerms,
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
) -> RecurringSaved:
    return await _save(db, user.id, body, ident=ident)


@router.patch("/{ident}/status")
async def change_status(
    ident: int, body: RecurringStatusIn,
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
) -> RecurringSaved:
    today = local_today()
    async with db.begin():
        rows = await decisions(db, user.id, lock=True)
        row = _existing(rows, ident)
        if row.status == "ended" or row.status == body.status:
            raise HTTPException(status_code=409, detail="Invalid recurring payment transition.")
        row.status = body.status
        if body.status == "active":
            row.inactive_on = None
            await service.review_price(db, row, rows, today, resuming=True)
        elif row.inactive_on is None:
            row.inactive_on = today
    return RecurringSaved(id=ident)
