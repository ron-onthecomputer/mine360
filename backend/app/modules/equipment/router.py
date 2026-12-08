"""GET /equipment, GET /equipment/{id}, GET|POST /equipment/{id}/operating-profiles."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.modules.equipment import service
from app.modules.equipment.schemas import (
    CreateEquipmentRequest,
    CreateOperatingProfileRequest,
    EquipmentOut,
    OperatingProfileOut,
    SetCarryCapacityRequest,
)

router = APIRouter(tags=["equipment"])

EquipmentReader = Annotated[AuthUser, Depends(require_permission("equipment.view", "deployment.release"))]
ProfileReader = Annotated[AuthUser, Depends(require_permission("equipment.view"))]
ProfileEditor = Annotated[AuthUser, Depends(require_permission("equipment.operating_profile.edit"))]
Registrar = Annotated[AuthUser, Depends(require_permission("equipment.add"))]
RegisterEditor = Annotated[AuthUser, Depends(require_permission("equipment.register.edit"))]


@router.get("/equipment", response_model=Page[EquipmentOut], summary="The machine register")
async def list_equipment(user: EquipmentReader, session: SessionDep, params: PageParamsDep) -> Page[EquipmentOut]:
    items, cursor = await service.list_equipment(session, user, params)
    return Page[EquipmentOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/equipment",
    response_model=EquipmentOut,
    status_code=status.HTTP_201_CREATED,
    summary="Register a machine (ADD-23)",
)
async def create_equipment(
    body: CreateEquipmentRequest, request: Request, user: Registrar, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> EquipmentOut:  # fmt: skip
    result = await service.create_equipment(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result, status_code=status.HTTP_201_CREATED)


@router.get("/equipment/{equipment_id}", response_model=EquipmentOut, summary="One machine")
async def get_equipment(equipment_id: str, user: EquipmentReader, session: SessionDep) -> EquipmentOut:
    return service.equipment_view(await service.find_equipment(session, user, equipment_id))


@router.get(
    "/equipment/{equipment_id}/operating-profiles",
    response_model=Page[OperatingProfileOut],
    summary="Operating figures history, newest first",
)
async def list_profiles(
    equipment_id: str, user: ProfileReader, session: SessionDep, params: PageParamsDep
) -> Page[OperatingProfileOut]:
    items, cursor = await service.list_profiles(session, user, equipment_id, params)
    return Page[OperatingProfileOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/equipment/{equipment_id}/operating-profiles",
    response_model=OperatingProfileOut,
    status_code=status.HTTP_201_CREATED,
    summary="Record new operating figures (TANK_MISMATCH when the tank differs from the register)",
)
async def create_profile(
    equipment_id: str,
    body: CreateOperatingProfileRequest,
    request: Request,
    user: ProfileEditor,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> OperatingProfileOut:
    result = await service.create_profile(session, user, equipment_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/equipment/{equipment_id}/carry-capacity",
    response_model=EquipmentOut,
    summary="Set a tipper's designed carry capacity (ADD-50)",
)
async def set_carry_capacity(
    equipment_id: str, body: SetCarryCapacityRequest, request: Request, user: RegisterEditor, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> EquipmentOut:  # fmt: skip
    result = await service.set_carry_capacity(
        session, user, equipment_id, body, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)
