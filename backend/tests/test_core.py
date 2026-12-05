from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta, timezone
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.core.clock import FixedClock, local_date, local_day_bounds, to_iso_utc
from app.core.config import Settings
from app.core.ids import new_id
from app.core.security import JwtKeys, create_access_token, decode_access_token

# --- clock -------------------------------------------------------------------------------------


def test_iso_utc_uses_z_and_drops_zero_microseconds() -> None:
    assert to_iso_utc(datetime(2026, 11, 28, 5, 0, tzinfo=UTC)) == "2026-11-28T05:00:00Z"
    assert to_iso_utc(datetime(2026, 11, 28, 5, 0, 0, 250_000, tzinfo=UTC)) == "2026-11-28T05:00:00.250Z"


def test_iso_utc_converts_other_offsets_to_utc() -> None:
    harare_seven = datetime(2026, 11, 28, 7, 0, tzinfo=timezone(timedelta(hours=2)))

    assert to_iso_utc(harare_seven) == "2026-11-28T05:00:00Z"


def test_naive_datetimes_are_rejected() -> None:
    with pytest.raises(ValueError, match="Naive"):
        to_iso_utc(datetime(2026, 11, 28, 5, 0))  # noqa: DTZ001
    with pytest.raises(ValueError, match="Naive"):
        FixedClock(datetime(2026, 11, 28, 5, 0))  # noqa: DTZ001


def test_local_date_uses_harare_time() -> None:
    # 22:30 UTC is 00:30 the next day in Harare (UTC+2).
    assert local_date(datetime(2026, 11, 28, 22, 30, tzinfo=UTC)) == date(2026, 11, 29)


def test_local_day_bounds_are_half_open_utc() -> None:
    start, end = local_day_bounds(date(2026, 11, 28))

    assert start == datetime(2026, 11, 27, 22, 0, tzinfo=UTC)
    assert end == datetime(2026, 11, 28, 22, 0, tzinfo=UTC)


def test_fixed_clock_moves_only_when_told() -> None:
    clock = FixedClock(datetime(2026, 11, 28, 5, 0, tzinfo=UTC))
    clock.advance(timedelta(minutes=18))

    assert clock.now() == datetime(2026, 11, 28, 5, 18, tzinfo=UTC)


# --- ids ---------------------------------------------------------------------------------------


def test_ids_are_time_ordered_uuid7() -> None:
    ids = [new_id() for _ in range(50)]

    assert all(uuid.UUID(value).version == 7 for value in ids)
    assert ids == sorted(ids)
    assert len(set(ids)) == len(ids)


# --- settings ----------------------------------------------------------------------------------


def _settings(**values: object) -> Settings:
    return Settings(_env_file=None, **values)  # type: ignore[arg-type]


def test_cors_origins_are_split_from_a_comma_list() -> None:
    settings = _settings(cors_origins="http://localhost:5171, https://manage.mine360.app/")

    assert settings.cors_origins == ["http://localhost:5171", "https://manage.mine360.app"]


def test_database_url_must_use_asyncpg() -> None:
    with pytest.raises(ValidationError, match="PostgreSQL address"):
        _settings(database_url="mysql://mine360@localhost/mine360")


def test_unknown_timezone_is_rejected() -> None:
    with pytest.raises(ValidationError, match="timezone"):
        _settings(default_timezone="Mars/Olympus")


def test_production_refuses_development_defaults() -> None:
    with pytest.raises(ValidationError) as error:
        _settings(env="production")

    message = str(error.value)
    assert "JWT_SECRET" in message
    assert "COOKIE_SECURE" in message
    assert "SEED_DEMO" in message
    assert "CORS_ORIGINS" in message
    assert "JWT_ALGORITHM must be RS256" in message


def test_production_accepts_safe_settings(rs256_files: tuple[Path, Path]) -> None:
    settings = _settings(
        env="production",
        jwt_secret="x" * 48,
        jwt_algorithm="RS256",
        jwt_private_key_file=rs256_files[0],
        jwt_public_key_file=rs256_files[1],
        cookie_secure=True,
        seed_demo=False,
        cors_origins="https://employee.mine360.app,https://manage.mine360.app",
    )

    assert settings.env == "production"


# --- access tokens: HS256 in development, RS256 in production ------------------------------------------


def test_rs256_tokens_round_trip_and_reject_other_signers(rs256_files: tuple[Path, Path]) -> None:
    keys = _settings(jwt_algorithm="RS256", jwt_private_key_file=rs256_files[0],
                     jwt_public_key_file=rs256_files[1]).jwt_keys  # fmt: skip
    now = datetime(2026, 11, 28, 5, 0, tzinfo=UTC)
    token = create_access_token(user_id="usr_x", tenant_id="ten_x", now=now, ttl_s=600, keys=keys)
    forged = create_access_token(user_id="usr_x", tenant_id="ten_x", now=now, ttl_s=600, keys=JwtKeys.hs256("x" * 48))

    claims = decode_access_token(token, now=now, keys=keys)

    assert keys.algorithm == "RS256" and "PRIVATE KEY" in keys.signing_key
    assert claims is not None and claims.user_id == "usr_x"
    assert decode_access_token(forged, now=now, keys=keys) is None  # an HS256 token is refused
    assert decode_access_token(token, now=now + timedelta(seconds=601), keys=keys) is None


def test_rs256_needs_its_key_files(tmp_path: Path) -> None:
    with pytest.raises(ValidationError, match="JWT_PRIVATE_KEY_FILE"):
        _settings(jwt_algorithm="RS256", jwt_private_key_file=tmp_path / "missing.pem")


def test_cross_site_cookies_need_secure() -> None:
    """Apps and API on different sites (Vercel + Render) need SameSite=None, which needs Secure."""
    with pytest.raises(ValidationError, match="COOKIE_SAMESITE=none needs COOKIE_SECURE"):
        _settings(env="production", cookie_samesite="none", cookie_secure=False)
    assert _settings(cookie_samesite="none").cookie_samesite == "none"


def test_hosting_connection_strings_are_accepted_as_given() -> None:
    """Neon gives postgresql://…?sslmode=require&channel_binding=require; asyncpg needs another form."""
    neon = "postgresql://u:p@ep-x.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
    assert _settings(database_url=neon).database_url == "postgresql+asyncpg://u:p@ep-x.aws.neon.tech/neondb?ssl=require"
    mangled = '"postgresql+asyncpg://u:p@h/db?sslmode=require&channel_binding=require?ssl=require"'
    assert _settings(database_url=mangled).database_url == "postgresql+asyncpg://u:p@h/db?ssl=require"
    assert _settings(database_url="postgres://u:p@h/db").database_url == "postgresql+asyncpg://u:p@h/db"
