"""Mirrors packages/schemas/src/dashboard.ts (CQ-31), overview.ts and PersonPerformance (CQ-42)."""

from __future__ import annotations

import datetime as dt
from typing import Literal

from pydantic import BaseModel, Field

from app.core.money import Money
from app.core.types import UtcDateTime
from app.modules.estimates.schemas import EstimateValue

DeploymentStatus = Literal["released", "departed", "working", "paused", "finished", "returned", "cancelled"]
DashboardMachineState = Literal["working", "idle", "travelling", "delayed", "broken", "off", "stale"]
MACHINE_STATES: tuple[DashboardMachineState, ...] = (
    "working", "idle", "travelling", "delayed", "broken", "off", "stale",
)  # fmt: skip


class AttentionItem(BaseModel):
    id: str
    severity: Literal["critical", "warning"]
    kind: str
    title: str
    detail: str
    link: str | None = None
    notification_id: str | None = None
    section_id: str | None = None
    occurred_at: UtcDateTime


class DashboardMachine(BaseModel):
    equipment_id: str
    code: str
    category: str
    section_id: str
    state: DashboardMachineState
    reason: str | None = None
    deployment_id: str | None = None
    deployment_status: DeploymentStatus | None = None
    operator_name: str | None = None


class DashboardFuelRow(BaseModel):
    deployment_id: str
    equipment_code: str
    remaining_l: EstimateValue
    low_fuel_threshold_l: EstimateValue
    # SCP-05: an estimate, null when it cannot be estimated.
    refuel_by_at: UtcDateTime | None
    refuel_assumptions: list[str]
    low: bool


class DashboardOutputRow(BaseModel):
    """CQ-54 (ADD-25): one machine's output, the kinds side by side and never merged (INV-11)."""

    deployment_id: str
    equipment_code: str
    status: DeploymentStatus
    supervisor_expected_t: float | None
    expected_t: EstimateValue
    camera_estimate_t: EstimateValue
    measured_t: EstimateValue


class DashboardProduction(BaseModel):
    target_t: float | None
    supervisor_expected_t: float | None
    expected_t: EstimateValue
    camera_estimate_t: EstimateValue
    measured_t: EstimateValue
    by_machine: list[DashboardOutputRow] = []


class DashboardForecast(BaseModel):
    hours: int = Field(ge=1, le=24)
    output_t: EstimateValue


class DashboardMachines(BaseModel):
    counts: dict[DashboardMachineState, int]
    items: list[DashboardMachine]


class DashboardCameras(BaseModel):
    ok: int
    problem: int
    cycles_accepted: int
    cycles_needing_review: int
    simulated: bool


class DashboardFuel(BaseModel):
    rows: list[DashboardFuelRow]
    requests_waiting: int


class DashboardAttendance(BaseModel):
    expected: int
    present: int
    late: int
    absent: int
    leave: int
    unmarked: int


class DashboardCash(BaseModel):
    awaiting_approval_count: int
    awaiting_approval: Money
    missing_receipts_count: int
    unexplained: Money


class DashboardSummary(BaseModel):
    date: dt.date
    section_id: str | None = None
    attention: list[AttentionItem]
    production: DashboardProduction
    forecast: DashboardForecast
    machines: DashboardMachines
    cameras: DashboardCameras
    fuel: DashboardFuel
    attendance: DashboardAttendance
    # Null for callers without cash.view.
    cash: DashboardCash | None
    requests_open: int
    problems_open: int
    # CQ-73 (ADD-65): deliveries recorded on site and not yet checked by a Site manager.
    deliveries_awaiting_receipt: int | None = None
    open_alerts: int


class OverviewMachines(BaseModel):
    working: int
    idle: int
    travelling: int
    off: int
    stale: int


class OverviewOutput(BaseModel):
    # INV-10/11: separate, measured is null until measured.
    expected_t: float | None
    measured_t: float | None


class OverviewSummary(BaseModel):
    spend_today: Money
    cash_unexplained: Money
    fuel_concerns: int
    machines: OverviewMachines
    output: OverviewOutput
    open_alerts: int


class PersonRef(BaseModel):
    id: str
    name: str


class PersonPerformance(BaseModel):
    employee: PersonRef
    job: str
    section_ids: list[str]
    shifts: int
    present: int
    late: int
    absent: int
    leave: int
    unmarked: int
    hours_clocked: float
    clock_ins_outside_site: int
    deployments: int
    cycles_accepted: int | None
    camera_estimate_t: float | None
    measured_t: float | None
    checklists_completed: int
    checklists_expected: int
    simulated: bool


class FuelIssueLine(BaseModel):
    litres: float
    occurred_at: UtcDateTime
    recorded_by_name: str


class FuelMachineRow(BaseModel):
    """CQ-60 (ADD-27): one machine's fuel today. Issued (store ledger), received (confirmed by the
    supervisor), field-recorded (fuel-added events) and the estimate stay separate (INV-18)."""

    equipment_id: str
    equipment_code: str
    section_id: str | None
    fuel_type: Literal["diesel", "petrol"]
    tank_capacity_l: float
    issues_today: list[FuelIssueLine]
    issued_l: float
    received_l: float
    field_recorded_l: float
    remaining_l: EstimateValue | None
    next_refill_at: UtcDateTime | None
    refill_assumptions: list[str]
