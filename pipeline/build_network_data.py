"""Stage 4b: build the aggregates behind the flight network map.

Reads  Data/Processed/Preprocessed_And_Feature_Engineered_Dataset_2025.csv
Writes network-explorer/data/flight-network-2025.json  (used by tests / servers)
       network-explorer/data/flight-network-2025.js    (used by the map page)

Both files hold the same payload. The .js copy assigns it to
window.FLIGHT_NETWORK_DATA so the map also works when index.html is opened
straight from disk, where browsers refuse to fetch() a local .json file.

The source dataset is only read, never modified.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # allow direct runs
from pipeline import config  # noqa: E402

SOURCE = config.SOURCE
OUTPUT = config.NETWORK_JSON
SAMPLE_SCALE = config.SAMPLE_SCALE
# Output field name -> source column, one pair per BTS delay cause.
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
    # Stack both ends of every flight, then keep one row per airport id.
    airports = pd.concat([origin, dest], ignore_index=True).drop_duplicates("id")
    airports["id"] = airports["id"].astype("Int64")
    airports["name"] = airports["cityFull"].fillna(airports["iata"])
    airports["city"] = airports["cityFull"].fillna("").str.split(",").str[0].str.strip()
    # Prefer the official airport name from the lookup table when available.
    master_path = config.MASTER_CORD
    if master_path.exists():
        master = pd.read_csv(master_path, usecols=["AIRPORT_ID", "DISPLAY_AIRPORT_NAME"])
        master = master.rename(columns={"AIRPORT_ID": "id", "DISPLAY_AIRPORT_NAME": "name"})
        airports["id"] = pd.to_numeric(airports["id"], errors="coerce").astype("Int64")
        master["id"] = pd.to_numeric(master["id"], errors="coerce").astype("Int64")
        airports = airports.drop(columns="name").merge(master.drop_duplicates("id"), on="id", how="left")
        airports["name"] = airports["name"].fillna(airports["iata"])
    # Case-insensitive sort, so "MBS International" does not jump ahead of "Mahlon".
    airports = airports.drop(columns="cityFull").sort_values(
        ["name", "iata"], key=lambda column: column.str.casefold(), kind="stable")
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

    # Make types predictable before doing any arithmetic.
    df["MONTH"] = pd.to_numeric(df["MONTH"], errors="coerce").astype("Int64")
    df["CANCELLED"] = pd.to_numeric(df["CANCELLED"], errors="coerce").fillna(0).astype("int8")
    df["ARR_DELAY"] = pd.to_numeric(df["ARR_DELAY"], errors="coerce")
    df["ARR_DEL15"] = pd.to_numeric(df["ARR_DEL15"], errors="coerce").fillna(0).astype("int8")
    # completed = flew and has an arrival time; late15 = 15+ minutes late.
    df["completed"] = df["CANCELLED"].eq(0) & df["ARR_DELAY"].notna()
    df["late15"] = df["completed"] & df["ARR_DELAY"].ge(15)
    df["arrivalDelayMinutes"] = df["ARR_DELAY"].where(df["late15"], 0).fillna(0)

    # Table 1: one row per route, month, airline and distance band (the arcs).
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

    # Table 2: per airport, month and airline - departures and arrivals.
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

    # Table 3: airline names and types (legacy / low-cost / regional).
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
    text = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    config.write_atomic(output, text)
    config.write_atomic(output.with_suffix(".js"), "window.FLIGHT_NETWORK_DATA = " + text + ";\n")
    return payload


def main() -> None:
    data = build_data()
    print(f"Wrote {config.relative(OUTPUT)} and .js: {data['sampledRows']:,} sampled flights, "
          f"{len(data['airports']):,} airports, {len(data['routes_agg']):,} route rows, "
          f"scale x{data['sampleScale']}.")


if __name__ == "__main__":
    main()
