"""GET /api/v1/files/{key}?exp=&sig= — stored files behind signed, expiring links."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query
from fastapi.responses import FileResponse

from app.core.deps import ClockDep, SettingsDep, StorageDep
from app.core.errors import Problem
from app.core.storage import CONTENT_TYPES, verify_signature

router = APIRouter(tags=["files"])


@router.get("/files/{key}", summary="A stored file (signed link from a response)", response_class=FileResponse)
async def get_file(
    key: str,
    storage: StorageDep,
    settings: SettingsDep,
    clock: ClockDep,
    exp: Annotated[int, Query()],
    sig: Annotated[str, Query()],
) -> FileResponse:
    if not verify_signature(key, exp, sig, secret=settings.jwt_secret, now=clock.now()):
        raise Problem("FORBIDDEN", "This link has expired or is not valid. Reload the page for a new one.")
    path = storage.path(key)
    if path is None:
        raise Problem("NOT_FOUND", "File not found.")
    media_type = CONTENT_TYPES.get(path.suffix.lower(), "application/octet-stream")
    return FileResponse(
        path,
        media_type=media_type,
        headers={
            "X-Content-Type-Options": "nosniff",
            # Stored files never run scripts, whatever they contain.
            "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
            "Cache-Control": "private, max-age=3600",
        },
    )
