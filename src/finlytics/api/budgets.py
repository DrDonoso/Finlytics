"""Monthly category limits and read-only proposals from the shared ledger."""

from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path
from pydantic import StringConstraints
from sqlalchemy.ext.asyncio import AsyncSession

from finlytics import budgets
from finlytics.api.deps import get_current_user, get_db
from finlytics.api.schemas import (
    BudgetAlerts,
    BudgetCategoryOut,
    BudgetGroupOut,
    BudgetLimitIn,
    BudgetMonthOut,
    BudgetOverviewOut,
    BudgetSaved,
    BudgetSuggestionOut,
)
from finlytics.clock import today as local_today
from finlytics.db.models import Category, CategoryBudget, User
from finlytics.db.queries import budgets as queries

router = APIRouter(prefix="/budgets", tags=["budgets"])
Month = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{3}-(0[1-9]|1[0-2])$")]
CategoryId = Annotated[int, Path(gt=0, le=2_147_483_647)]


def _group(
    currency: str, rows: list[budgets.Progress], history: budgets.History, month: date, today: date,
) -> BudgetGroupOut:
    dates = history.months.get(month, {}).values()
    total = sum((row.budget.amount for row in rows), Decimal(0))
    spent = sum((row.spent for row in rows), Decimal(0))
    return BudgetGroupOut(
        currency=currency, limit=float(total),
        spent=float(spent) if dates else None,
        remaining=float(total - spent) if dates else None,
        first_date=min((first for first, _ in dates), default=None),
        last_date=max((last for _, last in dates), default=None),
        latest_date=max(history.last.values(), default=None),
        complete=history.complete(month, today), missing_accounts=history.missing(month),
        categories=[
            BudgetCategoryOut(
                category_id=row.category.id, limit=float(row.budget.amount),
                spent=float(row.spent) if dates else None,
                used_pct=float(row.used_pct) if dates else None,
                remaining=float(row.budget.amount - row.spent) if dates else None,
                status=row.status if dates else "unknown",
            )
            for row in rows
        ],
    )


@router.get("")
async def overview(
    month: Month | None = None, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
) -> BudgetOverviewOut:
    today = local_today()
    start = date.fromisoformat(f"{month}-01") if month else today.replace(day=1)
    grouped: dict[str, list[budgets.Progress]] = defaultdict(list)
    for row in await budgets.actuals(db, user.id, start):
        grouped[row.budget.currency].append(row)
    histories = await budgets.histories(db, max(today, queries.month_end(start))) if grouped else {}
    return BudgetOverviewOut(
        month=f"{start:%Y-%m}", alerts_enabled=(await queries.owner(db, user.id)).budget_alerts_enabled,
        groups=[
            _group(code, rows, histories.get(code, budgets.History()), start, today)
            for code, rows in grouped.items()
        ],
    )


@router.get("/suggestions")
async def suggestions(
    month: Month | None = None, db: AsyncSession = Depends(get_db),
) -> list[BudgetSuggestionOut]:
    today = local_today()
    start = date.fromisoformat(f"{month}-01") if month else today.replace(day=1)
    return [
        BudgetSuggestionOut(
            category_id=item.category_id, currency=item.currency, amount=float(item.amount),
            history=[
                BudgetMonthOut(month=f"{period:%Y-%m}", spent=float(amount))
                for period, amount in item.history.items()
            ],
            skipped_months=item.skipped_months,
        )
        for item in await budgets.suggestions(db, start, today)
    ]


@router.put("/alerts")
async def set_alerts(
    body: BudgetAlerts, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
) -> BudgetAlerts:
    async with db.begin():
        owner = await queries.owner(db, user.id, lock=True)
        owner.budget_alerts_enabled = body.enabled
        if not body.enabled:
            await queries.resolve_alerts(db, user.id)
    return body


@router.put("/{month}/{category_id}")
async def set_limit(
    month: Month, category_id: CategoryId, body: BudgetLimitIn,
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
) -> BudgetSaved:
    start = date.fromisoformat(f"{month}-01")
    async with db.begin():
        await queries.owner(db, user.id, lock=True)
        if await db.get(Category, category_id) is None:
            raise HTTPException(status_code=404, detail="Category not found.")
        row = await db.get(CategoryBudget, (user.id, start, category_id))
        if row is None:
            row = CategoryBudget(user_id=user.id, month=start, category_id=category_id)
            db.add(row)
        row.amount = body.amount
        row.currency = body.currency
    return BudgetSaved(category_id=category_id)


@router.delete("/{month}/{category_id}")
async def remove_limit(
    month: Month, category_id: CategoryId,
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
) -> BudgetSaved:
    async with db.begin():
        await queries.owner(db, user.id, lock=True)
        row = await db.get(CategoryBudget, (user.id, date.fromisoformat(f"{month}-01"), category_id))
        if row is None:
            raise HTTPException(status_code=404, detail="Budget not found.")
        await queries.resolve_alerts(db, user.id, budget=row)
        await db.delete(row)
    return BudgetSaved(category_id=category_id)
