"""Every path and tunable constant used by the pipeline, in one place.

All paths are built from the project root, so the scripts work no matter which
folder you run them from, on Windows, macOS or Linux.
"""
from __future__ import annotations

import hashlib
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# ---------------------------------------------------------------- input data
DATA_DIR = ROOT / "Data"
RAW_DIR = DATA_DIR / "Raw"              # monthly BTS exports + lookup tables
INTERIM_DIR = DATA_DIR / "Interim"      # one sampled CSV per month
PROCESSED_DIR = DATA_DIR / "Processed"  # joined and feature-engineered CSVs

CARRIER_DECODE = RAW_DIR / "CARRIER_DECODE.csv"  # carrier code -> airline name
MASTER_CORD = RAW_DIR / "MASTER_CORD.csv"        # airport id -> name, lat, lon

FINAL_DATASET = PROCESSED_DIR / "Final_Prepared_Dataset_2025.csv"
SOURCE = PROCESSED_DIR / "Preprocessed_And_Feature_Engineered_Dataset_2025.csv"
NOTEBOOK = ROOT / "notebooks" / "Preprocessing_Feature_Engineering.ipynb"
SCRATCH_DB = DATA_DIR / "flights.db"    # temporary SQLite file used for joins

# ------------------------------------------------------------ generated files
KPI_OUTPUT = ROOT / "dashboard" / "data" / "flights-kpi.js"
MANIFEST = ROOT / "dashboard" / "data" / "build-manifest.js"
NETWORK_JSON = ROOT / "network-explorer" / "data" / "flight-network-2025.json"
NETWORK_JS = ROOT / "network-explorer" / "data" / "flight-network-2025.js"

# ------------------------------------------------------------------- sampling
MONTHS = ["January", "February", "March", "April", "May", "June",
          "July", "August", "September", "October", "November", "December"]
# A stratum is one month x airline x destination airport.
STRATA = ["MONTH", "OP_UNIQUE_CARRIER", "DEST_AIRPORT_ID"]
SAMPLE_FRACTION = 0.02   # keep 2% of every stratum
SAMPLE_SEED = 42         # fixed seed: the same raw files give the same sample
SAMPLE_SCALE = 50        # 1 / SAMPLE_FRACTION, used to estimate full volumes


def relative(path: Path) -> str:
    """Short, forward-slash form of a project path for log messages."""
    return path.relative_to(ROOT).as_posix()


def digest(path: Path) -> str:
    """SHA-256 of a file, ignoring Windows/Unix line-ending differences.

    Git on Windows rewrites LF as CRLF on checkout; without normalising, a fresh
    clone would look "changed" and be rebuilt for no reason.
    """
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def write_atomic(path: Path, text: str) -> None:
    """Write a file in one step, so a crash never leaves a half-written one."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(text, encoding="utf-8")
    os.replace(temporary, path)
