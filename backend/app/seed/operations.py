"""Seed areas for Phases 6–10: fuel, cash, production, corrections, field work and notifications.

Ported from packages/mocks/src/seed.ts; ids and figures match it (root CLAUDE.md §8: cash $200 →
$180 verified → $20 returned; production 520 t stockpiled → 520 t fed → 500 t processed → 36 g).
"""

from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.budget.models import BudgetLine, BudgetPlan
from app.modules.budget.service import period_label
from app.modules.cash import approvals
from app.modules.cash.models import CashEvent, CashRequest, ExchangeRate, Receipt
from app.modules.corrections.models import Correction
from app.modules.crew.models import CrewAssignment, CrewListConfirmation, CrewTask
from app.modules.field.models import (
    AssignmentConfirmation,
    Checklist,
    Inspection,
    ProblemReport,
    ShiftRequest,
)
from app.modules.field.schemas import PRESTART_ITEMS, START_OF_SHIFT_ITEMS
from app.modules.finance.models import CostEntry, GoldSale
from app.modules.fuel import pricing
from app.modules.fuel.models import FuelMovement, FuelPrice, FuelReconDay, FuelRequest, FuelTank
from app.modules.notifications.models import Notification
from app.modules.production.models import MaterialRecord
from app.seed.history import HISTORY_DAYS, HISTORY_OUTPUT, history_issued_litres
from app.seed.riverbed import (
    EXAMPLE_DEPLOYMENT,
    NORTH,
    RELEASED_DEPLOYMENT,
    SITE,
    SOUTH,
    SOUTH_DEPLOYMENT,
    TENANT,
    SeedClock,
    shift_id_for,
)

MAIN_TANK = "tank_main"
EQUIPMENT_IDS = {
    "EX 01": "eq_ex01", "FL 01": "eq_fl01", "TT 01": "eq_tt01", "TT 02": "eq_tt02", "EX 02": "eq_ex02", "TT 03": "eq_tt03",
    "WP 01": "eq_wp01", "GEN 01": "eq_gen01",
}  # fmt: skip
PEOPLE = {
    "Farai Ncube": "usr_farai", "Blessing Zulu": "usr_blessing", "Tatenda Moyo": "usr_tatenda",
    "Nyasha Gumbo": "usr_nyasha", "Tinashe Dube": "usr_tinashe", "Chipo Sibanda": "usr_chipo",
    "Simba Mutasa": "usr_simba", "Ruvimbo Sithole": "usr_ruvimbo", "System": "system",
}  # fmt: skip


# --- fuel --------------------------------------------------------------------------------------


async def seed_fuel(session: AsyncSession, clock: SeedClock) -> None:
    t, y = clock.t, clock.y
    # (id, kind, litres, time, machine, deployment, evidence)
    movements: list[tuple[str, str, float, datetime, str | None, str | None, str]] = [
        ("fm_delivery", "delivery", 6000, clock.days_ago(3, "10:00"), None, None, "Delivery note DN-88213"),
        ("fm_count_adj", "count_adjustment", -35, y("18:00"), None, None, "Dip count 7 965 L vs book 8 000 L"),
        ("fm_ex01", "issue", 100, t("06:20"), "EX 01", EXAMPLE_DEPLOYMENT, "Issue slip 1041"),
        # ADD-58 (CQ-71): every issue stays within the machine's plan for the day (seed/planning.py).
        ("fm_tt01", "issue", 30, t("06:25"), "TT 01", EXAMPLE_DEPLOYMENT, "Issue slip 1042"),
        ("fm_tt02", "issue", 30, t("06:28"), "TT 02", EXAMPLE_DEPLOYMENT, "Issue slip 1043"),
        ("fm_fl01_am", "issue", 40, t("06:30"), "FL 01", EXAMPLE_DEPLOYMENT, "Issue slip 1044"),
        ("fm_ex02", "issue", 70, t("06:35"), "EX 02", SOUTH_DEPLOYMENT, "Issue slip 1045"),
        ("fm_tt03", "issue", 30, t("06:38"), "TT 03", SOUTH_DEPLOYMENT, "Issue slip 1046"),
        # EX 02's low-fuel top-up, approved by the System within its plan (110 L).
        ("fm_ex02_topup", "issue", 40, t("10:40"), "EX 02", SOUTH_DEPLOYMENT, "Issue slip 1047 (approved top-up)"),
    ]
    # The book balance follows the last dip count (yesterday 18:00): only today's issues reduce it.
    issued = sum(litres for _, kind, litres, *_ in movements if kind == "issue")
    # The closed days' issues (seed/history.py), each within that day's plan (ADD-58); before the count.
    times = ["06:20", "06:25", "06:28", "06:30", "06:35", "06:38", "07:00", "07:05"]
    for days in HISTORY_DAYS:
        for i, (machine, litres) in enumerate(history_issued_litres(days).items()):
            slug = machine.replace(" ", "").lower()
            movements.append(
                (f"fm_h{days}_{slug}", "issue", litres, clock.days_ago(days, times[i]), machine, None,
                 f"Issue slip {900 + days * 10 + i}")
            )  # fmt: skip
    # additions.md §L (CQ-84): the stock in the tank before the week's delivery came in an earlier delivery,
    # so every litre has a supplier price (oldest delivery first).
    history = sum(litres for _, kind, litres, at, *_ in movements if kind == "issue" and at < y("18:00"))
    movements.insert(
        0, ("fm_delivery_open", "delivery", 2000 + history, clock.days_ago(10, "09:00"), None, None,
            "Delivery note DN-87120"),
    )  # fmt: skip
    session.add_all(
        [
            FuelTank(
                id=MAIN_TANK, tenant_id=TENANT, site_id=SITE, name="Main diesel tank", capacity_l=20000,
                book_balance_l=7965 - issued, last_count_litres=7965, last_count_at=y("18:00"),
            ),
            FuelTank(
                id="tank_bowser", tenant_id=TENANT, site_id=SITE, name="Mobile bowser", capacity_l=2000,
                book_balance_l=1450, last_count_litres=None, last_count_at=None,
            ),
        ]
    )  # fmt: skip
    await session.flush()
    for movement_id, kind, litres, at, code, deployment, evidence in movements:
        session.add(
            FuelMovement(
                id=movement_id, tenant_id=TENANT, site_id=SITE, tank_id=MAIN_TANK, kind=kind, litres=litres,
                equipment_id=EQUIPMENT_IDS[code] if code else None, equipment_code=code, deployment_id=deployment,
                occurred_at=at, recorded_by_id="usr_chipo", recorded_by_name="Chipo Sibanda", evidence=evidence,
                created_at=at,
            )
        )  # fmt: skip
    await session.flush()
    # The Fuel Controller recorded each delivery's invoice price; the cashier verified the older one.
    session.add_all(
        [
            FuelPrice(
                id="fp_open", tenant_id=TENANT, site_id=SITE, movement_id="fm_delivery_open", kind="invoice",
                supplier="Zuva Petroleum", reference="ZP-5371", document_date=clock.today - timedelta(days=10),
                usd_per_l=Decimal("1.52"), recorded_by_id="usr_chipo", recorded_by_name="Chipo Sibanda",
                recorded_at=clock.days_ago(10, "11:00"), verified_by_id="usr_nyasha", verified_by_name="Nyasha Gumbo",
                verified_at=clock.days_ago(9, "09:00"),
            ),
            FuelPrice(
                id="fp_week", tenant_id=TENANT, site_id=SITE, movement_id="fm_delivery", kind="invoice",
                supplier="Zuva Petroleum", reference="ZP-5498", document_date=clock.today - timedelta(days=3),
                usd_per_l=Decimal("1.55"), recorded_by_id="usr_chipo", recorded_by_name="Chipo Sibanda",
                recorded_at=clock.days_ago(3, "11:00"), verified_by_id=None, verified_by_name=None, verified_at=None,
            ),
        ]
    )  # fmt: skip
    # Closed days (history): EX 01 close to plan; EX 02 with one flagged day.
    for days in range(6, 0, -1):
        day = clock.today - timedelta(days=days)
        session.add(
            FuelReconDay(
                site_id=SITE, equipment_code="EX 01", date=day, issued_l=98 + days, field_recorded_l=0,
                estimated_l=101, sensor_l=None, variance_flag=False,
            )
        )  # fmt: skip
        flagged = days == 2
        session.add(
            FuelReconDay(
                site_id=SITE, equipment_code="EX 02", date=day, issued_l=180 if flagged else 125 + (days % 3) * 4,
                field_recorded_l=0, estimated_l=128, sensor_l=None, variance_flag=flagged,
            )
        )  # fmt: skip
    session.add_all(
        [
            FuelRequest(
                id="frq_fl01_topup", tenant_id=TENANT, site_id=SITE, section_id=NORTH, equipment_id="eq_fl01",
                equipment_code="FL 01", deployment_id=RELEASED_DEPLOYMENT, litres_requested=60,
                reason="Top up before the afternoon load-and-haul to the wash plant", low_fuel=False,
                state="requested", requested_by_id="usr_farai", requested_by_name="Farai Ncube",
                requested_at=t("13:40"),
                # ADD-58: FL 01 has 50 L planned today and was issued 40 L: 60 L more is 50 L beyond, so
                # the Boss decides, and FL 01 gets no more fuel until he approves.
                plan_check={"date": clock.today.isoformat(), "planned_l": 50, "committed_l": 40, "remaining_l": 10,
                            "within": False, "over_l": 50},
            ),
            # Blessing's EX 02 top-up: the 40 L field refuel, issued from the store (fm_ex02_topup).
            FuelRequest(
                id="frq_ex02_low", tenant_id=TENANT, site_id=SITE, section_id=SOUTH, equipment_id="eq_ex02",
                equipment_code="EX 02", deployment_id=SOUTH_DEPLOYMENT, litres_requested=40,
                reason="Gauge near reserve after the long dig", low_fuel=True, state="received",
                requested_by_id="usr_blessing", requested_by_name="Blessing Zulu", requested_at=t("10:20"),
                decided_by_id="system", decided_by_name="System", decided_at=t("10:20"),
                decision_note="Within the day's fuel plan (EX 02: 110 L planned, 70 L already issued or approved)",
                plan_check={"date": clock.today.isoformat(), "planned_l": 110, "committed_l": 70, "remaining_l": 40,
                            "within": True, "over_l": None},
                received_litres=40, received_at=t("10:55"),
                received_confirmed_by_name="Blessing Zulu", lasts_until_at=t("12:44"),
                lasts_assumptions=[
                    "40 L ÷ 22 L/h working (figures op_ex02_v1) = 1.8 h",
                    "Estimate: check the gauge before relying on it",
                ],
            ),
        ]
    )  # fmt: skip
    await session.flush()
    # additions.md §L (CQ-84): fuel beyond the plan in USD, oldest delivery first, as the service values it.
    request = await session.get(FuelRequest, "frq_fl01_topup")
    assert request is not None
    request.money_check = await pricing.money_check(session, SITE, request.litres_requested)
    await session.flush()


# --- cash (INV-17) -----------------------------------------------------------------------------


def _receipt_svg(label: str) -> bytes:
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="420" viewBox="0 0 320 420">'
        '<rect width="320" height="420" fill="#fffdf5" stroke="#333"/>'
        '<text x="20" y="40" font-family="monospace" font-size="18">RECEIPT (demo)</text>'
        f'<text x="20" y="80" font-family="monospace" font-size="14">{label}</text></svg>'
    ).encode()


async def seed_budget(session: AsyncSession, clock: SeedClock) -> dict[str, tuple[str, Decimal]]:
    """ADD-38: the week around the seed day, planned by Tatenda. The Boss approved fuel, food and parts,
    has PPE still to decide and turned transport down (mock: seed.ts budgetPlans). Returns the
    approved lines: {category: (line id, amount)}."""
    starts_on, ends_on = clock.today - timedelta(days=3), clock.today + timedelta(days=3)
    planned = datetime.combine(starts_on, clock.t("07:30").timetz())
    decided = datetime.combine(starts_on, clock.t("09:00").timetz())
    session.add(
        BudgetPlan(
            id="bp_week", tenant_id=TENANT, site_id=SITE, starts_on=starts_on, ends_on=ends_on, currency="USD",
            note="Agreed at the start-of-week meeting", created_by_id="usr_tatenda", created_by_name="Tatenda Moyo",
            created_at=planned,
        )
    )  # fmt: skip
    await session.flush()
    lines = [
        ("bl_fuel", "fuel", "2000", "approved", None),
        ("bl_food", "food", "300", "approved", None),
        ("bl_parts", "parts", "400", "approved", None),
        ("bl_ppe", "ppe", "150", "pending", None),
        ("bl_transport", "transport", "100", "rejected", "Use the site truck for collections"),
        # additions.md §L: salaries are paid by pay runs from this line.
        ("bl_salaries", "salaries", "500", "approved", None),
    ]
    for line_id, category, amount, state, note in lines:
        pending = state == "pending"
        session.add(
            BudgetLine(
                id=line_id, plan_id="bp_week", category=category, amount=Decimal(amount), state=state,
                proposed_by_id="usr_tatenda", proposed_by_name="Tatenda Moyo", proposed_at=planned,
                decided_by_id=None if pending else "usr_simba", decided_by_name=None if pending else "Simba Mutasa",
                decided_at=None if pending else decided, decision_note=note,
            )
        )  # fmt: skip
    await session.flush()
    return {c: (i, Decimal(a)) for i, c, a, state, _ in lines if state == "approved"}


def _usd(value: Decimal | str | int) -> dict[str, str]:
    return {"amount": f"{Decimal(value):.2f}", "currency": "USD"}


def _budget_check(
    clock: SeedClock, approved: dict[str, tuple[str, Decimal]], category: str, amount: str, spent_before: str
) -> tuple[str | None, dict[str, Any]]:
    """The check made when a seeded request was made (spent = approved before it), as the server does."""
    starts_on, ends_on = clock.today - timedelta(days=3), clock.today + timedelta(days=3)
    base: dict[str, Any] = {
        "category": category, "plan_id": "bp_week", "starts_on": starts_on.isoformat(), "ends_on": ends_on.isoformat(),
    }  # fmt: skip
    if category not in approved:
        return None, {**base, "line_id": None, "budget": None, "spent": _usd(0), "remaining": None, "within": False,
                      "overrun": _usd(amount)}  # fmt: skip
    line_id, budget = approved[category]
    remaining = budget - Decimal(spent_before)
    within = Decimal(amount) <= remaining
    overrun = None if within else _usd(Decimal(amount) - max(remaining, Decimal(0)))
    return line_id, {**base, "line_id": line_id, "budget": _usd(budget), "spent": _usd(spent_before),
                     "remaining": _usd(remaining), "within": within, "overrun": overrun}  # fmt: skip


async def seed_cash(session: AsyncSession, clock: SeedClock) -> None:
    t, y = clock.t, clock.y
    approved = await seed_budget(session, clock)
    week = period_label(clock.today - timedelta(days=3), clock.today + timedelta(days=3))
    # ADD-39: (category, spent on its line before the request) for each seeded request.
    budgets = {
        "cr_ex01_hose": ("parts", "190"), "cr_south_welding": ("parts", "0"), "cr_north_water": ("other", "0"),
        "cr_north_busfare": ("transport", "0"), "cr_north_grease": ("parts", "150"), "cr_south_airtime": ("other", "0"),
        "cr_north_diesel": ("fuel", "0"),
    }  # fmt: skip
    # (id, section, requester, purpose, amount, state, released, returned, events, receipts)
    # events: (id, kind, actor, time, amount, note); receipts: (id, amount, status, verified by, time)
    requests: list[tuple[Any, ...]] = [
        ("cr_ex01_hose", NORTH, "Farai Ncube", "Hydraulic hose and fittings for EX 01", "200", "accounted", "200", "20",
         [("ce_1", "requested", "Farai Ncube", t("06:30"), "200", None),
          ("ce_2", "approved", "System", t("06:30") + timedelta(seconds=1), "200", f"Within budget (Parts, {week})"),
          ("ce_3", "released", "Nyasha Gumbo", t("07:05"), "200", None),
          ("ce_4", "receipt_submitted", "Farai Ncube", t("08:40"), "180", "Bindura Hydraulics invoice 5531"),
          ("ce_5", "receipt_verified", "Nyasha Gumbo", t("09:10"), "180", None),
          ("ce_6", "balance_returned", "Nyasha Gumbo", t("09:20"), "20", "Change returned in cash")],
         [("rc_ex01_hose", "180", "verified", "Nyasha Gumbo", t("08:40"))]),
        ("cr_south_welding", SOUTH, "Blessing Zulu", "Welding rods and grinding discs", "150", "partially_accounted",
         "150", "0",
         [("ce_7", "requested", "Blessing Zulu", y("07:10"), "150", None),
          ("ce_8", "approved", "System", y("07:10") + timedelta(seconds=1), "150", f"Within budget (Parts, {week})"),
          ("ce_9", "released", "Nyasha Gumbo", y("08:00"), "150", None),
          ("ce_10", "receipt_submitted", "Blessing Zulu", y("13:00"), "90", None),
          ("ce_11", "receipt_verified", "Nyasha Gumbo", y("16:00"), "90", None)],
         [("rc_south_rods", "90", "verified", "Nyasha Gumbo", y("13:00"))]),
        ("cr_north_water", NORTH, "Farai Ncube", "Drinking water and ice for the crew", "45", "requested", "0", "0",
         [("ce_12", "requested", "Farai Ncube", t("10:00"), "45", None)], []),
        ("cr_north_busfare", NORTH, "Tinashe Dube", "Bus fare to collect a filter from Bindura", "25", "approved", "0",
         "0",
         [("ce_13", "requested", "Tinashe Dube", t("09:40"), "25", None),
          ("ce_14", "approved", "Simba Mutasa", t("10:15"), "25", "Approved outside the budget")], []),
        # Released to the demo employee yesterday: he still has to hand in the receipt.
        ("cr_north_grease", NORTH, "Tinashe Dube", "Grease and rags for EX 01", "40", "released", "40", "0",
         [("ce_g1", "requested", "Tinashe Dube", y("14:10"), "40", None),
          ("ce_g2", "approved", "System", y("14:10") + timedelta(seconds=1), "40", f"Within budget (Parts, {week})"),
          ("ce_g3", "released", "Nyasha Gumbo", y("15:05"), "40", None)], []),
        ("cr_south_airtime", SOUTH, "Blessing Zulu", "Phone airtime", "30", "rejected", "0", "0",
         [("ce_15", "requested", "Blessing Zulu", y("09:00"), "30", None),
          ("ce_16", "rejected", "Simba Mutasa", y("09:30"), None, "Use the site phone allowance")], []),
        # The client's example: fuel cash over the week's $2,000 fuel budget waits for the Boss.
        ("cr_north_diesel", NORTH, "Tatenda Moyo", "Diesel from the Bindura depot (store tank low)", "2500",
         "requested", "0", "0", [("ce_d1", "requested", "Tatenda Moyo", t("11:00"), "2500", None)], []),
    ]  # fmt: skip
    # ADD-62a (CQ-72): the RBZ interbank mid rate, recorded by the cashier (8 Dec 2026: 26.5594 ZWG per USD).
    session.add(
        ExchangeRate(
            id="fx_rbz_1", tenant_id=TENANT, site_id=SITE, rate_date=clock.today - timedelta(days=2),
            zwg_per_usd=Decimal("26.5594"), source="RBZ interbank mid rate (daily sheet)", recorded_by_id="usr_nyasha",
            recorded_by_name="Nyasha Gumbo", recorded_at=clock.days_ago(2, "09:00"),
        )
    )  # fmt: skip
    rows: list[CashRequest] = []
    for req_id, section, requester, purpose, amount, state, released, returned, events, _receipts in requests:
        category, spent_before = budgets[req_id]
        line_id, check = _budget_check(clock, approved, category, amount, spent_before)
        rows.append(
            CashRequest(
                id=req_id, tenant_id=TENANT, site_id=SITE, section_id=section, requested_by_id=PEOPLE[requester],
                requested_by_name=requester, purpose=purpose, amount=Decimal(amount), currency="USD", state=state,
                released=Decimal(released), returned=Decimal(returned), created_at=events[0][3],
                last_activity_at=events[-1][3], category=category, budget_line_id=line_id, budget_check=check,
                version=1,
            )
        )  # fmt: skip
        session.add(rows[-1])
    await session.flush()
    # ADD-60 (CQ-72): each request's approval assessment, as the service makes it.
    for row in rows:
        row.approval = await approvals.assess(session, row)
    for req_id, *_, events, receipts in requests:
        for position, (event_id, kind, actor, at, amount, note) in enumerate(events):
            session.add(
                CashEvent(
                    id=event_id, cash_request_id=req_id, kind=kind, amount=Decimal(amount) if amount else None,
                    currency="USD" if amount else None, actor_id=PEOPLE[actor], actor_name=actor, occurred_at=at,
                    note=note, position=position, version=1 if kind == "approved" else None,
                )
            )  # fmt: skip
        for receipt_id, amount, status, verified_by, at in receipts:
            key = f"seed_{receipt_id}.svg"
            if clock.storage is not None:
                clock.storage.save(_receipt_svg(f"${amount}.00 — {receipt_id}"), ".svg", key=key)
            session.add(
                Receipt(
                    id=receipt_id, cash_request_id=req_id, amount=Decimal(amount), currency="USD", file_key=key,
                    status=status, submitted_by_id=PEOPLE[events[0][2]], submitted_at=at,
                    verified_by_name=verified_by, decided_at=at + timedelta(minutes=30),
                )
            )  # fmt: skip
    await session.flush()


# --- production and corrections ----------------------------------------------------------------


async def seed_production(session: AsyncSession, clock: SeedClock) -> None:
    t, y = clock.t, clock.y
    today, yesterday = clock.today.isoformat(), clock.yesterday.isoformat()
    # INV-16: each stage is its own record; the camera never counts gold.
    history: list[tuple[str, str, float, str, str, datetime, str, str, str | None, str | None, str | None]] = []
    for days, (exc, stock, fed, proc, gold) in HISTORY_OUTPUT.items():
        day = (clock.today - timedelta(days=days)).isoformat()

        def at_h(hhmm: str, days: int = days) -> datetime:
            return clock.days_ago(days, hhmm)

        rid = f"mr_h{days}_"
        history += [
            (rid + "exc", "excavated", exc, "t", "Weighbridge tickets", at_h("13:30"), "Farai Ncube", day, None, "North pit", None),
            (rid + "del", "stockpiled", stock, "t", "Weighbridge tickets", at_h("14:00"), "Farai Ncube", day, rid + "exc", "North pit", "HG-1"),
            (rid + "fed", "plant_fed", fed, "t", "Plant feed log", at_h("15:30"), "Tatenda Moyo", day, rid + "del", None, "Wash plant"),
            (rid + "proc", "processed", proc, "t", "Plant throughput meter", at_h("17:30"), "Tatenda Moyo", day, rid + "fed", None, "Wash plant"),
            (rid + "gold", "gold_recovered", gold, "g", "Smelt house scale (sealed)", at_h("18:30"), "Tatenda Moyo", day, rid + "proc", None, None),
        ]  # fmt: skip
    records = [
        *history,
        ("mr_y_exc", "excavated", 480, "t", "Weighbridge tickets", y("13:30"), "Farai Ncube", yesterday, None, "North pit", None),
        ("mr_y_del", "stockpiled", 470, "t", "Weighbridge tickets", y("14:00"), "Farai Ncube", yesterday, "mr_y_exc", "North pit", "HG-1"),
        ("mr_y_fed", "plant_fed", 470, "t", "Plant feed log", y("15:30"), "Tatenda Moyo", yesterday, "mr_y_del", None, "Wash plant"),
        ("mr_y_proc", "processed", 455, "t", "Plant throughput meter", y("17:30"), "Tatenda Moyo", yesterday, "mr_y_fed", None, "Wash plant"),
        ("mr_y_gold", "gold_recovered", 31, "g", "Smelt house scale (sealed)", y("18:30"), "Tatenda Moyo", yesterday, "mr_y_proc", None, None),
        ("mr_exc", "excavated", 520, "t", "Weighbridge tickets (TT 01, TT 02)", t("13:20"), "Farai Ncube", today, None, "North pit", None),
        ("mr_del", "stockpiled", 520, "t", "Weighbridge tickets (TT 01, TT 02)", t("13:40"), "Farai Ncube", today, "mr_exc", "North pit", "HG-1"),
        ("mr_fed", "plant_fed", 520, "t", "Plant feed log", t("15:00"), "Tatenda Moyo", today, "mr_del", None, "Wash plant"),
        ("mr_proc", "processed", 500, "t", "Plant throughput meter", t("17:00"), "Tatenda Moyo", today, "mr_fed", None, "Wash plant"),
        ("mr_gold", "gold_recovered", 36, "g", "Smelt house scale (sealed)", t("18:00"), "Tatenda Moyo", today, "mr_proc", None, None),
    ]  # fmt: skip
    # ADD-45, ADD-47: stockpiled onto HG-1 and fed from it; fed and gold belong to the wash plant's entry.
    wash_runs = {"mr_y_fed": "wr_y", "mr_y_gold": "wr_y", "mr_fed": "wr_today", "mr_gold": "wr_today"}
    for record_id, stage, quantity, unit, method, at, by, period, linked, src, dst in records:
        on_pile = stage in ("stockpiled", "plant_fed")
        session.add(
            MaterialRecord(
                id=record_id, tenant_id=TENANT, site_id=SITE, stage=stage, quantity=quantity, unit=unit,
                method=method, from_section=src, to_section=dst, linked_from_id=linked, confirmed_by_id=PEOPLE[by],
                confirmed_by_name=by, occurred_at=at, reporting_period=period, created_at=at,
                pile_id="pile_hg1" if on_pile else None, pile_name="HG-1 North high grade" if on_pile else None,
                wash_run_id=wash_runs.get(record_id),
            )
        )  # fmt: skip
        await session.flush()

    def t_iso(hhmm: str) -> str:
        return t(hhmm).isoformat().replace("+00:00", "Z")

    corrections = [
        Correction(
            id="cor_ex01_start", tenant_id=TENANT, site_id=SITE, target_type="deployment_event",
            target_id="ev_ex01_start", section_id=NORTH, field="occurred_at", target_label="EX 01 · Work started", old_value=t_iso("08:15"),
            new_value=t_iso("08:05"), reason="Operator started at 08:05; I entered the time late.",
            requested_by_id="usr_farai", requested_by_name="Farai Ncube", requested_at=t("13:30"), decision="pending",
        ),
        Correction(
            id="cor_y_delivered", tenant_id=TENANT, site_id=SITE, target_type="material_record", target_id="mr_y_del",
            section_id=None, field="quantity", target_label="Stockpiled · 470 t", old_value=470, new_value=475,
            reason="Second weighbridge ticket WB-1182 was missed.", requested_by_id="usr_farai",
            requested_by_name="Farai Ncube", requested_at=y("16:00"), decision="accepted", decided_by_id="usr_tatenda",
            decided_by_name="Tatenda Moyo", decided_at=y("16:30"), decision_note="Matches weighbridge ticket WB-1182.",
        ),
        Correction(
            id="cor_ex02_distance", tenant_id=TENANT, site_id=SITE, target_type="deployment",
            target_id=SOUTH_DEPLOYMENT, section_id=SOUTH, field="one_way_distance_km",
            target_label="EX 02 deployment", old_value=3, new_value=2.5,
            reason="New haul road is shorter.", requested_by_id="usr_blessing", requested_by_name="Blessing Zulu",
            requested_at=t("09:00"), decision="rejected", decided_by_id="usr_tatenda", decided_by_name="Tatenda Moyo",
            decided_at=t("09:20"), decision_note="GPS track shows 3.1 km one way; keep 3 km.",
        ),
    ]  # fmt: skip
    session.add_all(corrections)
    await session.flush()


# --- field work ---------------------------------------------------------------------------------


async def seed_field(session: AsyncSession, clock: SeedClock) -> None:
    t = clock.t
    shift = shift_id_for(clock.today)
    session.add_all(
        [
            ShiftRequest(
                id="srq_tinashe_gloves", tenant_id=TENANT, site_id=SITE, section_id=NORTH, shift_id=shift, kind="ppe",
                for_employee_id="usr_tinashe", for_employee_name="Tinashe Dube",
                note="Gloves torn on the bucket pins, need a new pair (size L)", state="open",
                requested_by_id="usr_tinashe", requested_by_name="Tinashe Dube", requested_at=t("06:50"),
            ),
            ShiftRequest(
                id="srq_crew_lunch", tenant_id=TENANT, site_id=SITE, section_id=NORTH, shift_id=shift, kind="food",
                note="Lunch for 7 crew at the North pit (sadza and beef)", state="approved",
                requested_by_id="usr_farai", requested_by_name="Farai Ncube", requested_at=t("09:10"),
                decided_by_name="Tatenda Moyo", decided_at=t("09:25"), decision_note="Kitchen to deliver at 12:30",
            ),
            ShiftRequest(
                id="srq_takudzwa_shovel", tenant_id=TENANT, site_id=SITE, section_id=NORTH, shift_id=shift,
                kind="tools", for_employee_id="usr_takudzwa", for_employee_name="Takudzwa Banda",
                note="Shovel handle broken, needs a replacement", state="escalated", requested_by_id="usr_farai",
                requested_by_name="Farai Ncube", requested_at=t("11:40"), escalated_by_name="Farai Ncube",
                escalated_at=t("11:40"),
            ),
            Inspection(
                id="ins_fl01", tenant_id=TENANT, site_id=SITE, equipment_id="eq_fl01", equipment_code="FL 01",
                section_id=NORTH, inspected_by_name="Farai Ncube", inspected_at=t("06:35"),
                items=[{"key": key, "ok": True, "note": None} for key in PRESTART_ITEMS], result="pass",
            ),
            Inspection(
                id="ins_tt01", tenant_id=TENANT, site_id=SITE, equipment_id="eq_tt01", equipment_code="TT 01",
                section_id=NORTH, inspected_by_name="Farai Ncube", inspected_at=t("06:38"),
                items=[{"key": key, "ok": True, "note": None} for key in PRESTART_ITEMS], result="pass",
            ),
            Inspection(
                id="ins_ex02", tenant_id=TENANT, site_id=SITE, equipment_id="eq_ex02", equipment_code="EX 02",
                section_id=SOUTH, inspected_by_name="Blessing Zulu", inspected_at=t("06:30"),
                items=[{"key": key, "ok": True, "note": None} for key in PRESTART_ITEMS], result="pass",
            ),
            Inspection(
                id="ins_tt03", tenant_id=TENANT, site_id=SITE, equipment_id="eq_tt03", equipment_code="TT 03",
                section_id=SOUTH, inspected_by_name="Blessing Zulu", inspected_at=t("06:32"),
                items=[{"key": key, "ok": True, "note": None} for key in PRESTART_ITEMS], result="pass",
            ),
            Inspection(
                id="ins_ex01", tenant_id=TENANT, site_id=SITE, equipment_id="eq_ex01", equipment_code="EX 01",
                section_id=NORTH, inspected_by_name="Farai Ncube", inspected_at=t("06:40"),
                items=[{"key": key, "ok": True, "note": None} for key in PRESTART_ITEMS], result="pass",
            ),
            Inspection(
                id="ins_tt02", tenant_id=TENANT, site_id=SITE, equipment_id="eq_tt02", equipment_code="TT 02",
                section_id=NORTH, inspected_by_name="Farai Ncube", inspected_at=t("06:45"),
                items=[
                    {"key": key, "ok": key != "tracks_tyres", "note": "Rear left tyre flat" if key == "tracks_tyres" else None}
                    for key in PRESTART_ITEMS
                ],
                result="defects", defects_note="Rear left tyre flat — kept at base for a tyre change",
            ),
            Checklist(
                id="chk_tinashe_start", kind="start_of_shift", shift_id=shift, deployment_id=EXAMPLE_DEPLOYMENT,
                employee_id="usr_tinashe", completed_at=t("06:42"),
                items=[{"key": key, "ok": True} for key in START_OF_SHIFT_ITEMS], ppe_ok=True,
            ),
            ProblemReport(
                id="prb_tt02_tyre", tenant_id=TENANT, site_id=SITE, client_id="0190f000-0000-7000-8000-000000000002",
                kind="breakdown", reported_by_id="usr_farai", reported_by_name="Farai Ncube", equipment_id="eq_tt02",
                section_id=NORTH, description="TT 02 rear left tyre flat. Kept at base for a tyre change.",
                occurred_at=t("06:45"), received_at=t("06:47"), late=False, status="open",
                # ADD-77: the recorded cause, owner and fix.
                loss={
                    "cause": "Puncture from a sharp rock on the north haul road", "affected": "TT 02 · north haul road",
                    "owner": {"id": "usr_farai", "name": "Farai Ncube"},
                    "corrective_action": "Change the tyre and grade the haul road at the 2 km bend",
                    "expected_resolution_at": t("10:00").isoformat(), "recorded_by_name": "Tatenda Moyo",
                    "recorded_at": t("06:55").isoformat(),
                },
            ),
            AssignmentConfirmation(
                deployment_id=EXAMPLE_DEPLOYMENT, confirmed_at=t("06:41"), confirmed_by_name="Tinashe Dube"
            ),
            # ADD-19: EX 02 is at work with a confirmed operator.
            AssignmentConfirmation(deployment_id=SOUTH_DEPLOYMENT, confirmed_at=t("06:42"), confirmed_by_name="Tapiwa Mlambo"),
        ]
    )  # fmt: skip
    await session.flush()


# --- crew list and crew tasks (#24, #41) ---------------------------------------------------------


async def seed_crew(session: AsyncSession, clock: SeedClock) -> None:
    """The tipper driver gets his machine on the crew list (his own tick beside it); operators get
    theirs from the release (Tinashe, Tafadzwa, Tapiwa). One crew task and one personal task."""
    t = clock.t
    shift = shift_id_for(clock.today)
    session.add_all(
        [
            CrewAssignment(
                shift_id=shift, employee_id="usr_kuda", section_id=NORTH, equipment_id="eq_tt01",
                equipment_code="TT 01", task="Haul to the wash plant", assigned_by_name="Farai Ncube",
                assigned_at=t("06:35"), confirmed_at=t("06:46"),
            ),
            CrewAssignment(
                shift_id=shift, employee_id="usr_takudzwa", section_id=NORTH, task="Clear the haul road",
                assigned_by_name="Farai Ncube", assigned_at=t("06:36"),
            ),
            CrewListConfirmation(shift_id=shift, section_id=NORTH, confirmed_by_name="Farai Ncube", confirmed_at=t("06:50")),
            CrewTask(
                id="tsk_north_ramp", tenant_id=TENANT, shift_id=shift, section_id=NORTH, title="Clear spillage at the wash-plant ramp",
                created_by_name="Farai Ncube", created_at=t("06:38"),
            ),
            CrewTask(
                id="tsk_tinashe_grease", tenant_id=TENANT, shift_id=shift, section_id=NORTH, employee_id="usr_tinashe",
                employee_name="Tinashe Dube", title="Grease the EX 01 bucket pins at lunch", created_by_name="Farai Ncube",
                created_at=t("06:39"), location="North pit (block B)", equipment_id="eq_ex01", equipment_code="EX 01",
                starts_at=t("12:00"), ends_at=t("12:30"),
            ),
        ]
    )  # fmt: skip
    await session.flush()


# --- costs and gold sales (ADD-29, ADD-30) -------------------------------------------------------


async def seed_finance(session: AsyncSession, clock: SeedClock) -> None:
    """Yesterday's and today's costs, and yesterday's gold sale (entered by the PM)."""
    t, y = clock.t, clock.y
    today, yesterday = clock.today, clock.yesterday
    costs = [
        (
            "cost_y_hire",
            yesterday,
            "hire",
            "TT 03 hired from Mazowe Haulage, 1 day",
            "150.00",
            "eq_tt03",
            "Mazowe Haulage",
            "day",
            1.0,
            "MH-2291",
            y("17:00"),
        ),
        (
            "cost_y_wages",
            yesterday,
            "wages",
            "Day wages, North and South crews",
            "420.00",
            None,
            None,
            None,
            None,
            None,
            y("17:10"),
        ),
        (
            "cost_y_diesel",
            yesterday,
            "fuel",
            "Diesel delivery 2000 L at $1.55/L",
            "3100.00",
            None,
            "Zuva Petroleum",
            None,
            None,
            "ZP-5512",
            y("10:00"),
        ),
        (
            "cost_t_hire",
            today,
            "hire",
            "TT 03 hired from Mazowe Haulage, 1 day",
            "150.00",
            "eq_tt03",
            "Mazowe Haulage",
            "day",
            1.0,
            None,
            t("06:30"),
        ),
        (
            "cost_t_running",
            today,
            "running",
            "Grease, filters and a tyre patch kit",
            "60.00",
            None,
            "Bindura Motor Spares",
            None,
            None,
            "BMS-118",
            t("10:30"),
        ),
    ]
    session.add_all(
        [
            CostEntry(
                id=cid, tenant_id=TENANT, site_id=SITE, date=day, category=cat, description=desc, amount=Decimal(amount),
                currency="USD", equipment_id=eq, equipment_code="TT 03" if eq else None, supplier=supplier,
                rate_basis=basis, quantity=qty, invoice_ref=ref, cash_request_id=None, recorded_by_id="usr_tatenda",
                recorded_by_name="Tatenda Moyo", recorded_at=at,
            )
            for cid, day, cat, desc, amount, eq, supplier, basis, qty, ref, at in costs
        ]
        + [
            GoldSale(
                id="gs_y_fidelity", tenant_id=TENANT, site_id=SITE, date=yesterday, grams=30.0,
                price_per_g=Decimal("78.00"), currency="USD", buyer="Fidelity Gold Refinery", reference="FGR-4471",
                recorded_by_id="usr_tatenda", recorded_by_name="Tatenda Moyo", recorded_at=y("18:30"),
            )
        ]
    )  # fmt: skip
    await session.flush()


# --- notifications -----------------------------------------------------------------------------


async def seed_notifications(session: AsyncSession, clock: SeedClock) -> None:
    t, y = clock.t, clock.y
    day = clock.today.isoformat()
    # (n, kind, severity, title, body, time, link, acked, section, recipient role, dedupe key)
    rows = [
        (1, "camera_stale", "warning", "EX 02 scoop camera is stale", "No frames since 11:20. Scoop counts and delay alerts for EX 02 are paused until the camera is back.", t("11:25"), "/cameras/cam_ex02", False, SOUTH, None, f"camera:cam_ex02:stale:{day}"),
        (2, "fuel_variance", "warning", "Fuel variance on EX 02", "Field refuel of 40 L has no matching issue from the store.", t("11:05"), "/fuel/reconciliation", False, SOUTH, None, None),
        (3, "unexplained_cash", "critical", "$60 unexplained (South pit)", "Welding rods request: $150 released, $90 verified, nothing returned.", t("08:00"), "/cash/cr_south_welding", False, SOUTH, None, "unexplained_cash:cr_south_welding"),
        (4, "correction_pending", "info", "Correction waiting for a decision", "Farai Ncube asks to change EX 01 work start from 08:15 to 08:05.", t("13:31"), "/corrections/cor_ex01_start", False, NORTH, None, None),
        (5, "departure_gap", "info", "EX 01 left 18 min after release", "Released 07:00, camera departure 07:18.", t("07:19"), "/deployments/dep_ex01", True, NORTH, None, None),
        (6, "attendance_mismatch", "warning", "Not clocked in yet", "Rumbidzai Nyathi is not clocked in or marked: the shift started at 06:00.", t("06:20"), "/shift/attendance", False, NORTH, None, None),
        (7, "attendance_mismatch", "info", "Present without clock-in", "Takudzwa Banda is marked present but has no clock-in.", t("06:53"), "/people/attendance", False, NORTH, None, None),
        (8, "camera_offline", "warning", "Stockpile exit camera offline", "Last frame yesterday 17:42.", y("17:50"), "/cameras/cam_stockpile", False, None, None, f"camera:cam_stockpile:offline:{clock.yesterday.isoformat()}"),
        (9, "tracker_offline", "warning", "TT 03 tracker not reporting", "Last GPS fix 40 minutes ago.", t("12:10"), "/map", False, SOUTH, None, None),
        (10, "cash_approval_needed", "info", "Cash request waiting: $45", "Farai Ncube: drinking water and ice for the crew.", t("10:00"), "/cash/cr_north_water", False, NORTH, None, None),
        (11, "cash_release_needed", "info", "Approved cash to release: $25", "Tinashe Dube: bus fare to collect a filter.", t("10:15"), "/cash/cr_north_busfare", False, NORTH, "cashier", None),
        (12, "measurement_recorded", "info", "EX 01 measured 520 t", "Weighbridge tickets (TT 01, TT 02). Expected 576 t, camera estimate 552 t.", t("13:16"), "/deployments/dep_ex01", True, NORTH, None, None),
        (13, "deployment_returned", "info", "EX 01 back at base", "Camera return 14:05.", t("14:06"), "/deployments/dep_ex01", True, NORTH, None, None),
        (14, "production_recorded", "info", "Gold recovered: 36 g", "From 500 t processed today.", t("18:01"), "/production/funnel", False, None, None, None),
        (15, "geofence_breach", "critical", "TT 03 entered the riverbank buffer", "No-go zone, 10:42–10:44 (GPS).", t("10:44"), "/map", False, SOUTH, None, None),
        (16, "late_departure", "warning", "EX 02 departure confirmed by GPS only", "Base gate camera saw an unidentified vehicle at 07:06; needs review.", t("07:08"), "/cameras/review", True, SOUTH, None, None),
        (17, "slow_work", "info", "EX 01 cycles slower than normal (estimate)", "Median 84 s against a normal 60 s between 11:00 and 11:30. From the simulated camera feed.", t("11:31"), "/deployments/dep_ex01", True, NORTH, None, None),
        (18, "shift_planned", "info", "Today's shift is planned", "Target 1 100 t across North and South pits.", y("18:45"), "/project-control", True, None, None, None),
        (19, "receipt_verified", "info", "Receipt verified: $180", "EX 01 hose; $20 returned. Request fully accounted.", t("09:21"), "/cash/cr_ex01_hose", True, NORTH, None, None),
        (20, "backup_ok", "info", "Nightly backup completed", "Database backup finished in 4 min.", t("02:10"), None, True, None, None, None),
    ]  # fmt: skip
    for n, kind, severity, title, body, at, link, acked, section, role, key in rows:
        session.add(
            Notification(
                id=f"ntf_{n:02d}", tenant_id=TENANT, site_id=SITE, kind=kind, title=title, body=body,
                severity=severity, link=link, recipient_user_id=None, recipient_role=role, section_id=section,
                dedupe_key=key, created_at=at, acked_at=at + timedelta(minutes=12) if acked else None,
                acked_by_name="Tatenda Moyo" if acked else None,
            )
        )  # fmt: skip
    await session.flush()
