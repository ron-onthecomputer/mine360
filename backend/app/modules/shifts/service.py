"""Shifts, attendance and clock events (mock: handlers/shifts.ts, helpers.ts attendanceView)."""

from __future__ import annotations

import datetime as dt
from collections.abc import Sequence
from datetime import datetime, timedelta

from sqlalchemy import Select, and_, exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date, local_day_bounds, local_hhmm, local_time
from app.core.errors import FieldError, Problem, not_found
from app.core.geo import SITE_RADIUS_KM, centroid, distance_km
from app.core.ids import new_id
from app.core.pagination import PageParams, paginate
from app.core.scope import assert_section, can_see_section
from app.modules.identity.models import Section, User, UserSection
from app.modules.shifts.models import AttendanceRecord, ClockEvent, Shift, ShiftSectionHours
from app.modules.shifts.schemas import (
    AttendanceOut,
    ClockEventOut,
    CreateClockEventRequest,
    CreateShiftRequest,
    OnDutyRow,
    OnDutyStatus,
    PersonRef,
    SectionHours,
    SectionTarget,
    SetShiftTargetsRequest,
    ShiftOut,
    StartShiftRequest,
    UpdateAttendanceRequest,
)
from app.modules.site.models import Geofence

# --- shifts ----------------------------------------------------------------------------------


# ADD-10: the usual two 12-hour shifts of a mine. A night shift belongs to the date it starts.
SHIFT_HOURS: dict[str, tuple[str, str]] = {"day": ("06:00", "18:00"), "night": ("18:00", "06:00")}
# ADD-16: clocking in later than this after the shift start counts as late.
LATE_GRACE = timedelta(minutes=10)


def shift_bounds(day: dt.date, kind: str) -> tuple[datetime, datetime]:
    start, end = SHIFT_HOURS[kind]
    end_day = day + timedelta(days=1) if end <= start else day
    return local_time(day, start), local_time(end_day, end)


def shift_id_for(day: dt.date, kind: str) -> str:
    """Readable ids, as the demo seed: shf_2026_11_28 (day) and shf_2026_11_28_night."""
    base = f"shf_{day.isoformat().replace('-', '_')}"
    return base if kind == "day" else f"{base}_night"


async def current_shift(session: AsyncSession, site_id: str, now: datetime) -> Shift | None:
    """The shift running now; else today's day shift; else any shift dated today.
    #40: a shift a supervisor started and has not ended runs, whatever its planned hours."""
    started = (
        await session.execute(
            select(Shift)
            .join(ShiftSectionHours, ShiftSectionHours.shift_id == Shift.id)
            .where(
                Shift.site_id == site_id,
                ShiftSectionHours.started_at <= now,
                ShiftSectionHours.ended_at.is_(None),
            )
            .order_by(ShiftSectionHours.started_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if started is not None:
        return started
    running = (
        await session.execute(
            select(Shift)
            .where(Shift.site_id == site_id, Shift.starts_at <= now, Shift.ends_at > now)
            .order_by(Shift.starts_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if running is not None:
        return running
    return await shift_on(session, site_id, local_date(now))


async def shift_on(session: AsyncSession, site_id: str, day: dt.date) -> Shift | None:
    """A date's shift for day-based views: the day shift first."""
    return (
        await session.execute(
            select(Shift).where(Shift.site_id == site_id, Shift.date == day).order_by(Shift.kind).limit(1)
        )
    ).scalar_one_or_none()


async def section_hours(session: AsyncSession, shift_id: str) -> dict[str, ShiftSectionHours]:
    rows = (await session.execute(select(ShiftSectionHours).where(ShiftSectionHours.shift_id == shift_id))).scalars()
    return {r.section_id: r for r in rows}


async def section_start(session: AsyncSession, shift: Shift, section_id: str | None) -> datetime:
    """#40: lateness counts from the section's actual start, else from the planned start."""
    if section_id is not None:
        row = await session.get(ShiftSectionHours, (shift.id, section_id))
        if row is not None and row.started_at is not None:
            return row.started_at
    return shift.starts_at


async def shift_out(session: AsyncSession, shift: Shift) -> ShiftOut:
    return shift_view(shift, list((await section_hours(session, shift.id)).values()))


def shift_view(shift: Shift, hours: Sequence[ShiftSectionHours] = ()) -> ShiftOut:
    return ShiftOut(
        id=shift.id,
        date=shift.date,
        kind=shift.kind,
        starts_at=shift.starts_at,
        ends_at=shift.ends_at,
        site_id=shift.site_id,
        section_ids=list(shift.section_ids),
        target_t=shift.target_t,
        section_targets=[SectionTarget.model_validate(t) for t in shift.section_targets or []],
        targets_set_by_name=shift.targets_set_by_name,
        targets_set_at=shift.targets_set_at,
        notes=shift.notes,
        planned_by_name=shift.planned_by_name,
        section_hours=[
            SectionHours(
                section_id=h.section_id,
                started_at=h.started_at,
                started_by_name=h.started_by_name,
                ended_at=h.ended_at,
                ended_by_name=h.ended_by_name,
            )
            for h in sorted(hours, key=lambda h: h.section_id)
        ],
    )


async def find_shift(session: AsyncSession, user: AuthUser, shift_id: str) -> Shift:
    shift = await session.get(Shift, shift_id)
    if shift is None or shift.site_id != user.site_id:
        raise not_found("Shift")
    return shift


async def list_shifts(
    session: AsyncSession, user: AuthUser, params: PageParams, *, date_from: dt.date | None, date_to: dt.date | None
) -> tuple[list[ShiftOut], str | None]:
    statement = select(Shift).where(Shift.site_id == user.site_id)
    if date_from is not None:
        statement = statement.where(Shift.date >= date_from)
    if date_to is not None:
        statement = statement.where(Shift.date < date_to)
    rows, cursor = await paginate(session, statement, sort=Shift.starts_at, id_column=Shift.id, params=params)
    return [await shift_out(session, s) for s in rows], cursor


async def create_shift(
    session: AsyncSession, user: AuthUser, body: CreateShiftRequest, *, now: datetime, app: str | None
) -> ShiftOut:
    known = set((await session.execute(select(Section.id).where(Section.site_id == user.site_id))).scalars().all())
    errors = [
        FieldError(field=f"section_ids[{i}]", message="No such section")
        for i, section_id in enumerate(body.section_ids)
        if section_id not in known
    ]
    if errors:
        raise Problem("VALIDATION_ERROR", "Unknown section.", errors)
    # ADD-15: a supervisor plans only their own sections (403 SECTION_FORBIDDEN otherwise).
    for section_id in body.section_ids:
        assert_section(user, section_id)
    starts_at, ends_at = shift_bounds(body.date, body.kind)
    # #40: no fixed hours: the supervisor's planned start and finish, within the shift's date.
    if body.starts_at is not None or body.ends_at is not None:
        day_start, day_end = local_day_bounds(body.date)
        starts_at = body.starts_at or starts_at
        ends_at = body.ends_at or ends_at
        if not (day_start <= starts_at < day_end):
            raise Problem(
                "VALIDATION_ERROR", "Start on the shift's date.", [("starts_at", "Must start on the shift's date")]
            )
        if ends_at <= starts_at:
            raise Problem(
                "VALIDATION_ERROR", "Finish after the start.", [("ends_at", "Finish must be after the start")]
            )
        if ends_at - starts_at > timedelta(hours=24):
            raise Problem(
                "VALIDATION_ERROR", "A shift lasts at most 24 h.", [("ends_at", "At most 24 h after the start")]
            )
    if ends_at <= now:
        raise Problem(
            "VALIDATION_ERROR", "That shift has already ended.", [("date", "Cannot plan a shift that has ended")]
        )
    wanted = list(dict.fromkeys(body.section_ids))
    shift = (
        await session.execute(
            select(Shift)
            .where(Shift.site_id == user.site_id, Shift.date == body.date, Shift.kind == body.kind)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if shift is not None:
        # Another supervisor already planned this shift: add these sections to it.
        added = [s for s in wanted if s not in shift.section_ids]
        if not added:
            raise Problem("VALIDATION_ERROR", "This shift is already planned.", [("date", "Already planned")])
        shift.section_ids = [*shift.section_ids, *added]
        if body.notes:
            shift.notes = f"{shift.notes}\n{body.notes}" if shift.notes else body.notes
    else:
        shift = Shift(
            id=shift_id_for(body.date, body.kind),
            tenant_id=user.tenant_id,
            site_id=user.site_id,
            date=body.date,
            kind=body.kind,
            starts_at=starts_at,
            ends_at=ends_at,
            section_ids=wanted,
            target_t=None,
            section_targets=[],
            notes=body.notes,
            planned_by_id=user.id,
            planned_by_name=user.name,
            created_at=now,
        )
        session.add(shift)
    await session.flush()
    view = await shift_out(session, shift)
    record_audit(
        session, at=now, action="shift.plan", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="shift", target_id=shift.id, after=view.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return view


async def set_targets(
    session: AsyncSession, user: AuthUser, shift_id: str, body: SetShiftTargetsRequest, *, now: datetime,
    app: str | None,
) -> ShiftOut:  # fmt: skip
    """ADD-17: the Project Manager's targets; each change is kept in the audit log."""
    shift = await find_shift(session, user, shift_id)
    if shift.ends_at <= now:
        raise Problem("SEQUENCE_VIOLATION", "This shift has ended; its targets can no longer change.")
    errors = [
        FieldError(field=f"section_targets[{i}].section_id", message="Not a section of this shift")
        for i, t in enumerate(body.section_targets)
        if t.section_id not in shift.section_ids
    ]
    seen: set[str] = set()
    for i, t in enumerate(body.section_targets):
        if t.section_id in seen:
            errors.append(FieldError(field=f"section_targets[{i}].section_id", message="Listed twice"))
        seen.add(t.section_id)
    if errors:
        raise Problem("VALIDATION_ERROR", "Check the section targets.", errors)
    before = {"target_t": shift.target_t, "section_targets": shift.section_targets}
    shift.target_t = body.target_t
    shift.section_targets = [t.model_dump() for t in body.section_targets]
    shift.targets_set_by_name = user.name
    shift.targets_set_at = now
    record_audit(
        session, at=now, action="shift.targets", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="shift", target_id=shift.id, before=before,
        after={"target_t": shift.target_t, "section_targets": shift.section_targets},
    )  # fmt: skip
    await session.flush()
    return await shift_out(session, shift)


async def start_section(
    session: AsyncSession, user: AuthUser, shift_id: str, body: StartShiftRequest, *, now: datetime, app: str | None
) -> ShiftOut:
    """#40: the supervisor records when the section's shift actually started (once)."""
    shift = await find_shift(session, user, shift_id)
    if body.section_id not in shift.section_ids:
        raise Problem("VALIDATION_ERROR", "Not a section of this shift.", [("section_id", "Not in this shift")])
    assert_section(user, body.section_id)
    if body.started_at > now + timedelta(minutes=5):
        raise Problem("VALIDATION_ERROR", "That time is in the future.", [("started_at", "Cannot be in the future")])
    if body.started_at < shift.starts_at - timedelta(hours=12):
        raise Problem(
            "VALIDATION_ERROR", "Too early for this shift.", [("started_at", "More than 12 h before the planned start")]
        )
    row = await session.get(ShiftSectionHours, (shift.id, body.section_id), with_for_update=True)
    if row is not None and row.started_at is not None:
        raise Problem(
            "SEQUENCE_VIOLATION",
            f"{row.started_by_name} already started this shift at {local_hhmm(row.started_at)}.",
            [("started_at", "Already started")],
        )
    if row is None:
        row = ShiftSectionHours(shift_id=shift.id, section_id=body.section_id)
        session.add(row)
    row.started_at = body.started_at
    row.started_by_name = user.name
    record_audit(
        session, at=now, action="shift.start", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="shift", target_id=shift.id,
        after={"section_id": body.section_id, "started_at": body.started_at.isoformat()},
    )  # fmt: skip
    await session.flush()
    return await shift_out(session, shift)


async def on_duty(session: AsyncSession, user: AuthUser, shift_id: str, *, now: datetime) -> list[OnDutyRow]:
    """ADD-16: who is working, late, not in yet or finished in this shift. The supervisor's mark
    (absent, leave) wins over the clock; lateness is measured from the shift start."""
    shift = await find_shift(session, user, shift_id)
    workers = (await session.execute(_crew_statement(shift, user).order_by(User.name))).scalars().all()
    ids = [w.id for w in workers]
    records = {
        r.employee_id: r
        for r in (
            await session.execute(
                select(AttendanceRecord).where(
                    AttendanceRecord.shift_id == shift.id, AttendanceRecord.employee_id.in_(ids)
                )
            )
        ).scalars()
    }
    events = (
        (
            await session.execute(
                select(ClockEvent)
                .where(
                    ClockEvent.employee_id.in_(ids),
                    ClockEvent.occurred_at >= shift.starts_at - timedelta(hours=2),
                    ClockEvent.occurred_at < shift.ends_at + timedelta(hours=2),
                )
                .order_by(ClockEvent.occurred_at, ClockEvent.id)  # ids (UUIDv7) break ties in time
            )
        )
        .scalars()
        .all()
    )
    sections = {
        uid: sid
        for uid, sid in await session.execute(
            select(UserSection.user_id, UserSection.section_id).where(
                UserSection.user_id.in_(ids), UserSection.section_id.in_(shift.section_ids)
            )
        )
    }
    hours = await section_hours(session, shift.id)
    rows: list[OnDutyRow] = []
    for worker in workers:
        section_hours_row = hours.get(sections.get(worker.id) or "")
        # #40: lateness counts from the section's actual start when recorded.
        starts_at = (
            section_hours_row.started_at
            if section_hours_row is not None and section_hours_row.started_at is not None
            else shift.starts_at
        )
        mine = [e for e in events if e.employee_id == worker.id]
        clock_in = next((e for e in mine if e.kind == "in"), None)
        # Finished only when the latest event is a clock-out (clocking in again resumes the shift).
        clock_out = mine[-1] if mine and mine[-1].kind == "out" else None
        late_by = None
        if clock_in is not None and clock_in.occurred_at > starts_at + LATE_GRACE:
            late_by = int((clock_in.occurred_at - starts_at).total_seconds() // 60)
        record = records.get(worker.id)
        status: OnDutyStatus
        if record is not None and record.status in ("absent", "leave"):
            status = "absent" if record.status == "absent" else "leave"
        elif clock_out is not None:
            status = "finished"
        elif clock_in is not None:
            status = "working"  # how late they came in is late_by_min
        elif starts_at + LATE_GRACE < now < shift.ends_at:
            status = "late"  # the shift started and they are not in yet
        else:
            status = "not_clocked_in"
        rows.append(
            OnDutyRow(
                employee=PersonRef(id=worker.id, name=worker.name), section_id=sections.get(worker.id),
                job=worker.job, status=status,
                clock_in_at=clock_in.occurred_at if clock_in else None,
                clock_out_at=clock_out.occurred_at if clock_out else None, late_by_min=late_by,
            )
        )  # fmt: skip
    return rows


# --- clock events ------------------------------------------------------------------------------


def clock_view(event: ClockEvent) -> ClockEventOut:
    return ClockEventOut(
        id=event.id,
        employee_id=event.employee_id,
        kind=event.kind,
        occurred_at=event.occurred_at,
        recorded_at=event.recorded_at,
        lat=event.lat,
        lon=event.lon,
        accuracy_m=event.accuracy_m,
        inside_site=event.inside_site,
        method=event.method,
    )


async def inside_site(session: AsyncSession, site_id: str, lat: float, lon: float) -> bool:
    """Within SITE_RADIUS_KM of base camp (the mock's site boundary)."""
    camp = (
        await session.execute(
            select(Geofence).where(Geofence.site_id == site_id, Geofence.kind == "base_camp").limit(1)
        )
    ).scalar_one_or_none()
    if camp is None:
        return False
    camp_lat, camp_lon = centroid(camp.geojson)
    return distance_km(camp_lat, camp_lon, lat, lon) <= SITE_RADIUS_KM


async def create_clock_event(
    session: AsyncSession, user: AuthUser, body: CreateClockEventRequest, *, now: datetime, app: str | None
) -> ClockEventOut:
    day_start, day_end = local_day_bounds(local_date(now))
    last = (
        await session.execute(
            select(ClockEvent)
            .where(
                ClockEvent.employee_id == user.id,
                ClockEvent.occurred_at >= day_start,
                ClockEvent.occurred_at < day_end,
            )
            .order_by(ClockEvent.occurred_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if body.kind == "in" and last is not None and last.kind == "in":
        raise Problem("SEQUENCE_VIOLATION", f"You clocked in at {local_hhmm(last.occurred_at)} already.")
    if body.kind == "out" and (last is None or last.kind != "in"):
        raise Problem("SEQUENCE_VIOLATION", "Clock in before clocking out.")
    event = ClockEvent(
        id=new_id(),
        tenant_id=user.tenant_id,
        site_id=user.site_id,
        employee_id=user.id,
        kind=body.kind,
        occurred_at=now,
        recorded_at=now,
        lat=body.lat,
        lon=body.lon,
        accuracy_m=body.accuracy_m,
        # Outside the boundary is still recorded; the supervisor sees the mismatch.
        inside_site=await inside_site(session, user.site_id, body.lat, body.lon),
        method="app",
    )
    session.add(event)
    if body.kind == "in":
        await _mark_from_clock_in(session, user, now)
    record_audit(
        session, at=now, action=f"clock.{body.kind}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="clock_event", target_id=event.id,
    )  # fmt: skip
    await session.flush()
    return clock_view(event)


async def _mark_from_clock_in(session: AsyncSession, user: AuthUser, now: datetime) -> None:
    """ADD-16: clocking in during a shift records attendance as present, or late after the grace
    period, unless the supervisor already marked it. The supervisor can still change it."""
    shift = await current_shift(session, user.site_id, now)
    if shift is None or not (shift.starts_at - timedelta(hours=2) <= now < shift.ends_at):
        return
    section = await _first_section(session, user.id)
    if section not in shift.section_ids:
        return
    if await session.get(AttendanceRecord, (shift.id, user.id)) is not None:
        return
    starts_at = await section_start(session, shift, section)
    late = now > starts_at + LATE_GRACE
    minutes = int((now - starts_at).total_seconds() // 60)
    session.add(
        AttendanceRecord(
            shift_id=shift.id, employee_id=user.id, status="late" if late else "present",
            reason=f"Clocked in {minutes} min after the {local_hhmm(starts_at)} start" if late else None,
            marked_by_id=None, marked_by_name="System (clock-in)", marked_at=now,
        )
    )  # fmt: skip


async def _first_section(session: AsyncSession, user_id: str) -> str | None:
    return await session.scalar(
        select(UserSection.section_id).where(UserSection.user_id == user_id).order_by(UserSection.section_id).limit(1)
    )


async def _find_worker(session: AsyncSession, user: AuthUser, employee_id: str) -> User:
    worker = await session.get(User, employee_id)
    if worker is None or worker.site_id != user.site_id:
        raise not_found("Employee")
    return worker


async def list_clock_events(
    session: AsyncSession,
    user: AuthUser,
    params: PageParams,
    *,
    employee_id: str | None,
    occurred_from: datetime | None,
    occurred_to: datetime | None,
) -> tuple[list[ClockEventOut], str | None]:
    statement = select(ClockEvent).where(ClockEvent.site_id == user.site_id)
    if not user.has("attendance.view"):
        if employee_id and employee_id != user.id:
            raise Problem("FORBIDDEN", "You can only see your own clock events.")
        statement = statement.where(ClockEvent.employee_id == user.id)
    elif employee_id:
        worker = await _find_worker(session, user, employee_id)
        if worker.id != user.id:
            assert_section(user, await _first_section(session, worker.id))
        statement = statement.where(ClockEvent.employee_id == worker.id)
    elif not user.site_wide:
        statement = statement.where(
            exists().where(
                and_(UserSection.user_id == ClockEvent.employee_id, UserSection.section_id.in_(user.section_ids))
            )
        )
    if occurred_from is not None:
        statement = statement.where(ClockEvent.occurred_at >= occurred_from)
    if occurred_to is not None:
        statement = statement.where(ClockEvent.occurred_at < occurred_to)
    rows, cursor = await paginate(
        session, statement, sort=ClockEvent.occurred_at, id_column=ClockEvent.id, params=params
    )
    return [clock_view(e) for e in rows], cursor


# --- attendance --------------------------------------------------------------------------------


def _mismatch(status: str | None, clock_in: ClockEvent | None) -> str | None:
    """Self clock-in and the supervisor's mark are separate facts; explain when they disagree."""
    outside = clock_in is not None and not clock_in.inside_site
    if status is None:
        return "Clock-in was outside the site boundary" if outside else None
    if status in ("present", "late") and clock_in is None:
        return "Marked present but no clock-in recorded"
    if status == "absent" and clock_in is not None:
        return "Marked absent but clocked in"
    return "Clock-in was outside the site boundary" if outside else None


async def _first_clock_ins(session: AsyncSession, shift: Shift, employee_ids: Sequence[str]) -> dict[str, ClockEvent]:
    if not employee_ids:
        return {}
    start, end = local_day_bounds(shift.date)
    rows = (
        await session.execute(
            select(ClockEvent)
            .where(
                ClockEvent.employee_id.in_(employee_ids),
                ClockEvent.kind == "in",
                ClockEvent.occurred_at >= start,
                ClockEvent.occurred_at < end,
            )
            .order_by(ClockEvent.occurred_at.asc())
        )
    ).scalars()
    first: dict[str, ClockEvent] = {}
    for event in rows:
        first.setdefault(event.employee_id, event)
    return first


def attendance_view(
    shift: Shift, worker: User, record: AttendanceRecord | None, clock_in: ClockEvent | None
) -> AttendanceOut:
    status = record.status if record else None
    return AttendanceOut(
        employee=PersonRef(id=worker.id, name=worker.name),
        shift_id=shift.id,
        status=status,
        reason=record.reason if record else None,
        marked_by_name=record.marked_by_name if record else None,
        marked_at=record.marked_at if record else None,
        clock_in=clock_view(clock_in) if clock_in else None,
        mismatch=_mismatch(status, clock_in),
    )


def _crew_statement(shift: Shift, user: AuthUser) -> Select[User]:
    sections = [s for s in shift.section_ids if can_see_section(user, s)]
    return select(User).where(
        User.site_id == shift.site_id,
        User.role == "employee",
        User.deleted_at.is_(None),
        exists().where(and_(UserSection.user_id == User.id, UserSection.section_id.in_(sections))),
    )


async def list_attendance(
    session: AsyncSession, user: AuthUser, shift_id: str, params: PageParams
) -> tuple[list[AttendanceOut], str | None]:
    """Every employee of the shift's sections the user may see, marked or not (CONTRACT-PROPOSAL)."""
    shift = await find_shift(session, user, shift_id)
    workers, cursor = await paginate(
        session, _crew_statement(shift, user), sort=User.name, id_column=User.id, params=params, descending=False
    )
    ids = [w.id for w in workers]
    records = {
        r.employee_id: r
        for r in (
            await session.execute(
                select(AttendanceRecord).where(
                    AttendanceRecord.shift_id == shift.id, AttendanceRecord.employee_id.in_(ids)
                )
            )
        ).scalars()
    }
    clock_ins = await _first_clock_ins(session, shift, ids)
    return [attendance_view(shift, w, records.get(w.id), clock_ins.get(w.id)) for w in workers], cursor


async def mark_attendance(
    session: AsyncSession,
    user: AuthUser,
    shift_id: str,
    employee_id: str,
    body: UpdateAttendanceRequest,
    *,
    now: datetime,
    app: str | None,
) -> AttendanceOut:
    shift = await find_shift(session, user, shift_id)
    worker = await _find_worker(session, user, employee_id)
    # A supervisor can only mark their own sections (403 SECTION_FORBIDDEN otherwise).
    assert_section(user, await _first_section(session, worker.id))
    reason = (body.reason or "").strip() or None
    if body.status != "present" and reason is None:
        raise Problem("VALIDATION_ERROR", "Give a reason.", [("reason", "A reason is required")])

    record = await session.get(AttendanceRecord, (shift.id, worker.id), with_for_update=True)
    before = {"status": record.status, "reason": record.reason} if record else None
    if record is None:
        record = AttendanceRecord(shift_id=shift.id, employee_id=worker.id)
        session.add(record)
    record.status = body.status
    record.reason = reason
    record.marked_by_id = user.id
    record.marked_by_name = user.name
    record.marked_at = now
    record_audit(
        session, at=now, action="attendance.mark", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="attendance", target_id=f"{shift.id}:{worker.id}", before=before,
        after={"status": body.status, "reason": reason},
    )  # fmt: skip
    await session.flush()
    clock_in = (await _first_clock_ins(session, shift, [worker.id])).get(worker.id)
    return attendance_view(shift, worker, record, clock_in)
