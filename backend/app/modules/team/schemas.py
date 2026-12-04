"""Wire models mirroring packages/schemas/src/team.ts (CQ-50)."""

from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints

from app.core.permissions import Role
from app.core.types import UtcDateTime

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=120)]
Password = Annotated[str, Field(min_length=8, max_length=200)]


# --- accounts (ADD-22) -------------------------------------------------------------------------


class UserAccount(BaseModel):
    id: str
    name: str
    role: Role
    job: str | None
    section_ids: list[str]
    email: str | None
    phone: str | None
    active: bool
    can_sign_in: bool
    created_at: UtcDateTime


class CreateUserRequest(BaseModel):
    """A person without email or phone is crew that never signs in (rosters only)."""

    name: Name
    role: Role
    job: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None
    section_ids: list[Annotated[str, Field(min_length=1)]] = []
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None = None
    phone: Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)] | None = None
    password: Password | None = None


class UpdateUserRequest(BaseModel):
    """Only the fields sent change. Empty email or phone removes it (and the sign-in with it)."""

    name: Name | None = None
    role: Role | None = None
    job: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None
    section_ids: list[Annotated[str, Field(min_length=1)]] | None = None
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None = None
    phone: Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)] | None = None
    # A first password for a person who could not sign in yet; otherwise use /password.
    password: Password | None = None


class SetPasswordRequest(BaseModel):
    password: Password


# --- chat (ADD-33) ------------------------------------------------------------------------------


class ChatAuthor(BaseModel):
    id: str
    name: str
    role: Role
    job: str | None


class ChatMessageOut(BaseModel):
    id: str
    author: ChatAuthor
    body: str
    sent_at: UtcDateTime
    ack_count: int
    acked_by_me: bool
    mine: bool


class SendChatMessageRequest(BaseModel):
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class ChatAckOut(BaseModel):
    user_id: str
    name: str
    role: Role
    acknowledged_at: UtcDateTime
