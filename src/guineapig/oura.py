"""Oura API v2 client and the pull that saves raw responses."""

import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Callable

import httpx

from . import auth, config, store

# From Oura's OpenAPI spec v1.43 (December 2026).
DATE_ENDPOINTS = [
    "daily_activity", "daily_cardiovascular_age", "daily_readiness", "daily_resilience",
    "daily_sleep", "daily_spo2", "daily_stress", "enhanced_tag", "rest_mode_period",
    "session", "sleep", "sleep_time", "tag", "vO2_max", "workout",
]
DATETIME_ENDPOINTS = ["heartrate", "ring_battery_level"]
UNRANGED_ENDPOINTS = ["ring_configuration"]
SINGLE_ENDPOINTS = ["personal_info"]
ALL_ENDPOINTS = DATE_ENDPOINTS + DATETIME_ENDPOINTS + UNRANGED_ENDPOINTS + SINGLE_ENDPOINTS

# Returned 401 on the first real pull (December 2, 2026) even after a token refresh, while every
# other endpoint worked with the same token. Oura gates them behind access our scopes don't cover.
# Left out of the default pull; still available with --only.
GATED_ENDPOINTS = ["daily_resilience", "ring_battery_level", "ring_configuration"]
DEFAULT_ENDPOINTS = [e for e in ALL_ENDPOINTS if e not in GATED_ENDPOINTS]

# The spec documents no maximum range. 30-day windows keep each request and each raw file small.
WINDOW_DAYS = 30


class OuraError(Exception):
    def __init__(self, endpoint: str, status: int):
        super().__init__(f"{endpoint}: HTTP {status}")
        self.endpoint, self.status = endpoint, status


class Oura:
    def __init__(self, http: httpx.Client | None = None, sandbox: bool = False,
                 tokens: dict | None = None, sleep: Callable[[float], None] = time.sleep):
        self.http = http or httpx.Client(timeout=60)
        self.prefix = "/v2/sandbox/usercollection" if sandbox else "/v2/usercollection"
        self.tok = tokens if tokens is not None else auth.load_tokens()
        self.sleep = sleep

    def get(self, endpoint: str, params: dict) -> dict:
        if self.tok.get("expires_at", 0) < time.time() + 60:
            self.tok = auth.refresh(self.tok, self.http)
        refreshed = False
        status = 0
        for attempt in range(6):
            r = self.http.get(
                f"{config.API_BASE}{self.prefix}/{endpoint}",
                params=params,
                headers={"Authorization": f"Bearer {self.tok['access_token']}"},
            )
            status = r.status_code
            if status == 200:
                return r.json()
            if status == 401 and not refreshed:
                self.tok = auth.refresh(self.tok, self.http)
                refreshed = True
            elif status == 429:
                self.sleep(float(r.headers.get("Retry-After", "60")))
            elif status >= 500:
                self.sleep(2 ** attempt)
            else:
                break
        raise OuraError(endpoint, status)

    def pages(self, endpoint: str, params: dict) -> list[dict]:
        out, params = [], dict(params)
        while True:
            page = self.get(endpoint, params)
            out.append(page)
            token = page.get("next_token")
            if not token:
                return out
            params["next_token"] = token


def windows(start: date, end: date, days: int = WINDOW_DAYS):
    """Split [start, end] into windows. Adjacent windows share an edge day; the build step dedupes."""
    s = start
    while s < end:
        e = min(s + timedelta(days=days), end)
        yield s, e
        s = e
    if start == end:
        yield start, end


def _requests(endpoint: str, start: date, end: date):
    if endpoint in SINGLE_ENDPOINTS or endpoint in UNRANGED_ENDPOINTS:
        yield {}, "all"
    elif endpoint in DATETIME_ENDPOINTS:
        for s, e in windows(start, end):
            yield {"start_datetime": f"{s}T00:00:00+00:00", "end_datetime": f"{e}T00:00:00+00:00"}, f"{s}_{e}"
    else:
        for s, e in windows(start, end):
            yield {"start_date": str(s), "end_date": str(e)}, f"{s}_{e}"


def pull(client: Oura, start: date, end: date, raw_dir: Path,
         endpoints: list[str] | None = None, log: Callable[[str], None] = print) -> dict[str, int]:
    """Fetch every endpoint for the range and write each response, untouched, to raw_dir.

    Logs counts only, never values. Returns {endpoint: HTTP status} for endpoints that failed.
    """
    fetched_at = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    failures: dict[str, int] = {}
    for ep in endpoints or DEFAULT_ENDPOINTS:
        n = 0
        try:
            for params, label in _requests(ep, start, end):
                if ep in SINGLE_ENDPOINTS:
                    pages = [client.get(ep, params)]
                    n += 1
                else:
                    pages = client.pages(ep, params)
                    n += sum(len(p.get("data", [])) for p in pages)
                store.write_raw(raw_dir, ep, fetched_at, label, params, pages)
            log(f"{ep}: {n} records")
        except OuraError as e:
            failures[ep] = e.status
            log(f"{ep}: skipped (HTTP {e.status})")
    return failures
