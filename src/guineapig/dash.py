"""Local dashboard: `gp dash` serves a page and a small JSON API over the DuckDB file.

Everything stays on this machine: the server listens on 127.0.0.1 only, and opens the
database read-only for each request so `gp pull` can still write between requests.
"""

import json
import re
import webbrowser
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import duckdb

from . import config

WEB = Path(__file__).parent / "web"
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml"}

# One row per main night (Oura long_sleep with the most sleep), plus early-night summaries.
NIGHTS_SQL = """
WITH s AS (SELECT *, row_number() OVER (PARTITION BY day ORDER BY total_sleep_duration DESC) rn
           FROM sleep WHERE type = 'long_sleep'),
m AS (SELECT * FROM s WHERE rn = 1),
x AS (SELECT id, unnest(heart_rate.items) hr, unnest(hrv.items) hv, generate_subscripts(heart_rate.items, 1) i FROM m),
per AS (SELECT id, avg(hr) FILTER (WHERE i <= 48) hr_first4h, avg(hv) FILTER (WHERE i <= 24) hrv_first2h
        FROM x GROUP BY id)
SELECT m.day, m.bedtime_start_local AS bedtime, m.bedtime_end_local AS waketime,
  total_sleep_duration / 3600.0 AS sleep_h, deep_sleep_duration / 60.0 AS deep_min,
  rem_sleep_duration / 60.0 AS rem_min, efficiency, latency / 60.0 AS latency_min, awake_time / 60.0 AS awake_min,
  average_hrv AS hrv, lowest_heart_rate AS lowest_hr, average_heart_rate AS avg_hr,
  per.hr_first4h, per.hrv_first2h, sleep_phase_30_sec, sleep_algorithm_version AS algo
FROM m LEFT JOIN per USING (id) ORDER BY m.day
"""

ES_SQL = """SELECT day, snore_min, heavy_snore_min, deep_min, waso_min, wakeups, heart_rate, hrv,
            bed_temp_c, bed_temp_first3h_c, room_temp_c FROM eightsleep_nights"""


def to_f(c):
    """Eight Sleep reports Celsius; the dashboard shows Fahrenheit."""
    return None if c is None else round(c * 9 / 5 + 32, 2)


def es_fields(e: dict) -> dict:
    return {"es_snore_min": e.get("snore_min"), "es_heavy_snore_min": e.get("heavy_snore_min"),
            "es_deep_min": e.get("deep_min"), "es_waso_min": e.get("waso_min"), "es_wakeups": e.get("wakeups"),
            "es_heart_rate": e.get("heart_rate"), "es_hrv": e.get("hrv"),
            "es_bed_temp": to_f(e.get("bed_temp_c")), "es_bed_temp_3h": to_f(e.get("bed_temp_first3h_c")),
            "es_room_temp": to_f(e.get("room_temp_c"))}

# Oura's headline scores, one per day (latest record if Oura sent more than one).
SCORES_SQL = """SELECT day, arg_max(score, timestamp) AS score FROM {table} GROUP BY day"""

# Tags are entered in the evening; they belong to the night that ends the next morning.
TAGS_SQL = """SELECT start_day + 1 AS day,
  list(DISTINCT lower(coalesce(custom_name, regexp_replace(tag_type_code, '^tag_(generic|sleep)_', '')))) AS tags
FROM enhanced_tag GROUP BY 1"""


def wake_stats(phases_30s: str | None):
    """Count awakenings of 5+ minutes between sleep onset and final waking, from Oura's 30-second stages."""
    if not phases_30s:
        return None, None
    first = next((i for i, ch in enumerate(phases_30s) if ch != "4"), None)
    last = max(phases_30s.rfind(c) for c in "123")
    if first is None or last <= first:
        return None, None
    core = phases_30s[first:last + 1]
    runs = [len(m.group()) for m in re.finditer("4+", core)]
    return sum(r >= 10 for r in runs), core.count("4") * 0.5


def _rows(con, sql):
    cur = con.execute(sql)
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


def _has(con, name: str) -> bool:
    return bool(con.execute("SELECT count(*) FROM duckdb_views() WHERE view_name = ?", [name]).fetchone()[0])


def nights(db_path: Path) -> dict:
    con = duckdb.connect(str(db_path), read_only=True)
    try:
        rows = _rows(con, NIGHTS_SQL) if _has(con, "sleep") else []
        es = {r["day"]: r for r in _rows(con, ES_SQL)} if _has(con, "eightsleep_nights") else {}
        tags = {r["day"]: r["tags"] for r in _rows(con, TAGS_SQL)} if _has(con, "enhanced_tag") else {}
        scores = {t: ({r["day"]: r["score"] for r in _rows(con, SCORES_SQL.format(table=t))} if _has(con, t) else {})
                  for t in ("daily_sleep", "daily_readiness")}
    finally:
        con.close()
    out, seen = [], set()
    for r in rows:
        wakes, waso = wake_stats(r.pop("sleep_phase_30_sec"))
        e = es.get(r["day"], {})
        out.append({
            **r, "wakes_ge5": wakes, "waso_min": waso,
            "sleep_score": scores["daily_sleep"].get(r["day"]), "readiness_score": scores["daily_readiness"].get(r["day"]),
            "night_of": (r["day"] - timedelta(days=1)).strftime("%a"),
            **es_fields(e), "tags": tags.get(r["day"]) or [],
        })
        seen.add(r["day"])
    for d, e in es.items():  # Eight Sleep nights without an Oura night
        if d not in seen:
            out.append({"day": d, "night_of": (d - timedelta(days=1)).strftime("%a"), "tags": tags.get(d) or [], **es_fields(e)})
    out.sort(key=lambda r: r["day"])
    return {"nights": out}


def _epoch(ts) -> float | None:
    if ts is None:
        return None
    if isinstance(ts, datetime):
        return ts.timestamp()
    return datetime.fromisoformat(str(ts).replace("Z", "+00:00")).timestamp()


def _temps(series) -> list:
    """[[timestamp, celsius], ...] -> [[epoch seconds, fahrenheit], ...], skipping unreadable points."""
    out = []
    for p in series or []:
        try:  # DuckDB hands these back as JSON text, e.g. '"2026-11-01T23:05:00Z"' and '30.5'
            ts, c = (json.loads(v) if isinstance(v, str) else v for v in p[:2])
            out.append([_epoch(ts), to_f(float(c))])
        except (TypeError, ValueError, IndexError):
            continue
    return out


def night(db_path: Path, day: date) -> dict:
    con = duckdb.connect(str(db_path), read_only=True)
    try:
        o = None
        if _has(con, "sleep"):
            r = _rows(con, f"""
              SELECT bedtime_start, bedtime_end, bedtime_start_local, bedtime_start_utc_offset AS utc_offset,
                     sleep_phase_5_min AS phases, heart_rate.interval AS hr_interval, heart_rate.items AS hr_items,
                     heart_rate.timestamp AS hr_start
              FROM sleep WHERE type = 'long_sleep' AND day = DATE '{day.isoformat()}'
              ORDER BY total_sleep_duration DESC LIMIT 1""")
            o = r[0] if r else None
        es = None
        if _has(con, "eightsleep_trends"):
            r = con.execute(f"SELECT sessions FROM eightsleep_trends WHERE day = DATE '{day.isoformat()}'").fetchone()
            sessions = (r[0] if r else None) or []
            if sessions:
                s = max(sessions, key=lambda s: len(s.get("stages") or []))
                ts = s.get("timeseries") or {}
                es = {"start": _epoch(s.get("ts")), "stages": s.get("stages") or [], "snoring": s.get("snoring") or [],
                      "bed_temp": _temps(ts.get("tempBedC")), "room_temp": _temps(ts.get("tempRoomC"))}
    finally:
        con.close()
    out = {"day": day.isoformat(), "oura": None, "eightsleep": es}
    if o:
        out["oura"] = {
            "start": _epoch(o["bedtime_start"]), "end": _epoch(o["bedtime_end"]),
            "start_local": o["bedtime_start_local"], "utc_offset": o["utc_offset"], "phases": o["phases"],
            "hr": {"start": _epoch(o["hr_start"]), "interval": o["hr_interval"], "items": o["hr_items"]},
        }
    return out


class Handler(BaseHTTPRequestHandler):
    db_path: Path = Path()

    def log_message(self, *args):
        pass

    def _send(self, code: int, body: bytes, ctype: str):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code: int, obj):
        self._send(code, json.dumps(obj, default=str).encode(), "application/json")

    def do_GET(self):
        u = urlparse(self.path)
        try:
            if u.path == "/api/nights":
                return self._json(200, nights(self.db_path))
            if u.path == "/api/night":
                day = date.fromisoformat(parse_qs(u.query).get("day", [""])[0])
                return self._json(200, night(self.db_path, day))
        except duckdb.IOException:
            return self._json(503, {"error": "The database is busy, probably a pull is running. Try again in a minute."})
        except ValueError:
            return self._json(400, {"error": "Bad request."})
        name = "index.html" if u.path in ("/", "") else u.path.lstrip("/")
        f = (WEB / name).resolve()
        if WEB.resolve() not in f.parents or not f.is_file():
            return self._send(404, b"Not found", "text/plain")
        self._send(200, f.read_bytes(), TYPES.get(f.suffix, "application/octet-stream"))


def serve(port: int = 8770, open_browser: bool = True) -> None:
    db = config.data_dir() / "guinea-pig.duckdb"
    if not db.exists():
        raise SystemExit(f"No database at {db}. Run: gp pull")
    Handler.db_path = db
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    url = f"http://127.0.0.1:{port}/"
    print(f"Guinea Pig dashboard at {url}  (Ctrl+C to stop)")
    if open_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
