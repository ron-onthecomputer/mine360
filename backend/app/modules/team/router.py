"""User accounts (ADD-22) and the site chat (ADD-33)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.core.permissions import Role
from app.modules.team import service
from app.modules.team.schemas import (
    ChatAckOut,
    ChatMessageOut,
    CreateUserRequest,
    SendChatMessageRequest,
    SetPasswordRequest,
    UpdateUserRequest,
    UserAccount,
)

router = APIRouter(tags=["team"])

AccountManager = Annotated[AuthUser, Depends(require_permission("user.manage", "user.manage.crew"))]
Chatter = Annotated[AuthUser, Depends(require_permission("chat.use"))]


@router.get("/users", response_model=Page[UserAccount], summary="Accounts I may manage")
async def list_accounts(
    user: AccountManager,
    session: SessionDep,
    params: PageParamsDep,
    section_id: str | None = None,
    role: Role | None = None,
) -> Page[UserAccount]:
    items, cursor = await service.list_accounts(session, user, params, section_id=section_id, role=role)
    return Page[UserAccount](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post("/users", response_model=UserAccount, status_code=status.HTTP_201_CREATED, summary="Create an account")
async def create_account(
    body: CreateUserRequest, request: Request, user: AccountManager, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> UserAccount:  # fmt: skip
    result = await service.create_account(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result, status_code=status.HTTP_201_CREATED)


@router.patch("/users/{user_id}", response_model=UserAccount, summary="Edit an account")
async def update_account(
    user_id: str, body: UpdateUserRequest, request: Request, user: AccountManager, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> UserAccount:  # fmt: skip
    result = await service.update_account(session, user, user_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.delete(
    "/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response, summary="Delete an account"
)
async def delete_account(
    user_id: str, request: Request, user: AccountManager, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> Response:
    await service.delete_account(session, user, user_id, now=clock.now(), app=client_app(request))
    await idem.commit(session, None, status_code=status.HTTP_204_NO_CONTENT)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/users/{user_id}/deactivate", response_model=UserAccount, summary="Suspend an account (ends its sessions)"
)
async def deactivate(
    user_id: str, request: Request, user: AccountManager, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> UserAccount:
    result = await service.set_active(session, user, user_id, active=False, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/users/{user_id}/activate", response_model=UserAccount, summary="Unsuspend an account")
async def activate(
    user_id: str, request: Request, user: AccountManager, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> UserAccount:
    result = await service.set_active(session, user, user_id, active=True, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/users/{user_id}/password", response_model=UserAccount, summary="Set a new password (ends sessions)")
async def set_password(
    user_id: str, body: SetPasswordRequest, request: Request, user: AccountManager, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> UserAccount:  # fmt: skip
    result = await service.set_password(session, user, user_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/chat/messages", response_model=Page[ChatMessageOut], summary="Site chat, newest first")
async def list_messages(user: Chatter, session: SessionDep, params: PageParamsDep) -> Page[ChatMessageOut]:
    items, cursor = await service.list_messages(session, user, params)
    return Page[ChatMessageOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/chat/messages", response_model=ChatMessageOut, status_code=status.HTTP_201_CREATED, summary="Send a message"
)
async def send_message(
    body: SendChatMessageRequest, request: Request, user: Chatter, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> ChatMessageOut:  # fmt: skip
    result = await service.send_message(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result, status_code=status.HTTP_201_CREATED)


@router.post("/chat/messages/{message_id}/ack", response_model=ChatMessageOut, summary="Acknowledge a message")
async def acknowledge(
    message_id: str, user: Chatter, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> ChatMessageOut:
    result = await service.acknowledge(session, user, message_id, now=clock.now())
    return await idem.commit(session, result)


@router.get("/chat/messages/{message_id}/acks", response_model=list[ChatAckOut], summary="Who acknowledged")
async def list_acks(message_id: str, user: Chatter, session: SessionDep) -> list[ChatAckOut]:
    return await service.list_acks(session, user, message_id)
