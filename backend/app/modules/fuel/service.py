"""Fuel ledger, counts, reconciliation and fuel requests (mock: handlers/fuel.ts, operations.ts)."""

from __future__ import annotations

import math
from collections import defaultdict
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date, local_day_bounds
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.pagination import PageParams, paginate, paginate_list
from app.core.scope import assert_section
from app.modules.corrections.service import apply_accepted
from app.modules.deployments.models import Deployment, DeploymentEvent
from app.modules.deployments.schemas import EquipmentRef
from app.modules.equipment.models import Equipment
from app.modules.equipment.service import current_profile
from app.modules.estimates import engine
from app.modules.fuel import pricing
from app.modules.fuel.models import FuelCount, FuelMovement, FuelReconDay, FuelRequest, FuelTank
from app.modules.fuel.schemas import (
    CreateFuelCountRequest,
    CreateFuelMovementRequest,
    CreateFuelRequestRequest,
    FuelMovementOut,
    FuelReceived,
    FuelReceivedRequest,
    FuelReconRow,
    FuelRequestDecisionRequest,
    FuelRequestOut,
    FuelTankOut,
    IssueEstimate,
    LastCount,
)
from app.modules.notifications.service import notify
from app.modules.planning.queries import (
    assert_fuel_allowed,
    day_plan,
    fuel_plan_check,
    issued_litres,
    planned_litres,
)
from app.modules.planning.schemas import FuelPlanCheck
from app.modules.site.service import settings_row


def _round1(value: float) -> float:
    """Math.round(v * 10) / 10, like the mock."""
    return math.floor(value * 10 + 0.5) / 10


def _litres_text(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(value)


# --- tanks and movements -----------------------------------------------------------------------


def tank_view(tank: FuelTank) -> FuelTankOut:
    last = (
        LastCount(litres=tank.last_count_litres, counted_at=tank.last_count_at)
        if tank.last_count_litres is not None and tank.last_count_at is not None
        else None
    )
    return FuelTankOut(
        id=tank.id, name=tank.name, capacity_l=tank.capacity_l, book_balance_l=tank.book_balance_l, last_count=last
    )


def _f(value: float) -> str:
    return f"{value:.1f}".rstrip("0").rstrip(".")


async def issue_estimate(session: AsyncSession, movement: FuelMovement) -> IssueEstimate | None:
    """ADD-26 (CQ-61): the next refill and the output one issue buys, from the machine's operating
    figures and the deployment it serves. An estimate with its assumptions, never a ledger figure."""
    if movement.kind != "issue" or movement.equipment_id is None:
        return None
    machine = await session.get(Equipment, movement.equipment_id)
    tank = machine.tank_capacity_l if machine else movement.litres
    notes: list[str] = []
    if movement.level_after_l is not None:
        level = min(movement.level_after_l, tank)
        notes.append(f"{_f(level)} L in the tank after the issue (read by the issuer)")
    else:
        level = min(movement.litres, tank)
        notes.append(
            f"Assumes the tank held only the {_f(level)} L issued; enter the level after the issue for a better figure"
        )
    profile = await current_profile(session, movement.equipment_id, movement.occurred_at)
    if profile is None:
        return IssueEstimate(
            level_after_l=level, usable_l=0, travel_l=0, idle_l=0, working_h=None, next_refill_at=None,
            expected_output_t=None, assumptions=[*notes, f"No operating figures for {movement.equipment_code}"],
            available=False,
        )  # fmt: skip
    deployment = await session.get(Deployment, movement.deployment_id) if movement.deployment_id else None
    if deployment is None:
        deployment = (
            await session.execute(
                select(Deployment)
                .where(
                    Deployment.primary_equipment_id == movement.equipment_id,
                    Deployment.status != "cancelled",
                    Deployment.planned_start_at <= movement.occurred_at + timedelta(hours=12),
                    Deployment.planned_finish_at >= movement.occurred_at,
                )
                .order_by(Deployment.planned_start_at)
                .limit(1)
            )
        ).scalar_one_or_none()
    distance = deployment.one_way_distance_km if deployment else 0.0
    idle_h = deployment.planned_idle_h if deployment else 0.0
    threshold = profile.min_reserve_l
    usable = max(0.0, level - threshold)
    travel = 2 * distance * profile.travel_fuel_l_per_km
    idle = idle_h * profile.idle_fuel_l_per_h
    notes.append(f"− {_f(threshold)} L low-fuel threshold = {_f(usable)} L usable")
    notes.append(
        f"− {_f(travel)} L travel camp ⇄ work area "
        f"({_f(distance)} km each way × {_f(profile.travel_fuel_l_per_km)} L/km)"
        if deployment
        else "No deployment found for this issue: no travel or idle time counted"
    )
    if idle:
        notes.append(f"− {_f(idle)} L idle ({_f(idle_h)} h × {_f(profile.idle_fuel_l_per_h)} L/h)")
    working_h = (
        max(0.0, (usable - travel - idle) / profile.working_fuel_l_per_h) if profile.working_fuel_l_per_h > 0 else None
    )
    output: float | None = None
    if working_h is not None:
        notes.append(f"= {_f(working_h)} working hours at {_f(profile.working_fuel_l_per_h)} L/h")
        if profile.normal_cycle_s and profile.bucket_size_m3 and profile.material_density_t_per_m3:
            fill = (profile.typical_fill_pct or 100) / 100
            output = (
                working_h
                * 3600
                / profile.normal_cycle_s
                * profile.bucket_size_m3
                * fill
                * profile.material_density_t_per_m3
            )
            notes.append(
                f"Output: {_f(3600 / profile.normal_cycle_s)} cycles/h × {_f(profile.bucket_size_m3)} m³ × "
                f"{_f(fill * 100)} % × {_f(profile.material_density_t_per_m3)} t/m³"
            )
        else:
            notes.append("No bucket, cycle or density figures: no output estimate")
    travel_h = 2 * distance / profile.travel_speed_kmh if profile.travel_speed_kmh > 0 else 0.0
    next_refill = (
        movement.occurred_at + timedelta(hours=travel_h + idle_h + working_h) if working_h is not None else None
    )
    notes.append("Estimate from the operating figures: check the gauge before relying on it")
    return IssueEstimate(
        level_after_l=_round1(level), usable_l=_round1(usable), travel_l=_round1(travel), idle_l=_round1(idle),
        working_h=_round1(working_h) if working_h is not None else None, next_refill_at=next_refill,
        expected_output_t=_round1(output) if output is not None else None, assumptions=notes, available=True,
    )  # fmt: skip


async def movement_out(session: AsyncSession, movement: FuelMovement) -> FuelMovementOut:
    view = movement_view(movement)
    view.issue_estimate = await issue_estimate(session, movement)
    if movement.kind == "delivery":
        # additions.md §L (CQ-84): the delivery's prices, oldest first.
        view.prices = [pricing.price_view(p) for p in (await pricing.prices_of(session, [movement.id]))[movement.id]]
    return view


def movement_view(movement: FuelMovement) -> FuelMovementOut:
    return FuelMovementOut(
        id=movement.id,
        tank_id=movement.tank_id,
        kind=movement.kind,
        litres=movement.litres,
        equipment_code=movement.equipment_code,
        deployment_id=movement.deployment_id,
        occurred_at=movement.occurred_at,
        recorded_by_name=movement.recorded_by_name,
        evidence=movement.evidence,
        level_after_l=movement.level_after_l,
        beyond_plan=True if movement.beyond_plan else None,
    )


async def list_tanks(session: AsyncSession, user: AuthUser, params: PageParams) -> tuple[list[FuelTankOut], str | None]:
    statement = select(FuelTank).where(FuelTank.site_id == user.site_id)
    rows, cursor = await paginate(
        session, statement, sort=FuelTank.id, id_column=FuelTank.id, params=params, descending=False
    )
    return [tank_view(t) for t in rows], cursor


async def list_movements(
    session: AsyncSession,
    user: AuthUser,
    params: PageParams,
    *,
    tank_id: str | None,
    occurred_from: datetime | None,
    occurred_to: datetime | None,
) -> tuple[list[FuelMovementOut], str | None]:
    statement = select(FuelMovement).where(FuelMovement.site_id == user.site_id)
    if tank_id is not None:
        statement = statement.where(FuelMovement.tank_id == tank_id)
    if occurred_from is not None:
        statement = statement.where(FuelMovement.occurred_at >= occurred_from)
    if occurred_to is not None:
        statement = statement.where(FuelMovement.occurred_at < occurred_to)
    rows, cursor = await paginate(
        session, statement, sort=FuelMovement.occurred_at, id_column=FuelMovement.id, params=params
    )
    # INV-21: accepted corrections are applied when reading; the ledger row itself never changes.
    views = await apply_accepted(session, "fuel_movement", [await movement_out(session, m) for m in rows])
    return views, cursor


async def _tank_for_update(session: AsyncSession, user: AuthUser, tank_id: str, field: str) -> FuelTank:
    tank = (
        await session.execute(
            select(FuelTank).where(FuelTank.id == tank_id, FuelTank.site_id == user.site_id).with_for_update()
        )
    ).scalar_one_or_none()
    if tank is None:
        raise Problem("VALIDATION_ERROR", "No such tank.", [(field, "No such tank")])
    return tank


async def create_movement(
    session: AsyncSession, user: AuthUser, body: CreateFuelMovementRequest, *, now: datetime, app: str | None
) -> FuelMovementOut:
    # SCP-07: the Site manager records fuel issues only while the site allows it (CQ-43, ADD-37).
    if body.kind == "issue" and user.role == "site_manager":
        rules = await settings_row(session, user.site_id, user.tenant_id)
        if not rules.pm_may_record_fuel_issue:
            raise Problem(
                "FORBIDDEN", "On this site only the Fuel Controller records fuel issues (Settings → Operating rules)."
            )
    tank = await _tank_for_update(session, user, body.tank_id, "tank_id")
    machine: Equipment | None = None
    if body.equipment_id:
        machine = await session.get(Equipment, body.equipment_id)
        if machine is None or machine.site_id != user.site_id:
            raise Problem("VALIDATION_ERROR", "No such machine.", [("equipment_id", "No such machine")])
    if body.kind == "issue" and machine is None:
        raise Problem(
            "VALIDATION_ERROR", "Choose the machine receiving the fuel.", [("equipment_id", "Required for an issue")]
        )
    if body.deployment_id:
        deployment = await session.get(Deployment, body.deployment_id)
        if deployment is None or deployment.site_id != user.site_id:
            raise Problem("VALIDATION_ERROR", "No such deployment.", [("deployment_id", "No such deployment")])
    balance = _litres_text(tank.book_balance_l)
    if body.kind == "issue" and body.litres > tank.book_balance_l:
        raise Problem(
            "VALIDATION_ERROR",
            f"Only {balance} L in {tank.name} by the book.",
            [("litres", f"More than the {balance} L book balance")],
        )
    # ADD-58 (CQ-71): nothing is issued beyond the machine's plan for the day unless the Boss approved
    # the extra, and nothing at all on a day with no plan.
    if body.kind == "issue" and machine is not None:
        day = local_date(body.occurred_at)
        already = await issued_litres(session, machine.id, day)
        await assert_fuel_allowed(session, user.site_id, machine.id, machine.code, day, body.litres, already)
    if body.kind == "delivery" and tank.book_balance_l + body.litres > tank.capacity_l:
        raise Problem(
            "VALIDATION_ERROR",
            f"{tank.name} holds {_litres_text(tank.capacity_l)} L.",
            [("litres", "More than the tank can hold")],
        )
    movement = FuelMovement(
        id=new_id(),
        tenant_id=user.tenant_id,
        site_id=user.site_id,
        tank_id=tank.id,
        kind=body.kind,
        litres=body.litres,
        equipment_id=machine.id if machine else None,
        equipment_code=machine.code if machine else None,
        deployment_id=body.deployment_id,
        occurred_at=body.occurred_at,
        recorded_by_id=user.id,
        recorded_by_name=user.name,
        evidence=body.evidence,
        level_after_l=body.level_after_l if body.kind == "issue" else None,
        created_at=now,
    )
    # ADD-58: past the plan line it can only be fuel the Boss approved; it is marked so.
    if body.kind == "issue" and machine is not None:
        day = local_date(body.occurred_at)
        planned_l = planned_litres(await day_plan(session, user.site_id, day), machine.id) or 0.0
        if await issued_litres(session, machine.id, day) + body.litres > planned_l:
            movement.beyond_plan = True
    session.add(movement)
    tank.book_balance_l = _round1(tank.book_balance_l + (body.litres if body.kind == "delivery" else -body.litres))
    await session.flush()
    if body.price is not None:
        if body.kind != "delivery":
            raise Problem("VALIDATION_ERROR", "Prices are for deliveries.", [("price", "Only for a delivery")])
        pricing.add_price(session, user, movement, body.price, now)
        await session.flush()
    view = await movement_out(session, movement)
    record_audit(
        session, at=now, action=f"fuel.{body.kind}", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="fuel_movement", target_id=movement.id, after=view.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return view


async def create_count(
    session: AsyncSession, user: AuthUser, body: CreateFuelCountRequest, *, now: datetime, app: str | None
) -> FuelTankOut:
    tank = (
        await session.execute(
            select(FuelTank).where(FuelTank.id == body.tank_id, FuelTank.site_id == user.site_id).with_for_update()
        )
    ).scalar_one_or_none()
    if tank is None:
        raise not_found("Tank")
    if body.litres > tank.capacity_l:
        raise Problem(
            "VALIDATION_ERROR",
            f"{tank.name} holds {_litres_text(tank.capacity_l)} L.",
            [("litres", "More than the tank can hold")],
        )
    book = tank.book_balance_l
    difference = _round1(body.litres - book)
    session.add(
        FuelCount(
            id=new_id(), tank_id=tank.id, counted_litres=body.litres, counted_at=body.counted_at,
            counted_by_name=user.name, book_balance_l=book, variance_l=difference,
        )
    )  # fmt: skip
    if difference != 0:
        session.add(
            FuelMovement(
                id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, tank_id=tank.id, kind="count_adjustment",
                litres=difference, equipment_id=None, equipment_code=None, deployment_id=None,
                occurred_at=body.counted_at, recorded_by_id=user.id, recorded_by_name=user.name,
                evidence=f"Count {_litres_text(body.litres)} L vs book {_litres_text(book)} L", created_at=now,
            )
        )  # fmt: skip
    tank.book_balance_l = body.litres
    tank.last_count_litres = body.litres
    tank.last_count_at = body.counted_at
    record_audit(
        session, at=now, action="fuel.count", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="fuel_tank", target_id=tank.id,
        after={"counted_l": body.litres, "book_l": book, "variance_l": difference},
    )  # fmt: skip
    await session.flush()
    return tank_view(tank)


# --- reconciliation (INV-18) -------------------------------------------------------------------


def variance_flag(issued: float, estimated: float, field_recorded: float) -> bool:
    """Flagged when issued and estimated differ by more than 15 % (min 10 L), or the field recorded more."""
    return abs(issued - estimated) > max(10.0, 0.15 * estimated) or field_recorded > issued


async def reconciliation_rows(session: AsyncSession, site_id: str) -> list[FuelReconRow]:
    """Per primary machine and Harare day: issued (ledger), field-recorded (fuel_added notes),
    estimated (planned burn) and sensor (null: no sensors fitted) — four separate figures."""
    deployments = (
        (
            await session.execute(
                select(Deployment).where(Deployment.site_id == site_id, Deployment.status != "cancelled")
            )
        )
        .scalars()
        .all()
    )
    events_by_deployment: dict[str, list[DeploymentEvent]] = defaultdict(list)
    if deployments:
        for event in (
            await session.execute(
                select(DeploymentEvent).where(DeploymentEvent.deployment_id.in_([d.id for d in deployments]))
            )
        ).scalars():
            events_by_deployment[event.deployment_id].append(event)

    groups: dict[tuple[str, object], dict[str, float]] = {}
    for d in deployments:
        key = (d.primary_equipment_code, local_date(d.planned_start_at))
        group = groups.setdefault(key, {"estimated": 0.0, "field": 0.0})
        events = events_by_deployment[d.id]
        facts = engine.Facts(
            snapshot=engine.Snapshot.from_dict(d.snapshot),
            plan=engine.Plan(
                one_way_distance_km=d.one_way_distance_km, planned_working_h=d.planned_working_h,
                planned_idle_h=d.planned_idle_h, fuel_at_release_l=d.fuel_at_release_l,
                fuel_check_method=d.fuel_check_method, low_fuel_warning_margin_l=d.low_fuel_warning_margin_l,
                status=d.status,
            ),
            events=[engine.Event(e.kind, e.occurred_at, e.payload) for e in events],
        )  # fmt: skip
        group["estimated"] += engine.fuel_estimates(facts).total_l.value or 0.0
        group["field"] += sum(
            float(e.payload["litres"])
            for e in events
            if e.kind == "fuel_added" and isinstance(e.payload.get("litres"), (int, float))
        )

    issues = (
        (
            await session.execute(
                select(FuelMovement).where(FuelMovement.site_id == site_id, FuelMovement.kind == "issue")
            )
        )
        .scalars()
        .all()
    )
    computed: list[FuelReconRow] = []
    for (code, day), group in groups.items():
        issued = sum(m.litres for m in issues if m.equipment_code == code and local_date(m.occurred_at) == day)
        estimated = _round1(group["estimated"])
        computed.append(
            FuelReconRow(
                equipment_code=code, date=day, issued_l=issued, field_recorded_l=group["field"],
                estimated_l=estimated, sensor_l=None, variance_flag=variance_flag(issued, estimated, group["field"]),
            )
        )  # fmt: skip
    computed_keys = {(r.equipment_code, r.date) for r in computed}
    history = (await session.execute(select(FuelReconDay).where(FuelReconDay.site_id == site_id))).scalars().all()
    rows = computed + [
        FuelReconRow(
            equipment_code=h.equipment_code, date=h.date, issued_l=h.issued_l, field_recorded_l=h.field_recorded_l,
            estimated_l=h.estimated_l, sensor_l=h.sensor_l, variance_flag=h.variance_flag,
        )
        for h in history
        if (h.equipment_code, h.date) not in computed_keys
    ]  # fmt: skip
    rows.sort(key=lambda r: r.equipment_code)
    rows.sort(key=lambda r: r.date, reverse=True)
    return rows


async def reconciliation(
    session: AsyncSession,
    user: AuthUser,
    params: PageParams,
    *,
    period_from: datetime | None,
    period_to: datetime | None,
) -> tuple[list[FuelReconRow], str | None]:
    rows = await reconciliation_rows(session, user.site_id)

    def in_period(row: FuelReconRow) -> bool:
        start, end = local_day_bounds(row.date)
        last = end - timedelta(microseconds=1)

        def inside(instant: datetime) -> bool:
            return (period_from is None or instant >= period_from) and (period_to is None or instant < period_to)

        return inside(start) or inside(last)

    return paginate_list([r for r in rows if in_period(r)], params)


# --- fuel requests (SCP-10, CQ-32) ---------------------------------------------------------------


def request_view(row: FuelRequest) -> FuelRequestOut:
    received = (
        FuelReceived(
            litres=row.received_litres,
            received_at=row.received_at,
            confirmed_by_name=row.received_confirmed_by_name or "",
            lasts_until_at=row.lasts_until_at,
            lasts_assumptions=list(row.lasts_assumptions or []),
        )
        if row.received_litres is not None and row.received_at is not None
        else None
    )
    return FuelRequestOut(
        id=row.id,
        section_id=row.section_id,
        equipment=EquipmentRef(id=row.equipment_id, code=row.equipment_code),
        deployment_id=row.deployment_id,
        litres_requested=row.litres_requested,
        reason=row.reason,
        low_fuel=row.low_fuel,
        state=row.state,
        requested_by_name=row.requested_by_name,
        requested_at=row.requested_at,
        decided_by_name=row.decided_by_name,
        decided_at=row.decided_at,
        decision_note=row.decision_note,
        received=received,
        plan_check=FuelPlanCheck.model_validate(row.plan_check) if row.plan_check else None,
        money_check=pricing.money_check_view(row.money_check),
    )


async def list_requests(
    session: AsyncSession, user: AuthUser, params: PageParams, *, section_id: str | None, state: str | None
) -> tuple[list[FuelRequestOut], str | None]:
    statement = select(FuelRequest).where(FuelRequest.site_id == user.site_id)
    if section_id is not None:
        assert_section(user, section_id)
        statement = statement.where(FuelRequest.section_id == section_id)
    elif not user.site_wide:
        statement = statement.where(FuelRequest.section_id.in_(user.section_ids))
    if state is not None:
        statement = statement.where(FuelRequest.state == state)
    rows, cursor = await paginate(
        session, statement, sort=FuelRequest.requested_at, id_column=FuelRequest.id, params=params
    )
    return [request_view(r) for r in rows], cursor


async def create_request(
    session: AsyncSession, user: AuthUser, body: CreateFuelRequestRequest, *, now: datetime, app: str | None
) -> FuelRequestOut:
    assert_section(user, body.section_id)
    machine = await session.get(Equipment, body.equipment_id)
    if machine is None or machine.site_id != user.site_id:
        raise Problem("VALIDATION_ERROR", "Choose a machine.", [("equipment_id", "Unknown machine")])
    if body.litres > machine.tank_capacity_l:
        tank = _litres_text(machine.tank_capacity_l)
        raise Problem("VALIDATION_ERROR", f"{machine.code} holds {tank} L.", [("litres", f"At most the {tank} L tank")])
    if body.deployment_id:
        deployment = await session.get(Deployment, body.deployment_id)
        if deployment is None or deployment.site_id != user.site_id:
            raise Problem("VALIDATION_ERROR", "No such deployment.", [("deployment_id", "No such deployment")])
    # ADD-58: within the machine's fuel plan for the day the System approves it at once (the plan's money
    # is in the approved budget); beyond it, the Boss decides and is told.
    check = await fuel_plan_check(session, user.site_id, machine.id, local_date(now), body.litres)
    planned, committed = _litres_text(check.planned_l or 0), _litres_text(check.committed_l)
    row = FuelRequest(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, section_id=body.section_id,
        equipment_id=machine.id, equipment_code=machine.code, deployment_id=body.deployment_id,
        litres_requested=body.litres, reason=body.reason, low_fuel=body.low_fuel,
        state="approved" if check.within else "requested", requested_by_id=user.id, requested_by_name=user.name,
        requested_at=now, decided_by_id="system" if check.within else None,
        decided_by_name="System" if check.within else None, decided_at=now if check.within else None,
        decision_note=(
            f"Within the day's fuel plan ({machine.code}: {planned} L planned, "
            f"{committed} L already issued or approved)"
            if check.within else None
        ),
        plan_check=check.model_dump(mode="json"),
    )  # fmt: skip
    if not check.within:
        # additions.md §L (CQ-84): beyond the plan the fuel is valued in USD and the approval limits apply.
        row.money_check = await pricing.money_check(session, user.site_id, body.litres)
    session.add(row)
    litres = _litres_text(body.litres)
    if body.low_fuel:
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="low_fuel", severity="warning",
            title=f"Low fuel: {litres} L for {machine.code}", body=f"{user.name}: {body.reason}",
            link="/fuel/requests", section_id=body.section_id, now=now,
        )  # fmt: skip
    if not check.within:
        why = (
            f"{machine.code} has no fuel planned for today"
            if check.planned_l is None
            else f"{_litres_text(check.over_l or 0)} L beyond {machine.code}'s plan of {planned} L"
        )
        value = (row.money_check or {}).get("value")
        worth = f" Worth USD {value['amount']}." if isinstance(value, dict) else " No complete price recorded."
        two = " Needs two different executives." if (row.money_check or {}).get("required") == 2 else ""
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="fuel_beyond_plan", severity="warning",
            title=f"Fuel to approve: {litres} L for {machine.code}",
            body=f"{user.name}: {body.reason}. {why}.{worth}{two}",
            link="/fuel/requests", recipient_role="boss", now=now,
        )  # fmt: skip
    record_audit(
        session, at=now, action="fuel_request.create", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="fuel_request", target_id=row.id,
    )  # fmt: skip
    await session.flush()
    return request_view(row)


async def _find_request(session: AsyncSession, user: AuthUser, request_id: str) -> FuelRequest:
    row = (
        await session.execute(
            select(FuelRequest)
            .where(FuelRequest.id == request_id, FuelRequest.site_id == user.site_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if row is None:
        raise not_found("Fuel request")
    return row


async def decide_request(
    session: AsyncSession,
    user: AuthUser,
    request_id: str,
    body: FuelRequestDecisionRequest,
    *,
    approve: bool,
    now: datetime,
    app: str | None,
) -> FuelRequestOut:
    row = await _find_request(session, user, request_id)
    if row.requested_by_id == user.id:
        raise Problem("FORBIDDEN", "You cannot decide your own fuel request.")
    if row.state != "requested":
        raise Problem("SEQUENCE_VIOLATION", f"This request is already {row.state}.")
    note = (body.note or "").strip() or None
    if not approve and note is None:
        raise Problem("VALIDATION_ERROR", "Say why the request is rejected.", [("note", "A reason is required")])
    if approve and row.money_check is not None:
        # additions.md §L: above the limit (or with no complete price) two different executives approve.
        given = list(row.money_check.get("approvals", []))
        if any(a["by_id"] == user.id for a in given):
            raise Problem(
                "APPROVAL_ALREADY_GIVEN", "You approved this request: a different executive gives the second."
            )
        given.append({"by_id": user.id, "by_name": user.name, "at": now.isoformat()})
        row.money_check = {**row.money_check, "approvals": given}
        if len(given) < int(row.money_check.get("required", 1)):
            await notify(
                session, tenant_id=user.tenant_id, site_id=user.site_id, kind="fuel_second_approval_needed",
                severity="info", title=f"Fuel: second approval needed for {row.equipment_code}",
                body=f"{_litres_text(row.litres_requested)} L. First approved by {user.name}; a different executive "
                "must approve.",
                link="/decisions", recipient_role="boss", now=now,
            )  # fmt: skip
            record_audit(
                session, at=now, action="fuel_request.approval_given", tenant_id=user.tenant_id, actor_id=user.id,
                actor_name=user.name, app=app, target_type="fuel_request", target_id=row.id,
            )  # fmt: skip
            await session.flush()
            return request_view(row)
    row.state = "approved" if approve else "rejected"
    row.decided_by_id = user.id
    row.decided_by_name = user.name
    row.decided_at = now
    row.decision_note = note
    record_audit(
        session, at=now, action=f"fuel_request.{row.state}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="fuel_request", target_id=row.id, after={"note": note},
    )  # fmt: skip
    await session.flush()
    return request_view(row)


async def confirm_received(
    session: AsyncSession, user: AuthUser, request_id: str, body: FuelReceivedRequest, *, now: datetime, app: str | None
) -> FuelRequestOut:
    row = await _find_request(session, user, request_id)
    assert_section(user, row.section_id)
    if row.state != "approved":
        detail = (
            "Wait for a manager to approve the request."
            if row.state == "requested"
            else f"This request is {row.state}."
        )
        raise Problem("SEQUENCE_VIOLATION", detail)
    if body.received_at > now:
        raise Problem("VALIDATION_ERROR", "Cannot be in the future.", [("received_at", "Cannot be in the future")])
    deployment = await session.get(Deployment, row.deployment_id) if row.deployment_id else None
    rate = float(deployment.snapshot.get("working_fuel_l_per_h") or 0) if deployment else 0.0
    hours = body.litres / rate if rate > 0 else None
    # SCP-10: "lasts until" is a server estimate, with its assumptions.
    if hours is None or deployment is None:
        lasts_until = None
        assumptions = ["No working fuel rate for this machine: cannot estimate"]
    else:
        lasts_until = body.received_at + timedelta(minutes=math.floor(hours * 60 + 0.5))
        assumptions = [
            f"{_litres_text(body.litres)} L ÷ {_litres_text(rate)} L/h working"
            f" (figures {deployment.snapshot.get('id')})"
            f" = {_litres_text(_round1(hours))} h",
            "Estimate: check the gauge before relying on it",
        ]
    row.state = "received"
    row.received_litres = body.litres
    row.received_at = body.received_at
    row.received_confirmed_by_name = user.name
    row.lasts_until_at = lasts_until
    row.lasts_assumptions = assumptions
    record_audit(
        session, at=now, action="fuel_request.received", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="fuel_request", target_id=row.id, after={"litres": body.litres},
    )  # fmt: skip
    await session.flush()
    return request_view(row)
