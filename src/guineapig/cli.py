"""Command line: gp auth, gp pull, gp build."""

import argparse
from datetime import date, timedelta

from . import auth, config, eightsleep, oura, store


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(prog="gp", description="Guinea Pig: pull Oura data and store it locally.")
    sub = p.add_subparsers(dest="cmd", required=True)

    a = sub.add_parser("auth", help="Connect your Oura account.")
    a.add_argument("--paste", action="store_true",
                   help="Use the website callback page and paste the code, instead of a localhost redirect.")

    pl = sub.add_parser("pull", help="Fetch Oura data into the raw store, then rebuild tables.")
    pl.add_argument("--start", type=date.fromisoformat, help="First day (YYYY-MM-DD). Default: --days ago.")
    pl.add_argument("--end", type=date.fromisoformat, help="Last day (YYYY-MM-DD). Default: tomorrow.")
    pl.add_argument("--days", type=int, default=7, help="Days to re-fetch when --start is not given. Default 7.")
    pl.add_argument("--only", help="Comma-separated endpoints. Default: all.")
    pl.add_argument("--sandbox", action="store_true", help="Use Oura's sandbox data instead of yours.")
    pl.add_argument("--no-build", action="store_true", help="Skip rebuilding tables.")
    pl.add_argument("--source", choices=["all", "oura", "eightsleep"], default="all",
                    help="Which device to pull. 'all' skips Eight Sleep if its credentials are missing.")

    sub.add_parser("build", help="Rebuild Parquet tables and the DuckDB file from the raw store.")

    ds = sub.add_parser("dash", help="Open the dashboard in your browser (local only).")
    ds.add_argument("--port", type=int, default=8770)
    ds.add_argument("--no-open", action="store_true", help="Don't open a browser.")

    args = p.parse_args(argv)
    data = config.data_dir()

    if args.cmd == "auth":
        auth.run_auth(paste=args.paste)
    elif args.cmd == "pull":
        end = args.end or date.today() + timedelta(days=1)
        start = args.start or end - timedelta(days=args.days)
        raw = data / ("raw-sandbox" if args.sandbox else "raw")
        endpoints = args.only.split(",") if args.only else None
        unknown = set(endpoints or []) - set(oura.ALL_ENDPOINTS)
        if unknown:
            raise SystemExit(f"Unknown endpoints: {', '.join(sorted(unknown))}")
        print(f"Pulling {start} to {end} into {raw}")
        failures: dict = {}
        if args.source in ("all", "oura"):
            failures = oura.pull(oura.Oura(sandbox=args.sandbox), start, end, raw, endpoints)
        if args.source in ("all", "eightsleep") and not args.sandbox and not endpoints:
            if eightsleep.credentials():
                try:
                    eightsleep.pull(eightsleep.EightSleep(), start, end, raw)
                except eightsleep.EightSleepError as e:
                    print(f"{eightsleep.SOURCE}: failed (HTTP {e.status})")
                    failures[eightsleep.SOURCE] = e.status
            elif args.source == "eightsleep":
                raise SystemExit("Eight Sleep credentials missing: " + ", ".join(eightsleep.missing_credentials()))
            else:
                print(f"{eightsleep.SOURCE}: skipped (no credentials)")
        if not args.no_build and not args.sandbox:
            print(f"Database: {store.build(data)}")
        if failures:
            raise SystemExit(f"{len(failures)} endpoint(s) failed: "
                             + ", ".join(f"{k} ({v})" for k, v in failures.items()))
    elif args.cmd == "build":
        print(f"Database: {store.build(data)}")
    elif args.cmd == "dash":
        from . import dash
        dash.serve(port=args.port, open_browser=not args.no_open)


if __name__ == "__main__":
    main()
