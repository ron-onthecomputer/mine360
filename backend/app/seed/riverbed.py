"""The Riverbed world, area by area. Ids match the mock seed so E2E links keep working."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from sqlalchemy.dialects.postgresql import Range
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import local_date, local_time
from app.core.permissions import ROLE_PERMISSIONS, ROLES
from app.core.security import hash_password, normalise_phone
from app.core.storage import LocalStorage
from app.modules.cameras.models import Camera, CvObservation
from app.modules.deployments.models import (
    Booking,
    Deployment,
    DeploymentEvent,
    DeploymentSupport,
    OutputMeasurement,
    Pause,
)
from app.modules.equipment.models import Equipment, OperatingProfile
from app.modules.equipment.schemas import OperatingProfileOut
from app.modules.identity.models import Section, Site, Tenant, User, UserSection
from app.modules.shifts.models import AttendanceRecord, ClockEvent, Shift
from app.modules.site.models import Geofence, SafetyRules, SiteSettings
from app.seed.geometry import PLACES, near_base, rect

DEMO_PASSWORD = "demo"  # noqa: S105  (demo seed only; refused when ENV=production)

TENANT = "ten_riverbed"
SITE = "site_riverbed"
NORTH = "sec_north"
SOUTH = "sec_south"


@dataclass(frozen=True)
class SeedClock:
    """'Today' at the site, and helpers for wall-clock times on it (plus where seeded files go)."""

    now: datetime
    storage: LocalStorage | None = None

    @property
    def today(self) -> date:
        return local_date(self.now)

    @property
    def yesterday(self) -> date:
        return self.today - timedelta(days=1)

    def t(self, hhmm: str, seconds: int = 0) -> datetime:
        return local_time(self.today, hhmm, seconds)

    def y(self, hhmm: str) -> datetime:
        return local_time(self.yesterday, hhmm)

    def days_ago(self, days: int, hhmm: str = "06:00") -> datetime:
        return local_time(self.today - timedelta(days=days), hhmm)


# (id, name, role, sections, job, demo login n or None)
PEOPLE: list[tuple[str, str, str, tuple[str, ...], str, int | None]] = [
    ("usr_simba", "Simba Mutasa", "boss", (NORTH, SOUTH), "Owner", 1),
    # ADD-61 (CQ-72): a second executive; any two executives approve above the limit (no lead executive).
    ("usr_ruvimbo", "Ruvimbo Sithole", "boss", (NORTH, SOUTH), "Director", 9),
    # ADD-37: one Site manager role replaces the Project Manager and the section supervisor. Farai is a
    # second Site manager, so a request one makes can be decided by the other (INV-21).
    ("usr_tatenda", "Tatenda Moyo", "site_manager", (NORTH, SOUTH), "Site manager", 2),
    ("usr_farai", "Farai Ncube", "site_manager", (NORTH, SOUTH), "Site manager", 3),
    ("usr_tinashe", "Tinashe Dube", "employee", (NORTH,), "Excavator operator", 4),
    ("usr_chipo", "Chipo Sibanda", "storekeeper", (NORTH, SOUTH), "Storekeeper", 5),
    ("usr_nyasha", "Nyasha Gumbo", "cashier", (NORTH, SOUTH), "Cashier", 6),
    ("usr_tendai", "Tendai Mhlanga", "platform_admin", (), "Mine360 platform team", 7),
    # ADD-49: the gate guard counts tipper trips per stockpile.
    ("usr_kudzai", "Kudzai Nhamo", "guard", (NORTH, SOUTH), "Gate guard", 8),
    # additions.md §L (CQ-85): the cook records meals in the Employee app.
    ("usr_rudo", "Rudo Chikwanha", "cook", (NORTH, SOUTH), "Cook", 10),
    # Other staff (no sign-in).
    ("usr_blessing", "Blessing Zulu", "site_manager", (NORTH, SOUTH), "Site manager", None),
    ("usr_tafadzwa", "Tafadzwa Chirwa", "employee", (NORTH,), "Loader operator", None),
    ("usr_kuda", "Kudakwashe Marufu", "employee", (NORTH,), "Tipper driver", None),
    ("usr_rumbi", "Rumbidzai Nyathi", "employee", (NORTH,), "Tipper driver", None),
    ("usr_takudzwa", "Takudzwa Banda", "employee", (NORTH,), "General hand", None),
    ("usr_precious", "Precious Mapfumo", "employee", (NORTH,), "Sampler", None),
    ("usr_munya", "Munyaradzi Phiri", "employee", (NORTH,), "General hand", None),
    ("usr_tapiwa", "Tapiwa Mlambo", "employee", (SOUTH,), "Excavator operator", None),
    ("usr_nomsa", "Nomsa Ndlovu", "employee", (SOUTH,), "Tipper driver", None),
]

# Sign-in aliases shown by the apps' demo hint: boss, manager, farai, employee, storekeeper, cashier, guard, cook,
# admin.
ALIASES = {
    "usr_simba": "boss",
    "usr_ruvimbo": "boss2",
    "usr_tatenda": "manager",
    "usr_farai": "farai",
    "usr_tinashe": "employee",
    "usr_chipo": "storekeeper",
    "usr_nyasha": "cashier",
    "usr_tendai": "admin",
    "usr_kudzai": "guard",
    "usr_rudo": "cook",
}


async def seed_identity(session: AsyncSession, clock: SeedClock) -> None:
    created = clock.days_ago(120)
    session.add(Tenant(id=TENANT, name="Riverbed Mining (Pvt) Ltd", created_at=created))
    await session.flush()
    session.add(Site(id=SITE, tenant_id=TENANT, name="Riverbed", timezone="Africa/Harare", created_at=created))
    await session.flush()
    session.add_all(
        [
            Section(
                id=NORTH,
                tenant_id=TENANT,
                site_id=SITE,
                name="North pit",
                supervisor_id="usr_farai",
                created_at=created,
            ),
            Section(
                id=SOUTH,
                tenant_id=TENANT,
                site_id=SITE,
                name="South pit",
                supervisor_id="usr_blessing",
                created_at=created,
            ),
        ]
    )
    await session.flush()

    password_hash = hash_password(DEMO_PASSWORD)
    for user_id, name, role, _sections, job, login in PEOPLE:
        alias = ALIASES.get(user_id)
        phone = f"+263 77 100 00{login:02d}" if login else None
        session.add(
            User(
                id=user_id,
                tenant_id=TENANT,
                site_id=SITE,
                name=name,
                role=role,
                job=job,
                email=f"{alias}@riverbed.example" if alias else None,
                username=alias,
                phone=phone,
                phone_normalized=normalise_phone(phone) if phone else None,
                password_hash=password_hash if login else None,
                active=True,
                created_at=created,
            )
        )
    await session.flush()
    for user_id, _name, _role, sections, _job, _login in PEOPLE:
        for section_id in sections:
            session.add(UserSection(user_id=user_id, section_id=section_id))
    await session.flush()


SAFETY_RULES = (
    "Wear your hard hat, reflective vest and safety boots at all times in the pit.",
    "Nobody walks inside an excavator's swing area while it works.",
    "Walk around your machine and check it before you start it.",
    "Keep 3 machine lengths from the edge of a pit wall or stockpile.",
    "Stop work and press Safety stop if anything is unsafe. You will never be blamed for it.",
    "No alcohol or drugs on site. Tell your manager if you are not fit to work.",
)


async def seed_site(session: AsyncSession, clock: SeedClock) -> None:
    geofences = [
        ("gf_base_camp", "Base camp", "base_camp", rect(PLACES["base_camp"], 0.25, 0.25)),
        ("gf_fuel_bay", "Fuel bay", "fuel_bay", rect(PLACES["fuel_bay"], 0.04, 0.04)),
        ("gf_north_pit", "North pit (block B)", "work_area", rect(PLACES["north_pit"], 0.4, 0.5)),
        ("gf_south_pit", "South pit", "work_area", rect(PLACES["south_pit"], 0.35, 0.45)),
        ("gf_wash_plant", "Wash plant", "wash_plant", rect(PLACES["wash_plant"], 0.15, 0.15)),
        ("gf_stockpile", "ROM stockpile", "stockpile", rect(PLACES["stockpile"], 0.1, 0.12)),
        ("gf_river_buffer", "Riverbank buffer (no-go)", "no_go", rect(PLACES["river_buffer"], 0.05, 1.6)),
    ]
    for geofence_id, name, kind, geojson in geofences:
        session.add(Geofence(id=geofence_id, tenant_id=TENANT, site_id=SITE, name=name, kind=kind, geojson=geojson))
    session.add(
        SafetyRules(
            site_id=SITE,
            tenant_id=TENANT,
            version=1,
            rules=list(SAFETY_RULES),
            updated_by_name="Tatenda Moyo",
            updated_at=clock.days_ago(7, "08:00"),
        )
    )
    session.add(
        SiteSettings(
            site_id=SITE,
            tenant_id=TENANT,
            default_departure_alert_after_min=15,
            default_low_fuel_warning_margin_l=10,
            pause_delay_after_min=30,
            slow_cycle_threshold_pct=25,
            pm_may_record_fuel_issue=True,
            baseline_t_per_l=2,
            role_permissions={role: list(ROLE_PERMISSIONS[role]) for role in ROLES},
            version=1,
            updated_by_name="Tatenda Moyo",
            updated_at=clock.days_ago(30, "09:00"),
        )
    )
    await session.flush()


# --- Phase 4: equipment, operating figures, shifts, clock-ins, attendance --------------------------

EX01, FL01, TT01, TT02, EX02, TT03 = "eq_ex01", "eq_fl01", "eq_tt01", "eq_tt02", "eq_ex02", "eq_tt03"
EX01_PROFILE = "op_ex01_v1"

# (id, code, category, make/model, tank L, status, version, home section)
# ADD-50: the tippers' designed load when full (t).
TIPPER_LOADS = {"eq_tt01": 20.0, "eq_tt02": 20.0, "eq_tt03": 15.0}

EQUIPMENT: list[tuple[str, str, str, str, float, str, int, str]] = [
    (EX01, "EX 01", "excavator", "CAT 320", 300, "available", 3, NORTH),
    (FL01, "FL 01", "loader", "CAT 950", 250, "deployed", 2, NORTH),
    (TT01, "TT 01", "tipper", "Sinotruk Howo 371", 400, "deployed", 2, NORTH),
    (TT02, "TT 02", "tipper", "Sinotruk Howo 371", 400, "available", 2, NORTH),
    (EX02, "EX 02", "excavator", "Komatsu PC200", 300, "deployed", 1, SOUTH),
    (TT03, "TT 03", "tipper", "FAW J6", 350, "deployed", 1, SOUTH),
    # ADD-51: the wash plant and the camp generator use fuel too, so they are in the fuel plan.
    ("eq_wp01", "WP 01", "wash_plant", "Trommel wash plant 50 t/h", 400, "available", 1, NORTH),
    ("eq_gen01", "GEN 01", "generator", "Perkins 60 kVA", 200, "available", 1, NORTH),
]


def shift_id_for(day: date) -> str:
    return f"shf_{day.isoformat().replace('-', '_')}"


def profile_rows(clock: SeedClock) -> list[dict[str, object]]:
    """The operating figures, as dicts so the deployment seed can freeze copies (INV-05)."""
    base = {"valid_from": clock.days_ago(25), "created_at": clock.days_ago(25), "checked_by_name": "Tatenda Moyo"}
    ex01 = {
        **base, "id": EX01_PROFILE, "equipment_id": EX01, "tank_capacity_l": 300, "bucket_size_m3": 2,
        "typical_fill_pct": 80, "travel_fuel_l_per_km": 2, "travel_speed_kmh": 5, "working_fuel_l_per_h": 20,
        "idle_fuel_l_per_h": 5, "normal_cycle_s": 60, "min_reserve_l": 40, "material_density_t_per_m3": 1.5,
        "figures_source": "Manufacturer sheet, checked against 3 shifts",
    }  # fmt: skip
    truck = {
        "tank_capacity_l": 400, "bucket_size_m3": None, "typical_fill_pct": None, "travel_fuel_l_per_km": 0.45,
        "travel_speed_kmh": 25, "working_fuel_l_per_h": 8, "idle_fuel_l_per_h": 3, "normal_cycle_s": None,
        "min_reserve_l": 50, "material_density_t_per_m3": None, "figures_source": "Fleet average, last 30 days",
    }  # fmt: skip
    return [
        {
            **ex01, "id": "op_ex01_v0", "valid_from": clock.days_ago(90), "created_at": clock.days_ago(90),
            "working_fuel_l_per_h": 22, "normal_cycle_s": 65, "figures_source": "Manufacturer sheet",
        },
        ex01,
        {
            **base, "id": "op_fl01_v1", "equipment_id": FL01, "tank_capacity_l": 250, "bucket_size_m3": 3,
            "typical_fill_pct": 85, "travel_fuel_l_per_km": 2.5, "travel_speed_kmh": 10, "working_fuel_l_per_h": 18,
            "idle_fuel_l_per_h": 4, "normal_cycle_s": 45, "min_reserve_l": 35, "material_density_t_per_m3": 1.5,
            "figures_source": "Manufacturer sheet",
        },
        {**base, **truck, "id": "op_tt01_v1", "equipment_id": TT01},
        {**base, **truck, "id": "op_tt02_v1", "equipment_id": TT02},
        {
            **base, "id": "op_ex02_v1", "equipment_id": EX02, "tank_capacity_l": 300, "bucket_size_m3": 2,
            "typical_fill_pct": 80, "travel_fuel_l_per_km": 2, "travel_speed_kmh": 5, "working_fuel_l_per_h": 22,
            "idle_fuel_l_per_h": 5, "normal_cycle_s": 65, "min_reserve_l": 40, "material_density_t_per_m3": 1.5,
            "figures_source": "Manufacturer sheet",
        },
        {
            **base, **truck, "id": "op_tt03_v1", "equipment_id": TT03, "tank_capacity_l": 350,
            "travel_fuel_l_per_km": 0.5,
        },
    ]  # fmt: skip


async def seed_equipment_and_shifts(session: AsyncSession, clock: SeedClock) -> None:
    for machine_id, code, category, make_model, tank, status, version, section in EQUIPMENT:
        session.add(
            Equipment(
                id=machine_id, tenant_id=TENANT, site_id=SITE, section_id=section, code=code, category=category,
                make_model=make_model, tank_capacity_l=tank, status=status, version=version,
                designed_capacity_t=TIPPER_LOADS.get(machine_id),
            )
        )  # fmt: skip
    await session.flush()
    for row in profile_rows(clock):
        session.add(OperatingProfile(tenant_id=TENANT, checked_by_id="usr_tatenda", **row))
    await session.flush()

    today, yesterday = shift_id_for(clock.today), shift_id_for(clock.yesterday)
    session.add_all(
        [
            Shift(
                id=today, tenant_id=TENANT, site_id=SITE, date=clock.today, kind="day",
                starts_at=clock.t("06:00"), ends_at=clock.t("18:00"), section_ids=[NORTH, SOUTH], target_t=1100,
                section_targets=[{"section_id": NORTH, "target_t": 600}, {"section_id": SOUTH, "target_t": 500}],
                targets_set_by_name="Tatenda Moyo", targets_set_at=clock.days_ago(1, "16:05"), notes="North pit block B with EX 01. Wash plant feed from 09:00.",
                planned_by_id="usr_farai", planned_by_name="Farai Ncube", created_at=clock.days_ago(1, "16:00"),
            ),
            Shift(
                id=yesterday, tenant_id=TENANT, site_id=SITE, date=clock.yesterday, kind="day",
                starts_at=clock.days_ago(1, "06:00"), ends_at=clock.days_ago(1, "18:00"), section_ids=[NORTH, SOUTH],
                target_t=1000, section_targets=[], targets_set_by_name="Tatenda Moyo",
                targets_set_at=clock.days_ago(2, "16:05"), notes=None, planned_by_id="usr_farai",
                planned_by_name="Farai Ncube",
                created_at=clock.days_ago(2, "16:00"),
            ),
        ]
    )  # fmt: skip
    await session.flush()

    # ADD-40: from today the Site manager clocks the crew in (no location; Manual, by the manager).
    # (id, employee, time, manager id, manager name, seconds until recorded)
    by_manager: list[tuple[str, str, datetime, str, str, int]] = [
        ("clk_tinashe", "usr_tinashe", clock.t("06:40"), "usr_farai", "Farai Ncube", 40),
        ("clk_tafadzwa", "usr_tafadzwa", clock.t("06:45"), "usr_farai", "Farai Ncube", 40),
        ("clk_kuda", "usr_kuda", clock.t("06:42"), "usr_farai", "Farai Ncube", 40),
        ("clk_precious", "usr_precious", clock.t("07:35"), "usr_farai", "Farai Ncube", 240),
        ("clk_tapiwa", "usr_tapiwa", clock.t("06:30"), "usr_blessing", "Blessing Zulu", 40),
        ("clk_nomsa", "usr_nomsa", clock.t("06:33"), "usr_blessing", "Blessing Zulu", 40),
    ]
    for event_id, employee, at, manager_id, manager, recorded_after in by_manager:
        session.add(
            ClockEvent(
                id=event_id, tenant_id=TENANT, site_id=SITE, employee_id=employee, kind="in", occurred_at=at,
                recorded_at=at + timedelta(seconds=recorded_after), method="supervisor",
                recorded_by_id=manager_id, recorded_by_name=manager,
            )
        )  # fmt: skip
    # Yesterday, before ADD-40: Tinashe clocked himself in and out on his phone.
    # (id, kind, time, position, accuracy m)
    own_phone: list[tuple[str, str, datetime, tuple[float, float], float]] = [
        ("clk_tinashe_y", "in", clock.y("06:38"), near_base(35, -20), 9),
        ("clk_tinashe_y_out", "out", clock.y("15:10"), near_base(30, -22), 10),
    ]
    for event_id, kind, at, (lat, lon), accuracy in own_phone:
        session.add(
            ClockEvent(
                id=event_id, tenant_id=TENANT, site_id=SITE, employee_id="usr_tinashe", kind=kind, occurred_at=at,
                recorded_at=at + timedelta(seconds=3), lat=lat, lon=lon, accuracy_m=accuracy, inside_site=True,
                method="app",
            )
        )  # fmt: skip

    # (employee, status, marked by, time, reason). Rumbidzai is not clocked in or marked yet.
    marks: list[tuple[str, str, str, str, str | None]] = [
        ("usr_tinashe", "present", "Farai Ncube", "06:50", None),
        ("usr_tafadzwa", "present", "Farai Ncube", "06:50", None),
        ("usr_kuda", "present", "Farai Ncube", "06:51", None),
        ("usr_takudzwa", "present", "Farai Ncube", "06:52", None),
        ("usr_precious", "late", "Farai Ncube", "07:40", "Kombi broke down at the Mazowe bridge"),
        ("usr_munya", "absent", "Farai Ncube", "06:55", "Sick — clinic note to follow"),
        ("usr_tapiwa", "present", "Blessing Zulu", "06:40", None),
        ("usr_nomsa", "present", "Blessing Zulu", "06:41", None),
    ]
    marker_ids = {"Farai Ncube": "usr_farai", "Blessing Zulu": "usr_blessing"}
    for employee, status, by, hhmm, reason in marks:
        session.add(
            AttendanceRecord(
                shift_id=today, employee_id=employee, status=status, reason=reason, marked_by_id=marker_ids[by],
                marked_by_name=by, marked_at=clock.t(hhmm),
            )
        )  # fmt: skip
    await session.flush()


# --- Phase 5: deployments, lifecycle events, cameras and observations -------------------------------

EXAMPLE_DEPLOYMENT = "dep_ex01"  # the client's completed example (EX 01, returned)
RELEASED_DEPLOYMENT = "dep_fl01"  # released, not departed (can be cancelled)
SOUTH_DEPLOYMENT = "dep_ex02"  # working, South pit (outside Farai's sections)


class Lcg:
    """The mock seed's deterministic generator (Math.imul LCG), so the data matches it exactly."""

    def __init__(self, seed: int) -> None:
        self.state = seed & 0xFFFFFFFF

    def __call__(self) -> float:
        self.state = (self.state * 1664525 + 1013904223) & 0xFFFFFFFF
        return self.state / 2**32


def _js_round2(value: float) -> float:
    return math.floor(value * 100 + 0.5) / 100


def _snapshot(clock: SeedClock, profile_id: str) -> dict[str, object]:
    row = next(r for r in profile_rows(clock) if r["id"] == profile_id)
    return OperatingProfileOut.model_validate(row).model_dump(mode="json")


async def seed_deployments(session: AsyncSession, clock: SeedClock) -> None:
    t = clock.t
    shift = shift_id_for(clock.today)
    common = {"tenant_id": TENANT, "site_id": SITE, "shift_id": shift, "fuel_check_method": "Dipstick",
              "departure_alert_after_min": 15, "low_fuel_warning_margin_l": 10, "cancel_reason": None}  # fmt: skip
    deployments = [
        Deployment(
            **common, id=EXAMPLE_DEPLOYMENT, section_id=NORTH, primary_equipment_id=EX01,
            primary_equipment_code="EX 01", operator_id="usr_tinashe", operator_name="Tinashe Dube",
            support_unavailable_reason=None, status="returned", planned_start_at=t("07:00"),
            planned_finish_at=t("14:00"), one_way_distance_km=4, planned_working_h=4, planned_idle_h=1,
            fuel_at_release_l=240, work_area_id="gf_north_pit", work_area_name="North pit (block B)",
            supervisor_expected_t=576, operating_profile_id=EX01_PROFILE, snapshot=_snapshot(clock, EX01_PROFILE),
            released_by_id="usr_farai", created_at=t("07:00"),
        ),
        Deployment(
            **{**common, "fuel_check_method": "Gauge"}, id=RELEASED_DEPLOYMENT, section_id=NORTH,
            primary_equipment_id=FL01, primary_equipment_code="FL 01", operator_id="usr_tafadzwa",
            operator_name="Tafadzwa Chirwa", support_unavailable_reason="TT 02 kept at base for tyre change",
            status="released", planned_start_at=t("14:45"), planned_finish_at=t("17:30"), one_way_distance_km=1.5,
            planned_working_h=2.5, planned_idle_h=0.5, fuel_at_release_l=180, work_area_id="gf_north_pit",
            work_area_name="North pit (block B)", supervisor_expected_t=150, operating_profile_id="op_fl01_v1",
            snapshot=_snapshot(clock, "op_fl01_v1"), released_by_id="usr_farai", created_at=t("14:30"),
        ),
        Deployment(
            **common, id=SOUTH_DEPLOYMENT, section_id=SOUTH, primary_equipment_id=EX02,
            primary_equipment_code="EX 02", operator_id="usr_tapiwa", operator_name="Tapiwa Mlambo",
            support_unavailable_reason=None, status="working", planned_start_at=t("06:45"),
            planned_finish_at=t("15:00"), one_way_distance_km=3, planned_working_h=6, planned_idle_h=1,
            fuel_at_release_l=200, work_area_id="gf_south_pit", work_area_name="South pit",
            supervisor_expected_t=700, operating_profile_id="op_ex02_v1", snapshot=_snapshot(clock, "op_ex02_v1"),
            released_by_id="usr_blessing", created_at=t("06:45"),
        ),
    ]  # fmt: skip
    session.add_all(deployments)
    await session.flush()

    supports = [
        (EXAMPLE_DEPLOYMENT, FL01, "FL 01", "loader", 0),
        (EXAMPLE_DEPLOYMENT, TT01, "TT 01", "truck", 1),
        (EXAMPLE_DEPLOYMENT, TT02, "TT 02", "truck", 2),
        (RELEASED_DEPLOYMENT, TT01, "TT 01", "truck", 0),
        (SOUTH_DEPLOYMENT, TT03, "TT 03", "truck", 0),
    ]
    for deployment_id, equipment_id, code, role, position in supports:
        session.add(
            DeploymentSupport(
                deployment_id=deployment_id, equipment_id=equipment_id, code=code, role=role, position=position
            )
        )

    # INV-06: the returned example holds closed bookings; the others are active.
    bookings: list[tuple[str, str, str, datetime, datetime | None]] = [
        *[(EXAMPLE_DEPLOYMENT, "equipment", e, t("07:00"), t("14:05")) for e in (EX01, FL01, TT01, TT02)],
        (EXAMPLE_DEPLOYMENT, "operator", "usr_tinashe", t("07:00"), t("14:05")),
        *[(RELEASED_DEPLOYMENT, "equipment", e, t("14:45"), None) for e in (FL01, TT01)],
        (RELEASED_DEPLOYMENT, "operator", "usr_tafadzwa", t("14:45"), None),
        *[(SOUTH_DEPLOYMENT, "equipment", e, t("06:45"), None) for e in (EX02, TT03)],
        (SOUTH_DEPLOYMENT, "operator", "usr_tapiwa", t("06:45"), None),
    ]
    for i, (deployment_id, kind, resource_id, lower, upper) in enumerate(bookings):
        session.add(
            Booking(
                id=f"bk_{i + 1:02d}", deployment_id=deployment_id, resource_type=kind, resource_id=resource_id,
                period=Range(lower, upper, bounds="[)"), active=upper is None,
            )
        )  # fmt: skip

    # Cameras (all simulated in the MVP, INV-25) before the events that cite their observations.
    cameras: list[tuple[str, str, str, str | None, str, datetime]] = [
        ("cam_gate", "Base gate camera", "base_exit", None, "ok", clock.now - timedelta(seconds=4)),
        ("cam_ex01", "EX 01 scoop camera", "scoop_count", "EX 01", "ok", clock.now - timedelta(seconds=6)),
        ("cam_ex02", "EX 02 scoop camera", "scoop_count", "EX 02", "stale", t("11:20")),
        ("cam_stockpile", "Stockpile exit camera", "base_exit", None, "offline", clock.y("17:42")),
    ]
    for camera_id, name, purpose, camera_code, health, last_frame in cameras:
        session.add(
            Camera(
                id=camera_id, tenant_id=TENANT, site_id=SITE, name=name, purpose=purpose,
                assigned_equipment_code=camera_code, health=health, last_frame_at=last_frame, simulated=True,
            )
        )  # fmt: skip
    await session.flush()
    await _seed_observations(session, clock)

    measurement = {
        "status": "measured", "quantity": 520, "unit": "t", "method": "Weighbridge tickets (TT 01, TT 02)",
        "reason_if_missing": None, "measured_by_name": "Farai Ncube",
    }  # fmt: skip
    # INV-01/02: each time is its own event with its own source; the departure has two sources.
    events: list[tuple[str, str, str, datetime, str, str | None, dict[str, object], str | None]] = [
        ("ev_ex01_released", EXAMPLE_DEPLOYMENT, "released", t("07:00"), "manual", "Farai Ncube", {}, None),
        ("ev_ex01_departed_cam", EXAMPLE_DEPLOYMENT, "departed", t("07:18"), "camera", None, {}, "obs_ex01_departure"),
        ("ev_ex01_departed_manual", EXAMPLE_DEPLOYMENT, "departed", t("07:20"), "manual", "Farai Ncube",
         {"note": "Saw it pass the gate"}, None),
        ("ev_ex01_start", EXAMPLE_DEPLOYMENT, "work_started", t("08:15"), "manual", "Farai Ncube", {}, None),
        ("ev_ex01_paused", EXAMPLE_DEPLOYMENT, "paused", t("10:30"), "manual", "Farai Ncube",
         {"pause_id": "pse_ex01_1", "reason": "Hydraulic hose check", "engine_running": False}, None),
        ("ev_ex01_resumed", EXAMPLE_DEPLOYMENT, "resumed", t("10:45"), "manual", "Farai Ncube",
         {"pause_id": "pse_ex01_1"}, None),
        ("ev_ex01_finished", EXAMPLE_DEPLOYMENT, "finished", t("13:15"), "manual", "Farai Ncube",
         {"measurement": measurement}, None),
        ("ev_ex01_returned", EXAMPLE_DEPLOYMENT, "returned", t("14:05"), "camera", None, {}, "obs_ex01_return"),
        ("ev_fl01_released", RELEASED_DEPLOYMENT, "released", t("14:30"), "manual", "Farai Ncube", {}, None),
        ("ev_ex02_released", SOUTH_DEPLOYMENT, "released", t("06:45"), "manual", "Blessing Zulu", {}, None),
        ("ev_ex02_departed_gps", SOUTH_DEPLOYMENT, "departed", t("07:05"), "gps", None,
         {"geofence": "Base camp exit"}, None),
        ("ev_ex02_start", SOUTH_DEPLOYMENT, "work_started", t("07:40"), "manual", "Blessing Zulu", {}, None),
        ("ev_ex02_fuel", SOUTH_DEPLOYMENT, "fuel_added", t("11:00"), "manual", "Blessing Zulu",
         {"litres": 40, "note": "From bowser, issue slip pending"}, None),
    ]  # fmt: skip
    reporter_ids = {"Farai Ncube": "usr_farai", "Blessing Zulu": "usr_blessing"}
    for event_id, deployment_id, kind, at, source, reporter, payload, observation in events:
        recorded = at + (timedelta(minutes=1) if source == "manual" else timedelta(seconds=6))
        session.add(
            DeploymentEvent(
                id=event_id, deployment_id=deployment_id, kind=kind, occurred_at=at, recorded_at=recorded,
                source=source, reported_by_id=reporter_ids.get(reporter or ""), reported_by_name=reporter,
                camera_observation_id=observation, payload=payload,
            )
        )  # fmt: skip
    session.add(
        Pause(
            id="pse_ex01_1", deployment_id=EXAMPLE_DEPLOYMENT, reason="Hydraulic hose check", engine_running=False,
            started_at=t("10:30"), ended_at=t("10:45"),
        )
    )  # fmt: skip
    session.add(OutputMeasurement(deployment_id=EXAMPLE_DEPLOYMENT, recorded_at=t("13:16"), **measurement))
    await session.flush()


async def _seed_observations(session: AsyncSession, clock: SeedClock) -> None:
    t = clock.t

    def obs(
        obs_id: str, camera: str, kind: str, at: datetime, code: str | None, confidence: float, status: str,
        cycle: float | None, deployment: str | None, late: bool = False,
    ) -> CvObservation:  # fmt: skip
        return CvObservation(
            id=obs_id, tenant_id=TENANT, camera_id=camera, kind=kind, observed_at=at,
            received_at=at + timedelta(seconds=2), equipment_code=code, confidence=confidence, status=status,
            cycle_duration_s=cycle, late=late, simulated=True, deployment_id=deployment,
        )  # fmt: skip

    rows = [
        obs("obs_ex01_departure", "cam_gate", "departure", t("07:18"), "EX 01", 0.94, "accepted", None,
            EXAMPLE_DEPLOYMENT),
        obs("obs_ex01_return", "cam_gate", "return", t("14:05"), "EX 01", 0.91, "accepted", None, EXAMPLE_DEPLOYMENT),
        obs("obs_gate_tt03", "cam_gate", "departure", t("07:06"), None, 0.58, "needs_review", None, None, late=True),
    ]  # fmt: skip

    # EX 01: exactly 230 accepted scoop cycles between work start (08:15) and finish (13:15), none
    # inside the 10:30-10:45 pause → camera estimate 230 x 2.4 t = 552 t.
    rnd = Lcg(20261126)
    cursor = t("08:15", 30)
    for i in range(230):
        duration = 56 + math.floor(rnd() * 30)
        cursor = cursor + timedelta(seconds=duration)
        if t("10:30") <= cursor < t("10:45"):
            cursor = t("10:45") + timedelta(seconds=duration)
        confidence = _js_round2(0.82 + rnd() * 0.16)
        rows.append(
            obs(f"obs_ex01_c{i + 1:03d}", "cam_ex01", "scoop_cycle", cursor, "EX 01", confidence, "accepted",
                duration, EXAMPLE_DEPLOYMENT)
        )  # fmt: skip
    # Doubtful and rejected detections stay out of the estimate.
    for i in range(9):
        reject = i >= 5
        unknown = i % 3 == 0
        at = t(f"{9 + (i % 4):02d}:{'07' if i < 4 else '41'}", i)
        rows.append(
            obs(f"obs_ex01_q{i + 1}", "cam_ex01", "unknown_motion" if unknown else "scoop_cycle", at,
                None if unknown else "EX 01", _js_round2(0.35 + rnd() * 0.3),
                "rejected" if reject else "needs_review", None if unknown else 40 + i * 5, EXAMPLE_DEPLOYMENT)
        )  # fmt: skip
    # EX 02: cycles until its camera went stale at 11:20.
    cursor = t("07:40", 45)
    n = 0
    while cursor < t("11:20"):
        duration = 63 + math.floor(rnd() * 34)
        cursor = cursor + timedelta(seconds=duration)
        if cursor >= t("11:20"):
            break
        n += 1
        rows.append(
            obs(f"obs_ex02_c{n:03d}", "cam_ex02", "scoop_cycle", cursor, "EX 02", _js_round2(0.8 + rnd() * 0.18),
                "accepted", duration, SOUTH_DEPLOYMENT)
        )  # fmt: skip
    session.add_all(rows)
    await session.flush()
