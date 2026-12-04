"""Identifiers: UUIDv7 strings (time-ordered, so new rows sort after old ones)."""

from __future__ import annotations

import uuid_utils


def new_id() -> str:
    return str(uuid_utils.uuid7())
