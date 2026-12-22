# Airway data contract

## Source and sample meaning

`pipeline/build_network_data.py` reads `Data/Processed/Preprocessed_And_Feature_Engineered_Dataset_2025.csv`. (plus `Data/Raw/MASTER_CORD.csv` for official airport names). It writes a compact `network-explorer/data/flight-network-2025.json` and an identical `.js` copy that the map page loads; it does not rewrite or move the source. The supplied source has 139,989 sampled rows for months 1–12 of 2025 and is described by the project as a 2% stratified sample. The default expansion factor is `SAMPLE_SCALE = 50`. Expanded counts are estimates, not observed totals. The component must not claim the expansion reconstructs the underlying complete population exactly.

## JSON root

- `schemaVersion`: integer, currently `1`.
- `source`: provenance label.
- `sampleScale`: configurable positive integer (default 50).
- `sampledRows`: source-row count.
- `airports`: unique endpoints; entries have `id` (BTS airport ID), `iata`, `name`, `city`, `state`, `lat`, and `lon`. The builder sorts entries by airport `name` alphabetically (ignoring case), then IATA code. Airports outside the Albers USA projection remain in this directory and in aggregates; only their map marks are omitted from the map and its picker.
- `routes_agg`: one row per origin, destination, month, carrier, and distance band. `sampledFlights` counts input rows. `completedFlights` counts non-cancelled rows with `ARR_DELAY` present. `late15Flights` counts completed rows with arrival delay at least 15 minutes. `delayMinutes` sums arrival delay minutes only for those 15+ minute late completed rows. `cancelledFlights` sums the source cancellation flag. Also contains `origin`, `dest`, `month`, `carrier`, `distanceBand`, `originId`, and `destId`.
- `airport_agg`: one row per airport, month, carrier (outer union of observed origin-departure and completed destination-arrival groups). `departures` counts scheduled source rows departing that airport. `cancelledDepartures` counts their cancellation flags. `arrivals` counts non-cancelled rows with arrival delay present; `arrivals15Late` counts arrivals with `ARR_DELAY >= 15`; `arrivalDelayMinutes` sums delay minutes only for 15+ minute late arrivals.
- `carriers`: `code`, display `name`, and normalized `type` where recognized (`legacy`, `low-cost`, `regional`). Unknown source categories are retained as lower-case labels.

## Delay-cause fields and missingness

Airport arrivals contain `causeCarrierMinutes`, `causeWeatherMinutes`, `causeNasMinutes`, `causeSecurityMinutes`, and `causeLateAircraftMinutes`. BTS cause values are present only for flights recorded as 15+ minutes late. For aggregation, missing cause values are treated as zero *within the late-arrival subset* because these cause columns are structurally absent on non-late rows; they must never be interpreted as measured zero for all flights. The card's top cause is explicitly “Top cause of arrivals into this airport” and uses sums for completed, 15+ minute late arrivals under the current month/carrier filters. Cause totals can be lower than total arrival-delay minutes because BTS causes do not necessarily account for all delay.

## Display derivations

- Estimated flights = sampled flights × `sampleScale`.
- On-time rate = completed arrivals with arrival delay under 15 minutes ÷ completed arrivals. Diverted records lacking arrival delay are excluded from that denominator.
- Cancellation rate = cancelled departures ÷ scheduled departures.
- Route average delay is the average arrival-delay minutes among completed 15+ minute late flights (`delayMinutes / late15Flights`), not the mean delay for all completed flights.
- Route delay rate = 15+ minute late completed flights ÷ completed flights.
- Route color is neutral below the minimum eligible sample of 30 sampled flights for that filtered route. This is a visualization threshold, not a statistical confidence guarantee.
- Strands are schematic: one strand represents about 50 estimated flights, capped at 12 strands; they do not represent individual aircraft or positions.

## Aggregate verification

Run `python run_dashboard.py --check`, or `python -m unittest tests.check_aggregates -v` on already built files. The independent checks compare source rows with exported route/airport aggregates for: sampled flight count, completed flights, cancelled departures, arrivals 15+ minutes late, and cause minutes. These are sample counts unless explicitly scaled for display.
