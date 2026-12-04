"""Wire models, mirroring packages/schemas/src/auth.ts."""

from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, StringConstraints

from app.core.permissions import Role


class Me(BaseModel):
    id: str
    name: str
    role: Role
    permissions: list[str]
    section_ids: list[str]
    tenant_id: str
    site_id: str
    # CONTRACT-PROPOSAL: the site's name for the top bar (Zod: nullish).
    site_name: str | None = None


class LoginRequest(BaseModel):
    phone_or_email: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    password: Annotated[str, StringConstraints(min_length=1)]


class LoginResponse(BaseModel):
    access_token: str
    me: Me


class RefreshResponse(BaseModel):
    # CONTRACT-PROPOSAL (CQ-01): the refreshed access token; the refresh token stays in the cookie.
    access_token: str
