"""Tests use synthetic data only. Never point them at a real Oura account."""

import json
import stat
import time
from datetime import date
from urllib.parse import parse_qs, urlparse

import duckdb
import httpx
import pytest

from guineapig import auth, config, oura, store


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("GUINEA_PIG_DATA", str(tmp_path / "data"))
    monkeypatch.setenv("OURA_CLIENT_SECRET", "test-secret")


def fresh_tokens():
    return {"access_token": "A1", "refresh_token": "R1", "expires_at": time.time() + 3600}


def test_local_times_keep_wall_clock_and_offset():
    rec = store.add_local_times({"bedtime_start": "2026-11-01T23:15:00-08:00", "day": "2026-11-02"})
    assert rec["bedtime_start_local"] == "2026-11-01T23:15:00"
    assert rec["bedtime_start_utc_offset"] == "-08:00"
    assert "day_local" not in rec


def sleep_doc(i, score=80):
    return {"id": f"sleep-{i}", "day": f"2026-11-{i:02d}", "average_hrv": score,
            "bedtime_start": "2026-11-01T23:15:00-08:00",
            "heart_rate": {"interval": 300.0, "items": [55.0, None, 54.0], "timestamp": "2026-11-01T23:00:00-08:00"}}


def make_client(handler, tokens=None):
    slept = []
    c = oura.Oura(http=httpx.Client(transport=httpx.MockTransport(handler)),
                  tokens=tokens or fresh_tokens(), sleep=slept.append)
    return c, slept


def test_authorize_url_has_scopes_and_redirect():
    url = auth.authorize_url(config.LOCAL_REDIRECT, "st")
    q = parse_qs(urlparse(url).query)
    assert q["scope"] == [config.SCOPES]
    assert "email" not in q["scope"][0].split()
    assert q["redirect_uri"] == ["http://localhost:8765/callback"]
    assert q["state"] == ["st"] and q["response_type"] == ["code"]


def test_local_server_answers_ipv4_and_ipv6(monkeypatch):
    import threading
    srv = auth.LocalServer(("::", 0), auth.BaseHTTPRequestHandler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        for host in ("127.0.0.1", "[::1]"):
            r = httpx.get(f"http://{host}:{port}/")
            assert r.status_code == 501  # reached our server; base handler has no GET
    finally:
        srv.shutdown()
        srv.server_close()


def test_local_server_refuses_a_busy_port():
    srv = auth.LocalServer(("::", 0), auth.BaseHTTPRequestHandler)
    try:
        with pytest.raises(OSError):
            auth.LocalServer(("::", srv.server_address[1]), auth.BaseHTTPRequestHandler)
    finally:
        srv.server_close()


def test_token_file_is_private():
    auth.save_tokens({"access_token": "a", "refresh_token": "r", "expires_in": 100})
    mode = stat.S_IMODE(auth.token_path().stat().st_mode)
    assert mode == 0o600


def test_pagination_retry_refresh_and_failures(tmp_path):
    calls = {"daily_sleep": 0, "sleep": 0}

    def handler(req: httpx.Request):
        path = req.url.path
        if path == "/oauth/token":
            body = parse_qs(req.content.decode())
            assert body["grant_type"] == ["refresh_token"] and body["refresh_token"] == ["R1"]
            return httpx.Response(200, json={"access_token": "A2", "refresh_token": "R2", "expires_in": 3600})
        ep = path.rsplit("/", 1)[-1]
        token = req.headers["Authorization"].split()[1]
        if ep == "sleep":
            calls["sleep"] += 1
            if calls["sleep"] == 1:
                return httpx.Response(401)  # expired: client must refresh and retry
            assert token == "A2"
            if req.url.params.get("next_token") == "p2":
                return httpx.Response(200, json={"data": [sleep_doc(3)], "next_token": None})
            return httpx.Response(200, json={"data": [sleep_doc(1), sleep_doc(2)], "next_token": "p2"})
        if ep == "daily_sleep":
            calls["daily_sleep"] += 1
            if calls["daily_sleep"] == 1:
                return httpx.Response(429, headers={"Retry-After": "7"})
            return httpx.Response(200, json={"data": [{"id": "ds-1", "day": "2026-11-01", "score": 81}], "next_token": None})
        if ep == "vO2_max":
            return httpx.Response(403)
        if ep == "personal_info":
            return httpx.Response(200, json={"id": "me", "age": 40})
        if ep == "heartrate":
            assert "start_datetime" in req.url.params
            return httpx.Response(200, json={"data": [{"bpm": 60, "source": "awake", "timestamp": "2026-11-01T08:00:00+00:00"}], "next_token": None})
        return httpx.Response(200, json={"data": [], "next_token": None})

    client, slept = make_client(handler)
    raw = tmp_path / "raw"
    logs = []
    failures = oura.pull(client, date(2026, 11, 1), date(2026, 11, 8), raw, log=logs.append)

    assert failures == {"vO2_max": 403}
    assert slept == [7.0]
    assert client.tok["access_token"] == "A2"
    saved = json.loads(auth.token_path().read_text())
    assert saved["refresh_token"] == "R2"

    sleep_files = list((raw / "sleep").glob("*.json"))
    assert len(sleep_files) == 1
    doc = json.loads(sleep_files[0].read_text())
    assert len(doc["pages"]) == 2 and doc["params"] == {"start_date": "2026-11-01", "end_date": "2026-11-08"}
    assert (raw / "personal_info").exists() and not (raw / "vO2_max").exists()
    assert "sleep: 3 records" in logs
    assert not any("55.0" in line or "81" in line for line in logs)  # counts only, no values


def test_gated_endpoints_are_not_pulled_by_default(tmp_path):
    hit = []

    def handler(req):
        hit.append(req.url.path.rsplit("/", 1)[-1])
        return httpx.Response(200, json={"data": [], "next_token": None, "id": "me"})

    client, _ = make_client(handler)
    oura.pull(client, date(2026, 11, 1), date(2026, 11, 2), tmp_path / "raw", log=lambda _: None)
    assert not set(hit) & set(oura.GATED_ENDPOINTS)
    assert set(hit) == set(oura.DEFAULT_ENDPOINTS)


def eight_creds():
    return {"email": "e@x", "password": "pw", "app_client_id": "cid", "app_client_secret": "csec"}


def test_eightsleep_login_trends_relogin_and_build(tmp_path):
    from guineapig import eightsleep
    seen = {"logins": 0, "trends": []}

    def handler(req: httpx.Request):
        if req.url.host == "auth-api.8slp.net":
            body = json.loads(req.content)
            assert body["grant_type"] == "password" and body["username"] == "e@x" and body["client_id"] == "cid"
            seen["logins"] += 1
            return httpx.Response(200, json={"access_token": f"T{seen['logins']}", "expires_in": 3600, "userId": "u1"})
        assert req.url.path == "/v1/users/u1/trends"
        assert "content-type" not in req.headers  # the Eight Sleep edge rejects bodyless GETs with one
        seen["trends"].append(dict(req.url.params))
        if req.headers["authorization"] == "Bearer T1" and len(seen["trends"]) == 1:
            return httpx.Response(401)  # stale token: client must sign in again
        frm = req.url.params["from"]
        return httpx.Response(200, json={"days": [{"day": frm, "score": 80, "snoreDuration": 600,
                                                    "sessions": [{"timeseries": {"tempBedC": [["t", 30.1]]}}]}]})

    client = eightsleep.EightSleep(http=httpx.Client(transport=httpx.MockTransport(handler)),
                                   creds=eight_creds(), sleep=lambda s: None)
    raw = tmp_path / "data" / "raw"
    n = eightsleep.pull(client, date(2026, 10, 1), date(2026, 11, 15), raw, tz="America/New_York", log=lambda _: None)
    assert n == 2 and seen["logins"] == 2
    assert seen["trends"][-1]["model-version"] == "v2" and seen["trends"][-1]["tz"] == "America/New_York"
    assert stat.S_IMODE(eightsleep.token_path().stat().st_mode) == 0o600

    # A later fetch revises one night; the table keeps one row per night, latest wins.
    store.write_raw(raw, eightsleep.SOURCE, "29990101T000000Z", "x", {}, [{"days": [{"day": "2026-10-01", "score": 91}]}])
    con = duckdb.connect(str(store.build(tmp_path / "data", log=lambda _: None)), read_only=True)
    assert con.execute("SELECT day::VARCHAR, score FROM eightsleep_trends ORDER BY day").fetchall() == [
        ("2026-10-01", 91), ("2026-10-31", 80)]


def test_dashboard_api_nights_and_night(tmp_path):
    from guineapig import dash
    data = tmp_path / "data"
    raw = data / "raw"
    # 30-second stages: 2 min awake (latency), sleep, a 6-min wake, sleep, final wake.
    p30 = "4444" + "2222111122" * 6 + "4" * 12 + "2233" * 10 + "44"
    night = {**sleep_doc(2), "type": "long_sleep", "total_sleep_duration": 25200, "deep_sleep_duration": 3000,
             "rem_sleep_duration": 5400, "efficiency": 85, "latency": 600, "awake_time": 3600,
             "lowest_heart_rate": 52, "average_heart_rate": 58.0, "sleep_algorithm_version": "v2",
             "bedtime_start": "2026-11-01T23:00:00-05:00", "bedtime_end": "2026-11-02T07:00:00-05:00",
             "sleep_phase_30_sec": p30, "sleep_phase_5_min": "4211223", "hrv": {"interval": 300.0, "items": [20.0, 22.0], "timestamp": "2026-11-01T23:00:00-05:00"}}
    store.write_raw(raw, "sleep", "20261202T000000Z", "a", {}, [{"data": [night]}])
    store.write_raw(raw, "enhanced_tag", "20261202T000000Z", "a", {}, [{"data": [
        {"id": "t1", "tag_type_code": "tag_generic_magnesium", "custom_name": None, "start_day": "2026-11-01", "start_time": "2026-11-01T20:05:59-05:00"}]}])
    store.write_raw(raw, "eightsleep_trends", "20261202T000000Z", "a", {}, [{"days": [{
        "day": "2026-11-02", "snoreDuration": 600, "heavySnoreDuration": 300, "deepDuration": 4200, "wasoDuration": 600,
        "wakeupCount": 1, "sleepDuration": 25000, "remDuration": 5000, "lightDuration": 15000, "deepPercent": 0.17,
        "snorePercent": 2, "heavySnorePercent": 1, "mitigationEvents": 0, "score": 80,
        "sleepStart": "2026-11-01T23:10:00-05:00", "sleepEnd": "2026-11-02T06:50:00-05:00",
        "presenceStart": "2026-11-01T23:00:00-05:00", "presenceEnd": "2026-11-02T07:00:00-05:00",
        "sleepQualityScore": {"heartRate": {"current": 55.0}, "hrv": {"current": 25.0}, "respiratoryRate": {"current": 14.0}},
        "sessions": [{"ts": "2026-11-01T23:05:00-05:00", "stages": [{"stage": "light", "duration": 600}, {"stage": "deep", "duration": 1200}],
                      "snoring": [{"intensity": "none", "duration": 300}, {"intensity": "heavy", "duration": 120}],
                      "timeseries": {"tempBedC": [["2026-11-01T23:05:00-05:00", 30.0], ["2026-11-02T00:05:00-05:00", 28.0],
                                                   ["2026-11-02T01:05:00-05:00", 26.0], ["2026-11-02T02:05:00-05:00", 34.0]],
                                     "tempRoomC": [["2026-11-01T23:05:00-05:00", 20.0]]}}]}]}])
    store.write_raw(raw, "daily_sleep", "20261202T000000Z", "a", {}, [{"data": [
        {"id": "ds1", "day": "2026-11-02", "score": 81, "timestamp": "2026-11-02T00:00:00-05:00"}]}])
    db = store.build(data, log=lambda _: None)

    rows = dash.nights(db)["nights"]
    assert rows[0]["sleep_score"] == 81 and rows[0]["readiness_score"] is None
    assert len(rows) == 1
    r = rows[0]
    assert r["night_of"] == "Sun" and r["tags"] == ["magnesium"]
    assert r["wakes_ge5"] == 1 and r["deep_min"] == 50
    assert r["es_heavy_snore_min"] == 5 and r["es_deep_min"] == 70
    assert r["es_bed_temp_3h"] == pytest.approx(82.4) and r["es_bed_temp"] == pytest.approx(85.1)
    assert r["es_room_temp"] == pytest.approx(68.0)

    d = dash.night(db, date(2026, 11, 2))
    assert d["oura"]["phases"] == "4211223" and d["oura"]["utc_offset"] == "-05:00"
    assert d["eightsleep"]["snoring"][1]["intensity"] == "heavy"
    assert d["eightsleep"]["start"] == pytest.approx(d["oura"]["start"] + 300)
    assert len(d["eightsleep"]["bed_temp"]) == 4 and d["eightsleep"]["bed_temp"][0][1] == pytest.approx(86.0)
    assert d["eightsleep"]["bed_temp"][1][0] - d["eightsleep"]["bed_temp"][0][0] == 3600
    json.dumps(d, default=str)  # serializable as the server sends it


def test_windows_cover_range_in_30_day_chunks():
    w = list(oura.windows(date(2026, 1, 1), date(2026, 3, 15)))
    assert w[0] == (date(2026, 1, 1), date(2026, 1, 31))
    assert w[-1][1] == date(2026, 3, 15)
    assert all(a[1] == b[0] for a, b in zip(w, w[1:]))


def test_raw_files_are_never_overwritten(tmp_path):
    store.write_raw(tmp_path, "sleep", "20261201T000000Z", "all", {}, [])
    with pytest.raises(FileExistsError):
        store.write_raw(tmp_path, "sleep", "20261201T000000Z", "all", {}, [])


def test_build_keeps_latest_version_of_each_record(tmp_path):
    data = tmp_path / "data"
    raw = data / "raw"
    store.write_raw(raw, "sleep", "20261201T000000Z", "a", {}, [{"data": [sleep_doc(1, 70), sleep_doc(2, 71)]}])
    store.write_raw(raw, "sleep", "20261202T000000Z", "a", {}, [{"data": [sleep_doc(2, 99)]}])  # Oura revised night 2
    hr = [{"bpm": 60, "source": "awake", "timestamp": "2026-11-01T08:00:00+00:00"}]
    store.write_raw(raw, "heartrate", "20261201T000000Z", "a", {}, [{"data": hr}])
    store.write_raw(raw, "heartrate", "20261202T000000Z", "a", {}, [{"data": hr}])
    store.write_raw(raw, "personal_info", "20261201T000000Z", "all", {}, [{"id": "me", "age": 40}])

    db = store.build(data, log=lambda _: None)
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute("SELECT id, average_hrv FROM sleep ORDER BY id").fetchall()
    assert rows == [("sleep-1", 70), ("sleep-2", 99)]
    assert con.execute("SELECT count(*) FROM heartrate").fetchone() == (1,)
    assert con.execute("SELECT age FROM personal_info").fetchone() == (40,)
    # Local wall-clock time survives the build; heartrate (UTC samples) gets no local column.
    assert "timestamp_local" not in [r[0] for r in con.execute("DESCRIBE heartrate").fetchall()]
    # Nested sleep series stay queryable.
    assert con.execute("SELECT len(heart_rate.items) FROM sleep WHERE id = 'sleep-1'").fetchone() == (3,)


def test_build_drops_records_deleted_at_the_source(tmp_path):
    raw = tmp_path / "raw"
    tag = lambda i, day, name: {"id": i, "start_day": day, "custom_name": name, "tag_type_code": "custom"}
    store.write_raw(raw, "enhanced_tag", "20261202T000000Z", "a", {"start_date": "2026-11-25", "end_date": "2026-12-03"},
                    [{"data": [tag("old", "2026-12-02", "mispeled"), tag("edge", "2026-11-27", "x"), tag("before", "2026-11-26", "y")]}])
    # The next pull no longer returns "old" (deleted in the app) or "edge" (on the range's first day).
    store.write_raw(raw, "enhanced_tag", "20261203T000000Z", "a", {"start_date": "2026-11-27", "end_date": "2026-12-04"},
                    [{"data": [tag("new", "2026-12-02", "misspelled")]}])
    names = sorted(r["custom_name"] for r in store.latest_records(raw / "enhanced_tag"))
    assert names == ["misspelled", "x", "y"]  # deleted one gone; boundary and out-of-range ones kept
