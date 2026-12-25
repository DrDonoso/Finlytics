import asyncio
from datetime import date
from decimal import Decimal

from sqlalchemy import select

from finlytics.db.models import RecurringPayment, User
from finlytics.db.queries.accounts import delete_account
from finlytics.notifications.detectors import PriceIncreaseDetector
from finlytics.notifications.service import evaluate_notifications
from tests.pg.support import ingest, tx


async def test_deleting_account_removes_only_its_series_and_dismissals(sessions, accounts):
    first, second = accounts
    async with sessions() as db, db.begin():
        owner = User(username="owner", password_hash="-")
        db.add(owner)
        await db.flush()
        for account, status in [(first, "dismissed"), (first, "active"), (second, "active")]:
            db.add(RecurringPayment(
                user_id=owner.id, account_id=account, pattern_key=f"{account}:{status}",
                name="Insurance", match_text="Insurance", currency="EUR", interval_months=12,
                anchor_date=date(2026, 1, 7), amount=Decimal("240"), variable=False, status=status,
            ))
    async with sessions() as db:
        assert await delete_account(db, first) == 0
        assert list(await db.scalars(select(RecurringPayment.account_id))) == [second]


async def test_import_refresh_and_background_evaluation_share_one_price_alert(
    sessions, accounts, monkeypatch,
):
    monkeypatch.setattr("finlytics.notifications.service.REGISTRY", [PriceIncreaseDetector()])
    async with sessions() as db, db.begin():
        owner = User(username="owner", password_hash="-")
        db.add(owner)
        await db.flush()
        db.add(RecurringPayment(
            user_id=owner.id, account_id=accounts[0], pattern_key="gym", name="Gym",
            match_text="Gym", currency="EUR", interval_months=1, anchor_date=date(2026, 1, 31),
            amount=Decimal("12.99"), variable=False, status="active", reviewed_through=date(2026, 1, 31),
        ))
    statement = [tx(merchant="Gym", amount=Decimal("-15.99"), transaction_date=date(2026, 3, 2))]

    async def evaluate():
        async with sessions() as db:
            return await evaluate_notifications(db, owner.id, today=date(2026, 3, 3))

    assert await ingest(sessions, accounts[0], statement) == (1, 0)
    refresh, worker = await asyncio.gather(evaluate(), evaluate())
    (notice,) = refresh + worker
    assert notice.body_args["annual_delta"] == 36
    assert notice.dedup_key.endswith(":2026-02")
    assert await ingest(sessions, accounts[0], statement) == (0, 1)
    assert not await evaluate()
