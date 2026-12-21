# Airway Network Explorer

A framework-neutral, dark map of estimated 2025 domestic flight routes. The Web Component uses D3.js v7 and HTML Canvas with locally bundled US state geography and self-hosted fonts; runtime map and data assets are local. It runs without a build step.

## Run locally

From the repository root, build the explorer data and serve the files:

```powershell
python build_data.py
python -m http.server 8000
```

Open `http://localhost:8000/network-explorer/`. Use the selected project Python environment if `python` points elsewhere. The data source remains read-only. The generated JSON is new under `network-explorer/data/`.

## Rebuild and verify data

```powershell
python build_data.py
python -m unittest tests.check_aggregates -v
```

The input is `Data/Processed/Preprocessed_And_Feature_Engineered_Dataset_2025.csv`, an already-sampled dataset. `SAMPLE_SCALE` in `build_data.py` defaults to 50. To build with a different factor, import `build_data` and call `build_data(sample_scale=...)`. Counts on the map are explicitly estimates. Definitions and caveats are in [DATA_CONTRACT.md](DATA_CONTRACT.md).

## Deploy

Publish the repository (or just the `network-explorer/` directory plus the data file) to any static HTTPS host, including GitHub Pages. Keep the relative `vendor/`, `fonts/`, `data/`, CSS, and module paths together. There are no CDN runtime dependencies. The CSV and other original project files are not changed by the build.

## Embed

The primary interface is `<flight-network-map>`, a custom element with a shadow root. For framework-free HTML, add its CSS and module and point `data-src` at the generated JSON. JavaScript frameworks can mount that element directly. Dash and Streamlit can use the standalone static page in an iframe. Copy/paste examples, API signatures, events, and the `postMessage` schema are in [EMBEDDING.md](EMBEDDING.md).

## Current interaction scope

- Wheel or pinch to zoom, drag or touch-drag to pan; double-click zooms in. `+` / `-` and arrow keys work when the map has keyboard focus. Buttons provide zoom, fit-US, and fullscreen controls.
- At overview zoom, state outlines and names are shown. State names shrink and fade during zoom-in; airport dots appear at close zoom and remain a fixed screen size.
- The rounded state picker is alphabetized. Choosing a state opens its alphabetized airport list; “All states” lists airports alphabetically with five rows visible and the rest scrollable. Choosing an airport smoothly flies to it, opens the same popup, and displays its outgoing routes.
- Click an airport dot to open the single empty feature popup and show only its outgoing route arcs. Click an arc to replace the popup with that route; only one popup can be open at a time. Escape or close clears it.
- Route heat color represents completed flights delayed 15 minutes or more divided by completed flights. Hover an arc for the exact percentage, origin, destination, and completed sample size.
- The popup body is intentionally empty pending the student's requested content specification.

## Strand explanation

See [STRAND_METHOD.md](STRAND_METHOD.md) for a 14-line plain-language explanation of the pure strand point generator.

## Local asset licenses

- D3.js 7.9.0: ISC license; included as a local browser distribution.
- topojson-client 3.1.0: ISC license; included as an ES module.
- us-atlas states TopoJSON: public-domain U.S. Census Bureau-derived state boundaries; source package is us-atlas 3.
- Barlow, Barlow Condensed, and IBM Plex Mono WOFF2 assets: SIL Open Font License 1.1. Font metadata is included with the font files; license text is bundled in `network-explorer/fonts/OFL.txt`.

## AI assistance

<!-- Student: complete this section honestly with the AI tools used, what they contributed, what you reviewed, and what you changed. -->
