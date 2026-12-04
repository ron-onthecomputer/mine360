"""Small geometry helpers (geofences are GeoJSON; PostGIS comes later)."""

from __future__ import annotations

import math
from collections.abc import Callable
from typing import Any

from shapely.geometry import Point, shape
from shapely.prepared import prep

EARTH_RADIUS_KM = 6371.0
# The site boundary used for clock-in checks: within 6 km of base camp (as the mock API).
SITE_RADIUS_KM = 6.0


def distance_km(a_lat: float, a_lon: float, b_lat: float, b_lon: float) -> float:
    """Great-circle distance in km."""
    rad = math.pi / 180
    d_lat = (b_lat - a_lat) * rad
    d_lon = (b_lon - a_lon) * rad
    h = math.sin(d_lat / 2) ** 2 + math.cos(a_lat * rad) * math.cos(b_lat * rad) * math.sin(d_lon / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(h))


def centroid(geojson: dict[str, Any]) -> tuple[float, float]:
    """(lat, lon) of a GeoJSON geometry's centroid."""
    point = shape(geojson).centroid
    return float(point.y), float(point.x)


def contains(geojson: dict[str, Any], lat: float, lon: float) -> bool:
    return bool(shape(geojson).covers(Point(lon, lat)))


def region(geojsons: list[dict[str, Any]]) -> Callable[[float, float], bool]:
    """A fast "is (lat, lon) inside any of these geofences" check for many points."""
    prepared = [prep(shape(g)) for g in geojsons]
    return lambda lat, lon: any(p.covers(Point(lon, lat)) for p in prepared)
