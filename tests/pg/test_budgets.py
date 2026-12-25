import asyncio
from datetime import date
from decimal import Decimal

from sqlalchemy import select

from finlytics.api.budgets import set_limit
from finlytics.api.schemas import BudgetLimitIn
from finlytics.db.models import Category, CategoryBudget, User
from finlytics.notifications.detectors import BudgetDetector
from finlytics.notifications.service import evaluate_notifications
from tests.pg.support import ingest, tx


async def test_concurrent_first_saves_and_import_evaluations_share_one_alert(sessions, accounts, monkeypatch):
    monkeypatch.setattr("finlytics.notifications.service.REGISTRY", [BudgetDetector()])
    async with sessions() as db, db.begin():
        user = User(username="owner", password_hash="-", budget_alerts_enabled=True)
        db.add(user)
        category_id = await db.scalar(select(Category.id).where(Category.name == "Groceries"))

    async def save():
        async with sessions() as db:
            await set_limit("2025-03", category_id, BudgetLimitIn(currency="EUR", amount=Decimal(50)), db, user)

    async def evaluate():
        async with sessions() as db:
            return await evaluate_notifications(db, user.id, today=date(2025, 3, 15))

    await asyncio.gather(save(), save())
    async with sessions() as db:
        assert list(await db.scalars(select(CategoryBudget.amount))) == [Decimal(50)]
    assert not await evaluate()
    assert await ingest(sessions, accounts[0], [tx()]) == (1, 0)
    refresh, worker = await asyncio.gather(evaluate(), evaluate())
    (alert,) = refresh + worker
    assert alert.type == "budget_80"
    assert await ingest(sessions, accounts[0], [tx()]) == (0, 1)
    assert not await evaluate()
