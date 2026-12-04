"""Looping routines of the simulated fleet (port of packages/mocks/src/gps/itineraries.ts and the
kinematics in simulator.ts). Pure functions of time: no DB, no I/O.

INV-25: everything here is a simulation; trackers driven by it carry `simulated: true`.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Literal

from app.seed.geometry import PLACES

M_PER_DEG_LAT = 110_574.0


@dataclass(frozen=True)
class Point:
    lat: float
    lon: float


def _m_per_deg_lon(lat: float) -> float:
    return 111_320.0 * math.cos(math.radians(lat))


def metres(a: Point, b: Point) -> float:
    dy = (b.lat - a.lat) * M_PER_DEG_LAT
    dx = (b.lon - a.lon) * _m_per_deg_lon((a.lat + b.lat) / 2)
    return math.hypot(dx, dy)


def bearing(a: Point, b: Point) -> float:
    """Compass bearing in degrees [0, 360): 0 = north, 90 = east."""
    dy = (b.lat - a.lat) * M_PER_DEG_LAT
    dx = (b.lon - a.lon) * _m_per_deg_lon((a.lat + b.lat) / 2)
    return (math.degrees(math.atan2(dx, dy)) + 360) % 360


def lerp(a: Point, b: Point, f: float) -> Point:
    return Point(a.lat + (b.lat - a.lat) * f, a.lon + (b.lon - a.lon) * f)


def offset(p: Point, dx_m: float, dy_m: float) -> Point:
    """Moves a point by metres east (dx) and north (dy)."""
    return Point(p.lat + dy_m / M_PER_DEG_LAT, p.lon + dx_m / _m_per_deg_lon(p.lat))


def round6(value: float) -> float:
    return round(value * 1e6) / 1e6


def _place(name: str) -> Point:
    lat, lon = PLACES[name]
    return Point(lat, lon)


FUEL_BAY = _place("fuel_bay")
NORTH_PIT = _place("north_pit")
WASH_PLANT = _place("wash_plant")
STOCKPILE = _place("stockpile")
SOUTH_PIT = _place("south_pit")
_pt = Point

# Haul roads as waypoint lists. The camp–south road keeps west of the riverbank no-go buffer.
CAMP_TO_NORTH_PIT = [FUEL_BAY, _pt(-17.0985, 31.056), _pt(-17.094, 31.064), _pt(-17.088, 31.073), NORTH_PIT]
NORTH_PIT_TO_WASH_PLANT = [NORTH_PIT, _pt(-17.086, 31.0855), _pt(-17.093, 31.0872), WASH_PLANT]
STOCKPILE_TO_WASH_PLANT = [STOCKPILE, _pt(-17.0982, 31.0862), WASH_PLANT]


def _rev(path: list[Point]) -> list[Point]:
    return list(reversed(path))


StayState = Literal["off", "idle", "working", "paused"]


@dataclass(frozen=True)
class Motion:
    type: Literal["dig", "shuttle"]
    cycle_s: float
    swing_deg: float = 0.0
    length_m: float = 0.0


@dataclass(frozen=True)
class Drive:
    path: list[Point]
    speed_kmh: float


@dataclass(frozen=True)
class Stay:
    at: Point
    seconds: float
    state: StayState
    motion: Motion | None = None


Leg = Drive | Stay

DIG = Motion("dig", cycle_s=60, swing_deg=70)  # normal cycle 60 s (EX 01 profile)
SHUTTLE = Motion("shuttle", cycle_s=45, length_m=18)


def excavator_routine() -> list[Leg]:
    """EX 01: warm-up at the fuel bay, track to North pit at 5 km/h, dig with a pause, return."""
    return [
        Stay(FUEL_BAY, 600, "off"),
        Stay(FUEL_BAY, 180, "idle"),
        Drive(CAMP_TO_NORTH_PIT, 5),
        Stay(NORTH_PIT, 2700, "working", DIG),
        Stay(NORTH_PIT, 600, "paused"),
        Stay(NORTH_PIT, 2400, "working", DIG),
        Drive(_rev(CAMP_TO_NORTH_PIT), 5),
        Stay(FUEL_BAY, 300, "idle"),
    ]


def loader_routine() -> list[Leg]:
    return [
        Stay(STOCKPILE, 600, "working", SHUTTLE),
        Drive(STOCKPILE_TO_WASH_PLANT, 10),
        Stay(WASH_PLANT, 300, "working", SHUTTLE),
        Drive(_rev(STOCKPILE_TO_WASH_PLANT), 12),
        Stay(STOCKPILE, 120, "idle"),
    ]


def pit_haul_routine() -> list[Leg]:
    return [
        Stay(NORTH_PIT, 150, "idle"),
        Drive(NORTH_PIT_TO_WASH_PLANT, 22),
        Stay(WASH_PLANT, 75, "working"),
        Drive(_rev(NORTH_PIT_TO_WASH_PLANT), 30),
    ]


def stockpile_shuttle_routine() -> list[Leg]:
    loop: list[Leg] = [
        Stay(STOCKPILE, 120, "idle"),
        Drive(STOCKPILE_TO_WASH_PLANT, 18),
        Stay(WASH_PLANT, 75, "working"),
        Drive(_rev(STOCKPILE_TO_WASH_PLANT), 25),
    ]
    return [*loop, *loop, Stay(STOCKPILE, 300, "paused")]


def south_pit_routine() -> list[Leg]:
    return [
        Stay(SOUTH_PIT, 3000, "working", Motion("dig", cycle_s=65, swing_deg=70)),
        Stay(SOUTH_PIT, 240, "idle"),
    ]


# Where TT 03 was when its tracker went silent (it stays "stale").
SILENT_TRACKER_AT = offset(SOUTH_PIT, 120, 60)


# --- compiled routines and kinematics ------------------------------------------------------------


@dataclass
class _Compiled:
    leg: Leg
    start_s: float
    duration_s: float
    state: str
    cumulative: list[float] = field(default_factory=list)
    heading: float = 0.0


@dataclass
class Routine:
    legs: list[_Compiled]
    period_s: float


def compile_routine(legs: list[Leg]) -> Routine:
    compiled: list[_Compiled] = []
    t = 0.0
    for leg in legs:
        if isinstance(leg, Drive):
            cumulative = [0.0]
            for i in range(1, len(leg.path)):
                cumulative.append(cumulative[-1] + metres(leg.path[i - 1], leg.path[i]))
            duration = cumulative[-1] / (leg.speed_kmh / 3.6)
            compiled.append(_Compiled(leg, t, duration, "travelling", cumulative))
        else:
            duration = leg.seconds
            compiled.append(_Compiled(leg, t, duration, leg.state))
        t += duration
    # A stay keeps the heading of the drive before it (cyclically).
    for i, c in enumerate(compiled):
        if not isinstance(c.leg, Stay):
            continue
        for k in range(1, len(compiled) + 1):
            prev = compiled[(i - k) % len(compiled)].leg
            if isinstance(prev, Drive):
                c.heading = bearing(prev.path[-2], prev.path[-1])
                break
    return Routine(compiled, t)


@dataclass(frozen=True)
class Kinematics:
    point: Point
    heading: float
    speed_kmh: float
    state: str
    in_state_s: float


def _motion_at(at: Point, heading: float, motion: Motion | None, s: float) -> tuple[Point, float, float]:
    if motion is None:
        return at, heading, 0.0
    phase = 2 * math.pi * s / motion.cycle_s
    if motion.type == "dig":
        # Tracks stay put; the upper structure slews between the face and the truck.
        return at, (heading + motion.swing_deg * math.sin(phase) + 360) % 360, 0.0
    along = motion.length_m / 2 * math.sin(phase)
    rad = math.radians(heading)
    speed = motion.length_m / 2 * abs(math.cos(phase)) * 2 * math.pi / motion.cycle_s
    return offset(at, along * math.sin(rad), along * math.cos(rad)), heading, round(speed * 3.6 * 10) / 10


def kinematics(routine: Routine, local_s: float) -> Kinematics:
    legs = routine.legs
    index = next((i for i, c in enumerate(legs) if local_s < c.start_s + c.duration_s), len(legs) - 1)
    current = legs[index]
    into = local_s - current.start_s
    in_state = into
    for k in range(1, len(legs)):
        prev = legs[(index - k) % len(legs)]
        if prev.state != current.state:
            break
        in_state += prev.duration_s
    leg = current.leg
    if isinstance(leg, Drive):
        travelled = into * (leg.speed_kmh / 3.6)
        seg = next((i for i, c in enumerate(current.cumulative) if c > travelled), 0) - 1
        if seg < 0:
            seg = len(leg.path) - 2
        a, b = leg.path[seg], leg.path[seg + 1]
        seg_start = current.cumulative[seg]
        seg_len = current.cumulative[seg + 1] - seg_start
        f = min(1.0, (travelled - seg_start) / seg_len) if seg_len > 0 else 1.0
        return Kinematics(lerp(a, b, f), bearing(a, b), leg.speed_kmh, "travelling", in_state)
    point, heading, speed = _motion_at(leg.at, current.heading, leg.motion, into)
    return Kinematics(point, heading, speed, current.state, in_state)


# --- the Riverbed fleet ------------------------------------------------------------------------------


@dataclass(frozen=True)
class SimVehicle:
    equipment_id: str
    operator_name: str
    routine: Routine
    phase_s: float
    silent: bool = False


def riverbed_fleet() -> list[SimVehicle]:
    """The six Riverbed machines and their routines (same phases as the mock simulator)."""
    return [
        SimVehicle("eq_ex01", "Tinashe Dube", compile_routine(excavator_routine()), 3300),
        SimVehicle("eq_fl01", "Tafadzwa Chirwa", compile_routine(loader_routine()), 200),
        SimVehicle("eq_tt01", "Kudakwashe Marufu", compile_routine(pit_haul_routine()), 170),
        SimVehicle("eq_tt02", "Rumbidzai Nyathi", compile_routine(stockpile_shuttle_routine()), 140),
        SimVehicle("eq_ex02", "Tapiwa Mlambo", compile_routine(south_pit_routine()), 900),
        SimVehicle("eq_tt03", "Nomsa Ndlovu", compile_routine([Stay(SILENT_TRACKER_AT, 3600, "idle")]), 0, silent=True),
    ]


@dataclass(frozen=True)
class Fix:
    lat: float
    lon: float
    heading_deg: float
    speed_kmh: float
    state: str
    state_since: datetime
    ts: datetime


def fix_at(vehicle: SimVehicle, ts: datetime) -> Fix:
    """Where the simulated vehicle is at `ts` (deterministic)."""
    seconds = ts.timestamp()
    local = (seconds + vehicle.phase_s) % vehicle.routine.period_s
    k = kinematics(vehicle.routine, local)
    return Fix(
        lat=round6(k.point.lat),
        lon=round6(k.point.lon),
        heading_deg=round(k.heading * 10) / 10 % 360,
        speed_kmh=round(k.speed_kmh * 10) / 10,
        state=k.state,
        state_since=(ts - timedelta(seconds=k.in_state_s)).astimezone(UTC),
        ts=ts,
    )
