import sqlite3 as sql
import pandas as pd
import os

if not os.path.exists('Data\\Processed'):
    os.makedirs('Data\\Processed')

database = os.getcwd() + "\\flights.db"
conn = sql.connect(database)
cursor = conn.cursor()

carrier_df = pd.read_csv(os.getcwd() + "\\Data\\Raw\\CARRIER_DECODE.csv").drop_duplicates(subset=['UNIQUE_CARRIER'])
coordinates_df = pd.read_csv(os.getcwd() + "\\Data\\Raw\\MASTER_CORD.csv").drop_duplicates(subset=['AIRPORT_ID'])
carrier_df.to_sql('CARRIER_DECODE', conn, if_exists='replace', index=False)
coordinates_df.to_sql('MASTER_CORD', conn, if_exists='replace', index=False)

cursor.execute("DROP TABLE IF EXISTS Processed_2025")
month_dataset_paths = os.listdir(os.getcwd() + "\\Data\\Interim")
for month_dataset in month_dataset_paths:
    df = pd.read_csv(f'Data\\Interim\\{month_dataset}')
    df.to_sql(f'Processed_2025', conn, if_exists='append', index=False)

join_1 = """
SELECT P.*, C.UNIQUE_CARRIER_NAME 
FROM Processed_2025 P 
LEFT JOIN CARRIER_DECODE C ON P.OP_UNIQUE_CARRIER = C.UNIQUE_CARRIER"""

join_2 = """
SELECT P.*, M.LATITUDE AS DEST_LATITUDE, M.LONGITUDE AS DEST_LONGITUDE 
FROM Processed_2025 P 
LEFT JOIN MASTER_CORD M ON P.DEST_AIRPORT_ID = M.AIRPORT_ID"""

join_3 = """
SELECT P.*, M.LATITUDE AS ORIGIN_LATITUDE, M.LONGITUDE AS ORIGIN_LONGITUDE 
FROM Processed_2025 P 
LEFT JOIN MASTER_CORD M ON P.ORIGIN_AIRPORT_ID = M.AIRPORT_ID"""

query_list = [join_1, join_2, join_3]
for query in query_list:
    df = pd.read_sql_query(query, conn)
    cursor.execute("DROP TABLE IF EXISTS Processed_2025")
    conn.commit()
    df.to_sql(f'Processed_2025', conn, if_exists='replace', index=False)
df.to_csv('Data\\Processed\\Final_Prepared_Dataset_2025.csv', index=False)