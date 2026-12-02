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

```bash
duckdb ~/guinea-pig-data/guinea-pig.duckdb -c "SELECT day, score FROM daily_sleep ORDER BY day DESC LIMIT 7"
```

## Tests

```bash
uv run pytest
```

Tests use synthetic data only.
