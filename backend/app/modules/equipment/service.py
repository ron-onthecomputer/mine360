"""Equipment register and operating profiles (mock: handlers/equipment.ts)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.errors import FieldError, Problem, not_found
from app.core.ids import new_id
from app.core.pagination import PageParams, paginate
from app.core.scope import assert_section
from app.modules.equipment.models import Equipment, OperatingProfile
from app.modules.equipment.schemas import (
    CreateEquipmentRequest,
    CreateOperatingProfileRequest,
    EquipmentOut,
    OperatingProfileOut,
    SetCarryCapacityRequest,
)
from app.modules.identity.models import Section
from app.modules.notifications.service import notify


def equipment_view(machine: Equipment) -> EquipmentOut:
    return EquipmentOut(
        id=machine.id,
        code=machine.code,
        category=machine.category,
        make_model=machine.make_model,
        tank_capacity_l=machine.tank_capacity_l,
        status=machine.status,
        version=machine.version,
        section_id=machine.section_id,
        fuel_type="petrol" if machine.fuel_type == "petrol" else "diesel",
        designed_capacity_t=machine.designed_capacity_t,
    )


def profile_view(profile: OperatingProfile) -> OperatingProfileOut:
    return OperatingProfileOut(
        id=profile.id,
        equipment_id=profile.equipment_id,
        valid_from=profile.valid_from,
        tank_capacity_l=profile.tank_capacity_l,
        bucket_size_m3=profile.bucket_size_m3,
        typical_fill_pct=profile.typical_fill_pct,
        travel_fuel_l_per_km=profile.travel_fuel_l_per_km,
        travel_speed_kmh=profile.travel_speed_kmh,
        working_fuel_l_per_h=profile.working_fuel_l_per_h,
        idle_fuel_l_per_h=profile.idle_fuel_l_per_h,
        normal_cycle_s=profile.normal_cycle_s,
        min_reserve_l=profile.min_reserve_l,
        material_density_t_per_m3=profile.material_density_t_per_m3,
        figures_source=profile.figures_source,
        checked_by_name=profile.checked_by_name,
        created_at=profile.created_at,
    )


async def find_equipment(session: AsyncSession, user: AuthUser, equipment_id: str) -> Equipment:
    machine = await session.get(Equipment, equipment_id)
    if machine is None or machine.site_id != user.site_id:
        raise not_found("Machine")
    return machine


async def list_equipment(
    session: AsyncSession, user: AuthUser, params: PageParams
) -> tuple[list[EquipmentOut], str | None]:
    statement = select(Equipment).where(Equipment.site_id == user.site_id)
    rows, cursor = await paginate(
        session, statement, sort=Equipment.code, id_column=Equipment.id, params=params, descending=False
    )
    return [equipment_view(m) for m in rows], cursor


async def list_profiles(
    session: AsyncSession, user: AuthUser, equipment_id: str, params: PageParams
) -> tuple[list[OperatingProfileOut], str | None]:
    machine = await find_equipment(session, user, equipment_id)
    statement = select(OperatingProfile).where(OperatingProfile.equipment_id == machine.id)
    rows, cursor = await paginate(
        session, statement, sort=OperatingProfile.valid_from, id_column=OperatingProfile.id, params=params
    )
    return [profile_view(p) for p in rows], cursor


async def current_profile(session: AsyncSession, equipment_id: str, at: datetime) -> OperatingProfile | None:
    """The figures valid at `at`: the latest profile whose valid_from is not after it."""
    return (
        await session.execute(
            select(OperatingProfile)
            .where(OperatingProfile.equipment_id == equipment_id, OperatingProfile.valid_from <= at)
            .order_by(OperatingProfile.valid_from.desc(), OperatingProfile.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


def _number(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(value)


async def create_equipment(
    session: AsyncSession, user: AuthUser, body: CreateEquipmentRequest, *, now: datetime, app: str | None
) -> EquipmentOut:
    """ADD-23: the PM or a supervisor registers a machine. A supervisor's machine starts in one of
    their sections; changing the tank size of an existing machine stays with the PM (INV-04)."""
    # Every machine belongs to a section; a supervisor's defaults to their own.
    section_id = body.section_id or (None if user.site_wide else min(user.section_ids, default=None))
    if section_id is None:
        raise Problem("VALIDATION_ERROR", "Choose a section.", [("section_id", "Choose a section")])
    section = await session.get(Section, section_id)
    if section is None or section.site_id != user.site_id:
        raise Problem("VALIDATION_ERROR", "Unknown section.", [("section_id", "No such section")])
    assert_section(user, section_id)
    code = " ".join(body.code.upper().split())
    taken = await session.scalar(
        select(func.count()).select_from(Equipment).where(Equipment.site_id == user.site_id, Equipment.code == code)
    )
    if taken:
        raise Problem("VALIDATION_ERROR", "That code is taken.", [("code", f"{code} is already in the register")])
    # ADD-50: a tipper's designed carry capacity is recorded when it is registered.
    if body.category == "tipper" and body.designed_capacity_t is None:
        raise Problem(
            "VALIDATION_ERROR",
            "Enter the tipper's designed capacity.",
            [("designed_capacity_t", "Enter how many tonnes a full load carries")],
        )
    machine = Equipment(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, section_id=section_id, code=code,
        category=body.category, make_model=(body.make_model or "").strip() or None,
        tank_capacity_l=body.tank_capacity_l, status="available", version=1, fuel_type=body.fuel_type,
        designed_capacity_t=body.designed_capacity_t,
    )  # fmt: skip
    session.add(machine)
    await session.flush()
    view = equipment_view(machine)
    if not user.has("equipment.register.edit"):
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="equipment_registered", severity="info",
            title=f"{user.name} registered {code}", body=f"{body.category}, {_number(body.tank_capacity_l)} L tank.",
            link="/equipment/register", recipient_role="site_manager", now=now,
        )  # fmt: skip
    record_audit(
        session, at=now, action="equipment.create", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="equipment", target_id=machine.id, after=view.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return view


async def create_profile(
    session: AsyncSession,
    user: AuthUser,
    equipment_id: str,
    body: CreateOperatingProfileRequest,
    *,
    now: datetime,
    app: str | None,
) -> OperatingProfileOut:
    machine = await find_equipment(session, user, equipment_id)
    assert_section(user, machine.section_id)

    # INV-04: the tank size belongs to the machine register; only the PM changes it there.
    if body.tank_capacity_l != machine.tank_capacity_l:
        register = _number(machine.tank_capacity_l)
        await notify(
            session,
            tenant_id=user.tenant_id,
            site_id=user.site_id,
            kind="tank_mismatch",
            title=f"{machine.code}: tank size does not match the register",
            body=(
                f"{user.name} entered a {_number(body.tank_capacity_l)} L tank for {machine.code}; the machine "
                f"register says {register} L. Check the machine and correct the register if needed."
            ),
            severity="warning",
            now=now,
            link=f"/equipment/{machine.id}",
            recipient_role="site_manager",
            dedupe_key=f"tank_mismatch:{machine.id}:{_number(body.tank_capacity_l)}",
        )
        # The PM's task is kept although the submission is refused (the register stays untouched).
        await session.commit()
        raise Problem(
            "TANK_MISMATCH",
            f"The machine register says {machine.code} has a {register} L tank. "
            "A Site manager must resolve this in the register.",
            [FieldError(field="tank_capacity_l", message=f"Register says {register} L")],
        )

    profile = OperatingProfile(
        id=new_id(),
        tenant_id=user.tenant_id,
        equipment_id=machine.id,
        valid_from=body.valid_from,
        tank_capacity_l=body.tank_capacity_l,
        bucket_size_m3=body.bucket_size_m3,
        typical_fill_pct=body.typical_fill_pct,
        travel_fuel_l_per_km=body.travel_fuel_l_per_km,
        travel_speed_kmh=body.travel_speed_kmh,
        working_fuel_l_per_h=body.working_fuel_l_per_h,
        idle_fuel_l_per_h=body.idle_fuel_l_per_h,
        normal_cycle_s=body.normal_cycle_s,
        min_reserve_l=body.min_reserve_l,
        material_density_t_per_m3=body.material_density_t_per_m3,
        figures_source=body.figures_source,
        checked_by_id=user.id,
        checked_by_name=user.name,
        created_at=now,
    )
    session.add(profile)
    view = profile_view(profile)
    record_audit(
        session, at=now, action="equipment.operating_profile.create", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="equipment", target_id=machine.id,
        after=view.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return view


async def set_carry_capacity(
    session: AsyncSession, user: AuthUser, equipment_id: str, body: SetCarryCapacityRequest, *, now: datetime,
    app: str | None,
) -> EquipmentOut:  # fmt: skip
    """ADD-50: an existing tipper's designed carry capacity (the register is the Site manager's, INV-04)."""
    machine = await session.get(Equipment, equipment_id, with_for_update=True)
    if machine is None or machine.site_id != user.site_id:
        raise not_found("Machine")
    if machine.category != "tipper":
        raise Problem(
            "VALIDATION_ERROR", "Only tippers have a carry capacity.", [("designed_capacity_t", "Only for tippers")]
        )
    before = machine.designed_capacity_t
    machine.designed_capacity_t = body.designed_capacity_t
    machine.version += 1
    record_audit(
        session, at=now, action="equipment.carry_capacity", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="equipment", target_id=machine.id,
        before={"designed_capacity_t": before}, after={"designed_capacity_t": body.designed_capacity_t},
    )  # fmt: skip
    await session.flush()
    return equipment_view(machine)
