/*
 * Tells the dashboard whether the network map is really rendering.
 *
 * It waits for the map to finish loading, then:
 *   1. counts painted pixels on the state-outline canvas,
 *   2. selects the busiest airport for an instant, counts the pixels of the
 *      route arcs, and restores the previous selection. This all happens before
 *      the browser repaints, so nothing flickers on screen.
 * The result is posted to the parent page (dashboard/health-check.js).
 * Opened on its own (not inside an iframe), it does nothing.
 */
(function () {
  'use strict';
  if (window.parent === window) return;

  var started = Date.now();
  var acknowledged = false;
  window.addEventListener('message', function (event) {
    if (event.source === window.parent && event.data && event.data.channel === 'airway-health-ack') {
      acknowledged = true;
    }
  });

  /* Send, and resend until the parent says it heard us. */
  function send(report, attempts) {
    if (acknowledged || attempts <= 0) return;
    // "*" is needed for file:// pages; the report holds only counts.
    window.parent.postMessage({ channel: 'airway-health', report: report }, '*');
    setTimeout(function () { send(report, attempts - 1); }, 500);
  }

  /* Count pixels on a canvas that differ from the empty background. */
  function paintedPixels(canvas, isPainted) {
    var data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    var count = 0;
    for (var i = 0; i < data.length; i += 4) {
      if (isPainted(data[i], data[i + 1], data[i + 2], data[i + 3])) count++;
    }
    return count;
  }

  function inspect(map) {
    var report = {
      hasData: true,
      sampledRows: map._data.sampledRows,
      airports: map._airports.length,
      states: map._statesFeature.features.length
    };
    var root = map.shadowRoot;
    // State canvas: anything other than the background colour #06080C.
    report.statePixels = paintedPixels(root.querySelector('.map-canvas'), function (r, g, b) {
      return r !== 6 || g !== 8 || b !== 12;
    });

    var departures = {};
    map._data.routes_agg.forEach(function (row) {
      departures[row.origin] = (departures[row.origin] || 0) + row.sampledFlights;
    });
    var busiest = Object.keys(departures).sort(function (a, b) { return departures[b] - departures[a]; })[0];

    var previous = map._selection;
    map._selection = { kind: 'airport', airport: map._airportByCode.get(busiest) };
    map._refresh();
    report.testAirport = busiest;
    report.arcs = map._visibleRoutes.length;
    // Route canvas is transparent when empty, so count non-zero alpha.
    report.arcPixels = paintedPixels(root.querySelector('.route-canvas'), function (r, g, b, a) { return a > 0; });
    map._selection = previous;
    map._refresh();
    return report;
  }

  function waitForMap() {
    var map = document.querySelector('flight-network-map');
    if (map && map._data && map._projection && map._size.width) {
      try {
        send(inspect(map), 20);
      } catch (error) {
        send({ error: String(error.message || error) }, 20);
      }
    } else if (Date.now() - started < 20000) {
      setTimeout(waitForMap, 250);
    } else {
      send({ error: 'map did not finish loading within 20 seconds' }, 20);
    }
  }
  waitForMap();
})();
