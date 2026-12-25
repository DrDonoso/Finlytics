from datetime import date
from decimal import Decimal

import pytest

from finlytics.recurring.engine import Pattern, current_price, discover, reconcile


def charges(*days, amounts=None, **overrides):
    return [
        {
            "id": i + 1, "account_id": 1, "currency": "EUR",
            "date": date.fromisoformat(day),
            "amount": Decimal(amounts[i] if amounts else "12.99"),
            "merchant": "Streaming", "description": "Payment", "detail": None,
            **overrides,
        }
        for i, day in enumerate(days)
    ]


@pytest.mark.parametrize(("days", "interval"), [
    (("2026-01-31", "2026-03-02", "2026-03-31", "2026-04-30"), 1),
    (("2026-01-03", "2026-03-05", "2026-05-02"), 2),
    (("2026-01-06", "2026-04-06", "2026-10-05"), 3),
    (("2025-04-12", "2025-10-13", "2026-04-12"), 6),
    (("2024-02-29", "2025-02-28"), 12),
])
def test_infers_calendar_interval_despite_shifts_and_missing_cycles(days, interval):
    (found,) = discover(charges(*days))
    assert found.pattern.interval == interval
    assert len(found.history) == len(days)
    if interval == 1:
        assert list(found.history)[1] == date(2026, 2, 28)
        assert found.pattern.next_due(date(2026, 5, 1), found.history) == date(2026, 5, 31)
    if interval == 12:
        assert found.pattern.next_due(date(2028, 1, 1), found.history) == date(2028, 2, 29)


def test_requires_distinct_cycles_consistent_amounts_and_one_account_and_currency():
    first, second, third = charges("2026-01-08", "2026-02-08", "2026-03-08")
    assert not discover([first])
    assert not discover([first, second, {**second, "id": 4}])
    assert not discover([first, second, {**third, "currency": "USD"}])
    assert not discover([first, second, {**third, "account_id": 2}])
    assert not discover([first, second, {**third, "amount": Decimal("950")}])
    assert not discover(charges("2026-01-03", "2026-02-18", "2026-03-28"))


def test_falls_back_to_descriptions_without_treating_utility_variation_as_a_price_change():
    rows = charges(
        "2026-01-04", "2026-02-04", "2026-03-05", "2026-04-04",
        amounts=["47", "91", "55", "42"], merchant=None,
    )
    for i, row in enumerate(rows):
        row["description"] = f"{'Lúz' if i == 0 else 'LUZ'} energía 0{i + 1}/2026"
    (found,) = discover(rows)
    assert found.variable
    assert current_price(
        found.history, amount=Decimal(47), variable=True, interval=1, reviewed=None,
    ) == (Decimal(55), None)


def test_description_can_bridge_inconsistent_merchant_extraction_without_double_counting():
    rows = charges("2026-05-01", "2026-06-02", "2026-07-01", "2026-08-01")
    for i, row in enumerate(rows):
        row["description"] = f"Direct debit #{1000 + i}"
        row["detail"] = "Media plan"
    rows[2]["merchant"] = None
    (found,) = discover(rows)
    assert len(found.history) == 4
    assert reconcile({1: found.pattern}, rows, {})[1] == found.history
    for row in rows:
        row.update(merchant=None, detail=None)
    assert not discover(rows)


def test_two_plans_at_one_merchant_do_not_share_charges_or_count_ambiguous_prices():
    rows = charges("2026-01-02", "2026-02-02", "2026-03-02")
    later = charges("2026-01-18", "2026-02-18", "2026-03-18")
    for row in later:
        row["id"] += 3
    found = discover(rows + later)
    assert len(found) == 2
    patterns = {item.pattern.anchor.day: item.pattern for item in found}
    ambiguous = {**rows[2], "id": 7, "amount": Decimal(18)}
    history = reconcile(patterns, [*rows, *later, ambiguous], {})
    assert [row["id"] for row in history[2].values()] == [1, 2]
    assert [row["id"] for row in history[18].values()] == [4, 5, 6]
    patterns[4] = Pattern(1, "EUR", "Streaming", 1, date(2026, 1, 4))
    assert not reconcile(patterns, rows, {})[2]
