"""Cursor pagination: {items, next_cursor, limit_applied} with ?cursor=&limit= (max 200).

Keyset pagination over (sort column, id): stable under inserts, no OFFSET scans. The cursor is
opaque to clients (base64url JSON of the last row's sort value and id).
"""

from __future__ import annotations

import base64
import binascii
import json
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Annotated, Any

from fastapi import Depends, Query
from pydantic import BaseModel
from sqlalchemy import Select, and_, or_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

from app.core.errors import Problem

DEFAULT_LIMIT = 50
MAX_LIMIT = 200


class Page[T](BaseModel):
    items: list[T]
    next_cursor: str | None
    limit_applied: int


@dataclass(frozen=True)
class PageParams:
    cursor: str | None
    limit: int


def page_params(
    cursor: Annotated[str | None, Query(description="Opaque cursor from next_cursor")] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT, description="Page size (max 200)")] = DEFAULT_LIMIT,
) -> PageParams:
    return PageParams(cursor=cursor or None, limit=limit)


PageParamsDep = Annotated[PageParams, Depends(page_params)]


def encode_cursor(sort_value: Any, row_id: str | int) -> str:
    if isinstance(sort_value, datetime):
        payload: list[Any] = ["dt", sort_value.isoformat(), row_id]
    elif isinstance(sort_value, date):
        payload = ["d", sort_value.isoformat(), row_id]
    elif isinstance(sort_value, bool) or not isinstance(sort_value, (int, str)):
        raise TypeError(f"Unsupported cursor sort value: {type(sort_value).__name__}")
    else:
        payload = ["v", sort_value, row_id]
    raw = json.dumps(payload, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_cursor(cursor: str) -> tuple[Any, str | int]:
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
        kind, value, row_id = json.loads(raw)
        if kind == "dt":
            value = datetime.fromisoformat(value)
        elif kind == "d":
            value = date.fromisoformat(value)
        elif kind != "v":
            raise ValueError(kind)
        if isinstance(row_id, bool) or not isinstance(row_id, (str, int)):
            raise TypeError("row id")
    except (ValueError, TypeError, binascii.Error, json.JSONDecodeError) as exc:
        raise Problem("VALIDATION_ERROR", "The cursor is not valid.", [("cursor", "Invalid cursor")]) from exc
    return value, row_id


async def paginate[R](
    session: AsyncSession,
    statement: Select[R],
    *,
    sort: InstrumentedAttribute[Any],
    id_column: InstrumentedAttribute[Any],
    params: PageParams,
    descending: bool = True,
    sort_value: Callable[[R], Any] | None = None,
) -> tuple[Sequence[R], str | None]:
    """Returns one page of ORM rows and the cursor for the next page (None on the last page).

    `sort_value` extracts the sort key from a row when the sort column is not an attribute of it.
    """
    if params.cursor:
        value, last_id = decode_cursor(params.cursor)
        if descending:
            statement = statement.where(or_(sort < value, and_(sort == value, id_column < last_id)))
        else:
            statement = statement.where(or_(sort > value, and_(sort == value, id_column > last_id)))
    order = (sort.desc(), id_column.desc()) if descending else (sort.asc(), id_column.asc())
    rows = list((await session.execute(statement.order_by(*order).limit(params.limit + 1))).scalars())

    next_cursor: str | None = None
    if len(rows) > params.limit:
        rows = rows[: params.limit]
        last = rows[-1]
        key = sort_value(last) if sort_value else getattr(last, sort.key)
        next_cursor = encode_cursor(key, getattr(last, id_column.key))
    return rows, next_cursor


def paginate_list[T](items: Sequence[T], params: PageParams) -> tuple[list[T], str | None]:
    """Pages an already computed, already sorted list (reports built in memory).

    The cursor encodes the offset; it is opaque to clients like the keyset cursor.
    """
    offset = 0
    if params.cursor:
        value, marker = decode_cursor(params.cursor)
        if marker != "offset" or not isinstance(value, int) or value < 0:
            raise Problem("VALIDATION_ERROR", "The cursor is not valid.", [("cursor", "Invalid cursor")])
        offset = value
    end = offset + params.limit
    page = list(items[offset:end])
    return page, encode_cursor(end, "offset") if end < len(items) else None
