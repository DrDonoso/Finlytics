"""Tests for GET /api/version."""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock

import httpx
import pytest

from finlytics import releases
from finlytics.api import version as version_mod


@pytest.fixture(autouse=True)
def github(monkeypatch):
    monkeypatch.delenv("FINLYTICS_IMAGE_TAG", raising=False)
    handler = AsyncMock(return_value=httpx.Response(200, json={"tag_name": "20260716"}))
    checker = releases.ReleaseChecker(httpx.MockTransport(handler))
    monkeypatch.setattr(version_mod, "_releases", checker)
    return handler


# ── happy-path ────────────────────────────────────────────────────────────────

async def test_version_basic_shape(client):
    """Endpoint returns 200 with correct keys and a non-empty version string."""
    resp = await client.get("/api/version")

    assert resp.status_code == 200
    data = resp.json()
    assert set(data) == {"version", "image_tag", "built_at", "latest_version", "update_status"}
    assert isinstance(data["version"], str)
    assert data["version"]  # not empty


async def test_version_nulls_without_env(client, monkeypatch, github):
    """A local package version is not a release and needs no GitHub request."""
    monkeypatch.delenv("FINLYTICS_BUILD_DATE", raising=False)

    resp = await client.get("/api/version")

    assert resp.status_code == 200
    data = resp.json()
    assert data["image_tag"] is None
    assert data["built_at"] is None
    assert data["update_status"] == "local"
    assert data["latest_version"] is None
    github.assert_not_called()


@pytest.mark.parametrize(("installed", "latest", "status"), [
    ("20260716", "v20260716.01", "current"),
    ("20260716", "20260716.02", "available"),
    ("v20260716.9", "20260716.10", "available"),
    ("20260716.99", "20260717", "available"),
    ("20260717", "20260716.02", "current"),
])
async def test_version_compares_image_revisions(client, monkeypatch, github, installed, latest, status):
    monkeypatch.setenv("FINLYTICS_IMAGE_TAG", installed)
    monkeypatch.setenv("FINLYTICS_BUILD_DATE", "2026-07-16T08:10:24+02:00")
    github.return_value = httpx.Response(200, json={"tag_name": latest})

    resp = await client.get("/api/version")

    assert resp.status_code == 200
    data = resp.json()
    assert data["image_tag"] == installed
    assert data["built_at"] == "2026-07-16T08:10:24+02:00"
    assert data["update_status"] == status
    assert data["latest_version"] == latest
    request = github.await_args.args[0]
    assert str(request.url) == "https://api.github.com/repos/DrDonoso/Finlytics/releases/latest"
    assert "authorization" not in request.headers and "cookie" not in request.headers


@pytest.mark.parametrize("tag", ["latest", "20260230", "20260716.0", "20260716-rc"])
async def test_non_release_image_is_not_compared(client, monkeypatch, github, tag):
    monkeypatch.setenv("FINLYTICS_IMAGE_TAG", tag)
    data = (await client.get("/api/version")).json()
    assert data["image_tag"] == tag
    assert data["update_status"] == "unknown"
    assert data["latest_version"] is None
    github.assert_not_called()


@pytest.mark.parametrize("failure", [
    httpx.ReadTimeout("timeout"),
    httpx.Response(503),
    httpx.Response(200, text="not JSON"),
    httpx.Response(200, json=[]),
    httpx.Response(200, json={"tag_name": "main"}),
])
async def test_release_failure_keeps_installed_version(client, monkeypatch, github, failure):
    monkeypatch.setenv("FINLYTICS_IMAGE_TAG", "20260716")
    github.side_effect = [failure]
    data = (await client.get("/api/version")).json()
    assert data["image_tag"] == "20260716"
    assert data["update_status"] == "unknown"
    assert data["latest_version"] is None


async def test_concurrent_tabs_share_the_hourly_check(client, monkeypatch, github):
    monkeypatch.setenv("FINLYTICS_IMAGE_TAG", "20260716")
    now = 100
    monkeypatch.setattr(releases, "monotonic", lambda: now)
    tags = iter(["20260716", "20260716.02"])

    async def fetch(request):
        await asyncio.sleep(0)
        return httpx.Response(200, json={"tag_name": next(tags)})

    github.side_effect = fetch
    responses = await asyncio.gather(client.get("/api/version"), client.get("/api/version"))
    assert all(response.json()["update_status"] == "current" for response in responses)
    now += 3599
    assert (await client.get("/api/version")).json()["update_status"] == "current"
    github.assert_awaited_once()
    now += 1
    assert (await client.get("/api/version")).json()["update_status"] == "available"


@pytest.mark.parametrize(("failure", "delay"), [
    (httpx.Response(503), 300),
    (httpx.Response(429, headers={"Retry-After": "600"}), 600),
    (httpx.Response(403, headers={"X-RateLimit-Reset": "1800"}), 800),
])
async def test_failed_refresh_clears_green_and_backs_off(monkeypatch, github, failure, delay):
    now = 0
    monkeypatch.setattr(releases, "monotonic", lambda: now)
    monkeypatch.setattr(releases, "time", lambda: 1000)
    github.side_effect = [
        httpx.Response(200, json={"tag_name": "20260716"}),
        failure,
        httpx.Response(200, json={"tag_name": "20260717"}),
    ]
    check = version_mod._releases.check
    assert await check("20260716") == ("current", "20260716")
    now += 3600
    assert await check("20260716") == ("unknown", None)
    now += delay - 1
    assert await check("20260716") == ("unknown", None)
    now += 1
    assert await check("20260716") == ("available", "20260717")


# ── auth guard ────────────────────────────────────────────────────────────────

async def test_version_requires_auth(monkeypatch, github):
    """Endpoint returns 401 when no session cookie is provided."""
    from httpx import ASGITransport, AsyncClient

    from finlytics.app import app

    # Use a client without the get_current_user override so the real guard runs.
    monkeypatch.setenv("FINLYTICS_IMAGE_TAG", "20260716")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        resp = await c.get("/api/version")

    assert resp.status_code == 401
    github.assert_not_called()


# ── _read_version unit tests ──────────────────────────────────────────────────

def test_read_version_returns_string():
    from finlytics.api.version import _read_version

    v = _read_version()
    assert isinstance(v, str)
    assert v  # not empty


def test_read_version_fallback_when_not_installed(monkeypatch):
    """When importlib.metadata raises PackageNotFoundError, falls back gracefully."""
    from importlib.metadata import PackageNotFoundError

    monkeypatch.setattr(version_mod, "_pkg_version", lambda _: (_ for _ in ()).throw(PackageNotFoundError("finlytics")))  # type: ignore[arg-type]

    v = version_mod._read_version()
    assert isinstance(v, str)
    assert v  # "0.1.0" or whatever pyproject says
