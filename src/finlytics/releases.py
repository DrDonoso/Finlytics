"""Check the running image against the latest stable Finlytics release."""

from __future__ import annotations

import asyncio
import logging
import re
from datetime import date
from time import monotonic, time
from typing import Literal

import httpx

log = logging.getLogger(__name__)
_LATEST = "https://api.github.com/repos/DrDonoso/Finlytics/releases/latest"
_CACHE_SECONDS = 60 * 60
_FAILURE_SECONDS = 5 * 60

UpdateStatus = Literal["current", "available", "local", "unknown"]


def _calver(tag: str) -> tuple[date, int]:
    # docker-deploy.yml gives the first build no suffix, then .02, .03, ...
    match = re.fullmatch(r"v?([0-9]{8})(?:\.([0-9]+))?", tag)
    if not match:
        raise ValueError("Expected a CalVer release tag")
    revision = int(match[2] or "1")
    if revision < 1:
        raise ValueError("Expected a positive release revision")
    return date.fromisoformat(match[1]), revision


class ReleaseChecker:
    """One shared lookup per process, including when several tabs open at once."""

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._transport = transport
        self._lock = asyncio.Lock()
        self._expires = 0.0
        self._latest: tuple[str, tuple[date, int]] | None = None

    async def check(self, image_tag: str | None) -> tuple[UpdateStatus, str | None]:
        if not image_tag:
            return "local", None
        try:
            installed = _calver(image_tag)
        except ValueError:
            log.warning("Cannot compare the configured image tag", exc_info=True)
            return "unknown", None

        async with self._lock:
            if monotonic() >= self._expires:
                await self._refresh()
            if self._latest is None:
                return "unknown", None
            tag, latest = self._latest
            return ("available" if installed < latest else "current"), tag

    async def _refresh(self) -> None:
        ttl = _FAILURE_SECONDS
        try:
            async with asyncio.timeout(4), httpx.AsyncClient(transport=self._transport) as client:
                response = await client.get(_LATEST)
            if response.status_code in (403, 429):
                ttl = max(
                    ttl,
                    int(response.headers.get("Retry-After", "0")),
                    int(response.headers.get("X-RateLimit-Reset", "0")) - int(time()),
                )
            response.raise_for_status()
            data = response.json()
            tag = data.get("tag_name") if isinstance(data, dict) else None
            if not isinstance(tag, str) or not tag:
                raise ValueError("Missing release tag")
            self._latest = tag, _calver(tag)
            ttl = _CACHE_SECONDS
        except (httpx.HTTPError, TimeoutError, ValueError):
            log.warning("Could not check the latest Finlytics release", exc_info=True)
            self._latest = None
        self._expires = monotonic() + ttl
