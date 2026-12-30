"""Version / about endpoint.

GET /api/version  — protected; returns app version, build metadata and update status.

Fields
------
version   : str       — from importlib.metadata (installed package) or pyproject.toml fallback.
image_tag : str|null  — injected via FINLYTICS_IMAGE_TAG env var at deploy time (CalVer); null otherwise.
built_at  : str|null  — injected via FINLYTICS_BUILD_DATE env var at deploy time; null otherwise.
latest_version : str|null — latest stable GitHub tag when the comparison succeeded.
update_status  : str      — current, available, local or unknown.
"""

from __future__ import annotations

import os
from importlib.metadata import PackageNotFoundError
from importlib.metadata import version as _pkg_version
from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel

from finlytics.releases import ReleaseChecker, UpdateStatus

router = APIRouter(prefix="/version", tags=["version"])
_releases = ReleaseChecker()


def _read_version() -> str:
    """Return the package version string.

    1. importlib.metadata  — works when the package is installed (production / editable install).
    2. pyproject.toml parse — fallback for bare source checkouts where the package is not installed.
    """
    try:
        return _pkg_version("finlytics")
    except PackageNotFoundError:
        pass

    # Minimal TOML parse — avoid adding a toml dependency for a single key.
    pyproject = Path(__file__).parent.parent.parent.parent / "pyproject.toml"
    if pyproject.is_file():
        for line in pyproject.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if stripped.startswith("version") and "=" in stripped:
                _, _, raw = stripped.partition("=")
                return raw.strip().strip('"').strip("'")

    return "0.1.0"


class VersionOut(BaseModel):
    version: str
    image_tag: str | None
    built_at: str | None
    latest_version: str | None
    update_status: UpdateStatus


@router.get("", response_model=VersionOut)
async def get_version() -> VersionOut:
    """Return build metadata and whether a newer stable image is available."""
    image_tag = os.environ.get("FINLYTICS_IMAGE_TAG") or None
    status, latest = await _releases.check(image_tag)
    return VersionOut(
        version=_read_version(),
        image_tag=image_tag,
        built_at=os.environ.get("FINLYTICS_BUILD_DATE") or None,
        latest_version=latest,
        update_status=status,
    )
