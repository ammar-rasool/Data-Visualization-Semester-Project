"""Stage 2: combine the 12 samples and join airline names and coordinates.

Reads  Data/Interim/*.csv, Data/Raw/CARRIER_DECODE.csv, Data/Raw/MASTER_CORD.csv
Writes Data/Processed/Final_Prepared_Dataset_2025.csv

The joins are done in SQLite (Data/flights.db, a disposable scratch file):
    1. airline name                       on the carrier code
    2. destination latitude / longitude   on DEST_AIRPORT_ID
    3. origin latitude / longitude        on ORIGIN_AIRPORT_ID
LEFT JOINs are used so a flight is never lost because a lookup is missing.
"""
from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # allow direct runs
from pipeline import config  # noqa: E402

TABLE = "Processed_2025"

# Each query reads the current table and adds columns to it.
JOINS = [
    f"""SELECT P.*, C.UNIQUE_CARRIER_NAME
        FROM {TABLE} P
        LEFT JOIN CARRIER_DECODE C ON P.OP_UNIQUE_CARRIER = C.UNIQUE_CARRIER""",
    f"""SELECT P.*, M.LATITUDE AS DEST_LATITUDE, M.LONGITUDE AS DEST_LONGITUDE
        FROM {TABLE} P
        LEFT JOIN MASTER_CORD M ON P.DEST_AIRPORT_ID = M.AIRPORT_ID""",
    f"""SELECT P.*, M.LATITUDE AS ORIGIN_LATITUDE, M.LONGITUDE AS ORIGIN_LONGITUDE
        FROM {TABLE} P
        LEFT JOIN MASTER_CORD M ON P.ORIGIN_AIRPORT_ID = M.AIRPORT_ID""",
]


def main() -> None:
    config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(config.SCRATCH_DB)
    try:
        # Lookup tables: one row per key, otherwise a join would duplicate flights.
        carriers = pd.read_csv(config.CARRIER_DECODE).drop_duplicates(subset=["UNIQUE_CARRIER"])
        airports = pd.read_csv(config.MASTER_CORD).drop_duplicates(subset=["AIRPORT_ID"])
        carriers.to_sql("CARRIER_DECODE", connection, if_exists="replace", index=False)
        airports.to_sql("MASTER_CORD", connection, if_exists="replace", index=False)

        # Stack the monthly samples (sorted, so the row order is reproducible).
        connection.execute(f"DROP TABLE IF EXISTS {TABLE}")
        for path in sorted(config.INTERIM_DIR.glob("*.csv")):
            pd.read_csv(path).to_sql(TABLE, connection, if_exists="append", index=False)

        for query in JOINS:
            frame = pd.read_sql_query(query, connection)
            connection.execute(f"DROP TABLE IF EXISTS {TABLE}")
            connection.commit()
            frame.to_sql(TABLE, connection, if_exists="replace", index=False)

        frame.to_csv(config.FINAL_DATASET, index=False)
        print(f"  Wrote {config.relative(config.FINAL_DATASET)}  rows={len(frame):,}")
    finally:
        connection.close()


if __name__ == "__main__":
    main()
