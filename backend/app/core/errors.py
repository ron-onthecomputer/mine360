"""RFC 9457 Problem Details for every error response (backend/CLAUDE.md §4).

Shape: {type, title, status, code, detail, errors?: [{field, message}]}, served as
application/problem+json. Status and title per code mirror packages/mocks/src/problems.ts.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.logging import get_logger

PROBLEM_MEDIA_TYPE = "application/problem+json"

STATUS_BY_CODE: dict[str, int] = {
    "BOOKING_CONFLICT": 409,
    "SEQUENCE_VIOLATION": 409,
    "VERSION_CONFLICT": 409,  # CONTRACT-PROPOSAL (CQ-43)
    "TANK_MISMATCH": 422,
    "ORE_GRADE_REQUIRED": 422,  # ADD-43 (CQ-68)
    "FUEL_BEYOND_PLAN": 422,  # ADD-58 (CQ-71)
    "APPROVAL_ALREADY_GIVEN": 409,  # ADD-60 (CQ-72)
    "EXCHANGE_RATE_MISSING": 422,  # ADD-62a (CQ-72)
    "SPLIT_PURCHASE": 409,  # ADD-62 (CQ-81)
    "SECTION_FORBIDDEN": 403,
    "MEASUREMENT_REQUIRED_OR_REASON": 422,
    "IDEMPOTENCY_KEY_REUSED": 422,
    "VALIDATION_ERROR": 422,
    "UNAUTHENTICATED": 401,
    "FORBIDDEN": 403,
    "NOT_FOUND": 404,
    "METHOD_NOT_ALLOWED": 405,
    "RATE_LIMITED": 429,
    "INTERNAL_ERROR": 500,
    "SERVICE_UNAVAILABLE": 503,
}

TITLE_BY_CODE: dict[str, str] = {
    "BOOKING_CONFLICT": "Already booked",
    "SEQUENCE_VIOLATION": "Not allowed at this stage",
    "VERSION_CONFLICT": "Changed by someone else",
    "TANK_MISMATCH": "Tank size does not match the machine register",
    "ORE_GRADE_REQUIRED": "Ore grading needed first",
    "FUEL_BEYOND_PLAN": "Beyond the day's fuel plan",
    "APPROVAL_ALREADY_GIVEN": "Already approved by you",
    "EXCHANGE_RATE_MISSING": "Exchange rate not recorded",
    "SPLIT_PURCHASE": "One purchase is not split",
    "SECTION_FORBIDDEN": "Outside your sections",
    "MEASUREMENT_REQUIRED_OR_REASON": "Measurement or reason required",
    "IDEMPOTENCY_KEY_REUSED": "Idempotency key already used",
    "VALIDATION_ERROR": "Some fields are not valid",
    "UNAUTHENTICATED": "Please sign in",
    "FORBIDDEN": "Not allowed",
    "NOT_FOUND": "Not found",
    "METHOD_NOT_ALLOWED": "Method not allowed",
    "RATE_LIMITED": "Too many attempts",
    "INTERNAL_ERROR": "Something went wrong",
    "SERVICE_UNAVAILABLE": "Service unavailable",
}


class FieldError(BaseModel):
    field: str
    message: str


class ProblemDetails(BaseModel):
    type: str
    title: str
    status: int
    code: str
    detail: str
    errors: list[FieldError] | None = None


class Problem(Exception):
    """Raise anywhere in a request to answer with Problem Details."""

    def __init__(
        self,
        code: str,
        detail: str,
        errors: Sequence[FieldError | tuple[str, str]] | None = None,
        *,
        status: int | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(detail)
        self.code = code
        self.detail = detail
        self.status = status or STATUS_BY_CODE.get(code, 400)
        self.errors = [e if isinstance(e, FieldError) else FieldError(field=e[0], message=e[1]) for e in errors or []]
        self.headers = headers or {}

    def to_details(self) -> ProblemDetails:
        return ProblemDetails(
            type=f"https://mine360.app/errors/{self.code.lower().replace('_', '-')}",
            title=TITLE_BY_CODE.get(self.code, "Request failed"),
            status=self.status,
            code=self.code,
            detail=self.detail,
            errors=self.errors or None,
        )


def not_found(what: str) -> Problem:
    return Problem("NOT_FOUND", f"{what} was not found")


def problem_response(problem: Problem) -> JSONResponse:
    body = problem.to_details().model_dump(exclude_none=True)
    return JSONResponse(body, status_code=problem.status, media_type=PROBLEM_MEDIA_TYPE, headers=problem.headers)


_LOCATIONS = {"body", "query", "path", "header", "cookie"}


def field_path(loc: Sequence[int | str]) -> str:
    """('body', 'measurement', 'quantity') → 'measurement.quantity'; ('body', 'ids', 1) → 'ids[1]'.

    Uses the request's own field names, like the mock's zodFieldErrors (CQ-18).
    """
    parts = list(loc)
    if parts and parts[0] in _LOCATIONS:
        parts = parts[1:]
    out = ""
    for part in parts:
        if isinstance(part, int):
            out += f"[{part}]"
        else:
            out += part if not out else f".{part}"
    return out


def validation_field_errors(errors: Sequence[Any]) -> list[FieldError]:
    result: list[FieldError] = []
    for error in errors:
        if error.get("type") == "json_invalid":
            result.append(FieldError(field="", message="The request body is not valid JSON."))
            continue
        message = str(error.get("msg", "Invalid value"))
        # Pydantic prefixes custom validator messages with "Value error, ".
        message = message.removeprefix("Value error, ")
        result.append(FieldError(field=field_path(error.get("loc", ())), message=message))
    return result


async def _problem_handler(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, Problem)
    return problem_response(exc)


async def _validation_handler(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)
    return problem_response(
        Problem("VALIDATION_ERROR", "Check the highlighted fields.", validation_field_errors(exc.errors()))
    )


async def _http_handler(request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, StarletteHTTPException)
    headers = dict(exc.headers or {})
    if exc.status_code == 404:
        problem = Problem("NOT_FOUND", f"No endpoint {request.method} {request.url.path}", headers=headers)
    elif exc.status_code == 405:
        problem = Problem("METHOD_NOT_ALLOWED", f"{request.method} is not allowed here", headers=headers)
    elif exc.status_code == 401:
        problem = Problem("UNAUTHENTICATED", "Please sign in.", headers=headers)
    elif exc.status_code == 403:
        problem = Problem("FORBIDDEN", "Not allowed.", headers=headers)
    else:
        problem = Problem("HTTP_ERROR", str(exc.detail), status=exc.status_code, headers=headers)
    return problem_response(problem)


async def _unhandled_handler(request: Request, exc: Exception) -> JSONResponse:
    get_logger("mine360.errors").exception(
        "unhandled_error", method=request.method, path=request.url.path, error=type(exc).__name__
    )
    # Never a stack trace in the body.
    return problem_response(Problem("INTERNAL_ERROR", "The server could not complete the request. Try again."))


def install_exception_handlers(app: FastAPI) -> None:
    app.add_exception_handler(Problem, _problem_handler)
    app.add_exception_handler(RequestValidationError, _validation_handler)
    app.add_exception_handler(StarletteHTTPException, _http_handler)
    app.add_exception_handler(Exception, _unhandled_handler)
