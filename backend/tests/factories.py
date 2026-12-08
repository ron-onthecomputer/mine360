"""Test data builders: a small Riverbed world with one user per role."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_id
from app.core.security import hash_password, normalise_phone
from app.modules.identity.models import Section, Site, Tenant, User, UserSection

PASSWORD = "demo"
# Hashing is deliberately slow; hash the shared test password once per run.
_PASSWORD_HASH = hash_password(PASSWORD)


@dataclass
class World:
    tenant_id: str
    site_id: str
    north_id: str
    south_id: str
    users: dict[str, User] = field(default_factory=dict)

    def user(self, key: str) -> User:
        return self.users[key]


async def make_user(
    session: AsyncSession,
    world: World,
    *,
    key: str,
    name: str,
    role: str,
    sections: tuple[str, ...] = (),
    email: str | None = None,
    phone: str | None = None,
    password: bool = True,
    active: bool = True,
    now: datetime,
) -> User:
    user = User(
        id=new_id(),
        tenant_id=world.tenant_id,
        site_id=world.site_id,
        name=name,
        role=role,
        job=None,
        email=email,
        phone=phone,
        phone_normalized=normalise_phone(phone) if phone else None,
        password_hash=_PASSWORD_HASH if password else None,
        active=active,
        created_at=now,
    )
    session.add(user)
    await session.flush()
    for section_id in sections:
        session.add(UserSection(user_id=user.id, section_id=section_id))
    await session.flush()
    world.users[key] = user
    return user


async def make_world(session: AsyncSession, now: datetime) -> World:
    suffix = new_id()[-8:]
    world = World(
        tenant_id=f"ten_{suffix}", site_id=f"site_{suffix}", north_id=f"sec_n_{suffix}", south_id=f"sec_s_{suffix}"
    )
    session.add(Tenant(id=world.tenant_id, name="Riverbed Mining", created_at=now))
    await session.flush()
    session.add(
        Site(id=world.site_id, tenant_id=world.tenant_id, name="Riverbed", timezone="Africa/Harare", created_at=now)
    )
    await session.flush()
    session.add_all(
        [
            Section(
                id=world.north_id, tenant_id=world.tenant_id, site_id=world.site_id, name="North pit", created_at=now
            ),
            Section(
                id=world.south_id, tenant_id=world.tenant_id, site_id=world.site_id, name="South pit", created_at=now
            ),
        ]
    )
    await session.flush()
    both = (world.north_id, world.south_id)
    people = [
        ("boss", "Simba Mutasa", "boss", both),
        # ADD-37: three Site managers (site-wide), so one can decide what another requested (INV-21).
        ("manager", "Tatenda Moyo", "site_manager", both),
        ("farai", "Farai Ncube", "site_manager", both),
        ("blessing", "Blessing Zulu", "site_manager", both),
        ("employee", "Tinashe Dube", "employee", (world.north_id,)),
        ("storekeeper", "Chipo Sibanda", "storekeeper", both),
        ("cashier", "Nyasha Gumbo", "cashier", both),
        ("admin", "Tendai Mhlanga", "platform_admin", ()),
    ]
    for index, (key, name, role, sections) in enumerate(people, start=1):
        await make_user(
            session,
            world,
            key=key,
            name=name,
            role=role,
            sections=sections,
            email=f"{key}.{suffix}@riverbed.example",
            phone=f"+263 77 {suffix[:3]} {index:04d}",
            now=now,
        )
    return world
