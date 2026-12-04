"""Deployment estimates: a faithful port of packages/mocks/src/estimates.ts.

Everything is computed from the deployment's frozen snapshot (INV-05). Each figure keeps its own
kind, unit and assumptions (INV-11); a missing measurement stays null with its reason (INV-10);
a forecast exists only with a healthy camera and enough accepted cycles (INV-14/15).

Pure functions: no database, no clock. Rounding follows JavaScript's Math.round (half up), so the
server and the mock API give identical numbers and assumption texts.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from app.modules.estimates.schemas import (
    DeploymentEstimates,
    EstimateKind,
    EstimateValue,
    FuelEstimates,
    OutputEstimates,
    Scoops,
)

# --- inputs ------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Snapshot:
    """The operating figures frozen at release (an OperatingProfile)."""

    id: str
    tank_capacity_l: float
    travel_fuel_l_per_km: float
    working_fuel_l_per_h: float
    idle_fuel_l_per_h: float
    min_reserve_l: float
    bucket_size_m3: float | None = None
    typical_fill_pct: float | None = None
    normal_cycle_s: float | None = None
    material_density_t_per_m3: float | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Snapshot:
        def optional(name: str) -> float | None:
            value = data.get(name)
            return None if value is None else float(value)

        return cls(
            id=str(data["id"]),
            tank_capacity_l=float(data["tank_capacity_l"]),
            travel_fuel_l_per_km=float(data["travel_fuel_l_per_km"]),
            working_fuel_l_per_h=float(data["working_fuel_l_per_h"]),
            idle_fuel_l_per_h=float(data["idle_fuel_l_per_h"]),
            min_reserve_l=float(data["min_reserve_l"]),
            bucket_size_m3=optional("bucket_size_m3"),
            typical_fill_pct=optional("typical_fill_pct"),
            normal_cycle_s=optional("normal_cycle_s"),
            material_density_t_per_m3=optional("material_density_t_per_m3"),
        )


@dataclass(frozen=True)
class Plan:
    """What the supervisor entered at release."""

    one_way_distance_km: float
    planned_working_h: float
    planned_idle_h: float
    fuel_at_release_l: float
    fuel_check_method: str
    low_fuel_warning_margin_l: float
    status: str


@dataclass(frozen=True)
class Event:
    kind: str
    occurred_at: datetime
    payload: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class PauseSpan:
    started_at: datetime
    ended_at: datetime | None


@dataclass(frozen=True)
class CameraState:
    health: str  # ok | stale | offline | uncalibrated
    simulated: bool


@dataclass(frozen=True)
class MeasurementFacts:
    status: str
    quantity: float | None
    unit: str | None
    method: str | None
    reason_if_missing: str | None
    measured_by_name: str | None


@dataclass(frozen=True)
class Facts:
    snapshot: Snapshot
    plan: Plan
    events: Sequence[Event] = ()
    pauses: Sequence[PauseSpan] = ()
    camera: CameraState | None = None
    accepted_cycles: int = 0
    measurement: MeasurementFacts | None = None


# --- JavaScript-compatible number formatting -------------------------------------------------------


def js_round(value: float, digits: int = 2) -> float:
    """Math.round(value * 10^digits) / 10^digits — half rounds up, like the mock."""
    factor = float(10**digits)
    return math.floor(value * factor + 0.5) / factor


def js_round_int(value: float) -> int:
    return math.floor(value + 0.5)


def fmt(value: float) -> str:
    """String(round(value)) in JavaScript: 4 → "4", 2.4 → "2.4"."""
    rounded = js_round(value)
    return str(int(rounded)) if rounded.is_integer() else repr(rounded)


def estimate(
    kind: EstimateKind, value: float | None, unit: str, assumptions: list[str], *, simulated: bool | None = None
) -> EstimateValue:
    return EstimateValue(
        kind=kind,
        value=None if value is None else js_round(value),
        unit=unit,
        assumptions=assumptions,
        available=value is not None,
        simulated=simulated,
    )


def _hours(start: datetime, end: datetime) -> float:
    return (end - start).total_seconds() / 3600


def worked_hours(work_started_at: datetime, until: datetime, pauses: Sequence[PauseSpan]) -> float:
    """Hours between work start and `until`, minus recorded pauses."""
    hours = _hours(work_started_at, until)
    for pause in pauses:
        end = pause.ended_at or until
        start = max(pause.started_at, work_started_at)
        stop = min(end, until)
        if stop > start:
            hours -= _hours(start, stop)
    return max(0.0, hours)


def _first(events: Sequence[Event], kind: str) -> datetime | None:
    times = sorted(e.occurred_at for e in events if e.kind == kind)
    return times[0] if times else None


# --- the engine ----------------------------------------------------------------------------------


def fuel_estimates(facts: Facts) -> FuelEstimates:
    s, plan = facts.snapshot, facts.plan
    source = f"figures {s.id}"
    km = plan.one_way_distance_km
    travel = 2 * km * s.travel_fuel_l_per_km
    working = plan.planned_working_h * s.working_fuel_l_per_h
    idle = plan.planned_idle_h * s.idle_fuel_l_per_h
    total = travel + working + idle
    added = sum(
        float(e.payload["litres"])
        for e in facts.events
        if e.kind == "fuel_added" and isinstance(e.payload.get("litres"), (int, float))
    )
    remaining = plan.fuel_at_release_l + added - total
    low_fuel = km * s.travel_fuel_l_per_km + s.min_reserve_l
    remaining_text = (
        f"{fmt(plan.fuel_at_release_l)} L at release ({plan.fuel_check_method})"
        + (f" + {fmt(added)} L added in the field" if added > 0 else "")
        + f" − {fmt(total)} L planned use"
    )
    return FuelEstimates(
        travel_l=estimate(
            "expected", travel, "L", [f"2 × {fmt(km)} km × {fmt(s.travel_fuel_l_per_km)} L/km ({source})"]
        ),
        working_l=estimate(
            "expected",
            working,
            "L",
            [f"{fmt(plan.planned_working_h)} h × {fmt(s.working_fuel_l_per_h)} L/h working ({source})"],
        ),
        idle_l=estimate(
            "expected", idle, "L", [f"{fmt(plan.planned_idle_h)} h × {fmt(s.idle_fuel_l_per_h)} L/h idle ({source})"]
        ),
        total_l=estimate("expected", total, "L", ["Travel + working + idle, planned"]),
        remaining_after_return_l=estimate(
            "expected", remaining, "L", [remaining_text, "Estimate: do a physical check before relying on it"]
        ),
        low_fuel_threshold_l=estimate(
            "expected",
            low_fuel,
            "L",
            [
                f"{fmt(km)} km × {fmt(s.travel_fuel_l_per_km)} L/km to return + {fmt(s.min_reserve_l)} L reserve",
                f"Warn {fmt(plan.low_fuel_warning_margin_l)} L earlier",
            ],
        ),
    )


def compute_estimates(facts: Facts, now: datetime) -> DeploymentEstimates:
    s, plan = facts.snapshot, facts.plan
    fuel = fuel_estimates(facts)

    has_bucket_figures = (
        s.bucket_size_m3 is not None
        and s.typical_fill_pct is not None
        and s.material_density_t_per_m3 is not None
        and s.normal_cycle_s is not None
    )
    bucket_m3 = (s.bucket_size_m3 or 0) * ((s.typical_fill_pct or 0) / 100) if has_bucket_figures else None
    bucket_t = bucket_m3 * (s.material_density_t_per_m3 or 0) if bucket_m3 is not None else None
    expected_scoops = (
        js_round_int(plan.planned_working_h * 3600 / s.normal_cycle_s)
        if has_bucket_figures and s.normal_cycle_s
        else None
    )
    bucket_text = (
        f"{fmt(s.bucket_size_m3 or 0)} m³ bucket × {fmt(s.typical_fill_pct or 0)}% fill × "
        f"{fmt(s.material_density_t_per_m3 or 0)} t/m³ = {fmt(bucket_t)} t per scoop"
        if bucket_t is not None
        else ""
    )

    if expected_scoops is not None and bucket_t is not None:
        expected = estimate(
            "expected",
            expected_scoops * bucket_t,
            "t",
            [
                f"{fmt(plan.planned_working_h)} h × 3600 / {fmt(s.normal_cycle_s or 0)} s cycle"
                f" = {expected_scoops} scoops",
                bucket_text,
            ],
        )
    else:
        expected = estimate("expected", None, "t", ["No bucket figures for this machine"])

    camera = facts.camera
    work_started_at = _first(facts.events, "work_started")
    finished_at = _first(facts.events, "finished")
    accepted = facts.accepted_cycles
    camera_healthy = camera is not None and camera.health == "ok"

    if camera is None:
        camera_estimate = estimate("camera_estimate", None, "t", ["No scoop camera on this machine"])
    elif work_started_at is None:
        camera_estimate = estimate("camera_estimate", None, "t", ["Work has not started"], simulated=camera.simulated)
    elif bucket_t is None:
        camera_estimate = estimate(
            "camera_estimate", None, "t", ["No bucket figures for this machine"], simulated=camera.simulated
        )
    else:
        notes = [f"{accepted} accepted cycles × {fmt(bucket_t)} t", "Estimated from observed cycles, not weighed"]
        if camera.simulated:
            notes.append("Simulated camera feed – pilot pending")
        if not camera_healthy:
            notes.append(f"Camera is {camera.health}: cycles after the last frame are not counted")
        camera_estimate = estimate("camera_estimate", accepted * bucket_t, "t", notes, simulated=camera.simulated)

    # INV-15: a forecast needs ≥ 5 accepted cycles and a healthy camera, while work is going on.
    blockers: list[str] = []
    if plan.status not in ("working", "paused"):
        blockers.append("Only while work is in progress")
    if camera is None:
        blockers.append("No scoop camera on this machine")
    elif not camera_healthy:
        blockers.append(f"Camera is {camera.health}")
    if accepted < 5:
        blockers.append("Needs at least 5 accepted cycles")
    if bucket_t is None:
        blockers.append("No bucket figures for this machine")
    camera_simulated = camera.simulated if camera is not None else None
    if blockers or work_started_at is None or bucket_t is None:
        forecast = estimate("forecast", None, "t", blockers, simulated=camera_simulated)
    else:
        elapsed = worked_hours(work_started_at, now, facts.pauses)
        rate_per_h = accepted / elapsed if elapsed > 0 else 0.0
        remaining_h = max(0.0, plan.planned_working_h - elapsed)
        cycles = accepted + rate_per_h * remaining_h
        forecast = estimate(
            "forecast",
            cycles * bucket_t,
            "t",
            [
                f"{accepted} cycles so far at {fmt(rate_per_h)} per hour",
                f"{fmt(remaining_h)} planned working hours left",
                bucket_text,
                "Forecast: an estimate, not a measurement",
            ],
            simulated=camera_simulated,
        )

    m = facts.measurement
    if finished_at is None or m is None:
        measured = estimate("measured", None, "t", ["Not measured yet — work not finished"])
    elif m.status != "measured" or m.quantity is None:
        # INV-10: never 0, never the estimate.
        measured = estimate("measured", None, "t", [f"Not measured — {m.reason_if_missing or 'no reason given'}"])
    elif m.unit == "m3":
        density = s.material_density_t_per_m3
        if density is not None:
            measured = estimate(
                "measured",
                m.quantity * density,
                "t",
                [f"{fmt(m.quantity)} m³ measured ({m.method or 'method not given'}) × {fmt(density)} t/m³"],
            )
        else:
            measured = estimate(
                "measured", None, "t", [f"{fmt(m.quantity)} m³ measured; no density to convert to tonnes"]
            )
    else:
        by = f", by {m.measured_by_name}" if m.measured_by_name else ""
        measured = estimate("measured", m.quantity, "t", [f"{m.method or 'Method not given'}{by}"])

    return DeploymentEstimates(
        fuel=fuel,
        output=OutputEstimates(
            expected_t=expected,
            camera_estimate_t=camera_estimate,
            gps_estimate=estimate("gps_estimate", None, "t", ["GPS output estimate is not built in this MVP"]),
            forecast_t=forecast,
            measured_t=measured,
        ),
        scoops=Scoops(expected=expected_scoops, accepted=accepted if camera is not None else None),
    )
