"""Crew list (#24), crew tasks (#41) and the checklist view (ADD-18); mock: handlers/crew.ts.

The crew list joins two sources and keeps them apart: an operator's machine comes from the release
(and their tick from the assignment confirmation), everyone else's machine or job from the crew list.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import and_, exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_hhmm
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.scope import assert_section
from app.modules.crew.models import CrewAssignment, CrewListConfirmation, CrewTask
from app.modules.crew.schemas import (
    AssignCrewRequest,
    ChecklistRow,
    ConfirmCrewListRequest,
    CreateCrewTaskRequest,
    CrewList,
    CrewRow,
    CrewTaskOut,
)
from app.modules.deployments.models import ACTIVE_STATUSES, Deployment
from app.modules.deployments.schemas import EquipmentRef
from app.modules.equipment.models import Equipment
from app.modules.field.models import AssignmentConfirmation, Checklist
from app.modules.field.schemas import CrewAssignmentOut
from app.modules.field.service import checklist_view
from app.modules.identity.models import User, UserSection
from app.modules.notifications.service import notify
from app.modules.shifts.models import AttendanceRecord, Shift
from app.modules.shifts.schemas import PersonRef
from app.modules.shifts.service import find_shift

START_LABELS = {
    "fit_for_work": "Fit for work",
    "machine_walkaround": "Machine walk-around",
    "area_safe": "Work area safe",
    "know_emergency": "Knows the emergency stop and assembly point",
}
END_LABELS = {
    "machine_parked": "Machine parked safely",
    "defects_reported": "Defects reported",
    "area_left_safe": "Work area left safe",
}


async def _shift_section(session: AsyncSession, user: AuthUser, shift_id: str, section_id: str) -> Shift:
    shift = await find_shift(session, user, shift_id)
    if section_id not in shift.section_ids:
        raise Problem("VALIDATION_ERROR", "Not a section of this shift.", [("section_id", "Not in this shift")])
    assert_section(user, section_id)
    return shift


async def _crew(session: AsyncSession, site_id: str, section_id: str) -> Sequence[User]:
    return (
        (
            await session.execute(
                select(User)
                .where(
                    User.site_id == site_id,
                    User.role == "employee",
                    User.deleted_at.is_(None),
                    exists().where(and_(UserSection.user_id == User.id, UserSection.section_id == section_id)),
                )
                .order_by(User.name)
            )
        )
        .scalars()
        .all()
    )


async def _released(session: AsyncSession, shift_id: str, section_id: str | None = None) -> list[Deployment]:
    statement = select(Deployment).where(Deployment.shift_id == shift_id, Deployment.status != "cancelled")
    if section_id is not None:
        statement = statement.where(Deployment.section_id == section_id)
    return list((await session.execute(statement.order_by(Deployment.planned_start_at))).scalars())


def assignment_view(row: CrewAssignment) -> CrewAssignmentOut:
    return CrewAssignmentOut(
        source="crew_list",
        equipment=EquipmentRef(id=row.equipment_id, code=row.equipment_code or "")
        if row.equipment_id is not None
        else None,
        task=row.task,
        deployment_id=None,
        assigned_by_name=row.assigned_by_name,
        assigned_at=row.assigned_at,
        confirmed_at=row.confirmed_at,
    )


async def crew_list(session: AsyncSession, user: AuthUser, shift_id: str, section_id: str) -> CrewList:
    shift = await _shift_section(session, user, shift_id, section_id)
    workers = await _crew(session, shift.site_id, section_id)
    ids = [w.id for w in workers]
    marks = {
        r.employee_id: r.status
        for r in (
            await session.execute(
                select(AttendanceRecord).where(
                    AttendanceRecord.shift_id == shift.id, AttendanceRecord.employee_id.in_(ids)
                )
            )
        ).scalars()
    }
    released = {d.operator_id: d for d in await _released(session, shift.id, section_id)}
    confirmations = {
        c.deployment_id: c
        for c in (
            await session.execute(
                select(AssignmentConfirmation).where(
                    AssignmentConfirmation.deployment_id.in_([d.id for d in released.values()])
                )
            )
        ).scalars()
    }
    assigned = {
        a.employee_id: a
        for a in (
            await session.execute(
                select(CrewAssignment).where(CrewAssignment.shift_id == shift.id, CrewAssignment.employee_id.in_(ids))
            )
        ).scalars()
    }
    rows: list[CrewRow] = []
    for worker in workers:
        deployment = released.get(worker.id)
        assignment: CrewAssignmentOut | None = None
        if deployment is not None:
            confirmation = confirmations.get(deployment.id)
            assignment = CrewAssignmentOut(
                source="release",
                equipment=EquipmentRef(id=deployment.primary_equipment_id, code=deployment.primary_equipment_code),
                task="Operator", deployment_id=deployment.id, assigned_by_name="Release",
                assigned_at=deployment.created_at, confirmed_at=confirmation.confirmed_at if confirmation else None,
            )  # fmt: skip
        elif worker.id in assigned:
            assignment = assignment_view(assigned[worker.id])
        rows.append(
            CrewRow(
                employee=PersonRef(id=worker.id, name=worker.name), job=worker.job,
                attendance_status=marks.get(worker.id), assignment=assignment,
            )
        )  # fmt: skip
    confirmed = await session.get(CrewListConfirmation, (shift.id, section_id))
    return CrewList(
        shift_id=shift.id,
        section_id=section_id,
        confirmed_at=confirmed.confirmed_at if confirmed else None,
        confirmed_by_name=confirmed.confirmed_by_name if confirmed else None,
        items=rows,
    )


async def assign(
    session: AsyncSession, user: AuthUser, shift_id: str, employee_id: str, body: AssignCrewRequest, *,
    now: datetime, app: str | None,
) -> CrewList:  # fmt: skip
    """#24: give a worker a machine or a job. Changing the list asks the supervisor to confirm again."""
    shift = await _shift_section(session, user, shift_id, body.section_id)
    worker = next((w for w in await _crew(session, shift.site_id, body.section_id) if w.id == employee_id), None)
    if worker is None:
        raise not_found("Employee")
    task = (body.task or "").strip() or None
    if body.equipment_id is None and task is None:
        raise Problem("VALIDATION_ERROR", "Give a machine or a job.", [("task", "Give a machine or a job")])
    released = await _released(session, shift.id)
    operating = next((d for d in released if d.operator_id == worker.id and d.status in ACTIVE_STATUSES), None)
    if operating is not None:
        raise Problem(
            "SEQUENCE_VIOLATION",
            f"{worker.name} operates {operating.primary_equipment_code} from the release; change it there.",
        )
    machine: Equipment | None = None
    if body.equipment_id is not None:
        machine = await session.get(Equipment, body.equipment_id)
        if machine is None or machine.site_id != user.site_id:
            raise Problem("VALIDATION_ERROR", "Choose a machine.", [("equipment_id", "Unknown machine")])
        primary = next(
            (d for d in released if d.primary_equipment_id == machine.id and d.status in ACTIVE_STATUSES), None
        )
        if primary is not None:
            raise Problem(
                "VALIDATION_ERROR", "That machine has its operator.",
                [("equipment_id", f"{machine.code} is released with {primary.operator_name}")],
            )  # fmt: skip
        taken = (
            await session.execute(
                select(CrewAssignment).where(
                    CrewAssignment.shift_id == shift.id,
                    CrewAssignment.equipment_id == machine.id,
                    CrewAssignment.employee_id != worker.id,
                )
            )
        ).scalar_one_or_none()
        if taken is not None:
            holder = await session.get(User, taken.employee_id)
            raise Problem(
                "VALIDATION_ERROR", "That machine is taken.",
                [("equipment_id", f"{machine.code} is already given to {holder.name if holder else 'someone'}")],
            )  # fmt: skip
    row = await session.get(CrewAssignment, (shift.id, worker.id), with_for_update=True)
    before = {"equipment_code": row.equipment_code, "task": row.task} if row is not None else None
    if row is None:
        row = CrewAssignment(shift_id=shift.id, employee_id=worker.id)
        session.add(row)
    changed = before is None or before != {"equipment_code": machine.code if machine else None, "task": task}
    row.section_id = body.section_id
    row.equipment_id = machine.id if machine else None
    row.equipment_code = machine.code if machine else None
    row.task = task
    row.assigned_by_name = user.name
    row.assigned_at = now
    if changed:
        row.confirmed_at = None  # the worker confirms the new assignment
        confirmed = await session.get(CrewListConfirmation, (shift.id, body.section_id))
        if confirmed is not None:
            await session.delete(confirmed)
        what = " · ".join(x for x in (machine.code if machine else None, task) if x)
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="crew_assignment", severity="info",
            title=f"Your assignment: {what}", body=f"From {user.name}. Confirm it on Today.", link="/",
            recipient_user_id=worker.id, now=now,
        )  # fmt: skip
    record_audit(
        session, at=now, action="crew.assign", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="shift", target_id=shift.id, before=before,
        after={"employee_id": worker.id, "equipment_code": row.equipment_code, "task": task},
    )  # fmt: skip
    await session.flush()
    return await crew_list(session, user, shift.id, body.section_id)


async def confirm_list(
    session: AsyncSession, user: AuthUser, shift_id: str, body: ConfirmCrewListRequest, *, now: datetime,
    app: str | None,
) -> CrewList:  # fmt: skip
    """#24: every worker marked present or late has a machine or a job before the list is confirmed."""
    current = await crew_list(session, user, shift_id, body.section_id)
    missing = [
        r.employee.name for r in current.items if r.attendance_status in ("present", "late") and r.assignment is None
    ]
    if missing:
        raise Problem("SEQUENCE_VIOLATION", f"Give every present worker a machine or a job: {', '.join(missing)}.")
    if current.confirmed_at is not None:
        return current
    session.add(
        CrewListConfirmation(
            shift_id=shift_id, section_id=body.section_id, confirmed_by_name=user.name, confirmed_at=now
        )
    )
    record_audit(
        session, at=now, action="crew.confirm", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="shift", target_id=shift_id, after={"section_id": body.section_id},
    )  # fmt: skip
    await session.flush()
    return await crew_list(session, user, shift_id, body.section_id)


async def confirm_mine(
    session: AsyncSession, user: AuthUser, shift_id: str, *, now: datetime, app: str | None
) -> CrewAssignmentOut:
    """#24: the worker ticks the machine or job the supervisor gave them."""
    shift = await find_shift(session, user, shift_id)
    row = await session.get(CrewAssignment, (shift.id, user.id), with_for_update=True)
    if row is None:
        raise Problem("SEQUENCE_VIOLATION", "Your manager has not given you an assignment yet.")
    if row.confirmed_at is None:
        row.confirmed_at = now
        record_audit(
            session, at=now, action="crew.assignment.confirm", tenant_id=user.tenant_id, actor_id=user.id,
            actor_name=user.name, app=app, target_type="shift", target_id=shift.id,
        )  # fmt: skip
        await session.flush()
    return assignment_view(row)


async def my_assignment(session: AsyncSession, shift_id: str, user_id: str) -> CrewAssignmentOut | None:
    row = await session.get(CrewAssignment, (shift_id, user_id))
    return assignment_view(row) if row is not None else None


# --- crew tasks (#41) -----------------------------------------------------------------------------


def task_timing(row: CrewTask, now: datetime) -> str:
    """ADD-75: untimed, scheduled, in progress, overdue or done, from the clock."""
    if row.done_at is not None:
        return "done"
    if row.starts_at is None or row.ends_at is None:
        return "untimed"
    if now < row.starts_at:
        return "scheduled"
    return "in_progress" if now < row.ends_at else "overdue"


def task_view(row: CrewTask, now: datetime) -> CrewTaskOut:
    return CrewTaskOut(
        id=row.id, shift_id=row.shift_id, section_id=row.section_id,
        employee=PersonRef(id=row.employee_id, name=row.employee_name or "") if row.employee_id else None,
        title=row.title, location=row.location,
        equipment=EquipmentRef(id=row.equipment_id, code=row.equipment_code or "") if row.equipment_id else None,
        starts_at=row.starts_at, ends_at=row.ends_at, timing=task_timing(row, now),
        created_by_name=row.created_by_name, created_at=row.created_at, done_at=row.done_at,
        done_by_name=row.done_by_name,
    )  # fmt: skip


def task_label(row: CrewTask) -> str:
    """ADD-75: "Grease the bucket pins (12:00–12:30, North pit, EX 01)"; an untimed task is just its title."""
    times = f"{local_hhmm(row.starts_at)}–{local_hhmm(row.ends_at)}" if row.starts_at and row.ends_at else None
    parts = [p for p in (times, row.location, row.equipment_code) if p]
    return f"{row.title} ({', '.join(parts)})" if parts else row.title


def _task_order(row: CrewTask) -> tuple[datetime, datetime]:
    return (row.starts_at or row.created_at, row.created_at)


async def _own_sections(session: AsyncSession, user_id: str) -> list[str]:
    return list((await session.execute(select(UserSection.section_id).where(UserSection.user_id == user_id))).scalars())


async def tasks_for_worker(session: AsyncSession, shift_id: str, user_id: str) -> list[CrewTask]:
    """A worker's own tasks and their sections' crew tasks."""
    sections = await _own_sections(session, user_id)
    return list(
        (
            await session.execute(
                select(CrewTask)
                .where(
                    CrewTask.shift_id == shift_id,
                    CrewTask.section_id.in_(sections),
                    (CrewTask.employee_id == user_id) | CrewTask.employee_id.is_(None),
                )
                .order_by(CrewTask.created_at)
            )
        ).scalars()
    )


async def list_tasks(
    session: AsyncSession, user: AuthUser, shift_id: str, section_id: str | None, *, now: datetime
) -> list[CrewTaskOut]:
    shift = await find_shift(session, user, shift_id)
    if user.role == "employee":
        mine = await tasks_for_worker(session, shift.id, user.id)
        return [task_view(t, now) for t in sorted(mine, key=_task_order)]
    statement = select(CrewTask).where(CrewTask.shift_id == shift.id)
    if section_id is None:
        # ADD-75: site-wide roles may list every section's tasks ("Work happening now").
        if not user.site_wide:
            raise Problem("VALIDATION_ERROR", "Choose a section.", [("section_id", "Required")])
    else:
        assert_section(user, section_id)
        statement = statement.where(CrewTask.section_id == section_id)
    rows = (await session.execute(statement)).scalars()
    return [task_view(t, now) for t in sorted(rows, key=_task_order)]


async def create_task(
    session: AsyncSession, user: AuthUser, shift_id: str, body: CreateCrewTaskRequest, *, now: datetime,
    app: str | None,
) -> CrewTaskOut:  # fmt: skip
    """#41: the supervisor gives a task to one worker or the whole crew. No photo proof."""
    shift = await _shift_section(session, user, shift_id, body.section_id)
    worker: User | None = None
    if body.employee_id:
        worker = next(
            (w for w in await _crew(session, shift.site_id, body.section_id) if w.id == body.employee_id), None
        )
        if worker is None:
            raise Problem("VALIDATION_ERROR", "Choose someone in this section.", [("employee_id", "Not in this crew")])
    # ADD-75: both times or neither, the finish after the start.
    if (body.starts_at is None) != (body.ends_at is None):
        field = "ends_at" if body.starts_at else "starts_at"
        raise Problem(
            "VALIDATION_ERROR",
            "Give both times or neither.",
            [(field, "Give both the start and the finish, or neither")],
        )
    if body.starts_at is not None and body.ends_at is not None and body.ends_at <= body.starts_at:
        raise Problem("VALIDATION_ERROR", "The finish is before the start.", [("ends_at", "Must be after the start")])
    machine: Equipment | None = None
    if body.equipment_id:
        machine = await session.get(Equipment, body.equipment_id)
        if machine is None or machine.site_id != user.site_id:
            raise Problem("VALIDATION_ERROR", "Choose a machine.", [("equipment_id", "Unknown machine")])
    # ADD-75: one worker's timed tasks never overlap (each hour counts once).
    if worker is not None and body.starts_at is not None and body.ends_at is not None:
        clash = (
            await session.execute(
                select(CrewTask)
                .where(
                    CrewTask.employee_id == worker.id,
                    CrewTask.done_at.is_(None),
                    CrewTask.starts_at < body.ends_at,
                    CrewTask.ends_at > body.starts_at,
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        if clash is not None:
            raise Problem(
                "BOOKING_CONFLICT",
                f"{worker.name} already has a task then.",
                [("starts_at", f'{worker.name} has "{clash.title}" at that time')],
            )
    row = CrewTask(
        id=new_id(), tenant_id=user.tenant_id, shift_id=shift.id, section_id=body.section_id,
        employee_id=worker.id if worker else None, employee_name=worker.name if worker else None, title=body.title,
        location=(body.location or "").strip() or None, equipment_id=machine.id if machine else None,
        equipment_code=machine.code if machine else None, starts_at=body.starts_at, ends_at=body.ends_at,
        created_by_name=user.name, created_at=now,
    )  # fmt: skip
    session.add(row)
    if worker is not None:
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="crew_task", severity="info",
            title=f"New task: {body.title}", body=f"From {user.name}.", link="/", recipient_user_id=worker.id, now=now,
        )  # fmt: skip
    record_audit(
        session, at=now, action="task.create", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="crew_task", target_id=row.id,
        after={"title": body.title, "employee_id": body.employee_id},
    )  # fmt: skip
    await session.flush()
    return task_view(row, now)


async def complete_task(
    session: AsyncSession, user: AuthUser, task_id: str, *, now: datetime, app: str | None
) -> CrewTaskOut:
    """#41: the worker ticks their task; a crew task is done once someone in the crew ticks it."""
    row = await session.get(CrewTask, task_id, with_for_update=True)
    shift = await session.get(Shift, row.shift_id) if row is not None else None
    if row is None or shift is None or shift.site_id != user.site_id:
        raise not_found("Task")
    if row.employee_id is not None and row.employee_id != user.id:
        raise Problem("FORBIDDEN", f"This task is for {row.employee_name}.")
    if row.employee_id is None and row.section_id not in await _own_sections(session, user.id):
        raise Problem("FORBIDDEN", "This task is for another section's crew.")
    if row.done_at is not None:
        raise Problem("SEQUENCE_VIOLATION", f"{row.done_by_name} already ticked this task.")
    row.done_at = now
    row.done_by_name = user.name
    record_audit(
        session, at=now, action="task.done", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="crew_task", target_id=row.id,
    )  # fmt: skip
    await session.flush()
    return task_view(row, now)


# --- checklists (ADD-18) --------------------------------------------------------------------------


def _concerns(start: Checklist | None, end: Checklist | None) -> list[str]:
    out: list[str] = []
    if start is not None:
        if start.ppe_ok is False:
            out.append(f"PPE missing: {start.ppe_missing or 'not said'}")
        out += [f"Start: {START_LABELS.get(i['key'], i['key'])} — No" for i in start.items if not i.get("ok")]
    if end is not None:
        out += [f"End: {END_LABELS.get(i['key'], i['key'])} — No" for i in end.items if not i.get("ok")]
    return out


async def checklists(session: AsyncSession, user: AuthUser, shift_id: str, section_id: str) -> list[ChecklistRow]:
    """ADD-18: every crew member, their two checklists, and every "No" answer."""
    shift = await _shift_section(session, user, shift_id, section_id)
    workers = await _crew(session, shift.site_id, section_id)
    ids = [w.id for w in workers]
    lists: dict[tuple[str, str], Checklist] = {
        (c.employee_id, c.kind): c
        for c in (
            await session.execute(
                select(Checklist).where(Checklist.shift_id == shift.id, Checklist.employee_id.in_(ids))
            )
        ).scalars()
    }
    marks = {
        r.employee_id: r.status
        for r in (
            await session.execute(
                select(AttendanceRecord).where(
                    AttendanceRecord.shift_id == shift.id, AttendanceRecord.employee_id.in_(ids)
                )
            )
        ).scalars()
    }
    rows: list[ChecklistRow] = []
    for w in workers:
        start = lists.get((w.id, "start_of_shift"))
        end = lists.get((w.id, "end_of_shift"))
        rows.append(
            ChecklistRow(
                employee=PersonRef(id=w.id, name=w.name), attendance_status=marks.get(w.id),
                start_of_shift=checklist_view(start) if start else None,
                end_of_shift=checklist_view(end) if end else None, concerns=_concerns(start, end),
            )
        )  # fmt: skip
    return rows
