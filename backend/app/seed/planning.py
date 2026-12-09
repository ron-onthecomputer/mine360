"""Phase 4 demo data (mock: packages/mocks/src/seed.ts, "production plan"): this morning's ore
gradings, the day's production and fuel plan made the evening before, and EX 01's task plan."""

from __future__ import annotations

from datetime import timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.planning.models import DailyPlan, DeploymentTaskPlan, OreGrading
from app.seed.history import HISTORY_DAYS, history_plan_litres, machine_id
from app.seed.riverbed import EXAMPLE_DEPLOYMENT, SITE, TENANT, SeedClock

# (id, work area, name, sand %, grade g/t, label, entered at)
GRADINGS = [
    ("og_north", "gf_north_pit", "North pit (block B)", 62.0, 0.08, "high", "06:10"),
    ("og_south", "gf_south_pit", "South pit", 38.0, 0.04, "low", "06:12"),
]
# ADD-51: (machine, fuel L, oil L, grease kg). 440 L for 900 t ≈ 2 t/L, the site baseline.
FUEL_LINES = [
    ("eq_ex01", 110, 2, 1.5), ("eq_ex02", 110, 2, 1.5), ("eq_fl01", 50, 1, 1), ("eq_tt01", 30, 0.5, 0.5),
    ("eq_tt02", 30, 0.5, 0.5), ("eq_tt03", 30, 0.5, 0.5), ("eq_wp01", 60, 1, 2), ("eq_gen01", 20, 0.5, 0),
]  # fmt: skip
AREA_LINES = [("gf_north_pit", 600), ("gf_south_pit", 300)]


async def seed_planning(session: AsyncSession, clock: SeedClock) -> None:
    t = clock.t
    for grading_id, area, name, sand, grade, label, at in GRADINGS:
        session.add(
            OreGrading(
                id=grading_id, tenant_id=TENANT, site_id=SITE, date=clock.today, work_area_id=area,
                work_area_name=name, sand_pct=sand, grade_g_per_t=grade, label=label,
                geologist_name="Dr Rudo Chari", entered_by_id="usr_tatenda", entered_by_name="Tatenda Moyo",
                entered_at=t(at),
            )
        )  # fmt: skip
    session.add(
        DailyPlan(
            id="dp_today", tenant_id=TENANT, site_id=SITE, date=clock.today,
            note="North pit high grade first; South pit stripping",
            fuel_lines=[
                {"equipment_id": m, "fuel_l": fuel, "oil_l": oil, "grease_kg": grease}
                for m, fuel, oil, grease in FUEL_LINES
            ],
            area_lines=[{"work_area_id": area, "planned_t": tonnes} for area, tonnes in AREA_LINES],
            set_by_id="usr_tatenda", set_by_name="Tatenda Moyo", set_at=clock.y("17:30"),
        )
    )  # fmt: skip
    # The closed days' plans (seed/history.py): the Executive trends show planned against issued fuel.
    for days in HISTORY_DAYS:
        session.add(
            DailyPlan(
                id=f"dp_h{days}", tenant_id=TENANT, site_id=SITE, date=clock.today - timedelta(days=days), note=None,
                fuel_lines=[
                    {"equipment_id": machine_id(code), "fuel_l": litres, "oil_l": 2 if code.startswith("EX") else 0.5,
                     "grease_kg": 1.5 if code.startswith("EX") else 0.5}
                    for code, litres in history_plan_litres(days).items()
                ],
                area_lines=[{"work_area_id": area, "planned_t": tonnes} for area, tonnes in AREA_LINES],
                set_by_id="usr_tatenda", set_by_name="Tatenda Moyo", set_at=clock.days_ago(days + 1, "17:30"),
            )
        )  # fmt: skip
    session.add(
        DeploymentTaskPlan(
            deployment_id=EXAMPLE_DEPLOYMENT,
            tasks=[
                {"id": "tk_ex01_1", "kind": "scraping", "other_text": None,
                 "from_at": t("08:15").isoformat(), "to_at": t("09:00").isoformat()},
                {"id": "tk_ex01_2", "kind": "loading_tippers", "other_text": None,
                 "from_at": t("09:00").isoformat(), "to_at": t("12:30").isoformat()},
                {"id": "tk_ex01_3", "kind": "stockpiling", "other_text": None,
                 "from_at": t("12:30").isoformat(), "to_at": t("13:15").isoformat()},
            ],
            set_by_id="usr_farai", set_by_name="Farai Ncube", set_at=t("07:05"),
        )
    )  # fmt: skip
    await session.flush()
