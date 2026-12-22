/*
 * <flight-network-map>: a custom element that draws the US route network.
 *
 * Four stacked canvases inside a shadow root:
 *   map-canvas      state outlines (rendered once to a cache, then scaled)
 *   route-canvas    route arcs, drawn as braided "strands"
 *   airport-canvas  airport dots, or state names when zoomed out
 *   hit-canvas      reserved for picking; the real colour-picking buffer is
 *                   an off-screen canvas (_pickCache)
 *
 * Flow: _loadAssets() -> setData() -> _refresh() -> _draw(). Nothing but the
 * map is drawn until an airport is selected; then its outbound routes appear.
 */
const topojson = window.topojson;

// Asset URLs are resolved against the page, which also works from file://.
const _baseUrl = document.baseURI;
const stylesheetUrl = new URL('./flight-network-map.css', _baseUrl).href;
const topoUrl = new URL('./vendor/us-states-10m.json', _baseUrl).href;
// Inline SVG icons for the map buttons.
const svg = (name, body) => `<svg viewBox="0 0 24 24" aria-hidden="true"><${name} />${body}</svg>`;
const icon = (kind) => {
  const shapes = {
    collapse: '<path d="m7 10 5 5 5-5"/>', close: '<path d="m6 6 12 12M18 6 6 18"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9a2.5 2.5 0 1 1 4.4 1.6c-1.2 1-2 1.3-2 3M12 17.5h.01"/>',
    reset: '<path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"/><path d="M3 3v5h5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
    fit: '<path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3"/>',
    full: '<path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3"/>',
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${shapes[kind] ?? ''}</g></svg>`;
};
// Escape data before it is inserted with innerHTML.
const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

// Use the already-loaded D3, or inject the local copy once.
function loadD3() {
  if (globalThis.d3?.geoAlbersUsa) return Promise.resolve(globalThis.d3);
  if (globalThis.__airwayD3Promise) return globalThis.__airwayD3Promise;
  globalThis.__airwayD3Promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./vendor/d3.min.js', _baseUrl).href;
    script.onload = () => resolve(globalThis.d3);
    script.onerror = () => reject(new Error('Could not load local D3 bundle.'));
    document.head.append(script);
  });
  return globalThis.__airwayD3Promise;
}

// Number formats (thin space as thousands separator) and small helpers.
const integerFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const decimalFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const exactPercentFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const fmt = { format: (value) => integerFormat.format(value).replaceAll(',', '\u202f').replaceAll('-', '−') };
const fmt1 = { format: (value) => decimalFormat.format(value).replaceAll(',', '\u202f').replaceAll('-', '−') };
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const routeKey = (a, b) => `${a}>${b}`;
// State codes for the State finder.
const US_STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan',
  MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire',
  NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia',
  WI: 'Wisconsin', WY: 'Wyoming', DC: 'District of Columbia',
};
const SORTED_STATES = Object.entries(US_STATES).sort((a, b) => a[1].localeCompare(b[1]));

/**
 * Pure strand geometry. The control point is shifted to the left of travel;
 * for vector d=(dx,dy), its left normal is n=(-dy,dx)/|d|. Each strand adds
 * a sinusoidal normal displacement that vanishes at t=0 and t=1, so every
 * strand converges exactly at both airports while a small phase offset gives
 * the bundle a braided appearance. The return value contains only points and
 * can be generated without touching canvas, DOM, or component state.
 */
function generateStrandPoints(start, end, count, bend, seed = 0, steps = 18) {
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const length = Math.hypot(dx, dy) || 1;
  const normal = [-dy / length, dx / length];
  const control = [(start[0] + end[0]) / 2 + normal[0] * bend, (start[1] + end[1]) / 2 + normal[1] * bend];
  const result = [];
  for (let strand = 0; strand < count; strand += 1) {
    const points = [];
    const lane = strand - (count - 1) / 2;
    const phase = seed * 0.618 + strand * 2.399;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps, one = 1 - t;
      const curveX = one * one * start[0] + 2 * one * t * control[0] + t * t * end[0];
      const curveY = one * one * start[1] + 2 * one * t * control[1] + t * t * end[1];
      const envelope = Math.sin(Math.PI * t);
      const braid = Math.sin(t * Math.PI * 3.2 + phase) * Math.sin(t * Math.PI) * Math.min(1, length / 150);
      const offset = (lane * 0.62 + braid * 1.35) * envelope;
      points.push([curveX + normal[0] * offset, curveY + normal[1] * offset]);
    }
    result.push(points);
  }
  return result;
}

// The component: state, event handling, drawing and popups.
class FlightNetworkMap extends HTMLElement {
  static get observedAttributes() { return ['data-src', 'theme']; }

  // Set up empty state, the HTML of the component and its event listeners.
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._data = null;
    this._filters = { months: [], carriers: [], distanceBands: [] };
    this._selectedStateCode = '';
    this._threshold = 0;
    this._selection = null;
    this._routes = [];
    this._visibleRoutes = [];
    this._airports = [];
    this._airportByCode = new Map();
    this._projection = null;
    this._topology = null;
    this._statesFeature = null;
    this._usBounds = null;
    this._stateLabelPoints = [];
    this._mapCache = document.createElement('canvas');
    this._mapCacheKey = '';
    this._routeCache = document.createElement('canvas');
    this._pickCache = document.createElement('canvas');
    this._routeCacheKey = '';
    this._routeCacheView = { x: 0, y: 0, k: 1 };
    this._routeRedrawTimer = 0;
    this._routeRevision = 0;
    this._projectedAirports = [];
    this._view = { k: 1, x: 0, y: 0 };
    this._size = { width: 0, height: 0, dpr: 1 };
    this._pointer = null;
    this._activePointer = null;
    this._touchPoints = new Map();
    this._pinch = null;
    this._play = false;
    this._playFrame = 0;
    this._resizeObserver = null;
    this._d3 = null;
    this._routePick = new Map();
    this._airportDelaunay = null;
    this._cardOpen = false;
    this._lastFocused = null;
    this.shadowRoot.innerHTML = `
      <link rel="stylesheet" href="${stylesheetUrl}">
      <div class="shell" role="application" aria-label="Airway US domestic flight network map" tabindex="0">
        <canvas class="map-canvas" aria-hidden="true"></canvas><canvas class="route-canvas" aria-hidden="true"></canvas>
        <canvas class="airport-canvas" aria-hidden="true"></canvas><canvas class="hit-canvas" aria-hidden="true"></canvas>
        <div class="ui">
          <section class="geo-filters" aria-label="Find airports by state">
            <div class="geo-field"><label for="state-filter">State</label><input id="state-filter" class="geo-filter-input" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="state-options" placeholder="All states" autocomplete="off"><div class="geo-options state-options" id="state-options" role="listbox" aria-label="States" hidden></div></div>
            <div class="geo-field airport-field"><label for="airport-filter">Airport</label><input id="airport-filter" class="geo-filter-input" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="airport-options" placeholder="All airports" autocomplete="off"><div class="geo-options airport-options" id="airport-options" role="listbox" aria-label="Airports" hidden></div></div>
          </section>
          <div class="legend" aria-label="Route color legend"><div class="legend-title"><span>On-time arrival rate</span><span>routes</span></div><div class="legend-bar"></div><div class="legend-ticks"><span>0%</span><span>50%</span><span>100%</span></div><div class="legend-note"><i class="swatch"></i><span>Low sample (&lt; 30 flights)</span></div></div>
          <div class="readout"><span class="coordinates">LAT — / LON —</span><span class="scale">SCALE —</span></div>
          <div class="attribution">Data: BTS On-Time Performance 2025 (2% sample). Map: US Census via us-atlas.</div>
          <div class="zoom-cluster" aria-label="Map controls"><button class="zoom-button zoom-in" aria-label="Zoom in">${icon('plus')}</button><button class="zoom-button zoom-out" aria-label="Zoom out">${icon('minus')}</button><button class="zoom-button fit-us" aria-label="Fit US">${icon('fit')}</button><button class="zoom-button fullscreen" aria-label="Toggle fullscreen">${icon('full')}</button></div>
          <section class="info-card" role="dialog" aria-modal="false" aria-label="Selected map feature" tabindex="-1"><header class="card-header"><span class="popup-pin" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 21s7-6.1 7-12a7 7 0 1 0-14 0c0 5.9 7 12 7 12Z"/><circle cx="12" cy="9" r="2.3"/></svg></span><div class="card-title"></div><div class="card-actions"><button class="icon-button collapse-card" aria-label="Collapse popup" aria-expanded="true">${icon('collapse')}</button><button class="icon-button close-card" aria-label="Close popup">${icon('close')}</button></div></header><div class="card-body"></div></section>
          <div class="tooltip" hidden></div><div class="empty-state" hidden></div>
        </div>
      </div>`;
    this._els = Object.fromEntries(['shell', 'map-canvas', 'route-canvas', 'airport-canvas', 'hit-canvas', 'scale', 'coordinates', 'geo-filters', 'state-filter', 'state-options', 'airport-filter', 'airport-options', 'info-card', 'card-body', 'card-title', 'tooltip', 'empty-state'].map((name) => [name, this.shadowRoot.querySelector(`.${name}, #${name}`)]));
    this._contexts = ['map-canvas', 'route-canvas', 'airport-canvas', 'hit-canvas'].map((c) => this.shadowRoot.querySelector(`.${c}`).getContext('2d', { alpha: c !== 'map-canvas', willReadFrequently: c === 'hit-canvas' }));
    this._bindUI();
    this._emit('ready', { version: 1 });
  }

  // Added to the page: watch for resizing, load assets, then the data.
  connectedCallback() {
    this._resizeObserver = new ResizeObserver(() => this._resize());
    this._resizeObserver.observe(this);
    this._resize();
    this._loadAssets().then(() => {
      const src = this.getAttribute('data-src');
      if (src && !this._data) {
        if (window.FLIGHT_NETWORK_DATA) this.setData(window.FLIGHT_NETWORK_DATA);
        else fetch(new URL(src, document.baseURI)).then((r) => { if (!r.ok) throw new Error(`Data request failed: ${r.status}`); return r.json(); }).then((data) => this.setData(data)).catch((error) => this._showError(error));
      }
    }).catch((error) => this._showError(error));
    this.setAttribute('role', 'region');
    this.setAttribute('aria-label', 'Airway domestic flight network map');
  }

  // Removed from the page: stop observers and timers.
  disconnectedCallback() {
    this._resizeObserver?.disconnect();
    cancelAnimationFrame(this._playFrame);
    clearTimeout(this._routeRedrawTimer);
  }

  // React to a change of the `theme` attribute.
  attributeChangedCallback(name, oldValue, newValue) {
    if (name === 'theme' && oldValue !== newValue) this.dataset.theme = newValue || '';
  }

  // Load D3 and the state shapes (embedded copy first, fetch as fallback).
  async _loadAssets() {
    if (this._d3 && this._topology) return;
    const topoPromise = window.US_STATES_TOPO ? Promise.resolve(window.US_STATES_TOPO) : fetch(topoUrl).then((r) => { if (!r.ok) throw new Error('Could not load local US map topology.'); return r.json(); });
    const [d3, topology] = await Promise.all([loadD3(), topoPromise]);
    this._d3 = d3;
    this._topology = topology;
    this._statesFeature = topojson.feature(topology, topology.objects.states);
    this._mapCacheKey = '';
    this._resize();
      if (this._data) {
        this._renderAirportOptions(this._els['airport-filter'].value);
      this._refresh();
    } else this._draw();
  }

  // Wire buttons, the two search boxes, wheel / pointer / keyboard input.
  _bindUI() {
    const q = (s) => this.shadowRoot.querySelector(s);
    q('.fit-us').addEventListener('click', () => this.fitUS());
    q('.zoom-in').addEventListener('click', () => this._zoomAt(this._size.width / 2, this._size.height / 2, 1.5));
    q('.zoom-out').addEventListener('click', () => this._zoomAt(this._size.width / 2, this._size.height / 2, 1 / 1.5));
    q('.fullscreen').addEventListener('click', () => this._toggleFullscreen());
    q('.close-card').addEventListener('click', () => this.clearSelection());
    q('.collapse-card').addEventListener('click', () => {
      const collapsed = this._els['info-card'].classList.toggle('collapsed');
      q('.collapse-card').setAttribute('aria-expanded', String(!collapsed));
      q('.collapse-card').setAttribute('aria-label', collapsed ? 'Expand popup' : 'Collapse popup');
    });
    this._els['state-filter'].addEventListener('focus', () => this._openStateOptions());
    this._els['state-filter'].addEventListener('input', () => {
      this._els['airport-options'].hidden = true;
      this._els['airport-filter'].setAttribute('aria-expanded', 'false');
      const query = this._els['state-filter'].value;
      if (!query) { this._selectedStateCode = ''; this._renderAirportOptions(''); }
      this._renderStateOptions(query);
    });
    this._els['state-filter'].addEventListener('keydown', (event) => this._onStateFilterKeyDown(event));
    this._els['state-options'].addEventListener('click', (event) => {
      const option = event.target.closest('[data-state-code]');
      if (option) this._chooseState(option.dataset.stateCode);
    });
    this._els['state-options'].addEventListener('keydown', (event) => this._onGeoOptionKeyDown(event, 'state'));
    this._els['airport-filter'].addEventListener('focus', () => {
      this._els['state-options'].hidden = true;
      this._els['state-filter'].setAttribute('aria-expanded', 'false');
      const selectedName = this._selection?.kind === 'airport' ? this._selection.airport.name : '';
      const currentValue = this._els['airport-filter'].value;
      const query = selectedName && currentValue === selectedName ? '' : currentValue;
      if (query === '') this._els['airport-filter'].select();
      this._renderAirportOptions(query, true);
    });
    this._els['airport-filter'].addEventListener('input', () => {
      this._els['state-options'].hidden = true;
      this._els['state-filter'].setAttribute('aria-expanded', 'false');
      this._renderAirportOptions(this._els['airport-filter'].value, true);
    });
    this._els['airport-filter'].addEventListener('keydown', (event) => this._onAirportFilterKeyDown(event));
    this._els['airport-options'].addEventListener('click', (event) => {
      const option = event.target.closest('[data-airport-iata]');
      if (option) this._chooseAirport(option.dataset.airportIata);
    });
    this._els['airport-options'].addEventListener('keydown', (event) => this._onGeoOptionKeyDown(event, 'airport'));
    this._els.shell.addEventListener('pointerdown', (event) => {
      if (!event.composedPath().includes(this._els['geo-filters'])) this._closeGeoOptions();
    });
    this._els.shell.addEventListener('wheel', (e) => { if (e.target.closest('.info-card')) return; e.preventDefault(); const rect = this._els.shell.getBoundingClientRect(); this._zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0012)); }, { passive: false });
    this._els.shell.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    this._els.shell.addEventListener('pointermove', (e) => this._onPointerMove(e));
    this._els.shell.addEventListener('pointerup', (e) => this._onPointerUp(e));
    this._els.shell.addEventListener('pointercancel', (e) => this._onPointerUp(e));
    this._els.shell.addEventListener('dblclick', (e) => { if (e.target.closest('.ui')) return; const r = this._els.shell.getBoundingClientRect(); this._zoomAt(e.clientX - r.left, e.clientY - r.top, 1.8); });
    this._els.shell.addEventListener('keydown', (e) => this._onKeyDown(e));
    this.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this._cardOpen) this.clearSelection(); });
  }

  // Show a readable message instead of a blank map.
  _showError(error) {
    this._els['empty-state'].hidden = false;
    this._els['empty-state'].textContent = `Map data unavailable: ${error.message}`;
    console.error('[Airway]', error);
  }

  // Accept the generated payload and index airports by code.
  setData(data) {
    if (!data || !Array.isArray(data.airports) || !Array.isArray(data.routes_agg) || !Array.isArray(data.airport_agg)) throw new TypeError('setData expects airports, routes_agg, and airport_agg arrays.');
    this._data = data;
    this._airports = [...data.airports].sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.iata).localeCompare(String(b.iata)));
    this._airportByCode = new Map(this._airports.map((a) => [a.iata, a]));
    this._airportDelaunay = null;
    this._projectedAirports = [];
    this._routeCacheKey = '';
    if (this._projection) this._projectedAirports = this._airports.map((airport) => ({ airport, point: this._projectAirport(airport) })).filter((item) => item.point);
    this._airportAggByCode = new Map();
    for (const row of data.airport_agg) {
      const rows = this._airportAggByCode.get(row.airport) ?? [];
      rows.push(row); this._airportAggByCode.set(row.airport, rows);
    }
    this._renderAirportOptions(this._els['airport-filter'].value);
    this._refresh();
    return this;
  }

  // State finder: list, open, choose, keyboard navigation.
  _renderStateOptions(query = '') {
    const needle = query.trim().toLocaleLowerCase();
    const states = SORTED_STATES.filter(([code, name]) => !needle || `${name} ${code}`.toLocaleLowerCase().includes(needle));
    this._els['state-options'].innerHTML = states.map(([code, name]) =>
      `<button class="geo-option" type="button" role="option" data-state-code="${code}">${escapeHTML(name)}</button>`
    ).join('');
    this._els['state-options'].scrollTop = 0;
    this._els['state-options'].hidden = false;
    this._els['state-filter'].setAttribute('aria-expanded', 'true');
  }

  _openStateOptions() {
    this._els['airport-options'].hidden = true;
    this._els['airport-filter'].setAttribute('aria-expanded', 'false');
    const current = this._els['state-filter'].value;
    const query = SORTED_STATES.some(([, name]) => name === current) ? '' : current;
    if (!query) this._els['state-filter'].select();
    this._renderStateOptions(query);
  }

  _chooseState(code) {
    const name = US_STATES[code] ?? '';
    this._selectedStateCode = code;
    this._els['state-filter'].value = name;
    this._els['airport-filter'].value = '';
    this._closeGeoOptions();
    this._renderAirportOptions('', true);
    this._els['airport-filter'].focus();
    this._emit('filters-change', { ...this._filters, state: code || null });
  }

  _onStateFilterKeyDown(event) {
    const options = [...this._els['state-options'].querySelectorAll('[data-state-code]')];
    if (event.key === 'ArrowDown' && options.length) { event.preventDefault(); options[0].focus(); }
    else if (event.key === 'Escape') this._closeGeoOptions();
    else if (event.key === 'Enter' && options.length === 1) { event.preventDefault(); this._chooseState(options[0].dataset.stateCode); }
  }

  _onGeoOptionKeyDown(event, kind) {
    const list = kind === 'state' ? this._els['state-options'] : this._els['airport-options'];
    const input = kind === 'state' ? this._els['state-filter'] : this._els['airport-filter'];
    const options = [...list.querySelectorAll('.geo-option')];
    const current = options.indexOf(event.target.closest('.geo-option'));
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      options[(current + step + options.length) % options.length]?.focus();
    } else if (event.key === 'Home') { event.preventDefault(); options[0]?.focus(); }
    else if (event.key === 'End') { event.preventDefault(); options.at(-1)?.focus(); }
    else if (event.key === 'Escape') { this._closeGeoOptions(); input.focus(); }
  }

  _closeGeoOptions() {
    this._els['state-options'].hidden = true;
    this._els['airport-options'].hidden = true;
    this._els['state-filter'].setAttribute('aria-expanded', 'false');
    this._els['airport-filter'].setAttribute('aria-expanded', 'false');
  }

  // Airport finder: filtered by the chosen state and the typed text.
  _renderAirportOptions(query = '', open = false) {
    const needle = query.trim().toLocaleLowerCase();
    const airports = this._airports.filter((airport) => {
      if (this._selectedStateCode && airport.state !== this._selectedStateCode) return false;
      if (this._projection && !this._projectAirport(airport)) return false;
      return !needle || `${airport.name} ${airport.iata} ${airport.city}`.toLocaleLowerCase().includes(needle);
    });
    this._els['airport-options'].innerHTML = airports.length ? airports.map((airport) =>
      `<button class="geo-option airport-option" type="button" role="option" data-airport-iata="${escapeHTML(airport.iata)}"><span class="airport-option-name">${escapeHTML(airport.name)}</span><span class="airport-option-code">${escapeHTML(airport.iata)}</span></button>`
    ).join('') : '<div class="airport-empty" role="status">No airports found</div>';
    this._els['airport-options'].scrollTop = 0;
    this._els['airport-options'].hidden = !open;
    this._els['airport-filter'].setAttribute('aria-expanded', String(open));
  }

  _onAirportFilterKeyDown(event) {
    const options = [...this._els['airport-options'].querySelectorAll('[data-airport-iata]')].filter((option) => option.dataset.airportIata);
    if (event.key === 'ArrowDown' && options.length) {
      event.preventDefault(); options[0].focus();
    } else if (event.key === 'Escape') {
      this._closeGeoOptions();
    } else if (event.key === 'Enter' && options.length === 1) {
      event.preventDefault(); this._chooseAirport(options[0].dataset.airportIata);
    }
  }

  // Picking an airport selects it and flies the camera there.
  _chooseAirport(iata) {
    const airport = this._airportByCode.get(iata);
    if (!airport) return;
    this._els['airport-filter'].value = airport.name;
    this._closeGeoOptions();
    this.selectAirport(iata);
    this._flyToAirport(airport);
  }

  // Smooth zoom using d3.interpolateZoom; instant if reduced motion is set.
  _flyToAirport(airport) {
    const point = this._projectAirport(airport);
    if (!point || !this._d3?.interpolateZoom) return;
    const width = this._size.width, height = this._size.height;
    const startCenter = [(width / 2 - this._view.x) / this._view.k, (height / 2 - this._view.y) / this._view.k];
    const targetZoom = Math.max(5.5, Math.min(7.5, this._view.k));
    const destination = [point[0], point[1], width / targetZoom];
    const interpolate = this._d3.interpolateZoom([...startCenter, width / this._view.k], destination);
    const began = performance.now(), duration = 950;
    const tick = (now) => {
      const t = clamp((now - began) / duration, 0, 1);
      const [cx, cy, span] = interpolate(t);
      this._view.k = width / span;
      this._view.x = width / 2 - cx * this._view.k;
      this._view.y = height / 2 - cy * this._view.k;
      this._constrainView();
      this._draw();
      if (t < 1) requestAnimationFrame(tick);
      else { this._scheduleRouteCacheRefresh(); this._emit('view-change', { ...this._view, target: airport.iata }); }
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const [cx, cy, span] = destination;
      this._view = { k: width / span, x: width / 2 - cx * width / span, y: height / 2 - cy * width / span };
      this._constrainView(); this._draw(); this._scheduleRouteCacheRefresh();
    } else requestAnimationFrame(tick);
  }

  // Public API: month / carrier / distance-band filters, metric and threshold.
  setFilters(filters = {}) {
    this._filters = { ...this._filters, ...filters };
    this._refresh();
    this._emit('filters-change', { ...this._filters });
    return this;
  }

  setMetric(metric) {
    if (!['volume', 'delayRate', 'avgDelay'].includes(metric)) throw new TypeError('Metric must be volume, delayRate, or avgDelay. Route colors currently remain fixed to late-completed rate.');
    this._emit('filters-change', { ...this._filters, metric });
    return this;
  }

  setThreshold(value) {
    const threshold = Number(value);
    if (!Number.isFinite(threshold) || threshold < 0) throw new TypeError('Threshold must be a non-negative number.');
    this._threshold = threshold;
    this._refresh();
    this._emit('filters-change', { ...this._filters, threshold });
    return this;
  }

  // Popup content. Airport mode: outbound summary. Route mode: route summary.
  _renderCard() {
    if (!this._selection || !this._data) return;
    const body = this._els['card-body'];
    const MON = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
    const carrierName = (code) => {
      const c = (this._data.carriers || []).find((x) => (x.code ?? x.id) === code);
      return c ? (c.name || code) : code;
    };
    const kv = (label, value, color) =>
      `<div class="pop-kv"><span>${escapeHTML(label)}</span><strong${color ? ` style="color:${color}"` : ''}>${escapeHTML(value)}</strong></div>`;

    if (this._selection.kind === 'airport') {
      const ap = this._selection.airport;
      this._els['card-title'].textContent = `${ap.iata} · ${ap.name}`;
      const rows = this._data.routes_agg.filter((r) => {
        if (r.origin !== ap.iata) return false;
        if (this._filters.months?.length && !this._filters.months.includes(Number(r.month))) return false;
        if (this._filters.carriers?.length && !this._filters.carriers.includes(r.carrier)) return false;
        return true;
      });
      let sched = 0, cancelled = 0;
      const destMap = new Map();
      for (const r of rows) {
        sched += r.sampledFlights || 0;
        cancelled += r.cancelledFlights || 0;
        destMap.set(r.dest, (destMap.get(r.dest) || 0) + (r.sampledFlights || 0));
      }
      const cancelRate = sched > 0 ? `${fmt1.format((cancelled / sched) * 100)}%` : 'N/A';
      const top5 = [...destMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
      const maxD = top5[0]?.[1] || 1;
      const bars = top5.map(([code, cnt]) =>
        `<div class="pop-bar-row"><span>${escapeHTML(code)}</span><div class="pop-bar-track"><div class="pop-bar-fill" style="width:${((cnt / maxD) * 100).toFixed(1)}%;background:#F59E0B"></div></div><span class="num">${fmt.format(cnt)}</span></div>`
      ).join('') || '<div class="pop-note">No outbound destinations in this view.</div>';

      // Exact outbound DEP_DELAY stats from flight-level flights-kpi.js (no exporter change needed)
      let depOnTimeRate = 'N/A', depAvg = 'N/A', depMed = 'N/A', depNote = 'DEP_DELAY unavailable.';
      if (window.FLIGHTS_KPI && window.KPI) {
        if (!this._kpiTable) this._kpiTable = window.KPI.load(window.FLIGHTS_KPI);
        const t = this._kpiTable, apIdx = t.meta.airports.findIndex((x) => x.code === ap.iata);
        if (apIdx >= 0) {
          const validDep = [];
          let onTimeDep = 0;
          const M = t.M;
          for (let i = 0; i < t.n; i++) {
            if (t.origin[i] !== apIdx) continue;
            if (t.cancelled[i] === 1) continue;
            if (this._filters.months?.length && !this._filters.months.includes(Number(t.month[i]))) continue;
            if (this._filters.carriers?.length) {
              const cc = t.meta.carriers[t.carrier[i]]?.code;
              if (!this._filters.carriers.includes(cc)) continue;
            }
            const d = t.dep[i];
            if (d === M || !Number.isFinite(d)) continue;
            validDep.push(d);
            if (d < 15) onTimeDep++;
          }
          if (validDep.length > 0) {
            depOnTimeRate = `${fmt1.format((onTimeDep / validDep.length) * 100)}%`;
            const sumDep = validDep.reduce((a, b) => a + b, 0);
            depAvg = `${fmt1.format(sumDep / validDep.length)} min`;
            validDep.sort((a, b) => a - b);
            const mid = Math.floor(validDep.length / 2);
            const medVal = validDep.length % 2 ? validDep[mid] : (validDep[mid - 1] + validDep[mid]) / 2;
            depMed = `${fmt1.format(medVal)} min`;
            depNote = `Based on ${fmt.format(validDep.length)} non-cancelled outbound flights with valid DEP_DELAY.`;
          } else {
            depNote = 'No valid non-cancelled DEP_DELAY observations in this view.';
          }
        }
      }

      body.innerHTML = `
        <div class="pop-sec"><div class="pop-id">${escapeHTML(ap.city)}, ${escapeHTML(ap.state)} · Outbound sample</div></div>
        <div class="pop-sec"><div class="pop-grid">
          ${kv('Outbound flights', fmt.format(sched), '#38BDF8')}
          ${kv('Unique destinations', fmt.format(destMap.size))}
          ${kv('Cancellation rate', cancelRate, '#F87171')}
          ${kv('On-time dep rate', depOnTimeRate, '#34D399')}
          ${kv('Avg dep delay', depAvg, '#F59E0B')}
          ${kv('Median dep delay', depMed)}
        </div><div class="pop-note">${escapeHTML(depNote)}</div></div>
        <div class="pop-sec"><div class="pop-h">Top 5 Outbound Destinations</div>${bars}</div>`;
      return;
    }

    // ROUTE MODE
    const rt = this._selection.route;
    const orig = this._airportByCode.get(rt.origin);
    const dest = this._airportByCode.get(rt.dest);
    this._els['card-title'].textContent = `${rt.origin} → ${rt.dest}`;
    const rows = this._data.routes_agg.filter((r) => {
      if (r.origin !== rt.origin || r.dest !== rt.dest) return false;
      if (this._filters.months?.length && !this._filters.months.includes(Number(r.month))) return false;
      if (this._filters.carriers?.length && !this._filters.carriers.includes(r.carrier)) return false;
      return true;
    });
    let sched = 0, comp = 0, late15 = 0, canc = 0;
    const bands = new Set();
    const byMonth = Array.from({ length: 12 }, () => ({ comp: 0, late: 0 }));
    const byCarrier = new Map();
    for (const r of rows) {
      sched += r.sampledFlights || 0;
      comp += r.completedFlights || 0;
      late15 += r.late15Flights || 0;
      canc += r.cancelledFlights || 0;
      if (r.distanceBand) bands.add(r.distanceBand);
      const mi = Number(r.month) - 1;
      if (mi >= 0 && mi < 12) { byMonth[mi].comp += r.completedFlights || 0; byMonth[mi].late += r.late15Flights || 0; }
      const c = byCarrier.get(r.carrier) || { code: r.carrier, sched: 0, comp: 0, late: 0 };
      c.sched += r.sampledFlights || 0; c.comp += r.completedFlights || 0; c.late += r.late15Flights || 0;
      byCarrier.set(r.carrier, c);
    }
    const onTimeRate = comp > 0 ? `${fmt1.format(((comp - late15) / comp) * 100)}%` : 'N/A';
    const cancelRate = sched > 0 ? `${fmt1.format((canc / sched) * 100)}%` : 'N/A';

    // Monthly line chart (#34D399)
    const W = 280, H = 76, pl = 26, pr = 8, pt = 8, pb = 18, pw = W - pl - pr, ph = H - pt - pb;
    const pts = byMonth.map((m, i) => m.comp > 0 ? [pl + (i / 11) * pw, pt + ph - ((m.comp - m.late) / m.comp) * ph] : null);
    const dPath = pts.map((p, i) => p ? `${pts.slice(0, i).some(Boolean) ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}` : '').join(' ');
    const lineSvg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">
      <line x1="${pl}" x2="${W - pr}" y1="${pt}" y2="${pt}" stroke="rgba(255,255,255,.12)"/>
      <line x1="${pl}" x2="${W - pr}" y1="${pt + ph}" y2="${pt + ph}" stroke="rgba(255,255,255,.12)"/>
      <text x="${pl - 4}" y="${pt + 4}" text-anchor="end" fill="#94A3B8" font-size="9">100%</text>
      <text x="${pl - 4}" y="${pt + ph + 3}" text-anchor="end" fill="#94A3B8" font-size="9">0%</text>
      ${dPath ? `<path d="${dPath}" fill="none" stroke="#34D399" stroke-width="1.8"/>` : ''}
      ${pts.map((p, i) => p ? `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.2" fill="#34D399"/>` : '').join('')}
      ${MON.map((m, i) => `<text x="${(pl + (i / 11) * pw).toFixed(1)}" y="${H - 4}" text-anchor="middle" fill="#94A3B8" font-size="8.5">${m}</text>`).join('')}
    </svg>`;

    const cRows = [...byCarrier.values()]
      .map((c) => ({ ...c, ot: c.comp > 0 ? ((c.comp - c.late) / c.comp) * 100 : -1 }))
      .sort((a, b) => b.ot - a.ot)
      .map((c) => `<tr><td>${escapeHTML(carrierName(c.code))}</td><td class="num">${fmt.format(c.sched)}</td><td class="num">${c.ot >= 0 ? fmt1.format(c.ot) + '%' : 'N/A'}</td></tr>`)
      .join('') || '<tr><td colspan="3" class="pop-note">No airline data</td></tr>';

    body.innerHTML = `
      <div class="pop-sec">
        <div class="pop-id">${escapeHTML(orig?.name || rt.origin)} → ${escapeHTML(dest?.name || rt.dest)}</div>
      </div>
      <div class="pop-sec"><div class="pop-grid">
        ${kv('Distance band', bands.size ? [...bands].join(', ') : 'N/A')}
        ${kv('Scheduled flights', fmt.format(sched), '#38BDF8')}
        ${kv('Airlines', fmt.format(byCarrier.size))}
        ${kv('On-time arrival', onTimeRate, '#34D399')}
        ${kv('Cancellation rate', cancelRate, '#F87171')}
        ${kv('Median / P90 delay', 'N/A')}
      </div><div class="pop-note">Per-flight ARR_DELAY &amp; route causes not in routes_agg export.</div></div>
      <div class="pop-sec"><div class="pop-h">Monthly On-Time Arrival Performance</div>${lineSvg}</div>
      <div class="pop-sec"><div class="pop-h">Airline Performance on This Route</div>
        <table class="pop-tbl"><thead><tr><th>Airline</th><th class="num">Flights</th><th class="num">On-time</th></tr></thead><tbody>${cRows}</tbody></table>
      </div>
      <div class="pop-sec"><div class="pop-h">Recorded Delay Causes</div><div class="pop-note">Unavailable at route level in current export.</div></div>`;
  }

  // Public API: open an airport, close the popup, or zoom back out.
  selectAirport(iata) {
    const airport = this._airportByCode.get(String(iata).toUpperCase());
    if (!airport) return false;
    this._selection = { kind: 'airport', airport };
    this._openCard(); this._refresh(); this._renderCard();
    this._emit('airport-select', { airport, filters: this._filters });
    return true;
  }

  clearSelection() {
    if (!this._selection) return;
    this._selection = null;
    this._closeCard(); this._refresh(); this._emit('selection-clear', {});
  }

  fitUS() {
    const current = { ...this._view };
    this._view = { k: 1, x: 0, y: 0 };
    this._constrainView();
    const destination = { ...this._view };
    this._view = current;
    this._animateView(destination); return this;
  }

  // Dispatch a DOM event that crosses the shadow boundary.
  _emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  // Sum route rows (route x month x carrier) into one record per route.
  _filteredRouteGroups() {
    if (!this._data || !this._selection) return [];
    const groups = new Map();
    for (const row of this._data.routes_agg) {
      if (this._filters.months?.length && !this._filters.months.includes(Number(row.month))) continue;
      if (this._filters.carriers?.length && !this._filters.carriers.includes(row.carrier)) continue;
      if (this._filters.distanceBands?.length && !this._filters.distanceBands.includes(row.distanceBand)) continue;
      if (this._selection.kind === 'airport' && row.origin !== this._selection.airport.iata) continue;
      if (this._selection.kind === 'route' && (row.origin !== this._selection.route.origin || row.dest !== this._selection.route.dest)) continue;
      const key = routeKey(row.origin, row.dest);
      const route = groups.get(key) ?? { origin: row.origin, dest: row.dest, sampledFlights: 0, completedFlights: 0, late15Flights: 0, delayMinutes: 0, cancelledFlights: 0, carriers: new Map(), distanceBands: new Set() };
      route.sampledFlights += row.sampledFlights;
      route.completedFlights += row.completedFlights;
      route.late15Flights += row.late15Flights;
      route.delayMinutes += row.delayMinutes;
      route.cancelledFlights += row.cancelledFlights;
      route.carriers.set(row.carrier, (route.carriers.get(row.carrier) ?? 0) + row.sampledFlights);
      route.distanceBands.add(row.distanceBand);
      groups.set(key, route);
    }
    return [...groups.values()].map((r) => ({
      ...r,
      estimatedFlights: r.sampledFlights * (this._data.sampleScale || 50),
      delayRate: r.completedFlights ? r.late15Flights / r.completedFlights : 0,
      avgDelay: r.late15Flights ? r.delayMinutes / r.late15Flights : 0,
      topCarriers: [...r.carriers.entries()].sort((a, b) => b[1] - a[1]),
    })).sort((a, b) => b.estimatedFlights - a.estimatedFlights);
  }

  // Recompute visible routes, redraw, and update an open popup.
  _refresh() {
    if (!this._data) { this._draw(); return; }
    this._routeRevision += 1;
    this._routes = this._filteredRouteGroups();
    this._visibleRoutes = this._routes.filter((route) => route.estimatedFlights >= this._threshold);
    this._draw();
    if (this._cardOpen) this._renderCard();
  }

  // Fit the Albers USA projection to the element and rebuild cached layers.
  _resize() {
    if (!this._els) return;
    const rect = this.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this._size = { width: rect.width, height: rect.height, dpr };
    for (const canvas of this.shadowRoot.querySelectorAll('canvas')) {
      canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr);
      canvas.style.width = `${rect.width}px`; canvas.style.height = `${rect.height}px`;
    }
    if (this._d3 && this._topology) {
      const states = this._statesFeature;
      const padding = Math.max(34, Math.min(rect.width, rect.height) * 0.065);
      this._projection = this._d3.geoAlbersUsa().fitExtent([[padding, padding], [rect.width - padding, rect.height - padding]], states);
      this._usBounds = this._d3.geoPath(this._projection).bounds(states);
      this._stateLabelPoints = states.features.map((feature) => ({
        name: String(feature.properties?.name ?? '').toUpperCase(),
        point: this._projection(this._d3.geoCentroid(feature)),
        area: this._d3.geoArea(feature),
      })).filter((item) => item.point && item.name).sort((a, b) => b.area - a.area);
      this._constrainView();
      this._mapCacheKey = '';
      this._routeCacheKey = '';
      this._airportDelaunay = null;
      this._projectedAirports = this._airports.map((airport) => ({ airport, point: this._projectAirport(airport) })).filter((item) => item.point);
    }
    this._draw();
  }

  _stateFeature() { return this._statesFeature; }

  // Draw all layers for the current view.
  _draw() {
    if (!this._size.width || !this._size.height) return;
    this._drawMap(); this._drawRoutes(); this._drawAirports(); this._drawScale();
    if (this._pointer && !this._pointer.dragging) this._updateHover(this._pointer.x, this._pointer.y);
  }

  _prepare(ctx) { ctx.setTransform(this._size.dpr, 0, 0, this._size.dpr, 0, 0); ctx.clearRect(0, 0, this._size.width, this._size.height); }

  // Background and states, copied from the cache with the current zoom and pan.
  _drawMap() {
    const ctx = this._contexts[0]; this._prepare(ctx); ctx.fillStyle = '#06080C'; ctx.fillRect(0, 0, this._size.width, this._size.height);
    if (!this._projection || !this._d3) return;
    const cacheKey = `${this._size.width}:${this._size.height}:${this._size.dpr}:${this._projection.scale()}`;
    if (cacheKey !== this._mapCacheKey) this._renderMapCache(cacheKey);
    ctx.save(); ctx.translate(this._view.x, this._view.y); ctx.scale(this._view.k, this._view.k);
    ctx.drawImage(this._mapCache, 0, 0, this._size.width, this._size.height);
    ctx.restore();
  }

  _renderMapCache(key) {
    const canvas = this._mapCache, ctx = canvas.getContext('2d');
    canvas.width = Math.round(this._size.width * this._size.dpr);
    canvas.height = Math.round(this._size.height * this._size.dpr);
    ctx.setTransform(this._size.dpr, 0, 0, this._size.dpr, 0, 0);
    ctx.fillStyle = '#06080C'; ctx.fillRect(0, 0, this._size.width, this._size.height);
    const path = this._d3.geoPath(this._projection, ctx);
    ctx.beginPath(); path(this._stateFeature()); ctx.fillStyle = '#0E131B'; ctx.fill();
    ctx.beginPath(); path(topojson.mesh(this._topology, this._topology.objects.states, (a, b) => a !== b)); ctx.strokeStyle = '#647181'; ctx.lineWidth = 1.1; ctx.stroke();
    ctx.beginPath(); path(topojson.mesh(this._topology, this._topology.objects.nation)); ctx.strokeStyle = '#8B96A4'; ctx.lineWidth = 1.35; ctx.stroke();
    this._mapCacheKey = key;
  }

  // Arcs. Strand count = estimated flights / 50 (1 to 12). Colour = on-time rate;
  // grey if fewer than 30 sampled flights. Also paints the hidden picking canvas,
  // where every route has a unique colour, so a click can be mapped to a route.
  _drawRoutes() {
    const ctx = this._contexts[1], pick = this._contexts[3];
    if (!this._projection) return;
    const key = `${this._routeRevision}:${this._size.width}:${this._size.height}:${this._size.dpr}`;
    this._prepare(ctx); this._prepare(pick);
    if (key === this._routeCacheKey) {
      const scale = this._view.k / this._routeCacheView.k;
      const dx = this._view.x - this._routeCacheView.x * scale, dy = this._view.y - this._routeCacheView.y * scale;
      ctx.setTransform(this._size.dpr * scale, 0, 0, this._size.dpr * scale, this._size.dpr * dx, this._size.dpr * dy);
      ctx.drawImage(this._routeCache, 0, 0, this._size.width, this._size.height);
      return;
    }
    this._routePick.clear();
    this._routeCache.width = Math.round(this._size.width * this._size.dpr);
    this._routeCache.height = Math.round(this._size.height * this._size.dpr);
    this._pickCache.width = this._routeCache.width;
    this._pickCache.height = this._routeCache.height;
    const routeCtx = this._routeCache.getContext('2d');
    const pickCtx = this._pickCache.getContext('2d', { willReadFrequently: true });
    routeCtx.setTransform(this._size.dpr, 0, 0, this._size.dpr, 0, 0);
    pickCtx.setTransform(this._size.dpr, 0, 0, this._size.dpr, 0, 0);
    routeCtx.clearRect(0, 0, this._size.width, this._size.height);
    pickCtx.clearRect(0, 0, this._size.width, this._size.height);
    routeCtx.save(); routeCtx.globalCompositeOperation = 'source-over';
    pickCtx.save();
    this._routeCacheView = { ...this._view };
    const drawable = this._visibleRoutes.filter((r) => this._projectAirport(this._airportByCode.get(r.origin)) && this._projectAirport(this._airportByCode.get(r.dest)));
    for (let index = 0; index < drawable.length; index += 1) {
      const route = drawable[index], a = this._projectAirport(this._airportByCode.get(route.origin)), b = this._projectAirport(this._airportByCode.get(route.dest));
      const start = [this._view.x + a[0] * this._view.k, this._view.y + a[1] * this._view.k];
      const end = [this._view.x + b[0] * this._view.k, this._view.y + b[1] * this._view.k];
      const tooFew = route.sampledFlights < 30;
      const lateRate = clamp(route.delayRate, 0, 1);
      const color = tooFew ? '#8293a7' : this._heatColor(1 - lateRate);
      const opacity = tooFew ? 0.24 : 0.30 + 0.22 * lateRate;
      const strands = clamp(Math.round(route.estimatedFlights / 50), 1, 12);
      const pointsList = generateStrandPoints(start, end, strands, Math.min(70, Math.max(12, Math.hypot(end[0] - start[0], end[1] - start[1]) * 0.12)), index, 8);
      const rgb = this._colorForPick(index + 1); this._routePick.set(rgb.key, route);
      for (const points of pointsList) {
        routeCtx.beginPath(); routeCtx.moveTo(...points[0]);
        for (let p = 1; p < points.length; p += 1) routeCtx.lineTo(...points[p]);
        routeCtx.strokeStyle = color; routeCtx.globalAlpha = opacity * 0.08; routeCtx.lineWidth = 2.8; routeCtx.stroke();
        routeCtx.globalAlpha = opacity * 0.2; routeCtx.lineWidth = 1.25; routeCtx.stroke();
        routeCtx.globalAlpha = opacity * 0.82; routeCtx.lineWidth = 0.55; routeCtx.stroke();
      }
      pickCtx.beginPath(); pickCtx.moveTo(start[0], start[1]);
      const bend = Math.min(70, Math.max(12, Math.hypot(end[0] - start[0], end[1] - start[1]) * 0.12));
      const dx = end[0] - start[0], dy = end[1] - start[1], len = Math.hypot(dx, dy) || 1;
      pickCtx.quadraticCurveTo((start[0] + end[0]) / 2 - dy / len * bend, (start[1] + end[1]) / 2 + dx / len * bend, end[0], end[1]);
      pickCtx.strokeStyle = `rgb(${rgb.r},${rgb.g},${rgb.b})`; pickCtx.lineWidth = 8; pickCtx.globalAlpha = 1; pickCtx.stroke();
    }
    routeCtx.restore(); pickCtx.restore();
    this._routeCacheKey = key;
    ctx.setTransform(this._size.dpr, 0, 0, this._size.dpr, 0, 0);
    ctx.drawImage(this._routeCache, 0, 0, this._size.width, this._size.height);
  }

  // Airport dots from zoom 2.8; a Delaunay index finds the nearest one quickly.
  _drawAirports() {
    const ctx = this._contexts[2]; this._prepare(ctx);
    if (!this._projection) return;
    const points = this._projectedAirports;
    this._lastProjectedAirports = points;
    if (!this._airportDelaunay && this._d3 && points.length) this._airportDelaunay = this._d3.Delaunay.from(points, (p) => p.point[0], (p) => p.point[1]);
    ctx.save();
    if (this._view.k >= 2.8) {
      for (const item of points) {
        const x = this._view.x + item.point[0] * this._view.k, y = this._view.y + item.point[1] * this._view.k;
        ctx.beginPath(); ctx.arc(x, y, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = '#E8EAED'; ctx.globalAlpha = 0.95; ctx.fill();
      }
    }
    ctx.restore();
    if (this._view.k < 2.8) this._drawStateLabels();
  }

  // State names when zoomed out, skipping any that would overlap.
  _drawStateLabels() {
    const ctx = this._contexts[2];
    const size = clamp(10 / this._view.k, 3.5, 10);
    const opacity = clamp((2.8 - this._view.k) / 1.2, 0, 0.55);
    ctx.save(); ctx.font = `500 ${size}px 'IBM Plex Sans', system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = `rgba(199, 205, 215, ${opacity})`;
    const occupied = [];
    for (const label of this._stateLabelPoints) {
      const [x, y] = [this._view.x + label.point[0] * this._view.k, this._view.y + label.point[1] * this._view.k];
      const width = ctx.measureText(label.name).width;
      const box = { left: x - width / 2 - 3, right: x + width / 2 + 3, top: y - size / 2 - 2, bottom: y + size / 2 + 2 };
      if (occupied.some((other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)) continue;
      occupied.push(box);
      ctx.fillText(label.name, x, y);
    }
    ctx.restore();
  }

  // 0 -> dark red (mostly late) ... 1 -> amber (mostly on time).
  _heatColor(value) {
    const stops = [[58, 24, 18], [145, 39, 18], [220, 73, 23], [255, 143, 45], [255, 205, 83]];
    const x = clamp(value, 0, 1) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), t = x - i;
    const rgb = stops[i].map((c, channel) => Math.round(c + (stops[i + 1][channel] - c) * t));
    return `rgb(${rgb.join(',')})`;
  }

  // Unique RGB per route index, for click and hover detection.
  _colorForPick(id) {
    const value = id - 1, r = (value % 250) + 1, g = (Math.floor(value / 250) % 250) + 1, b = 255;
    return { r, g, b, key: `${r},${g},${b}` };
  }

  _projectAirport(airport) { return airport && this._projection ? this._projection([Number(airport.lon), Number(airport.lat)]) : null; }

  // Scale bar text in miles.
  _drawScale() {
    if (!this._projection) return;
    const center = this._projection.invert([(this._size.width / 2 - this._view.x) / this._view.k, (this._size.height / 2 - this._view.y) / this._view.k]);
    const nextPoint = this._projection.invert([(this._size.width / 2 + 100 - this._view.x) / this._view.k, (this._size.height / 2 - this._view.y) / this._view.k]);
    const milesPer100px = center && nextPoint ? this._d3.geoDistance(center, nextPoint) * 3958.8 : 0;
    const visibleMiles = milesPer100px || 500;
    const power = 10 ** Math.floor(Math.log10(visibleMiles * 0.8));
    const nice = [10, 5, 2, 1].map((x) => x * power).find((x) => x <= visibleMiles * 0.8) ?? power;
    const widthPx = nice / visibleMiles * 100;
    const suffix = nice >= 1000 ? `${fmt1.format(nice / 1000)}k mi` : `${fmt.format(nice)} mi`;
    this._els.scale.textContent = `SCALE  ${suffix} / ${Math.round(widthPx)} px`;
  }

  // Screen pixel -> longitude / latitude.
  _screenToGeo(x, y) {
    const p = this._projection?.invert([(x - this._view.x) / this._view.k, (y - this._view.y) / this._view.k]);
    return p && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? p : null;
  }

  // Keep the country from being dragged off screen.
  _constrainView() {
    if (!this._projection) return;
    const bounds = this._usBounds;
    const margin = 44, k = this._view.k;
    const clampAxis = (offset, low, high, size) => {
      const min = margin - high * k, max = size - margin - low * k;
      return min > max ? (min + max) / 2 : clamp(offset, min, max);
    };
    this._view.x = clampAxis(this._view.x, bounds[0][0], bounds[1][0], this._size.width);
    this._view.y = clampAxis(this._view.y, bounds[0][1], bounds[1][1], this._size.height);
  }

  // Zoom around a point, limited to 1x-12x.
  _zoomAt(x, y, factor) {
    const next = clamp(this._view.k * factor, 1, 12);
    const ratio = next / this._view.k;
    this._view.x = x - (x - this._view.x) * ratio; this._view.y = y - (y - this._view.y) * ratio; this._view.k = next;
    this._constrainView(); this._routeCacheKey = ''; this._draw(); this._emit('view-change', { ...this._view });
  }

  _scheduleRouteCacheRefresh() {
    clearTimeout(this._routeRedrawTimer);
    this._routeRedrawTimer = setTimeout(() => { this._routeCacheKey = ''; this._drawRoutes(); }, 120);
  }

  _animateView(target) {
    const start = { ...this._view }, end = { ...target }, began = performance.now(), reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) { this._view = end; this._constrainView(); this._draw(); this._scheduleRouteCacheRefresh(); return; }
    const duration = 400, ease = (t) => 1 - (1 - t) ** 3;
    const tick = (now) => { const t = clamp((now - began) / duration, 0, 1), e = ease(t); this._view = { k: start.k + (end.k - start.k) * e, x: start.x + (end.x - start.x) * e, y: start.y + (end.y - start.y) * e }; this._constrainView(); this._draw(); if (t < 1) requestAnimationFrame(tick); else { this._scheduleRouteCacheRefresh(); this._emit('view-change', { ...this._view }); } };
    requestAnimationFrame(tick);
  }

  // Mouse and touch: drag to pan, pinch to zoom, click to select.
  _onPointerDown(e) {
    if (e.target.closest('.ui')) return;
    this._els.shell.setPointerCapture(e.pointerId);
    const rect = this._els.shell.getBoundingClientRect();
    const p = { x: e.clientX - rect.left, y: e.clientY - rect.top, id: e.pointerId, moved: false };
    if (e.pointerType === 'touch') {
      this._touchPoints.set(e.pointerId, { x: p.x, y: p.y });
      if (this._touchPoints.size === 2) {
        const [a, b] = [...this._touchPoints.values()];
        this._pinch = { distance: Math.hypot(b.x - a.x, b.y - a.y), centerX: (a.x + b.x) / 2, centerY: (a.y + b.y) / 2, view: { ...this._view } };
        this._activePointer = null;
        return;
      }
    }
    this._activePointer = p; this._pointer = { ...p, dragging: false };
  }

  _onPointerMove(e) {
    const rect = this._els.shell.getBoundingClientRect();
    this._pendingPointerMove = { x: e.clientX - rect.left, y: e.clientY - rect.top, pointerId: e.pointerId, buttons: e.buttons, pointerType: e.pointerType };
    if (this._moveFrame) return;
    this._moveFrame = requestAnimationFrame(() => {
      this._moveFrame = 0;
      const move = this._pendingPointerMove;
      if (move) this._processPointerMove(move);
    });
  }

  _processPointerMove(e) {
    const { x, y } = e;
    if (e.pointerType === 'touch' && this._touchPoints.has(e.pointerId)) {
      this._touchPoints.set(e.pointerId, { x, y });
      if (this._pinch && this._touchPoints.size >= 2) {
        const [a, b] = [...this._touchPoints.values()], distance = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const centerX = (a.x + b.x) / 2, centerY = (a.y + b.y) / 2;
        const next = clamp(this._pinch.view.k * distance / (this._pinch.distance || 1), 1, 12), ratio = next / this._pinch.view.k;
        this._view = { k: next, x: centerX - (this._pinch.centerX - this._pinch.view.x) * ratio, y: centerY - (this._pinch.centerY - this._pinch.view.y) * ratio };
        this._constrainView(); this._draw(); this._scheduleRouteCacheRefresh(); return;
      }
    }
    const geo = this._screenToGeo(x, y);
    this._els.coordinates.textContent = geo ? `LAT ${geo[1].toFixed(3)}° / LON ${geo[0].toFixed(3)}°` : 'LAT — / LON —';
    if (this._activePointer?.id === e.pointerId && e.buttons) {
      const dx = x - this._activePointer.x, dy = y - this._activePointer.y;
      if (Math.hypot(dx, dy) > 2) this._activePointer.moved = true;
      if (this._activePointer.moved) { this._view.x += dx; this._view.y += dy; this._activePointer.x = x; this._activePointer.y = y; this._pointer.dragging = true; this._constrainView(); this._routeCacheKey = ''; this._draw(); }
    } else { this._pointer = { x, y, dragging: false }; this._updateHover(x, y); }
  }

  _onPointerUp(e) {
    if (this._moveFrame) {
      cancelAnimationFrame(this._moveFrame);
      this._moveFrame = 0;
      if (this._pendingPointerMove) this._processPointerMove(this._pendingPointerMove);
      this._pendingPointerMove = null;
    }
    const rect = this._els.shell.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (e.pointerType === 'touch') {
      const wasPinching = Boolean(this._pinch);
      this._touchPoints.delete(e.pointerId);
      if (wasPinching) {
        this._pinch = null;
        if (this._touchPoints.size === 1) {
          const [id, point] = [...this._touchPoints.entries()][0];
          this._activePointer = { x: point.x, y: point.y, id, moved: true };
        }
        this._emit('view-change', { ...this._view });
        return;
      }
    }
    const active = this._activePointer;
    if (!active || active.id !== e.pointerId) return;
    this._activePointer = null;
    if (!active.moved) this._selectAt(x, y);
    else this._emit('view-change', { ...this._view });
    this._pointer = { x, y, dragging: false };
  }

  // Keyboard: +/- to zoom, arrows to pan.
  _onKeyDown(e) {
    if (e.target.matches('input,select,button')) return;
    const delta = 80;
    if (e.key === '+' || e.key === '=') this._zoomAt(this._size.width / 2, this._size.height / 2, 1.4);
    else if (e.key === '-' || e.key === '_') this._zoomAt(this._size.width / 2, this._size.height / 2, 1 / 1.4);
    else if (e.key === 'ArrowLeft') this._view.x += delta;
    else if (e.key === 'ArrowRight') this._view.x -= delta;
    else if (e.key === 'ArrowUp') this._view.y += delta;
    else if (e.key === 'ArrowDown') this._view.y -= delta;
    else return;
    e.preventDefault(); this._constrainView(); this._draw(); this._emit('view-change', { ...this._view });
  }

  // Hit testing for hover tooltips and clicks.
  _nearestAirport(x, y) {
    if (!this._airportDelaunay || this._view.k < 2.8) return null;
    const worldX = (x - this._view.x) / this._view.k, worldY = (y - this._view.y) / this._view.k;
    const index = this._airportDelaunay.find(worldX, worldY);
    const item = index >= 0 ? this._lastProjectedAirports?.[index] : null;
    if (item && Math.hypot(item.point[0] - worldX, item.point[1] - worldY) <= 11 / this._view.k) return item.airport;
    return null;
  }

  _updateHover(x, y) {
    const tooltip = this._els.tooltip;
    const airport = this._nearestAirport(x, y);
    if (airport) { tooltip.textContent = `${airport.iata} · ${airport.name}`; tooltip.hidden = false; tooltip.style.left = `${x + 14}px`; tooltip.style.top = `${y + 10}px`; this._els.shell.style.cursor = 'pointer'; return; }
    if (!this._pickCache.width || !this._pickCache.height) { tooltip.hidden = true; return; }
    const scale = this._routeCacheView.k / this._view.k;
    const dx = this._routeCacheView.x + ((x - this._view.x) * scale), dy = this._routeCacheView.y + ((y - this._view.y) * scale);
    const ctx = this._pickCache.getContext('2d', { willReadFrequently: true }), px = Math.round(dx * this._size.dpr), py = Math.round(dy * this._size.dpr);
    const pixel = ctx.getImageData(px, py, 1, 1).data, route = this._routePick.get(`${pixel[0]},${pixel[1]},${pixel[2]}`);
    if (route) { tooltip.textContent = `${route.origin} → ${route.dest} · ${exactPercentFormat.format(route.delayRate * 100)}% late · n = ${fmt.format(route.completedFlights)} completed`; tooltip.hidden = false; tooltip.style.left = `${x + 14}px`; tooltip.style.top = `${y + 10}px`; this._els.shell.style.cursor = 'pointer'; }
    else { tooltip.hidden = true; this._els.shell.style.cursor = 'grab'; }
  }

  _selectAt(x, y) {
    const airport = this._nearestAirport(x, y);
    if (airport) { this.selectAirport(airport.iata); return; }
    if (!this._pickCache.width || !this._pickCache.height) { this.clearSelection(); return; }
    const scale = this._routeCacheView.k / this._view.k;
    const cacheX = this._routeCacheView.x + (x - this._view.x) * scale, cacheY = this._routeCacheView.y + (y - this._view.y) * scale;
    const ctx = this._pickCache.getContext('2d', { willReadFrequently: true }), pixel = ctx.getImageData(Math.round(cacheX * this._size.dpr), Math.round(cacheY * this._size.dpr), 1, 1).data;
    const route = this._routePick.get(`${pixel[0]},${pixel[1]},${pixel[2]}`);
    if (route) { this._selection = { kind: 'route', route }; this._openCard(); this._refresh(); this._emit('route-select', { route, filters: this._filters }); }
    else this.clearSelection();
  }

  // Unused leftover from an earlier search box; kept unchanged.
  _searchAirports(query) {
    const q = query.trim().toLowerCase(), results = this._els['airport-results'];
    if (!q) { results.hidden = true; this._els['airport-search'].setAttribute('aria-expanded', 'false'); return; }
    const matches = this._airports.filter((a) => `${a.iata} ${a.name} ${a.city} ${a.state}`.toLowerCase().includes(q)).slice(0, 8);
    results.innerHTML = matches.map((a) => `<button role="option" data-code="${this._escape(a.iata)}" data-name="${this._escape(a.name)}"><strong>${this._escape(a.iata)}</strong> · ${this._escape(a.name)}</button>`).join('') || '<span class="label">No airport found</span>';
    results.hidden = false; this._els['airport-search'].setAttribute('aria-expanded', 'true');
  }

  // Popup open / close, returning keyboard focus afterwards.
  _openCard() {
    this._lastFocused = this.shadowRoot.activeElement || this._els.shell;
    this._cardOpen = true; this._els['info-card'].classList.remove('collapsed'); this._els['info-card'].classList.add('open');
    requestAnimationFrame(() => this.shadowRoot.querySelector('.close-card')?.focus());
  }

  _closeCard() {
    this._cardOpen = false; this._els['info-card'].classList.remove('open');
    if (this._lastFocused?.isConnected && this.contains(this._lastFocused)) this._lastFocused.focus(); else this._els.shell.focus();
  }

  // Fullscreen button.
  async _toggleFullscreen() {
    try { if (!document.fullscreenElement) await this.requestFullscreen(); else await document.exitFullscreen(); } catch { /* Fullscreen can be blocked by an embed policy. */ }
  }
}

// Register the element once.
if (!customElements.get('flight-network-map')) customElements.define('flight-network-map', FlightNetworkMap);


// Optional remote control when embedded: only messages from the parent page.
window.addEventListener('message', (event) => {
  const map = document.querySelector('flight-network-map');
  if (!map || event.source !== window.parent || window.parent === window) return;
  let parentOrigin = '';
  try { parentOrigin = new URL(document.referrer).origin; } catch { return; }
  if (event.origin !== parentOrigin || event.data?.channel !== 'airway-network') return;
  const { type, value } = event.data;
  try {
    if (type === 'setData') map.setData(value);
    else if (type === 'setFilters') map.setFilters(value);
    else if (type === 'setMetric') map.setMetric(value);
    else if (type === 'setThreshold') map.setThreshold(value);
    else if (type === 'selectAirport') map.selectAirport(value);
    else if (type === 'clearSelection') map.clearSelection();
    else if (type === 'fitUS') map.fitUS();
  } catch (error) { console.error('[Airway postMessage]', error); }
});

// Forward map events to the parent page.
for (const type of ['airport-select', 'route-select', 'selection-clear', 'view-change', 'filters-change']) {
  document.addEventListener(type, (event) => {
    if (window.parent === window) return;
    let targetOrigin = '*';
    try { targetOrigin = new URL(document.referrer).origin; } catch { return; }
    window.parent.postMessage({ channel: 'airway-network', type, detail: event.detail }, targetOrigin);
  });
}
