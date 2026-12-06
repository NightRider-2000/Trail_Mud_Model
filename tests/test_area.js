// Node tests for src/area.js against the real responses in tests/fixtures. Run: node tests/test_area.js
const fs = require('fs'), path = require('path'), assert = require('assert');
global.TrailModel = require('../src/model.js');
global.TrailApp = require('../src/app_logic.js');
const T = require('../src/area.js');
const fx = f => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

ok('zip parse', () => {
  const z = T.parseZip(fx('zippopotam_28712.json'));
  assert.strictEqual(z.place, 'Brevard'); assert.strictEqual(z.state, 'NC');
  assert(Math.abs(z.lat - 35.2208) < 1e-6 && Math.abs(z.lon + 82.7404) < 1e-6);
  assert.strictEqual(T.cleanZip(' 28712-1234 '), '28712'); assert.strictEqual(T.cleanZip('2871'), null);
  assert.throws(() => T.parseZip('{}'), /No place/);
});

ok('difficulty mapping', () => {
  assert.deepStrictEqual(T.difficultyOf({ 'mtb:scale:imba': '3' }), { level: 3, src: 'imba' });
  assert.deepStrictEqual(T.difficultyOf({ 'mtb:scale:imba': '2', 'mtb:scale': '3' }), { level: 2, src: 'imba' });
  assert.deepStrictEqual(T.difficultyOf({ 'mtb:scale': '1+' }), { level: 2, src: 'singletrail' });
  assert.deepStrictEqual(T.difficultyOf({ 'mtb:scale': '5' }), { level: 4, src: 'singletrail' });
  assert.deepStrictEqual(T.difficultyOf({}), { level: null, src: null });
});

ok('overpass errors are detected', () => {
  assert.throws(() => T.parseOverpass(fx('overpass_busy_error.html')), /too busy/);
  assert.throws(() => T.parseOverpass(fx('overpass_502.txt')), /502/);
});

const origin = T.parseZip(fx('zippopotam_28712.json'));
const ov = T.parseOverpass(fx('overpass_subset_brevard.json'));
const g = T.groupTrails(ov.elements, origin, 60, {});
const by = name => g.trails.filter(t => t.name === name);
ok('trail grouping and filtering', () => {
  assert.strictEqual(ov.osmBase, '2026-12-05T16:31:35Z');
  assert.strictEqual(by('Three Lakes Trail').length, 0, 'white trail dropped by default');
  assert.strictEqual(by('Sleepy Gap Trail').length, 1, 'bicycle=no footway dropped, path kept');
  assert.strictEqual(by('Sleepy Gap Trail')[0].ways.length, 1);
  assert.strictEqual(by('Homestead Trail')[0].ways.length, 1);
  const ss = by('Sulphur Springs Trail'); assert.strictEqual(ss.length, 1); assert.strictEqual(ss[0].ways.length, 3);
  assert.strictEqual(ss[0].level, 4); assert.strictEqual(ss[0].levelMin, 3); assert.strictEqual(ss[0].src, 'singletrail');
  assert.strictEqual(T.levelText(ss[0]), 'Black to double black');
  assert.strictEqual(by('Big Rock Trail')[0].level, 3);
  assert.strictEqual(g.trails.filter(t => !t.named).length, 0, 'unnamed dropped by default');
  assert(g.dropped.unnamed >= 2 && g.dropped.noBikes === 2 && g.dropped.belowLevel >= 1);
  for (let i = 1; i < g.trails.length; i++) assert(g.trails[i].distMi >= g.trails[i - 1].distMi, 'sorted by distance');
  assert(g.trails.every(t => t.distMi <= 60));
  const near = T.groupTrails(ov.elements, origin, 10, {}); assert(near.trails.length < g.trails.length && near.dropped.outside > 0);
  const all = T.groupTrails(ov.elements, origin, 60, { minLevel: 0, includeUnnamed: true });
  assert(all.trails.some(t => t.name === 'Three Lakes Trail') && all.trails.some(t => !t.named));
});

ok('trail length from geometry (synthetic out geom fixture) and from index len', () => {
  const p = T.parseOverpass(fx('overpass_geom_synthetic.json'));
  assert.strictEqual(p.elements[0].len, 1436); assert.deepStrictEqual(p.elements[0].center, { lat: 35.205, lon: -82.605 });
  assert.strictEqual(p.elements[1].len, 1112); assert.deepStrictEqual(p.elements[1].center, { lat: 35.215, lon: -82.61 });
  assert.strictEqual(p.elements[2].len, null);
  const g2 = T.groupTrails(p.elements, { lat: 35.2, lon: -82.6 }, 60, {});
  const tt = g2.trails.find(t => t.name === 'Test Trail');
  assert.strictEqual(tt.lengthMi.toFixed(3), ((1436 + 1112) / 1609.344).toFixed(3)); assert.strictEqual(tt.lengthPartial, false);
  assert.strictEqual(g2.trails.find(t => t.name === 'No Geometry').lengthMi, null);
  assert.strictEqual(T.slimElement({ type: 'way', id: 9, center: { lat: 1, lon: 2 }, tags: {}, len: 500 }).len, 500);
  const mixed = T.groupTrails([p.elements[0], Object.assign({}, p.elements[2], { center: { lat: 35.206, lon: -82.606 }, tags: { name: 'Test Trail', highway: 'path', 'mtb:scale:imba': '2' } })], { lat: 35.2, lon: -82.6 }, 60, {});
  assert.strictEqual(mixed.trails[0].lengthPartial, true);
});

ok('overpass query', () => {
  const q = T.overpassQuery(35.2208, -82.7404, 60, false);
  assert(q.endsWith('out geom;'));
  assert(q.includes('around:96561,35.22080,-82.74040') && q.includes('mtb:scale:imba') && !q.includes('"bicycle"="designated"'));
  assert(T.overpassQuery(35, -82, 60, true).includes('"bicycle"="designated"'));
});

ok('weather cells and multi-location parse', () => {
  const cells = T.weatherCells(g.trails, 0.1);
  assert(cells.length < g.trails.length && cells.length >= 4);
  assert(g.trails.every(t => cells.some(c => c.key === t.cell)));
  const url = T.openMeteoMultiUrl(cells.slice(0, 2));
  assert(url.includes('latitude=' + cells[0].lat + ',' + cells[1].lat) && url.includes('past_days=7'));
  const locs = T.parseOpenMeteoMulti(fx('openmeteo_two_locations.json'));
  assert.strictEqual(locs.length, 2); assert.strictEqual(locs[1].location_id, 1);
  assert.strictEqual(T.parseOpenMeteoMulti(JSON.stringify(locs[0])).length, 1);
  assert.throws(() => T.parseOpenMeteoMulti('{"error":true,"reason":"Latitude must be in range"}'), /Latitude/);
  const ln = T.localNow(locs[0], Date.parse('2026-12-05T16:30:00Z'));
  assert.deepStrictEqual(ln, { date: '2026-12-05', hour: 11 });
});

ok('real Open-Meteo response has every daily variable (no defaults used)', () => {
  const loc = T.parseOpenMeteoMulti(fx('openmeteo_two_locations.json'))[0];
  const p = TrailApp.parseOpenMeteo(JSON.stringify(loc), '2026-12-05', 11, { back: 7, span: 14 });
  assert.deepStrictEqual(p.defaults, []);
  assert.strictEqual(p.days.length, 14); assert.strictEqual(p.nowDay, 7); assert.strictEqual(p.startDate, '2026-11-28');
  assert.strictEqual(p.days[6].rain, 1.36); assert.strictEqual(p.days[6].rh, 10);
  const r = T.rainSummary(p.days, p.nowDay);
  assert.strictEqual(r.past2, 1.36); assert.strictEqual(r.next2, 1.59);
  const old = TrailApp.parseOpenMeteo(JSON.stringify(loc), '2026-12-05', 11); // default window unchanged
  assert.strictEqual(old.days.length, 8); assert.strictEqual(old.nowDay, 1); // yesterday + today + 6 forecast days left in this response
});

ok('soil survey parse', () => {
  const s = T.parseSda(fx('sda_three_points.json'));
  assert.strictEqual(s.a.compname, 'Ashe'); assert.strictEqual(s.a.tex, 'sandy loam'); assert.strictEqual(s.a.preset, 'dupont');
  assert.strictEqual(s.b.tex, 'sandy loam'); assert.strictEqual(s.c.clay, 18.5);
  assert.deepStrictEqual(T.parseSda('{}'), {});
  const q = T.sdaQuery([{ id: 'p0', lat: 35.2, lon: -82.6 }]);
  assert(q.includes("point(-82.60000 35.20000)"));
  assert.throws(() => T.sdaQuery([{ id: "x' OR 1=1", lat: 1, lon: 1 }]));
  const sg = TrailApp.parseSoilGrids(fx('soilgrids_dupont.json'));
  assert.strictEqual(sg.tex, 'sandy clay loam'); // the expected disagreement with the survey
});

ok('terrain from elevation', () => {
  const e = T.parseElevation(fx('elevation_dupont_cross.json'));
  const t = T.terrainFrom(e, 100);
  assert(Math.abs(t.slopePct - 12.18) < 0.05, t.slopePct);
  assert(Math.abs(t.facingDeg - 70.8) < 0.5, t.facingDeg);
  assert.strictEqual(t.facing, 'east'); assert.strictEqual(t.aspect, 'ew');
  assert.strictEqual(T.terrainFrom([100, 100, 100, 130, 100]).aspect, 'north');
  assert.strictEqual(T.terrainFrom([100, 130, 100, 70, 100]).aspect, 'south');
  assert.strictEqual(T.terrainFrom([100, 100, 100, 100, 100]).aspect, 'flat');
  assert.strictEqual(T.terrainPoints(35.2, -82.6, 100).length, 5);
});

ok('evaluate one trail end to end', () => {
  const loc = T.parseOpenMeteoMulti(fx('openmeteo_two_locations.json'))[0];
  const soil = T.parseSda(fx('sda_three_points.json')).a;
  const terr = T.terrainFrom(T.parseElevation(fx('elevation_dupont_cross.json')));
  const tr = by('Ridgeline Trail')[0];
  const r = T.evaluate(tr, loc, soil, terr, { nowMs: Date.parse('2026-12-05T16:30:00Z') });
  assert.strictEqual(r.st.soil, 'dupont'); assert.strictEqual(r.st.aspect, 'ew'); assert.strictEqual(r.cfg.slope.toFixed(1), '6.9');
  assert(['ok', 'warn', 'bad', 'frozen'].includes(r.v.level));
  console.log('   Ridgeline on 12/5 11 AM:', r.v.head, '| model ok:', r.v.okLabel, '| plan:', r.v.planLabel, '| rain past 2 days', r.rain.past2, 'in');
  const noSoil = T.evaluate(tr, loc, null, null, { nowMs: Date.parse('2026-12-05T16:30:00Z') });
  assert.strictEqual(noSoil.st.soil, 'loam'); assert.strictEqual(noSoil.st.soilFrom, 'assumed'); assert.strictEqual(noSoil.cfg.slope, 12);
});
ok('nearest town', () => {
  const pl = [{ name: 'Brevard', st: 'NC', kind: 'town', lat: 35.2334, lon: -82.7343 }, { name: 'Pickens', st: null, kind: 'city', lat: 34.8834, lon: -82.7071 }];
  assert.strictEqual(T.nearestPlace(35.24, -82.76, pl, 'SC').label, 'Brevard, NC');
  const p2 = T.nearestPlace(34.9, -82.7, pl, 'SC'); assert.strictEqual(p2.label, 'Pickens, SC'); assert.strictEqual(p2.stAssumed, true);
  assert.strictEqual(T.nearestPlace(40, -100, pl, 'SC'), null);
  const ov = T.parseOverpass(JSON.stringify({ elements: [{ type: 'node', id: 1, lat: 35.23, lon: -82.73, tags: { place: 'town', name: 'Brevard', 'addr:state': 'NC' } },
    { type: 'way', id: 2, center: { lat: 35.2, lon: -82.6 }, tags: { highway: 'path', name: 'X', 'mtb:scale:imba': '2' } }] }));
  assert.strictEqual(ov.places.length, 1); assert.strictEqual(ov.places[0].st, 'NC'); assert.strictEqual(ov.elements.length, 1);
  assert(T.overpassQuery(35, -82, 60, false).includes('node["place"~"^(city|town|village)$"]["name"](around:111561'));
});
ok('sample points and elevation gain', () => {
  const p = T.samplePath([{ lat: 35.2, lon: -82.6 }, { lat: 35.21, lon: -82.61 }], 100);
  assert.strictEqual(p.length, 16); assert.deepStrictEqual(p[15], [35.21, -82.61]);
  const { sample } = require('../scripts/build_trail_index.js');
  assert.deepStrictEqual(sample([[-82.6, 35.2], [-82.61, 35.21]], 100), p, 'index builder and page sample the same points');
  // up 10, down 5; second path down 10. Descent total 15 > ascent 10, so gain is 15 m whichever way it was drawn.
  const c = T.climbFrom([[[0, 0], [0, 0], [0, 0]], [[0, 0], [0, 0]]], [100, 110, 105, 200, 190]);
  assert.deepStrictEqual([c.up, c.down], [10, 15]); assert.strictEqual(c.climbFt.toFixed(1), '49.2');
  assert.strictEqual(T.climbFrom([[[0, 0], [0, 0]]], [100, 100.5]).up, 0, 'changes under 1 m ignored');
  const thin = T.thinPaths([Array.from({ length: 150 }, (_, i) => [i, 0])], 100);
  assert(thin[0].length <= 100 && thin[0][thin[0].length - 1][0] === 149);
  const g = T.groupTrails(T.parseOverpass(fx('overpass_geom_synthetic.json')).elements, { lat: 35.2, lon: -82.6 }, 60, {});
  assert.strictEqual(g.trails.find(t => t.name === 'Test Trail').paths.length, 2);
});
ok('measured rain from airport gauges', () => {
  // Real KGMU reports for 2026-12-04 (Eastern time). Hourly rain groups P0007 P0016 P0018 P0001 and P0014 (21:53 local).
  // The 6-hour group 60042 at 23:53Z (0.42 in, 18Z to 00Z) matches the first four.
  const f = JSON.parse(fx('nws_obs_kgmu_2026-12-04.json')).features;
  const d = T.gaugeDays(f, -18000)['2026-12-04'];
  assert.strictEqual(d.rain, 0.56);
  assert.strictEqual(d.hours, 21, 'one hour with the gauge out (PNO) and two hours without a routine report are not counted');
  assert.deepStrictEqual([d.wet, d.first], [5, 14]);
  const st = T.parseNwsStations(fx('nws_stations_brevard.json'));
  assert.strictEqual(st.length, 6); assert.deepStrictEqual([st[3].id, +st[3].lat.toFixed(2)], ['KGMU', 34.85]);
  assert.throws(() => T.nwsObsUrl('K GMU', 'x'), /bad station/);
  // Gauge rain replaces model rain on measured past days only.
  const days = [0, 1, 2].map(() => ({ rain: 0.14, rs: 10, rh: 3 }));
  const p = { startDate: '2026-12-03', days, nowDay: 2 };
  const g = T.pickGauge(34.85, -82.4, [{ id: 'KGMU', name: 'x', lat: 34.85, lon: -82.35, days: { '2026-12-04': d, '2026-12-05': { rain: 0.06, hours: 5, wet: 1, first: 3 }, '2026-12-03': { rain: 0, hours: 10, wet: 0, first: null } } }]);
  assert(g && g.distMi < 3);
  const u = T.applyGauge(p, g);
  assert.deepStrictEqual(days.map(x => x.rain), [0.14, 0.56, 0.14], 'Dec 3 has too few gauge hours; today keeps the larger model value');
  assert.deepStrictEqual([days[1].rs, days[1].rh], [14, 5]);
  assert.deepStrictEqual([u.days, u.model, u.modelPast2], [1, 1, 0.28]);
  assert.strictEqual(T.pickGauge(36, -82.35, [g]), null, 'no gauge within 25 miles');
  // A day with 12 to 19 reported hours keeps the model value when the model is wetter (missing hours may hide rain).
  const d2 = [{ rain: 0.3, rs: 10, rh: 3 }, { rain: 0, rs: 0, rh: 1 }];
  const u2 = T.applyGauge({ startDate: '2026-12-01', days: d2, nowDay: 1 }, { id: 'X', distMi: 1, days: { '2026-12-01': { rain: 0.1, hours: 15, wet: 1, first: 5 } } });
  assert.deepStrictEqual([d2[0].rain, u2.days, u2.partial], [0.3, 1, 1]);
  const d3 = [{ rain: 0.05, rs: 10, rh: 3 }, { rain: 0, rs: 0, rh: 1 }];
  T.applyGauge({ startDate: '2026-12-01', days: d3, nowDay: 1 }, { id: 'X', distMi: 1, days: { '2026-12-01': { rain: 0.4, hours: 15, wet: 2, first: 5 } } });
  assert.strictEqual(d3[0].rain, 0.4);
});
ok('your ride areas become trail entries', () => {
  const a = [{ name: 'Loop', rating: '3', lat: 35.2, lon: -82.7, rides: 2, typicalMi: 3, track: Array.from({ length: 200 }, (_, i) => [35.2 + i * 1e-4, -82.7]) },
    { name: 'Far', lat: 40, lon: -80 }, { name: 'Bad' }];
  const t = T.rideTrails(a, { lat: 35.2, lon: -82.6 }, 60);
  assert.strictEqual(t.length, 1);
  assert.deepStrictEqual([t[0].src, t[0].level, t[0].lengthMi, t[0].ways.length], ['mine', 3, 3, 0]);
  assert(t[0].paths[0].length <= 100, 'elevation service takes at most 100 points per call');
  assert.strictEqual(T.rideTrails([{ lat: 35.2, lon: -82.7, rating: null }], { lat: 35.2, lon: -82.6 }, 60)[0].level, null);
});
console.log(n, 'tests passed');
