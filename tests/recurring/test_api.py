from datetime import date
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from finlytics.api.deps import get_current_user, get_db
from finlytics.app import app
from finlytics.db.models import (
    Account,
    Base,
    ImportRun,
    Notification,
    NotificationChannel,
    Transaction,
    User,
)
from finlytics.notifications import push
from finlytics.notifications.detectors import PriceIncreaseDetector, RenewalDetector
from finlytics.notifications.service import evaluate_notifications

BASE = "/api/recurring-payments"
TODAY = date(2026, 12, 23)


@pytest.fixture
async def factory(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions() as db, db.begin():
        db.add_all([
            User(id=1, username="owner", password_hash="-"),
            User(id=2, username="other", password_hash="-"),
            Account(id=1, name="Main", type="bank"),
            ImportRun(id=1, account_id=1, source_filename="statement.pdf"),
        ])
    monkeypatch.setattr("finlytics.api.recurring.local_today", lambda: TODAY)
    monkeypatch.setattr(
        "finlytics.notifications.service.REGISTRY", [RenewalDetector(), PriceIncreaseDetector()],
    )
    yield sessions
    await engine.dispose()


@pytest.fixture
async def client(factory, monkeypatch):
    async def session():
        async with factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, session)
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: User(id=1))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as api:
        yield api


def terms(name, amount, day, **changes):
    return {
        "account_id": 1, "name": name, "match_text": name, "currency": "EUR",
        "interval_months": 1, "anchor_date": f"2027-01-{day:02}", "amount": amount,
        "variable": False, "reminder_days": None, **changes,
    }


async def create(client, body):
    response = await client.post(BASE, json=body)
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def add_charge(factory, ident, day, amount, merchant="Streaming", *, is_system=False):
    async with factory() as db, db.begin():
        db.add(Transaction(
            id=ident, account_id=1, import_run_id=1, transaction_date=date.fromisoformat(day),
            amount=-Decimal(str(amount)), merchant=merchant, description=f"{merchant} #{ident}",
            dedup_hash=f"test-{ident}", is_system=is_system,
        ))


async def alerts(factory, today=TODAY):
    async with factory() as db:
        return await evaluate_notifications(db, 1, today=today)


async def test_manual_calendar_totals_and_lifecycle_never_write_the_ledger(client, factory):
    for name, amount, day in [("Streaming", 15.99, 2), ("Mobile", 42.01, 5), ("Gym", 29, 12)]:
        await create(client, terms(name, amount, day))
    insurance = terms("Insurance", 240, 7, interval_months=12)
    ident = await create(client, insurance)
    await create(client, terms("Cloud", 5, 18, currency="USD"))
    assert (await client.post(BASE, json=insurance)).status_code == 409
    data = (await client.get(BASE, params={"month": "2027-01-01"})).json()
    assert (await client.get(BASE)).json()["month"] == "2027-01-01"
    assert data["totals"] == [
        {"currency": "EUR", "annual": 1284, "monthly": 107},
        {"currency": "USD", "annual": 60, "monthly": 5},
    ]
    assert sorted(p["due_in_month"] for p in data["series"]) == [
        "2027-01-02", "2027-01-05", "2027-01-07", "2027-01-12", "2027-01-18",
    ]
    assert all(not p["history"] and p["reminder_days"] is None for p in data["series"])
    assert not await alerts(factory)
    path = f"{BASE}/{ident}"
    assert (await client.patch(f"{path}/status", json={"status": "paused"})).is_success
    paused = (await client.get(BASE)).json()
    assert paused["totals"][0]["annual"] == 1044
    assert paused["series"][3]["next_date"] is None
    assert (await client.put(path, json={**insurance, "amount": 270})).is_success
    assert (await client.patch(f"{path}/status", json={"status": "active"})).is_success
    assert (await client.get(BASE)).json()["totals"][0]["annual"] == 1314
    assert (await client.patch(f"{path}/status", json={"status": "ended"})).is_success
    assert (await client.patch(f"{path}/status", json={"status": "active"})).status_code == 409
    async with factory() as db:
        assert await db.scalar(select(func.count()).select_from(Transaction)) == 0


async def test_dismissal_survives_new_evidence_and_other_users_keep_their_own_decisions(
    factory, client, monkeypatch,
):
    for i, month in enumerate((9, 10, 11), 1):
        await add_charge(factory, i, f"2026-{month:02}-01", 12.99)
    (candidate,) = (await client.get(f"{BASE}/suggestions")).json()
    assert [row["transaction_id"] for row in candidate["history"]] == [3, 2, 1]
    assert (await client.get(BASE)).json()["series"] == []
    key = {"suggestion_key": candidate["suggestion_key"]}
    assert (await client.post(f"{BASE}/dismissals", json=key)).is_success
    await add_charge(factory, 4, "2026-12-02", 15.99)
    assert (await client.get(f"{BASE}/suggestions")).json() == []
    assert (await client.post(BASE, json=terms("Streaming", 12.99, 1, **key))).status_code == 409
    ident = await create(client, terms("Streaming", 15.99, 1))
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: User(id=2))
    assert len((await client.get(f"{BASE}/suggestions")).json()) == 1
    assert (await client.get(BASE)).json()["series"] == []
    result = await client.patch(f"{BASE}/{ident}/status", json={"status": "ended"})
    assert result.status_code == 404


async def test_variable_history_is_live_and_only_posted_expenses_count(client, factory):
    await add_charge(factory, 1, "2026-09-06", 41, "Power")
    await add_charge(factory, 2, "2026-10-06", 42, "Power")
    await add_charge(factory, 3, "2026-11-06", 70, "Power", is_system=True)
    await add_charge(factory, 4, "2026-12-06", -60, "Power")
    await add_charge(factory, 5, "2027-01-06", 73, "Power")
    assert (await client.get(f"{BASE}/suggestions")).json() == []
    await add_charge(factory, 6, "2026-12-06", 69, "Power")
    (candidate,) = (await client.get(f"{BASE}/suggestions")).json()
    assert candidate["variable"] and candidate["amount"] == 42
    body = {k: v for k, v in candidate.items() if k not in {"history", "next_date"}}
    await create(client, {**body, "name": "Electricity"})
    async with factory() as db, db.begin():
        await db.execute(update(Transaction).where(Transaction.id == 2).values(amount=-52))
    (row,) = (await client.get(BASE)).json()["series"]
    assert row["current_amount"] == 52 and row["annual_cost"] == 624
    assert row["history"][0]["amount"] == 69
    assert not await alerts(factory, date(2027, 1, 10))


async def test_first_fixed_increase_has_private_amounts_and_stable_identity(client, factory):
    for i, month in enumerate((9, 10, 11), 1):
        await add_charge(factory, i, f"2026-{month:02}-02", 12.99)
    (suggestion,) = (await client.get(f"{BASE}/suggestions")).json()
    body = {k: v for k, v in suggestion.items() if k not in {"history", "next_date"}}
    ident = await create(client, {**body, "name": "Streaming plan"})
    assert not await alerts(factory)
    await add_charge(factory, 4, "2026-12-03", 15.99)
    (notice,) = await alerts(factory)
    assert notice.action_link == f"/subscriptions?series={ident}"
    increase = {"previous": 12.99, "current": 15.99, "annual_delta": 36}
    assert notice.body_args == {**increase, "currency": "EUR", "name": "Streaming plan"}
    (series,) = (await client.get(BASE)).json()["series"]
    assert series["increase"] == increase
    assert series["current_amount"] == 15.99
    assert (await client.get(f"{BASE}/suggestions")).json() == []
    assert not await alerts(factory)
    async with factory() as db, db.begin():
        await db.execute(delete(Transaction).where(Transaction.id == 4))
    assert (await client.get(BASE)).json()["series"][0]["increase"] is None
    assert not await alerts(factory)
    await add_charge(factory, 5, "2026-12-03", 15.99)
    assert not await alerts(factory)
    async with factory() as db:
        assert await db.scalar(select(func.count()).select_from(Notification)) == 1
    edited = terms(
        "Streaming plan", 15.99, 2, anchor_date=body["anchor_date"],
        match_text="Streaming", reminder_days=7,
    )
    assert (await client.put(f"{BASE}/{ident}", json=edited)).is_success
    assert (await client.get(BASE)).json()["series"][0]["increase"] == increase
    assert (await client.put(f"{BASE}/{ident}", json={**edited, "amount": 12.99})).is_success
    (corrected,) = (await client.get(BASE)).json()["series"]
    assert corrected["increase"] is None and corrected["current_amount"] == 12.99


async def test_renewal_window_muting_early_payment_and_amount_free_delivery(
    client, factory, monkeypatch,
):
    send = AsyncMock()
    monkeypatch.setattr("finlytics.notifications.service.telegram_send_message", send)
    monkeypatch.setattr(
        "finlytics.notifications.service.decrypt_token", lambda _: '{"bot_token":"test","chat_id":1}',
    )
    async with factory() as db, db.begin():
        db.add(NotificationChannel(user_id=1, channel="telegram", enabled=True, config_enc="test"))
    ident = await create(client, terms(
        "Insurance 240 EUR", 240, 7, match_text="Insurance", interval_months=12, reminder_days=15,
    ))
    assert not await alerts(factory, date(2026, 12, 22))
    (renewal,) = await alerts(factory)
    assert renewal.body_args["due"] == "2027-01-07"
    assert not await alerts(factory, date(2026, 12, 24))
    send.assert_awaited_once()
    assert "240" not in send.await_args.args[2]
    assert (await client.patch(f"{BASE}/{ident}/status", json={"status": "paused"})).is_success
    assert not await alerts(factory)
    async with factory() as db:
        assert (await db.get(Notification, renewal.id)).resolved_at is not None
    assert (await client.patch(f"{BASE}/{ident}/status", json={"status": "active"})).is_success
    assert not await alerts(factory)
    await add_charge(factory, 6, "2027-01-05", 240, "Insurance")
    assert not await alerts(factory, date(2027, 1, 5))
    async with factory() as db:
        assert (await db.get(Notification, renewal.id)).resolved_at is not None
    response = await client.patch(
        "/api/notifications/preferences", json={"source": "renewal", "enabled": False},
    )
    assert response.is_success
    (next_year,) = await alerts(factory, date(2027, 12, 24))
    assert next_year.source == "renewal"
    send.assert_awaited_once()


@pytest.mark.parametrize("source", ["price_increase", "renewal"])
def test_push_only_exposes_the_kind_of_alert(source):
    alert = push.Alert(7, source, source, {"name": "Private", "current": 15.99}, "/subscriptions")
    for locale in ("en", "es"):
        message = push.alert_message([alert], "https://example.test", locale, 1)["notification"]
        assert "Private" not in str(message) and "15.99" not in str(message)
        assert message["navigate"].endswith("/subscriptions?notif=7")
