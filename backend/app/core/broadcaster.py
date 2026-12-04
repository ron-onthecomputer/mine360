"""Fan-out of realtime messages to WebSocket subscribers (spec §6.2).

`Broadcaster` is the interface the app depends on. The MVP uses `InProcessBroadcaster`, which only
reaches subscribers in this process (one uvicorn worker). A Redis pub/sub implementation can
replace it for several workers without changing any caller.
"""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import AsyncIterator
from contextlib import AbstractAsyncContextManager
from typing import Any, Protocol

Message = dict[str, Any]

# A slow client must not hold memory for ever: beyond this many queued messages it misses some
# (the next snapshot on reconnect repairs its view).
QUEUE_LIMIT = 500


class Subscription(Protocol):
    async def get(self) -> Message: ...


class Broadcaster(Protocol):
    async def publish(self, channel: str, message: Message) -> None: ...

    def subscribe(self, channel: str) -> AbstractAsyncContextManager[Subscription]: ...

    @property
    def connections(self) -> int: ...


class _Queue:
    def __init__(self) -> None:
        self.queue: asyncio.Queue[Message] = asyncio.Queue(maxsize=QUEUE_LIMIT)

    async def get(self) -> Message:
        return await self.queue.get()

    def put(self, message: Message) -> None:
        with contextlib.suppress(asyncio.QueueFull):
            self.queue.put_nowait(message)


class InProcessBroadcaster:
    def __init__(self) -> None:
        self._channels: dict[str, set[_Queue]] = {}

    async def publish(self, channel: str, message: Message) -> None:
        for subscriber in list(self._channels.get(channel, ())):
            subscriber.put(message)

    @contextlib.asynccontextmanager
    async def subscribe(self, channel: str) -> AsyncIterator[Subscription]:
        subscriber = _Queue()
        self._channels.setdefault(channel, set()).add(subscriber)
        try:
            yield subscriber
        finally:
            subscribers = self._channels.get(channel)
            if subscribers is not None:
                subscribers.discard(subscriber)
                if not subscribers:
                    del self._channels[channel]

    @property
    def connections(self) -> int:
        return sum(len(s) for s in self._channels.values())


def positions_channel(site_id: str) -> str:
    return f"positions:{site_id}"
