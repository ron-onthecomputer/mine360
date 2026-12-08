"""The EX 01 golden figures (spec §12.1, root CLAUDE.md §8) — an acceptance check.

Expected 576 t · camera estimate 552 t (230 cycles) · measured 520 t; fuel 101 L total, 139 L
remaining, 48 L low-fuel threshold. Each figure keeps its own kind and unit (INV-11).
"""

from __future__ import annotations

from datetime import UTC, datetime

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import local_time
from app.modules.cameras.models import CvObservation
from app.modules.estimates import engine
from tests.conftest import demo_sign_in, idem

DAY = datetime(2026, 11, 28, tzinfo=UTC).date()

EX01 = engine.Snapshot(
    id="op_ex01_v1",
    tank_capacity_l=300,
    travel_fuel_l_per_km=2,
    working_fuel_l_per_h=20,
    idle_fuel_l_per_h=5,
    min_reserve_l=40,
    bucket_size_m3=2,
    typical_fill_pct=80,
    normal_cycle_s=60,
    material_density_t_per_m3=1.5,
)
PLAN = engine.Plan(
    one_way_distance_km=4,
    planned_working_h=4,
    planned_idle_h=1,
    fuel_at_release_l=240,
    fuel_check_method="Dipstick",
    low_fuel_warning_margin_l=10,
    status="returned",
)


def at(hhmm: str) -> datetime:
    return local_time(DAY, hhmm)


def _facts(**overrides: object) -> engine.Facts:
    base: dict[str, object] = {
        "snapshot": EX01,
        "plan": PLAN,
        "events": [
            engine.Event("work_started", at("08:15")),
            engine.Event("finished", at("13:15")),
        ],
        "pauses": [engine.PauseSpan(at("10:30"), at("10:45"))],
        "camera": engine.CameraState(health="ok", simulated=True),
        "accepted_cycles": 230,
        "measurement": engine.MeasurementFacts("measured", 520, "t", "Weighbridge tickets", None, "Farai Ncube"),
    }
    return engine.Facts(**{**base, **overrides})  # type: ignore[arg-type]


def test_ex01_golden_figures() -> None:
    e = engine.compute_estimates(_facts(), at("15:00"))

    assert e.fuel.travel_l.value == 16
    assert e.fuel.working_l.value == 80
    assert e.fuel.idle_l.value == 5
    assert (e.fuel.total_l.value, e.fuel.total_l.unit, e.fuel.total_l.kind) == (101, "L", "expected")
    assert e.fuel.remaining_after_return_l.value == 139
    assert e.fuel.low_fuel_threshold_l.value == 48
    assert e.scoops.expected == 240
    assert e.scoops.accepted == 230
    assert (e.output.expected_t.value, e.output.expected_t.kind) == (576, "expected")
    assert (e.output.camera_estimate_t.value, e.output.camera_estimate_t.kind) == (552, "camera_estimate")
    assert e.output.camera_estimate_t.simulated is True
    assert (e.output.measured_t.value, e.output.measured_t.kind) == (520, "measured")
    # INV-15: no forecast once the deployment is over.
    assert e.output.forecast_t.value is None
    assert e.output.forecast_t.available is False


def test_assumptions_name_the_figures_used() -> None:
    e = engine.compute_estimates(_facts(), at("15:00"))

    assert e.fuel.travel_l.assumptions == ["2 × 4 km × 2 L/km (figures op_ex01_v1)"]
    assert e.fuel.remaining_after_return_l.assumptions == [
        "240 L at release (Dipstick) − 101 L planned use",
        "Estimate: do a physical check before relying on it",
    ]
    assert e.output.expected_t.assumptions == [
        "4 h × 3600 / 60 s cycle = 240 scoops",
        "2 m³ bucket × 80% fill × 1.5 t/m³ = 2.4 t per scoop",
    ]
    assert e.output.camera_estimate_t.assumptions == [
        "230 accepted cycles × 2.4 t",
        "Estimated from observed cycles, not weighed",
        "Simulated camera feed – pilot pending",
    ]


def test_a_missing_measurement_is_null_with_its_reason_never_zero() -> None:
    """INV-10."""
    missing = engine.MeasurementFacts("not_yet_available", None, None, None, "Weighbridge down", None)

    measured = engine.compute_estimates(_facts(measurement=missing), at("15:00")).output.measured_t

    assert measured.value is None
    assert measured.available is False
    assert measured.assumptions == ["Not measured — Weighbridge down"]


def test_forecast_needs_a_healthy_camera_and_five_cycles() -> None:
    """INV-14/15: a stale camera means no forecast, and the camera estimate says why."""
    working = engine.Plan(**{**PLAN.__dict__, "status": "working"})
    events = [engine.Event("work_started", at("08:15"))]

    healthy = engine.compute_estimates(_facts(plan=working, events=events, measurement=None), at("11:15"))
    stale = engine.compute_estimates(
        _facts(plan=working, events=events, measurement=None, camera=engine.CameraState("stale", True)), at("11:15")
    )
    few = engine.compute_estimates(
        _facts(plan=working, events=events, measurement=None, accepted_cycles=4), at("11:15")
    )

    assert healthy.output.forecast_t.available is True
    assert healthy.output.forecast_t.assumptions[-1] == "Forecast: an estimate, not a measurement"
    assert stale.output.forecast_t.available is False
    assert "Camera is stale" in stale.output.forecast_t.assumptions
    assert "Camera is stale: cycles after the last frame are not counted" in stale.output.camera_estimate_t.assumptions
    assert "Needs at least 5 accepted cycles" in few.output.forecast_t.assumptions


def test_field_fuel_is_added_to_the_remaining_estimate() -> None:
    events = [engine.Event("fuel_added", at("11:00"), {"litres": 40})]

    remaining = engine.compute_estimates(_facts(events=events), at("15:00")).fuel.remaining_after_return_l

    assert remaining.value == 179
    assert remaining.assumptions[0] == "240 L at release (Dipstick) + 40 L added in the field − 101 L planned use"


def test_rounding_matches_javascript() -> None:
    assert engine.js_round(0.125) == 0.13  # Python's round() would give 0.12
    assert engine.js_round(2.4000000000000004) == 2.4
    assert engine.fmt(4.0) == "4"
    assert engine.fmt(0.45) == "0.45"


# --- through the API, on the seeded example ----------------------------------------------------


async def test_the_api_returns_the_golden_figures_for_the_seeded_example(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    pm = await demo_sign_in(client, "manager")

    e = (await client.get("/api/v1/deployments/dep_ex01/estimates", headers=pm.headers)).json()

    assert e["fuel"]["total_l"] == {
        "kind": "expected",
        "value": 101.0,
        "unit": "L",
        "assumptions": ["Travel + working + idle, planned"],
        "available": True,
        "simulated": None,
    }
    assert e["fuel"]["remaining_after_return_l"]["value"] == 139
    assert e["fuel"]["low_fuel_threshold_l"]["value"] == 48
    assert e["scoops"] == {"expected": 240, "accepted": 230}
    assert e["output"]["expected_t"]["value"] == 576
    assert e["output"]["camera_estimate_t"]["value"] == 552
    assert e["output"]["camera_estimate_t"]["simulated"] is True
    assert e["output"]["measured_t"]["value"] == 520
    assert e["output"]["forecast_t"]["available"] is False
    assert e["output"]["gps_estimate"]["available"] is False


async def test_the_seed_has_230_cycles_inside_work_time_and_outside_the_pause(riverbed: AsyncSession) -> None:
    cycles = (
        await riverbed.execute(
            select(CvObservation.observed_at, CvObservation.simulated).where(
                CvObservation.deployment_id == "dep_ex01",
                CvObservation.kind == "scoop_cycle",
                CvObservation.status == "accepted",
            )
        )
    ).all()

    assert len(cycles) == 230
    for observed_at, simulated in cycles:
        assert at("08:15") < observed_at < at("13:15")
        assert not at("10:30") <= observed_at < at("10:45")
        assert simulated is True


async def test_estimates_use_the_snapshot_not_the_current_figures(client: AsyncClient, riverbed: AsyncSession) -> None:
    """INV-05: new operating figures never change a released deployment."""
    pm = await demo_sign_in(client, "manager")
    created = await client.post(
        "/api/v1/equipment/eq_ex01/operating-profiles",
        json={
            "valid_from": "2026-11-28T04:30:00Z", "tank_capacity_l": 300, "bucket_size_m3": 2.5,
            "typical_fill_pct": 90, "travel_fuel_l_per_km": 3, "travel_speed_kmh": 5, "working_fuel_l_per_h": 30,
            "idle_fuel_l_per_h": 6, "normal_cycle_s": 50, "min_reserve_l": 50, "material_density_t_per_m3": 1.6,
            "figures_source": "New engine",
        },
        headers={**pm.headers, **idem()},
    )  # fmt: skip

    e = (await client.get("/api/v1/deployments/dep_ex01/estimates", headers=pm.headers)).json()
    deployment = (await client.get("/api/v1/deployments/dep_ex01", headers=pm.headers)).json()

    assert created.status_code == 201
    assert e["fuel"]["total_l"]["value"] == 101
    assert e["output"]["expected_t"]["value"] == 576
    assert deployment["snapshot"]["id"] == "op_ex01_v1"
    assert deployment["snapshot"]["working_fuel_l_per_h"] == 20
