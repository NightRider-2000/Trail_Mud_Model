/* Trail search and batch evaluation (global TrailArea). No screen code and no network calls here:
   these functions build request URLs and queries, parse responses, group trails, and run the model.
   The network side is in src/live.js. Everything here is testable in Node against tests/fixtures. */
(function (root) {
  'use strict';
  var M = root.TrailModel, A = root.TrailApp;
  var MI_KM = 1.609344;

  // ---------- zip code (Zippopotam.us) ----------
  function zipUrl(zip) { return 'https://api.zippopotam.us/us/' + encodeURIComponent(zip); }
  function cleanZip(s) {
    var m = String(s || '').trim().match(/^(\d{5})(?:-\d{4})?$/);
    return m ? m[1] : null;
  }
  function parseZip(text) {
    var o = JSON.parse(text);
    var p = o && o.places && o.places[0];
    if (!p) throw new Error('No place found for that zip code.');
    var lat = parseFloat(p.latitude), lon = parseFloat(p.longitude);
    if (isNaN(lat) || isNaN(lon)) throw new Error('The zip code service returned no coordinates.');
    return { zip: o['post code'], lat: lat, lon: lon, place: p['place name'], state: p['state abbreviation'] || p.state };
  }

  // ---------- geometry ----------
  function distKm(aLat, aLon, bLat, bLon) {
    var r = Math.PI / 180, dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function distMi(aLat, aLon, bLat, bLon) { return distKm(aLat, aLon, bLat, bLon) / MI_KM; }

  // ---------- difficulty ----------
  // OpenStreetMap mtb:scale:imba: 0 easiest (white circle), 1 easy (green circle), 2 intermediate (blue square),
  // 3 difficult (black diamond), 4 extremely difficult (double black diamond).
  // mtb:scale is the European Singletrail scale S0..S6 (technical difficulty only). Converting it to colors is
  // an approximation chosen here: S0 green, S1 blue, S2 black, S3 and up double black.
  var LEVELS = [
    { key: 'white', label: 'Easiest (white)', short: 'White' },
    { key: 'green', label: 'Easy (green)', short: 'Green' },
    { key: 'blue', label: 'Intermediate (blue)', short: 'Blue' },
    { key: 'black', label: 'Difficult (black)', short: 'Black' },
    { key: 'dblack', label: 'Extremely difficult (double black)', short: 'Double black' }
  ];
  function difficultyOf(tags) {
    tags = tags || {};
    var im = tags['mtb:scale:imba'];
    if (im != null && /^[0-4]$/.test(String(im).trim())) return { level: parseInt(im, 10), src: 'imba' };
    var sc = tags['mtb:scale'];
    var m = sc != null ? String(sc).trim().match(/^([0-6])/) : null;
    if (m) { var s = parseInt(m[1], 10); return { level: Math.min(4, s + 1), src: 'singletrail' }; }
    return { level: null, src: null };
  }

  // ---------- trails (OpenStreetMap via Overpass) ----------
  var OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  var HW = '[highway~"^(path|track|cycleway|bridleway|footway)$"]';
  function overpassQuery(lat, lon, radiusMi, includeUnrated) {
    var a = '(around:' + Math.round(radiusMi * MI_KM * 1000) + ',' + lat.toFixed(5) + ',' + lon.toFixed(5) + ')';
    var q = '[out:json][timeout:90];(' +
      'way' + HW + '["mtb:scale:imba"]' + a + ';' +
      'way' + HW + '["mtb:scale"]' + a + ';';
    // Towns for the "Town, ST" label. Searched a little wider so trails near the edge still find a town.
    q += 'node["place"~"^(city|town|village)$"]["name"](around:' + Math.round((radiusMi * MI_KM + 15) * 1000) + ',' + lat.toFixed(5) + ',' + lon.toFixed(5) + ');';
    if (includeUnrated) q += 'way[highway~"^(path|track|cycleway|bridleway)$"]["mtb"~"^(yes|designated)$"]' + a + ';' +
      'way[highway~"^(path|cycleway|bridleway)$"]["bicycle"="designated"]' + a + ';';
    return q + ');out geom;';
  }
  function parseOverpass(text) {
    var t = String(text || '').trim();
    if (t.charAt(0) !== '{') {
      var m = t.match(/Error<\/strong>:\s*([^<]+)/) || t.match(/^#\s*(.+)$/m);
      throw new Error('Trail server answered with an error' + (m ? ': ' + m[1].trim().slice(0, 140) : '.'));
    }
    var o = JSON.parse(t);
    if (o.remark && /error|timed out/i.test(o.remark) && !(o.elements && o.elements.length)) throw new Error('Trail server: ' + o.remark);
    var els = o.elements || [], places = [], ways = [];
    els.forEach(function (e) {
      var t = e.tags || {};
      if (e.type === 'node' && t.place && t.name && !t.highway) places.push({ name: t.name, st: stateTag(t), kind: t.place, lat: e.lat, lon: e.lon });
      else ways.push(slimElement(e));
    });
    return { elements: ways, places: places, osmBase: o.osm3s && o.osm3s.timestamp_osm_base };
  }
  // Two-letter state from a place node's own tags, when mappers added one. Otherwise null.
  function stateTag(t) {
    var v = t['is_in:state_code'] || t['addr:state'] || '';
    return /^[A-Z]{2}$/.test(v) ? v : null;
  }
  // Nearest town to a point. places: [{name, st, kind, lat, lon}]. fallbackSt is used when a place has no state.
  function nearestPlace(lat, lon, places, fallbackSt) {
    var best = null, bd = 1e9;
    (places || []).forEach(function (p) { var d = distMi(lat, lon, p.lat, p.lon); if (d < bd) { bd = d; best = p; } });
    if (!best || bd > 25) return null;
    var st = best.st || fallbackSt || '';
    return { name: best.name, st: st, stAssumed: !best.st, kind: best.kind, miles: bd, label: best.name + (st ? ', ' + st : '') };
  }
  // Length in meters of a list of {lat, lon} points.
  function pathLengthM(pts) {
    var m = 0;
    for (var i = 1; i < pts.length; i++) if (pts[i] && pts[i - 1]) m += distKm(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon) * 1000;
    return m;
  }
  // Points every `step` m along [{lat, lon}], ends included, as [lat, lon]. Same rule as scripts/build_trail_index.js.
  function samplePath(geom, step) {
    var g = geom.filter(Boolean), out = [[+g[0].lat.toFixed(5), +g[0].lon.toFixed(5)]], carry = 0;
    for (var i = 1; i < g.length; i++) {
      var d = distKm(g[i - 1].lat, g[i - 1].lon, g[i].lat, g[i].lon) * 1000, at = step - carry;
      while (at < d) { var f = at / d; out.push([+(g[i - 1].lat + (g[i].lat - g[i - 1].lat) * f).toFixed(5), +(g[i - 1].lon + (g[i].lon - g[i - 1].lon) * f).toFixed(5)]); at += step; }
      carry = d - (at - step);
    }
    var e = [+g[g.length - 1].lat.toFixed(5), +g[g.length - 1].lon.toFixed(5)], l = out[out.length - 1];
    if (l[0] !== e[0] || l[1] !== e[1]) out.push(e);
    return out;
  }
  // Overpass element (out geom, or out tags center) -> {type, id, center, tags, len, pts}. len (m) is null when there is no geometry.
  function slimElement(e) {
    var c = e.center || null, len = e.len != null ? e.len : null, pts = e.pts || null;
    if (e.geometry && e.geometry.length) {
      len = Math.round(pathLengthM(e.geometry));
      pts = samplePath(e.geometry, 100);
      if (!c) {
        var b = e.bounds;
        if (!b) { b = { minlat: 90, minlon: 180, maxlat: -90, maxlon: -180 }; e.geometry.forEach(function (p) { if (!p) return; b.minlat = Math.min(b.minlat, p.lat); b.maxlat = Math.max(b.maxlat, p.lat); b.minlon = Math.min(b.minlon, p.lon); b.maxlon = Math.max(b.maxlon, p.lon); }); }
        c = { lat: +((b.minlat + b.maxlat) / 2).toFixed(5), lon: +((b.minlon + b.maxlon) / 2).toFixed(5) };
      }
    }
    if (!c && e.lat != null) c = { lat: e.lat, lon: e.lon };
    return { type: e.type, id: e.id, center: c, tags: e.tags || {}, len: len, pts: pts,
      up: e.up != null ? e.up : null, down: e.down != null ? e.down : null, el5: e.el5 || null };
  }
  function bikeAllowed(t) {
    if (t.bicycle === 'no' || t.mtb === 'no' || t.access === 'no' || t.access === 'private' || t.bicycle === 'private') return false;
    if (t.highway === 'footway' && t.bicycle !== 'yes' && t.bicycle !== 'designated' && t.bicycle !== 'permissive') return false;
    return true;
  }
  // elements -> trails. Ways are grouped by name, then split into clusters more than 3 km apart.
  // opts: {minLevel (default 1 = green), includeUnrated, includeUnnamed}
  function groupTrails(elements, origin, radiusMi, opts) {
    opts = opts || {};
    var minLevel = opts.minLevel == null ? 1 : opts.minLevel;
    var groups = {}, order = [];
    var dropped = { noBikes: 0, belowLevel: 0, unrated: 0, unnamed: 0, outside: 0 };
    elements.forEach(function (e) {
      var t = e.tags || {}, c = e.center || (e.lat != null ? { lat: e.lat, lon: e.lon } : null);
      if (!c) return;
      if (!bikeAllowed(t)) { dropped.noBikes++; return; }
      var d = difficultyOf(t);
      if (d.level == null && !opts.includeUnrated) { dropped.unrated++; return; }
      if (d.level != null && d.level < minLevel) { dropped.belowLevel++; return; }
      if (!t.name && !opts.includeUnnamed) { dropped.unnamed++; return; }
      if (distMi(origin.lat, origin.lon, c.lat, c.lon) > radiusMi) { dropped.outside++; return; }
      var key = (t.name || '').toLowerCase().trim();
      var list = groups[key] || (groups[key] = []);
      if (list.length === 0) order.push(key);
      var hit = null;
      for (var i = 0; i < list.length; i++) if (distKm(list[i].seed.lat, list[i].seed.lon, c.lat, c.lon) < 3) { hit = list[i]; break; }
      if (!hit) { hit = { seed: c, ways: [] }; list.push(hit); }
      hit.ways.push({ id: e.type + '/' + e.id, lat: c.lat, lon: c.lon, tags: t, d: d, len: e.len == null ? null : e.len, pts: e.pts || null, up: e.up, down: e.down, el5: e.el5 });
    });
    var trails = [];
    order.forEach(function (key) {
      groups[key].forEach(function (g, gi) {
        var w = g.ways, mLat = 0, mLon = 0;
        w.forEach(function (x) { mLat += x.lat / w.length; mLon += x.lon / w.length; });
        var rep = w[0], best = 1e9;
        w.forEach(function (x) { var dd = distKm(mLat, mLon, x.lat, x.lon); if (dd < best) { best = dd; rep = x; } });
        var lv = w.map(function (x) { return x.d.level; }).filter(function (x) { return x != null; });
        var srcs = w.map(function (x) { return x.d.src; });
        var surf = {}, hw = {};
        w.forEach(function (x) { if (x.tags.surface) surf[x.tags.surface] = (surf[x.tags.surface] || 0) + 1; hw[x.tags.highway] = (hw[x.tags.highway] || 0) + 1; });
        var top = function (o) { var k = null; Object.keys(o).forEach(function (q) { if (k == null || o[q] > o[k]) k = q; }); return k; };
        var surface = top(surf), highway = top(hw);
        var lenM = 0, lenKnown = 0;
        w.forEach(function (x) { if (x.len != null) { lenM += x.len; lenKnown++; } });
        trails.push({
          id: 't' + trails.length, name: rep.tags.name || 'Unnamed trail', named: !!rep.tags.name,
          level: lv.length ? Math.max.apply(null, lv) : null, levelMin: lv.length ? Math.min.apply(null, lv) : null,
          src: srcs.indexOf('imba') >= 0 ? 'imba' : (srcs.indexOf('singletrail') >= 0 ? 'singletrail' : null),
          lat: rep.lat, lon: rep.lon, distMi: distMi(origin.lat, origin.lon, rep.lat, rep.lon),
          ways: w.map(function (x) { return x.id; }), surface: surface, highway: highway,
          lengthMi: lenKnown ? lenM / (MI_KM * 1000) : null, lengthPartial: lenKnown > 0 && lenKnown < w.length,
          climb: preClimb(w), terrain: rep.el5 ? terrainFrom(rep.el5, 100) : null,
          paths: thinPaths(w.map(function (x) { return x.pts; }).filter(function (p) { return p && p.length > 1; }), 50),
          slab: surface === 'rock' || surface === 'bare_rock', part: groups[key].length > 1 ? gi + 1 : null
        });
      });
    });
    trails.sort(function (a, b) { return a.distMi - b.distMi; });
    return { trails: trails, dropped: dropped };
  }
  // Your own ride areas (data/my_rides.json, made by scripts/my_rides.py from MTB_DAQ recordings) -> trail entries.
  function rideTrails(areas, origin, radiusMi) {
    var out = [];
    (areas || []).forEach(function (a, i) {
      if (a == null || typeof a.lat !== 'number' || typeof a.lon !== 'number') return;
      var d = distMi(origin.lat, origin.lon, a.lat, a.lon);
      if (d > radiusMi) return;
      var tr = Array.isArray(a.track) ? a.track.filter(function (p) { return Array.isArray(p) && p.length === 2; }) : [];
      var k = Math.ceil(tr.length / 90) || 1, path = tr.filter(function (_, j) { return j % k === 0; });
      var lv = a.rating === '' || a.rating == null || isNaN(+a.rating) ? null : Math.max(0, Math.min(4, Math.round(+a.rating)));
      out.push({ id: 'mine' + i, name: String(a.name || 'My ride area'), named: true, level: lv, levelMin: lv, src: 'mine',
        lat: a.lat, lon: a.lon, distMi: d, ways: [], lengthMi: typeof a.typicalMi === 'number' ? a.typicalMi : null, lengthPartial: false,
        paths: path.length > 1 ? [path] : [], climb: null, terrain: null,
        mine: { rides: a.rides || 0, last: a.last || null, notes: a.notes ? String(a.notes) : '', longestMi: a.longestMi } });
    });
    return out.sort(function (a, b) { return a.distMi - b.distMi; });
  }
  function levelText(t) {
    if (t.level == null) return 'Not rated';
    var s = LEVELS[t.level].short;
    if (t.levelMin != null && t.levelMin !== t.level) s = LEVELS[t.levelMin].short + ' to ' + s.toLowerCase();
    return s;
  }

  // ---------- weather (Open-Meteo, many locations in one call) ----------
  // Trails are grouped into cells of `step` degrees (0.1 deg is about 11 km north-south). Every trail in a cell
  // gets the weather of the cell center. Open-Meteo's own grid in the US is about 3 to 11 km depending on model.
  function weatherCells(trails, step) {
    step = step || 0.1;
    var cells = {}, out = [];
    trails.forEach(function (t) {
      var la = Math.round(t.lat / step) * step, lo = Math.round(t.lon / step) * step;
      var key = la.toFixed(2) + ',' + lo.toFixed(2);
      if (!cells[key]) { cells[key] = { key: key, lat: +la.toFixed(3), lon: +lo.toFixed(3), trails: [] }; out.push(cells[key]); }
      cells[key].trails.push(t.id); t.cell = key;
    });
    return out;
  }
  var DAILY = 'temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_hours,relative_humidity_2m_mean,cloud_cover_mean,wind_speed_10m_mean';
  function openMeteoMultiUrl(points, pastDays, forecastDays) {
    return 'https://api.open-meteo.com/v1/forecast?latitude=' + points.map(function (p) { return p.lat; }).join(',') +
      '&longitude=' + points.map(function (p) { return p.lon; }).join(',') + '&daily=' + DAILY +
      '&past_days=' + (pastDays == null ? 7 : pastDays) + '&forecast_days=' + (forecastDays == null ? 7 : forecastDays) +
      '&temperature_unit=fahrenheit&precipitation_unit=inch&wind_speed_unit=mph&timezone=auto';
  }
  function parseOpenMeteoMulti(text) {
    var o = JSON.parse(text);
    if (o && o.error) throw new Error(o.reason || 'The weather service returned an error.');
    return Array.isArray(o) ? o : [o];
  }
  // Local date and hour at the location, from the response's UTC offset.
  function localNow(loc, nowMs) {
    var d = new Date((nowMs == null ? Date.now() : nowMs) + (loc.utc_offset_seconds || 0) * 1000);
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return { date: d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()), hour: d.getUTCHours() };
  }
  // Rain totals around now, from the day rows (inches). Past days are weather-model values, not rain gauges.
  function rainSummary(days, nowDay) {
    var sum = function (a, b) { var s = 0; for (var i = Math.max(0, a); i < Math.min(days.length, b); i++) s += days[i].rain || 0; return Math.round(s * 100) / 100; };
    return { past2: sum(nowDay - 2, nowDay), today: sum(nowDay, nowDay + 1), past7: sum(nowDay - 7, nowDay), next2: sum(nowDay + 1, nowDay + 3) };
  }

  // ---------- measured rain (National Weather Service airport gauges) ----------
  // Weather models miss real rain badly on some days (Greenville, 2026-12-04: model 0.14 in, two airport gauges
  // 0.41 and 0.48 in). For past days the page uses hourly rain from the nearest automated airport station.
  var NWS = 'https://api.weather.gov/';
  function nwsStationsUrl(lat, lon) { return NWS + 'points/' + (+lat).toFixed(4) + ',' + (+lon).toFixed(4) + '/stations'; }
  function nwsObsUrl(id, startIso) {
    if (!/^[A-Z0-9]{3,5}$/.test(id)) throw new Error('bad station id');
    return NWS + 'stations/' + id + '/observations?start=' + encodeURIComponent(startIso) + '&limit=500';
  }
  function parseNwsStations(text) {
    var o = JSON.parse(text);
    return ((o && o.features) || []).map(function (f) {
      var c = f.geometry && f.geometry.coordinates, p = f.properties || {};
      return c ? { id: p.stationIdentifier, name: p.name, lat: c[1], lon: c[0], elevM: p.elevation && p.elevation.value } : null;
    }).filter(function (x) { return x && x.id; });
  }
  // Observation features -> hourly rain and daily totals in the location's local time.
  // Hourly rain is the rain group of the station's routine report, sent between minute 45 and 59.
  // When several reports fall in that window the largest is kept (later special reports only count rain since the
  // routine one). An hour counts as measured only if that report comes from an automated station with a rain gauge
  // ("AO2") and does not say the gauge is out ("PNO"); a missing rain value in such a report means no rain.
  function gaugeHours(features) {
    var hours = {};
    (features || []).forEach(function (f) {
      var p = f.properties || {}, t = Date.parse(p.timestamp);
      if (isNaN(t)) return;
      var m = new Date(t).getUTCMinutes();
      if (m < 45) return;
      var raw = p.rawMessage || '', pl = p.precipitationLastHour, v;
      if (raw) {
        if (!/\bAO2\b/.test(raw) || /\bPNO\b/.test(raw)) return;
        // Rain group "Pnnnn" in the remarks, hundredths of an inch. Read from the report text because the parsed
        // precipitationLastHour field is sometimes empty when the report has the group (seen at KGMU, 2026-12-05 02:53Z).
        var rm = raw.split(' RMK ')[1] || '', pm = /(?:^| )P(\d{4})(?= |$)/.exec(rm);
        v = pm ? +pm[1] / 100 : 0;
      } else if (pl && pl.value != null) {
        v = pl.value / 25.4; // some routine reports come without their text but with the parsed value
      } else return;
      var hourEnd = Math.ceil(t / 3600000) * 3600000; // report at 18:53 covers the hour ending 19:00
      if (!(hourEnd in hours) || v > hours[hourEnd]) hours[hourEnd] = v;
    });
    return hours;
  }
  // {hourEnd ms: inches} -> {local date: {rain, hours, wet, first}}
  function gaugeDaysFromHours(hours, utcOffsetSec) {
    var days = {};
    Object.keys(hours).forEach(function (k) {
      var local = new Date(+k - 1 + (utcOffsetSec || 0) * 1000); // the hour's own day: 00:00 belongs to the day before
      var d = local.toISOString().slice(0, 10), h = local.getUTCHours();
      var e = days[d] = days[d] || { rain: 0, hours: 0, wet: 0, first: null };
      e.rain += hours[k]; e.hours++;
      if (hours[k] >= 0.005) { e.wet++; if (e.first == null || h < e.first) e.first = h; }
    });
    Object.keys(days).forEach(function (d) { days[d].rain = Math.round(days[d].rain * 100) / 100; });
    return days;
  }
  function gaugeDays(features, utcOffsetSec) { return gaugeDaysFromHours(gaugeHours(features), utcOffsetSec); }
  var GAUGE_MAX_MI = 25, GAUGE_MIN_HOURS = 12, GAUGE_FULL_HOURS = 20;
  // Nearest station within maxMi that has measured days. gauges: [{id, name, lat, lon, days}]
  function pickGauge(lat, lon, gauges, maxMi) {
    var best = null;
    (gauges || []).forEach(function (g) {
      if (!g.days || !Object.keys(g.days).length) return;
      var d = distMi(lat, lon, g.lat, g.lon);
      if (d <= (maxMi || GAUGE_MAX_MI) && (!best || d < best.distMi)) best = { id: g.id, name: g.name, lat: g.lat, lon: g.lon, distMi: d, days: g.days };
    });
    return best;
  }
  function addDays(dateStr, n) { var t = new Date(dateStr + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  // Replaces model rain with gauge rain on past days with at least GAUGE_MIN_HOURS reported hours. The weather
  // service feed drops some routine reports (seen: 6 to 12 a day missing on dry days near Greenville, 2026-11-29 to
  // 12-05), and a missing hour could have had rain, so a day with fewer than GAUGE_FULL_HOURS hours takes the larger of
  // gauge and model.
  // Today: the larger of the model's whole-day rain and the gauge's rain so far. Returns what was used.
  function applyGauge(p, gauge) {
    var used = { id: gauge.id, name: gauge.name, distMi: gauge.distMi, days: 0, model: 0, modelPast2: 0 };
    p.days.forEach(function (day, i) {
      if (i > p.nowDay) return;
      var date = addDays(p.startDate, i), g = gauge.days[date];
      var inLast2 = i >= p.nowDay - 2 && i < p.nowDay;
      if (inLast2) used.modelPast2 += day.rain;
      if (i === p.nowDay) {
        if (g && g.rain > day.rain) { day.rain = g.rain; if (g.wet) { day.rh = Math.max(day.rh, g.wet); day.rs = g.first; } }
        return;
      }
      if (!g || g.hours < GAUGE_MIN_HOURS) { used.model++; return; }
      if (g.hours < GAUGE_FULL_HOURS && day.rain > g.rain) { used.days++; used.partial = (used.partial || 0) + 1; return; }
      day.rain = g.rain;
      if (g.rain >= 0.005) { day.rh = Math.max(1, g.wet); day.rs = g.first; } else { day.rs = 0; day.rh = 1; }
      used.days++;
    });
    used.modelPast2 = Math.round(used.modelPast2 * 100) / 100;
    return used;
  }

  // ---------- soil (USDA Soil Data Access) ----------
  var SDA_URL = 'https://sdmdataaccess.sc.egov.usda.gov/Tabular/post.rest';
  // One query for many points: for each point, the map unit under it, that unit's largest component, and that
  // component's top horizon that has sand data. Point ids are generated by the page (p0, p1, ...), never user text.
  function sdaQuery(points) {
    var pick = points.map(function (p) {
      if (!/^[A-Za-z0-9_]+$/.test(p.id)) throw new Error('bad point id');
      return "SELECT '" + p.id + "' AS pid, mukey FROM SDA_Get_Mukey_from_intersection_with_WktWgs84('point(" + (+p.lon).toFixed(5) + ' ' + (+p.lat).toFixed(5) + ")')";
    }).join(' UNION ALL ');
    return 'SELECT p.pid, mu.muname, c.compname, c.comppct_r, c.drainagecl, h.hzdept_r, h.hzdepb_r, h.sandtotal_r, h.silttotal_r, h.claytotal_r ' +
      'FROM (' + pick + ') p INNER JOIN mapunit mu ON mu.mukey=p.mukey ' +
      'INNER JOIN component c ON c.mukey=mu.mukey AND c.cokey=(SELECT TOP 1 c2.cokey FROM component c2 WHERE c2.mukey=mu.mukey ORDER BY c2.comppct_r DESC) ' +
      'INNER JOIN chorizon h ON h.cokey=c.cokey AND h.hzdept_r=(SELECT MIN(h2.hzdept_r) FROM chorizon h2 WHERE h2.cokey=c.cokey AND h2.sandtotal_r IS NOT NULL)';
  }
  function sdaBody(points) { return 'query=' + encodeURIComponent(sdaQuery(points)) + '&format=' + encodeURIComponent('JSON+COLUMNNAME'); }
  function parseSda(text) {
    var o = JSON.parse(text), out = {};
    var rows = (o && o.Table) || [];
    if (!rows.length) return out; // no rows means no survey data at any of the points
    var head = rows[0], ix = {};
    head.forEach(function (h, i) { ix[h] = i; });
    rows.slice(1).forEach(function (r) {
      var sand = parseFloat(r[ix.sandtotal_r]), clay = parseFloat(r[ix.claytotal_r]), silt = parseFloat(r[ix.silttotal_r]);
      if (isNaN(sand) || isNaN(clay)) return;
      var tex = A.textureClass(sand, clay);
      out[r[ix.pid]] = { muname: r[ix.muname], compname: r[ix.compname], pct: +r[ix.comppct_r], drainage: r[ix.drainagecl],
        top: +r[ix.hzdept_r], bottom: +r[ix.hzdepb_r], sand: sand, silt: isNaN(silt) ? 100 - sand - clay : silt, clay: clay, tex: tex, preset: A.TEX_PRESET[tex] };
    });
    return out;
  }

  // ---------- terrain (Open-Meteo elevation API, Copernicus 90 m elevation model) ----------
  // Five points per trail: center, then north, east, south and west at distance d (m).
  function terrainPoints(lat, lon, d) {
    d = d || 100;
    var dLat = d / 111320, dLon = d / (111320 * Math.cos(lat * Math.PI / 180));
    return [[lat, lon], [lat + dLat, lon], [lat, lon + dLon], [lat - dLat, lon], [lat, lon - dLon]];
  }
  function elevationUrl(pts) {
    return 'https://api.open-meteo.com/v1/elevation?latitude=' + pts.map(function (p) { return p[0].toFixed(5); }).join(',') +
      '&longitude=' + pts.map(function (p) { return p[1].toFixed(5); }).join(',');
  }
  function parseElevation(text) {
    var o = JSON.parse(text);
    if (o.error) throw new Error(o.reason || 'Elevation service error.');
    if (!o.elevation) throw new Error('No elevation values in the response.');
    return o.elevation;
  }
  // e = [center, north, east, south, west] in m. Returns slope and the compass direction the ground faces (downhill).
  function terrainFrom(e, d) {
    d = d || 100;
    var dzdx = (e[2] - e[4]) / (2 * d), dzdy = (e[1] - e[3]) / (2 * d);
    var g = Math.sqrt(dzdx * dzdx + dzdy * dzdy);
    var slopeDeg = Math.atan(g) * 180 / Math.PI;
    var az = (Math.atan2(-dzdx, -dzdy) * 180 / Math.PI + 360) % 360;
    var aspect = 'flat';
    if (slopeDeg >= 4) aspect = (az >= 135 && az <= 225) ? 'south' : ((az >= 315 || az <= 45) ? 'north' : 'ew');
    var names = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
    var relief = Math.max.apply(null, e) - Math.min.apply(null, e);
    return { elev: e[0], slopePct: g * 100, slopeDeg: slopeDeg, facingDeg: az, facing: names[Math.round(az / 45) % 8], aspect: aspect, relief: relief };
  }
  function hilliness(t) {
    if (!t) return null;
    if (t.slopePct < 5) return 'gentle';
    if (t.slopePct < 15) return 'rolling';
    if (t.slopePct < 30) return 'hilly';
    return 'steep';
  }

  // ---------- model run for one trail ----------
  // wx: one Open-Meteo location object. soil: parseSda entry or null. terrain: terrainFrom result or null.
  // opts: {canopy, nowMs}
  function evaluate(trail, wx, soil, terrain, opts) {
    opts = opts || {};
    var ln = localNow(wx, opts.nowMs);
    var p = A.parseOpenMeteo(JSON.stringify(wx), ln.date, ln.hour, { back: 7, span: 14 });
    var g = opts.gauges ? pickGauge(trail.lat, trail.lon, opts.gauges) : null, gaugeUsed = g ? applyGauge(p, g) : null;
    var st = { soil: soil && soil.preset ? soil.preset : 'loam', soilFrom: soil && soil.preset ? 'survey' : 'assumed',
      canopy: opts.canopy || 'mixed', aspect: terrain ? terrain.aspect : 'flat', subsoil: 'free',
      surface: trail.slab ? 'slab' : 'tread', antecedent: 'normal', startDate: p.startDate, days: p.days,
      nowDay: p.nowDay, nowHour: p.nowHour, lat: trail.lat, lon: trail.lon,
      z: terrain && terrain.elev != null ? terrain.elev : (wx.elevation != null ? wx.elevation : 700),
      slope: terrain ? Math.min(35, terrain.slopeDeg) : null };
    var cfg = A.buildCfg(st), sim = M.simulate(cfg), v = A.verdict(st, cfg, sim);
    return { st: st, cfg: cfg, sim: sim, v: v, rain: rainSummary(p.days, p.nowDay), defaults: p.defaults, gauge: gaugeUsed };
  }

  // 1-degree tile keys ("35_-83") that a circle of radiusMi around a point touches.
  function tilesFor(lat, lon, radiusMi) {
    var dLat = radiusMi * MI_KM / 111.32, dLon = dLat / Math.max(0.1, Math.cos(lat * Math.PI / 180)), out = [];
    for (var a = Math.floor(lat - dLat); a <= Math.floor(lat + dLat); a++)
      for (var b = Math.floor(lon - dLon); b <= Math.floor(lon + dLon); b++) out.push(a + '_' + b);
    return out;
  }
  // True when the circle's bounding box reaches outside every covered bounding box.
  function circleLeavesCover(lat, lon, radiusMi, covered) {
    var dLat = radiusMi * MI_KM / 111.32, dLon = dLat / Math.max(0.1, Math.cos(lat * Math.PI / 180));
    var pts = [[lat + dLat, lon], [lat - dLat, lon], [lat, lon + dLon], [lat, lon - dLon]];
    return pts.some(function (p) { return !(covered || []).some(function (c) { var b = c.bbox; return p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]; }); });
  }
  // Elevation gain already in the trail index (up/down per segment). Null unless every segment has it.
  function preClimb(ways) {
    var up = 0, down = 0;
    for (var i = 0; i < ways.length; i++) { if (ways[i].up == null || ways[i].down == null) return null; up += ways[i].up; down += ways[i].down; }
    return { up: up, down: down, climbFt: Math.max(up, down) * 3.28084, src: 'index' };
  }
  // Keep at most `max` sample points for a trail by taking every k-th point of each path (ends kept).
  function thinPaths(paths, max) {
    var n = 0; paths.forEach(function (p) { n += p.length; });
    if (n <= max) return paths;
    var k = Math.ceil(n / max);
    return paths.map(function (p) { var o = p.filter(function (_, i) { return i % k === 0; }); if (o[o.length - 1] !== p[p.length - 1]) o.push(p[p.length - 1]); return o; });
  }
  // Climb along the mapped lines. elevs: elevations (m) for the flattened paths, in order.
  // Returns {up, down, climbFt}: climbFt is the larger of total ascent and total descent, so it does not depend on
  // which direction the mapper drew each segment. Uses only changes of 1 m or more between samples.
  function climbFrom(paths, elevs) {
    var i = 0, up = 0, down = 0;
    paths.forEach(function (p) {
      for (var j = 0; j < p.length; j++, i++) {
        if (j === 0) continue;
        var d = elevs[i] - elevs[i - 1];
        if (d >= 1) up += d; else if (d <= -1) down -= d;
      }
    });
    return { up: up, down: down, climbFt: Math.max(up, down) * 3.28084 };
  }
  function chunk(a, n) { var out = []; for (var i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; }

  root.TrailArea = { zipUrl: zipUrl, cleanZip: cleanZip, parseZip: parseZip, distKm: distKm, distMi: distMi, LEVELS: LEVELS, difficultyOf: difficultyOf,
    nearestPlace: nearestPlace, OVERPASS: OVERPASS, overpassQuery: overpassQuery, parseOverpass: parseOverpass, pathLengthM: pathLengthM, slimElement: slimElement, bikeAllowed: bikeAllowed, groupTrails: groupTrails, levelText: levelText,
    weatherCells: weatherCells, openMeteoMultiUrl: openMeteoMultiUrl, parseOpenMeteoMulti: parseOpenMeteoMulti, localNow: localNow, rainSummary: rainSummary,
    nwsStationsUrl: nwsStationsUrl, nwsObsUrl: nwsObsUrl, parseNwsStations: parseNwsStations, gaugeDays: gaugeDays, rideTrails: rideTrails, gaugeHours: gaugeHours, gaugeDaysFromHours: gaugeDaysFromHours, pickGauge: pickGauge, applyGauge: applyGauge, GAUGE_MAX_MI: GAUGE_MAX_MI,
    SDA_URL: SDA_URL, sdaQuery: sdaQuery, sdaBody: sdaBody, parseSda: parseSda,
    terrainPoints: terrainPoints, elevationUrl: elevationUrl, parseElevation: parseElevation, terrainFrom: terrainFrom, hilliness: hilliness,
    evaluate: evaluate, chunk: chunk, samplePath: samplePath, thinPaths: thinPaths, climbFrom: climbFrom, tilesFor: tilesFor, circleLeavesCover: circleLeavesCover };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TrailArea;
})(typeof window !== 'undefined' ? window : globalThis);
