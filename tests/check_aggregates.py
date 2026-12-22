"""Independent checks: every generated file is compared with the source CSV.

Run directly with  python -m unittest tests.check_aggregates -v
run_dashboard.py also runs these automatically before opening the dashboard.
"""
from __future__ import annotations

import base64
import json
import re
import unittest

import numpy as np
import pandas as pd

from pipeline import config

CAUSES = ["CARRIER_DELAY", "WEATHER_DELAY", "NAS_DELAY", "SECURITY_DELAY", "LATE_AIRCRAFT_DELAY"]


def load_js_payload(path):
    """Read a "window.NAME = {...};" data file back into a Python object."""
    text = path.read_text(encoding="utf-8-sig")
    return json.loads(text.split("=", 1)[1].strip().rstrip(";"))


def setUpModule() -> None:
    """Read the source once for all checks."""
    global SOURCE
    SOURCE = pd.read_csv(config.SOURCE, low_memory=False)


class AggregateChecks(unittest.TestCase):
    """The network map aggregates."""

    @classmethod
    def setUpClass(cls) -> None:
        if not config.NETWORK_JSON.exists():
            from pipeline.build_network_data import build_data
            build_data()
        cls.source = SOURCE
        cls.data = json.loads(config.NETWORK_JSON.read_text(encoding="utf-8"))

    def completed(self):
        return self.source.CANCELLED.eq(0) & self.source.ARR_DELAY.notna()

    def test_sampled_flight_count(self) -> None:
        self.assertEqual(self.data["sampledRows"], len(self.source))
        self.assertEqual(sum(r["sampledFlights"] for r in self.data["routes_agg"]), len(self.source))

    def test_airports_are_alphabetical_by_name(self) -> None:
        names = [airport["name"].casefold() for airport in self.data["airports"]]
        self.assertEqual(names, sorted(names))

    def test_completed_flights(self) -> None:
        aggregate = sum(r["completedFlights"] for r in self.data["routes_agg"])
        self.assertEqual(aggregate, int(self.completed().sum()))

    def test_cancelled_departures(self) -> None:
        expected = int(pd.to_numeric(self.source.CANCELLED, errors="coerce").fillna(0).sum())
        aggregate = sum(r["cancelledFlights"] for r in self.data["routes_agg"])
        self.assertEqual(aggregate, expected)

    def test_arrivals_15_minutes_late(self) -> None:
        expected = int((self.completed() & self.source.ARR_DELAY.ge(15)).sum())
        aggregate = sum(r["late15Flights"] for r in self.data["routes_agg"])
        self.assertEqual(aggregate, expected)

    def test_arrival_delay_cause_minutes(self) -> None:
        late = self.completed() & self.source.ARR_DELAY.ge(15)
        expected = float(self.source.loc[late, CAUSES].fillna(0).sum().sum())
        aggregate = sum(
            sum(r[key] for r in self.data["airport_agg"])
            for key in (
                "causeCarrierMinutes", "causeWeatherMinutes", "causeNasMinutes",
                "causeSecurityMinutes", "causeLateAircraftMinutes",
            )
        )
        self.assertAlmostEqual(aggregate, expected, places=5)


class MapDataFileChecks(unittest.TestCase):
    """The file the map page actually loads."""

    def test_js_copy_matches_json(self) -> None:
        expected = json.loads(config.NETWORK_JSON.read_text(encoding="utf-8"))
        self.assertTrue(load_js_payload(config.NETWORK_JS) == expected,
                        "flight-network-2025.js differs from the .json; run with --force")

    def test_every_route_end_is_a_known_airport(self) -> None:
        data = load_js_payload(config.NETWORK_JS)
        known = {airport["iata"] for airport in data["airports"]}
        used = {r["origin"] for r in data["routes_agg"]} | {r["dest"] for r in data["routes_agg"]}
        self.assertEqual(used - known, set())


class KpiDataChecks(unittest.TestCase):
    """The flight-level table behind the KPI cards and charts."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.data = load_js_payload(config.KPI_OUTPUT)

    def column(self, name: str, dtype: str) -> np.ndarray:
        return np.frombuffer(base64.b64decode(self.data["cols"][name]), dtype=dtype)

    def test_one_row_per_sampled_flight(self) -> None:
        self.assertEqual(self.data["n"], len(SOURCE))
        self.assertEqual(len(self.column("month", "<i1")), len(SOURCE))

    def test_delay_columns_survive_encoding(self) -> None:
        for column, source_name in (("arr", "ARR_DELAY"), ("dep", "DEP_DELAY")):
            expected = SOURCE[source_name].fillna(self.data["missing"]).to_numpy()
            self.assertTrue(np.array_equal(self.column(column, "<i2"), expected), source_name)

    def test_cancellations(self) -> None:
        self.assertEqual(int(self.column("cancelled", "<i1").sum()), int(SOURCE.CANCELLED.sum()))


class PageAssetChecks(unittest.TestCase):
    """Every local file the two HTML pages ask for must exist."""

    def test_local_links_resolve(self) -> None:
        for page in (config.ROOT / "dashboard" / "index.html",
                     config.ROOT / "network-explorer" / "index.html"):
            html = page.read_text(encoding="utf-8")
            for link in re.findall(r'(?:src|href)="([^"]+)"', html):
                if link.startswith(("http:", "https:", "data:", "#")):
                    continue
                target = page.parent / link.split("?")[0]
                self.assertTrue(target.exists(), f"{config.relative(page)} -> {link}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
