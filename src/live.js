/* Network side (global TrailLive): plain fetch() calls with timeouts, a small localStorage cache,
   Overpass server fallback, and the zip code -> trails -> weather/soil/terrain -> verdict pipeline.
   No custom headers anywhere, so every request stays a "simple" cross-origin request. */
(function (root) {
  'use strict';
  var T = root.TrailArea, A = root.TrailApp;
  var HOUR = 3600e3, DAY = 24 * HOUR;
  var TTL = { zip: 30 * DAY, trails: DAY, soil: 30 * DAY, terrain: 90 * DAY, weather: HOUR, soilgrids: 30 * DAY };

  // ---- cache ----
  var mem = {};
  function store() { try { return root.localStorage || null; } catch (e) { return null; } }
  function cacheGet(key, ttl) {
    var hit = mem[key];
    if (!hit) { var ls = store(); if (ls) { try { hit = JSON.parse(ls.getItem('twm:' + key) || 'null'); } catch (e) { hit = null; } } }
    if (hit && Date.now() - hit.t < ttl) return hit;
    return null;
  }
  function cacheSet(key, v) {
    var rec = { t: Date.now(), v: v }; mem[key] = rec;
    var ls = store(); if (!ls) return;
    try { ls.setItem('twm:' + key, JSON.stringify(rec)); }
    catch (e) { try { Object.keys(ls).forEach(function (k) { if (k.indexOf('twm:') === 0) ls.removeItem(k); }); ls.setItem('twm:' + key, JSON.stringify(rec)); } catch (e2) { /* cache is optional */ } }
  }
  function clearCache() { mem = {}; var ls = store(); if (ls) Object.keys(ls).forEach(function (k) { if (k.indexOf('twm:') === 0) ls.removeItem(k); }); }

  // ---- fetch with timeout ----
  function fetchText(url, opts, ms) {
    opts = opts || {};
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, ms || 10000) : null;
    var o = { method: opts.method || 'GET' };
    if (opts.body) o.body = opts.body;
    if (ctl) o.signal = ctl.signal;
    return fetch(url, o).then(function (r) {
      return r.text().then(function (t) { if (timer) clearTimeout(timer); return { ok: r.ok, status: r.status, text: t }; });
    }, function (e) {
      if (timer) clearTimeout(timer);
      var why = e && e.name === 'AbortError' ? 'no answer within ' + Math.round((ms || 10000) / 1000) + ' s' : 'could not connect (network error or the service refused this page)';
      throw new Error(why);
    });
  }
  // One retry for a timeout or network error (Open-Meteo answered single points in 5 s at times on 2026-12-05).
  function fetchRetry(url, opts, ms) { return fetchText(url, opts, ms).catch(function () { return fetchText(url, opts, ms); }); }
  function host(u) { var m = String(u).match(/^https?:\/\/([^\/]+)/); return m ? m[1] : u; }
  function errText(r) {
    try { var o = JSON.parse(r.text); if (o && o.reason) return o.reason; } catch (e) { /* not JSON */ }
    return 'HTTP ' + r.status;
  }

  // ---- individual sources ----
  function zip(code) {
    var z = T.cleanZip(code);
    if (!z) return Promise.reject(new Error('Enter a 5-digit US zip code.'));
    var c = cacheGet('zip:' + z, TTL.zip); if (c) return Promise.resolve(Object.assign({ cached: c.t }, c.v));
    return fetchText(T.zipUrl(z), null, 10000).then(function (r) {
      if (r.status === 404) throw new Error('Zip code ' + z + ' was not found.');
      if (!r.ok) throw new Error('Zip code lookup failed: ' + errText(r));
      var v = T.parseZip(r.text); cacheSet('zip:' + z, v); return v;
    });
  }

  // Trail index built weekly by .github/workflows/trail-index.yml. The page is dist/index.html and the index is
  // data/trails/ at the repository root, so the path goes up one folder. Needs a web server (GitHub Pages or
  // start.command); a page opened as a plain file cannot read other files.
  // Used first when the search point is inside a covered state; otherwise, or if it cannot be read, live Overpass.
  var INDEX_BASE = '../data/trails/';
  function indexTrails(lat, lon, radiusMi) {
    return fetchText(INDEX_BASE + 'index.json', null, 10000).then(function (r) {
      if (!r.ok) throw new Error('no trail index (HTTP ' + r.status + ')');
      var ix = JSON.parse(r.text);
      var inside = (ix.covered || []).filter(function (c) { var b = c.bbox; return lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3]; });
      if (!inside.length) throw new Error('this zip code is outside the states in the trail index');
      var need = T.tilesFor(lat, lon, radiusMi + 15).filter(function (k) { return ix.tiles && (k in ix.tiles); });
      return Promise.all(need.map(function (k) {
        return fetchText(INDEX_BASE + k + '.json', null, 15000).then(function (t) { if (!t.ok) throw new Error('tile ' + k + ' HTTP ' + t.status); return JSON.parse(t.text); });
      })).then(function (parts) {
        var els = [], places = [];
        parts.forEach(function (p) { els = els.concat((p.elements || []).map(T.slimElement)); places = places.concat(p.places || []); });
        var edge = T.circleLeavesCover(lat, lon, radiusMi, ix.covered);
        return { elements: els, places: places, osmBase: null, server: 'trail index built ' + ix.built.slice(0, 10) + ' from Geofabrik extracts (' + ix.covered.map(function (c) { return c.name; }).join(', ') + ')', edge: edge };
      });
    });
  }

  // Tries each Overpass server in turn; a busy server often answers 200 with an HTML error page.
  function trails(lat, lon, radiusMi, includeUnrated, onTry, opts) {
    opts = opts || {};
    if (!opts.liveOnly) {
      if (onTry) onTry('trail index', 0);
      return indexTrails(lat, lon, radiusMi).catch(function (e) {
        if (onTry) onTry('live OpenStreetMap servers; trail index not used: ' + e.message, 0);
        return trails(lat, lon, radiusMi, includeUnrated, onTry, { liveOnly: true });
      });
    }
    var q = T.overpassQuery(lat, lon, radiusMi, includeUnrated);
    var key = 'ov:' + q;
    var c = cacheGet(key, TTL.trails); if (c) return Promise.resolve(Object.assign({ cached: c.t }, c.v));
    var servers = T.OVERPASS.slice(), errors = [];
    function attempt(i, round) {
      if (i >= servers.length) {
        if (round === 0) return new Promise(function (res) { setTimeout(res, 4000); }).then(function () { return attempt(0, 1); });
        throw new Error('Every OpenStreetMap trail server failed. ' + errors.join('; '));
      }
      if (onTry) onTry(host(servers[i]), round);
      var body = typeof URLSearchParams !== 'undefined' ? new URLSearchParams({ data: q }) : 'data=' + encodeURIComponent(q);
      return fetchText(servers[i], { method: 'POST', body: body }, 60000).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        var p = T.parseOverpass(r.text);
        var v = { elements: p.elements, places: p.places, osmBase: p.osmBase, server: host(servers[i]) };
        cacheSet(key, v); return v;
      }).catch(function (e) { errors.push(host(servers[i]) + ': ' + e.message); return attempt(i + 1, round); });
    }
    return attempt(0, 0);
  }

  // points: [{lat, lon}] -> array of Open-Meteo location objects, same order. Batches of 50 locations.
  function weather(points) {
    var batches = T.chunk(points, 50);
    return batches.reduce(function (pr, b) {
      return pr.then(function (acc) {
        var url = T.openMeteoMultiUrl(b, 7, 7), c = cacheGet('om:' + url, TTL.weather);
        if (c) return acc.concat(c.v.map(function (x) { x._fetched = c.t; return x; }));
        return fetchRetry(url, null, 30000).then(function (r) {
          if (!r.ok) throw new Error('Open-Meteo: ' + errText(r));
          var locs = T.parseOpenMeteoMulti(r.text), t = Date.now();
          cacheSet('om:' + url, locs); return acc.concat(locs.map(function (x) { x._fetched = t; return x; }));
        });
      });
    }, Promise.resolve([]));
  }

  // Measured rain: nearest National Weather Service airport stations to each weather area.
  // Returns [{id, name, lat, lon, hours}] for stations that answered; hours as from TrailArea.gaugeHours.
  function gauges(origin, radiusMi, cells) {
    var NWS = 'https://api.weather.gov/';
    var key = 'nwsst:' + origin.lat.toFixed(2) + ',' + origin.lon.toFixed(2), c = cacheGet(key, 30 * DAY);
    var list = c ? Promise.resolve(c.v) : fetchText(T.nwsStationsUrl(origin.lat, origin.lon), null, 15000).then(function (r) {
      if (!r.ok) throw new Error('weather.gov stations: ' + errText(r));
      var v = T.parseNwsStations(r.text); cacheSet(key, v); return v;
    });
    var start = new Date(Date.now() - 9 * DAY).toISOString().slice(0, 13) + ':00:00Z';
    function obs(st) {
      var k = 'nwsobs:' + st.id, c2 = cacheGet(k, HOUR);
      if (c2) return Promise.resolve(c2.v);
      var feats = [];
      function page(url, n) {
        return fetchRetry(url, null, 20000).then(function (r) {
          if (!r.ok) throw new Error(st.id + ' ' + errText(r));
          var o = JSON.parse(r.text), f = o.features || [];
          feats = feats.concat(f);
          var next = o.pagination && o.pagination.next, oldest = f.length ? Date.parse(f[f.length - 1].properties.timestamp) : 0;
          if (next && next.indexOf(NWS) === 0 && f.length && oldest > Date.parse(start) && n < 6) return page(next, n + 1);
        });
      }
      return page(T.nwsObsUrl(st.id, start), 1).then(function () { var h = T.gaugeHours(feats); cacheSet(k, h); return h; });
    }
    return list.then(function (stations) {
      var near = stations.filter(function (s) { return T.distMi(origin.lat, origin.lon, s.lat, s.lon) <= radiusMi + T.GAUGE_MAX_MI; });
      var pick = {};
      cells.forEach(function (cell) {
        near.map(function (s) { return { s: s, d: T.distMi(cell.lat, cell.lon, s.lat, s.lon) }; })
          .filter(function (x) { return x.d <= T.GAUGE_MAX_MI; }).sort(function (a, b) { return a.d - b.d; })
          .slice(0, 2).forEach(function (x) { pick[x.s.id] = x.s; });
      });
      var want = Object.keys(pick).map(function (k) { return pick[k]; })
        .sort(function (a, b) { return T.distMi(origin.lat, origin.lon, a.lat, a.lon) - T.distMi(origin.lat, origin.lon, b.lat, b.lon); }).slice(0, 20);
      var out = [], failed = [];
      var queue = want.slice();
      function worker() {
        var st = queue.shift(); if (!st) return Promise.resolve();
        return obs(st).then(function (h) { out.push({ id: st.id, name: st.name, lat: st.lat, lon: st.lon, hours: h }); },
          function () { failed.push(st.id); }).then(worker);
      }
      return Promise.all([worker(), worker(), worker(), worker()]).then(function () { return { stations: out, failed: failed, tried: want.length }; });
    });
  }

  // points: [{id, lat, lon}] -> {id: soil}. Batches of 40 points per query. Per-point cache.
  function soil(points) {
    var out = {}, need = [];
    points.forEach(function (p) {
      var c = cacheGet('sda:' + p.lat.toFixed(4) + ',' + p.lon.toFixed(4), TTL.soil);
      if (c) out[p.id] = c.v; else need.push(p);
    });
    return T.chunk(need, 40).reduce(function (pr, b) {
      return pr.then(function () {
        var q = b.map(function (p, i) { return { id: 'p' + i, lat: p.lat, lon: p.lon }; });
        var body = typeof URLSearchParams !== 'undefined' ? new URLSearchParams({ query: T.sdaQuery(q), format: 'JSON+COLUMNNAME' }) : T.sdaBody(q);
        return fetchText(T.SDA_URL, { method: 'POST', body: body }, 30000).then(function (r) {
          if (!r.ok) throw new Error('Soil survey: ' + errText(r));
          var s = T.parseSda(r.text);
          b.forEach(function (p, i) {
            var v = s['p' + i] || null;
            out[p.id] = v; cacheSet('sda:' + p.lat.toFixed(4) + ',' + p.lon.toFixed(4), v);
          });
        });
      });
    }, Promise.resolve()).then(function () { return out; });
  }

  // points: [{id, lat, lon}] -> {id: terrain}. 5 elevations per point, 20 points (100 values) per call.
  function terrain(points) {
    var out = {}, need = [];
    points.forEach(function (p) {
      var c = cacheGet('el:' + p.lat.toFixed(4) + ',' + p.lon.toFixed(4), TTL.terrain);
      if (c) out[p.id] = c.v; else need.push(p);
    });
    return T.chunk(need, 20).reduce(function (pr, b) {
      return pr.then(function () {
        var pts = []; b.forEach(function (p) { pts = pts.concat(T.terrainPoints(p.lat, p.lon, 100)); });
        return fetchRetry(T.elevationUrl(pts), null, 30000).then(function (r) {
          if (!r.ok) throw new Error('Elevation: ' + errText(r));
          var e = T.parseElevation(r.text);
          b.forEach(function (p, i) {
            var v = T.terrainFrom(e.slice(i * 5, i * 5 + 5), 100);
            out[p.id] = v; cacheSet('el:' + p.lat.toFixed(4) + ',' + p.lon.toFixed(4), v);
          });
        });
      });
    }, Promise.resolve()).then(function () { return out; });
  }

  // Elevation gain per trail from the sample points along its mapped lines. 100 elevations per call.
  // trails: [{id, paths}] -> {id: {up, down, climbFt}}. Trails without paths are skipped.
  // Open-Meteo limits calls per minute (a call with many coordinates counts as several), so calls are spaced
  // 1 s apart and a "limit exceeded" answer waits a minute and retries, up to twice. onPart(out) is called after
  // each call so the table can fill in as results arrive.
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function climb(trails, onPart) {
    var out = {}, jobs = [];
    trails.forEach(function (t) {
      if (!t.paths || !t.paths.length) return;
      var key = 'cl:' + t.paths.map(function (p) { return p[0].join(',') + ':' + p.length; }).join('|');
      var c = cacheGet(key, TTL.terrain);
      if (c) { out[t.id] = c.v; return; }
      var flat = []; t.paths.forEach(function (p) { flat = flat.concat(p); });
      jobs.push({ t: t, key: key, flat: flat });
    });
    // Pack whole trails into calls of up to 100 points.
    var calls = [], cur = [], n = 0;
    jobs.forEach(function (j) { if (n + j.flat.length > 100 && cur.length) { calls.push(cur); cur = []; n = 0; } cur.push(j); n += j.flat.length; });
    if (cur.length) calls.push(cur);
    return calls.reduce(function (pr, call) {
      return pr.then(function () {
        var pts = []; call.forEach(function (j) { pts = pts.concat(j.flat); });
        var tries = 0;
        var go = function () {
          return fetchRetry(T.elevationUrl(pts), null, 30000).then(function (r) {
            if (!r.ok) {
              var why = errText(r);
              if ((r.status === 429 || /limit/i.test(why)) && tries++ < 2) { if (onPart) onPart(out, 'waiting'); return sleep(api.retryMs).then(go); }
              throw new Error('Elevation: ' + why);
            }
            var e = T.parseElevation(r.text), i = 0;
            call.forEach(function (j) { var v = T.climbFrom(j.t.paths, e.slice(i, i + j.flat.length)); i += j.flat.length; out[j.t.id] = v; cacheSet(j.key, v); });
            if (onPart) onPart(out);
          });
        };
        return go().then(function () { return sleep(api.gapMs); });
      });
    }, Promise.resolve()).then(function () { return out; });
  }

  function soilGrids(lat, lon) {
    var url = A.soilGridsUrl(lat, lon), c = cacheGet('sg:' + url, TTL.soilgrids);
    if (c) return Promise.resolve(c.v);
    return fetchText(url, null, 20000).then(function (r) {
      if (!r.ok) throw new Error('SoilGrids: ' + errText(r));
      var v = A.parseSoilGrids(r.text); cacheSet('sg:' + url, v); return v;
    });
  }

  // Single location weather for the detail view; returns {text, fetched}.
  function weatherOne(lat, lon) {
    var url = A.openMeteoUrl(lat, lon, 7, 7), c = cacheGet('om1:' + url, TTL.weather);
    if (c) return Promise.resolve({ text: c.v, fetched: c.t });
    return fetchText(url, null, 10000).then(function (r) {
      if (!r.ok) throw new Error('Open-Meteo: ' + errText(r));
      JSON.parse(r.text); cacheSet('om1:' + url, r.text); return { text: r.text, fetched: Date.now() };
    });
  }

  // Your ride areas, if data/my_rides.json exists next to the trail index (it is not in Git). null when absent.
  var MY_RIDES = '../data/my_rides.json';
  function myRides() {
    return fetchText(MY_RIDES, null, 5000).then(function (r) {
      if (!r.ok) return null;
      var o = JSON.parse(r.text); return Array.isArray(o.areas) ? o.areas : null;
    }).catch(function () { return null; });
  }

  // ---- full pipeline ----
  // opts: {zip, radiusMi, minLevel, includeUnrated, includeUnnamed, canopy, maxTrails}
  // onStep(stepKey, state, text) is called as each source starts, succeeds or fails.
  function findTrails(opts, onStep) {
    onStep = onStep || function () {};
    var res = { opts: opts, steps: {} };
    var step = function (k, s, t) { res.steps[k] = { state: s, text: t }; onStep(k, s, t); };
    step('zip', 'run', 'Looking up zip code ' + opts.zip + '…');
    // Your rides only: every area in data/my_rides.json; town names from the trail index tiles under each ride.
    function mineOnly(z) {
      step('mine', 'run', 'Reading your rides (data/my_rides.json)…');
      return myRides().then(function (a) {
        res.myRides = a;
        if (!a || !a.length) throw new Error('No recorded rides found. Start the page with start.command so it can read data/my_rides.json from your MTB_DAQ recordings.');
        opts.radiusMi = 100000;
        step('mine', 'ok', a.length + ' ride areas from your MTB_DAQ recordings (data/my_rides.json).');
        var seen = {}, jobs = [];
        a.forEach(function (r) {
          if (typeof r.lat !== 'number') return;
          var k = Math.floor(r.lat) + '_' + Math.floor(r.lon);
          if (!seen[k]) { seen[k] = 1; jobs.push(indexTrails(r.lat, r.lon, 1).then(function (x) { return x.places; }, function () { return []; })); }
        });
        return Promise.all(jobs).then(function (ps) { var pl = []; ps.forEach(function (p) { pl = pl.concat(p); }); return { mine: true, elements: [], places: pl }; });
      });
    }
    return zip(opts.zip).then(function (z) {
      res.origin = z;
      step('zip', 'ok', z.place + ', ' + z.state + ' (' + z.lat.toFixed(3) + ', ' + z.lon.toFixed(3) + ') from Zippopotam.us');
      if (opts.mineOnly) return mineOnly(z);
      step('trails', 'run', 'Asking OpenStreetMap for trails within ' + opts.radiusMi + ' miles. This can take 10 to 60 seconds…');
      var pm = myRides().then(function (a) { res.myRides = a; });
      return pm.then(function () { return trails(z.lat, z.lon, opts.radiusMi, opts.includeUnrated, function (h, round) {
        step('trails', 'run', 'Getting OpenStreetMap trails within ' + opts.radiusMi + ' miles (' + h + (round ? ', second try' : '') + ')…');
      }, { liveOnly: opts.liveOnly }); });
    }).then(function (ov) {
      var g = ov.mine ? { trails: [], dropped: {} } : T.groupTrails(ov.elements, res.origin, opts.radiusMi, opts);
      var mine = T.rideTrails(res.myRides, res.origin, opts.radiusMi);
      if (res.myRides && !ov.mine) step('mine', 'ok', mine.length + ' of your ' + res.myRides.length + ' ride areas are within ' + opts.radiusMi + ' miles (from data/my_rides.json, made from your MTB_DAQ recordings).');
      var osmN = g.trails.length; g.trails = mine.concat(g.trails);
      g.trails.forEach(function (t) { t.town = T.nearestPlace(t.lat, t.lon, ov.places, res.origin.state); });
      res.townSource = ov.places && ov.places.length ? 'ok' : 'none';
      res.dropped = g.dropped; res.totalFound = g.trails.length; res.osmBase = ov.osmBase;
      var max = opts.maxTrails || 300;
      res.trails = g.trails.slice(0, max); res.capped = g.trails.length > max;
      if (!ov.mine) step('trails', res.trails.length ? 'ok' : 'warn', osmN + ' trails from OpenStreetMap' + (ov.server ? ' (' + ov.server + ')' : '') +
        (ov.osmBase ? ', map data as of ' + ov.osmBase.replace('T', ' ').replace('Z', ' UTC') : '') + (ov.cached ? ', saved copy from ' + new Date(ov.cached).toLocaleString() : '') +
        (res.capped ? '. Showing the nearest ' + max + '.' : '.') + (ov.edge ? ' Part of the search circle is outside the indexed states, so trails there are missing.' : ''));
      if (!res.trails.length) return res;
      var cells = T.weatherCells(res.trails, 0.1);
      res.cells = cells;
      var pts = res.trails.map(function (t) { return { id: t.id, lat: t.lat, lon: t.lon }; });
      step('weather', 'run', 'Getting past 7 days and next 7 days of weather for ' + cells.length + ' areas from Open-Meteo…');
      step('rain', 'run', 'Getting measured rain for the past 7 days from National Weather Service airport gauges…');
      var pg = gauges(res.origin, opts.radiusMi, cells).then(function (g) {
        res.gauges = g.stations;
        var n = g.stations.filter(function (x) { return Object.keys(x.hours).length; }).length;
        step('rain', n ? 'ok' : 'warn', n ? n + ' National Weather Service airport gauges (within ' + T.GAUGE_MAX_MI + ' miles of a trail) give measured rain for past days' +
          (g.failed.length ? '; ' + g.failed.length + ' did not answer' : '') + '. Trails with no gauge nearby use the weather model.' :
          'No airport gauge answered. Past rain is the weather model estimate, which can miss real rain.');
      }, function (e) { res.gauges = []; step('rain', 'warn', 'Rain gauges failed (' + e.message + '). Past rain is the weather model estimate, which can miss real rain.'); });
      step('soil', 'run', 'Looking up the USDA soil survey at ' + pts.length + ' trail points…');
      var needTer = res.trails.filter(function (t) { return !t.terrain; }).map(function (t) { return { id: t.id, lat: t.lat, lon: t.lon }; });
      step('terrain', 'run', 'Getting elevation around ' + needTer.length + ' trail points…');
      var pw = weather(cells).then(function (locs) {
        var byCell = {}; cells.forEach(function (c, i) { byCell[c.key] = locs[i]; });
        res.wx = byCell;
        var f = locs.length ? Math.min.apply(null, locs.map(function (l) { return l._fetched; })) : Date.now();
        step('weather', 'ok', cells.length + ' weather areas from Open-Meteo, fetched ' + new Date(f).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '.');
      }, function (e) { step('weather', 'err', 'Weather failed: ' + e.message); throw e; });
      var ps = soil(pts).then(function (s) {
        res.soil = s; var n = Object.keys(s).filter(function (k) { return s[k]; }).length;
        step('soil', n ? 'ok' : 'warn', 'USDA soil survey texture for ' + n + ' of ' + pts.length + ' trails' + (n < pts.length ? '; the rest use an assumed loam' : '') + '.');
      }, function (e) { res.soil = {}; step('soil', 'warn', 'Soil survey failed (' + e.message + '). All trails use an assumed loam.'); });
      var pre = res.trails.length - needTer.length;
      var pt = terrain(needTer).then(function (t) {
        res.terrain = t;
        res.trails.forEach(function (x) { if (x.terrain) res.terrain[x.id] = x.terrain; });
        step('terrain', 'ok', 'Slope and facing direction for ' + Object.keys(res.terrain).length + ' trails (' + (pre ? pre + ' from the trail index' + (needTer.length ? ', ' : '') : '') + (needTer.length ? needTer.length + ' from the Open-Meteo elevation service' : '') + '; Copernicus 90 m elevation model).');
      }, function (e) { res.terrain = {}; res.trails.forEach(function (x) { if (x.terrain) res.terrain[x.id] = x.terrain; }); step('terrain', 'warn', 'Elevation failed (' + e.message + '). Trails are treated as flat.'); });
      return Promise.all([pw, ps, pt, pg]).then(function () {
        var off = null; Object.keys(res.wx).some(function (k) { off = res.wx[k].utc_offset_seconds; return off != null; });
        var gs = (res.gauges || []).map(function (g) { return { id: g.id, name: g.name, lat: g.lat, lon: g.lon, days: T.gaugeDaysFromHours(g.hours, off || 0) }; });
        res.trails.forEach(function (t) {
          var wx = res.wx[t.cell];
          if (!wx) { t.err = 'No weather for this area'; return; }
          try { t.run = T.evaluate(t, wx, res.soil[t.id], res.terrain[t.id], { canopy: opts.canopy, gauges: gs }); t.soil = res.soil[t.id]; t.terrain = res.terrain[t.id]; }
          catch (e) { t.err = e.message; }
        });
        return res;
      });
    }).catch(function (e) {
      Object.keys(res.steps).forEach(function (k) { if (res.steps[k].state === 'run') step(k, 'err', (k === 'trails' ? '' : '') + e.message); });
      res.error = e; return res;
    });
  }

  var api = root.TrailLive = { retryMs: 61000, gapMs: 1000, fetchText: fetchText, zip: zip, trails: trails, weather: weather, gauges: gauges, myRides: myRides, soil: soil, terrain: terrain, soilGrids: soilGrids,
    weatherOne: weatherOne, findTrails: findTrails, climb: climb, clearCache: clearCache, TTL: TTL };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TrailLive;
})(typeof window !== 'undefined' ? window : globalThis);
