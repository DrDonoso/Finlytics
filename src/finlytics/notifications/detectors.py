"""Notification detectors: wrap existing pure-function reminders.

Each Detector:
  - has a stable ``id`` (used as the ``source`` column in notifications)
  - declares ``is_condition = True`` so the orchestrator auto-resolves rows
    whose dedup_key is no longer in the detected set
  - implements ``async evaluate(db, user_id, *, today) → list[DetectedNotification]``
    by gathering the same inputs used by the existing reminder endpoints and
    calling the UNCHANGED pure functions (compute_statement_reminder /
    compute_espp_reminder).  No reminder logic is duplicated here.

Register each detector in REGISTRY and provide its in-app, push and Telegram texts.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Protocol, runtime_checkable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from finlytics import budgets
from finlytics.db.models import Notification
from finlytics.db.queries import budgets as budget_queries
from finlytics.db.queries import transfers
from finlytics.recurring.service import snapshots

log = logging.getLogger(__name__)


# ── Detected notification value object ────────────────────────────────────────

@dataclass
class DetectedNotification:
    """Immutable value object produced by a detector.

    Maps 1-to-1 to the columns that a Notification row carries.
    title_args / body_args will be stored as JSON and rendered i18n
    client-side — never pre-rendered strings.
    """

    source: str
    type: str
    severity: str           # "info" | "warning"
    dedup_key: str          # stable identity (e.g. "statement:missing:2026-06:acct-3")
    title_key: str          # i18n key (e.g. "notif.statement_missing")
    title_args: dict[str, str] = field(default_factory=dict)
    body_key: str | None = None
    body_args: dict | None = None
    action_link: str | None = None


# ── Detector protocol ──────────────────────────────────────────────────────────

@runtime_checkable
class Detector(Protocol):
    """Contract every detector must satisfy."""

    id: str
    is_condition: bool  # True → rows auto-resolved when key disappears

    async def evaluate(
        self,
        db: AsyncSession,
        user_id: int,
        *,
        today: date,
    ) -> list[DetectedNotification]: ...


# ── StatementDetector ─────────────────────────────────────────────────────────

class StatementDetector:
    """Emits one notification per account missing the previous calendar month.

    Reuses compute_statement_reminder() — the pure function behind
    GET /api/statements/reminder.  Gathers inputs the same way the endpoint
    does so the two stay in sync automatically.
    """

    id = "statement"
    is_condition = True

    async def evaluate(
        self,
        db: AsyncSession,
        user_id: int,
        *,
        today: date,
    ) -> list[DetectedNotification]:
        from finlytics.api.statements import compute_statement_reminder
        from finlytics.db import queries

        accounts = await queries.get_accounts(db)
        # Build {account_id: account_name} map for notification args
        account_names: dict[int, str] = {int(a["id"]): a["name"] for a in accounts}

        per_account_months: dict[int, list[tuple[int, int]]] = {}
        for account in accounts:
            account_id = int(account["id"])
            rows = await queries.get_statement_months(db, account_id=account_id)
            per_account_months[account_id] = [
                (int(r["year"]), int(r["month"])) for r in rows
            ]

        reminder = compute_statement_reminder(today, per_account_months)
        if not reminder.missing_account_ids:
            return []

        # Month label for i18n args: "2026-06"
        month_label = f"{reminder.year}-{reminder.month:02d}"

        detected: list[DetectedNotification] = []
        for account_id in reminder.missing_account_ids:
            account_name = account_names.get(account_id, str(account_id))
            detected.append(
                DetectedNotification(
                    source=self.id,
                    type="missing_statement",
                    severity="warning",
                    dedup_key=f"statement:missing:{month_label}:acct-{account_id}",
                    title_key="notif.statement_missing",
                    title_args={"month": month_label, "account": account_name},
                    action_link=f"/finances?account_id={account_id}",
                )
            )
        return detected


# ── EsppDetector ──────────────────────────────────────────────────────────────

class EsppDetector:
    """Emits one notification when the most recent ESPP quarter upload is overdue.

    Reuses compute_espp_reminder() — the pure function behind
    GET /api/investments/fidelity/reminder.  Gathers inputs the same way the
    endpoint does.  Emits nothing if there is no Fidelity connection or the
    upload is not yet overdue.
    """

    id = "espp"
    is_condition = True

    async def evaluate(
        self,
        db: AsyncSession,
        user_id: int,
        *,
        today: date,
    ) -> list[DetectedNotification]:
        from finlytics.api.fidelity import _get_fidelity_connection, compute_espp_reminder
        from finlytics.db.models import EsppLot

        conn = await _get_fidelity_connection(user_id, db)
        if conn is None:
            return []

        lots = (
            await db.execute(
                select(EsppLot).where(
                    EsppLot.connection_id == conn.id,
                    EsppLot.share_source == "SP",
                )
            )
        ).scalars().all()

        reminder = compute_espp_reminder(lots, today=today)
        if not reminder.overdue:
            return []

        # Build a sortable dedup_key from period_label e.g. "Q2 2026" → "2026-Q2"
        period_key: str
        if reminder.period_label:
            parts = reminder.period_label.split()  # ["Q2", "2026"]
            period_key = f"{parts[1]}-{parts[0]}" if len(parts) == 2 else reminder.period_label
        elif reminder.expected_date:
            period_key = reminder.expected_date[:7]  # "2026-06"
        else:
            period_key = today.strftime("%Y-%m")

        return [
            DetectedNotification(
                source=self.id,
                type="espp_overdue",
                severity="warning",
                dedup_key=f"espp:overdue:{period_key}",
                title_key="notif.espp_overdue",
                title_args={"period": reminder.period_label or period_key},
                action_link="/investments/fidelity-espp",
            )
        ]


# ── Modelo720Detector ─────────────────────────────────────────────────────────

# Spanish tax residents declare their foreign securities (Modelo 720) when, on December 31,
# they were worth more than this. The same figure appears in the i18n texts.
MODELO_720_THRESHOLD_EUR = Decimal(50_000)


class Modelo720Detector:
    """From January 1 to March 31, tells whether the Fidelity shares held on the previous
    December 31 exceeded the Modelo 720 threshold, and also when they did not.

    Valued as the declaration values them: the shares held that day at its close and
    exchange rate, read from the cached ``price_history`` only. Waits until a later close
    proves the year's last one final and, in January, until the December ESPP purchase is
    imported when one is expected, so no verdict is given on incomplete data. The verdict
    is part of the dedup key: when it changes, a new alert is sent.
    """

    id = "modelo720"
    is_condition = True

    async def evaluate(
        self,
        db: AsyncSession,
        user_id: int,
        *,
        today: date,
    ) -> list[DetectedNotification]:
        from finlytics.api.fidelity import _get_fidelity_connection, _last_weekday_of_month
        from finlytics.db.models import EsppLot
        from finlytics.investments.market_data import year_end_close

        if today.month > 3:
            return []
        year = today.year - 1

        conn = await _get_fidelity_connection(user_id, db)
        if conn is None:
            return []
        lots = (
            await db.execute(
                select(EsppLot).where(
                    EsppLot.connection_id == conn.id,
                    EsppLot.purchase_date <= date(year, 12, 31),
                )
            )
        ).scalars().all()
        shares = sum((Decimal(str(lot.shares)) for lot in lots), Decimal(0))
        if shares <= 0:
            return []

        purchases = [lot.purchase_date for lot in lots if lot.share_source == "SP"]
        september, december = _last_weekday_of_month(year, 9), _last_weekday_of_month(year, 12)
        still_buying = any(day >= september for day in purchases)
        if today.month == 1 and still_buying and not any(day >= december for day in purchases):
            return []

        close = await year_end_close(db, year)
        if close is None:
            return []

        value = (shares * close).quantize(Decimal("0.01"))
        verdict = "exceeds" if value > MODELO_720_THRESHOLD_EUR else "below"
        key = f"notif.modelo720_{verdict}"
        return [
            DetectedNotification(
                source=self.id,
                type=f"modelo720_{verdict}",
                severity="warning" if verdict == "exceeds" else "info",
                dedup_key=f"modelo720:{year}:{verdict}",
                title_key=key,
                title_args={"year": str(year)},
                body_key=key,
                body_args={"value_eur": float(value)},
                action_link="/investments/fidelity-espp",
            )
        ]


class RenewalDetector:
    id = "renewal"
    is_condition = True

    async def evaluate(
        self, db: AsyncSession, user_id: int, *, today: date,
    ) -> list[DetectedNotification]:
        alerts = []
        for item in await snapshots(db, user_id, today, source="renewal"):
            row, due = item.payment, item.next_date
            if due is None or row.reminder_days is None or (due - today).days > row.reminder_days:
                continue
            alerts.append(DetectedNotification(
                source=self.id, type=self.id, severity="info",
                dedup_key=f"renewal:{row.id}:{due:%Y-%m}",
                title_key="notif.renewal", body_key="notif.renewal",
                body_args={"name": row.name, "due": due.isoformat()},
                action_link=f"/subscriptions?series={row.id}",
            ))
        return alerts


class PriceIncreaseDetector:
    id = "price_increase"
    is_condition = True

    async def evaluate(
        self, db: AsyncSession, user_id: int, *, today: date,
    ) -> list[DetectedNotification]:
        alerts = []
        for item in await snapshots(db, user_id, today, source="price_increase"):
            row, change = item.payment, item.increase
            if change is None:
                continue
            alerts.append(DetectedNotification(
                source=self.id, type=self.id, severity="warning",
                dedup_key=f"price_increase:{row.id}:{change.cycle:%Y-%m}",
                title_key="notif.price_increase", body_key="notif.price_increase",
                body_args={
                    "name": row.name, "currency": row.currency,
                    "previous": float(change.previous), "current": float(change.current),
                    "annual_delta": float(change.annual_delta),
                },
                action_link=f"/subscriptions?series={row.id}",
            ))
        return alerts


class BudgetDetector:
    id = "budget"
    is_condition = True

    async def evaluate(
        self, db: AsyncSession, user_id: int, *, today: date,
    ) -> list[DetectedNotification]:
        owner = await budget_queries.owner(db, user_id, lock=True)
        if not owner.budget_alerts_enabled:
            return []
        month = today.replace(day=1)
        rows = await budgets.actuals(db, user_id, month)
        if not rows:
            return []
        history = await budget_queries.alert_history(db, user_id, month)
        alerts = []
        for row in rows:
            used = row.used_pct
            if used < 80:
                continue
            threshold = 100 if used >= 100 else 80
            prefix = budget_queries.alert_prefix(month, row.category.id)
            key = f"{prefix}{threshold}"
            # Never replay a resolved crossing or send a late 80% after a jump to 100%.
            if history.get(key) or (threshold == 80 and f"{prefix}100" in history):
                continue
            alerts.append(DetectedNotification(
                source=self.id, type=f"budget_{threshold}",
                severity="info" if threshold == 80 else "warning",
                dedup_key=key, title_key=f"notif.budget_{threshold}", body_key="notif.budget",
                body_args={"category": row.category.name, "name_es": row.category.name_es},
                action_link=f"/budgets?month={month:%Y-%m}",
            ))
        return alerts


class TransferDetector:
    id = "transfers"
    is_condition = True

    async def evaluate(
        self, db: AsyncSession, user_id: int, *, today: date,
    ) -> list[DetectedNotification]:
        await transfers.lock_ledger(db)
        count, newest = await transfers.pending_summary(db)
        if newest is None:
            return []

        # Removing the newest match must update the count, not announce older
        # pairs again. Only a newly proposed pair advances the alert identity.
        previous = await db.scalar(
            select(Notification.dedup_key)
            .where(Notification.user_id == user_id, Notification.source == self.id)
            .order_by(Notification.id.desc()).limit(1)
        )
        if previous:
            newest = max(newest, int(previous.rsplit(":", 1)[-1]))
        return [DetectedNotification(
            source=self.id, type="pending_transfers", severity="info",
            dedup_key=f"transfers:pending:{newest}",
            title_key="notif.pending_transfers", body_key="notif.pending_transfers",
            body_args={"count": count}, action_link="/transactions?transfers=pending",
        )]


# ── Registry ──────────────────────────────────────────────────────────────────

REGISTRY: list[Detector] = [
    StatementDetector(),
    EsppDetector(),
    Modelo720Detector(),
    RenewalDetector(),
    PriceIncreaseDetector(),
    BudgetDetector(),
    TransferDetector(),
]
"""All active detectors.  Append a new Detector instance here to add a
notification type — the orchestrator discovers it automatically."""
