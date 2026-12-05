/* Pure logic for the page: units, scenario building, event grouping, rule-of-thumb windows, verdict text. */
(function (root) {
  'use strict';
  var M = root.TrailModel;
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var F2C = function (f) { return (f - 32) / 1.8; };
  var C2F = function (c) { return c * 1.8 + 32; };
  var IN = 25.4;
  var MPH_TO_U2 = 0.44704 * 0.748; // 10 m wind in mph to 2 m wind in m/s (FAO-56 eq. 47)

  function dayInfo(startDate, add) {
    var d = new Date(startDate + 'T12:00:00Z');
    d = new Date(d.getTime() + add * 864e5);
    var jan0 = Date.UTC(d.getUTCFullYear(), 0, 0);
    return { doy: Math.floor((d.getTime() - jan0) / 864e5), label: DOW[d.getUTCDay()] + ' ' + (d.getUTCMonth() + 1) + '/' + d.getUTCDate(), dow: DOW[d.getUTCDay()] };
  }

  function buildCfg(st) {
    var days = st.days.map(function (r, i) {
      var di = dayInfo(st.startDate, i);
      return { doy: di.doy, label: di.label, Tmax: F2C(r.tmax), Tmin: F2C(r.tmin), RH: r.rhum, cloud: r.cloud / 100,
        wind: r.wind * MPH_TO_U2, rainMm: r.rain * IN, rainStart: r.rs, rainHrs: r.rh };
    });
    return { soil: st.soil, canopy: st.canopy, aspect: st.aspect, subsoil: st.subsoil, slab: st.surface === 'slab',
      antecedent: st.antecedent, lat: st.lat != null ? st.lat : 35.2, z: st.z != null ? st.z : 700, slope: st.slope != null ? st.slope : 12, days: days };
  }

  function hourLabel(cfg, h) {
    var d = Math.floor(h / 24), hh = h % 24;
    var ap = hh >= 12 ? 'PM' : 'AM', h12 = hh % 12 === 0 ? 12 : hh % 12;
    return cfg.days[Math.min(d, cfg.days.length - 1)].label + ' ' + h12 + ' ' + ap;
  }

  // Rain events: contiguous rain, merged when separated by less than mergeGap hours.
  function events(sim, mergeGap) {
    mergeGap = mergeGap == null ? 36 : mergeGap;
    var ev = [], cur = null;
    for (var i = 0; i < sim.nH; i++) {
      if (sim.rain[i] >= 0.05) {
        if (cur && i - cur.end <= mergeGap) { cur.end = i + 1; cur.mm += sim.rain[i]; }
        else { cur = { start: i, end: i + 1, mm: sim.rain[i] }; ev.push(cur); }
      }
    }
    return ev;
  }

  // Published rules of thumb, hours per inch of rain. Sources and confidence are listed on the page.
  function ruleRate(soilKey) {
    var fine = soilKey === 'clay' || soilKey === 'clayloam' || soilKey === 'siltloam';
    return fine ? { lo: 48, hi: 96, note: 'finer soil: 48 to 96 h per inch' } : { lo: 24, hi: 48, note: 'sandy or granitic soil: 24 to 48 h per inch' };
  }

  function ruleWindow(ev, soilKey) {
    var r = ruleRate(soilKey), inch = ev.mm / IN;
    return { lo: ev.end + r.lo * inch, hi: ev.end + r.hi * inch, inches: inch, note: r.note };
  }

  function riskWord(R) { return R < 0.25 ? 'low' : (R < 0.6 ? 'moderate' : 'high'); }

  // st, cfg, sim -> verdict object
  function verdict(st, cfg, sim) {
    var now = Math.min(sim.nH - 1, Math.max(0, (st.nowDay || 0) * 24 + st.nowHour));
    var Rnow = sim.R[now], stateNow = sim.state[now];
    var ok = M.firstOk(sim, now, 0.25, 3);
    var ev = events(sim, 36).filter(function (e) { return e.mm >= 0.25 * IN; });
    var evNow = ev.filter(function (e) { return e.end >= now - 72; });
    var last = evNow.length ? evNow[evNow.length - 1] : null;
    var rw = (last && st.surface !== 'slab') ? ruleWindow(last, st.soil) : null;
    var out = { now: now, Rnow: Rnow, stateNow: stateNow, okHour: ok, okLabel: ok < 0 ? null : hourLabel(cfg, ok), rule: rw,
      ruleLoLabel: rw ? hourLabel(cfg, Math.min(sim.nH - 1, Math.round(rw.lo))) : null,
      ruleHiLabel: rw ? hourLabel(cfg, Math.min(sim.nH - 1, Math.round(rw.hi))) : null,
      ruleLoBeyond: rw ? rw.lo >= sim.nH : false, ruleHiBeyond: rw ? rw.hi >= sim.nH : false, event: last };
    var head, level;
    if (stateNow === 'frozen') { head = 'Ground is frozen'; level = 'frozen'; }
    else if (stateNow === 'thawing') { head = 'Thawing over frozen ground. Stay off.'; level = 'bad'; }
    else if (Rnow < 0.25) { head = 'Low damage risk now'; level = 'ok'; }
    else if (Rnow < 0.6) { head = 'Moderate risk now. Wait.'; level = 'warn'; }
    else { head = 'High damage risk now. Wait.'; level = 'bad'; }
    out.head = head; out.level = level;
    // agreement between model and rules
    var agree = 'none';
    if (ok >= 0 && rw) {
      if (ok < rw.lo - 6) agree = 'model-early';
      else if (ok > rw.hi + 6) agree = 'model-late';
      else agree = 'inside';
    }
    out.agree = agree;
    // practical plan: later of model time and rule low end, unless beyond horizon
    var plan = null;
    if (ok >= 0 && rw) plan = Math.max(ok, Math.round(rw.lo));
    else if (ok >= 0) plan = ok;
    else if (rw) plan = Math.round(rw.lo);
    out.planHour = plan;
    out.planLabel = plan == null ? null : (plan >= sim.nH ? null : hourLabel(cfg, plan));
    var later = events(sim, 6).filter(function (e) { return e.mm >= 0.1 * IN && (plan == null ? e.start > now : e.start >= plan - 12); });
    out.laterRain = later.length ? later[0] : null;
    return out;
  }

  // ---- calibration scenarios (same set used while tuning) ----
  var WX = {
    SUMMER: { Tmax: 28, Tmin: 17, RH: 70, cloud: 0.4, wind: 1.5, doy: 190, canopy: 'mixed' },
    WINTER: { Tmax: 9, Tmin: 2, RH: 70, cloud: 0.5, wind: 1.8, doy: 340, canopy: 'hardwood' }
  };
  var TARGETS = [
    ['dupont', 'SUMMER', 0.5, 24, 'Sandy soil dries in about a day after 0.5 in'],
    ['grus', 'SUMMER', 0.5, 24, 'Sandy soil dries in about a day after 0.5 in'],
    ['dupont', 'SUMMER', 1.0, 36, 'A day to two days per inch (midpoint)'],
    ['dupont', 'WINTER', 1.0, 48, 'About 48 h per inch in winter'],
    ['dupont', 'WINTER', 0.5, 36, 'Between the summer 24 h and winter 48 h rules'],
    ['loam', 'SUMMER', 0.5, 36, 'Between sand and clay'],
    ['clayloam', 'SUMMER', 0.5, 48, 'Clay: 2 to 3 days for 0.5 in (low end)'],
    ['clay', 'SUMMER', 0.5, 60, 'Clay: 2 to 3 days for 0.5 in'],
    ['dupont', 'SUMMER', 3.0, 72, 'Heavy rain: several days']
  ];
  function calibrationRows() {
    return TARGETS.map(function (t) {
      var w = WX[t[1]], days = [];
      for (var d = 0; d < 14; d++) days.push({ doy: (w.doy + d) % 365, Tmax: w.Tmax, Tmin: w.Tmin, RH: w.RH, cloud: w.cloud, wind: w.wind, rainMm: 0, rainStart: 0, rainHrs: 1 });
      days[1].rainMm = t[2] * IN; days[1].rainStart = 4; days[1].rainHrs = 8;
      var sim = M.simulate({ soil: t[0], canopy: w.canopy, aspect: 'flat', antecedent: 'normal', subsoil: 'free', lat: 35.19, z: 700, days: days });
      var end = 36, ok = M.firstOk(sim, end, 0.25, 3);
      return { soil: t[0], season: t[1], rain: t[2], rule: t[3], model: ok < 0 ? null : ok - end, why: t[4] };
    });
  }


  // ---- places (coordinates approximate; forecast grids are several km wide) ----
  var NETWORKS = [
    { id: 'dupont', name: 'DuPont State Recreational Forest', area: 'Cedar Mountain, Brevard NC', lat: 35.2, lon: -82.6, z: 700, soil: 'dupont', canopy: 'mixed', soilSrc: 'Sandy loam from granite (soil survey series Evard, Edneyville, Ashe).' },
    { id: 'bentcreek', name: 'Bent Creek Experimental Forest', area: 'Asheville NC', lat: 35.5, lon: -82.62, z: 700, soil: 'loam', canopy: 'mixed', soilSrc: 'Assumed loam. Not looked up.' },
    { id: 'pisgah', name: 'Pisgah Ranger District (Black Mountain, Bennett Gap)', area: 'Pisgah Forest NC', lat: 35.33, lon: -82.78, z: 950, soil: 'loam', canopy: 'hardwood', soilSrc: 'Assumed loam. Not looked up.' },
    { id: 'paris', name: 'Paris Mountain State Park', area: 'Greenville SC', lat: 34.99, lon: -82.41, z: 320, soil: 'clayloam', canopy: 'mixed', soilSrc: 'Assumed Piedmont red clay loam. Not looked up.' },
    { id: 'croft', name: 'Croft State Park', area: 'Spartanburg SC', lat: 34.85, lon: -81.87, z: 233, soil: 'clayloam', canopy: 'mixed', soilSrc: 'Assumed Piedmont red clay loam. Not looked up.' }
  ];
  function searchNetworks(q) {
    q = (q || '').toLowerCase().trim();
    if (!q) return NETWORKS.slice();
    var words = q.split(/\s+/);
    return NETWORKS.filter(function (n) { var hay = (n.name + ' ' + n.area).toLowerCase(); return words.every(function (w) { return hay.indexOf(w) >= 0; }); });
  }

  // ---- soil texture from sand and clay percent (USDA triangle) ----
  function textureClass(sand, clay) {
    var silt = 100 - sand - clay;
    if (silt + 1.5 * clay < 15) return 'sand';
    if (silt + 1.5 * clay >= 15 && silt + 2 * clay < 30) return 'loamy sand';
    if ((clay >= 7 && clay < 20 && sand > 52 && silt + 2 * clay >= 30) || (clay < 7 && silt < 50 && silt + 2 * clay >= 30)) return 'sandy loam';
    if (clay >= 7 && clay < 27 && silt >= 28 && silt < 50 && sand <= 52) return 'loam';
    if ((silt >= 50 && clay >= 12 && clay < 27) || (silt >= 50 && silt < 80 && clay < 12)) return 'silt loam';
    if (silt >= 80 && clay < 12) return 'silt';
    if (clay >= 20 && clay < 35 && silt < 28 && sand > 45) return 'sandy clay loam';
    if (clay >= 27 && clay < 40 && sand > 20 && sand <= 45) return 'clay loam';
    if (clay >= 27 && clay < 40 && sand <= 20) return 'silty clay loam';
    if (clay >= 35 && sand > 45) return 'sandy clay';
    if (clay >= 40 && silt >= 40) return 'silty clay';
    if (clay >= 40) return 'clay';
    return 'loam';
  }
  var TEX_PRESET = { 'sand': 'grus', 'loamy sand': 'grus', 'sandy loam': 'dupont', 'loam': 'loam', 'silt loam': 'siltloam', 'silt': 'siltloam',
    'sandy clay loam': 'scl', 'clay loam': 'clayloam', 'silty clay loam': 'clayloam', 'sandy clay': 'clay', 'silty clay': 'clay', 'clay': 'clay' };

  // SoilGrids point query text -> {sand, silt, clay, depth}
  function parseSoilGrids(text) {
    var o = JSON.parse(text), out = { sand: null, silt: null, clay: null, depth: null };
    var layers = (o.properties && o.properties.layers) || [];
    layers.forEach(function (ly) {
      if (!(ly.name in out) || !ly.depths || !ly.depths.length) return;
      var f = (ly.unit_measure && ly.unit_measure.d_factor) || 10, d = ly.depths[0];
      var v = d.values && d.values.mean;
      if (v == null) return;
      out[ly.name] = v / f; out.depth = d.label || null;
    });
    if (out.sand == null || out.clay == null) throw new Error('The text has no sand and clay values. Open the soil link again and copy all of it.');
    if (out.silt == null) out.silt = 100 - out.sand - out.clay;
    out.tex = textureClass(out.sand, out.clay);
    out.preset = TEX_PRESET[out.tex];
    return out;
  }

  // Open-Meteo daily forecast text -> state patch. Converts units; fills missing humidity, cloud and wind with defaults.
  // opts.back: days before today to keep (default 1); opts.span: number of days to keep (default 9).
  function parseOpenMeteo(text, todayStr, nowHr, opts) {
    opts = opts || {};
    var back = opts.back == null ? 1 : opts.back, span = opts.span == null ? 9 : opts.span;
    var o = JSON.parse(text);
    if (o.error) throw new Error(o.reason || 'The weather service returned an error.');
    var d = o.daily, u = o.daily_units || {};
    if (!d || !d.time || !d.temperature_2m_max || !d.temperature_2m_min || !d.precipitation_sum) throw new Error('The text is missing daily highs, lows or rain. Use the link on this page and copy all of it.');
    var tF = /C/.test(u.temperature_2m_max || '') ? function (c) { return c * 1.8 + 32; } : function (x) { return x; };
    var rIn = /mm/.test(u.precipitation_sum || '') ? function (x) { return x / 25.4; } : function (x) { return x; };
    var wu = u.wind_speed_10m_mean || '';
    var wMph = /km/.test(wu) ? function (x) { return x * 0.621371; } : (/m\/s/.test(wu) ? function (x) { return x * 2.23694; } : function (x) { return x; });
    var todayIdx = d.time.indexOf(todayStr); if (todayIdx < 0) todayIdx = Math.min(back + 1, d.time.length - 1);
    var start = Math.max(0, todayIdx - back), end = Math.min(d.time.length, start + span), days = [];
    for (var i = start; i < end; i++) {
      var rain = d.precipitation_sum[i] == null ? 0 : rIn(d.precipitation_sum[i]);
      var hrs = d.precipitation_hours && d.precipitation_hours[i] != null ? d.precipitation_hours[i] : Math.round(rain / 0.04);
      hrs = Math.max(1, Math.min(24, Math.round(hrs || 1)));
      var rs = Math.max(0, Math.min(23, Math.round(12 - hrs / 2)));
      var g = function (k, def) { return d[k] && d[k][i] != null ? d[k][i] : def; };
      days.push({ tmax: Math.round(tF(d.temperature_2m_max[i])), tmin: Math.round(tF(d.temperature_2m_min[i])), rain: Math.round(rain * 100) / 100,
        rs: rain > 0.005 ? rs : 0, rh: rain > 0.005 ? hrs : 1, cloud: Math.round(g('cloud_cover_mean', 50)), rhum: Math.round(g('relative_humidity_2m_mean', 70)),
        wind: Math.round(wMph(g('wind_speed_10m_mean', 6)) * 10) / 10 });
    }
    return { startDate: d.time[start], days: days, nowDay: todayIdx - start, nowHour: nowHr,
      defaults: ['cloud_cover_mean', 'relative_humidity_2m_mean', 'wind_speed_10m_mean', 'precipitation_hours'].filter(function (k) { return !d[k]; }) };
  }

  function openMeteoUrl(lat, lon, past, forecast) {
    return 'https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
      '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_hours,relative_humidity_2m_mean,cloud_cover_mean,wind_speed_10m_mean' +
      '&past_days=' + (past == null ? 2 : past) + '&forecast_days=' + (forecast == null ? 8 : forecast) + '&temperature_unit=fahrenheit&precipitation_unit=inch&wind_speed_unit=mph&timezone=auto';
  }
  function soilGridsUrl(lat, lon) {
    return 'https://rest.isric.org/soilgrids/v2.0/properties/query?lon=' + lon + '&lat=' + lat + '&property=sand&property=silt&property=clay&depth=0-5cm&value=mean';
  }
  function nwsUrl(lat, lon) { return 'https://forecast.weather.gov/MapClick.php?lat=' + lat + '&lon=' + lon; }

  root.TrailApp = { dayInfo: dayInfo, buildCfg: buildCfg, hourLabel: hourLabel, events: events, ruleWindow: ruleWindow, ruleRate: ruleRate,
    verdict: verdict, riskWord: riskWord, calibrationRows: calibrationRows, NETWORKS: NETWORKS, searchNetworks: searchNetworks, textureClass: textureClass, TEX_PRESET: TEX_PRESET, parseSoilGrids: parseSoilGrids, parseOpenMeteo: parseOpenMeteo, openMeteoUrl: openMeteoUrl, soilGridsUrl: soilGridsUrl, nwsUrl: nwsUrl, F2C: F2C, C2F: C2F, IN: IN };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TrailApp;
})(typeof window !== 'undefined' ? window : globalThis);
