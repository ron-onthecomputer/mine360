"""GET /equipment/{id}/track and the live positions WebSocket (SWITCHOVER.md §3)."""

from __future__ import annotations

import asyncio
import contextlib
from typing import Annotated

from fastapi import APIRouter, Depends, Query, WebSocket, WebSocketDisconnect

from app.core.auth import AuthUser, require_permission
from app.core.broadcaster import positions_channel
from app.core.deps import BroadcasterDep, ClockDep, SessionDep, SessionFactoryDep, SettingsDep
from app.core.types import UtcDateTime
from app.modules.telematics import service
from app.modules.telematics.schemas import PositionsSnapshotMessage, TrackPoint

router = APIRouter(tags=["telematics"])
ws_router = APIRouter(tags=["telematics"])

TrackViewer = Annotated[AuthUser, Depends(require_permission("map.view", "deployment.view"))]


@router.get("/equipment/{equipment_id}/track", response_model=list[TrackPoint], summary="Stored GPS fixes")
async def equipment_track(
    equipment_id: str,
    user: TrackViewer,
    session: SessionDep,
    clock: ClockDep,
    period_from: Annotated[UtcDateTime | None, Query(alias="from")] = None,
    period_to: Annotated[UtcDateTime | None, Query(alias="to")] = None,
) -> list[TrackPoint]:
    return await service.track(
        session, user, equipment_id, now=clock.now(), period_from=period_from, period_to=period_to
    )


@ws_router.websocket("/ws/sites/{site_id}/positions")
async def positions_socket(
    websocket: WebSocket,
    site_id: str,
    sessions: SessionFactoryDep,
    clock: ClockDep,
    settings: SettingsDep,
    broadcaster: BroadcasterDep,
) -> None:
    """First message: {type:"snapshot", items}; then {type:"position", …} updates. The token
    comes in the query string (browsers cannot set headers) and is never logged. Keep-alive is the
    protocol-level ping (uvicorn --ws-ping-interval 25), not a JSON message the client would reject."""
    # Accept first, so the browser sees our close code (4401/4403/4404) and not a failed handshake.
    await websocket.accept()
    token = websocket.query_params.get("token")
    async with sessions() as session:
        decision = await service.authorize_socket(
            session, token=token, site_id=site_id, now=clock.now(), keys=settings.jwt_keys
        )
        if decision.close_code is not None:
            await websocket.close(code=decision.close_code, reason=decision.reason)
            return
        items = await service.live_positions(session, site_id)

    async with broadcaster.subscribe(positions_channel(site_id)) as subscription:
        await websocket.send_json(PositionsSnapshotMessage(items=items).model_dump(mode="json"))

        async def pump() -> None:
            while True:
                remaining = (decision.expires_at - clock.now()).total_seconds() if decision.expires_at else None
                if remaining is not None and remaining <= 0:
                    # The access token expired: the client refreshes and reconnects (CQ-22).
                    await websocket.close(code=service.CLOSE_UNAUTHENTICATED, reason="Token expired")
                    return
                try:
                    message = await asyncio.wait_for(subscription.get(), timeout=remaining)
                except TimeoutError:
                    continue
                await websocket.send_json(message)

        sender = asyncio.create_task(pump())
        try:
            # Read until the client goes away (it sends nothing we act on).
            while True:
                incoming = await websocket.receive()
                if incoming["type"] == "websocket.disconnect" or sender.done():
                    break
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            sender.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await sender
