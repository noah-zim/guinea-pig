"""Oura OAuth2: sign in once, then refresh tokens as needed."""

import html
import json
import os
import secrets
import socket
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlencode, urlparse

import httpx

from . import config


def token_path():
    return config.data_dir() / "oura-token.json"


def save_tokens(tok: dict) -> dict:
    tok = dict(tok)
    tok["expires_at"] = time.time() + int(tok.get("expires_in", 0))
    path = token_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(tok, f)
    os.chmod(path, 0o600)
    return tok


def load_tokens() -> dict:
    path = token_path()
    if not path.exists():
        raise SystemExit("Not connected to Oura yet. Run: gp auth")
    return json.loads(path.read_text())


def authorize_url(redirect_uri: str, state: str) -> str:
    return config.AUTHORIZE_URL + "?" + urlencode({
        "response_type": "code",
        "client_id": config.client_id(),
        "redirect_uri": redirect_uri,
        "scope": config.SCOPES,
        "state": state,
    })


def _token_request(http: httpx.Client, data: dict) -> dict:
    data = {**data, "client_id": config.client_id(), "client_secret": config.client_secret()}
    r = http.post(config.TOKEN_URL, data=data)
    if r.status_code != 200:
        try:
            err = r.json().get("error", "")
        except ValueError:
            err = ""
        raise SystemExit(f"Oura token request failed: HTTP {r.status_code} {err}".strip())
    return r.json()


def exchange_code(code: str, redirect_uri: str, http: httpx.Client | None = None) -> dict:
    http = http or httpx.Client(timeout=30)
    tok = _token_request(http, {"grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri})
    return save_tokens(tok)


def refresh(tok: dict, http: httpx.Client) -> dict:
    new = _token_request(http, {"grant_type": "refresh_token", "refresh_token": tok["refresh_token"]})
    new.setdefault("refresh_token", tok["refresh_token"])  # Oura rotates it; keep the old one if not
    return save_tokens(new)


class LocalServer(HTTPServer):
    """Listens on both ::1 and 127.0.0.1, since browsers may resolve localhost to either.

    Address reuse is off so a second server on the same port fails loudly instead of
    silently sharing the port and catching the redirect.
    """

    address_family = socket.AF_INET6
    allow_reuse_address = False

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()


def _wait_for_local_code(state: str, url: str) -> str:
    result: dict = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            u = urlparse(self.path)
            if u.path != "/callback":
                self.send_response(404)
                self.end_headers()
                return
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            if "error" in q:
                result["error"] = q["error"]
            elif q.get("state") != state:
                result["error"] = "state mismatch"
            elif "code" in q:
                result["code"] = q["code"]
            else:
                result["error"] = "no code in the response"
            msg = ("Guinea Pig is connected to Oura. You can close this tab."
                   if "code" in result else
                   f"Oura did not connect: {html.escape(result['error'])}. Check the terminal.")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(f"<p style='font:18px system-ui;margin:40px'>{msg}</p>".encode())

        def log_message(self, *args):  # keep the code out of the terminal
            pass

    try:
        server = LocalServer(("::", config.LOCAL_PORT), Handler)
    except OSError:
        raise SystemExit(f"Port {config.LOCAL_PORT} is in use. Stop whatever is using it "
                         f"(lsof -i :{config.LOCAL_PORT}), or run: gp auth --paste")
    print("Opening Oura in your browser. Approve access there.")
    webbrowser.open(url)
    try:
        while not result:
            server.handle_request()
    finally:
        server.server_close()
    if "error" in result:
        raise SystemExit(f"Oura did not connect: {result['error']}")
    return result["code"]


def run_auth(paste: bool = False) -> None:
    state = secrets.token_urlsafe(16)
    redirect = config.SITE_REDIRECT if paste else config.LOCAL_REDIRECT
    url = authorize_url(redirect, state)
    if paste:
        print("Opening Oura in your browser. After you approve, copy the code from the Guinea Pig page.")
        webbrowser.open(url)
        code = input("Paste the code: ").strip()
    else:
        code = _wait_for_local_code(state, url)
    exchange_code(code, redirect)
    print(f"Connected. Token saved to {token_path()}")
