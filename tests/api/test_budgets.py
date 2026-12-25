from datetime import date
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from finlytics.api.deps import get_current_user, get_db
from finlytics.app import app
from finlytics.db.models import (
    Account,
    Base,
    Category,
    ImportRun,
    Notification,
    NotificationChannel,
    Transaction,
    User,
)
from finlytics.notifications import push
from finlytics.notifications.detectors import BudgetDetector
from finlytics.notifications.service import evaluate_notifications

TODAY = date(2026, 12, 24)
BASE = "/api/budgets"


@pytest.fixture
async def sessions(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as db, db.begin():
        for i in (1, 2):
            db.add(User(id=i, username=f"user{i}", password_hash="-"))
            db.add(Account(id=i, name=f"Account {i}", type="bank"))
            db.add(ImportRun(id=i, account_id=i, source_filename="statement.pdf"))
        for i, name in enumerate(("Groceries", "Dining", "Entertainment", "Fuel"), 1):
            db.add(Category(id=i, name=name, is_base=True))

    async def session():
        async with factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, session)
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: User(id=1))
    monkeypatch.setattr("finlytics.api.budgets.local_today", lambda: TODAY)
    monkeypatch.setattr("finlytics.notifications.service.REGISTRY", [BudgetDetector()])
    yield factory
    await engine.dispose()


@pytest.fixture
async def api(sessions):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client


def tx(ident, day, amount, category=1, *, account=1, currency="EUR", system=False):
    return Transaction(
        id=ident, transaction_date=date.fromisoformat(day), amount=Decimal(str(amount)),
        currency=currency, category_id=category, account_id=account, import_run_id=account,
        description=f"Charge {ident}", is_system=system, dedup_hash=f"tx-{ident}",
    )


async def save(api, category, amount, currency="EUR", month="2026-12"):
    result = await api.put(f"{BASE}/{month}/{category}", json={"amount": amount, "currency": currency})
    assert result.status_code == 200, result.text


async def evaluate(sessions, today=TODAY):
    async with sessions() as db:
        return await evaluate_notifications(db, 1, today=today)


async def test_manual_limits_are_private_monthly_and_not_a_live_allowance(api, monkeypatch):
    assert (await api.get(f"{BASE}/suggestions")).json() == []
    await save(api, 1, 250, month="2026-11")
    await save(api, 1, 400)
    await save(api, 1, 450)
    current = (await api.get(BASE)).json()
    assert current["month"] == "2026-12" and not current["alerts_enabled"]
    (group,) = current["groups"]
    assert group["limit"] == 450 and group["spent"] is group["remaining"] is None
    assert group["categories"][0]["status"] == "unknown"
    assert (await api.delete(f"{BASE}/2026-12/1")).is_success
    assert (await api.get(BASE)).json()["groups"] == []
    assert (await api.get(f"{BASE}?month=2026-11")).json()["groups"][0]["limit"] == 250
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: User(id=2))
    assert (await api.get(f"{BASE}?month=2026-11")).json()["groups"] == []
    assert (await api.delete(f"{BASE}/2026-11/1")).status_code == 404


async def test_validation_does_not_round_or_overwrite_limits(api):
    await save(api, 1, 15)
    for amount in [0, -1, "0.001", "NaN", 10**12]:
        assert (await api.put(f"{BASE}/2026-12/1", json={"amount": amount, "currency": "EUR"})).status_code == 422
    body = {"amount": 100, "currency": "EUR"}
    assert (await api.put(f"{BASE}/2026-13/1", json=body)).status_code == 422
    assert (await api.get(f"{BASE}?month=2026-00")).status_code == 422
    assert (await api.put(f"{BASE}/2026-12/99", json=body)).status_code == 404
    assert (await api.put(f"{BASE}/2026-12/1", json={**body, "currency": "$"})).status_code == 422
    assert (await api.get(BASE)).json()["groups"][0]["limit"] == 15


async def test_actuals_match_finances_and_paged_drilldown_after_edits(api, sessions):
    for category, amount in [(1, 400), (2, 200), (3, 150)]:
        await save(api, category, amount)
    await save(api, 4, 70, "USD")
    async with sessions() as db, db.begin():
        db.add_all([
            tx(1, "2026-12-01", -300), tx(2, "2026-12-06", -20, account=2),
            tx(3, "2026-12-09", -185, 2), tx(4, "2026-12-12", -165, 3),
            tx(5, "2026-12-18", -999, 4), tx(6, "2026-12-19", -70, 4, currency="USD"),
            tx(7, "2026-12-20", -500, currency="USD"), tx(8, "2026-12-23", 35),
            tx(9, "2026-12-24", -1000, system=True), tx(10, "2026-11-30", -40),
        ])
    eur, usd = (await api.get(BASE)).json()["groups"]
    assert (eur["spent"], eur["limit"], eur["remaining"]) == (670, 750, 80)
    assert not eur["complete"] and eur["last_date"] == "2026-12-23"
    assert [(c["used_pct"], c["remaining"], c["status"]) for c in eur["categories"]] == [
        (80, 80, "under"), (92.5, 15, "near"), (110, -15, "over"),
    ]
    assert usd["spent"] == 70 and usd["categories"][0]["status"] == "reached"
    params = {"from": "2026-12-01", "to": "2026-12-31", "category_id": 1, "flow": "expense", "currency": "EUR"}
    ledger = (await api.get("/api/transactions", params={**params, "exclude_system": True, "limit": 1})).json()
    assert ledger["total"] == 2 and ledger["items"][0]["id"] == 2
    assert (await api.get("/api/transactions", params=params)).json()["total"] == 3
    summary = (await api.get("/api/summary/overview", params=params)).json()
    assert summary["total_expense"] == eur["categories"][0]["spent"] == 320
    other = (await api.get("/api/summary/overview", params={**params, "currency": "USD"})).json()
    assert other["currency"] == "USD" and other["total_expense"] == 500

    assert (await api.patch("/api/transactions/2", json={"amount": -30, "category": "Dining"})).is_success
    changed = (await api.get(BASE)).json()["groups"][0]
    assert [c["spent"] for c in changed["categories"]] == [300, 215, 165]
    assert changed["spent"] == 680 and changed["limit"] == 750
    empty = (await api.get(f"{BASE}?month=2026-11")).json()
    assert not empty["groups"]


async def test_suggestions_use_three_covered_months_not_gaps_or_partial_accounts(api, sessions):
    async with sessions() as db, db.begin():
        db.add_all([
            tx(1, "2026-05-10", -900), tx(2, "2026-05-10", -800, account=2),
            tx(3, "2026-06-01", -500), tx(4, "2026-06-02", 10, account=2),
            tx(5, "2026-07-10", -40), tx(6, "2026-07-11", 30, account=2),
            tx(7, "2026-08-10", -999), tx(8, "2026-08-15", -10, account=2, system=True),
            tx(9, "2026-09-12", 30), tx(10, "2026-09-28", 60, account=2),
            tx(11, "2026-11-10", -50), tx(12, "2026-11-21", -5, account=2),
            tx(13, "2026-12-01", -700), tx(14, "2026-12-01", 20, account=2),
            tx(15, "2026-11-15", -1000, currency="USD"),
        ])
    (suggestion,) = (await api.get(f"{BASE}/suggestions?month=2027-01")).json()
    assert suggestion == {
        "category_id": 1, "amount": 31.67, "currency": "EUR", "skipped_months": 2,
        "history": [
            {"month": "2026-11", "spent": 55}, {"month": "2026-09", "spent": 0},
            {"month": "2026-07", "spent": 40},
        ],
    }
    assert not (await api.get(BASE)).json()["groups"]
    assert (await api.get(f"{BASE}/suggestions?month=2026-06")).json() == []
    await save(api, 1, 200, month="2026-08")
    partial = (await api.get(f"{BASE}?month=2026-08")).json()["groups"][0]
    assert partial["missing_accounts"] == 1 and not partial["complete"]
    await save(api, 1, 200, month="2026-09")
    covered = (await api.get(f"{BASE}?month=2026-09")).json()["groups"][0]
    assert covered["complete"] and covered["spent"] == 0


async def test_stale_last_month_cannot_be_used_as_a_complete_month(api, sessions):
    async with sessions() as db, db.begin():
        db.add_all([tx(1, "2026-10-01", -50), tx(2, "2026-11-12", -70)])
    await save(api, 1, 100)
    (group,) = (await api.get(BASE)).json()["groups"]
    assert group["latest_date"] == "2026-11-12" and group["last_date"] is None
    assert group["remaining"] is None
    (suggestion,) = (await api.get(f"{BASE}/suggestions")).json()
    assert suggestion["history"] == [{"month": "2026-10", "spent": 50}]


async def test_thresholds_are_current_opt_in_and_not_replayed_on_correction(api, sessions, monkeypatch):
    send = AsyncMock()
    monkeypatch.setattr("finlytics.notifications.service.telegram_send_message", send)
    monkeypatch.setattr("finlytics.notifications.service.decrypt_token", lambda _: '{"bot_token":"test","chat_id":1}')
    async with sessions() as db, db.begin():
        db.add_all([
            NotificationChannel(user_id=1, channel="telegram", enabled=True, config_enc="test"),
            tx(1, "2026-12-01", -79.99), tx(2, "2026-11-30", -101),
        ])
    await save(api, 1, 100)
    await save(api, 1, 100, month="2026-11")
    assert (await api.put(f"{BASE}/alerts", json={"enabled": True})).is_success
    assert not await evaluate(sessions)
    assert (await api.patch("/api/transactions/1", json={"amount": -80})).is_success
    (near,) = await evaluate(sessions)
    assert near.type == "budget_80" and near.action_link == "/budgets?month=2026-12"
    assert not await evaluate(sessions)
    send.assert_awaited_once()
    assert "Groceries" not in send.await_args.args[2]
    assert (await api.patch("/api/notifications/preferences", json={"source": "budget", "enabled": False})).is_success
    await save(api, 1, 80)
    (reached,) = await evaluate(sessions)
    assert reached.type == "budget_100"
    send.assert_awaited_once()
    await save(api, 1, 200)
    assert not await evaluate(sessions)
    await save(api, 1, 75)
    assert not await evaluate(sessions)
    async with sessions() as db:
        rows = list(await db.scalars(select(Notification)))
        assert len(rows) == 2 and all(row.resolved_at for row in rows)


async def test_jump_skips_lower_threshold_even_after_removal_or_opt_out(api, sessions):
    async with sessions() as db, db.begin():
        db.add(tx(1, "2026-12-10", -165, 3))
    await save(api, 3, 150)
    assert not await evaluate(sessions)
    await api.put(f"{BASE}/alerts", json={"enabled": True})
    (notice,) = await evaluate(sessions)
    assert notice.type == "budget_100"
    for locale in ("en", "es"):
        alert = push.Alert(notice.id, notice.source, notice.type, notice.body_args, notice.action_link)
        message = push.alert_message([alert], "https://example.test", locale, 1)["notification"]
        assert "100" in message["title"] and "Entertainment" not in str(message)
        assert f"month=2026-12&notif={notice.id}" in message["navigate"]
    await save(api, 3, 190)
    assert not await evaluate(sessions)
    await api.delete(f"{BASE}/2026-12/3")
    await save(api, 3, 150)
    await api.put(f"{BASE}/alerts", json={"enabled": False})
    await api.put(f"{BASE}/alerts", json={"enabled": True})
    assert not await evaluate(sessions)
    await save(api, 3, 100, month="2027-01")
    async with sessions() as db, db.begin():
        db.add(tx(2, "2027-01-01", -100, 3))
    assert not await evaluate(sessions)
    (next_month,) = await evaluate(sessions, today=date(2027, 1, 1))
    assert next_month.type == "budget_100" and next_month.id != notice.id
