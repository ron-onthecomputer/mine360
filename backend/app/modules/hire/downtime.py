"""What a stoppage cost (additions.md §L, CQ-86; mock: packages/mocks/src/downtime.ts).

Two estimates, always shown apart and never added together:
- **Chargeable idle hire cost**: for a hired machine, the agreement decides. A breakdown is charged
  only when the agreement charges breakdown time; any other stoppage is standby time under its standby
  rule. Hourly agreements only: a daily or weekly charge does not change with the hours lost.
- **Tonnes lost**: the hours lost × the output the machine was expected to produce per working hour on
  its deployment that day (expected output ÷ planned working hours). Never shown in dollars: there is
  no agreed value per tonne.
Both need a known duration (a resolved problem); otherwise nothing is estimated.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import local_date
from app.core.money import CENT, money
from app.modules.deployments.models import Deployment
from app.modules.deployments.service import estimates_for
from app.modules.executive.schemas import DowntimeEstimate
from app.modules.field.models import ProblemReport
from app.modules.hire.models import HireAgreement


def _h(value: float) -> str:
    return f"{value:.2f}".rstrip("0").rstrip(".")


async def _agreement(session: AsyncSession, equipment_id: str, at: datetime) -> HireAgreement | None:
    day = local_date(at)
    rows = await session.execute(
        select(HireAgreement).where(HireAgreement.equipment_id == equipment_id, HireAgreement.starts_on <= day)
    )
    return next((a for a in rows.scalars() if a.ends_on is None or a.ends_on >= day), None)


async def _deployment(session: AsyncSession, equipment_id: str, at: datetime) -> Deployment | None:
    rows = list(
        (
            await session.execute(
                select(Deployment).where(
                    Deployment.primary_equipment_id == equipment_id,
                    Deployment.status != "cancelled",
                    Deployment.planned_start_at <= at + timedelta(hours=12),
                    Deployment.planned_finish_at >= at - timedelta(hours=12),
                )
            )
        ).scalars()
    )
    covering = [d for d in rows if d.planned_start_at <= at <= d.planned_finish_at]
    same_day = [d for d in rows if local_date(d.planned_start_at) == local_date(at)]
    pool = covering or same_day
    return min(pool, key=lambda d: abs((d.planned_start_at - at).total_seconds())) if pool else None


async def estimate(session: AsyncSession, report: ProblemReport, now: datetime) -> DowntimeEstimate | None:
    if report.equipment_id is None or report.resolved_at is None:
        return None
    hours = max(0.0, (report.resolved_at - report.occurred_at).total_seconds() / 3600)
    hire_cost = None
    hire_basis: list[str] = []
    a = await _agreement(session, report.equipment_id, report.occurred_at)
    if a is None:
        hire_basis.append("Not a hired machine: no hire charge")
    else:
        if report.kind == "breakdown":
            share = 1.0 if a.breakdown_rule == "charged" else 0.0
            rule = f"breakdown {'charged' if share else 'not charged'} under {a.reference}"
        elif a.standby_rule == "full_rate":
            share, rule = 1.0, f"standby at the full rate under {a.reference}"
        elif a.standby_rule == "part_rate":
            share = (a.standby_pct or 0) / 100
            rule = f"standby at {_h(a.standby_pct or 0)} % under {a.reference}"
        else:
            share, rule = 0.0, f"standby not charged under {a.reference}"
        if a.rate_basis == "hourly":
            value = (a.rate * Decimal(str(round(hours * share, 4)))).quantize(CENT, rounding=ROUND_HALF_UP)
            hire_cost = money(value, a.currency)
            hire_basis.append(
                f"{_h(hours)} h down, {rule}: {_h(hours * share)} h × {a.currency} {money(a.rate, a.currency).amount}"
            )
        else:
            hire_basis.append(f"Charged {a.rate_basis} under {a.reference}: the charge does not change with hours lost")
    tonnes = None
    tonnes_basis: list[str] = []
    deployment = await _deployment(session, report.equipment_id, report.occurred_at)
    if deployment is None:
        tonnes_basis.append("No deployment that day: no expected output to compare")
    else:
        expected = (await estimates_for(session, deployment, now)).output.expected_t
        planned_h = float(deployment.planned_working_h)
        if expected.value is None or not expected.available or planned_h <= 0:
            tonnes_basis.append("The deployment has no expected output per hour")
        else:
            per_h = expected.value / planned_h
            tonnes = round(per_h * hours, 1)
            tonnes_basis.append(
                f"{_h(hours)} h × {_h(round(per_h, 1))} t/h expected "
                f"({_h(expected.value)} t over {_h(planned_h)} h planned working)"
            )
            tonnes_basis.append("Estimate: tonnes, not a dollar loss")
    return DowntimeEstimate(
        hours=round(hours, 2), hire_cost=hire_cost, hire_basis=hire_basis, tonnes_lost=tonnes,
        tonnes_basis=tonnes_basis,
    )  # fmt: skip
