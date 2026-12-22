"""Stage 1: draw a 2% stratified sample from each monthly BTS file.

Reads  Data/Raw/<Month>_2025.csv
Writes Data/Interim/Processed_<Month>_2025.csv

Why stratified? A plain random 2% could easily under-represent a small airline,
a quiet airport or a whole month. Sampling 2% *inside each
month x airline x destination group* keeps the mix of the sample close to the
mix of the full data.

Known limit: pandas rounds 2% of a group to a whole number of rows, so a group
with 25 or fewer flights in a month contributes no rows at all.
"""
from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # allow direct runs
from pipeline import config  # noqa: E402


def sample_month(month: str, force: bool = False) -> None:
    """Sample one month. Existing output is kept unless force is True."""
    source = config.RAW_DIR / f"{month}_2025.csv"
    target = config.INTERIM_DIR / f"Processed_{month}_2025.csv"
    if target.exists() and not force:
        print(f"  {month}: already sampled, skipping")
        return
    frame = pd.read_csv(source)
    sampled = (
        frame.groupby(config.STRATA, group_keys=False)
        .sample(frac=config.SAMPLE_FRACTION, random_state=config.SAMPLE_SEED)
        .reset_index(drop=True)
    )
    sampled.to_csv(target, index=False)
    print(f"  {month}: {len(frame):,} rows -> {len(sampled):,} sampled")


def main(force: bool = False) -> None:
    config.INTERIM_DIR.mkdir(parents=True, exist_ok=True)
    for month in config.MONTHS:
        sample_month(month, force)


if __name__ == "__main__":
    main(force="--force" in sys.argv)
