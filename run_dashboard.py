"""One command for the whole project: build, check, serve, open.

    python run_dashboard.py              rebuild what is out of date, check, open
    python run_dashboard.py --check      rebuild and check only (no server)
    python run_dashboard.py --force      rebuild the dashboard data even if fresh
    python run_dashboard.py --from-raw   also rerun stages 1-3 from Data/Raw
    python run_dashboard.py --no-browser serve without opening a browser tab
    python run_dashboard.py --port 8080  use another port

On Windows you can simply double-click open_dashboard.bat.

While the server runs, reloading the dashboard page repeats the freshness test,
so new data is rebuilt without restarting anything.
"""
from __future__ import annotations

import argparse
import functools
import http.server
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import webbrowser

from pipeline import config

# A change to any of these files means the generated data must be rebuilt.
BUILDERS = [config.ROOT / "pipeline" / name
            for name in ("config.py", "build_kpi_data.py", "build_network_data.py")]
OUTPUTS = [config.KPI_OUTPUT, config.NETWORK_JSON, config.NETWORK_JS]
BUILD_LOCK = threading.Lock()  # two page loads must not rebuild at the same time


# ----------------------------------------------------------------- freshness
def fingerprint() -> dict:
    """Content hashes of everything the generated files depend on."""
    return {
        "source": config.digest(config.SOURCE),
        "builders": {path.name: config.digest(path) for path in BUILDERS},
    }


def read_manifest() -> dict:
    """Return the record of the last build, or {} if there is none."""
    try:
        text = config.MANIFEST.read_text(encoding="utf-8")
        return json.loads(text.split("=", 1)[1].strip().rstrip(";"))
    except (OSError, IndexError, ValueError):
        return {}


def expected_numbers() -> dict:
    """Headline counts computed straight from the CSV with pandas.

    The browser recomputes the same counts from its own copy of the data and
    compares. A mismatch means the page is showing stale or damaged data.
    """
    import pandas as pd

    frame = pd.read_csv(config.SOURCE, usecols=["CANCELLED", "ARR_DELAY", "ORIGIN", "DEST"])
    completed = frame.CANCELLED.eq(0) & frame.ARR_DELAY.notna()
    return {
        "rows": int(len(frame)),
        "completed": int(completed.sum()),
        "late15": int((completed & frame.ARR_DELAY.ge(15)).sum()),
        "cancelled": int(frame.CANCELLED.eq(1).sum()),
        "airports": int(len(set(frame.ORIGIN) | set(frame.DEST))),
    }


def ensure_fresh_data(force: bool = False) -> None:
    """Stage 4: rebuild the browser data only when something actually changed."""
    if not config.SOURCE.exists():
        raise FileNotFoundError(
            f"Missing {config.relative(config.SOURCE)}. Run: python run_dashboard.py --from-raw")
    with BUILD_LOCK:
        current = fingerprint()
        manifest = read_manifest()
        stale = (force
                 or manifest.get("inputs") != current
                 or not all(path.exists() for path in OUTPUTS))
        if not stale:
            print("Data is up to date.")
            return

        from pipeline import build_kpi_data, build_network_data
        print("Building dashboard data...")
        build_kpi_data.main()
        build_network_data.main()
        record = {"inputs": current, "expected": expected_numbers()}
        config.write_atomic(config.MANIFEST,
                            "window.BUILD_MANIFEST = " + json.dumps(record, indent=1) + ";\n")


# -------------------------------------------------------------- stages 1 to 3
def rebuild_from_raw(force: bool) -> None:
    """Rerun sampling, joining and the feature-engineering notebook."""
    from pipeline import prepare_dataset, sample_raw_data

    missing = [m for m in config.MONTHS if not (config.RAW_DIR / f"{m}_2025.csv").exists()]
    if missing:
        raise FileNotFoundError(f"Data/Raw is missing: {', '.join(missing)}")
    print("Stage 1: stratified sampling")
    sample_raw_data.main(force=force)
    print("Stage 2: joining lookups")
    prepare_dataset.main()
    print("Stage 3: feature engineering notebook")
    # The executed copy goes to a temporary folder; your notebook is not edited.
    with tempfile.TemporaryDirectory() as scratch:
        result = subprocess.run([
            sys.executable, "-m", "jupyter", "nbconvert", "--to", "notebook", "--execute",
            "--output-dir", scratch, str(config.NOTEBOOK)])
    if result.returncode != 0:
        raise RuntimeError(
            "The notebook did not run. Install it with  pip install nbconvert ipykernel  "
            f"or run {config.relative(config.NOTEBOOK)} by hand, then start again.")


# -------------------------------------------------------------------- checks
def run_checks() -> bool:
    """Run every test in tests/check_aggregates.py. Returns True if all pass."""
    print("Running checks...")
    suite = unittest.defaultTestLoader.loadTestsFromName("tests.check_aggregates")
    result = unittest.TextTestRunner(verbosity=1, stream=sys.stdout).run(suite)
    print("[OK] All checks passed." if result.wasSuccessful() else "[FAIL] Checks failed.")
    return result.wasSuccessful()


# -------------------------------------------------------------------- server
class Handler(http.server.SimpleHTTPRequestHandler):
    """Static file server that refreshes the data when the dashboard is opened."""

    def do_GET(self) -> None:
        if self.path.split("?")[0] in ("/dashboard/", "/dashboard/index.html"):
            try:
                ensure_fresh_data()
            except Exception as error:  # keep serving; the page reports the problem
                print(f"[FAIL] Refresh failed: {error}")
        super().do_GET()

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")  # never show a cached old build
        super().end_headers()

    def log_message(self, *args) -> None:
        pass  # keep the console readable


class Server(http.server.ThreadingHTTPServer):
    # On Windows, "reuse address" would let two servers share one port silently.
    allow_reuse_address = os.name != "nt"


def start_server(port: int) -> Server:
    """Bind to the requested port, or the next free one."""
    handler = functools.partial(Handler, directory=str(config.ROOT))
    for candidate in range(port, port + 10):
        try:
            return Server(("127.0.0.1", candidate), handler)
        except OSError:
            print(f"Port {candidate} is busy, trying the next one.")
    raise OSError(f"No free port between {port} and {port + 9}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Build, check and open the dashboard.")
    parser.add_argument("--check", action="store_true", help="build and check, then exit")
    parser.add_argument("--force", action="store_true", help="rebuild even if up to date")
    parser.add_argument("--from-raw", action="store_true", help="rerun from Data/Raw")
    parser.add_argument("--no-browser", action="store_true", help="do not open a browser")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()

    try:
        if args.from_raw:
            rebuild_from_raw(args.force)
        ensure_fresh_data(args.force)
    except Exception as error:
        print(f"[FAIL] {error}")
        return 1

    passed = run_checks()
    if args.check:
        return 0 if passed else 1
    if not passed:
        print("Opening the dashboard anyway so you can inspect it. Fix the failures above.")

    server = start_server(args.port)
    url = f"http://127.0.0.1:{server.server_address[1]}/dashboard/"
    print(f"Serving {url}  (press Ctrl+C to stop)")
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
