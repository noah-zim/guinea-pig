"""Settings. Nothing secret lives in this file."""

import os
import subprocess
from pathlib import Path

# The client ID is public. The client secret is not, and is read at run time.
CLIENT_ID = "6f7247db-f5ac-4f6b-97ed-52f359a31acd"

AUTHORIZE_URL = "https://cloud.ouraring.com/oauth/authorize"
TOKEN_URL = "https://api.ouraring.com/oauth/token"
API_BASE = "https://api.ouraring.com"

# Every read scope except email. Must match the privacy page.
SCOPES = "personal daily heartrate workout tag session spo2 heart_health"

LOCAL_PORT = 8765
LOCAL_REDIRECT = f"http://localhost:{LOCAL_PORT}/callback"
SITE_REDIRECT = "https://noah-zim.github.io/guinea-pig/callback/"

KEYCHAIN_SERVICE = "guinea-pig-oura"
KEYCHAIN_ACCOUNT = "client_secret"


def client_id() -> str:
    return os.environ.get("OURA_CLIENT_ID", CLIENT_ID)


def data_dir() -> Path:
    """Where raw responses, tables, and the token live. Never inside the repo."""
    return Path(os.environ.get("GUINEA_PIG_DATA", Path.home() / "guinea-pig-data")).expanduser()


EIGHTSLEEP_SERVICE = "guinea-pig-eightsleep"


def keychain(service: str, account: str) -> str | None:
    """Read one item from the macOS login Keychain, or None if it isn't there."""
    try:
        r = subprocess.run(["security", "find-generic-password", "-s", service, "-a", account, "-w"],
                           capture_output=True, text=True, check=True)
        return r.stdout.strip() or None
    except (FileNotFoundError, subprocess.CalledProcessError):
        return None


def client_secret() -> str:
    """Read the client secret from the environment, then the macOS Keychain."""
    secret = os.environ.get("OURA_CLIENT_SECRET")
    if secret:
        return secret
    try:
        r = subprocess.run(
            ["security", "find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"],
            capture_output=True, text=True, check=True,
        )
        return r.stdout.strip()
    except (FileNotFoundError, subprocess.CalledProcessError):
        raise SystemExit(
            "No Oura client secret found. Store it in the Keychain with:\n"
            f"  security add-generic-password -s {KEYCHAIN_SERVICE} -a {KEYCHAIN_ACCOUNT} -w\n"
            "or set OURA_CLIENT_SECRET."
        )
