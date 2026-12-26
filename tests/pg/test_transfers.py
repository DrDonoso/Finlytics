"""Transfer matching uses PostgreSQL date arithmetic, unique indexes and row locks."""

import asyncio
from datetime import date, timedelta
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import func, select

from finlytics.api import imports
from finlytics.assistant.tools import ToolContext, execute_tool
from finlytics.db.models import Account, ImportRun, Transaction, TransferPair
from finlytics.db.queries import budgets
from finlytics.db.queries.transfers import propose_import
from finlytics.db.repository import create_opening_balance_tx
from finlytics.notifications import push
from finlytics.notifications.detectors import TransferDetector
from finlytics.notifications.messages import render_notification_text
from finlytics.notifications.service import evaluate_notifications
from tests.pg.support import ingest, run_alembic, tx
from tests.pg.test_backup import api, owner


async def save(client, account, *lines):
    response = await client.post("/api/imports/confirm", json={
        "account_name": account, "source_filename": "example.pdf",
        "transactions": [line.model_dump(mode="json") for line in lines],
    })
    assert response.status_code == 200, response.text
    return response.json()["transfer_proposals"]


async def review(client, pair, status):
    return await client.put(f"/api/transfers/{pair['id']}", json={
        "expected_status": pair["status"], "status": status,
    })


async def test_history_and_incremental_matching_agree_at_the_calendar_boundaries(
    sessions, accounts, database,
):
    first, second = accounts
    day = date(2025, 12, 31)
    async with sessions() as db, db.begin():
        broker = Account(name="Investments", type="broker")
        card = Account(name="Card", type="credit")
        db.add_all([broker, card])
        await create_opening_balance_tx(db, second, "EUR", 300, day)
    await ingest(sessions, first, [
        tx(transaction_date=day, amount=Decimal(-300)),
        tx(transaction_date=day, amount=Decimal(300)),
        tx(transaction_date=day, amount=Decimal(0)),
    ])
    for account in (broker.id, card.id):
        await ingest(sessions, account, [tx(transaction_date=day, amount=Decimal(300))])
    await ingest(sessions, second, [
        *(tx(transaction_date=day + timedelta(days=days), amount=Decimal(300))
          for days in (-6, -5, 0, 5, 6)),
        tx(transaction_date=day, amount=Decimal("300.01")),
        tx(transaction_date=day, amount=Decimal(300), description="Other currency", currency="USD"),
        tx(transaction_date=day, amount=Decimal(0)),
    ])
    async with sessions() as db, db.begin():
        debit = (await db.execute(select(Transaction).where(Transaction.amount < 0))).scalar_one()
        assert await propose_import(db, debit.import_run_id) == 3
        incremental = set((await db.execute(
            select(TransferPair.debit_id, Transaction.transaction_date)
            .join(Transaction, TransferPair.credit_id == Transaction.id)
        )).all())
        assert incremental == {(debit.id, day + timedelta(days=n)) for n in (-5, 0, 5)}

    run_alembic(database, "downgrade", "0032")
    run_alembic(database, "upgrade", "head")
    async with sessions() as db:
        history = (await db.execute(
            select(TransferPair.debit_id, Transaction.transaction_date, TransferPair.status)
            .join(Transaction, TransferPair.credit_id == Transaction.id)
        )).all()
    assert set(history) == {(ident, when, "pending") for ident, when in incremental}


async def test_late_match_competition_rejection_and_deletion(sessions, accounts):
    credit = tx(amount=Decimal(300), description="From BBVA")
    debit = tx(amount=Decimal(-300), description="Transfer", detail="ES7921000813610123456789")
    async with api(sessions, await owner(sessions)) as client:
        assert await save(client, "Revolut", credit) == 0
        assert await save(client, "BBVA", debit, debit.model_copy(update={"allow_duplicate": True})) == 2
        page = (await client.get("/api/transfers?limit=1")).json()
        assert page["total"] == 2 and page["items"][0]["competing"]
        a, b = (await client.get("/api/transfers")).json()["items"]
        assert a["account_reference"] and "ES7921000813610123456789" not in str(a)
        assert (await review(client, a, "rejected")).status_code == 200
        assert await save(client, "BBVA", debit) == 0
        [remaining] = (await client.get("/api/transfers")).json()["items"]
        assert remaining["id"] == b["id"] and not remaining["competing"]
        assert (await review(client, b, "confirmed")).status_code == 200
        assert (await review(client, b, "rejected")).status_code == 409
        assert await save(client, "Revolut", credit) == 0
        [confirmed] = (await client.get("/api/transfers?status=confirmed")).json()["items"]
        patch = f"/api/transactions/{confirmed['debit']['transaction_id']}"
        assert (await client.patch(patch, json={"amount": -100})).status_code == 409
        changed = await client.patch(patch, json={"merchant": "Bank", "amount": -300})
        assert changed.json()["transfer_status"] == "confirmed"
        assert (await review(client, confirmed, "pending")).status_code == 200
        assert (await client.patch(patch, json={"amount": -100})).json()["transfer_status"] is None
        assert (await client.get("/api/transfers")).json()["total"] == 0
        [rejected] = (await client.get("/api/transfers?status=rejected")).json()["items"]
        assert (await review(client, rejected, "pending")).status_code == 200
        assert (await review(client, a, "confirmed")).status_code == 200
        deleted = await client.delete(f"/api/statements/month?year=2025&month=3&account_id={accounts[1]}")
        assert deleted.json() == {"deleted": 1}
        assert (await client.get("/api/transfers?status=confirmed")).json()["total"] == 0
        assert all(not t["transfer_status"] for t in (await client.get("/api/transactions")).json()["items"])


async def test_simultaneous_imports_and_conflicting_confirmations(sessions, accounts):
    async with api(sessions, await owner(sessions)) as client:
        assert sorted(await asyncio.gather(
            save(client, "BBVA", tx()),
            save(client, "Revolut", tx(amount=Decimal("42.50"))),
        )) == [0, 1]
        assert await save(client, "Revolut", tx(amount=Decimal("42.50"), description="Refund")) == 1
        pairs = (await client.get("/api/transfers")).json()["items"]
        responses = await asyncio.gather(*(review(client, item, "confirmed") for item in pairs))
        assert sorted(r.status_code for r in responses) == [200, 409]
        assert (await client.get("/api/transfers")).json()["total"] == 0
        [confirmed] = (await client.get("/api/transfers?status=confirmed")).json()["items"]
        assert (await review(client, confirmed, "pending")).status_code == 200
        assert (await client.get("/api/transfers")).json()["total"] == 2


async def test_one_alert_for_reviewable_pairs_until_the_last_is_resolved(sessions, accounts, monkeypatch):
    monkeypatch.setattr("finlytics.notifications.service.REGISTRY", [TransferDetector()])
    user = await owner(sessions)

    async def evaluate():
        async with sessions() as db:
            return await evaluate_notifications(db, user.id)

    async with api(sessions, user) as client:
        await save(client, "BBVA", tx(amount=Decimal(-100)), tx(amount=Decimal(-300)))
        assert not await evaluate()
        await save(client, "Revolut", tx(amount=Decimal(100)))
        await save(client, "Revolut", tx(amount=Decimal(300)))
        refresh, worker = await asyncio.gather(evaluate(), evaluate())
        [notice] = refresh + worker
        assert notice.body_args == {"count": 2}
        assert notice.action_link == "/transactions?transfers=pending"
        assert "Traspasos por revisar" in render_notification_text(notice)
        for locale, title in (("en", "Transfers to review"), ("es", "Traspasos por revisar")):
            alert = push.Alert(notice.id, notice.source, notice.type, notice.title_args, notice.action_link)
            message = push.alert_message([alert], "https://example.test", locale, 1)["notification"]
            assert message["title"] == title
            assert message["navigate"].endswith(f"/transactions?transfers=pending&notif={notice.id}")
            assert "300" not in message["body"] and "BBVA" not in message["body"]

        await client.post(f"/api/notifications/{notice.id}/read")
        pairs = (await client.get("/api/transfers")).json()["items"]
        older, newer = sorted(pairs, key=lambda pair: pair["id"])
        assert (await review(client, newer, "confirmed")).is_success
        # This competes with a confirmed match, so it must not create a new alert.
        assert await save(client, "Revolut", tx(amount=Decimal(300), description="Refund")) == 0
        [remaining] = (await client.get("/api/notifications")).json()
        assert remaining["id"] == notice.id and remaining["read_at"]
        assert remaining["body_args"] == {"count": 1}
        assert (await review(client, older, "rejected")).is_success
        assert (await client.get("/api/notifications")).json() == []

        assert await save(client, "BBVA", tx(amount=Decimal(-100), description="New debit")) == 1
        [fresh] = (await client.get("/api/notifications")).json()
        assert fresh["id"] != notice.id and fresh["read_at"] is None
        await client.post(f"/api/notifications/{fresh['id']}/dismiss")
        assert (await client.get("/api/notifications")).json() == []


async def test_only_a_real_amount_change_creates_or_invalidates_a_match(sessions, accounts):
    async with api(sessions, await owner(sessions)) as client:
        await save(client, "BBVA", tx(amount=Decimal(-100)))
        await save(client, "Revolut", tx(amount=Decimal(-100), description="Transfer"))
        assert (await client.get("/api/transfers")).json()["total"] == 0
        [entry] = (await client.get(f"/api/transactions?account_id={accounts[1]}")).json()["items"]
        path = f"/api/transactions/{entry['id']}"
        assert (await client.patch(path, json={"amount": 100})).json()["transfer_status"] == "pending"
        [pair] = (await client.get("/api/transfers")).json()["items"]
        updated = await client.patch(path, json={"amount": 100, "description": "From BBVA"})
        assert updated.json()["transfer_status"] == "pending"
        [same] = (await client.get("/api/transfers")).json()["items"]
        assert same["id"] == pair["id"] and same["account_reference"]
        await client.patch(path, json={"amount": 99.99})
        assert (await review(client, pair, "confirmed")).status_code == 404


async def test_matching_failure_rolls_back_only_the_failing_file(sessions, accounts, monkeypatch):
    async with api(sessions, await owner(sessions)) as client:
        await save(client, "BBVA", tx())
        async with sessions() as db:
            count = await db.scalar(select(func.count()).select_from(ImportRun))
        enqueue = AsyncMock()
        monkeypatch.setattr(imports, "enqueue_import_summary", enqueue)

        async def fail_after_matching(db, run_id):
            assert await propose_import(db, run_id) == 1
            raise RuntimeError("Matching failed")

        monkeypatch.setattr(imports, "propose_import", fail_after_matching)
        with pytest.raises(RuntimeError, match="Matching failed"):
            await save(client, "Revolut", tx(amount=Decimal("42.50")))
        enqueue.assert_not_awaited()
    async with sessions() as db:
        assert await db.scalar(select(func.count()).select_from(ImportRun)) == count
        assert await db.scalar(select(func.count()).select_from(Transaction)) == 1
        assert await db.scalar(select(func.count()).select_from(TransferPair)) == 0


async def test_spending_and_cashflow_stay_consistent_across_months_and_views(sessions, accounts):
    user = await owner(sessions)
    async with api(sessions, user) as client:
        await save(client, "BBVA",
                   tx(amount=Decimal(-100), merchant="Shop", description="Transfer to someone else"),
                   tx(amount=Decimal(-300), merchant="Bank", transaction_date=date(2025, 3, 31)))
        await save(client, "Revolut", tx(amount=Decimal(300), transaction_date=date(2025, 4, 5)))
        [pair] = (await client.get("/api/transfers")).json()["items"]
        assert pair["days_apart"] == 5 and not pair["account_reference"]

        async def summary(endpoint="overview", view="spending", **filters):
            response = await client.get(f"/api/summary/{endpoint}", params={"view": view, **filters})
            assert response.status_code == 200, response.text
            return response.json()

        pending = await summary()
        before = await summary("by-account", "cashflow")
        assert pending["total_expense"] == 400 and pending["total_income"] == 300
        assert (await review(client, pair, "confirmed")).status_code == 200
        totals = await summary()
        assert totals["total_expense"] == totals["top_category"]["amount"] == 100
        assert totals["total_income"] == 0 and totals["excluded_transfers"] == 2
        assert await summary(view="cashflow") == pending
        assert await summary("by-account", "cashflow") == before
        assert (await summary(account_id=accounts[0]))["total_expense"] == 100
        assert (await summary(account_id=accounts[1]))["total_income"] == 0
        scope = {"status": "confirmed", "from": "2025-04-01", "account_id": accounts[1]}
        [both] = (await client.get("/api/transfers", params=scope)).json()["items"]
        assert both["debit"]["transaction_date"] == "2025-03-31"
        assert (await client.get("/api/transfers", params={**scope, "flow": "expense"})).json()["total"] == 0
        assert (await summary("by-month"))[-1] == {"month": "2025-04", "expense": 0, "income": 0, "net": 0}
        assert (await summary("by-day"))[-2]["expense"] == 0
        assert (await summary("by-category"))[0]["amount"] == 100
        assert (await summary("by-merchant")) == [{"merchant": "Shop", "count": 1, "amount": 100}]
        assert (await summary("cashflow"))["total_expense"] == 100
        assert (await summary("cashflow", "cashflow"))["total_expense"] == 400
        assert (await client.get("/api/transactions")).json()["total"] == 3
        detail = (await client.get("/api/transactions?view=spending")).json()
        assert detail["total"] == totals["num_transactions"] == 1
        assert detail["items"][0]["merchant"] == "Shop"
        async with sessions() as db:
            assert list((await budgets.spending(db, {date(2025, 3, 1)})).values()) == [100]
            ctx = ToolContext(session=db, user_id=user.id, today=date(2025, 4, 30))
            answer = await execute_tool("get_spending_summary", {}, ctx)
            assert answer["total_expense"] == 100 and answer["savings_rate_pct"] is None
            assert (await execute_tool("get_cashflow", {}, ctx))["total_expense"] == 400
        assert (await review(client, {**pair, "status": "confirmed"}, "pending")).status_code == 200
        assert await summary() == pending
