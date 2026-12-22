"""Build compact local JSON aggregates for the Airway Network Explorer.

The input is the already-sampled BTS-derived dataset. Outputs stay under
network-explorer/data and never modify the original source or processing files.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pandas as pd

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "Data" / "Processed" / "Preprocessed_And_Feature_Engineered_Dataset_2025.csv"
OUTPUT = ROOT / "network-explorer" / "data" / "flight-network-2025.json"
SAMPLE_SCALE = 50
CAUSE_COLUMNS = {
    "causeCarrierMinutes": "CARRIER_DELAY",
    "causeWeatherMinutes": "WEATHER_DELAY",
    "causeNasMinutes": "NAS_DELAY",
    "causeSecurityMinutes": "SECURITY_DELAY",
    "causeLateAircraftMinutes": "LATE_AIRCRAFT_DELAY",
}


def _records(frame: pd.DataFrame) -> list[dict[str, Any]]:
    """Convert pandas records to JSON-safe native scalars, preserving nulls."""
    return json.loads(frame.to_json(orient="records", double_precision=6))


def _airport_records(df: pd.DataFrame) -> list[dict[str, Any]]:
    """Create a deduplicated airport directory from observed route endpoints."""
    origin = df[["ORIGIN_AIRPORT_ID", "ORIGIN", "ORIGIN_CITY_NAME", "ORIGIN_STATE", "ORIGIN_LATITUDE", "ORIGIN_LONGITUDE"]].copy()
    origin.columns = ["id", "iata", "cityFull", "state", "lat", "lon"]
    dest = df[["DEST_AIRPORT_ID", "DEST", "DEST_CITY_NAME", "DEST_STATE", "DEST_LATITUDE", "DEST_LONGITUDE"]].copy()
    dest.columns = origin.columns
    airports = pd.concat([origin, dest], ignore_index=True).drop_duplicates("id")
    airports["id"] = airports["id"].astype("Int64")
    airports["name"] = airports["cityFull"].fillna(airports["iata"])
    airports["city"] = airports["cityFull"].fillna("").str.split(",").str[0].str.strip()
    master_path = ROOT / "Data" / "Raw" / "MASTER_CORD.csv"
    if master_path.exists():
        master = pd.read_csv(master_path, usecols=["AIRPORT_ID", "DISPLAY_AIRPORT_NAME"])
        master = master.rename(columns={"AIRPORT_ID": "id", "DISPLAY_AIRPORT_NAME": "name"})
        airports["id"] = pd.to_numeric(airports["id"], errors="coerce").astype("Int64")
        master["id"] = pd.to_numeric(master["id"], errors="coerce").astype("Int64")
        airports = airports.drop(columns="name").merge(master.drop_duplicates("id"), on="id", how="left")
        airports["name"] = airports["name"].fillna(airports["iata"])
    airports = airports.drop(columns="cityFull").sort_values(["name", "iata"], kind="stable")
    return _records(airports[["id", "iata", "name", "city", "state", "lat", "lon"]])


def build_data(source: Path = SOURCE, output: Path = OUTPUT, sample_scale: int = SAMPLE_SCALE) -> dict[str, Any]:
    """Aggregate the prepared sample and write a compact, versioned JSON file."""
    if sample_scale <= 0:
        raise ValueError("sample_scale must be a positive integer")
    df = pd.read_csv(source, low_memory=False)
    required = {
        "MONTH", "OP_UNIQUE_CARRIER", "ORIGIN_AIRPORT_ID", "ORIGIN", "ORIGIN_CITY_NAME",
        "ORIGIN_STATE", "ORIGIN_LATITUDE", "ORIGIN_LONGITUDE", "DEST_AIRPORT_ID", "DEST",
        "DEST_CITY_NAME", "DEST_STATE", "DEST_LATITUDE", "DEST_LONGITUDE", "DISTANCE_BAND",
        "CANCELLED", "ARR_DELAY", "ARR_DEL15", "IS_COMPLETED", "UNIQUE_CARRIER_NAME", "CARRIER_TYPE",
        *CAUSE_COLUMNS.values(),
    }
    missing = required.difference(df.columns)
    if missing:
        raise ValueError(f"Source is missing required columns: {', '.join(sorted(missing))}")

    df["MONTH"] = pd.to_numeric(df["MONTH"], errors="coerce").astype("Int64")
    df["CANCELLED"] = pd.to_numeric(df["CANCELLED"], errors="coerce").fillna(0).astype("int8")
    df["ARR_DELAY"] = pd.to_numeric(df["ARR_DELAY"], errors="coerce")
    df["ARR_DEL15"] = pd.to_numeric(df["ARR_DEL15"], errors="coerce").fillna(0).astype("int8")
    df["completed"] = df["CANCELLED"].eq(0) & df["ARR_DELAY"].notna()
    df["late15"] = df["completed"] & df["ARR_DELAY"].ge(15)
    df["arrivalDelayMinutes"] = df["ARR_DELAY"].where(df["late15"], 0).fillna(0)

    route_keys = ["ORIGIN", "DEST", "MONTH", "OP_UNIQUE_CARRIER", "DISTANCE_BAND"]
    routes = df.groupby(route_keys, dropna=False).agg(
        sampledFlights=("OP_UNIQUE_CARRIER", "size"),
        completedFlights=("completed", "sum"),
        late15Flights=("late15", "sum"),
        delayMinutes=("arrivalDelayMinutes", "sum"),
        cancelledFlights=("CANCELLED", "sum"),
        originId=("ORIGIN_AIRPORT_ID", "first"),
        destId=("DEST_AIRPORT_ID", "first"),
    ).reset_index().rename(columns={
        "ORIGIN": "origin", "DEST": "dest", "MONTH": "month",
        "OP_UNIQUE_CARRIER": "carrier", "DISTANCE_BAND": "distanceBand",
    })
    routes["sampledFlights"] = routes["sampledFlights"].astype(int)
    route_json = _records(routes)

    dep = df.groupby(["ORIGIN", "MONTH", "OP_UNIQUE_CARRIER"], dropna=False).agg(
        departures=("OP_UNIQUE_CARRIER", "size"),
        cancelledDepartures=("CANCELLED", "sum"),
    ).reset_index().rename(columns={"ORIGIN": "airport", "MONTH": "month", "OP_UNIQUE_CARRIER": "carrier"})
    arrivals_source = df.loc[df["completed"]].copy()
    arrivals_source["arrivals15Late"] = arrivals_source["late15"].astype("int8")
    arrivals_source["arrivalDelayMinutes"] = arrivals_source["ARR_DELAY"].where(arrivals_source["late15"], 0).fillna(0)
    for key, col in CAUSE_COLUMNS.items():
        arrivals_source[key] = pd.to_numeric(arrivals_source[col], errors="coerce").fillna(0)
    arrival_agg = arrivals_source.groupby(["DEST", "MONTH", "OP_UNIQUE_CARRIER"], dropna=False).agg(
        arrivals=("completed", "sum"),
        arrivals15Late=("arrivals15Late", "sum"),
        arrivalDelayMinutes=("arrivalDelayMinutes", "sum"),
        **{key: (key, "sum") for key in CAUSE_COLUMNS},
    ).reset_index().rename(columns={"DEST": "airport", "MONTH": "month", "OP_UNIQUE_CARRIER": "carrier"})
    airport_agg = dep.merge(arrival_agg, on=["airport", "month", "carrier"], how="outer").fillna(0)
    airport_json = _records(airport_agg)

    carrier_frame = df[["OP_UNIQUE_CARRIER", "UNIQUE_CARRIER_NAME", "CARRIER_TYPE"]].drop_duplicates("OP_UNIQUE_CARRIER")
    carriers = carrier_frame.rename(columns={"OP_UNIQUE_CARRIER": "code", "UNIQUE_CARRIER_NAME": "name", "CARRIER_TYPE": "type"})
    carriers["type"] = carriers["type"].fillna("Other").str.strip().str.lower().map(
        lambda x: "other" if pd.isna(x) else "low-cost" if "low" in x else "regional" if "regional" in x else "legacy" if "legacy" in x else x
    )

    payload: dict[str, Any] = {
        "schemaVersion": 1,
        "source": "BTS On-Time Performance 2025, provided 2% stratified sample",
        "sampleScale": int(sample_scale),
        "sampledRows": int(len(df)),
        "airports": _airport_records(df),
        "routes_agg": route_json,
        "airport_agg": airport_json,
        "carriers": _records(carriers.sort_values("code")),
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    return payload


if __name__ == "__main__":
    data = build_data()
    print(f"Wrote {OUTPUT.relative_to(ROOT)}: {data['sampledRows']:,} sampled flights, "
          f"{len(data['airports']):,} airports, {len(data['routes_agg']):,} route rows, "
          f"scale x{data['sampleScale']}.")
