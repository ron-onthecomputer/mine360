"""The command dashboard, the overview, people performance and the equipment CSV
(reference: packages/mocks/src/dashboard.ts, handlers/misc.ts, handlers/operations.ts,
handlers/equipment.ts; docs/role-scope.md §1.1, SCP-01…06).

Every figure is computed here, never in the apps. Estimates keep their kind and assumptions
(INV-11); a missing measurement stays null (INV-10, never 0); forecasts are available only while
work goes on with a healthy camera (INV-14/15).
"""

from __future__ import annotations

import csv
import io
from collections import defaultdict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import AuthUser
from app.core.clock import local_date, local_day_bounds, local_hhmm
from app.core.errors import Problem
from app.core.money import money
from app.core.scope import assert_section, can_see_section
from app.modules.cameras.models import Camera, CvObservation
from app.modules.cash.models import CashDelivery, CashEvent, CashRequest, Receipt
from app.modules.cash.service import balances
from app.modules.crew.models import CrewAssignment
from app.modules.deployments.models import Deployment, DeploymentEvent, DeploymentSupport, OutputMeasurement, Pause
from app.modules.deployments.service import can_see_deployment, estimates_for
from app.modules.equipment.models import Equipment
from app.modules.estimates import engine
from app.modules.estimates.schemas import DeploymentEstimates, EstimateKind, EstimateValue
from app.modules.field.models import AssignmentConfirmation, Checklist, ProblemReport, ShiftRequest
from app.modules.fuel.models import FuelRequest
from app.modules.fuel.service import reconciliation_rows
from app.modules.identity.models import Section, User, UserSection
from app.modules.notifications.models import Notification
from app.modules.notifications.service import visible_to
from app.modules.shifts.models import AttendanceRecord, ClockEvent, Shift
from app.modules.shifts.service import current_shift, shift_on
from app.modules.site.service import settings_row
from app.modules.telematics.models import GpsTracker

from .schemas import (
    MACHINE_STATES,
    AttentionItem,
    DashboardAttendance,
    DashboardCameras,
    DashboardCash,
    DashboardForecast,
    DashboardFuel,
    DashboardFuelRow,
    DashboardMachine,
    DashboardMachines,
    DashboardMachineState,
    DashboardOutputRow,
    DashboardProduction,
    DashboardSummary,
    FuelIssueLine,
    FuelMachineRow,
    OverviewMachines,
    OverviewOutput,
    OverviewSummary,
    PersonPerformance,
    PersonRef,
)

ACTIVE = ("released", "departed", "working", "paused", "finished")
DEFAULT_FORECAST_HOURS = 4
REPORT_LIMIT = 200
FORECAST_NOTE = "Forecast: an estimate from observed cycles, not a measurement"


def _round(value: float) -> float:
    return engine.js_round(value)


def _fmt(value: float) -> str:
    return engine.fmt(_round(value))


# --- facts per deployment ----------------------------------------------------------------------


@dataclass
class _Facts:
    deployment: Deployment
    estimates: DeploymentEstimates
    events: list[DeploymentEvent]
    pauses: list[Pause]

    def first(self, kind: str) -> datetime | None:
        times = sorted(e.occurred_at for e in self.events if e.kind == kind)
        return times[0] if times else None

    def worked_hours(self, until: datetime) -> float:
        started = self.first("work_started")
        if started is None:
            return 0.0
        spans = [engine.PauseSpan(started_at=p.started_at, ended_at=p.ended_at) for p in self.pauses]
        return engine.worked_hours(started, until, spans)


async def _facts(session: AsyncSession, deployments: Sequence[Deployment], now: datetime) -> list[_Facts]:
    ids = [d.id for d in deployments]
    events: dict[str, list[DeploymentEvent]] = defaultdict(list)
    pauses: dict[str, list[Pause]] = defaultdict(list)
    if ids:
        for event in (
            await session.execute(select(DeploymentEvent).where(DeploymentEvent.deployment_id.in_(ids)))
        ).scalars():
            events[event.deployment_id].append(event)
        for pause in (await session.execute(select(Pause).where(Pause.deployment_id.in_(ids)))).scalars():
            pauses[pause.deployment_id].append(pause)
    return [_Facts(d, await estimates_for(session, d, now), events[d.id], pauses[d.id]) for d in deployments]


def _sum_estimate(
    kind: EstimateKind, parts: Sequence[tuple[str, EstimateValue]], unit: str, missing: str
) -> EstimateValue:
    """Adds one kind across machines; the kinds are never mixed (INV-11)."""
    available = [(code, v) for code, v in parts if v.available and v.value is not None]
    simulated = any(bool(v.simulated) for _, v in parts)
    if not available:
        reasons: list[str] = []
        for code, v in parts:
            for assumption in v.assumptions[:1]:
                text = f"{code}: {assumption}"
                if text not in reasons:
                    reasons.append(text)
        return EstimateValue(
            kind=kind, value=None, unit=unit, assumptions=reasons or [missing], available=False, simulated=simulated
        )
    return EstimateValue(
        kind=kind,
        value=_round(sum(v.value or 0.0 for _, v in available)),
        unit=unit,
        assumptions=[f"{code}: {engine.fmt(v.value or 0.0)} {unit}" for code, v in available],
        available=True,
        simulated=simulated,
    )


def _forecast(items: Sequence[_Facts], hours: int, now: datetime, fuel: dict[str, DashboardFuelRow]) -> EstimateValue:
    """Output for the next `hours` from each working machine's observed rate (SCP-03, INV-15).
    #2: it runs past the planned finish and stops only where the fuel reaches the low-fuel threshold."""
    parts: list[str] = []
    blockers: list[str] = []
    total = 0.0
    simulated = False
    for f in items:
        d = f.deployment
        if d.status not in ("working", "paused"):
            continue
        forecast = f.estimates.output.forecast_t
        simulated = simulated or bool(forecast.simulated)
        started = f.first("work_started")
        camera = f.estimates.output.camera_estimate_t
        if not forecast.available or started is None or camera.value is None:
            reason = forecast.assumptions[0] if forecast.assumptions else "Not available"
            blockers.append(f"{d.primary_equipment_code}: {reason}")
            continue
        elapsed = f.worked_hours(now)
        rate = camera.value / elapsed if elapsed > 0 else 0.0
        fuel_h = _fuel_hours(f, fuel.get(d.id))
        used = float(hours) if fuel_h is None else min(float(hours), fuel_h)
        total += rate * used
        limit = (
            "fuel not estimable, no limit applied"
            if fuel_h is None
            else f"limited by fuel: ~{_fmt(fuel_h)} h to the low-fuel threshold"
            if fuel_h < hours
            else f"fuel lasts ~{_fmt(fuel_h)} h"
        )
        parts.append(f"{d.primary_equipment_code}: {_fmt(rate)} t/h observed × {_fmt(used)} h ({limit})")
    if not parts:
        return EstimateValue(
            kind="forecast", value=None, unit="t", assumptions=blockers or ["No machine is working now"],
            available=False, simulated=simulated,
        )  # fmt: skip
    return EstimateValue(
        kind="forecast",
        value=_round(total),
        unit="t",
        assumptions=[
            *parts,
            *blockers,
            f"Next {hours} h",
            "Forecast: an estimate from observed cycles, not a measurement",
        ],
        available=True,
        simulated=simulated,
    )


def _fuel_hours(f: _Facts, row: DashboardFuelRow | None) -> float | None:
    """#2: working hours left before the fuel reaches the low-fuel threshold (an estimate)."""
    rate = engine.Snapshot.from_dict(f.deployment.snapshot).working_fuel_l_per_h
    if row is None or row.remaining_l.value is None or rate <= 0:
        return None
    return max(0.0, (row.remaining_l.value - (row.low_fuel_threshold_l.value or 0.0)) / rate)


def _fuel_row(f: _Facts, received_l: float, now: datetime) -> DashboardFuelRow:
    """Remaining fuel now and when it reaches the low-fuel threshold (SCP-05, estimates)."""
    d = f.deployment
    s = engine.Snapshot.from_dict(d.snapshot)
    added = sum(
        float(e.payload["litres"])
        for e in f.events
        if e.kind == "fuel_added" and isinstance(e.payload.get("litres"), (int, float))
    )
    departed = any(e.kind == "departed" for e in f.events)
    worked = f.worked_hours(f.first("finished") or now)
    travel = d.one_way_distance_km * s.travel_fuel_l_per_km if departed else 0.0
    working = worked * s.working_fuel_l_per_h
    remaining = _round(d.fuel_at_release_l + added + received_l - travel - working)
    threshold = f.estimates.fuel.low_fuel_threshold_l
    threshold_l = threshold.value or 0.0
    assumptions = [f"{engine.fmt(d.fuel_at_release_l)} L at release ({d.fuel_check_method})"]
    if added + received_l > 0:
        assumptions.append(f"+ {engine.fmt(added + received_l)} L added or received in the field")
    if departed:
        assumptions.append(
            f"− {_fmt(travel)} L travel out ({engine.fmt(d.one_way_distance_km)} km × "
            f"{engine.fmt(s.travel_fuel_l_per_km)} L/km)"
        )
    if worked > 0:
        assumptions.append(f"− {_fmt(working)} L working ({_fmt(worked)} h × {engine.fmt(s.working_fuel_l_per_h)} L/h)")
    assumptions.append("Estimate from the frozen operating figures: check the gauge before relying on it")
    refuel_by: datetime | None = None
    if d.status == "working" and s.working_fuel_l_per_h > 0:
        hours_left = max(0.0, (remaining - threshold_l - d.low_fuel_warning_margin_l) / s.working_fuel_l_per_h)
        refuel_by = now + timedelta(minutes=round(hours_left * 60))
        refuel_assumptions = [
            f"({engine.fmt(remaining)} L − {engine.fmt(threshold_l)} L low-fuel threshold − "
            f"{engine.fmt(d.low_fuel_warning_margin_l)} L margin) ÷ {engine.fmt(s.working_fuel_l_per_h)} L/h",
            "Estimate: assumes the machine keeps working at its normal rate",
        ]
    else:
        refuel_assumptions = ["Predicted only while the machine is working"]
    return DashboardFuelRow(
        deployment_id=d.id,
        equipment_code=d.primary_equipment_code,
        remaining_l=EstimateValue(kind="expected", value=remaining, unit="L", assumptions=assumptions, available=True),
        low_fuel_threshold_l=threshold,
        refuel_by_at=refuel_by,
        refuel_assumptions=refuel_assumptions,
        low=remaining <= threshold_l + d.low_fuel_warning_margin_l,
    )


async def _unconfirmed_drivers(
    session: AsyncSession, shift: Shift | None, machines: Sequence[DashboardMachine], facts: Sequence[_Facts],
    now: datetime,
) -> list[AttentionItem]:  # fmt: skip
    """ADD-19: a machine that moves without a confirmed driver. The driver is the operator from the
    release or the worker given the machine on the crew list (#24). Who is really in the cab needs a
    cab sensor, which is hardware; this only says nobody confirmed it."""
    if shift is None:
        return []
    moving = [m for m in machines if m.state in ("working", "travelling")]
    if not moving:
        return []
    crew = {
        a.equipment_id: a
        for a in (
            await session.execute(
                select(CrewAssignment).where(
                    CrewAssignment.shift_id == shift.id,
                    CrewAssignment.equipment_id.in_([m.equipment_id for m in moving]),
                )
            )
        ).scalars()
    }
    items: list[AttentionItem] = []
    for m in moving:
        active = next(
            (f.deployment for f in facts if f.deployment.primary_equipment_id == m.equipment_id
             and f.deployment.status in ACTIVE),
            None,
        )  # fmt: skip
        if active is not None:
            if await session.get(AssignmentConfirmation, active.id) is not None:
                continue
            detail = f"{active.operator_name} has not confirmed the assignment."
        elif (given := crew.get(m.equipment_id)) is not None:
            if given.confirmed_at is not None:
                continue
            worker = await session.get(User, given.employee_id)
            detail = f"Given to {worker.name if worker else 'a worker'} on the crew list, not confirmed yet."
        else:
            detail = "Nobody has this machine on the crew list."
        items.append(
            AttentionItem(
                id=f"att_driver_{m.equipment_id}", severity="warning", kind="unconfirmed_driver",
                title=f"{m.code} is moving without a confirmed driver",
                detail=f"{detail} Who is in the cab needs a cab sensor (hardware).", link="/shift/crew",
                section_id=m.section_id, occurred_at=now,
            )
        )  # fmt: skip
    return items


# --- scope helpers ---------------------------------------------------------------------------------


def _scope(user: AuthUser, section_id: str | None) -> Callable[[str | None], bool]:
    """Site-wide roles see everything; others their sections; an explicit section narrows it."""

    def check(section: str | None) -> bool:
        return section is not None and can_see_section(user, section) and (section_id is None or section == section_id)

    return check


async def _day_deployments(
    session: AsyncSession, user: AuthUser, start: datetime, end: datetime, scoped: Callable[[str | None], bool]
) -> list[Deployment]:
    rows = (
        (
            await session.execute(
                select(Deployment)
                .where(
                    Deployment.site_id == user.site_id,
                    Deployment.status != "cancelled",
                    Deployment.planned_start_at >= start,
                    Deployment.planned_start_at < end,
                )
                .order_by(Deployment.planned_start_at)
            )
        )
        .scalars()
        .all()
    )
    return [d for d in rows if can_see_deployment(user, d) and scoped(d.section_id)]


async def _stale_trackers(session: AsyncSession, site_id: str) -> set[str]:
    return set(
        (
            await session.execute(
                select(GpsTracker.equipment_id).where(GpsTracker.site_id == site_id, GpsTracker.status != "ok")
            )
        ).scalars()
    )


async def _open_alerts(session: AsyncSession, user: AuthUser) -> int:
    return int(
        await session.scalar(
            select(func.count())
            .select_from(Notification)
            .where(
                Notification.site_id == user.site_id,
                visible_to(user),
                Notification.acked_at.is_(None),
                Notification.severity != "info",
            )
        )
        or 0
    )


async def _cash_rows(
    session: AsyncSession, user: AuthUser, scoped: Callable[[str | None], bool]
) -> list[tuple[CashRequest, Decimal]]:
    """Cash requests in scope with their unexplained balance (INV-17)."""
    requests = [
        r
        for r in (await session.execute(select(CashRequest).where(CashRequest.site_id == user.site_id))).scalars()
        if scoped(r.section_id)
    ]
    receipts: dict[str, list[Receipt]] = defaultdict(list)
    if requests:
        for receipt in (
            await session.execute(select(Receipt).where(Receipt.cash_request_id.in_([r.id for r in requests])))
        ).scalars():
            receipts[receipt.cash_request_id].append(receipt)
    return [(r, balances(r, receipts[r.id])[1]) for r in requests]


# --- GET /dashboard ------------------------------------------------------------------------------


def _machine_state(
    machine: Equipment,
    active: _Facts | None,
    breakdown: ProblemReport | None,
    stale: bool,
    pause_delay_after_min: int,
    now: datetime,
) -> tuple[DashboardMachineState, str | None]:
    """SCP-04: broken and delayed are their own states, decided here."""
    if breakdown is not None:
        return "broken", breakdown.description
    if stale:
        return "stale", "GPS tracker not reporting"
    if active is None:
        return "off", None
    d = active.deployment
    departed = any(e.kind == "departed" for e in active.events)
    alert_at = d.planned_start_at + timedelta(minutes=d.departure_alert_after_min)
    open_pause = next((p for p in active.pauses if p.ended_at is None), None)
    if d.status == "released" and not departed and now > alert_at:
        return "delayed", f"Released, not departed {d.departure_alert_after_min} min after the planned start"
    if open_pause is not None and now - open_pause.started_at > timedelta(minutes=pause_delay_after_min):
        return "delayed", f"Paused over {pause_delay_after_min} min: {open_pause.reason}"
    if d.status == "working":
        return "working", None
    if d.status in ("departed", "finished"):
        return "travelling", None
    return "idle", None


async def dashboard(
    session: AsyncSession,
    user: AuthUser,
    *,
    now: datetime,
    day: date | None,
    hours: int | None,
    section_id: str | None,
) -> DashboardSummary:
    if section_id is not None:
        section = await session.get(Section, section_id)
        if section is None or section.site_id != user.site_id:
            raise Problem("VALIDATION_ERROR", "No such section.", [("section_id", "No such section")])
        assert_section(user, section_id)
    day = day or local_date(now)
    hours = hours or DEFAULT_FORECAST_HOURS
    scoped = _scope(user, section_id)
    start, end = local_day_bounds(day)
    shift = await current_shift(session, user.site_id, now) if day == local_date(now) else None
    shift = shift if shift is not None and shift.date == day else await shift_on(session, user.site_id, day)
    rules = await settings_row(session, user.site_id, user.tenant_id)

    deployments = await _day_deployments(session, user, start, end, scoped)
    facts = await _facts(session, deployments, now)

    def part(pick: Callable[[DeploymentEstimates], EstimateValue]) -> list[tuple[str, EstimateValue]]:
        return [(f.deployment.primary_equipment_code, pick(f.estimates)) for f in facts]

    # Machines ----------------------------------------------------------------------------------
    supports: dict[str, set[str]] = defaultdict(set)
    if deployments:
        for row in (
            await session.execute(
                select(DeploymentSupport).where(DeploymentSupport.deployment_id.in_([d.id for d in deployments]))
            )
        ).scalars():
            supports[row.deployment_id].add(row.equipment_id)
    breakdowns = (
        (
            await session.execute(
                select(ProblemReport)
                .where(
                    ProblemReport.site_id == user.site_id,
                    ProblemReport.status == "open",
                    ProblemReport.kind.in_(("breakdown", "safety_stop")),
                )
                .order_by(ProblemReport.received_at.desc())
            )
        )
        .scalars()
        .all()
    )
    stale = await _stale_trackers(session, user.site_id)
    primary_ids = {d.primary_equipment_id for d in deployments}
    equipment = [
        m
        for m in (
            await session.execute(select(Equipment).where(Equipment.site_id == user.site_id).order_by(Equipment.code))
        ).scalars()
        if scoped(m.section_id) or m.id in primary_ids
    ]
    machines: list[DashboardMachine] = []
    for m in equipment:
        todays = [f for f in facts if f.deployment.primary_equipment_id == m.id or m.id in supports[f.deployment.id]]
        active = next((f for f in todays if f.deployment.status in ACTIVE), None)
        latest = active or (max(todays, key=lambda f: f.deployment.planned_start_at) if todays else None)
        breakdown = next((p for p in breakdowns if p.equipment_id == m.id), None)
        state, reason = _machine_state(m, active, breakdown, m.id in stale, rules.pause_delay_after_min, now)
        ld = latest.deployment if latest else None
        machines.append(
            DashboardMachine(
                equipment_id=m.id, code=m.code, category=m.category, section_id=m.section_id or "",
                state=state, reason=reason, deployment_id=ld.id if ld else None,
                deployment_status=ld.status if ld else None,
                operator_name=ld.operator_name if ld and ld.primary_equipment_id == m.id else None,
            )
        )  # fmt: skip
    counts: dict[DashboardMachineState, int] = dict.fromkeys(MACHINE_STATES, 0)
    for machine in machines:
        counts[machine.state] += 1

    # Cameras ----------------------------------------------------------------------------------
    codes = {m.code for m in machines}
    cameras = [
        c
        for c in (await session.execute(select(Camera).where(Camera.site_id == user.site_id))).scalars()
        if section_id is None or not c.assigned_equipment_code or c.assigned_equipment_code in codes
    ]
    deployment_ids = {d.id for d in deployments}
    observations = [
        o
        for o in (
            await session.execute(
                select(CvObservation)
                .join(Camera, Camera.id == CvObservation.camera_id)
                .where(
                    Camera.site_id == user.site_id, CvObservation.observed_at >= start, CvObservation.observed_at < end
                )
            )
        ).scalars()
        if (o.deployment_id in deployment_ids if o.deployment_id else section_id is None)
    ]

    # Fuel -------------------------------------------------------------------------------------
    received: dict[str, float] = defaultdict(float)
    if deployments:
        for dep_id, litres in (
            await session.execute(
                select(FuelRequest.deployment_id, FuelRequest.received_litres).where(
                    FuelRequest.deployment_id.in_(list(deployment_ids)), FuelRequest.received_litres.is_not(None)
                )
            )
        ).all():
            if dep_id is not None and litres is not None:
                received[dep_id] += float(litres)
    fuel_rows = [_fuel_row(f, received[f.deployment.id], now) for f in facts if f.deployment.status in ACTIVE]
    fuel_requests = (
        await session.execute(
            select(FuelRequest.section_id).where(FuelRequest.site_id == user.site_id, FuelRequest.state == "requested")
        )
    ).scalars()

    # Attendance -------------------------------------------------------------------------------
    attendance = DashboardAttendance(expected=0, present=0, late=0, absent=0, leave=0, unmarked=0)
    if shift is not None:
        sections = [s for s in shift.section_ids if scoped(s)]
        crew = (
            (
                await session.execute(
                    select(User.id).where(
                        User.site_id == user.site_id,
                        User.role == "employee",
                        User.deleted_at.is_(None),
                        User.id.in_(select(UserSection.user_id).where(UserSection.section_id.in_(sections))),
                    )
                )
            )
            .scalars()
            .all()
        )
        marks = {
            r.employee_id: r.status
            for r in (
                await session.execute(select(AttendanceRecord).where(AttendanceRecord.shift_id == shift.id))
            ).scalars()
        }
        tally = dict.fromkeys(("present", "late", "absent", "leave", "unmarked"), 0)
        for worker in crew:
            tally[marks.get(worker) or "unmarked"] += 1
        attendance = DashboardAttendance(expected=len(crew), **tally)

    # Cash (only with cash.view) ---------------------------------------------------------------
    cash: DashboardCash | None = None
    if user.has("cash.view"):
        rows = await _cash_rows(session, user, scoped)
        waiting = [r for r, _ in rows if r.state == "requested"]
        cash = DashboardCash(
            awaiting_approval_count=len(waiting),
            awaiting_approval=money(sum((r.amount for r in waiting if r.currency == "USD"), Decimal(0)), "USD"),
            missing_receipts_count=sum(1 for r, u in rows if r.state in ("released", "partially_accounted") and u > 0),
            unexplained=money(sum((u for r, u in rows if r.currency == "USD"), Decimal(0)), "USD"),
        )

    # Attention (SCP-01) -----------------------------------------------------------------------
    site_wide_view = section_id is None and user.site_wide
    notifications = (
        (
            await session.execute(
                select(Notification).where(
                    Notification.site_id == user.site_id,
                    visible_to(user),
                    Notification.acked_at.is_(None),
                    Notification.severity != "info",
                    Notification.created_at >= start,
                    Notification.created_at < end,
                )
            )
        )
        .scalars()
        .all()
    )
    attention: list[AttentionItem] = []
    for n in notifications:
        text = f"{n.title} {n.body}"
        relevant = (
            site_wide_view
            or (n.section_id is not None and scoped(n.section_id))
            or any(code in text for code in codes)
            or n.kind.startswith("safety")
        )
        if not relevant:
            continue
        attention.append(
            AttentionItem(
                id=f"att_{n.id}", severity="critical" if n.severity == "critical" else "warning", kind=n.kind,
                title=n.title, detail=n.body, link=n.link, notification_id=n.id, section_id=n.section_id,
                occurred_at=n.created_at,
            )
        )  # fmt: skip
    for item in machines:
        if item.state not in ("delayed", "broken"):
            continue
        kind = "breakdown" if item.state == "broken" else "late_departure"
        if any(item.code in a.title and a.kind == kind for a in attention):
            continue
        attention.append(
            AttentionItem(
                id=f"att_machine_{item.equipment_id}", severity="warning", kind=kind,
                title=f"{item.code} is broken down" if item.state == "broken" else f"{item.code} is delayed",
                detail=item.reason or "", link=f"/deployments/{item.deployment_id}" if item.deployment_id else "/map",
                section_id=item.section_id, occurred_at=now,
            )
        )  # fmt: skip
    attention += await _unconfirmed_drivers(session, shift, machines, facts, now)
    for fuel_row in fuel_rows:
        if fuel_row.low:
            attention.append(
                AttentionItem(
                    id=f"att_fuel_{fuel_row.deployment_id}", severity="critical", kind="low_fuel",
                    title=f"{fuel_row.equipment_code} near its low-fuel threshold (estimate)",
                    detail=f"About {engine.fmt(fuel_row.remaining_l.value or 0)} L left; threshold "
                    f"{engine.fmt(fuel_row.low_fuel_threshold_l.value or 0)} L.",
                    link=f"/deployments/{fuel_row.deployment_id}", occurred_at=now,
                )
            )  # fmt: skip
    # Critical first, then newest.
    attention.sort(key=lambda a: a.occurred_at, reverse=True)
    attention.sort(key=lambda a: 0 if a.severity == "critical" else 1)

    shift_requests = (
        await session.execute(
            select(ShiftRequest.section_id).where(
                ShiftRequest.site_id == user.site_id, ShiftRequest.state.in_(("open", "escalated"))
            )
        )
    ).scalars()
    problems = (
        await session.execute(
            select(ProblemReport.section_id).where(
                ProblemReport.site_id == user.site_id, ProblemReport.status == "open"
            )
        )
    ).scalars()
    # ADD-65 (CQ-73): deliveries recorded on site and not yet checked by a Site manager.
    awaiting_receipt = (
        await session.execute(
            select(CashRequest.section_id)
            .join(CashDelivery, CashDelivery.cash_request_id == CashRequest.id)
            .where(CashRequest.site_id == user.site_id, CashDelivery.received_at.is_(None))
        )
    ).scalars()
    supervisor_expected = [d.supervisor_expected_t for d in deployments if d.supervisor_expected_t is not None]

    return DashboardSummary(
        date=day,
        section_id=section_id,
        attention=attention,
        production=DashboardProduction(
            target_t=shift.target_t if shift else None,
            supervisor_expected_t=_round(sum(supervisor_expected)) if supervisor_expected else None,
            expected_t=_sum_estimate("expected", part(lambda e: e.output.expected_t), "t", "No machines planned"),
            camera_estimate_t=_sum_estimate(
                "camera_estimate", part(lambda e: e.output.camera_estimate_t), "t", "No camera estimate yet"
            ),
            # INV-10: null until something is measured, never the estimate.
            measured_t=_sum_estimate("measured", part(lambda e: e.output.measured_t), "t", "Not measured yet"),
            by_machine=[
                DashboardOutputRow(
                    deployment_id=f.deployment.id,
                    equipment_code=f.deployment.primary_equipment_code,
                    status=f.deployment.status,
                    supervisor_expected_t=f.deployment.supervisor_expected_t,
                    expected_t=f.estimates.output.expected_t,
                    camera_estimate_t=f.estimates.output.camera_estimate_t,
                    measured_t=f.estimates.output.measured_t,
                )
                for f in facts
                if f.deployment.status != "cancelled"
            ],
        ),
        forecast=DashboardForecast(
            hours=hours, output_t=_forecast(facts, hours, now, {r.deployment_id: r for r in fuel_rows})
        ),
        machines=DashboardMachines(counts=counts, items=machines),
        cameras=DashboardCameras(
            ok=sum(1 for c in cameras if c.health == "ok"),
            problem=sum(1 for c in cameras if c.health != "ok"),
            cycles_accepted=sum(1 for o in observations if o.kind == "scoop_cycle" and o.status == "accepted"),
            cycles_needing_review=sum(1 for o in observations if o.status == "needs_review"),
            simulated=any(c.simulated for c in cameras),
        ),
        fuel=DashboardFuel(rows=fuel_rows, requests_waiting=sum(1 for s in fuel_requests if scoped(s))),
        attendance=attendance,
        cash=cash,
        requests_open=sum(1 for s in shift_requests if scoped(s)),
        problems_open=sum(1 for s in problems if scoped(s)),
        deliveries_awaiting_receipt=sum(1 for s in awaiting_receipt if scoped(s)),
        open_alerts=await _open_alerts(session, user),
    )


# --- GET /overview -------------------------------------------------------------------------------


async def overview(session: AsyncSession, user: AuthUser, *, now: datetime, day: date | None) -> OverviewSummary:
    """The contract's OverviewSummary, unchanged (handlers/misc.ts)."""
    day = day or local_date(now)
    start, end = local_day_bounds(day)
    scoped = _scope(user, None)
    deployments = await _day_deployments(session, user, start, end, scoped)

    rows = await _cash_rows(session, user, scoped)
    spend = Decimal(0)
    if rows:
        spend = Decimal(
            await session.scalar(
                select(func.coalesce(func.sum(CashEvent.amount), 0)).where(
                    CashEvent.cash_request_id.in_([r.id for r, _ in rows]),
                    CashEvent.kind == "released",
                    CashEvent.currency == "USD",
                    CashEvent.occurred_at >= start,
                    CashEvent.occurred_at < end,
                )
            )
            or 0
        )
    unexplained = sum((u for r, u in rows if r.currency == "USD"), Decimal(0))

    # Machine states from deployment status; a stale tracker overrides (INV-14).
    stale = await _stale_trackers(session, user.site_id)
    active_rows = (
        await session.execute(
            select(Deployment.id, Deployment.primary_equipment_id, Deployment.status).where(
                Deployment.site_id == user.site_id, Deployment.status.in_(ACTIVE)
            )
        )
    ).all()
    status_of: dict[str, str] = {}
    for _dep, primary, status in active_rows:
        status_of.setdefault(primary, status)
    if active_rows:
        for dep_id, equipment_id in (
            await session.execute(
                select(DeploymentSupport.deployment_id, DeploymentSupport.equipment_id).where(
                    DeploymentSupport.deployment_id.in_([r[0] for r in active_rows])
                )
            )
        ).all():
            status_of.setdefault(equipment_id, next(s for i, _, s in active_rows if i == dep_id))
    machines = OverviewMachines(working=0, idle=0, travelling=0, off=0, stale=0)
    for machine_id in (await session.execute(select(Equipment.id).where(Equipment.site_id == user.site_id))).scalars():
        current = status_of.get(machine_id)
        if machine_id in stale:
            machines.stale += 1
        elif current == "working":
            machines.working += 1
        elif current in ("departed", "finished"):
            machines.travelling += 1
        elif current in ("paused", "released"):
            machines.idle += 1
        else:
            machines.off += 1

    estimates = [await estimates_for(session, d, now) for d in deployments]
    expected = [e.output.expected_t.value for e in estimates if e.output.expected_t.value is not None]
    measured = [e.output.measured_t.value for e in estimates if e.output.measured_t.value is not None]
    recon = await reconciliation_rows(session, user.site_id)
    return OverviewSummary(
        spend_today=money(spend, "USD"),
        cash_unexplained=money(unexplained, "USD"),
        fuel_concerns=sum(1 for r in recon if r.date == day and r.variance_flag),
        machines=machines,
        output=OverviewOutput(
            expected_t=_round(sum(expected)) if expected else None,
            # INV-10: null until something is measured; never filled with the estimate.
            measured_t=_round(sum(measured)) if measured else None,
        ),
        open_alerts=await _open_alerts(session, user),
    )


# --- GET /people/performance (CQ-42) -----------------------------------------------------------------


def _check_period(start: datetime, end: datetime) -> None:
    if start >= end:
        raise Problem("VALIDATION_ERROR", "The period must end after it starts.", [("to", "Must be after from")])


def _period(now: datetime, period_from: datetime | None, period_to: datetime | None) -> tuple[datetime, datetime]:
    day_start, day_end = local_day_bounds(local_date(now))
    start, end = period_from or day_start, period_to or day_end
    _check_period(start, end)
    return start, end


async def people_performance(
    session: AsyncSession,
    user: AuthUser,
    *,
    now: datetime,
    period_from: datetime | None,
    period_to: datetime | None,
    section_id: str | None,
) -> list[PersonPerformance]:
    """One row per employee. Camera estimate and measured stay separate (INV-11); a figure that
    does not apply is null, never 0 (INV-10)."""
    if section_id is not None:
        assert_section(user, section_id)
    start, end = _period(now, period_from, period_to)

    def shift_in_period(s: Shift) -> bool:
        day_start, day_end = local_day_bounds(s.date)
        return start <= day_start < end or (day_start <= start < day_end)

    shifts = [
        s
        for s in (await session.execute(select(Shift).where(Shift.site_id == user.site_id))).scalars()
        if shift_in_period(s)
    ]
    people = (
        (
            await session.execute(
                select(User)
                .where(User.site_id == user.site_id, User.role == "employee", User.deleted_at.is_(None))
                .order_by(User.name)
            )
        )
        .scalars()
        .all()
    )
    memberships: dict[str, list[str]] = defaultdict(list)
    for user_id, sec in (await session.execute(select(UserSection.user_id, UserSection.section_id))).all():
        memberships[user_id].append(sec)
    people = [
        p
        for p in people
        if any(can_see_section(user, s) and (section_id is None or s == section_id) for s in memberships[p.id])
    ]
    shift_ids = [s.id for s in shifts]
    marks: dict[tuple[str, str], str] = {}
    checklists: dict[str, int] = defaultdict(int)
    if shift_ids:
        for r in (
            await session.execute(select(AttendanceRecord).where(AttendanceRecord.shift_id.in_(shift_ids)))
        ).scalars():
            marks[(r.shift_id, r.employee_id)] = r.status
        for employee_id, _shift in (
            await session.execute(
                select(Checklist.employee_id, Checklist.shift_id).where(Checklist.shift_id.in_(shift_ids))
            )
        ).all():
            checklists[employee_id] += 1
    clocks: dict[str, list[ClockEvent]] = defaultdict(list)
    for c in (
        await session.execute(
            select(ClockEvent)
            .where(ClockEvent.site_id == user.site_id, ClockEvent.occurred_at >= start, ClockEvent.occurred_at < end)
            .order_by(ClockEvent.occurred_at)
        )
    ).scalars():
        clocks[c.employee_id].append(c)
    deployments: dict[str, list[Deployment]] = defaultdict(list)
    for d in (
        await session.execute(
            select(Deployment).where(
                Deployment.site_id == user.site_id,
                Deployment.status != "cancelled",
                Deployment.planned_start_at >= start,
                Deployment.planned_start_at < end,
            )
        )
    ).scalars():
        deployments[d.operator_id].append(d)

    result: list[PersonPerformance] = []
    for person in people:
        sections = memberships[person.id]
        mine = [s for s in shifts if any(sec in sections for sec in s.section_ids)]
        statuses = [marks.get((s.id, person.id)) for s in mine]
        hours = 0.0
        open_in: datetime | None = None
        for c in clocks[person.id]:
            if c.kind == "in":
                open_in = c.occurred_at
            elif open_in is not None:
                hours += (c.occurred_at - open_in).total_seconds() / 3600
                open_in = None
        if open_in is not None:
            hours += max(0.0, (min(now, end) - open_in).total_seconds() / 3600)
        estimates = [await estimates_for(session, d, now) for d in deployments[person.id]]
        with_camera = [e for e in estimates if e.scoops.accepted is not None]
        camera = [e.output.camera_estimate_t for e in estimates]
        camera = [v for v in camera if v.available and v.value is not None]
        measured = [v for v in (e.output.measured_t for e in estimates) if v.available and v.value is not None]
        result.append(
            PersonPerformance(
                employee=PersonRef(id=person.id, name=person.name),
                job=person.job or "",
                section_ids=sorted(sections),
                shifts=len(mine),
                present=statuses.count("present"),
                late=statuses.count("late"),
                absent=statuses.count("absent"),
                leave=statuses.count("leave"),
                unmarked=sum(1 for s in statuses if s is None),
                hours_clocked=_round(hours),
                clock_ins_outside_site=sum(1 for c in clocks[person.id] if c.kind == "in" and c.inside_site is False),
                deployments=len(deployments[person.id]),
                cycles_accepted=sum(e.scoops.accepted or 0 for e in with_camera) if with_camera else None,
                camera_estimate_t=_round(sum(v.value or 0 for v in camera)) if camera else None,
                # INV-10: null when nothing was measured, never 0 and never the estimate.
                measured_t=_round(sum(v.value or 0 for v in measured)) if measured else None,
                checklists_completed=checklists[person.id],
                checklists_expected=len(mine) * 2,
                simulated=any(bool(v.simulated) for v in camera),
            )
        )
    return result


# --- GET /reports/equipment?format=csv (INV-26) ------------------------------------------------------


def _stamp(value: datetime) -> str:
    return f"{local_date(value).isoformat()} {local_hhmm(value)}"


@dataclass(frozen=True)
class CsvReport:
    filename: str
    content: str


async def equipment_report(
    session: AsyncSession,
    user: AuthUser,
    *,
    now: datetime,
    period_from: datetime | None,
    period_to: datetime | None,
    format: str | None,
) -> CsvReport:
    """One row per deployment; the first rows state the period and the record limit (INV-26)."""
    if format != "csv":
        raise Problem("VALIDATION_ERROR", "Only format=csv is supported.", [("format", "Use csv")])
    start, end = _period(now, period_from, period_to)
    candidates = (
        (
            await session.execute(
                select(Deployment)
                .where(
                    Deployment.site_id == user.site_id,
                    Deployment.planned_start_at >= start,
                    Deployment.planned_start_at < end,
                )
                .order_by(Deployment.planned_start_at, Deployment.id)
            )
        )
        .scalars()
        .all()
    )
    everything = [d for d in candidates if can_see_deployment(user, d)]
    rows = everything[:REPORT_LIMIT]
    facts = await _facts(session, rows, now)
    sections = {s.id: s.name for s in (await session.execute(select(Section))).scalars()}
    measurements = {
        m.deployment_id: m
        for m in (
            await session.execute(
                select(OutputMeasurement).where(OutputMeasurement.deployment_id.in_([d.id for d in rows]))
            )
        ).scalars()
    } if rows else {}  # fmt: skip

    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(["Period (Africa/Harare)", f"{_stamp(start)} to {_stamp(end)} (end excluded)"])
    writer.writerow(["Record limit", f"{REPORT_LIMIT} ({len(rows)} of {len(everything)} records included)"])
    writer.writerow([])
    writer.writerow(
        [
            "Date", "Machine", "Operator", "Section", "Status", "Released", "Departed (first)", "Departure sources",
            "Work started", "Finished", "Returned", "Expected (t)", "Camera estimate (t)", "Measured (t)",
            "Planned fuel (L)", "Fuel at release (L)",
        ]
    )  # fmt: skip

    def at(f: _Facts, kind: str) -> str:
        value = f.first(kind)
        return local_hhmm(value) if value else ""

    def num(value: float | None) -> str:
        return "" if value is None else engine.fmt(value)

    for f in facts:
        d, est = f.deployment, f.estimates
        departures = sorted((e for e in f.events if e.kind == "departed"), key=lambda e: e.occurred_at)
        sources = " | ".join(
            f"{e.source}{f' by {e.reported_by_name}' if e.reported_by_name else ''} {local_hhmm(e.occurred_at)}"
            for e in departures
        )
        measurement = measurements.get(d.id)
        if est.output.measured_t.value is not None:
            measured = num(est.output.measured_t.value)
        elif measurement is not None:
            # INV-10: say why, never 0.
            measured = f"Not measured — {measurement.reason_if_missing or ''}"
        else:
            measured = ""
        camera = est.output.camera_estimate_t
        camera_text = "" if camera.value is None else f"{num(camera.value)}{' (simulated)' if camera.simulated else ''}"
        writer.writerow(
            [
                local_date(d.planned_start_at).isoformat(), d.primary_equipment_code, d.operator_name,
                sections.get(d.section_id, d.section_id), d.status, at(f, "released"), at(f, "departed"), sources,
                at(f, "work_started"), at(f, "finished"), at(f, "returned"), num(est.output.expected_t.value),
                camera_text, measured, num(est.fuel.total_l.value), num(d.fuel_at_release_l),
            ]
        )  # fmt: skip
    return CsvReport(filename=f"equipment-report-{local_date(start).isoformat()}.csv", content=buffer.getvalue())


__all__ = [
    "CsvReport",
    "dashboard",
    "equipment_report",
    "overview",
    "people_performance",
]


async def fuel_machines(
    session: AsyncSession, user: AuthUser, *, now: datetime, section_id: str | None
) -> list[FuelMachineRow]:
    """ADD-27 (CQ-60): each machine's fuel today for the supervisor (their sections) or the site.
    The remaining fuel and next refill are estimates: from the running deployment, else from the
    day's last issue (ADD-26)."""
    from app.modules.fuel.models import FuelMovement
    from app.modules.fuel.service import issue_estimate

    if section_id is not None:
        assert_section(user, section_id)
    scoped = _scope(user, section_id)
    start, end = local_day_bounds(local_date(now))
    machines = [
        m
        for m in (
            await session.execute(select(Equipment).where(Equipment.site_id == user.site_id).order_by(Equipment.code))
        ).scalars()
        if scoped(m.section_id)
    ]
    ids = [m.id for m in machines]
    issues = (
        (
            await session.execute(
                select(FuelMovement)
                .where(
                    FuelMovement.equipment_id.in_(ids),
                    FuelMovement.kind == "issue",
                    FuelMovement.occurred_at >= start,
                    FuelMovement.occurred_at < end,
                )
                .order_by(FuelMovement.occurred_at)
            )
        )
        .scalars()
        .all()
    )
    received = (
        (
            await session.execute(
                select(FuelRequest).where(
                    FuelRequest.equipment_id.in_(ids),
                    FuelRequest.received_at >= start,
                    FuelRequest.received_at < end,
                )
            )
        )
        .scalars()
        .all()
    )
    deployments = await _day_deployments(session, user, start, end, scoped)
    facts = await _facts(session, deployments, now)
    rows: list[FuelMachineRow] = []
    for m in machines:
        mine = [i for i in issues if i.equipment_id == m.id]
        got = sum(float(r.received_litres or 0) for r in received if r.equipment_id == m.id)
        todays = [f for f in facts if f.deployment.primary_equipment_id == m.id]
        field = sum(
            float(e.payload.get("litres", 0))
            for f in todays
            for e in f.events
            if e.kind == "fuel_added" and isinstance(e.payload.get("litres"), (int, float))
        )
        active = next((f for f in todays if f.deployment.status in ACTIVE), None)
        remaining: EstimateValue | None = None
        refill_at: datetime | None = None
        notes: list[str] = []
        if active is not None:
            row = _fuel_row(active, got, now)
            remaining, refill_at, notes = row.remaining_l, row.refuel_by_at, row.refuel_assumptions
        elif mine:
            estimate = await issue_estimate(session, mine[-1])
            if estimate is not None and estimate.available:
                refill_at, notes = estimate.next_refill_at, estimate.assumptions
        rows.append(
            FuelMachineRow(
                equipment_id=m.id, equipment_code=m.code, section_id=m.section_id,
                fuel_type="petrol" if m.fuel_type == "petrol" else "diesel", tank_capacity_l=m.tank_capacity_l,
                issues_today=[
                    FuelIssueLine(litres=i.litres, occurred_at=i.occurred_at, recorded_by_name=i.recorded_by_name)
                    for i in mine
                ],
                issued_l=_round(sum(i.litres for i in mine)), received_l=_round(got), field_recorded_l=_round(field),
                remaining_l=remaining, next_refill_at=refill_at, refill_assumptions=notes,
            )
        )  # fmt: skip
    return rows
