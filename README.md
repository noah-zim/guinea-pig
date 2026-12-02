# Guinea Pig

Randomized sleep experiments you run on yourself. Site: https://noah-zim.github.io/guinea-pig/

This repo holds the website (the HTML at the root) and `gp`, a command-line tool that pulls Oura data onto
your own machine.

## Setup

Needs [uv](https://docs.astral.sh/uv/). Store the Oura client secret in the macOS Keychain once:

```bash
security add-generic-password -s guinea-pig-oura -a client_secret -w
```

Then connect your Oura account:

```bash
uv run gp auth
```

If the localhost redirect fails, use `uv run gp auth --paste`. It sends Oura back to the website's callback
page, which shows a code to paste into the terminal.

## Pulling data

```bash
uv run gp pull                      # last 7 days, then rebuild tables
uv run gp pull --start 2020-01-01   # backfill
uv run gp build                     # rebuild tables from raw only
```

## Where data lives

Everything goes in `~/guinea-pig-data` (override with `GUINEA_PIG_DATA`). Nothing goes in this repo.

- `raw/<endpoint>/<fetched_at>_<range>.json`: every API response, written once and never changed.
- `tables/<endpoint>.parquet`: the latest version of each record, rebuilt from raw.
- `guinea-pig.duckdb`: one view per endpoint over the Parquet tables.
- `oura-token.json`: the OAuth token, readable only by you.

Each pull re-fetches the last 7 days because Oura revises recent records. Raw keeps every version.
Tables keep the latest.

Three endpoints (`daily_resilience`, `ring_battery_level`, `ring_configuration`) return 401 for this
app, so the default pull skips them. `--only` still requests them.

## Daily pull

```bash
scripts/schedule.sh            # install: gp pull every day at 11:00
scripts/schedule.sh 9          # or at 09:00
scripts/schedule.sh --remove   # uninstall
```

This installs a launchd job. If the Mac is asleep at that hour, it runs on wake. Output goes to
`~/guinea-pig-data/logs/pull.log`. To run it now: `launchctl kickstart gui/$(id -u)/com.guinea-pig.pull`.

## Dashboard

```bash
uv run gp dash
```

Opens a local dashboard at http://127.0.0.1:8770 with three tabs: Trends, Last night (both devices'
stages, snoring, and heart rate minute by minute), and Compare (two groups of nights, any outcome).
It reads the DuckDB file read-only and serves only to this machine.

## Querying

Install the DuckDB command line (`brew install duckdb`) at the same version as the Python package
(`uv run python -c "import duckdb; print(duckdb.__version__)"`).

```bash
duckdb -readonly ~/guinea-pig-data/guinea-pig.duckdb
```

Open it read-only, or close it before a pull. DuckDB allows one writer, and the pull rebuilds the file.
The Parquet files in `tables/` also open directly in R, pandas, or polars.

## Tests

```bash
uv run pytest
```

Tests use synthetic data only.
