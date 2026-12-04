"""Section and self scope (INV-20): non-site-wide roles only reach their own sections."""

from __future__ import annotations

from collections.abc import Iterable

from app.core.auth import AuthUser
from app.core.errors import Problem


def can_see_section(user: AuthUser, section_id: str | None) -> bool:
    if user.site_wide:
        return True
    return section_id is not None and section_id in user.section_ids


def assert_section(user: AuthUser, section_id: str | None) -> None:
    """403 SECTION_FORBIDDEN unless the user may act on this section."""
    if not can_see_section(user, section_id):
        raise Problem("SECTION_FORBIDDEN", "You can only work with your own sections.")


def visible_sections(user: AuthUser, requested: Iterable[str] | None = None) -> frozenset[str] | None:
    """Section filter for list queries: None means "all sections" (site-wide roles).

    A requested section outside the caller's scope is refused rather than silently dropped.
    """
    wanted = frozenset(requested or ())
    if user.site_wide:
        return wanted or None
    for section_id in wanted:
        assert_section(user, section_id)
    return wanted or user.section_ids
