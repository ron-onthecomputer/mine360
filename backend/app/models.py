"""Imports every module's SQLAlchemy models so Base.metadata is complete.

Alembic (migrations/env.py), the seed and the test suite import this module. When a module gets a
models.py, import it here.
"""

from app.core.audit import AuditLog
from app.core.db import Base
from app.core.idempotency import IdempotencyRecord
from app.modules.budget.models import BudgetLine, BudgetPlan
from app.modules.cameras.models import Camera, CvObservation
from app.modules.cash.models import (
    CashDelivery,
    CashEvent,
    CashRequest,
    ExchangeRate,
    Receipt,
    SplitAttempt,
    SupplierObligation,
)
from app.modules.cashbook.models import CashBookEntry
from app.modules.corrections.models import Correction
from app.modules.crew.models import CrewAssignment, CrewListConfirmation, CrewTask
from app.modules.deployments.models import (
    Booking,
    Deployment,
    DeploymentEvent,
    DeploymentSupport,
    OutputMeasurement,
    Pause,
)
from app.modules.equipment.models import Equipment, OperatingProfile
from app.modules.field.models import (
    AssignmentConfirmation,
    Checklist,
    DelayNote,
    Inspection,
    ProblemReport,
    ShiftClosure,
    ShiftRequest,
)
from app.modules.finance.models import CostEntry, GoldSale
from app.modules.fuel.models import FuelCount, FuelMovement, FuelPrice, FuelReconDay, FuelRequest, FuelTank
from app.modules.hire.models import HireAgreement, HireMoney, HireOvertimeTerms, HireTimeEntry
from app.modules.identity.models import RefreshToken, Section, Site, Tenant, User, UserSection
from app.modules.kitchen.models import KitchenItem, KitchenMealPlan, KitchenMovement
from app.modules.notifications.models import Notification
from app.modules.payroll.models import PayAdjustment, PayPayment, PayRun, PayTerms
from app.modules.planning.models import DailyPlan, DeploymentTaskPlan, OreGrading
from app.modules.platform.models import FeatureFlag, PlatformState
from app.modules.production.models import MaterialRecord
from app.modules.shifts.models import AttendanceRecord, ClockEvent, Shift
from app.modules.site.models import Geofence, SafetyRuleAck, SafetyRules, SiteSettings
from app.modules.stockpiles.models import Stockpile, TripCount, WashPlantRun
from app.modules.team.models import ChatAck, ChatMessage
from app.modules.telematics.models import GpsPoint, GpsTracker
from app.modules.washplant.models import CleanProduction, CleanWeighing, WashPlantSettings, WashPlantTarget
from app.modules.weather.models import SiteLocation, WeatherAssessment

__all__ = [
    "AssignmentConfirmation",
    "AttendanceRecord",
    "AuditLog",
    "Base",
    "Booking",
    "BudgetLine",
    "BudgetPlan",
    "Camera",
    "CashBookEntry",
    "CashDelivery",
    "CashEvent",
    "CashRequest",
    "ChatAck",
    "ChatMessage",
    "Checklist",
    "CleanProduction",
    "CleanWeighing",
    "ClockEvent",
    "Correction",
    "CostEntry",
    "CrewAssignment",
    "CrewListConfirmation",
    "CrewTask",
    "CvObservation",
    "DailyPlan",
    "DelayNote",
    "Deployment",
    "DeploymentEvent",
    "DeploymentSupport",
    "DeploymentTaskPlan",
    "Equipment",
    "ExchangeRate",
    "FeatureFlag",
    "FuelCount",
    "FuelMovement",
    "FuelPrice",
    "FuelReconDay",
    "FuelRequest",
    "FuelTank",
    "Geofence",
    "GoldSale",
    "GpsPoint",
    "GpsTracker",
    "HireAgreement",
    "HireMoney",
    "HireOvertimeTerms",
    "HireTimeEntry",
    "IdempotencyRecord",
    "Inspection",
    "KitchenItem",
    "KitchenMealPlan",
    "KitchenMovement",
    "MaterialRecord",
    "Notification",
    "OperatingProfile",
    "OreGrading",
    "OutputMeasurement",
    "Pause",
    "PayAdjustment",
    "PayPayment",
    "PayRun",
    "PayTerms",
    "PlatformState",
    "ProblemReport",
    "Receipt",
    "RefreshToken",
    "SafetyRuleAck",
    "SafetyRules",
    "Section",
    "Shift",
    "ShiftClosure",
    "ShiftRequest",
    "Site",
    "SiteLocation",
    "SiteSettings",
    "SplitAttempt",
    "Stockpile",
    "SupplierObligation",
    "Tenant",
    "TripCount",
    "User",
    "UserSection",
    "WashPlantRun",
    "WashPlantSettings",
    "WashPlantTarget",
    "WeatherAssessment",
]
