"""Reading a feature flag from business code (the platform team manages them, read-only in the MVP)."""

from __future__ import annotations

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.platform.models import FeatureFlag

# ADD-40: workers clock themselves in on their phones. Off: the Site manager clocks them in.
EMPLOYEE_SELF_CLOCK = "employee_self_clock"


async def flag_enabled(session: AsyncSession, key: str, tenant_id: str) -> bool:
    """Whether a flag is on for this tenant: a global flag or this tenant's own; a missing flag is off."""
    enabled = await session.scalar(
        select(FeatureFlag.enabled).where(
            FeatureFlag.key == key, or_(FeatureFlag.tenant_id.is_(None), FeatureFlag.tenant_id == tenant_id)
        )
    )
    return bool(enabled)
