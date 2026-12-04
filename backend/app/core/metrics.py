"""In-memory request metrics for GET /platform/health (p95 latency and error rate).

A rolling window of the last API requests in this process. Prometheus/OpenTelemetry come later.
"""

from __future__ import annotations

import math
import time
from collections import deque
from dataclasses import dataclass

from starlette.types import ASGIApp, Message, Receive, Scope, Send

WINDOW = 2000


@dataclass(frozen=True)
class Summary:
    p95_ms: float
    error_rate: float
    requests: int


class RequestMetrics:
    def __init__(self, window: int = WINDOW) -> None:
        self._samples: deque[tuple[float, bool]] = deque(maxlen=window)

    def record(self, duration_ms: float, server_error: bool) -> None:
        self._samples.append((duration_ms, server_error))

    def summary(self) -> Summary:
        if not self._samples:
            return Summary(p95_ms=0.0, error_rate=0.0, requests=0)
        durations = sorted(d for d, _ in self._samples)
        index = max(0, math.ceil(0.95 * len(durations)) - 1)
        errors = sum(1 for _, e in self._samples if e)
        return Summary(
            p95_ms=round(durations[index], 1),
            error_rate=round(errors / len(self._samples), 4),
            requests=len(self._samples),
        )


class MetricsMiddleware:
    """Times every HTTP request under /api/ (5xx counts as an error)."""

    def __init__(self, app: ASGIApp, metrics: RequestMetrics) -> None:
        self.app = app
        self.metrics = metrics

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not str(scope.get("path", "")).startswith("/api/"):
            await self.app(scope, receive, send)
            return
        started = time.perf_counter()
        status = 500

        async def send_wrapper(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = int(message["status"])
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            self.metrics.record((time.perf_counter() - started) * 1000, status >= 500)
