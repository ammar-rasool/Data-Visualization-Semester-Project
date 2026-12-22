# US Aviation Performance 2025: the executive story

**About four in five flights arrive on time. The fifth one is where the money, the schedule and the customer's patience go.**

This report reads our dashboard the way a decision maker would: what is happening, when, who, why, how bad, where, and what to do next.

*Source: U.S. Bureau of Transportation Statistics, 2025. Figures come from a 2% stratified sample of 139,989 flights.* [*Run it yourself*](#getting-started) *·* [*How it was built*](#how-it-all-flows)

**Contents:** [Summary](#the-one-minute-summary) · [Getting started](#getting-started) · [Tech stack](#tech-stack) · [Data flow](#how-it-all-flows) · [Pipeline](#the-pipeline-step-by-step) · [How the numbers are generated](#where-the-numbers-come-from-with-only-html-css-and-javascript) · [Why not Dash and Plotly](#why-not-dash-and-plotly) · [What to expect](#what-to-expect)

## The one-minute summary

|Question|Answer|
|-|-|
|How are we doing?|**77.8%** of completed flights arrive on time; **1.78%** of scheduled flights are disrupted|
|When does it break?|**June and July** (about 71.5% on time) and again in **December** (74.0%)|
|Who performs?|**11.7 points** separate the best and worst airline|
|Why?|**Late incoming aircraft** and **airline-caused** delays make up **71%** of attributed delay minutes|
|How bad is late?|Typically **43 minutes**; one late flight in ten exceeds **152 minutes**|
|Where?|Among the 20 busiest destinations, **DCA, EWR, LGA, ORD and BOS** trail the rest|

\---

## 1\. How are we doing?

!\[Headline KPI cards](docs/images/01-headline-kpis.png)

On-time arrival stands at **77.8%**, so **22.2%** of completed flights land 15 or more minutes late. Spread over every completed flight, that is **16.2 minutes** of delay each. Cancellations (1.51%) and flights with no recorded arrival (0.27%) are far rarer than lateness.

**So what:** the main problem is flights arriving late, not flights failing to operate.

## 2\. When does it break?

!\[Monthly on-time performance](docs/images/02-monthly.png)

The year has two weak spells. Performance falls from May into **June (71.8%) and July (71.4%)**, recovers to its best in **September (83.1%)**, then slips again in **December (74.0%)**. July carries **23.5 delay minutes per flight**, about double September's 11.4.

!\[Flight outcomes by month](docs/images/05-outcomes.png)

Cancellations follow their own pattern: **January** was on time more often than average (80.8%) yet had a high disruption rate (**2.99%**), with July (2.95%) and November (2.82%) close behind.

**So what:** capacity and recovery plans should be set for summer and December, and cancellation readiness for January, July and November.

## 3\. Who performs?

!\[Airline performance comparison](docs/images/03-airlines.png)

|Airline|On time|Disrupted|Sampled flights|Reading|
|-|-|-|-|-|
|Hawaiian|**83.8%**|0.75%|1,609|Best, on a small network|
|Delta|**80.3%**|1.42%|20,538|Strongest of the large carriers|
|Southwest|78.5%|**1.07%**|27,831|Largest volume, few disruptions|
|American|**74.3%**|2.20%|19,479|Large carrier well below average|
|PSA|73.2%|**5.11%**|4,971|Highest disruption rate|
|Frontier|**72.1%**|2.01%|3,921|Lowest on-time rate|

**So what:** scale does not explain performance. Delta and American fly similar volumes and finish 6 points apart. Delta is the benchmark worth studying. Airlines fly different networks, so this ranking is a starting question, not a verdict.

## 4\. Why are flights late?

!\[Distribution of delay causes](docs/images/04-causes.png)

|Cause|Share of attributed minutes|
|-|-|
|Late incoming aircraft|**38.6%**|
|Airline (carrier)|**32.6%**|
|National airspace system|21.8%|
|Weather (as reported separately)|6.9%|
|Security|0.1%|

Lateness travels. An aircraft that arrives late departs late on its next leg. A late incoming aircraft may first have been delayed by weather or congestion, and some weather is counted under the airspace system, so 6.9% understates what weather does.

**So what:** the biggest lever is stopping one delay from becoming the next: ground turnaround and schedule buffers.

## 5\. How bad is it, and can it be won back?

The typical late flight is **43 minutes** late, but the average is **73 minutes** because a long tail pulls it up. Flights **60 or more minutes late** are 37% of late flights and account for **73% of late minutes**. Flights that left late made up only **3.8 minutes** in the air on average.

**So what:** pilots cannot fly the problem away. It has to be solved on the ground, and the severe delays deserve their own response plan.

## 6\. Where in the network?

!\[Chicago O'Hare route network](docs/images/06-network-ord.png)

!\[Atlanta route network](docs/images/07-network-atl.png)

Each strand is a route from the chosen airport. Warmer colours mean more on-time arrivals, darker colours mean fewer, and grey means too few sampled flights to judge.

Among the 20 busiest destinations, which receive about half of all flights:

|Weakest arrivals|On time|Strongest arrivals|On time|
|-|-|-|-|
|Washington (DCA)|71.5%|Salt Lake City (SLC)|84.7%|
|Newark (EWR)|72.8%|Atlanta (ATL)|81.6%|
|New York (LGA)|74.2%|Los Angeles (LAX)|81.4%|
|Chicago O'Hare (ORD)|74.2%|Minneapolis (MSP)|80.6%|
|Boston (BOS)|74.3%|Phoenix (PHX)|80.4%|

**So what:** Atlanta and O'Hare handle similar volumes, yet arrivals into Atlanta are on time 7 points more often. Busy does not have to mean late.

\---

## What we would do next

|Priority|Action|Measure of success|
|-|-|-|
|1|Protect early rotations and turnaround times to break the late-aircraft chain|Late-aircraft share of delay minutes falls|
|2|Plan crews, spare aircraft and buffers for June, July and December|Summer on-time rate moves toward the yearly 77.8%|
|3|Put DCA, EWR, LGA, ORD and BOS on a watch list|The gap to the other busy airports narrows|
|4|Run a separate playbook for delays over an hour|90th percentile delay drops below 152 minutes|
|5|Compare ground operations with Delta and with Atlanta|Specific practices identified to trial|

The data shows **where and when** performance suffers. It does not prove **why**, so treat these actions as hypotheses to test.

*Airport rankings and the "60 minutes or more" figures were computed from the same dataset for this report; the other figures appear on the dashboard.*

\---

## Getting started

### Just view it

No installation needed. The built data is included in the repository.

```bash
git clone --depth 1 https://github.com/ammar-rasool/Data-Visualization-Semester-Project.git
cd Data-Visualization-Semester-Project
```

Then open `dashboard/index.html` in a web browser. You can also download the ZIP from GitHub and unzip it first.

The repository includes the raw data, so the download is large (over 700 MB of files once unpacked).

### Build, check and serve it

You need Python 3 and pip.

```bash
python -m venv .venv
.venv\\Scripts\\activate          # Windows
source .venv/bin/activate       # macOS / Linux
pip install -r requirements.txt
python run\_dashboard.py
```

On Windows you can double-click `open\_dashboard.bat` after installing the requirements. On some systems the command is `python3`.

|Task|Command|
|-|-|
|Build if needed, check and open|`python run\_dashboard.py`|
|Only run the checks|`python run\_dashboard.py --check`|
|Rebuild the dashboard data|`python run\_dashboard.py --force`|
|Start again from the raw files|`python run\_dashboard.py --from-raw` (add `--force` to resample)|
|Use another port|`python run\_dashboard.py --port 8080`|

`--from-raw` overwrites the two CSV files in `Data/Processed/`.

\---

## Tech stack

|Layer|Tools|
|-|-|
|Data processing|Python, pandas, NumPy|
|Joins|SQLite (`sqlite3` from the standard library)|
|Cleaning and feature engineering|Jupyter Notebook|
|Pipeline, local server, tests|Python standard library (`argparse`, `http.server`, `hashlib`, `unittest`)|
|Dashboard|HTML5, CSS3, plain JavaScript, hand-built SVG charts|
|Network map|Web Component with Shadow DOM, HTML Canvas, D3.js v7, TopoJSON, us-atlas state shapes|
|Fonts|IBM Plex Sans (Google Fonts), IBM Plex Mono (bundled)|
|Version control|Git and GitHub|

\---

## How it all flows

```mermaid
flowchart TD
    A\["Data/Raw: 12 monthly BTS CSVs"] -->|1 stratified 2% sample| B\["Data/Interim: 12 samples"]
    B -->|2 SQLite joins: airline names, coordinates| C\["Final\_Prepared\_Dataset\_2025.csv"]
    C -->|3 notebook: validate and engineer features| D\["Preprocessed\_And\_Feature\_Engineered\_Dataset\_2025.csv"]
    D -->|4a build\_kpi\_data| E\["dashboard/data/flights-kpi.js"]
    D -->|4b build\_network\_data| F\["network-explorer/data/flight-network-2025.js and .json"]
    E --> G\["dashboard/index.html: cards and charts"]
    F --> H\["network-explorer: route map"]
    E --> H
    H -->|embedded in an iframe| G
    G -->|start-up checks| I\["Green or red status under the title"]
```

### Project layout

```
.
├── run\_dashboard.py          build, check, serve, open
├── open\_dashboard.bat        the same, by double-click on Windows
├── requirements.txt
├── pipeline/
│   ├── config.py             every path and constant
│   ├── sample\_raw\_data.py    stage 1
│   ├── prepare\_dataset.py    stage 2
│   ├── build\_kpi\_data.py     stage 4a
│   └── build\_network\_data.py stage 4b
├── notebooks/                stage 3 (and KPI exploration)
├── dashboard/                page, styles, KPI engine, UI, start-up checks, data/
├── network-explorer/         map component, its self-test, data/, vendor/, fonts/
├── tests/check\_aggregates.py generated files compared with the source CSV
├── docs/                     data contract, embedding guide, strand method
└── Data/                     Raw/, Interim/, Processed/
```

\---

## The pipeline, step by step

### Stage 1: stratified 2% sampling

Each monthly file is grouped by **month × airline × destination airport**, and 2% of the rows are drawn from every group, with a fixed random seed (42) so the result is reproducible.

Why not a simple random 2%? Chance alone could leave a small carrier or a quiet airport badly under-represented. Sampling inside each group keeps the sample's mix close to the real mix.

The result is **139,989 flights**, 14 airlines and 349 airports.

One honest limit: 2% of a group is rounded to whole rows, so a group with 25 or fewer flights in a month contributes nothing. Very rare combinations are missing from the sample.

### Stage 2: joins

The twelve samples are stacked in SQLite and LEFT JOINed with two lookup tables: carrier code to airline name, and airport ID to latitude and longitude (once for the destination, once for the origin). LEFT JOINs mean no flight is dropped because a lookup is missing.

### Stage 3: validation and feature engineering

`notebooks/Preprocessing\_Feature\_Engineering.ipynb` runs four rounds of validation and adds the analysis fields: flight outcome flags, delay status and severity, delay-cause totals, distance band, carrier type, airport tiers and calendar fields. Rows that look duplicated are kept on purpose: flight date and tail number were not selected, so two identical rows can be two real flights.

### Stage 4: browser data

* `flights-kpi.js` holds **one row per flight**, stored column by column as compact binary arrays (base64 text inside a JavaScript file, about 4 MB). Nothing is pre-aggregated, so any filter combination can be computed.
* `flight-network-2025.js` holds **pre-added totals**: one row per route, month, airline and distance band, plus airport and carrier tables (about 19 MB).

### What runs automatically, and when

A web page is not allowed to run Python, so the work is split in two.

**When you use `run\_dashboard.py` (or the `.bat` file):**

1. It compares a fingerprint (SHA-256) of the source CSV and the build scripts with the last build, and rebuilds only if something changed. You never run the two build scripts by hand.
2. It runs 12 tests comparing the generated files with the source CSV.
3. It serves the project locally and opens the dashboard. Reloading the page repeats step 1.

**Every time `dashboard/index.html` opens, even by double-click:**

1. The page recounts flights, completions, late arrivals and cancellations from its own data and compares them with the numbers pandas recorded at build time.
2. It confirms all six cards and four charts rendered.
3. The map reports back that it loaded its data, painted the states and can draw route arcs.

The result appears under the title. Click it to see each check. If it turns red, run `python run\_dashboard.py --force`.

\---

## Where the numbers come from, with only HTML, CSS and JavaScript

Python does the heavy work once, ahead of time, and writes the results as `.js` files. The pages load them with ordinary `<script>` tags, which works even from disk (where browsers block `fetch()` of local files). From then on JavaScript does the arithmetic, HTML and SVG hold the result, and CSS styles it.

### KPI cards

`kpi-engine.js` unpacks the columns into typed arrays. On every filter change it loops over all 139,989 flights, keeps those that match, and adds up running totals. A *completed* flight is one that was not cancelled and has an arrival delay. *Late* means 15 minutes or more.

|Card|Calculation|
|-|-|
|On-time arrival rate|completed flights under 15 minutes late ÷ completed flights, with a 95% Wilson interval, compared with the median airline|
|Disruption rate|(cancelled + no arrival recorded) ÷ all scheduled flights|
|Delay minutes per flight|total minutes of late flights ÷ completed flights (equals share late × average lateness)|
|Severity of late flights|median and 90th percentile arrival delay of late flights|
|Top delay cause|the cause with the most minutes ÷ all minutes assigned to a cause|
|Time recovered in the air|average of departure delay − arrival delay, for flights that left 15+ minutes late|

### Charts

The same engine groups the matching flights by month, airline, cause and outcome. `dashboard.js` then creates SVG shapes (bars, lines, segments) whose sizes are proportional to those values. No chart library is used.

### Network map

1. **States**: us-atlas shapes are projected with D3's Albers USA projection and painted on a canvas.
2. **Routes**: after you pick an airport, the map adds up its route rows for the selected filters.
3. **Strands**: each route is a curve with 1 to 12 slightly braided strands, one per sampled flight up to the cap (one strand stands for about 50 real flights). Details in [docs/STRAND\_METHOD.md](docs/STRAND_METHOD.md).
4. **Colour**: the route's on-time arrival share, from dark red to amber. Grey means fewer than 30 sampled flights.
5. **Clicking**: a second, invisible canvas paints each route in a unique colour. The pixel under your mouse identifies the route.
6. **Popups**: built as HTML from the same data. The airport popup's departure-delay figures come from the flight-level KPI table.

\---

## Why not Dash and Plotly?

Dash and Plotly are good tools, and for many projects they would be the quicker route. For this one they worked against what we wanted to build.

* **The map is the centrepiece.** Braided strands, per-route picking, a custom picker and fly-to zoom needed direct control of the canvas. A chart library draws the chart types it has; to get this look we would have been writing a custom JavaScript component anyway.
* **Nothing to run for the viewer.** A Dash app needs a live Python server. This dashboard is files: it opens by double-click and can be served by any static host.
* **Filtering stays in the browser.** Dash callbacks normally send each interaction to Python and back. Here the data is already in the page. (Dash can do this with clientside callbacks, but then we would be writing the JavaScript regardless.)
* **We own every definition and pixel.** Cards show intervals, minimum sample sizes and plain-language definitions exactly as we designed them.

**What it cost us:** far more code to write and test, hand-built charts without free zoom or export, and every row has to be sent to the browser. That is fine for 140 thousand rows and would not be for seven million. With the full data or many more pages, a server-backed tool would be the better choice.

\---

## What to expect

* **A desktop browser is best.** It was tested in Google Chrome at a desktop screen size.
* **The map takes a moment.** It loads about 19 MB of route data.
* **Card and chart numbers are sample counts.** 139,989 flights stand for roughly seven million. Rates are estimates of the full-data rates; counts are not multiplied by 50.
* **The map starts without routes.** Pick an airport to draw its outgoing routes: use the State and Airport boxes, or zoom in and click an airport dot.
* **Many routes are grey.** Only 1,556 of 6,109 routes have 30 or more sampled flights (they hold about two thirds of the flights).
* **Line thickness saturates.** Every route with 12 or more sampled flights has 12 strands.
* **Some airports are not on the map.** Eight fall outside the Albers USA projection; their flights still count in the totals.
* **The dashboard filters do not drive the map.** The map has its own controls.
* **"State" and "Airport" mean slightly different things.** On the six cards they match the origin *or* the destination. On the four charts they match the destination only, as each chart's subtitle says.
* **Route popups have no median, P90 or delay causes**, because the route table does not carry them.
* **Offline**, the text falls back to a system font. Everything else works.
* **Double-clicking checks but cannot rebuild.** Use `run\_dashboard.py` after changing data.

\---

## More documentation

* [docs/DATA\_CONTRACT.md](docs/DATA_CONTRACT.md): fields and formulas of the map data
* [docs/EMBEDDING.md](docs/EMBEDDING.md): embedding the map elsewhere, API and events
* [docs/STRAND\_METHOD.md](docs/STRAND_METHOD.md): how the strands are generated

## Credits and licences

Data: U.S. Department of Transportation, Bureau of Transportation Statistics, On-Time Performance 2025. State shapes: us-atlas (U.S. Census Bureau boundaries). D3.js and topojson-client: ISC licence. Barlow and IBM Plex fonts: SIL Open Font License. Project code: MIT, see [LICENSE](LICENSE).

