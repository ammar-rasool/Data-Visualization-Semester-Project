/*
 * Dashboard user interface: filters, KPI cards and the four SVG charts.
 *
 * All maths lives in kpi-engine.js; this file only draws. The cycle is:
 *   user picks a filter -> setFilters() updates `state` -> render()
 *   -> KPI.compute() / KPI.computeCharts() -> every card and chart is redrawn.
 */
(function () {
  'use strict';

  // Decode the generated data once; every filter change reuses these arrays.
  var KPI = window.KPI;
  var table = KPI.load(window.FLIGHTS_KPI);
  var meta = table.meta;
  var MIN = KPI.MIN;

  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var CAUSE_COLORS = ['var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s1)']; // carrier, weather, NAS, security, late aircraft
  var nf = new Intl.NumberFormat('en-US');
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Current filter selection (null = "All"). airport and carrier are list indexes.
  var state = { month: null, state: null, airport: null, carrier: null };
  var listeners = [];
  var lastValues = {};

  /* ---------- small helpers ---------- */

  // Shorthand for getElementById.
  function $(id) { return document.getElementById(id); }

  // Tiny DOM builder: h('div', {class: 'x', text: 'y'}, [children]).
  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === false || v == null) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    });
    (kids || []).forEach(function (c) {
      if (c == null || c === false) return;
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return e;
  }

  // Formatting helpers: show "n/a" instead of NaN or Infinity.
  function fin(v) { return typeof v === 'number' && isFinite(v); }
  function num(v, d) { return fin(v) ? v.toFixed(d) : 'n/a'; }
  function pct(v, d) { return fin(v) ? v.toFixed(d) + '%' : 'n/a'; }
  function span(ci, d, unit) { return ci ? ci[0].toFixed(d) + '–' + ci[1].toFixed(d) + (unit || '') : 'n/a'; }

  // Big number that eases from its previous value to the new one when filters change.
  function bigNumber(key, value, format, unitText, extraClass) {
    var el = h('span', { class: 'n' });
    var unit = unitText ? h('span', { class: 'u', text: unitText }) : null;
    var wrap = h('div', { class: 'big' + (extraClass ? ' ' + extraClass : '') }, [el, unit]);
    var from = lastValues[key];
    lastValues[key] = value;
    if (reduceMotion || !fin(from) || !fin(value) || from === value) { el.textContent = format(value); return wrap; }
    el.textContent = format(from);
    var t0 = performance.now(), dur = 320;
    (function step(t) {
      var p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = format(from + (value - from) * e);
      if (p < 1) requestAnimationFrame(step);
    })(t0);
    return wrap;
  }

  /* ---------- tooltip ---------- */

  var tip = $('tip');
  // One shared tooltip, flipped to the other side near the window edge.
  function showTip(nodes, x, y) {
    tip.replaceChildren.apply(tip, nodes);
    tip.hidden = false;
    var w = tip.offsetWidth, hh = tip.offsetHeight;
    var left = x + 16, top = y + 14;
    if (left + w > window.innerWidth - 8) left = x - w - 16;
    if (top + hh > window.innerHeight - 8) top = y - hh - 14;
    tip.style.left = Math.max(8, left) + 'px';
    tip.style.top = Math.max(8, top) + 'px';
  }
  function hideTip() { tip.hidden = true; }

  /* ---------- comparison rows ---------- */

  // A "vs ..." row with arrow and better/worse. higherIsBetter decides the colour.
  function deltaItem(label, cur, ref, unit, higherIsBetter, d, note) {
    var li = h('li', note ? { title: note } : null, [h('span', { text: label })]);
    if (!fin(cur) || !fin(ref)) { li.appendChild(h('b', { text: 'N/A' })); return li; }
    var diff = cur - ref, p = Math.pow(10, d);
    if (Math.round(diff * p) / p === 0) { li.appendChild(h('b', { text: 'no change' })); return li; }
    var up = diff > 0, good = up === higherIsBetter;
    li.appendChild(h('b', { class: good ? 'good' : 'bad' }, [
      (up ? '▲ ' : '▼ ') + Math.abs(diff).toFixed(d) + ' ' + unit + ' ',
      h('small', { text: good ? 'better' : 'worse' })
    ]));
    return li;
  }

  // Month-over-month labels and values, based on the month in focus.
  function priorLabel(r) {
    if (!r.hasPrior) return 'vs prior month';
    return MON[r.focus - 1] + ' vs ' + MON[r.focus - 2];
  }

  function mom(r, key) {
    return r.hasPrior ? [r.monthly[r.focus - 1][key], r.monthly[r.focus - 2][key]] : [NaN, NaN];
  }

  /* ---------- cards ---------- */

  // Replace the whole content of one card.
  function setCard(id, kids) { var el = $(id); el.replaceChildren.apply(el, kids.filter(function (c) { return c != null && c !== false; })); }

  // Card 1: share of completed flights under 15 minutes late.
  function renderOnTime(r) {
    var k = r.cur, pr = mom(r, 'on_time');
    var deltas = h('ul', { class: 'deltas' }, [
      state.month ? deltaItem(priorLabel(r), pr[0], pr[1], 'pp', true, 1) : null,
      state.month ? deltaItem('vs full year', k.on_time, r.year.on_time, 'pp', true, 1) : null,
      deltaItem('vs median carrier', k.on_time, r.peerOnTime, 'pp', true, 1,
        r.peerOnTime == null ? 'Needs at least ' + MIN.peerCarriers + ' carriers with ' + MIN.carrier + '+ completed flights in this view' : 'Median of the ' + r.qualifyingCarriers + ' carriers with ' + MIN.carrier + '+ completed flights')
    ]);
    setCard('k-ontime', [
      h('h2', { text: 'On-time arrival rate' }),
      h('p', { class: 'def', text: 'Completed flights that landed less than 15 minutes after schedule.' }),
      h('div', { class: 'hero-top' }, [
        h('div', null, [
          bigNumber('ontime', k.on_time, function (v) { return pct(v, 1); }),
          h('div', { class: 'ci', text: (r.ci.onTime ? '95% CI ' + span(r.ci.onTime, 1, '%') + ', ' : '') + nf.format(k.n_completed) + ' completed flights' })
        ]),
        deltas
      ])
    ]);
  }

  // Card 2: cancelled plus non-arrived, out of all scheduled flights.
  function renderDisruption(r) {
    var k = r.cur, pr = mom(r, 'disruption'), tot = k.cancelled + k.non_arrived;
    var body = tot > 0 ? [
      h('div', { class: 'keys', style: 'margin-top:16px' }, [
        h('div', { style: 'grid-template-columns:1fr auto' }, [h('span', { text: 'Cancelled', style: 'color:var(--bad)' }), h('b', { text: pct(k.cancelled, 2), style: 'color:var(--bad)' })]),
        h('div', { style: 'grid-template-columns:1fr auto' }, [h('span', { text: 'Non-arrived (likely diverted)', style: 'color:var(--accent)' }), h('b', { text: pct(k.non_arrived, 2), style: 'color:var(--accent)' })])
      ])
    ] : [h('p', { class: 'foot', text: 'No cancelled or non-arrived flights in this view.' })];
    setCard('k-disruption', [
      h('h2', { text: 'Disruption rate' }),
      h('p', { class: 'def', text: 'Cancelled plus non-arrived flights, as a share of all scheduled flights.' }),
      bigNumber('disruption', k.disruption, function (v) { return pct(v, 2); }),
      h('div', { class: 'ci', text: (r.ci.disruption ? '95% CI ' + span(r.ci.disruption, 2, '%') + ', ' : '') + nf.format(k.n_scheduled) + ' scheduled' })
    ].concat(body, state.month ? [h('ul', { class: 'deltas' }, [deltaItem(priorLabel(r), pr[0], pr[1], 'pp', false, 2)])] : []));
  }

  // Card 3: late minutes spread over every completed flight.
  function renderDelay(r) {
    var k = r.cur, pr = mom(r, 'delay_per_flt');
    setCard('k-delay', [
      h('h2', { text: 'Delay minutes per flight' }),
      h('p', { class: 'def', text: 'Minutes lost to flights that were 15+ minutes late, spread over every completed flight.' }),
      bigNumber('delay', k.delay_per_flt, function (v) { return num(v, 1); }, 'min'),
      h('div', { class: 'ci', text: (r.ci.delayPerFlight ? '95% CI ' + span(r.ci.delayPerFlight, 1, ' min') + ', ' : '') + nf.format(k.n_completed) + ' completed' }),
      h('div', { class: 'eq' }, [
        h('b', { text: pct(k.late_share, 1) }), h('span', { text: 'of flights are late' }),
        h('b', { text: '× ' + num(k.avg_severity, 1) + ' min' }), h('span', { text: 'each, on average' })
      ]),
      state.month ? h('ul', { class: 'deltas' }, [
        deltaItem(priorLabel(r), pr[0], pr[1], 'min', false, 1),
        deltaItem('vs full year', k.delay_per_flt, r.year.delay_per_flt, 'min', false, 1)
      ]) : null
    ]);
  }

  // Card 4: median and 90th percentile lateness of the late flights.
  function renderSeverity(r) {
    var sev = r.severity, ok = sev.n > 0;
    var stats = ok ? h('div', { class: 'eq' }, [
      h('b', { text: num(sev.p90, 0) + ' min' }), h('span', { text: '90th percentile (worst 10%)' }),
      h('b', {
        text: num(sev.mean, 1) + ' min',
        style: 'cursor:help',
        title: 'A few extreme delays pull the mean well above the median, so the median is the typical late flight.'
      }), h('span', { text: 'mean (skewed by extremes)' })
    ]) : null;
    if (stats) {
      var meanVal = stats.children[2];
      function enter(ev) {
        showTip([h('div', { class: 't', text: 'Mean ' + sev.mean.toFixed(1) + ' min' }),
          h('div', { text: 'A few extreme delays pull the mean well above the median, so the median is the typical late flight.' })], ev.clientX, ev.clientY);
      }
      meanVal.addEventListener('pointerenter', enter);
      meanVal.addEventListener('pointermove', enter);
      meanVal.addEventListener('pointerleave', hideTip);
    }
    setCard('k-severity', [
      h('h2', { text: 'Severity of late flights' }),
      h('p', { class: 'def', text: 'How late the late flights were. The median is the typical one; P90 is the bad end.' }),
      bigNumber('severity', sev.median, function (v) { return num(v, 0); }, 'min median'),
      h('div', { class: 'ci', text: ok ? (sev.medianCI ? '95% CI ' + span(sev.medianCI, 0, ' min') + ', ' : '') + nf.format(sev.n) + ' late flights' : 'No late flights in this view' }),
      stats,
      state.month ? h('ul', { class: 'deltas' }, [
        deltaItem(priorLabel(r), sev.focusMedian, sev.priorMedian, 'min', false, 0),
        deltaItem('vs full year', sev.median, sev.yearMedian, 'min', false, 0)
      ]) : null
    ]);
  }

  // Card 5: the delay cause with the most reported minutes.
  function renderCause(r) {
    var k = r.cur, labels = KPI.CAUSE_LABELS;
    var order = labels.map(function (_, i) { return i; }).sort(function (a, b) { return (fin(k.cause[b]) ? k.cause[b] : -1) - (fin(k.cause[a]) ? k.cause[a] : -1); });
    if (!fin(k.cause[order[0]])) {
      setCard('k-cause', [h('h2', { text: 'Top delay cause' }), h('p', { class: 'def', text: 'No delay-cause minutes were reported in this view.' }), bigNumber('cause', NaN, function () { return 'n/a'; })]);
      return;
    }
    var top = order[0];
    setCard('k-cause', [
      h('h2', { text: 'Top delay cause' }),
      h('p', { class: 'def', text: 'Largest share of the delay minutes airlines assigned a cause to.' }),
      bigNumber('cause', k.cause[top], function (v) { return pct(v, 1); }, labels[top].toLowerCase()),
      h('div', { class: 'ci', text: nf.format(k.cause_total) + ' reported delay minutes in the sample' })
    ]);
  }

  // Card 6: departure delay minus arrival delay, for flights that left late.
  function renderRecovered(r) {
    var k = r.cur;
    setCard('k-recovered', [
      h('h2', { text: 'Time recovered in the air' }),
      h('p', { class: 'def', text: 'Minutes flights made up in the air, for flights that left 15+ minutes late.' }),
      bigNumber('recovered', k.recovered, function (v) { return num(v, 1); }, 'min'),
      h('div', { class: 'ci', text: (r.ci.recovered ? '95% CI ' + span(r.ci.recovered, 1, ' min') + ', ' : '') + nf.format(k.n_left_late) + ' late departures' })
    ]);
  }

  /* ---------- data table ---------- */

  // Month-by-month table. Not called at present: index.html has no #table element.
  function renderTable(r) {
    var head = h('tr', null, ['Month', 'Scheduled', 'On-time rate', '95% CI', 'Disruption', 'Delay min/flight'].map(function (t) { return h('th', { scope: 'col', text: t }); }));
    var rows = r.monthly.map(function (m, i) {
      return h('tr', { class: state.month === i + 1 ? 'sel' : '' }, [
        h('td', { text: MONTHS[i] }), h('td', { text: nf.format(m.n_scheduled) }), h('td', { text: pct(m.on_time, 1) }),
        h('td', { text: span(r.monthlyOnTimeCI[i], 1, '%') }), h('td', { text: pct(m.disruption, 2) }), h('td', { text: num(m.delay_per_flt, 1) })]);
    });
    var k = r.year;
    rows.push(h('tr', null, [h('td', { text: 'Full year' }), h('td', { text: nf.format(k.n_scheduled) }), h('td', { text: pct(k.on_time, 1) }),
      h('td', { text: '' }), h('td', { text: pct(k.disruption, 2) }), h('td', { text: num(k.delay_per_flt, 1) })]));
    $('table').replaceChildren(h('table', null, [h('thead', null, [head]), h('tbody', null, rows)]));
  }

  /* ---------- filters ---------- */

  // Two-letter code -> full name for the State dropdown.
  var STATE_NAMES = {
    AK:'Alaska',AL:'Alabama',AR:'Arkansas',AZ:'Arizona',CA:'California',CO:'Colorado',CT:'Connecticut',
    DC:'District of Columbia',DE:'Delaware',FL:'Florida',GA:'Georgia',HI:'Hawaii',IA:'Iowa',ID:'Idaho',
    IL:'Illinois',IN:'Indiana',KS:'Kansas',KY:'Kentucky',LA:'Louisiana',MA:'Massachusetts',MD:'Maryland',
    ME:'Maine',MI:'Michigan',MN:'Minnesota',MO:'Missouri',MS:'Mississippi',MT:'Montana',NC:'North Carolina',
    ND:'North Dakota',NE:'Nebraska',NH:'New Hampshire',NJ:'New Jersey',NM:'New Mexico',NV:'Nevada',
    NY:'New York',OH:'Ohio',OK:'Oklahoma',OR:'Oregon',PA:'Pennsylvania',PR:'Puerto Rico',RI:'Rhode Island',
    SC:'South Carolina',SD:'South Dakota',TN:'Tennessee',TT:'Trust Territories',TX:'Texas',UT:'Utah',
    VA:'Virginia',VI:'U.S. Virgin Islands',VT:'Vermont',WA:'Washington',WI:'Wisconsin',WV:'West Virginia',
    WY:'Wyoming'
  };
  // Inline SVG icons for the three dropdowns (no icon library).
  var ICONS = {
    state: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
    airport: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v6"/><path d="M5 10h14l-1.5 5h-11L5 10Z"/><path d="M9 15v7"/><path d="M15 15v7"/><path d="M7 22h10"/></svg>',
    carrier: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.2-1.1.7l-.3.8 5.4 3.4-2.8 2.8-2.6-.6-.8.8 3.2 1.8 1.8 3.2.8-.8-.6-2.6 2.8-2.8 3.4 5.4.8-.3c.5-.2.8-.6.7-1.1Z"/></svg>'
  };

  // The state is the two letters at the end of the city name, e.g. "Atlanta, GA".
  function airportState(a) {
    var m = /,\s*([A-Z]{2})\s*$/.exec(a.city || '');
    return m ? m[1] : 'Other';
  }
  function stateName(code) { return STATE_NAMES[code] || code; }
  function airportLabel(a) { return a.code + ' · ' + a.city; }

  // Group airport indexes by state so the Airport list can follow the State choice.
  var statesList = [];
  var stateAirports = {};
  meta.airports.forEach(function (a, i) {
    var st = airportState(a);
    if (!stateAirports[st]) { stateAirports[st] = []; statesList.push(st); }
    stateAirports[st].push(i);
  });
  statesList.sort(function (a, b) { return stateName(a).localeCompare(stateName(b)); });

  var sortedCarriers = meta.carriers.map(function (c, i) { return { idx: i, label: c.name }; })
    .sort(function (a, b) { return a.label.localeCompare(b.label); });

  // Custom dropdowns; clicking anywhere else closes them.
  var dds = {};
  function closeAllDD(except) {
    Object.keys(dds).forEach(function (k) {
      if (k !== except) { dds[k].wrap.classList.remove('open'); dds[k].menu.hidden = true; }
    });
  }
  document.addEventListener('click', function (ev) {
    if (!ev.target.closest || !ev.target.closest('.dd')) closeAllDD();
  });

  function makeDD(key, title, onPick) {
    var wrap = $('dd-' + key);
    var ico = h('span', { class: 'dd-ico', 'aria-hidden': 'true' });
    ico.innerHTML = ICONS[key];
    var valEl = h('span', { class: 'val', text: 'All' });
    var btn = h('button', { class: 'dd-btn', type: 'button', 'aria-haspopup': 'listbox', title: title, 'aria-label': title }, [
      h('span', { class: 'dd-left' }, [ico, valEl]),
      h('span', { class: 'chev', text: '▾' })
    ]);
    var menu = h('div', { class: 'dd-menu', role: 'listbox', hidden: true });
    btn.addEventListener('click', function () {
      var open = !menu.hidden;
      closeAllDD(key);
      menu.hidden = open;
      wrap.classList.toggle('open', !open);
    });
    wrap.replaceChildren(btn, menu);
    dds[key] = {
      wrap: wrap, valEl: valEl, menu: menu,
      setOptions: function (items, selected, allLabel) {
        var cur = items.filter(function (x) { return x.value === selected; })[0];
        valEl.textContent = cur ? cur.label : allLabel;
        var nodes = [h('button', {
          class: 'dd-opt', type: 'button', role: 'option',
          'aria-selected': selected == null ? 'true' : 'false',
          text: allLabel,
          onclick: function () { closeAllDD(); onPick(null); }
        })];
        items.forEach(function (it) {
          nodes.push(h('button', {
            class: 'dd-opt', type: 'button', role: 'option',
            'aria-selected': selected === it.value ? 'true' : 'false',
            text: it.label,
            onclick: function () { closeAllDD(); onPick(it.value); }
          }));
        });
        menu.replaceChildren.apply(menu, nodes);
      }
    };
  }

  // Create the month buttons and dropdowns once, at start-up.
  function buildControls() {
    var months = $('months');
    ['All'].concat(MON).forEach(function (label, i) {
      var b = h('button', { type: 'button', text: label, 'data-m': i, title: i ? MONTHS[i - 1] : 'Full year' });
      b.addEventListener('click', function () { setFilters({ month: i && state.month !== i ? i : null }); });
      months.appendChild(b);
    });
    makeDD('state', 'State', function (v) { setFilters({ state: v, airport: null }); });
    makeDD('airport', 'Airport', function (v) { setFilters({ airport: v }); });
    makeDD('carrier', 'Carrier', function (v) { setFilters({ carrier: v }); });
    $('reset').addEventListener('click', function () { setFilters({ month: null, state: null, airport: null, carrier: null }); });
  }

  // Make the controls reflect `state` after every change.
  function syncControls() {
    Array.prototype.forEach.call($('months').children, function (b) {
      b.setAttribute('aria-pressed', String((+b.dataset.m || null) === state.month));
    });
    dds.state.setOptions(statesList.map(function (st) { return { value: st, label: stateName(st) }; }), state.state, 'All states');
    var apIdx = state.state ? (stateAirports[state.state] || []) : meta.airports.map(function (_, i) { return i; });
    var apItems = apIdx.map(function (i) { return { value: i, label: airportLabel(meta.airports[i]) }; })
      .sort(function (a, b) { return a.label.localeCompare(b.label); });
    dds.airport.setOptions(apItems, state.airport, state.state ? 'All in ' + stateName(state.state) : 'All airports');
    dds.carrier.setOptions(sortedCarriers.map(function (c) { return { value: c.idx, label: c.label }; }), state.carrier, 'All carriers');
  }

  /* ---------- charts (pure SVG, same theme & fonts) ---------- */

  // Same idea as h(), for SVG elements.
  function svgEl(tag, attrs, kids) {
    var e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (attrs[k] != null && attrs[k] !== false) e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c != null) e.appendChild(c); });
    return e;
  }

  // Attach the shared tooltip to a chart mark.
  function bindTip(el, fn) {
    el.classList.add('hit');
    el.addEventListener('pointerenter', function (ev) { showTip(fn(), ev.clientX, ev.clientY); });
    el.addEventListener('pointermove', function (ev) { showTip(fn(), ev.clientX, ev.clientY); });
    el.addEventListener('pointerleave', hideTip);
  }

  // 1. Monthly On-Time Performance (line chart; ignores Month filter, highlights selected month)
  function renderChartMonthly(ch) {
    var W = 540, H = 220, pl = 42, pr = 64, pt = 14, pb = 28;
    var pw = W - pl - pr, ph = H - pt - pb;
    var vals = ch.monthlyOnTime.map(function (d) { return fin(d.on_time) ? d.on_time : null; });
    var valid = vals.filter(function (v) { return v != null; });
    if (!valid.length) {
      setCard('c-monthly', [h('h2', { text: 'Monthly On-Time Performance' }), h('p', { class: 'chart-empty', text: 'No completed flights match destination/airline filters.' })]);
      return;
    }
    var totComp = 0, totOnTime = 0;
    ch.monthlyOnTime.forEach(function (d) {
      if (d.n_completed > 0 && fin(d.on_time)) { totComp += d.n_completed; totOnTime += (d.on_time / 100) * d.n_completed; }
    });
    var yearAvg = totComp > 0 ? (totOnTime / totComp) * 100 : null;
    var yMin = Math.max(0, Math.floor((Math.min.apply(null, valid) - 4) / 5) * 5);
    var yMax = Math.min(100, Math.ceil((Math.max.apply(null, valid) + 4) / 5) * 5);
    if (yMax <= yMin) { yMin = Math.max(0, yMin - 5); yMax = Math.min(100, yMax + 5); }
    function x(i) { return pl + (i / 11) * pw; }
    function y(v) { return pt + ph - ((v - yMin) / (yMax - yMin)) * ph; }

    var svg = svgEl('svg', { class: 'chart-svg', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Monthly on-time arrival rate' });
    for (var g = 0; g <= 4; g++) {
      var gv = yMin + (yMax - yMin) * (g / 4), gy = y(gv);
      svg.appendChild(svgEl('line', { class: 'grid', x1: pl, x2: W - pr, y1: gy, y2: gy }));
      var t = svgEl('text', { x: pl - 8, y: gy + 4, 'text-anchor': 'end' });
      t.textContent = gv.toFixed(0) + '%';
      svg.appendChild(t);
    }

    // Dashed full-year threshold line with right-side label
    if (yearAvg != null) {
      var fy = y(yearAvg);
      svg.appendChild(svgEl('line', { x1: pl, x2: W - pr, y1: fy, y2: fy, stroke: 'var(--ink-2)', 'stroke-width': 1, 'stroke-dasharray': '4 4', opacity: 0.75 }));
      var fy1 = svgEl('text', { x: W - pr + 8, y: fy - 3, 'text-anchor': 'start' });
      fy1.textContent = 'full year';
      var fy2 = svgEl('text', { x: W - pr + 8, y: fy + 10, 'text-anchor': 'start', class: 'lbl-hi' });
      fy2.textContent = yearAvg.toFixed(1) + '%';
      svg.appendChild(fy1); svg.appendChild(fy2);
    }

    // Vertical hover crosshair line (shown on month hover)
    var hoverLine = svgEl('line', { y1: pt, y2: pt + ph, stroke: 'var(--ink-2)', 'stroke-width': 1, opacity: 0.65, style: 'display:none;pointer-events:none' });
    svg.appendChild(hoverLine);

    var dStr = '';
    vals.forEach(function (v, i) { if (v != null) dStr += (dStr ? ' L ' : 'M ') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); });
    svg.appendChild(svgEl('path', { d: dStr, fill: 'none', stroke: 'var(--s1)', 'stroke-width': 2.2, 'stroke-linejoin': 'round' }));

    ch.monthlyOnTime.forEach(function (m, i) {
      var sel = state.month === i + 1;
      var dim = state.month != null && !sel;
      var lx = x(i);
      var lbl = svgEl('text', { x: lx, y: H - 8, 'text-anchor': 'middle', class: sel ? 'lbl-hi' : '' });
      lbl.textContent = MON[i];
      svg.appendChild(lbl);
      if (vals[i] == null) return;
      var ly = y(vals[i]);
      var dot = svgEl('circle', {
        cx: lx, cy: ly, r: sel ? 5.5 : 3.5,
        fill: sel ? 'var(--accent)' : 'var(--s1)',
        stroke: 'var(--ground)', 'stroke-width': sel ? 2 : 1.5,
        opacity: dim ? 0.45 : 1
      });
      var hit = svgEl('rect', { x: lx - pw / 24, y: pt, width: pw / 12, height: ph, fill: 'transparent' });
      hit.addEventListener('pointerenter', function () { hoverLine.setAttribute('x1', lx); hoverLine.setAttribute('x2', lx); hoverLine.style.display = ''; });
      hit.addEventListener('pointerleave', function () { hoverLine.style.display = 'none'; });
      bindTip(hit, function () {
        return [h('div', { class: 't', text: MONTHS[i] }), h('strong', { text: pct(m.on_time, 1) }), h('div', { text: nf.format(m.n_completed) + ' completed flights' })];
      });
      svg.appendChild(dot);
      svg.appendChild(hit);
    });
    setCard('c-monthly', [
      h('h2', { text: 'Monthly On-Time Performance' }),
      h('p', { class: 'def', text: 'On-time arrival rate by month. Applies State (dest), Airport (dest), and Airline; ignores Month.' }),
      svg
    ]);
  }

  // 2. Airline Performance Comparison (horizontal bar chart; ignores Airline filter, highlights selected)
  function renderChartAirlines(ch) {
    var list = ch.carriers;
    if (!list.length) {
      setCard('c-airlines', [h('h2', { text: 'Airline Performance Comparison' }), h('p', { class: 'chart-empty', text: 'No airline data matches these filters.' })]);
      return;
    }
    var rowH = 19, pt = 8, pb = 22, pl = 132, pr = 46, W = 540;
    var H = pt + pb + list.length * rowH;
    var pw = W - pl - pr;
    var svg = svgEl('svg', { class: 'chart-svg', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Airline on-time arrival rate comparison' });
    [0, 25, 50, 75, 100].forEach(function (tick) {
      var tx = pl + (tick / 100) * pw;
      svg.appendChild(svgEl('line', { class: 'grid', x1: tx, x2: tx, y1: pt, y2: H - pb }));
      var t = svgEl('text', { x: tx, y: H - 6, 'text-anchor': 'middle' });
      t.textContent = tick + '%';
      svg.appendChild(t);
    });
    list.forEach(function (c, i) {
      var cy = pt + i * rowH, sel = state.carrier === c.idx, dim = state.carrier != null && !sel;
      var nm = svgEl('text', { x: pl - 8, y: cy + 13, 'text-anchor': 'end', class: sel ? 'lbl-hi' : '' });
      nm.textContent = c.name.length > 18 ? c.name.slice(0, 17) + '…' : c.name;
      svg.appendChild(nm);
      var bw = Math.max(2, (c.on_time / 100) * pw);
      var bar = svgEl('rect', {
        x: pl, y: cy + 4, width: bw, height: 11, rx: 3,
        fill: sel ? 'var(--accent)' : 'var(--s1)', opacity: dim ? 0.35 : 1
      });
      bindTip(bar, function () {
        return [h('div', { class: 't', text: c.name }), h('strong', { text: pct(c.on_time, 1) }), h('div', { text: nf.format(c.n_completed) + ' completed flights' })];
      });
      svg.appendChild(bar);
      var vt = svgEl('text', { x: pl + bw + 6, y: cy + 13, class: sel ? 'lbl-hi' : '', opacity: dim ? 0.45 : 1 });
      vt.textContent = c.on_time.toFixed(1) + '%';
      svg.appendChild(vt);
    });
    setCard('c-airlines', [
      h('h2', { text: 'Airline Performance Comparison' }),
      h('p', { class: 'def', text: 'On-time arrival rate by airline. Applies Month, State (dest), and Airport (dest); ignores Airline.' }),
      svg
    ]);
  }

  // 3. Distribution of Delay Causes (donut chart; applies all 4 filters)
  function renderChartCauses(ch) {
    var order = [0, 4, 2, 1, 3]; // Carrier, Late aircraft, NAS, Weather, Security
    var total = ch.causes.reduce(function (a, b) { return a + b.value; }, 0);
    if (total <= 0) {
      setCard('c-causes', [h('h2', { text: 'Distribution of Delay Causes' }), h('p', { class: 'chart-empty', text: 'No delay-cause minutes recorded for this selection.' })]);
      return;
    }
    var S = 180, cx = 90, cy = 90, r = 68, sw = 24, C = 2 * Math.PI * r, off = 0;
    var svg = svgEl('svg', { class: 'chart-svg', viewBox: '0 0 ' + S + ' ' + S, role: 'img', 'aria-label': 'Distribution of delay causes' });
    svg.appendChild(svgEl('circle', { cx: cx, cy: cy, r: r, fill: 'none', stroke: 'var(--rule)', 'stroke-width': sw }));
    var listEl = h('div', { class: 'donut-list' });
    order.forEach(function (idx) {
      var item = ch.causes[idx], share = item.value / total, len = share * C;
      if (len > 0) {
        var seg = svgEl('circle', {
          cx: cx, cy: cy, r: r, fill: 'none',
          stroke: CAUSE_COLORS[idx], 'stroke-width': sw,
          'stroke-dasharray': len.toFixed(2) + ' ' + C.toFixed(2),
          'stroke-dashoffset': (-off).toFixed(2),
          transform: 'rotate(-90 ' + cx + ' ' + cy + ')'
        });
        bindTip(seg, function () {
          return [h('div', { class: 't', text: item.label }), h('strong', { text: nf.format(Math.round(item.value)) + ' min' }), h('div', { text: pct(share * 100, 1) + ' of reported delay' })];
        });
        svg.appendChild(seg);
        off += len;
      }
      listEl.appendChild(h('div', { class: 'donut-row' }, [
        h('i', { style: 'background:' + CAUSE_COLORS[idx] }),
        h('span', { text: item.label }),
        h('b', { text: nf.format(Math.round(item.value)) + ' min' })
      ]));
    });
    var mid1 = svgEl('text', { x: cx, y: cy - 2, 'text-anchor': 'middle', class: 'lbl-hi', style: 'font-size:15px' });
    mid1.textContent = nf.format(Math.round(total));
    var mid2 = svgEl('text', { x: cx, y: cy + 15, 'text-anchor': 'middle', style: 'font-size:10px' });
    mid2.textContent = 'total min';
    svg.appendChild(mid1); svg.appendChild(mid2);
    setCard('c-causes', [
      h('h2', { text: 'Distribution of Delay Causes' }),
      h('p', { class: 'def', text: 'Total recorded delay minutes by cause. Applies all four filters (destination State/Airport).' }),
      h('div', { class: 'donut-wrap' }, [svg, listEl])
    ]);
  }

  // 4. Flight Outcome Distribution (stacked column chart of exact flight counts; retains all 12 months, highlights selected)
  function renderChartOutcomes(ch) {
    var maxTot = Math.max.apply(null, ch.outcomes.map(function (o) { return o.total; }));
    if (!(maxTot > 0)) {
      setCard('c-outcomes', [h('h2', { text: 'Flight Outcome Distribution' }), h('p', { class: 'chart-empty', text: 'No flights match these filters.' })]);
      return;
    }
    var stepUnit = Math.pow(10, Math.floor(Math.log10(maxTot)));
    var yMax = Math.ceil(maxTot / (stepUnit / 2)) * (stepUnit / 2);
    if (yMax < maxTot) yMax = maxTot;
    var W = 540, H = 220, pl = 48, pr = 12, pt = 10, pb = 28;
    var pw = W - pl - pr, ph = H - pt - pb, step = pw / 12, bw = step * 0.62;
    var segs = [
      { key: 'onTime', label: 'On-time', color: 'var(--good)' },
      { key: 'late', label: 'Delayed', color: 'var(--s2)' },
      { key: 'cancelled', label: 'Cancelled', color: '#991b1b' },
      { key: 'nonArr', label: 'Diverted / Non-arrived', color: 'var(--s1)' }
    ];
    var svg = svgEl('svg', { class: 'chart-svg', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Monthly flight outcome distribution' });
    [0, 0.25, 0.5, 0.75, 1].forEach(function (frac) {
      var val = Math.round(yMax * frac), ty = pt + ph - frac * ph;
      svg.appendChild(svgEl('line', { class: 'grid', x1: pl, x2: W - pr, y1: ty, y2: ty }));
      var t = svgEl('text', { x: pl - 8, y: ty + 4, 'text-anchor': 'end' });
      t.textContent = nf.format(val);
      svg.appendChild(t);
    });
    ch.outcomes.forEach(function (o, i) {
      var bx = pl + i * step + (step - bw) / 2;
      var sel = state.month === i + 1, dim = state.month != null && !sel;
      var lbl = svgEl('text', { x: bx + bw / 2, y: H - 8, 'text-anchor': 'middle', class: sel ? 'lbl-hi' : '' });
      lbl.textContent = MON[i];
      svg.appendChild(lbl);
      if (!o.total) return;
      var yCur = pt + ph;
      segs.forEach(function (sg) {
        var cnt = o[sg.key];
        if (!cnt) return;
        var sh = (cnt / yMax) * ph;
        yCur -= sh;
        var r = svgEl('rect', { x: bx, y: yCur, width: bw, height: sh, fill: sg.color, opacity: dim ? 0.3 : 1 });
        bindTip(r, function () {
          return [h('div', { class: 't', text: MONTHS[i] + ' · ' + sg.label }), h('strong', { text: nf.format(cnt) + ' flights' }), h('div', { text: pct((cnt / o.total) * 100, 1) + ' of ' + nf.format(o.total) + ' scheduled' })];
        });
        svg.appendChild(r);
      });
      if (sel) svg.appendChild(svgEl('rect', { x: bx - 1.5, y: pt - 1, width: bw + 3, height: ph + 2, fill: 'none', stroke: 'var(--ink)', 'stroke-width': 1.2, rx: 2 }));
    });
    var legend = h('div', { class: 'chart-legend' }, segs.map(function (sg) {
      return h('span', null, [h('i', { style: 'background:' + sg.color }), sg.label]);
    }));
    setCard('c-outcomes', [
      h('h2', { text: 'Flight Outcome Distribution' }),
      h('p', { class: 'def', text: 'Number of scheduled flights by outcome across all 12 months. Selected month is highlighted.' }),
      svg, legend
    ]);
  }

  /* ---------- state + render ---------- */

  // The single entry point for every filter change.
  function setFilters(patch) {
    Object.keys(patch).forEach(function (key) { state[key] = patch[key]; });
    render();
    listeners.forEach(function (fn) { fn(getFilters()); });
  }

  // Filters as readable codes (used by window.Dashboard).
  function getFilters() {
    return {
      month: state.month,
      state: state.state,
      airport: state.airport == null ? null : meta.airports[state.airport].code,
      carrier: state.carrier == null ? null : meta.carriers[state.carrier].code
    };
  }

  // Recompute and redraw everything for the current filters.
  function render() {
    var stateSet = null;
    if (state.state && stateAirports[state.state]) {
      stateSet = {};
      stateAirports[state.state].forEach(function (i) { stateSet[i] = true; });
    }
    var r = KPI.compute(table, { month: state.month, carrier: state.carrier, airport: state.airport, stateSet: stateSet });
    syncControls();
    var notice = $('notice'), board = $('board');
    var loading = $('loading'); if (loading) loading.remove();
    if (r.cur.n_scheduled === 0) {
      board.dataset.empty = 'true';
      ['k-ontime', 'k-disruption', 'k-delay', 'k-severity', 'k-cause', 'k-recovered',
       'c-monthly', 'c-airlines', 'c-causes', 'c-outcomes'].forEach(function (id) { $(id).replaceChildren(); });
      lastValues = {};
      hideTip();
      notice.replaceChildren('No flights match this combination of filters. ',
        h('button', { class: 'linklike', type: 'button', text: 'Reset filters', onclick: function () { setFilters({ month: null, state: null, airport: null, carrier: null }); } }));
      return;
    }
    board.dataset.empty = 'false';
    notice.textContent = r.cur.n_completed < MIN.view
      ? 'Only ' + r.cur.n_completed + ' completed flights match these filters. Treat the figures as indicative.' : '';
    renderOnTime(r); renderDisruption(r); renderDelay(r); renderSeverity(r); renderCause(r); renderRecovered(r);
    var ch = KPI.computeCharts(table, { month: state.month, carrier: state.carrier, airport: state.airport, stateSet: stateSet });
    renderChartMonthly(ch); renderChartAirlines(ch); renderChartCauses(ch); renderChartOutcomes(ch);
    hideTip();
  }

  // Start-up.
  buildControls();
  render();

  // Small public API for the console or a host page. The map does not use it.
  window.Dashboard = {
    setFilters: setFilters,
    getFilters: getFilters,
    onChange: function (fn) { listeners.push(fn); }
  };
})();
