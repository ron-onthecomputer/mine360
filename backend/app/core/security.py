"""Passwords (Argon2id), access tokens (JWT) and opaque refresh tokens."""

from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.core.ids import new_id

JWT_ALGORITHM = "HS256"


@dataclass(frozen=True)
class JwtKeys:
    """How access tokens are signed and checked: HS256 with a shared secret in development, RS256
    with a private key (signing) and its public key (checking) in production."""

    algorithm: str
    signing_key: str
    verify_key: str

    @classmethod
    def hs256(cls, secret: str) -> JwtKeys:
        return cls("HS256", secret, secret)


_hasher = PasswordHasher()
# Verified against when the user does not exist, so a wrong identifier costs the same time as a
# wrong password (no account enumeration by timing).
_DUMMY_HASH = _hasher.hash("mine360-timing-equaliser")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerificationError, InvalidHashError):
        return False


def password_needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


@dataclass(frozen=True)
class AccessClaims:
    user_id: str
    tenant_id: str
    expires_at: datetime


def create_access_token(*, user_id: str, tenant_id: str, now: datetime, ttl_s: int, keys: JwtKeys) -> str:
    payload: dict[str, Any] = {
        "sub": user_id,
        "tid": tenant_id,
        "typ": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=ttl_s)).timestamp()),
        "jti": new_id(),
    }
    return jwt.encode(payload, keys.signing_key, algorithm=keys.algorithm)


def decode_access_token(token: str, *, now: datetime, keys: JwtKeys) -> AccessClaims | None:
    """The token's claims, or None when it is malformed, forged, expired or not an access token."""
    try:
        payload = jwt.decode(
            token,
            keys.verify_key,
            # Only the configured algorithm: a token signed any other way (e.g. "none") is refused.
            algorithms=[keys.algorithm],
            # Time claims are checked below against the injectable clock, not the wall clock.
            options={
                "verify_exp": False,
                "verify_iat": False,
                "verify_nbf": False,
                "require": ["sub", "tid", "typ", "exp", "iat"],
            },
        )
    except jwt.PyJWTError:
        return None
    issued_at, expires_at, now_s = int(payload["iat"]), int(payload["exp"]), int(now.timestamp())
    if payload.get("typ") != "access" or expires_at <= now_s or issued_at > now_s + 60:
        return None
    return AccessClaims(
        user_id=str(payload["sub"]),
        tenant_id=str(payload["tid"]),
        expires_at=datetime.fromtimestamp(int(payload["exp"]), tz=now.tzinfo),
    )


def new_refresh_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def normalise_phone(value: str) -> str:
    """'+263 77 100-0001' → '+263771000001' (sign-in ignores spaces and separators)."""
    return "".join(ch for ch in value if ch.isdigit() or ch == "+")
