"""Application settings, read from the environment and backend/.env."""

from __future__ import annotations

import re
from decimal import Decimal
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from app.core.security import JwtKeys

BACKEND_DIR = Path(__file__).resolve().parents[2]

# Development-only secret. Production refuses to start with it (see _production_guards).
DEV_JWT_SECRET = "dev-only-insecure-jwt-secret-change-me"  # noqa: S105

# The Vite dev servers (apps/*/vite.config.ts).
DEV_CORS_ORIGINS = [
    "http://localhost:5171",  # employee
    "http://localhost:5172",  # supervisor
    "http://localhost:5173",  # management
    "http://localhost:5174",  # admin
    "http://localhost:5175",  # executive (ADD-59)
]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        # .env.local (git-ignored) overrides .env, so a local run can use the local database while
        # .env keeps the hosted one. Real environment variables override both.
        env_file=(BACKEND_DIR / ".env", BACKEND_DIR / ".env.local"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    env: Literal["development", "test", "production"] = "development"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    database_url: str = "postgresql+asyncpg://mine360:mine360@localhost:5432/mine360"
    database_echo: bool = False

    # Signs file links always, and access tokens when JWT_ALGORITHM=HS256 (development).
    jwt_secret: str = DEV_JWT_SECRET
    jwt_algorithm: Literal["HS256", "RS256"] = "HS256"
    # RS256 (production): PEM files, readable only by the service user (docs/runbook-backend.md).
    jwt_private_key_file: Path | None = None
    jwt_public_key_file: Path | None = None
    jwt_access_ttl: int = Field(default=600, gt=0, description="Access token lifetime in seconds")
    jwt_refresh_ttl: int = Field(default=1_209_600, gt=0, description="Refresh token lifetime in seconds")

    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=lambda: list(DEV_CORS_ORIGINS))
    cookie_secure: bool = False
    # "none" when the apps and the API are on different sites (e.g. *.vercel.app and *.onrender.com):
    # the browser then still sends the refresh cookie. Needs COOKIE_SECURE=true; the Origin check stays.
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"

    default_timezone: str = "Africa/Harare"
    idempotency_ttl_days: int = Field(default=30, gt=0)

    seed_demo: bool = True
    simulators: bool = True
    upload_dir: Path = BACKEND_DIR / "var" / "uploads"
    # Cost per tonne prices issued diesel at this assumed rate until invoices are linked (stated in the report).
    diesel_usd_per_l: Decimal = Decimal("1.60")
    # ADD-60 (CQ-72, additions.md §L): cash outside the budget, and pay runs, above this total (USD) need
    # two different executives.
    approval_two_executives_above_usd: Decimal = Decimal("500.00")
    # ADD-79 (CQ-79): the forecast provider, called by the server only; "none" = "Forecast unavailable".
    weather_provider: Literal["open-meteo", "none"] = "open-meteo"

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, value: object) -> object:
        """CORS_ORIGINS is a comma-separated list in the environment."""
        if isinstance(value, str):
            return [origin.strip().rstrip("/") for origin in value.split(",") if origin.strip()]
        return value

    @field_validator("default_timezone")
    @classmethod
    def _known_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as exc:
            raise ValueError(f"Unknown timezone: {value}") from exc
        return value

    @field_validator("database_url", mode="before")
    @classmethod
    def _async_driver(cls, value: object) -> object:
        """Accepts a connection string as hosting providers give it (Neon, Render, Supabase:
        postgres:// or postgresql://, ?sslmode=require&channel_binding=require) and turns it into
        what asyncpg understands: postgresql+asyncpg://…?ssl=require."""
        if not isinstance(value, str):
            return value
        value = value.strip().strip('"').strip("'")
        for prefix in ("postgres://", "postgresql://"):
            if value.startswith(prefix):
                value = "postgresql+asyncpg://" + value[len(prefix) :]
        if not value.startswith("postgresql+asyncpg://"):
            raise ValueError("DATABASE_URL must be a PostgreSQL address: postgresql://… or postgresql+asyncpg://…")
        base, _, query = value.partition("?")
        params = [p for p in re.split(r"[?&]", query) if p]
        ssl = None
        kept: list[str] = []
        for param in params:
            key, _, val = param.partition("=")
            if key in ("sslmode", "ssl"):
                # asyncpg takes ssl=…; libpq's sslmode values map to it (disable stays off).
                ssl = ssl or (None if val in ("disable", "allow", "prefer") and key == "sslmode" else val)
            elif key in ("channel_binding",):
                continue  # libpq only; asyncpg would reject it
            else:
                kept.append(param)
        if ssl:
            kept.append(f"ssl={'require' if ssl in ('require', 'verify-ca', 'verify-full', 'true') else ssl}")
        return base + ("?" + "&".join(kept) if kept else "")
        return value

    @model_validator(mode="after")
    def _production_guards(self) -> Settings:
        if self.env != "production":
            return self
        problems: list[str] = []
        if self.jwt_secret == DEV_JWT_SECRET or len(self.jwt_secret) < 32:
            problems.append("JWT_SECRET must be set to a random value of at least 32 characters")
        if self.jwt_algorithm != "RS256":
            problems.append("JWT_ALGORITHM must be RS256 (keys from JWT_PRIVATE_KEY_FILE / JWT_PUBLIC_KEY_FILE)")
        if not self.cookie_secure:
            problems.append("COOKIE_SECURE must be true")
        if self.cookie_samesite == "none" and not self.cookie_secure:
            problems.append("COOKIE_SAMESITE=none needs COOKIE_SECURE=true")
        if self.seed_demo:
            problems.append("SEED_DEMO must be false (demo users never exist in production)")
        if any(origin.startswith("http://") for origin in self.cors_origins):
            problems.append("CORS_ORIGINS must all be https:// origins")
        if problems:
            raise ValueError("Unsafe production settings: " + "; ".join(problems))
        return self

    @model_validator(mode="after")
    def _rs256_keys(self) -> Settings:
        if self.jwt_algorithm == "RS256":
            for name in ("jwt_private_key_file", "jwt_public_key_file"):
                path = getattr(self, name)
                if path is None or not Path(path).is_file():
                    raise ValueError(f"{name.upper()} must point to a PEM file when JWT_ALGORITHM=RS256")
        return self

    @property
    def jwt_keys(self) -> JwtKeys:
        if self.jwt_algorithm == "HS256":
            return JwtKeys.hs256(self.jwt_secret)
        assert self.jwt_private_key_file is not None and self.jwt_public_key_file is not None
        return _rs256_keys(self.jwt_private_key_file, self.jwt_public_key_file)

    @property
    def timezone(self) -> ZoneInfo:
        return ZoneInfo(self.default_timezone)


@lru_cache
def _rs256_keys(private_file: Path, public_file: Path) -> JwtKeys:
    """Reads the PEM files once per process."""
    return JwtKeys("RS256", private_file.read_text(encoding="utf-8"), public_file.read_text(encoding="utf-8"))


@lru_cache
def get_settings() -> Settings:
    return Settings()
