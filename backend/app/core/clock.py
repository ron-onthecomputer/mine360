"""The single source of "now" (backend/CLAUDE.md §3).

Services take a Clock instead of calling datetime.now(), so tests and the demo seed can pin time.
All datetimes are timezone-aware UTC; display-day logic uses the site timezone (Africa/Harare).
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Protocol
from zoneinfo import ZoneInfo

HARARE = ZoneInfo("Africa/Harare")


class Clock(Protocol):
    def now(self) -> datetime:
        """The current time, timezone-aware, in UTC."""
        ...


class SystemClock:
    def now(self) -> datetime:
        return datetime.now(UTC)


class FixedClock:
    """A clock that only moves when told to. Used by tests and scripted demos."""

    def __init__(self, at: datetime) -> None:
        self._now = ensure_utc(at)

    def now(self) -> datetime:
        return self._now

    def set(self, at: datetime) -> None:
        self._now = ensure_utc(at)

    def advance(self, delta: timedelta) -> None:
        self._now = self._now + delta


def ensure_utc(value: datetime) -> datetime:
    """Rejects naive datetimes and converts aware ones to UTC."""
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("Naive datetimes are not allowed; every time must carry a timezone")
    return value.astimezone(UTC)


def to_iso_utc(value: datetime) -> str:
    """ISO 8601 in UTC with a trailing Z, e.g. 2026-11-28T05:00:00Z (the wire format, A4)."""
    utc = ensure_utc(value)
    text = utc.isoformat(timespec="milliseconds" if utc.microsecond else "seconds")
    return text.replace("+00:00", "Z")


def local_date(value: datetime, tz: ZoneInfo = HARARE) -> date:
    """The calendar day of an instant at the site (shift dates, "today")."""
    return ensure_utc(value).astimezone(tz).date()


def local_time(day: date, hhmm: str, seconds: int = 0, tz: ZoneInfo = HARARE) -> datetime:
    """The UTC instant of a wall-clock time at the site, e.g. local_time(today, "07:00")."""
    hours, minutes = (int(part) for part in hhmm.split(":"))
    wall = datetime(day.year, day.month, day.day, hours, minutes, seconds, tzinfo=tz)
    return wall.astimezone(UTC)


def local_hhmm(value: datetime, tz: ZoneInfo = HARARE) -> str:
    """'07:18' — the site's wall-clock time, for messages."""
    return ensure_utc(value).astimezone(tz).strftime("%H:%M")


def local_day_bounds(day: date, tz: ZoneInfo = HARARE) -> tuple[datetime, datetime]:
    """The half-open UTC interval [start, end) covering one local calendar day."""
    start = datetime.combine(day, datetime.min.time(), tzinfo=tz)
    end = datetime.combine(day + timedelta(days=1), datetime.min.time(), tzinfo=tz)
    return start.astimezone(UTC), end.astimezone(UTC)
