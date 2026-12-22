"""Build the flight-level table that powers the KPI dashboard.

Reads  Data/Processed/Preprocessed_And_Feature_Engineered_Dataset_2025.csv
Writes dashboard/data/flights-kpi.js

The output is a plain script (window.FLIGHTS_KPI = {...}) rather than JSON so the
dashboard also opens by double-clicking index.html: browsers block fetch() on
file:// but they do run ordinary <script src> files.

Every column is stored as a base64 typed array. Missing values use the sentinel
-32768 (Int16 columns). One row per sampled flight; nothing is aggregated here,
so the browser can compute medians, P90s and confidence intervals exactly.
"""
from __future__ import annotations

import base64
import json
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "Data" / "Processed" / "Preprocessed_And_Feature_Engineered_Dataset_2025.csv"
OUTPUT = ROOT / "dashboard" / "data" / "flights-kpi.js"

MISSING = -32768
CAUSES = ["CARRIER_DELAY", "WEATHER_DELAY", "NAS_DELAY", "SECURITY_DELAY", "LATE_AIRCRAFT_DELAY"]
BAND_ORDER = ["<500 mi", "500-999 mi", "1,000-1,499 mi", "1,500-2,499 mi", "2,500+ mi"]
USE = ["MONTH", "OP_UNIQUE_CARRIER", "UNIQUE_CARRIER_NAME", "ORIGIN", "ORIGIN_CITY_NAME",
       "DEST", "DEST_CITY_NAME", "DEP_DELAY", "ARR_DELAY", "CANCELLED", "DISTANCE_BAND", *CAUSES]


def b64(array: np.ndarray) -> str:
    return base64.b64encode(np.ascontiguousarray(array).tobytes()).decode("ascii")


def int16_with_missing(series: pd.Series) -> np.ndarray:
    values = series.to_numpy(dtype="float64")
    nan = np.isnan(values)
    assert np.all(values[~nan] == np.round(values[~nan])), f"{series.name} has non-integer minutes"
    assert values[~nan].min() > MISSING and values[~nan].max() < 32767, f"{series.name} out of Int16 range"
    out = np.where(nan, MISSING, values).astype("<i2")
    return out


def build() -> dict:
    df = pd.read_csv(SOURCE, usecols=USE, low_memory=False)
    n = len(df)

    carriers = (df.drop_duplicates("OP_UNIQUE_CARRIER")
                  .sort_values("OP_UNIQUE_CARRIER")[["OP_UNIQUE_CARRIER", "UNIQUE_CARRIER_NAME"]])
    carrier_codes = carriers["OP_UNIQUE_CARRIER"].tolist()
    carrier_idx = {c: i for i, c in enumerate(carrier_codes)}

    city = {}
    for code, name in zip(df["ORIGIN"], df["ORIGIN_CITY_NAME"]):
        city.setdefault(code, name)
    for code, name in zip(df["DEST"], df["DEST_CITY_NAME"]):
        city.setdefault(code, name)
    airport_codes = sorted(city)
    airport_idx = {c: i for i, c in enumerate(airport_codes)}

    assert set(df["DISTANCE_BAND"].dropna().unique()) <= set(BAND_ORDER)
    band_idx = {b: i for i, b in enumerate(BAND_ORDER)}

    cols = {
        "month":     b64(df["MONTH"].to_numpy("<i1")),
        "carrier":   b64(df["OP_UNIQUE_CARRIER"].map(carrier_idx).to_numpy("<i2")),
        "origin":    b64(df["ORIGIN"].map(airport_idx).to_numpy("<i2")),
        "dest":      b64(df["DEST"].map(airport_idx).to_numpy("<i2")),
        "band":      b64(df["DISTANCE_BAND"].map(band_idx).to_numpy("<i1")),
        "cancelled": b64(df["CANCELLED"].to_numpy("<i1")),
        "arr":       b64(int16_with_missing(df["ARR_DELAY"])),
        "dep":       b64(int16_with_missing(df["DEP_DELAY"])),
    }
    for c in CAUSES:
        cols[c.lower()] = b64(int16_with_missing(df[c]))

    return {
        "n": n,
        "source": "BTS On-Time Performance 2025, 2% stratified sample",
        "missing": MISSING,
        "carriers": [{"code": c, "name": nme} for c, nme in carriers.itertuples(index=False)],
        "airports": [{"code": c, "city": city[c]} for c in airport_codes],
        "bands": BAND_ORDER,
        "cols": cols,
    }


def main() -> None:
    data = build()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text("window.FLIGHTS_KPI = " + json.dumps(data, separators=(",", ":")) + ";\n", encoding="utf-8")
    kb = OUTPUT.stat().st_size / 1024
    print(f"Wrote {OUTPUT.relative_to(ROOT)}  rows={data['n']:,}  carriers={len(data['carriers'])}  "
          f"airports={len(data['airports'])}  size={kb:,.0f} KB")


if __name__ == "__main__":
    main()
