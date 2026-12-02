"""Eight Sleep, through the unofficial client API that the Eight Sleep app uses.

Eight Sleep has no public API. The endpoints, parameters, and sign-in flow here follow the
community pyEight client (github.com/lukas-clarke/eight_sleep, read December 2026).
This may break whenever Eight Sleep changes its app.

Credentials, all in the macOS Keychain under the service "guinea-pig-eightsleep"
(or in EIGHTSLEEP_<ACCOUNT> environment variables):
  email, password             your Eight Sleep login
  app_client_id, app_client_secret   the Eight Sleep app's own client credentials, as published in pyEight
"""

import json
import os
import time
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Callable

import httpx

from . import config, oura, store

AUTH_URL = "https://auth-api.8slp.net/v1/tokens"
CLIENT_API = "https://client-api.8slp.net/v1"
SOURCE = "eightsleep_trends"
ACCOUNTS = ("email", "password", "app_client_id", "app_client_secret")
HEADERS = {"accept": "application/json", "user-agent": "guinea-pig/0.1"}


class EightSleepError(Exception):
    def __init__(self, what: str, status: int):
        super().__init__(f"{what}: HTTP {status}")
        self.status = status


def credentials() -> dict[str, str] | None:
    """Return all four credentials, or None if any is missing."""
    out = {}
    for a in ACCOUNTS:
        v = os.environ.get(f"EIGHTSLEEP_{a.upper()}") or config.keychain(config.EIGHTSLEEP_SERVICE, a)
        if not v:
            return None
        out[a] = v
    return out


def missing_credentials() -> list[str]:
    return [a for a in ACCOUNTS
            if not (os.environ.get(f"EIGHTSLEEP_{a.upper()}") or config.keychain(config.EIGHTSLEEP_SERVICE, a))]


def token_path() -> Path:
    return config.data_dir() / "eightsleep-token.json"


def local_timezone() -> str:
    """IANA name of this Mac's timezone, which Eight Sleep uses to assign nights to days."""
    p = os.path.realpath("/etc/localtime")
    return p.split("zoneinfo/", 1)[1] if "zoneinfo/" in p else "UTC"


class EightSleep:
    def __init__(self, http: httpx.Client | None = None, creds: dict | None = None,
                 sleep: Callable[[float], None] = time.sleep):
        self.http = http or httpx.Client(timeout=60, headers=HEADERS)
        self.creds = creds or credentials()
        if not self.creds:
            raise SystemExit("Eight Sleep credentials missing: " + ", ".join(missing_credentials()))
        self.sleep = sleep
        self.tok = self._cached_token()

    def _cached_token(self) -> dict | None:
        p = token_path()
        if p.exists():
            tok = json.loads(p.read_text())
            if tok.get("expires_at", 0) > time.time() + 120:
                return tok
        return None

    def login(self) -> dict:
        c = self.creds
        r = self.http.post(AUTH_URL, json={
            "client_id": c["app_client_id"], "client_secret": c["app_client_secret"],
            "grant_type": "password", "username": c["email"], "password": c["password"],
        })
        if r.status_code != 200:
            raise SystemExit(f"Eight Sleep sign-in failed: HTTP {r.status_code}")
        j = r.json()
        tok = {"access_token": j["access_token"], "user_id": j["userId"],
               "expires_at": time.time() + float(j["expires_in"])}
        p = token_path()
        p.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(tok, f)
        self.tok = tok
        return tok

    def get(self, path: str, params: dict) -> dict:
        if not self.tok or self.tok["expires_at"] < time.time() + 120:
            self.login()
        relogged, status = False, 0
        for attempt in range(6):
            r = self.http.get(f"{CLIENT_API}{path.format(user_id=self.tok['user_id'])}", params=params,
                              headers={"authorization": f"Bearer {self.tok['access_token']}"})
            status = r.status_code
            if status == 200:
                return r.json()
            if status == 401 and not relogged:
                self.login()
                relogged = True
            elif status == 429:
                self.sleep(float(r.headers.get("Retry-After", "60")))
            elif status >= 500:
                self.sleep(2 ** attempt)
            else:
                break
        raise EightSleepError(path, status)

    def trends(self, start: date, end: date, tz: str) -> tuple[dict, dict]:
        params = {"tz": tz, "from": str(start), "to": str(end), "include-main": "false",
                  "include-all-sessions": "true", "model-version": "v2"}
        return self.get("/users/{user_id}/trends", params), params


def pull(client: EightSleep, start: date, end: date, raw_dir: Path, tz: str | None = None,
         log: Callable[[str], None] = print) -> int:
    """Fetch nightly trends in 30-day windows and write each response, untouched, to raw_dir."""
    tz = tz or local_timezone()
    fetched_at = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    n = 0
    for s, e in oura.windows(start, end):
        resp, params = client.trends(s, e, tz)
        n += len(resp.get("days") or [])
        store.write_raw(raw_dir, SOURCE, fetched_at, f"{s}_{e}", params, [resp])
    log(f"{SOURCE}: {n} nights")
    return n
