"""The demo's closed days before the seed day, so the Executive trends show a real week (Phase 6).

Mirrors packages/mocks/src/history.ts exactly: change both together.
"""

from __future__ import annotations

# Days before the seed day that have history (1 = yesterday).
HISTORY_DAYS = (6, 5, 4, 3, 2, 1)


def machine_id(code: str) -> str:
    """ "EX 01" -> "eq_ex01" (the seed's readable ids)."""
    return "eq_" + code.replace(" ", "").lower()


def history_plan_litres(days_ago: int) -> dict[str, float]:
    """Each closed day's fuel plan per machine (litres); every issue below stays within it (ADD-58)."""
    return {
        "EX 01": 110, "EX 02": 180 if days_ago == 2 else 135, "FL 01": 50, "TT 01": 30, "TT 02": 30, "TT 03": 30,
        "WP 01": 60, "GEN 01": 20,
    }  # fmt: skip


def history_issued_litres(days_ago: int) -> dict[str, float]:
    """Each closed day's fuel issued per machine (litres); EX 01 and EX 02 match the reconciliation
    history (98 + d, and EX 02's flagged 180 L day)."""
    return {
        "EX 01": 98 + days_ago, "EX 02": 180 if days_ago == 2 else 125 + (days_ago % 3) * 4, "FL 01": 45,
        "TT 01": 30, "TT 02": 28, "TT 03": 30, "WP 01": 55, "GEN 01": 18,
    }  # fmt: skip


# Output records of the closed days before yesterday: (excavated, stockpiled, fed, processed t, gold g).
HISTORY_OUTPUT: dict[int, tuple[float, float, float, float, float]] = {
    6: (450, 440, 440, 425, 27),
    5: (500, 490, 480, 468, 30),
    4: (470, 465, 465, 450, 29),
    3: (530, 520, 510, 495, 33),
    2: (490, 480, 480, 462, 29),
}
