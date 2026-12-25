"""Calendar matching and cost calculations, independent of persistence and delivery."""

from __future__ import annotations

import hashlib
import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from functools import cached_property
from statistics import median
from typing import get_args

from finlytics.db.queries.types import RecurringChargeRow
from finlytics.mortgage.schedule import add_months
from finlytics.recurring import BillingInterval

INTERVALS: tuple[BillingInterval, ...] = get_args(BillingInterval)
POSTING_WINDOW = 5
CENT = Decimal("0.01")
type Party = tuple[int, str, str]
type History = dict[date, RecurringChargeRow]


def normalized(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text.casefold())
    plain = "".join(char for char in folded if not unicodedata.combining(char))
    # Dates, authorisation numbers and bank prefixes change between statements.
    words = re.findall(r"[^\W_]+", plain)
    return " ".join(
        word for word in words
        if not word.isdecimal() and not re.search(r"\d{4,}", word)
        and word not in {"pago", "tarjeta", "payment", "card", "www", "com"}
    )


def _labels(charge: RecurringChargeRow) -> dict[Party, str]:
    # A merchant may be missing on just one statement. A stable description can
    # still identify the whole series; a generic bank heading alone cannot.
    description = f'{charge["description"]} {charge["detail"] or ""}'.strip()[:200]
    labels: dict[Party, str] = {}
    for label in ((charge["merchant"] or "").strip(), description):
        key = normalized(label)
        if key and key not in {"adeudo a su cargo", "recibo", "direct debit", "transferencia"}:
            labels.setdefault((charge["account_id"], charge["currency"], key), label)
    return labels


def _months(start: date, end: date) -> int:
    return (end.year - start.year) * 12 + end.month - start.month


@dataclass(frozen=True)
class Pattern:
    account_id: int
    currency: str
    match_text: str
    interval: BillingInterval
    anchor: date

    @cached_property
    def party(self) -> Party:
        return self.account_id, self.currency, normalized(self.match_text)

    @cached_property
    def key(self) -> str:
        identity = (*self.party, self.interval, self.anchor.month % self.interval, self.anchor.day)
        return hashlib.sha256(str(identity).encode()).hexdigest()

    def cycle(self, posted: date) -> date | None:
        offset = _months(self.anchor, posted)
        # A debit for the end of one month can post at the start of the next, and vice versa.
        if posted.day <= POSTING_WINDOW and self.anchor.day > 23:
            offset -= 1
        elif self.anchor.day <= POSTING_WINDOW and posted.day > 23:
            offset += 1
        if offset % self.interval:
            return None
        due = add_months(self.anchor, offset)
        return due if abs((posted - due).days) <= POSTING_WINDOW else None

    def overlaps(self, other: Pattern) -> bool:
        return (
            self.party == other.party and self.interval == other.interval
            and self.cycle(other.anchor) is not None
        )

    def next_due(self, today: date, history: History) -> date:
        elapsed = max(0, _months(self.anchor, today))
        offset = elapsed - elapsed % self.interval
        due = add_months(self.anchor, offset)
        while due < today or due in history:
            offset += self.interval
            due = add_months(self.anchor, offset)
        return due

    def in_month(self, month: date, next_due: date) -> date | None:
        offset = _months(self.anchor, month)
        if _months(next_due, month) < 0 or offset % self.interval:
            return None
        return add_months(self.anchor, offset)


def reconcile(
    patterns: dict[int, Pattern],
    charges: list[RecurringChargeRow],
    inactive: dict[int, date],
) -> dict[int, History]:
    """Only unambiguous one-to-one claims count, even with two plans at the same merchant."""
    groups: dict[Party, list[int]] = defaultdict(list)
    for ident, pattern in patterns.items():
        groups[pattern.party].append(ident)
    candidates: dict[tuple[int, date], list[RecurringChargeRow]] = defaultdict(list)
    for charge in charges:
        claims = [
            (ident, due) for party in _labels(charge) for ident in groups.get(party, ())
            if charge["date"] <= inactive.get(ident, date.max)
            and (due := patterns[ident].cycle(charge["date"])) is not None
        ]
        if len(claims) == 1:
            candidates[claims[0]].append(charge)
    histories: dict[int, History] = {ident: {} for ident in patterns}
    for (ident, due), rows in sorted(candidates.items()):
        if len(rows) == 1:
            histories[ident][due] = rows[0]
    return histories


def variable_estimate(history: History) -> Decimal:
    return median([row["amount"] for row in list(history.values())[-3:]]).quantize(
        CENT, rounding=ROUND_HALF_UP
    )


@dataclass(frozen=True)
class Suggestion:
    pattern: Pattern
    history: History

    @property
    def review_key(self) -> str:
        # The review must fail if the evidence changed while the dialog was open.
        evidence = [(row["id"], row["date"], row["amount"]) for row in self.history.values()]
        return hashlib.sha256(f"{self.pattern.key}:{evidence}".encode()).hexdigest()

    @property
    def variable(self) -> bool:
        return len({row["amount"] for row in self.history.values()}) > 1


def _candidates(label: str, rows: list[RecurringChargeRow]) -> list[Suggestion]:
    """Rank schedules by coverage, then by missing cycles and distance from the billing day."""
    ranked: list[tuple[tuple[int, int, int, int], Suggestion]] = []
    for interval in INTERVALS:
        minimum = 2 if interval == 12 else 3
        if len(rows) < minimum:
            continue
        seen: set[tuple[int, int]] = set()
        for row in rows:
            anchor = row["date"]
            slot = (anchor.month % interval, anchor.day)
            if slot in seen:
                continue
            seen.add(slot)
            pattern = Pattern(row["account_id"], row["currency"], label, interval, anchor)
            cycles: dict[date, list[RecurringChargeRow]] = defaultdict(list)
            for charge in rows:
                due = pattern.cycle(charge["date"])
                if due is not None:
                    cycles[due].append(charge)
            matches: History = {}
            for due, charges in sorted(cycles.items()):
                if len(charges) != 1:
                    continue
                if matches and _months(next(reversed(matches)), due) > 2 * interval:
                    matches.clear()
                matches[due] = charges[0]
            if len(matches) < minimum:
                continue
            span = _months(next(iter(matches)), next(reversed(matches))) // interval
            gaps = span + 1 - len(matches)
            if gaps > 1 or (len(matches) == 2 and gaps):
                continue
            amounts = [charge["amount"] for charge in matches.values()]
            if max(amounts) > min(amounts) * 3:
                continue
            drift = sum(abs((charge["date"] - due).days) for due, charge in matches.items())
            rank = (-len(matches), gaps, drift, -anchor.day)
            ranked.append((rank, Suggestion(pattern, matches)))
    return [candidate for _, candidate in sorted(ranked, key=lambda pair: pair[0])]


def discover(charges: list[RecurringChargeRow]) -> list[Suggestion]:
    groups: dict[Party, tuple[str, list[RecurringChargeRow]]] = {}
    for charge in sorted(charges, key=lambda row: (row["date"], row["id"])):
        for party, label in _labels(charge).items():
            groups.setdefault(party, (label, []))[1].append(charge)
    candidates = []
    for label, rows in groups.values():
        # Frequent shopping is not a collection of monthly subscriptions.
        if len(rows) > 2 * (_months(rows[0]["date"], rows[-1]["date"]) + 1):
            continue
        candidates.extend(_candidates(label, rows))
    used: set[int] = set()
    result = []
    for candidate in sorted(candidates, key=lambda item: -len(item.history)):
        ids = {row["id"] for row in candidate.history.values()}
        if ids.isdisjoint(used):
            used.update(ids)
            result.append(candidate)
    return result


@dataclass(frozen=True)
class Increase:
    cycle: date
    previous: Decimal
    current: Decimal
    annual_delta: Decimal


def current_price(
    history: History, *, amount: Decimal, variable: bool, interval: int, reviewed: date | None,
) -> tuple[Decimal, Increase | None]:
    if variable:
        return (variable_estimate(history) if history else amount), None
    increase = None
    for cycle, row in history.items():
        if reviewed is not None and cycle <= reviewed:
            continue
        price = row["amount"]
        if price != amount:
            delta = (price - amount) * (12 // interval)
            increase = Increase(cycle, amount, price, delta) if delta > 0 else None
            amount = price
    return amount, increase
