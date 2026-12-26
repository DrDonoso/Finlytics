"""Tests for the prepayment simulator."""

from dataclasses import replace
from datetime import date
from decimal import Decimal as D

import pytest

from finlytics.mortgage.schedule import MortgageSpec, PrepaymentSpec, RatePeriodSpec
from finlytics.mortgage.simulator import simulate_prepayment

SPEC = MortgageSpec(
    initial_principal=D("200000"),
    start_date=date(2024, 1, 1),
    term_months=360,
    payment_day=1,
    rate_periods=(RatePeriodSpec(start_month=0, kind="fixed", fixed_rate=D("3")),),
)


def _simulate(mode: str, **kw):
    return simulate_prepayment(
        SPEC, amount=D("20000"), when=date(2025, 1, 1), mode=mode, **kw
    )


class TestReduceTerm:
    @pytest.fixture
    def result(self):
        return _simulate("reduce_term")

    def test_shortens_the_loan(self, result):
        assert result.months_saved > 0
        assert result.after.months < result.before.months

    def test_brings_the_end_date_forward(self, result):
        assert result.after.end_date < result.before.end_date

    def test_saves_interest(self, result):
        assert result.interest_saved > 0

    def test_leaves_the_instalment_untouched(self, result):
        assert result.payment_delta == D("0.00")


class TestReducePayment:
    @pytest.fixture
    def result(self):
        return _simulate("reduce_payment")

    def test_keeps_the_end_date(self, result):
        assert result.after.end_date == result.before.end_date
        assert result.months_saved == 0

    def test_lowers_the_instalment(self, result):
        assert result.payment_delta < 0

    def test_saves_interest(self, result):
        assert result.interest_saved > 0

    def test_before_the_due_day_compares_the_first_repriced_instalment(self):
        spec = replace(SPEC, start_date=date(2024, 1, 31), payment_day=31)
        result = simulate_prepayment(spec, D("20000"), date(2025, 1, 4), "reduce_payment")
        january = result.after_schedule.row_on(date(2025, 1, 31))
        february = result.after_schedule.row_on(date(2025, 2, 28))

        assert january.prepayment == D("20000")
        assert january.payment == result.before.monthly_payment
        assert result.after.monthly_payment == february.payment < january.payment
        assert result.before.next_payment_date == result.after.next_payment_date == february.date
        assert result.payment_delta == february.payment - january.payment

    def test_paying_off_the_loan_does_not_repeat_the_last_instalment(self):
        result = simulate_prepayment(
            SPEC, SPEC.initial_principal, date(2025, 1, 1), "reduce_payment",
            alt_return_pct=D("4"),
        )
        assert result.after.monthly_payment == 0
        assert result.after.next_payment_date is None
        assert result.alternative_gain is None
        assert not result.balance_invested
        assert result.implied_annual_return is None


class TestComparison:
    def test_reducing_term_beats_reducing_payment(self):
        """Same money, more interest saved — the whole point of the simulator."""
        assert _simulate("reduce_term").interest_saved > _simulate("reduce_payment").interest_saved


class TestFees:
    def test_fee_is_subtracted_from_the_saving(self):
        result = _simulate("reduce_term", fee=D("500"))
        assert result.net_saving == result.interest_saved - D("500")

    def test_no_fee_means_net_equals_gross(self):
        result = _simulate("reduce_term")
        assert result.net_saving == result.interest_saved


class TestImpliedReturn:
    def test_is_reported_as_a_positive_rate(self):
        assert _simulate("reduce_term").implied_annual_return > 0

    def test_reducing_term_implies_a_better_return(self):
        by_term = _simulate("reduce_term").implied_annual_return
        by_payment = _simulate("reduce_payment").implied_annual_return
        assert by_term > by_payment


class TestAlternativeInvestment:
    @pytest.mark.parametrize("day", [1, 15, 31])
    def test_compounds_only_for_months_after_the_prepayment(self, day):
        spec = replace(SPEC, payment_day=15, term_months=25)
        result = simulate_prepayment(
            spec, D("10000"), date(2025, 1, day), "reduce_payment",
            alt_return_pct=D("5"),
        )
        assert result.after.end_date == date(2026, 1, 15)
        assert result.balance_invested[0] == (date(2025, 1, day), D("10000"))
        assert result.balance_invested[1] == (date(2025, 2, 15), D("10040.74"))
        assert result.balance_invested[-1] == (result.after.end_date, D("10500"))
        assert result.alternative_gain == D("500.00")

    def test_not_computed_when_no_rate_is_given(self):
        result = _simulate("reduce_term")
        assert result.alternative_gain is None
        assert result.balance_invested == []
        assert result.worth_it is None

    def test_a_high_alternative_return_wins(self):
        result = _simulate("reduce_term", alt_return_pct=D("12"))
        assert result.balance_invested[-1] == (
            result.after.end_date, result.amount + result.alternative_gain,
        )
        assert result.worth_it is False

    def test_a_zero_alternative_return_loses(self):
        result = _simulate("reduce_term", alt_return_pct=D("0"))
        assert {value for _, value in result.balance_invested} == {result.amount}
        assert result.alternative_gain == D("0.00")
        assert result.worth_it is True


class TestPurity:
    def test_the_original_spec_is_not_mutated(self):
        before = len(SPEC.prepayments)
        _simulate("reduce_term")
        assert len(SPEC.prepayments) == before

    def test_schedules_are_returned_for_charting(self):
        result = _simulate("reduce_term")
        assert result.before_schedule.rows
        assert result.after_schedule.rows
        assert len(result.after_schedule.rows) < len(result.before_schedule.rows)


class TestStacking:
    def test_simulates_on_top_of_existing_prepayments(self):
        spec = MortgageSpec(
            initial_principal=SPEC.initial_principal,
            start_date=SPEC.start_date,
            term_months=SPEC.term_months,
            payment_day=SPEC.payment_day,
            rate_periods=SPEC.rate_periods,
            prepayments=(
                PrepaymentSpec(
                    payment_date=date(2024, 6, 1),
                    amount=D("10000"),
                    mode="reduce_term",
                ),
            ),
        )
        result = simulate_prepayment(
            spec, amount=D("10000"), when=date(2025, 1, 1), mode="reduce_term"
        )
        # The baseline already includes the first prepayment.
        assert result.before.months < 360
        assert result.after.months < result.before.months
