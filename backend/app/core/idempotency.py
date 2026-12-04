"""Idempotency-Key handling for every mutating request (INV-09).

How a mutating route uses it:

    @router.post("/things", status_code=201)
    async def create(body: In, idem: IdempotencyDep, session: SessionDep, ...) -> Out:
        result = await service.create(session, ...)      # flushes, never commits
        return await idem.commit(session, result)          # stores the response + commits

- Missing header → 400 VALIDATION_ERROR.
- Same user + key + fingerprint (method, path, canonical body) → the stored response is replayed
  with `Idempotent-Replayed: true`, and the handler does not run.
- Same user + key, different fingerprint → 422 IDEMPOTENCY_KEY_REUSED.
- Only 2xx responses are stored, in the SAME transaction as the business write, so a rejected
  submission can be corrected and resent with its key, and a crash can never record a change
  without its key (or the reverse).
- Two concurrent requests with one key: the primary key (user_id, key) lets one commit; the
  other's whole transaction is rolled back and it replays the winner's response.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta
from typing import Annotated, Any

from fastapi import Depends, FastAPI, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import DateTime, Integer, String, delete
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column
from starlette.datastructures import UploadFile

from app.core.auth import CurrentUser
from app.core.clock import Clock
from app.core.db import Base
from app.core.deps import ClockDep, SessionDep, SettingsDep
from app.core.errors import Problem

IDEMPOTENCY_HEADER = "Idempotency-Key"
REPLAY_HEADER = "Idempotent-Replayed"
MAX_KEY_LENGTH = 200
_PK_CONSTRAINT = "pk_idempotency_records"


class IdempotencyRecord(Base):
    __tablename__ = "idempotency_records"

    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    key: Mapped[str] = mapped_column(String(MAX_KEY_LENGTH), primary_key=True)
    fingerprint: Mapped[str] = mapped_column(String(64))
    status_code: Mapped[int] = mapped_column(Integer)
    body: Mapped[Any | None] = mapped_column(JSONB(none_as_null=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class IdempotentReplay(Exception):
    """Raised to answer with a stored response instead of running the handler again."""

    def __init__(self, status_code: int, body: Any | None) -> None:
        super().__init__("idempotent replay")
        self.status_code = status_code
        self.body = body


def _sha256(data: bytes | str) -> str:
    return hashlib.sha256(data.encode() if isinstance(data, str) else data).hexdigest()


async def request_fingerprint(request: Request) -> str:
    """Method + path + body, independent of JSON key order or multipart boundaries."""
    content_type = request.headers.get("content-type", "")
    payload: Any
    if "multipart/form-data" in content_type or "application/x-www-form-urlencoded" in content_type:
        items: list[list[Any]] = []
        form = await request.form()
        for name, value in form.multi_items():
            if isinstance(value, UploadFile):
                data = await value.read()
                await value.seek(0)
                items.append([name, {"filename": value.filename, "type": value.content_type, "sha256": _sha256(data)}])
            else:
                items.append([name, value])
        payload = sorted(items, key=lambda item: json.dumps(item, sort_keys=True))
    else:
        raw = await request.body()
        if not raw.strip():
            payload = None
        else:
            try:
                payload = json.loads(raw)
            except ValueError:
                payload = {"unparsed_sha256": _sha256(raw)}
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return _sha256(f"{request.method.upper()} {request.url.path}\n{canonical}")


def _replay_or_reject(record: IdempotencyRecord, fingerprint: str) -> IdempotentReplay:
    if record.fingerprint != fingerprint:
        raise Problem(
            "IDEMPOTENCY_KEY_REUSED",
            "This Idempotency-Key was already used for a different request. Create a new key for a new submission.",
        )
    return IdempotentReplay(record.status_code, record.body)


class Idempotency:
    """The idempotency context of one mutating request."""

    def __init__(self, *, request: Request, user_id: str, key: str, fingerprint: str, clock: Clock) -> None:
        self.request = request
        self.user_id = user_id
        self.key = key
        self.fingerprint = fingerprint
        self.clock = clock

    def _status_code(self) -> int:
        route = self.request.scope.get("route")
        status = getattr(route, "status_code", None)
        return int(status) if status else 200

    async def commit[T](self, session: AsyncSession, result: T, *, status_code: int | None = None) -> T:
        """Stores the response next to the business write and commits both together.

        `status_code` overrides the route's status, when a handler answers differently (e.g. 200
        for an offline report the server already had).
        """
        if isinstance(result, BaseModel):
            body: Any = result.model_dump(mode="json", by_alias=True)
        else:
            body = jsonable_encoder(result)
        session.add(
            IdempotencyRecord(
                user_id=self.user_id,
                key=self.key,
                fingerprint=self.fingerprint,
                status_code=status_code or self._status_code(),
                body=body,
                created_at=self.clock.now(),
            )
        )
        try:
            await session.flush()
        except IntegrityError as exc:
            if _PK_CONSTRAINT not in str(exc.orig):
                raise
            # A concurrent request with the same key committed first: drop everything this
            # request did and answer as that request did.
            await session.rollback()
            winner = await session.get(IdempotencyRecord, (self.user_id, self.key), populate_existing=True)
            if winner is None:
                raise
            raise _replay_or_reject(winner, self.fingerprint) from None
        await session.commit()
        return result


async def idempotency(
    request: Request, user: CurrentUser, session: SessionDep, clock: ClockDep, settings: SettingsDep
) -> Idempotency:
    key = request.headers.get(IDEMPOTENCY_HEADER, "").strip()
    if not key:
        raise Problem("VALIDATION_ERROR", "Every change must send an Idempotency-Key header.", status=400)
    if len(key) > MAX_KEY_LENGTH:
        raise Problem(
            "VALIDATION_ERROR", f"The Idempotency-Key is longer than {MAX_KEY_LENGTH} characters.", status=400
        )

    fingerprint = await request_fingerprint(request)
    record = await session.get(IdempotencyRecord, (user.id, key))
    if record is not None:
        if record.created_at <= clock.now() - timedelta(days=settings.idempotency_ttl_days):
            await session.delete(record)
            await session.flush()
        else:
            raise _replay_or_reject(record, fingerprint)
    return Idempotency(request=request, user_id=user.id, key=key, fingerprint=fingerprint, clock=clock)


IdempotencyDep = Annotated[Idempotency, Depends(idempotency)]


async def purge_expired(session: AsyncSession, *, now: datetime, ttl_days: int) -> int:
    """Deletes keys older than the TTL (30 days). Returns the number removed."""
    result = await session.execute(
        delete(IdempotencyRecord).where(IdempotencyRecord.created_at <= now - timedelta(days=ttl_days))
    )
    await session.commit()
    return int(getattr(result, "rowcount", 0) or 0)


async def _replay_handler(_: Request, exc: Exception) -> Response:
    assert isinstance(exc, IdempotentReplay)
    headers = {REPLAY_HEADER: "true"}
    if exc.status_code == 204 or exc.body is None:
        return Response(status_code=exc.status_code, headers=headers)
    return JSONResponse(exc.body, status_code=exc.status_code, headers=headers)


def install_idempotency_handler(app: FastAPI) -> None:
    app.add_exception_handler(IdempotentReplay, _replay_handler)
