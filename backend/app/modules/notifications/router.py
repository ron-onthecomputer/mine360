"""GET /notifications, POST /notifications/{id}/ack."""

from __future__ import annotations

from fastapi import APIRouter

from app.core.auth import CurrentUser
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.modules.notifications import service
from app.modules.notifications.schemas import NotificationOut

router = APIRouter(tags=["notifications"])


@router.get("/notifications", response_model=Page[NotificationOut], summary="Notifications for me, newest first")
async def list_notifications(user: CurrentUser, session: SessionDep, params: PageParamsDep) -> Page[NotificationOut]:
    items, cursor = await service.list_notifications(session, user, params)
    return Page[NotificationOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post("/notifications/{notification_id}/ack", response_model=NotificationOut, summary="Acknowledge")
async def acknowledge(
    notification_id: str, user: CurrentUser, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> NotificationOut:
    result = await service.acknowledge(session, user, notification_id, now=clock.now())
    return await idem.commit(session, result)
