"""File storage (receipts, report photos) behind a small interface; local disk for the MVP.

Files are served by GET /api/v1/files/{key}?exp=&sig= with an HMAC-signed, expiring link, so an
<img> tag can show them without a bearer token and links cannot be guessed or reused forever.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import re
from datetime import datetime, timedelta
from pathlib import Path

from app.core.errors import Problem
from app.core.ids import new_id

SIGNED_URL_TTL = timedelta(hours=1)
_KEY = re.compile(r"^[A-Za-z0-9_.-]{1,128}$")

# Accepted uploads, recognised by their first bytes (never by the name or the declared type).
_SIGNATURES: list[tuple[bytes, int, str, str]] = [
    (b"\xff\xd8\xff", 0, "image/jpeg", ".jpg"),
    (b"\x89PNG\r\n\x1a\n", 0, "image/png", ".png"),
    (b"WEBP", 8, "image/webp", ".webp"),
    (b"%PDF-", 0, "application/pdf", ".pdf"),
]
CONTENT_TYPES = {ext: mime for _, _, mime, ext in _SIGNATURES} | {".svg": "image/svg+xml"}


def sniff(data: bytes) -> tuple[str, str] | None:
    """(content type, extension) for an accepted file type, else None."""
    for magic, offset, mime, ext in _SIGNATURES:
        if data[offset : offset + len(magic)] == magic:
            return mime, ext
    return None


class LocalStorage:
    def __init__(self, root: Path) -> None:
        self.root = root

    def save(self, data: bytes, extension: str, *, key: str | None = None) -> str:
        key = key or f"{new_id()}{extension}"
        if not _KEY.match(key):
            raise ValueError(f"Bad storage key: {key}")
        self.root.mkdir(parents=True, exist_ok=True)
        (self.root / key).write_bytes(data)
        return key

    def path(self, key: str) -> Path | None:
        if not _KEY.match(key):
            return None
        path = self.root / key
        return path if path.is_file() else None


def _signature(key: str, expires: int, secret: str) -> str:
    return hmac.new(secret.encode(), f"{key}:{expires}".encode(), hashlib.sha256).hexdigest()[:32]


def signed_url(base_url: str, key: str, *, secret: str, now: datetime) -> str:
    expires = int((now + SIGNED_URL_TTL).timestamp())
    return f"{base_url.rstrip('/')}/api/v1/files/{key}?exp={expires}&sig={_signature(key, expires, secret)}"


def verify_signature(key: str, expires: int, signature: str, *, secret: str, now: datetime) -> bool:
    return expires >= int(now.timestamp()) and hmac.compare_digest(signature, _signature(key, expires, secret))


def decode_photo(data_url: str, *, field: str = "photo", max_bytes: int = 1_000_000) -> tuple[bytes, str]:
    """A JPEG/PNG/WebP data URL from the phone → (bytes, extension). CONTRACT-PROPOSAL: ≤ 1 MB."""
    match = re.match(r"^data:image/[a-z+.-]+;base64,(.+)$", data_url, re.DOTALL)
    if match is None:
        raise Problem("VALIDATION_ERROR", "The photo is not a valid image.", [(field, "Send a JPEG data URL")])
    try:
        data = base64.b64decode(match.group(1), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise Problem("VALIDATION_ERROR", "The photo is not a valid image.", [(field, "Invalid image data")]) from exc
    if len(data) > max_bytes:
        raise Problem("VALIDATION_ERROR", "The photo is too large.", [(field, "At most 1 MB")])
    kind = sniff(data)
    if kind is None or kind[0] == "application/pdf":
        raise Problem("VALIDATION_ERROR", "The photo is not a valid image.", [(field, "JPEG, PNG or WebP only")])
    return data, kind[1]
