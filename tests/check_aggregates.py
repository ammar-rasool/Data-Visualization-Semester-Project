"""Independent headline checks for the generated explorer aggregates."""
from __future__ import annotations

import json
from pathlib import Path
import sys
import unittest

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "Data" / "Processed" / "Preprocessed_And_Feature_Engineered_Dataset_2025.csv"
OUTPUT = ROOT / "network-explorer" / "data" / "flight-network-2025.json"
CAUSES = ["CARRIER_DELAY", "WEATHER_DELAY", "NAS_DELAY", "SECURITY_DELAY", "LATE_AIRCRAFT_DELAY"]


class AggregateChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not OUTPUT.exists():
            sys.path.insert(0, str(ROOT))
            from build_data import build_data
            build_data()
        cls.source = pd.read_csv(SOURCE, low_memory=False)
        cls.data = json.loads(OUTPUT.read_text(encoding="utf-8"))

    def test_sampled_flight_count(self) -> None:
        self.assertEqual(self.data["sampledRows"], len(self.source))
        self.assertEqual(sum(r["sampledFlights"] for r in self.data["routes_agg"]), len(self.source))

    def test_airports_are_alphabetical_by_name(self) -> None:
        names = [airport["name"].casefold() for airport in self.data["airports"]]
        self.assertEqual(names, sorted(names))

    def test_completed_flights(self) -> None:
        completed = self.source.CANCELLED.eq(0) & self.source.ARR_DELAY.notna()
        aggregate = sum(r["completedFlights"] for r in self.data["routes_agg"])
        self.assertEqual(aggregate, int(completed.sum()))

    def test_cancelled_departures(self) -> None:
        expected = int(pd.to_numeric(self.source.CANCELLED, errors="coerce").fillna(0).sum())
        aggregate = sum(r["cancelledFlights"] for r in self.data["routes_agg"])
        self.assertEqual(aggregate, expected)

    def test_arrivals_15_minutes_late(self) -> None:
        completed = self.source.CANCELLED.eq(0) & self.source.ARR_DELAY.notna()
        expected = int((completed & self.source.ARR_DELAY.ge(15)).sum())
        aggregate = sum(r["late15Flights"] for r in self.data["routes_agg"])
        self.assertEqual(aggregate, expected)

    def test_arrival_delay_cause_minutes(self) -> None:
        late = self.source.CANCELLED.eq(0) & self.source.ARR_DELAY.notna() & self.source.ARR_DELAY.ge(15)
        expected = float(self.source.loc[late, CAUSES].fillna(0).sum().sum())
        aggregate = sum(
            sum(r[key] for r in self.data["airport_agg"])
            for key in (
                "causeCarrierMinutes", "causeWeatherMinutes", "causeNasMinutes",
                "causeSecurityMinutes", "causeLateAircraftMinutes",
            )
        )
        self.assertAlmostEqual(aggregate, expected, places=5)


if __name__ == "__main__":
    unittest.main(verbosity=2)
