"""User decisions and grouped ledger evidence for category budgets."""

from calendar import monthrange
from datetime import date
from decimal import Decimal

from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from finlytics.db.models import Category, CategoryBudget, Notification, Transaction, User
from finlytics.db.queries._filters import _apply_filters
from finlytics.db.queries.summaries import _category_expenses


def month_end(month: date) -> date:
    return month.replace(day=monthrange(month.year, month.month)[1])


async def owner(db: AsyncSession, user_id: int, *, lock: bool = False) -> User:
    # The first limit/alert has no row of its own to lock yet.
    return await db.get_one(
        User, user_id, with_for_update={"key_share": True} if lock else None, populate_existing=True,
    )


async def limits(
    db: AsyncSession, user_id: int, month: date,
) -> list[tuple[CategoryBudget, Category]]:
    rows = await db.execute(
        select(CategoryBudget, Category)
        .join(Category)
        .where(CategoryBudget.user_id == user_id, CategoryBudget.month == month)
        .order_by(CategoryBudget.currency, CategoryBudget.category_id)
    )
    return [(budget, category) for budget, category in rows]


async def activity(db: AsyncSession, through: date) -> list[tuple[str, int, date, date]]:
    """Observed date bounds per currency, account and calendar month, including income."""
    day = Transaction.transaction_date
    currency = func.upper(Transaction.currency)
    stmt = _apply_filters(
        select(currency, Transaction.account_id, func.min(day), func.max(day))
        .group_by(currency, Transaction.account_id, func.extract("year", day), func.extract("month", day)),
        to_date=through,
    )
    return [(code, account, first, last) for code, account, first, last in await db.execute(stmt)]


async def spending(
    db: AsyncSession, months: set[date],
) -> dict[tuple[str, date, int], Decimal]:
    if not months:
        return {}
    day = Transaction.transaction_date
    currency = func.upper(Transaction.currency)
    year, number = func.extract("year", day), func.extract("month", day)
    stmt = _apply_filters(
        _category_expenses()
        .add_columns(currency.label("currency"), year.label("year"), number.label("month"))
        .group_by(currency, year, number)
        .where(or_(*(day.between(start, month_end(start)) for start in months))),
        view="spending",
    )
    return {
        (row.currency, date(int(row.year), int(row.month), 1), row.category_id): row.amount
        for row in await db.execute(stmt)
    }


def alert_prefix(month: date, category_id: int | None = None) -> str:
    prefix = f"budget:{month:%Y-%m}:"
    return prefix if category_id is None else f"{prefix}{category_id}:"


async def alert_history(db: AsyncSession, user_id: int, month: date) -> dict[str, bool]:
    """Keep resolved and dismissed thresholds in the history, too."""
    rows = await db.execute(select(
        Notification.dedup_key, Notification.resolved_at.is_not(None),
    ).where(
        Notification.user_id == user_id,
        Notification.source == "budget",
        Notification.dedup_key.startswith(alert_prefix(month)),
    ))
    return {key: resolved for key, resolved in rows}


async def resolve_alerts(db: AsyncSession, user_id: int, *, budget: CategoryBudget | None = None) -> None:
    stmt = update(Notification).where(
        Notification.user_id == user_id,
        Notification.source == "budget",
        Notification.resolved_at.is_(None),
    )
    if budget is not None:
        stmt = stmt.where(Notification.dedup_key.startswith(alert_prefix(budget.month, budget.category_id)))
    await db.execute(stmt.values(resolved_at=func.now(), updated_at=func.now()))
