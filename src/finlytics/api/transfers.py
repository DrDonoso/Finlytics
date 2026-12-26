"""Review proposed internal transfers without modifying the underlying entries."""

from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from finlytics.api.deps import get_db
from finlytics.api.schemas import TransferDecision, TransferPage, TransferSaved
from finlytics.contracts import TransferStatus
from finlytics.db.queries import transfers

router = APIRouter(prefix="/transfers", tags=["transfers"])


@router.get("", response_model=TransferPage)
async def list_transfers(
    status: TransferStatus = "pending",
    transaction_id: int | None = Query(None, gt=0),
    from_date: date | None = Query(None, alias="from"),
    to_date: date | None = Query(None, alias="to"),
    account_id: int | None = Query(None, gt=0),
    category_id: int | None = Query(None, gt=0),
    flow: Literal["expense", "income"] | None = None,
    tag: list[str] | None = Query(None),
    merchant: str | None = None,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
) -> TransferPage:
    items, total = await transfers.list_pairs(
        db, status, transaction_id=transaction_id, limit=limit, offset=offset,
        from_date=from_date, to_date=to_date, account_id=account_id, category_id=category_id,
        flow=flow, tags=tag, merchant=merchant,
    )
    return TransferPage.model_validate({"items": items, "total": total})


@router.put("/{pair_id}")
async def review_transfer(
    pair_id: int, body: TransferDecision, db: AsyncSession = Depends(get_db),
) -> TransferSaved:
    try:
        saved = await transfers.decide(db, pair_id, body.expected_status, body.status)
    except transfers.TransferConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    if not saved:
        raise HTTPException(404, "Transfer not found.")
    return TransferSaved(id=pair_id, status=body.status)
