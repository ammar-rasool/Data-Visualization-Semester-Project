/*
 * Start-up self-check. Runs every time dashboard/index.html is opened, including
 * by double-click, and shows the result under the page title.
 *
 * It verifies that:
 *   - the data the page loaded gives the same counts that pandas computed from
 *     the CSV when the data was built (window.BUILD_MANIFEST),
 *   - every KPI card and chart actually rendered,
 *   - the network map (inside the iframe) loaded its data, painted the states
 *     and can draw route arcs.
 *
 * A browser cannot run Python, so this script only checks. Rebuilding stale data
 * is done by run_dashboard.py.
 */
(function () {
  'use strict';

  var MAP_TIMEOUT_MS = 30000;
  var checks = [];          // { name, ok, detail }
  var mapReported = false;

  var box = document.getElementById('health');
  var summary = box.querySelector('summary');
  var list = box.querySelector('ul');

  function add(name, ok, detail) {
    checks.push({ name: name, ok: !!ok, detail: detail || '' });
  }

  /* Redraw the status line and the expandable list. */
  function render() {
    var failed = checks.filter(function (c) { return !c.ok; }).length;
    var state = failed ? 'fail' : mapReported ? 'pass' : 'wait';
    box.dataset.state = state;
    summary.textContent =
      state === 'fail' ? failed + ' of ' + checks.length + ' start-up checks failed' :
      state === 'wait' ? 'Checking the network map…' :
      'All ' + checks.length + ' start-up checks passed';
    list.replaceChildren.apply(list, checks.map(function (c) {
      var item = document.createElement('li');
      item.className = c.ok ? 'ok' : 'bad';
      item.textContent = (c.ok ? 'OK  ' : 'FAIL  ') + c.name + (c.detail ? ' — ' + c.detail : '');
      return item;
    }));
    window.__health = { state: state, checks: checks };  // handy in the console
  }

  /* ---------- checks on this page ---------- */

  var expected = window.BUILD_MANIFEST && window.BUILD_MANIFEST.expected;
  add('Build record loaded', expected, expected ? '' : 'run run_dashboard.py once');
  add('KPI data loaded', window.FLIGHTS_KPI && window.KPI);

  if (expected && window.FLIGHTS_KPI && window.KPI) {
    var table = window.KPI.load(window.FLIGHTS_KPI);
    var sums = window.KPI.compute(table, {}).sums;   // full year, no filters
    [['Flight rows', sums.N, expected.rows],
     ['Completed flights', sums.completed, expected.completed],
     ['Flights 15+ min late', sums.late, expected.late15],
     ['Cancelled flights', sums.cancelled, expected.cancelled]
    ].forEach(function (row) {
      add(row[0] + ' match the source CSV', row[1] === row[2],
          row[1] === row[2] ? row[1].toLocaleString('en-US') : 'page ' + row[1] + ', CSV ' + row[2]);
    });
  }

  var cards = document.querySelectorAll('.board .kpi:not(.chart-card)');
  var filled = Array.prototype.filter.call(cards, function (c) { return c.childElementCount > 0; });
  add('KPI cards rendered', cards.length === 6 && filled.length === 6, filled.length + ' of 6');
  var charts = document.querySelectorAll('.board .chart-card svg.chart-svg');
  add('Charts rendered', charts.length === 4, charts.length + ' of 4');
  render();

  /* ---------- checks reported by the map (see network-explorer/health-probe.js) ---------- */

  window.addEventListener('message', function (event) {
    var frame = document.querySelector('.map-frame');
    if (!frame || event.source !== frame.contentWindow) return;   // ignore other senders
    if (!event.data || event.data.channel !== 'airway-health') return;
    event.source.postMessage({ channel: 'airway-health-ack' }, '*');
    if (mapReported) return;
    mapReported = true;

    var r = event.data.report;
    add('Network map responded', true);
    if (r.error) {
      add('Network map drew correctly', false, r.error);
    } else {
      add('Network map data matches', expected && r.sampledRows === expected.rows &&
          r.airports === expected.airports, r.airports + ' airports');
      add('Network map states painted', r.states > 50 && r.statePixels > 0, r.states + ' shapes');
      add('Network route arcs draw', r.arcs > 0 && r.arcPixels > 0,
          r.arcs + ' routes tested from ' + r.testAirport);
    }
    render();
  });

  setTimeout(function () {
    if (mapReported) return;
    mapReported = true;
    add('Network map responded', false, 'no answer from the map frame');
    render();
  }, MAP_TIMEOUT_MS);
})();
