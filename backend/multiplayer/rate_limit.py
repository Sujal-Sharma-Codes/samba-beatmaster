"""A token bucket per key, with an injectable clock so tests do not need to sleep."""
import time
from typing import Callable, Dict, Tuple


class RateLimiter:
    def __init__(self, rate: float, burst: float, clock: Callable[[], float] = time.monotonic):
        self.rate, self.burst, self.clock = rate, burst, clock
        self._b: Dict[str, Tuple[float, float]] = {}      # key -> (tokens, last)

    def allow(self, key: str, cost: float = 1.0) -> bool:
        now = self.clock()
        tokens, last = self._b.get(key, (self.burst, now))
        tokens = min(self.burst, tokens + (now - last) * self.rate)
        ok = tokens >= cost
        self._b[key] = (tokens - cost if ok else tokens, now)
        return ok

    def forget(self, key: str) -> None:
        self._b.pop(key, None)

    def __len__(self) -> int:
        return len(self._b)
