"""Shapes of the data the query layer returns.

These functions used to return ``dict[str, Any]``, which voided type checking
right at the boundary between the database and the API: if a query stopped
returning a key, or returned it under a different name, nothing caught it until
Pydantic failed at runtime while serialising the response.

``TypedDict`` is used rather than dataclasses on purpose: the values stay plain
dicts at runtime, so this does not change behaviour nor force a rewrite of the
tests, whose doubles return dicts.

Sign convention (mirrors Transaction.amount):
  amount < 0  -> expense / money out
  amount > 0  -> income / money in / refund

Expense amounts in the aggregations are **positive magnitudes**.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import TypedDict

from finlytics.contracts import TransferStatus

__all__ = [
    "AccountRow",
    "AccountSummaryRow",
    "AmountChange",
    "CashflowItem",
    "CashflowSummary",
    "CategoryRow",
    "CategorySummaryRow",
    "CategoryChangeRow",
    "CategoryUpdateRow",
    "DateRange",
    "DaySummaryRow",
    "MerchantSummaryRow",
    "MonthSummaryRow",
    "OverviewSummary",
    "ImportSummaryFacts",
    "MortgageChargeRow",
    "MortgagePaymentMatch",
    "MortgagePaymentContext",
    "RecurringChargeRow",
    "StatementMonthRow",
    "StatementOriginalRow",
    "TagRow",
    "TagWithCountRow",
    "TopCategory",
    "TransactionRow",
    "TransferLegRow",
    "TransferRow",
    "UpdatedTransactionRow",
]

class AmountChange(TypedDict):
    delta: float
    delta_pct: float | None


class CategoryChangeRow(AmountChange):
    category: str
    period_a: float
    period_b: float


class ImportSummaryFacts(TypedDict):
    account: str
    from_date: str
    to_date: str
    previous_from: str
    previous_to: str
    inserted: int
    duplicates: int
    current: OverviewSummary
    previous: OverviewSummary | None
    spending_change: AmountChange | None
    categories: list[CategorySummaryRow]
    changes: list[CategoryChangeRow]
    mortgage_payments: MortgagePaymentContext


class MortgageChargeRow(TypedDict):
    id: int
    account_id: int
    date: date
    amount: Decimal


class RecurringChargeRow(TypedDict):
    id: int
    account_id: int
    currency: str
    date: date
    amount: Decimal
    merchant: str | None
    description: str
    detail: str | None


class MortgagePaymentMatch(TypedDict):
    mortgage_id: int
    mortgage_name: str
    transaction_id: int
    due_date: str
    charged_date: str
    expected_amount: float
    actual_amount: float
    cross_month: bool
    timing_supported: bool


class MortgagePaymentContext(TypedDict):
    matches: list[MortgagePaymentMatch]
    unavailable: list[str]
    truncated: bool


# ── Catalogues ───────────────────────────────────────────────────────────────

class AccountRow(TypedDict):
    id: int
    name: str
    type: str
    currency: str
    tx_count: int
    account_number: str | None


class CategoryRow(TypedDict):
    id: int
    name: str
    name_es: str | None
    is_base: bool
    color: str
    tx_count: int


class TagRow(TypedDict):
    id: int
    name: str
    color: str
    emoji: str | None


class TagWithCountRow(TagRow):
    tx_count: int


class CategoryUpdateRow(TypedDict):
    id: int
    name: str
    name_es: str | None
    is_base: bool
    color: str


# ── Transactions ─────────────────────────────────────────────────────────────

class TransactionRow(TypedDict):
    id: int
    transaction_date: str
    """ISO 8601. Reads serialise the date; writes return a date object."""
    amount: float
    currency: str
    description: str
    category: str
    account: str
    category_confidence: float | None
    balance_after: float | None
    tags: list[str]
    merchant: str | None
    detail: str | None
    is_system: bool
    transfer_status: TransferStatus | None


class UpdatedTransactionRow(TypedDict):
    id: int
    transaction_date: date
    """Unlike the read path, this carries the unserialised date object."""
    amount: float
    currency: str
    description: str
    category: str
    account: str
    category_confidence: float | None
    balance_after: float | None
    tags: list[str]
    merchant: str | None
    detail: str | None
    is_system: bool
    transfer_status: TransferStatus | None


class TransferLegRow(TypedDict):
    transaction_id: int
    account: str
    transaction_date: date
    amount: float
    currency: str
    description: str


class TransferRow(TypedDict):
    id: int
    status: TransferStatus
    debit: TransferLegRow
    credit: TransferLegRow
    days_apart: int
    account_reference: bool
    competing: bool


class DateRange(TypedDict):
    """Both ends are None when the ledger holds no real transaction yet."""

    first: date | None
    last: date | None


# ── Aggregations ─────────────────────────────────────────────────────────────

class TopCategory(TypedDict):
    name: str
    amount: float


class OverviewSummary(TypedDict):
    total_expense: float
    total_income: float
    net: float
    num_transactions: int
    excluded_transfers: int
    top_category: TopCategory | None
    currency: str


class CategorySummaryRow(TypedDict):
    category_id: int
    category: str
    amount: float
    count: int


class MerchantSummaryRow(TypedDict):
    merchant: str
    amount: float
    count: int


class MonthSummaryRow(TypedDict):
    month: str
    expense: float
    income: float
    net: float


class DaySummaryRow(TypedDict):
    day: str
    expense: float
    income: float
    net: float


class AccountSummaryRow(TypedDict):
    account: str
    expense: float
    income: float
    net: float
    currency: str


class CashflowItem(TypedDict):
    category: str
    amount: float


class CashflowSummary(TypedDict):
    income: list[CashflowItem]
    expense: list[CashflowItem]
    total_income: float
    total_expense: float
    currency: str


# ── Extractos ────────────────────────────────────────────────────────────────

class StatementMonthRow(TypedDict):
    year: int
    month: int
    count: int


class StatementOriginalRow(TypedDict):
    import_run_id: int
    source_filename: str
    account_name: str
    imported_at: datetime
