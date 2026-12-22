/*
 * KPI engine for the flight dashboard.
 *
 * A direct port of totals()/kpis() from notebooks/KPI_Cards_Dashboard.ipynb, so the
 * browser and the notebook always give the same numbers. Plain script (no modules)
 * so it also runs from file://; in Node it exports through module.exports.
 *
 * Definitions (same as the notebook):
 *   completed    not cancelled and ARR_DELAY present
 *   non-arrived  not cancelled but ARR_DELAY missing (likely diverted)
 *   on time      completed and ARR_DELAY < 15
 *   late         completed and ARR_DELAY >= 15
 *   left late    completed and DEP_DELAY >= 15
 */
(function (root) {
  'use strict';

  // z-score used for all confidence intervals.
  var Z = 1.959964; // 95% two-sided

  // Minimum sample sizes, so tiny groups are not ranked or over-read.
  var MIN = {
    carrier: 300,        // completed flights before a carrier is ranked or used as a peer
    airport: 100,
    route: 30,
    cell: 20,            // heat-map cells below this are greyed out
    view: 30,            // below this the whole view carries a low-sample warning
    carrierLeftLate: 30, // late departures needed before a carrier's recovery time is shown
    peerCarriers: 3      // a "median carrier" needs at least this many qualifying carriers
  };

  // The five BTS delay causes: data column keys and display labels (same order).
  var CAUSE_KEYS = ['carrier_delay', 'weather_delay', 'nas_delay', 'security_delay', 'late_aircraft_delay'];
  var CAUSE_LABELS = ['Carrier', 'Weather', 'NAS', 'Security', 'Late aircraft'];

  /* ---------- loading ---------- */

  // Turn a base64 string back into a typed array (atob in browsers, Buffer in Node).
  function decode(b64, Type) {
    var bytes;
    if (typeof atob === 'function') {
      var s = atob(b64);
      bytes = new Uint8Array(s.length);
      for (var i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    } else {
      bytes = Uint8Array.from(Buffer.from(b64, 'base64')); // copy => offset 0, aligned
    }
    return new Type(bytes.buffer, 0, bytes.length / Type.BYTES_PER_ELEMENT);
  }

  // Unpack window.FLIGHTS_KPI into one typed array per column; row i = flight i.
  function load(raw) {
    var c = raw.cols;
    return {
      n: raw.n,
      M: raw.missing,
      meta: raw,
      month: decode(c.month, Int8Array),
      carrier: decode(c.carrier, Int16Array),
      origin: decode(c.origin, Int16Array),
      dest: decode(c.dest, Int16Array),
      band: decode(c.band, Int8Array),
      cancelled: decode(c.cancelled, Int8Array),
      arr: decode(c.arr, Int16Array),
      dep: decode(c.dep, Int16Array),
      causes: CAUSE_KEYS.map(function (k) { return decode(c[k], Int16Array); })
    };
  }

  /* ---------- sums (the notebook's totals()) ---------- */

  // Running totals. Every KPI is derived from these, so they can be added together.
  function newSums() {
    return { N: 0, cancelled: 0, nonArr: 0, completed: 0, onTime: 0, late: 0,
             lateMin: 0, lateMinSq: 0, leftLate: 0, rec: 0, recSq: 0, cause: [0, 0, 0, 0, 0] };
  }

  // Add flight i to a set of totals: causes, then cancelled / non-arrived / completed.
  function addRow(s, t, i) {
    var M = t.M;
    s.N++;
    for (var k = 0; k < 5; k++) { var cv = t.causes[k][i]; if (cv !== M) s.cause[k] += cv; }
    if (t.cancelled[i] === 1) { s.cancelled++; return; }
    var a = t.arr[i];
    if (a === M) { s.nonArr++; return; }
    s.completed++;
    if (a < 15) s.onTime++;
    else { s.late++; s.lateMin += a; s.lateMinSq += a * a; }
    var d = t.dep[i];
    if (d !== M && d >= 15) { var r = d - a; s.leftLate++; s.rec += r; s.recSq += r * r; }
  }

  // Add several sets of totals (12 months -> one year).
  function merge(list) {
    var out = newSums();
    list.forEach(function (s) {
      for (var key in s) {
        if (key === 'cause') for (var k = 0; k < 5; k++) out.cause[k] += s.cause[k];
        else out[key] += s[key];
      }
    });
    return out;
  }

  function div(a, b) { return b > 0 ? a / b : NaN; }

  /* ---------- KPIs (the notebook's kpis()) ---------- */

  // Totals -> the KPI values shown on the cards.
  function kpis(s) {
    var k = {};
    k.n_scheduled = s.N;
    k.n_completed = s.completed;
    k.n_left_late = s.leftLate;
    k.n_late = s.late;
    k.on_time = div(s.onTime, s.completed) * 100;
    k.cancelled = div(s.cancelled, s.N) * 100;
    k.non_arrived = div(s.nonArr, s.N) * 100;
    k.disruption = k.cancelled + k.non_arrived;
    k.late_share = div(s.late, s.completed) * 100;
    k.avg_severity = div(s.lateMin, s.late);
    k.delay_per_flt = div(s.lateMin, s.completed);
    var ct = s.cause.reduce(function (a, b) { return a + b; }, 0);
    k.cause_total = ct;
    k.cause = s.cause.map(function (v) { return div(v, ct) * 100; });
    k.recovered = div(s.rec, s.leftLate);
    return k;
  }

  /* ---------- statistics ---------- */

  // Wilson score interval for a proportion, returned in percent.
  function wilson(x, n) {
    if (!(n > 0)) return null;
    var p = x / n, z2 = Z * Z, d = 1 + z2 / n;
    var c = (p + z2 / (2 * n)) / d;
    var h = Z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / d;
    return [(c - h) * 100, (c + h) * 100];
  }

  // Normal-approximation interval for a mean, from running sums.
  function meanCI(sum, sumSq, n) {
    if (n < 2) return null;
    var m = sum / n, v = Math.max(0, (sumSq - n * m * m) / (n - 1));
    var h = Z * Math.sqrt(v / n);
    return [m - h, m + h];
  }

  // Linear-interpolation quantile on a sorted array (matches pandas/numpy defaults).
  function quantile(sorted, q) {
    var n = sorted.length;
    if (!n) return NaN;
    var pos = (n - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  // Distribution-free interval for the median, from order statistics.
  function medianCI(sorted) {
    var n = sorted.length;
    if (n < 10) return null;
    var h = Z * Math.sqrt(n) / 2;
    var lo = Math.max(0, Math.floor(n / 2 - h)), hi = Math.min(n - 1, Math.ceil(n / 2 + h));
    return [sorted[lo], sorted[hi]];
  }

  // Int16Array sorts numerically, unlike a plain JavaScript array.
  function sortedCopy(arr) { return Int16Array.from(arr).sort(); }

  /* ---------- one pass over the table for a filter ---------- */

  /*
   * filter: { month, carrier, origin, dest, band }, each null/undefined for "all".
   * carrier/origin/dest/band are indexes into table.meta lists. month is 1-12.
   * Month and carrier are applied differently on purpose:
   *   monthly series  = carrier/origin/dest/band applied, month NOT applied (12-month trend)
   *   carrier table   = month/origin/dest/band applied, carrier NOT applied (peer comparison)
   */
  function compute(t, f) {
    var mf = f.month || 0;
    var cf = f.carrier == null ? -1 : f.carrier;
    var of = f.origin == null ? -1 : f.origin;
    var df = f.dest == null ? -1 : f.dest;
    var af = f.airport == null ? -1 : f.airport;
    var sf = f.stateSet || null;
    var bf = f.band == null ? -1 : f.band;
    var M = t.M;

    var monthly = [], lateByMonth = [];
    for (var m = 0; m <= 12; m++) { monthly.push(newSums()); lateByMonth.push([]); }
    var carrierSums = {};

    for (var i = 0; i < t.n; i++) {
      if (of >= 0 && t.origin[i] !== of) continue;
      if (df >= 0 && t.dest[i] !== df) continue;
      if (af >= 0 && t.origin[i] !== af && t.dest[i] !== af) continue;
      if (sf && !sf[t.origin[i]] && !sf[t.dest[i]]) continue;
      if (bf >= 0 && t.band[i] !== bf) continue;
      var mo = t.month[i], car = t.carrier[i];
      if (mf === 0 || mo === mf) {
        var cs = carrierSums[car] || (carrierSums[car] = newSums());
        addRow(cs, t, i);
      }
      if (cf >= 0 && car !== cf) continue;
      addRow(monthly[mo], t, i);
      if (t.cancelled[i] === 0) { var a = t.arr[i]; if (a !== M && a >= 15) lateByMonth[mo].push(a); }
    }

    var monthSums = monthly.slice(1);
    var yearSums = merge(monthSums);
    var curSums = mf ? monthly[mf] : yearSums;

    var monthlyK = monthSums.map(kpis);
    var cur = kpis(curSums), year = kpis(yearSums);

    var focus = mf;
    if (!focus) for (var q = 12; q >= 1; q--) if (monthly[q].completed > 0) { focus = q; break; }
    var hasPrior = focus > 1 && monthly[focus - 1].completed > 0;

    // severity of late flights
    var lateCur = [];
    if (mf) lateCur = lateByMonth[mf];
    else for (var mm = 1; mm <= 12; mm++) lateCur = lateCur.concat(lateByMonth[mm]);
    var lateAll = [];
    for (var m2 = 1; m2 <= 12; m2++) lateAll = lateAll.concat(lateByMonth[m2]);
    var sc = sortedCopy(lateCur), sa = mf ? sortedCopy(lateAll) : sc;
    function med(arr) { var s = sortedCopy(arr); return s.length ? quantile(s, 0.5) : NaN; }
    var severity = {
      n: sc.length,
      median: quantile(sc, 0.5),
      p90: quantile(sc, 0.9),
      mean: cur.avg_severity,
      medianCI: medianCI(sc),
      yearMedian: quantile(sa, 0.5),
      focusMedian: focus ? med(lateByMonth[focus]) : NaN,
      priorMedian: hasPrior ? med(lateByMonth[focus - 1]) : NaN
    };

    // carrier table (peer comparison, recovery ranking)
    var carriers = Object.keys(carrierSums).map(function (key) {
      var s = carrierSums[key], k = kpis(s), idx = +key;
      return {
        idx: idx, code: t.meta.carriers[idx].code, name: t.meta.carriers[idx].name,
        sums: s, k: k,
        onTimeCI: wilson(s.onTime, s.completed),
        recoveredCI: meanCI(s.rec, s.recSq, s.leftLate),
        qualifies: s.completed >= MIN.carrier
      };
    });
    var qual = carriers.filter(function (c) { return c.qualifies; });
    var peerPool = qual.length >= MIN.peerCarriers ? qual : carriers.filter(function (c) { return c.sums.completed > 0; });
    var peerOnTime = null;
    if (peerPool.length >= 1) {
      var ot = peerPool.map(function (c) { return c.k.on_time; }).sort(function (a, b) { return a - b; });
      peerOnTime = quantile(ot, 0.5);
    }

    return {
      filter: f,
      cur: cur, year: year, monthly: monthlyK, focus: focus, hasPrior: hasPrior,
      sums: curSums,
      severity: severity,
      carriers: carriers, qualifyingCarriers: qual.length, peerOnTime: peerOnTime,
      ci: {
        onTime: wilson(curSums.onTime, curSums.completed),
        disruption: wilson(curSums.cancelled + curSums.nonArr, curSums.N),
        delayPerFlight: meanCI(curSums.lateMin, curSums.lateMinSq, curSums.completed),
        recovered: meanCI(curSums.rec, curSums.recSq, curSums.leftLate)
      },
      monthlyOnTimeCI: monthSums.map(function (s) { return wilson(s.onTime, s.completed); })
    };
  }

  /* ---------- chart aggregations (destination-only airport & state) ---------- */

  /*
   * Filter matrix for the 4 executive charts:
   *   monthly on-time   : ignore Month, apply State (dest), Airport (dest), Airline
   *   airline comparison: apply Month, State (dest), Airport (dest), ignore Airline
   *   delay causes      : apply all 4 (State/Airport = dest)
   *   flight outcomes   : 12 months with State (dest), Airport (dest), Airline; UI highlights selected Month
   */
  function computeCharts(t, f) {
    var mf = f.month || 0;
    var cf = f.carrier == null ? -1 : f.carrier;
    var af = f.airport == null ? -1 : f.airport;
    var sf = f.stateSet || null;
    var M = t.M;

    var monthly = [], outcomes = [];
    for (var m = 0; m <= 12; m++) {
      monthly.push(newSums());
      outcomes.push({ total: 0, onTime: 0, late: 0, cancelled: 0, nonArr: 0 });
    }
    var carrierSums = {};
    var causeTotals = [0, 0, 0, 0, 0];

    for (var i = 0; i < t.n; i++) {
      // Destination-only airport and state filtering for all 4 charts
      if (af >= 0 && t.dest[i] !== af) continue;
      if (sf && !sf[t.dest[i]]) continue;

      var mo = t.month[i], car = t.carrier[i];
      var inMonth = (mf === 0 || mo === mf);

      // Airline comparison: apply Month/State/Airport, ignore Airline
      if (inMonth) {
        var cs = carrierSums[car] || (carrierSums[car] = newSums());
        addRow(cs, t, i);
      }

      if (cf >= 0 && car !== cf) continue;

      // Monthly on-time & outcomes: ignore Month so all 12 months remain visible
      addRow(monthly[mo], t, i);
      var o = outcomes[mo];
      o.total++;
      if (t.cancelled[i] === 1) o.cancelled++;
      else if (t.arr[i] === M) o.nonArr++;
      else if (t.arr[i] < 15) o.onTime++;
      else o.late++;

      // Delay causes: apply all 4 filters
      if (inMonth) {
        for (var k = 0; k < 5; k++) {
          var cv = t.causes[k][i];
          if (cv !== M && cv > 0) causeTotals[k] += cv;
        }
      }
    }

    var carriers = Object.keys(carrierSums).map(function (key) {
      var s = carrierSums[key], idx = +key;
      return {
        idx: idx,
        code: t.meta.carriers[idx].code,
        name: t.meta.carriers[idx].name,
        n_completed: s.completed,
        on_time: div(s.onTime, s.completed) * 100
      };
    }).filter(function (c) { return c.n_completed > 0 && isFinite(c.on_time); })
      .sort(function (a, b) { return b.on_time - a.on_time; });

    return {
      monthlyOnTime: monthly.slice(1).map(function (s) {
        return { n_completed: s.completed, on_time: div(s.onTime, s.completed) * 100 };
      }),
      carriers: carriers,
      causes: CAUSE_LABELS.map(function (label, i) { return { label: label, value: causeTotals[i], idx: i }; }),
      outcomes: outcomes.slice(1)
    };
  }

  // Public API: window.KPI in the browser, module.exports in Node.
  var api = {
    load: load, compute: compute, computeCharts: computeCharts, kpis: kpis, wilson: wilson, meanCI: meanCI,
    quantile: quantile, medianCI: medianCI, MIN: MIN, CAUSE_KEYS: CAUSE_KEYS, CAUSE_LABELS: CAUSE_LABELS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.KPI = api;
})(typeof window !== 'undefined' ? window : globalThis);
