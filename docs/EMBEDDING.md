# Embedding Airway Network Explorer

The explorer is a framework-neutral custom element with no build step. Its libraries and data are local files loaded with classic `<script>` tags, so it works over HTTP and when opened from disk. The only remote request is for the IBM Plex Sans font, which falls back to a system font when offline.

## Plain HTML

Copy the complete `network-explorer/` directory to your static host. `network-explorer/index.html` is the reference page; load the scripts in this order:

```html
<script src="./vendor/d3.min.js"></script>
<script src="./vendor/topojson-client.global.js"></script>
<script src="./vendor/us-states-10m.js"></script>
<script src="./data/flight-network-2025.js"></script>
<!-- Optional: only the airport popup's departure-delay figures need these two -->
<script src="../dashboard/data/flights-kpi.js"></script>
<script src="../dashboard/kpi-engine.js"></script>
<script src="./flight-network-map.js" defer></script>

<flight-network-map data-src="./data/flight-network-2025.json"></flight-network-map>
<script>
  const map = document.querySelector('flight-network-map');
  map.addEventListener('airport-select', event => console.log(event.detail));
  map.addEventListener('route-select', event => console.log(event.detail));
  // Methods: setData(data), setFilters({months, carriers, distanceBands}),
  // setMetric('volume'|'delayRate'|'avgDelay'), setThreshold(n),
  // selectAirport(iata), clearSelection(), fitUS().
</script>
```

With `data-src` set, the element uses `window.FLIGHT_NETWORK_DATA` from the data script if present and otherwise fetches the JSON at that path. You can also pass another object to `map.setData(data)`.

## Dash iframe

Serve `network-explorer/` from the same origin as the Dash app, or from a controlled static host. The simplest integration uses an iframe; use same-origin hosting to allow the parent to send commands and receive events.

```python
from dash import Dash, html

app = Dash(__name__)
app.layout = html.Iframe(
    src="/assets/network-explorer/index.html",
    title="Airway US flight network",
    style={"width": "100%", "height": "850px", "border": "0"},
)
```

Dash may instead mount the custom element in a clientside component; the standalone iframe is least coupled to its renderer. Parent-window messaging is documented below.

## Streamlit iframe

```python
import streamlit as st
import streamlit.components.v1 as components

components.iframe("https://YOUR-STATIC-HOST/network-explorer/index.html", height=850, scrolling=False)
```

Alternatively, `components.html(open("network-explorer/index.html", encoding="utf-8").read(), height=850)` can inline the page, but relative asset URLs then depend on Streamlit's sandbox base URL. A separately hosted static folder is more reliable for local module and JSON paths.

## Generic JavaScript framework

Serve the files as static assets, include the stylesheet once, and import the module once from your app entry point. Then use `<flight-network-map data-src="...">` in the framework template. The component owns its shadow DOM and does not require React/Vue/Svelte wrappers. Pass data or call methods through the element reference after it is mounted.

## API and events

- Properties/methods: `setData(data)`, `setFilters({months, carriers, distanceBands})`, `setMetric('volume'|'delayRate'|'avgDelay')`, `setThreshold(n)`, `selectAirport(iata)`, `clearSelection()`, `fitUS()`.
- DOM events bubble and are composed across the shadow root: `airport-select`, `route-select`, `selection-clear`, `view-change`, `filters-change`. Payload is available at `event.detail`; selection details contain the selected airport or route and current filters where applicable.
- One popup serves both selections. An airport shows outbound flights, destinations, cancellation rate, departure-delay figures and the top five destinations. A route shows flights, airlines, on-time and cancellation rates, a monthly chart and a per-airline table; median/P90 delay and delay causes are not available per route.
- Routes are hidden before airport selection. Selecting an airport reveals only its outbound routes; selecting a route replaces the same popup. `setMetric` is accepted for API compatibility, but route color remains fixed to the late-completed percentage. `setThreshold` filters the selected airport's routes by estimated flights.
- The top-left state picker is alphabetized. Choosing a state opens an alphabetized airport list for that state; with “All states”, the airport list covers the whole mapped network. The list shows five rows at once and scrolls for the remaining names. Choosing an airport performs a smooth zoom-to-location, opens the shared popup, and displays its outgoing routes.

## iframe postMessage protocol

Messages are JSON objects. Use an explicit trusted `targetOrigin` rather than `"*"` in production. The standalone page accepts commands only from its own parent window. Event envelopes are posted back to the parent.

```js
// Parent -> iframe
frame.contentWindow.postMessage({ channel: 'airway-network', type: 'setMetric', value: 'delayRate' }, location.origin);
frame.contentWindow.postMessage({ channel: 'airway-network', type: 'setFilters', value: { months: [6, 7, 8], carriers: ['AA'], distanceBands: [] } }, location.origin);
frame.contentWindow.postMessage({ channel: 'airway-network', type: 'selectAirport', value: 'ATL' }, location.origin);
frame.contentWindow.postMessage({ channel: 'airway-network', type: 'fitUS' }, location.origin);

// Parent receives { channel, type: 'airport-select'|'route-select'|..., detail }
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.data?.channel !== 'airway-network') return;
  console.log(event.data.type, event.data.detail);
});
```

Supported command `type` values: `setData` (`value` is the data object), `setFilters`, `setMetric`, `setThreshold`, `selectAirport`, `clearSelection`, `fitUS`. The parent must validate `event.origin`; the iframe must validate parent origin when a deployment uses a known origin. Do not send sensitive data through this protocol.
