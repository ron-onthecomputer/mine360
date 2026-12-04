"""Places and geofence shapes of the fictional Riverbed site (same numbers as the mock seed)."""

from __future__ import annotations

from typing import Any

KM_PER_DEG_LAT = 110.574
KM_PER_DEG_LON = 106.4  # at latitude ≈ 17.1° S

BASE_CAMP = (-17.1, 31.05)
PLACES: dict[str, tuple[float, float]] = {
    "base_camp": BASE_CAMP,
    "fuel_bay": (-17.0995, 31.0505),
    "north_pit": (-17.082, 31.082),  # ≈ 4 km from camp (EX 01 one-way distance)
    "wash_plant": (-17.1, 31.0876),  # 4 km east of camp (§8)
    "stockpile": (-17.0975, 31.0845),
    "south_pit": (-17.124, 31.062),  # ≈ 3 km from camp (EX 02)
    "river_buffer": (-17.111, 31.075),
}


def _r(value: float) -> float:
    return round(value * 1e6) / 1e6


def rect(center: tuple[float, float], half_ns_km: float, half_ew_km: float) -> dict[str, Any]:
    lat, lon = center
    d_lat = half_ns_km / KM_PER_DEG_LAT
    d_lon = half_ew_km / KM_PER_DEG_LON
    ring = [
        [_r(lon - d_lon), _r(lat - d_lat)],
        [_r(lon + d_lon), _r(lat - d_lat)],
        [_r(lon + d_lon), _r(lat + d_lat)],
        [_r(lon - d_lon), _r(lat + d_lat)],
        [_r(lon - d_lon), _r(lat - d_lat)],
    ]
    return {"type": "Polygon", "coordinates": [ring]}


def near_base(d_lat_m: float, d_lon_m: float) -> tuple[float, float]:
    """A point a few metres from base camp (clock-ins)."""
    return _r(BASE_CAMP[0] + d_lat_m / 110_574), _r(BASE_CAMP[1] + d_lon_m / 106_400)
