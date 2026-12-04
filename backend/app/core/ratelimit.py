"""In-memory sliding-window rate limiter (sign-in attempts). One process; Redis comes later."""

from __future__ import annotations

from collections import defaultdict, deque
from datetime import datetime, timedelta


class RateLimiter:
    def __init__(self, *, limit: int, window: timedelta) -> None:
        self.limit = limit
        self.window = window
        self._hits: defaultdict[str, deque[datetime]] = defaultdict(deque)

    def hit(self, key: str, now: datetime) -> int | None:
        """Records an attempt. Returns None when allowed, else the seconds until the next attempt."""
        hits = self._hits[key]
        while hits and hits[0] <= now - self.window:
            hits.popleft()
        if len(hits) >= self.limit:
            retry_after = (hits[0] + self.window - now).total_seconds()
            return max(1, int(retry_after + 0.999))
        hits.append(now)
        return None

    def reset(self, key: str) -> None:
        self._hits.pop(key, None)
