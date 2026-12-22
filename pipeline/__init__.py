"""Data pipeline for the US Aviation Performance Dashboard.

Stages, in order:
    1. sample_raw_data     Data/Raw/<Month>_2025.csv  ->  Data/Interim/
    2. prepare_dataset     Data/Interim + lookups     ->  Final_Prepared_Dataset_2025.csv
    3. (notebook)          feature engineering        ->  Preprocessed_And_Feature_Engineered_Dataset_2025.csv
    4. build_kpi_data      preprocessed CSV           ->  dashboard/data/flights-kpi.js
       build_network_data  preprocessed CSV           ->  network-explorer/data/flight-network-2025.{json,js}

run_dashboard.py (project root) drives the stages and runs the checks.
"""
