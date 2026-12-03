"""Raw storage and the analysis tables built from it.

Layout under the data directory:
  raw/<endpoint>/<fetched_at>_<range>.json   one file per request, written once, never changed
  tables/<endpoint>.parquet                   latest version of each record, rebuilt from raw
  guinea-pig.duckdb                           views over the Parquet tables
"""

import json
import re
import tempfile
from pathlib import Path

import duckdb


def write_raw(raw_dir: Path, endpoint: str, fetched_at: str, label: str, params: dict, pages: list[dict]) -> Path:
    d = raw_dir / endpoint
    d.mkdir(parents=True, exist_ok=True)
    path = d / f"{fetched_at}_{label}.json"
    doc = {
        "endpoint": endpoint,
        "fetched_at": fetched_at,
        "params": {k: v for k, v in params.items() if k != "next_token"},
        "pages": pages,
    }
    with open(path, "x") as f:  # "x": refuse to overwrite an existing raw file
        json.dump(doc, f)
    return path


def _key(rec: dict) -> str:
    if rec.get("id"):
        return rec["id"]
    if rec.get("day"):  # Eight Sleep trends: one record per night, no id
        return rec["day"]
    if rec.get("timestamp"):  # heartrate, battery: no id, one sample per timestamp and source
        return json.dumps([rec["timestamp"], rec.get("source")])
    return json.dumps(rec, sort_keys=True)


_OFFSET_TS = re.compile(r"^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?)([+-]\d\d:\d\d)$")

# These report UTC samples, not the wearer's local time, so a "_local" column would mislead.
_UTC_ENDPOINTS = {"heartrate", "ring_battery_level"}


def add_local_times(rec: dict) -> dict:
    """For each timestamp with a UTC offset, add <field>_local: the wall-clock time where it happened.

    DuckDB stores TIMESTAMPTZ as an instant and drops the offset. Bedtime analysis needs the
    clock time in the timezone you were in that night.
    """
    extra = {}
    for k, v in rec.items():
        if isinstance(v, str):
            m = _OFFSET_TS.match(v)
            if m:
                extra[f"{k}_local"] = m.group(1)
                extra[f"{k}_utc_offset"] = m.group(2)
    return {**rec, **extra}


def _record_day(rec: dict) -> str | None:
    return rec.get("day") or rec.get("start_day")


def latest_records(endpoint_dir: Path) -> list[dict]:
    """Merge every raw file for one endpoint. Later fetches win, so Oura's revisions replace old values.

    Deletions: a later fetch returns everything that still exists in its date range. So when it
    covers a day, records from that day that it did not return were deleted at the source (a tag
    removed in the Oura app, say) and are dropped. Only days strictly inside the range count, which
    leaves a one-day margin for how each API matches its range ends.
    """
    records: dict[str, dict] = {}
    for f in sorted(endpoint_dir.glob("*.json")):  # names start with fetched_at, so this is time order
        doc = json.loads(f.read_text())
        params = doc.get("params") or {}
        start, end = params.get("start_date") or params.get("from"), params.get("end_date") or params.get("to")
        if start and end:
            for k in [k for k, r in records.items() if (d := _record_day(r)) and start < d[:10] < end]:
                del records[k]
        for page in doc["pages"]:
            if "data" in page:  # Oura collections
                items = page["data"]
            elif "days" in page:  # Eight Sleep trends
                items = page["days"]
            else:  # single documents
                items = [page]
            for rec in items:
                if endpoint_dir.name not in _UTC_ENDPOINTS:
                    rec = add_local_times(rec)
                records[_key(rec)] = {**rec, "_fetched_at": doc["fetched_at"]}
    return list(records.values())


# One flat row per Eight Sleep night. Durations in minutes. Field names from the trends API (model v2).
EIGHTSLEEP_NIGHTS_VIEW = """
CREATE OR REPLACE VIEW eightsleep_nights AS
SELECT day,
  sleepStart, sleepEnd, presenceStart, presenceEnd,
  sleepDuration / 60.0 AS sleep_min, deepDuration / 60.0 AS deep_min, remDuration / 60.0 AS rem_min,
  lightDuration / 60.0 AS light_min, deepPercent AS deep_pct, wasoDuration / 60.0 AS waso_min, wakeupCount AS wakeups,
  snoreDuration / 60.0 AS snore_min, heavySnoreDuration / 60.0 AS heavy_snore_min,
  snorePercent AS snore_pct, heavySnorePercent AS heavy_snore_pct, mitigationEvents AS snore_mitigation_events,
  sleepQualityScore.heartRate."current" AS heart_rate, sleepQualityScore.hrv."current" AS hrv,
  sleepQualityScore.respiratoryRate."current" AS breathing_rate,
  list_avg(list_transform(sessions[1].timeseries.tempBedC, lambda x: x[2]::DOUBLE)) AS bed_temp_c,
  list_avg(list_transform(sessions[1].timeseries.tempBedC[1:3], lambda x: x[2]::DOUBLE)) AS bed_temp_first3h_c,
  list_avg(list_transform(sessions[1].timeseries.tempRoomC, lambda x: x[2]::DOUBLE)) AS room_temp_c,
  score
FROM eightsleep_trends
"""


def _q(path: Path) -> str:
    return "'" + str(path).replace("'", "''") + "'"


def build(data_dir: Path, log=print) -> Path:
    raw, tables = data_dir / "raw", data_dir / "tables"
    tables.mkdir(parents=True, exist_ok=True)
    db_path = data_dir / "guinea-pig.duckdb"
    con = duckdb.connect(str(db_path))
    for ep_dir in sorted(p for p in raw.iterdir() if p.is_dir()) if raw.exists() else []:
        recs = latest_records(ep_dir)
        if not recs:
            continue
        out = tables / f"{ep_dir.name}.parquet"
        with tempfile.NamedTemporaryFile("w", suffix=".ndjson", delete=False) as tmp:
            for r in recs:
                tmp.write(json.dumps(r) + "\n")
        try:
            con.execute(
                f"COPY (SELECT * FROM read_json_auto({_q(Path(tmp.name))}, format='newline_delimited', sample_size=-1))"
                f" TO {_q(out)} (FORMAT parquet)"
            )
        finally:
            Path(tmp.name).unlink()
        con.execute(f'CREATE OR REPLACE VIEW "{ep_dir.name}" AS SELECT * FROM read_parquet({_q(out)})')
        log(f"{ep_dir.name}: {len(recs)} rows")
    if (tables / "eightsleep_trends.parquet").exists():
        try:
            con.execute(EIGHTSLEEP_NIGHTS_VIEW)
        except duckdb.Error as e:  # the unofficial API changed shape; keep the raw table usable
            log(f"eightsleep_nights: skipped ({str(e).splitlines()[0]})")
    con.close()
    return db_path
