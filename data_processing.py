import numpy as np
import pandas as pd
import os
strata_columns = [
    'MONTH',
    'OP_UNIQUE_CARRIER',
    'DEST_AIRPORT_ID'
]

months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
if not os.path.exists('Data\\Interim'):
    os.makedirs('Data\\Interim')
for month in months:
    if not os.path.exists(f'Data\\Interim\\Processed_{month}_2025'):
        df = pd.read_csv(f'Data\\Raw\\{month}_2025.csv')
        sampled_df = (
            df.groupby(strata_columns, group_keys=False)
            .sample(frac=0.10, random_state=42)
            .reset_index(drop=True)
        )
        sampled_df.to_csv(f'Data\\Interim\\Processed_{month}_2025.csv', index=False)

