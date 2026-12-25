"""Monthly spending, statement coverage and proposed limits. No writes."""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

from sqlalchemy.ext.asyncio import AsyncSession

from finlytics.db.models import Category, CategoryBudget
from finlytics.db.queries import budgets as queries


@dataclass(frozen=True)
class Progress:
    budget: CategoryBudget
    category: Category
    spent: Decimal

    @property
    def used_pct(self) -> Decimal:
        return self.spent * 100 / self.budget.amount

    @property
    def status(self) -> Literal["under", "near", "reached", "over"]:
        if self.spent > self.budget.amount:
            return "over"
        if self.spent == self.budget.amount:
            return "reached"
        return "near" if self.used_pct > 80 else "under"


async def actuals(db: AsyncSession, user_id: int, month: date) -> list[Progress]:
    limits = await queries.limits(db, user_id, month)
    if not limits:
        return []
    spent = await queries.spending(db, {month})
    return [
        Progress(limit, category, spent.get((limit.currency, month, category.id), Decimal(0)))
        for limit, category in limits
    ]


@dataclass
class History:
    first: dict[int, date] = field(default_factory=dict)
    last: dict[int, date] = field(default_factory=dict)
    months: dict[date, dict[int, tuple[date, date]]] = field(default_factory=dict)

    def missing(self, month: date) -> int:
        end = queries.month_end(month)
        return sum(start <= end for start in self.first.values()) - len(self.months.get(month, {}))

    def complete(self, month: date, today: date) -> bool:
        end = queries.month_end(month)
        accounts = self.months.get(month, {})
        # An account's first or last statement can itself be a partial upload.
        return bool(accounts) and end < today and not self.missing(month) and all(
            self.first[account] <= month and self.last[account] >= end for account in accounts
        )


async def histories(db: AsyncSession, through: date) -> dict[str, History]:
    result: dict[str, History] = defaultdict(History)
    for currency, account, first, last in await queries.activity(db, through):
        history = result[currency]
        history.first[account] = min(first, history.first.get(account, first))
        history.last[account] = max(last, history.last.get(account, last))
        history.months.setdefault(first.replace(day=1), {})[account] = (first, last)
    return result


@dataclass(frozen=True)
class Suggestion:
    currency: str
    category_id: int
    amount: Decimal
    history: dict[date, Decimal]
    skipped_months: int


async def suggestions(db: AsyncSession, month: date, today: date) -> list[Suggestion]:
    cutoff = min(month, today.replace(day=1))
    eligible: dict[str, list[date]] = {}
    for currency, history in (await histories(db, today)).items():
        selected: list[date] = []
        for candidate in sorted(history.months, reverse=True):
            if candidate < cutoff and history.complete(candidate, today):
                selected.append(candidate)
                if len(selected) == 3:
                    break
        if selected:
            eligible[currency] = selected

    spent = await queries.spending(db, {m for months in eligible.values() for m in months})
    result = []
    categories = {(code, ident) for code, m, ident in spent if m in eligible.get(code, [])}
    for currency, category_id in sorted(categories):
        months = eligible[currency]
        evidence = {m: spent.get((currency, m, category_id), Decimal(0)) for m in months}
        mean = (sum(evidence.values(), Decimal(0)) / len(months)).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP,
        )
        if mean > 0:
            span = (cutoff.year - months[-1].year) * 12 + cutoff.month - months[-1].month
            result.append(Suggestion(currency, category_id, mean, evidence, span - len(months)))
    return result
