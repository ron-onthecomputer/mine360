"""additions.md demo data, phases 4–7 (mock: packages/mocks/src/seed.ts).

Phase 4 (CQ-74): the wash plant's figures start from our defaults (not yet confirmed; loading
capacity and stoppages not configured), today's day shift has a target, yesterday's run was
recovered, cleaned and handed over, and today's recovery is planned.
"""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import local_time
from app.modules.hire.models import HireAgreement, HireMoney, HireOvertimeTerms, HireTimeEntry
from app.modules.kitchen.models import KitchenItem, KitchenMealPlan, KitchenMovement
from app.modules.payroll.models import PayAdjustment, PayRun, PayTerms
from app.modules.payroll.service import snapshot_run
from app.modules.washplant.models import CleanProduction, CleanWeighing, WashPlantSettings, WashPlantTarget
from app.modules.weather.models import SiteLocation, WeatherAssessment
from app.seed.riverbed import SITE, TENANT, SeedClock, shift_id_for
from app.seed.stockpiles import HG1

TATENDA = ("usr_tatenda", "Tatenda Moyo")
FARAI = ("usr_farai", "Farai Ncube")


async def seed_wash_plant(session: AsyncSession, clock: SeedClock) -> None:
    t, y = clock.t, clock.y
    session.add(
        WashPlantSettings(
            site_id=SITE, tenant_id=TENANT, throughput_tph=50, loading_capacity_tph=None, planned_stoppage_h=None,
            recovery_pct=85, version=1, updated_by_name=None, updated_at=None,
        )
    )  # fmt: skip
    session.add(
        WashPlantTarget(
            shift_id=shift_id_for(clock.today), tenant_id=TENANT, site_id=SITE, date=clock.today, pile_id=HG1[0],
            planned_feed_t=520, planned_processed_t=500, note="HG-1 holds ore from before the gate count started",
            limiting_factor="stockpile", max_processable_t=0, set_by_id=TATENDA[0], set_by_name=TATENDA[1],
            set_at=y("17:40"),
        )
    )  # fmt: skip
    people = [{"id": TATENDA[0], "name": TATENDA[1]}, {"id": FARAI[0], "name": FARAI[1]}]
    session.add_all(
        [
            CleanProduction(
                id="cp_y", tenant_id=TENANT, site_id=SITE, planned_date=clock.yesterday, planned_start_at=y("18:40"),
                people=people, run_ids=["wr_y"], source_material="Sluice concentrate from HG-1",
                started_at=y("18:45"), finished_at=y("20:10"), released_by_id=TATENDA[0], released_by_name=TATENDA[1],
                received_by_id=FARAI[0], received_by_name=FARAI[1], handed_at=y("20:30"), destination="Gold room safe",
                planned_by_id=TATENDA[0], planned_by_name=TATENDA[1], created_at=y("17:45"),
            ),
            CleanProduction(
                id="cp_today", tenant_id=TENANT, site_id=SITE, planned_date=clock.today, planned_start_at=t("18:30"),
                people=people, run_ids=["wr_today"], source_material="Sluice concentrate from HG-1",
                planned_by_id=TATENDA[0], planned_by_name=TATENDA[1], created_at=t("06:30"),
            ),
        ]
    )  # fmt: skip
    await session.flush()
    for wid, kind, qty, unit, method, evidence, by, at, verifier, verified in (
        ("cw_y_conc", "concentrate", 3.8, "kg", "Platform scale", None, TATENDA, "19:20", FARAI, "19:25"),
        ("cw_y_gold", "gold_recovered", 31, "g", "Smelt house scale (sealed)", "Scale slip GR-0412", TATENDA, "19:50",
         FARAI, "19:55"),
        ("cw_y_clean", "cleaned_gold", 30.2, "g", "Smelt house scale (sealed)", "Scale slip GR-0413", FARAI, "20:05",
         TATENDA, "20:08"),
    ):  # fmt: skip
        session.add(
            CleanWeighing(
                id=wid, clean_production_id="cp_y", kind=kind, quantity=qty, unit=unit, method=method,
                place="Gold room", evidence=evidence, weighed_by_id=by[0], weighed_by_name=by[1], weighed_at=y(at),
                verified_by_id=verifier[0], verified_by_name=verifier[1], verified_at=y(verified),
            )
        )  # fmt: skip
    await session.flush()


async def seed_hire(session: AsyncSession, clock: SeedClock) -> None:
    """Phase 6 (CQ-76): FL 01 is hired by the hour (ADD-78). Two days of time; the older one is verified
    and invoiced, part paid; yesterday's waits for a second person to verify it."""
    two_days_ago = clock.today - timedelta(days=2)
    started = clock.today - timedelta(days=10)
    session.add(
        HireAgreement(
            id="hire_fl01", tenant_id=TENANT, site_id=SITE, equipment_id="eq_fl01", equipment_code="FL 01",
            supplier="Chitungwiza Plant Hire", reference="CPH-HA-2026-031",
            document="Signed agreement, site office file H-03", starts_on=started, ends_on=None, currency="USD",
            rate=Decimal("45.00"), rate_basis="hourly", rate_basis_note=None, minimum_hours_per_day=6,
            standby_rule="part_rate", standby_pct=50, breakdown_rule="not_charged",
            overtime_rule="Hours after 18:00 at 1.5 × the rate, claimed by the owner on the invoice", fuel_by="site",
            maintenance_by="owner", opening_meter_h=4120, closing_meter_h=None, status="active",
            created_by_id=TATENDA[0], created_by_name=TATENDA[1], created_at=local_time(started, "08:00"),
        )
    )  # fmt: skip
    await session.flush()
    session.add_all(
        [
            HireTimeEntry(
                id="hte_fl01_d2", agreement_id="hire_fl01", date=two_days_ago, meter_start_h=4172, meter_end_h=4181,
                working_h=7, standby_h=2, breakdown_h=0, note=None, recorded_by_id=FARAI[0],
                recorded_by_name=FARAI[1], recorded_at=local_time(two_days_ago, "18:10"), verified_by_id=TATENDA[0],
                verified_by_name=TATENDA[1], verified_at=local_time(two_days_ago, "18:40"),
            ),
            HireTimeEntry(
                id="hte_fl01_y", agreement_id="hire_fl01", date=clock.yesterday, meter_start_h=4181, meter_end_h=4188,
                working_h=3, standby_h=0, breakdown_h=4,
                note="Hydraulic hose burst at 10:00; owner's mechanic fixed it by 14:00", recorded_by_id=FARAI[0],
                recorded_by_name=FARAI[1], recorded_at=clock.y("18:15"),
            ),
            # additions.md §L (CQ-86): the agreement's overtime terms, structured.
            HireOvertimeTerms(
                id="hot_fl01", agreement_id="hire_fl01", effective_from=started, included_hours_per_day=8,
                hours_basis="chargeable", overtime_rate=None, multiplier=1.5, rounding="half_hour",
                note="From clause 7 of the agreement", recorded_by_name=TATENDA[1],
                recorded_at=local_time(started, "08:05"),
            ),
            HireMoney(
                id="hinv_fl01_1", agreement_id="hire_fl01", kind="invoice", reference="CPH-INV-0412",
                date=clock.yesterday, amount=Decimal("360.00"), currency="USD", recorded_by_id=TATENDA[0],
                recorded_by_name=TATENDA[1], recorded_at=clock.y("12:00"),
            ),
            HireMoney(
                id="hpay_fl01_1", agreement_id="hire_fl01", kind="payment", reference="Bank transfer CBZ-778812",
                date=clock.yesterday, amount=Decimal("200.00"), currency="USD", recorded_by_id=TATENDA[0],
                recorded_by_name=TATENDA[1], recorded_at=clock.y("15:30"),
            ),
        ]
    )  # fmt: skip
    await session.flush()


async def seed_kitchen(session: AsyncSession, clock: SeedClock) -> None:
    """Phase 7 (CQ-77): a count three days ago, a delivery yesterday, yesterday's supper issued and
    served, today's lunch planned (beef is 1 kg short; cabbage has no price yet)."""
    created = clock.days_ago(10, "08:00")
    for item_id, name, unit, price in (
        ("ki_mealie", "Mealie meal", "kg", "0.95"),
        ("ki_beef", "Beef", "kg", "6.50"),
        ("ki_oil", "Cooking oil", "L", "2.40"),
        ("ki_cabbage", "Cabbage", "each", None),
        ("ki_tea", "Tea leaves", "pack", "1.20"),
    ):
        session.add(
            KitchenItem(
                id=item_id, tenant_id=TENANT, site_id=SITE, name=name, unit=unit, currency="USD",
                unit_price=Decimal(price) if price else None, active=True, created_at=created,
            )
        )  # fmt: skip
    await session.flush()
    count_day = clock.today - timedelta(days=3)
    yesterday = clock.yesterday

    def line(
        mid: str, item: str, kind: str, qty: float, day: object, at: object, note: str | None, plan: str | None = None
    ) -> KitchenMovement:
        return KitchenMovement(
            id=mid, item_id=item, kind=kind, quantity=qty, date=day, note=note, meal_plan_id=plan,
            recorded_by_id=TATENDA[0], recorded_by_name=TATENDA[1], recorded_at=at,
        )  # fmt: skip

    opening = local_time(count_day, "07:00")
    supper_note = f"For supper on {yesterday.isoformat()}"
    session.add_all(
        [
            line("km_c_mealie", "ki_mealie", "count", 50, count_day, opening, "Opening count"),
            line("km_c_beef", "ki_beef", "count", 4, count_day, opening, "Opening count"),
            line("km_c_oil", "ki_oil", "count", 10, count_day, opening, "Opening count"),
            line("km_c_cabbage", "ki_cabbage", "count", 0, count_day, opening, "Opening count"),
            line("km_c_tea", "ki_tea", "count", 6, count_day, opening, "Opening count"),
            line("km_r_beef", "ki_beef", "receipt", 10, yesterday, clock.y("10:00"), "Delivery from Mbare market"),
            line(
                "km_r_cabbage", "ki_cabbage", "receipt", 20, yesterday, clock.y("10:00"), "Delivery from Mbare market"
            ),
            line("km_i_mealie", "ki_mealie", "issue", 10, yesterday, clock.y("16:00"), supper_note, "mp_y_supper"),
            line("km_i_beef", "ki_beef", "issue", 5, yesterday, clock.y("16:00"), supper_note, "mp_y_supper"),
            line("km_i_oil", "ki_oil", "issue", 1, yesterday, clock.y("16:00"), supper_note, "mp_y_supper"),
            line("km_i_cabbage", "ki_cabbage", "issue", 6, yesterday, clock.y("16:00"), supper_note, "mp_y_supper"),
        ]
    )
    stew = [
        {"item_id": "ki_mealie", "quantity": 10}, {"item_id": "ki_beef", "quantity": 5},
        {"item_id": "ki_oil", "quantity": 1}, {"item_id": "ki_cabbage", "quantity": 6},
    ]  # fmt: skip
    session.add_all(
        [
            KitchenMealPlan(
                id="mp_y_supper", tenant_id=TENANT, site_id=SITE, date=yesterday, meal="supper", meal_label=None,
                visitors=0, contractors=0, planned_portions=18, menu="Sadza, beef stew and cabbage",
                cook_name="Mai Chipo (cook)", ingredients=stew, issued_by_name=TATENDA[1], issued_at=clock.y("16:00"),
                # additions.md §L (CQ-85): the kitchen confirmed what the stores issued.
                received_by_name="Rudo Chikwanha", received_at=clock.y("16:10"), receipt_note=None,
                actuals={
                    "served": 17, "leftover_portions": 1, "waste_kg": 0.8, "reason": "One worker left early",
                    "recorded_by_name": "Rudo Chikwanha", "recorded_at": clock.y("20:00").isoformat(),
                },
                planned_by_id=TATENDA[0], planned_by_name=TATENDA[1], created_at=clock.y("09:00"),
            ),
            KitchenMealPlan(
                id="mp_today_lunch", tenant_id=TENANT, site_id=SITE, date=clock.today, meal="lunch", meal_label=None,
                visitors=2, contractors=1, planned_portions=20, menu="Sadza, beef stew and cabbage",
                cook_name="Mai Chipo (cook)",
                ingredients=[
                    {"item_id": "ki_mealie", "quantity": 10}, {"item_id": "ki_beef", "quantity": 10},
                    {"item_id": "ki_oil", "quantity": 1}, {"item_id": "ki_cabbage", "quantity": 6},
                ],
                planned_by_id=TATENDA[0], planned_by_name=TATENDA[1], created_at=clock.t("06:20"),
            ),
        ]
    )  # fmt: skip
    await session.flush()


async def seed_payroll(session: AsyncSession, clock: SeedClock) -> None:
    """Phase 8 (CQ-78): pay terms for some of the crew; this week's pay run, prepared by Tatenda and
    waiting for an executive. Its base pay comes from the seeded attendance and clock-ins."""
    terms_from = clock.today - timedelta(days=30)
    for tid, employee, name, basis, rate, unit in (
        ("pt_tinashe", "usr_tinashe", "Tinashe Dube", "hourly", "2.00", None),
        ("pt_tafadzwa", "usr_tafadzwa", "Tafadzwa Chirwa", "daily", "14.00", None),
        ("pt_kuda", "usr_kuda", "Kudakwashe Marufu", "daily", "12.00", None),
        ("pt_takudzwa", "usr_takudzwa", "Takudzwa Banda", "monthly", "300.00", None),
        ("pt_tapiwa", "usr_tapiwa", "Tapiwa Mlambo", "output", "0.10", "t"),
    ):
        session.add(
            PayTerms(
                id=tid, tenant_id=TENANT, site_id=SITE, employee_id=employee, employee_name=name, basis=basis,
                currency="USD", rate=Decimal(rate), output_unit=unit, effective_from=terms_from, effective_to=None,
                set_by_name=TATENDA[1], set_at=local_time(terms_from, "09:00"),
            )
        )  # fmt: skip
    await session.flush()
    week_start = clock.today - timedelta(days=6)
    prepared = clock.t("06:30")
    session.add(
        PayRun(
            id="pr_week", tenant_id=TENANT, site_id=SITE, period_from=week_start, period_to=clock.today, version=1,
            snapshot=await snapshot_run(session, SITE, week_start, clock.today), prepared_by_id=TATENDA[0],
            prepared_by_name=TATENDA[1], prepared_at=prepared,
            history=[{"kind": "prepared", "actor_name": TATENDA[1], "at": prepared.isoformat(), "note": None}],
        )
    )  # fmt: skip
    await session.flush()
    for aid, employee, kind, amount, note, at in (
        ("pa_tinashe", "usr_tinashe", "allowance", "5.00", "Night meal allowance", "06:35"),
        ("pa_kuda", "usr_kuda", "advance", "5.00", "Advance paid on Monday", "06:36"),
    ):
        session.add(
            PayAdjustment(
                id=aid, run_id="pr_week", employee_id=employee, kind=kind, amount=Decimal(amount), currency="USD",
                note=note, recorded_by_name=TATENDA[1], recorded_at=clock.t(at),
            )
        )  # fmt: skip
    await session.flush()


async def seed_weather(session: AsyncSession, clock: SeedClock) -> None:
    """Phase 9 (CQ-79): the base camp point until confirmed; Farai's look at the sky this morning."""
    session.add(SiteLocation(site_id=SITE, tenant_id=TENANT, lat=-17.1, lon=31.05, source="base_camp"))
    session.add(
        WeatherAssessment(
            id="wa_today", tenant_id=TENANT, site_id=SITE, date=clock.today, shift_id=shift_id_for(clock.today),
            assessment="suitable", note="Clear sky, haul roads dry", decision=None, recorded_by_id=FARAI[0],
            recorded_by_name=FARAI[1], recorded_at=clock.t("06:10"),
        )
    )  # fmt: skip
    await session.flush()
