// Browser tests (Playwright, Node). Every network call is intercepted and answered from tests/fixtures,
// so this tests the page wiring, not the live services. Run: node build.js && node tests/browser_test.js
// Uses require('playwright'); install with `npm i playwright` if it is not already available.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), assert = require('assert');
const FX = f => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
const PAGE = 'file://' + path.join(__dirname, '..', 'dist', 'index.html');
const json = (r, body) => r.fulfill({ status: 200, body, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } });

// mode: 'ok' answers everything from fixtures; 'fail' fails every service; 'busy' makes the first Overpass server answer with its HTML error page.
function router(mode, log) {
  return r => {
    const u = r.request().url();
    if (u.startsWith('file:')) return r.continue();
    log.push(u.split('?')[0]);
    if (mode === 'fail') return r.fulfill({ status: 503, body: '{"error":true,"reason":"Test outage"}', contentType: 'application/json' });
    if (u.includes('zippopotam')) return json(r, FX('zippopotam_28712.json'));
    if (u.includes('interpreter')) {
      if (mode === 'busy' && u.includes('overpass-api.de')) return r.fulfill({ status: 200, body: FX('overpass_busy_error.html'), contentType: 'text/html' });
      return json(r, FX('overpass_subset_brevard.json'));
    }
    const qs = new URL(u).searchParams;
    if (u.includes('/v1/elevation')) {
      const n = qs.get('latitude').split(',').length, e = JSON.parse(FX('elevation_dupont_cross.json')).elevation;
      return json(r, JSON.stringify({ elevation: Array.from({ length: n }, (_, i) => e[i % 5]) }));
    }
    if (u.includes('/v1/forecast')) {
      const n = qs.get('latitude').split(',').length, L = JSON.parse(FX('openmeteo_two_locations.json'));
      const out = Array.from({ length: n }, (_, i) => L[i % 2]);
      return json(r, JSON.stringify(n === 1 ? out[0] : out));
    }
    if (u.includes('sdmdataaccess')) {
      // Answer with the real rows, relabeled with the point ids the page sent.
      const q = decodeURIComponent((r.request().postData() || '').replace(/\+/g, ' '));
      const ids = [...q.matchAll(/SELECT '(p\d+)' AS pid/g)].map(m => m[1]);
      const t = JSON.parse(FX('sda_three_points.json')).Table;
      return json(r, JSON.stringify({ Table: [t[0]].concat(ids.map((id, i) => [id].concat(t[1 + (i % 3)].slice(1)))) }));
    }
    if (u.includes('soilgrids')) return json(r, FX('soilgrids_dupont.json'));
    if (u.includes('api.weather.gov/points/')) return json(r, FX('nws_stations_brevard.json'));
    if (u.includes('api.weather.gov/stations/')) return json(r, u.includes('/KGMU/') ? FX('nws_obs_kgmu_2026-12-04.json') : '{"features":[]}');
    return r.abort(); // fonts and anything else
  };
}
async function open(browser, mode, url) {
  const pg = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const errs = [], log = [];
  pg.on('pageerror', e => errs.push(String(e)));
  await pg.route('**/*', router(mode, log));
  await pg.goto(PAGE + (url || ''));
  return { pg, errs, log };
}
(async () => {
  const b = await chromium.launch();
  // The weather fixtures run 2026-11-28 to 12-11, so every page sees the clock fixed at 2026-12-05 noon Eastern.
  const newPage = b.newPage.bind(b);
  b.newPage = async (o) => { const pg = await newPage(o); await pg.clock.setFixedTime(new Date('2026-12-05T17:00:00Z')); return pg; };
  let n = 0; const ok = s => { n++; console.log('ok', s); };

  // 1. Full automatic run from ?zip=
  {
    const { pg, errs, log } = await open(b, 'ok', '?zip=28712');
    await pg.waitForSelector('#trailTable tbody tr', { timeout: 20000 });
    await pg.waitForFunction(() => /Second opinion/.test(document.getElementById('sgMsg').textContent), null, { timeout: 10000 });
    const steps = await pg.innerText('#srcSteps');
    assert(/Brevard, NC/.test(steps) && /19 trails from OpenStreetMap/.test(steps), steps);
    assert(/soil survey texture for 19 of 19/.test(steps), steps);
    assert(/National Weather Service airport gauges/.test(steps), steps);
    assert(/gauge K|weather model estimate/.test(await pg.innerText('#trailTable')), 'rain cell names its source');
    const rows = await pg.locator('#trailTable tbody tr').count(); assert.strictEqual(rows, 18);
    assert(!(await pg.innerText('#trailTable')).includes('Three Lakes'), 'white trail hidden by the default filter');
    assert.strictEqual(await pg.locator('#trailTable tbody tr svg.minichart').count(), 18, 'a 10-day chart in every row');
    assert.strictEqual(await pg.locator('#trailTable tbody tr').first().locator('svg.minichart text.dl').count(), 10, '3 past days and 7 ahead');
    assert(await pg.evaluate(() => document.getElementById('trailWrap').scrollWidth <= document.getElementById('trailWrap').clientWidth + 1), 'no sideways scrolling');
    assert(/Showing 18 of 19 trails/.test(await pg.innerText('#areaSummary')));
    await pg.locator('#lvFilter input[value="0"]').check();
    assert((await pg.innerText('#trailTable')).includes('Three Lakes'), 'white filter shows it');
    await pg.locator('#lvFilter input[value="0"]').uncheck();
    assert(/Bracken Mountain Trail/.test(await pg.innerText('#vWhere')), 'nearest trail loaded into detail view');
    assert(/Disagrees with the soil survey/.test(await pg.innerText('#sgMsg')));
    assert.strictEqual(await pg.$eval('#pasteBox', d => d.open), false, 'fallback stays closed when fetches work');
    assert.strictEqual(log.filter(u => u.includes('interpreter')).length, 1, 'one trail request');
    assert.strictEqual(log.filter(u => u.includes('sdmdataaccess')).length, 2, 'one soil request for the list, one for the first detail point');
    assert.deepStrictEqual(errs, []);
    ok('zip search fills the table, detail view and second soil opinion from fixtures');

    // Details button loads another trail; sorting works.
    await pg.click('#trailTable th[data-sort="name"]');
    const first = await pg.locator('#trailTable tbody tr td a').first().innerText();
    assert.strictEqual(first, 'Alt Explorer');
    await pg.locator('#trailTable tbody tr button').first().click();
    assert(/^Alt Explorer · Blue/.test(await pg.innerText('#vWhere')), await pg.innerText('#vWhere'));
    assert.strictEqual(await pg.locator('#dayTable tbody tr').count(), 14);
    ok('sort by name and Details button');

    // Second run within the cache time makes no new network requests.
    const before = log.length;
    await pg.click('#findBtn'); await pg.waitForSelector('#trailTable tbody tr');
    await pg.waitForTimeout(300);
    assert.strictEqual(log.length, before, 'cached: ' + log.slice(before).join(', '));
    ok('repeat search is served from the cache');
    await pg.screenshot({ path: path.join(__dirname, 'shot_area.png') });
    await pg.close();
  }

  // 2. Busy first Overpass server -> falls through to the next one.
  {
    const { pg, log } = await open(b, 'busy', '');
    await pg.evaluate(() => localStorage.clear());
    await pg.fill('#zip', '28712'); await pg.click('#findBtn');
    await pg.waitForSelector('#trailTable tbody tr', { timeout: 20000 });
    assert(/maps\.mail\.ru/.test(await pg.innerText('#srcSteps')));
    assert.strictEqual(log.filter(u => u.includes('interpreter')).length, 2);
    ok('busy Overpass server falls back to the next server');
    await pg.close();
  }

  // 3. Every service fails -> clear messages and the paste fallback opens.
  {
    const { pg, errs } = await open(b, 'fail', '');
    await pg.evaluate(() => localStorage.clear());
    await pg.waitForFunction(() => document.getElementById('pasteBox').open, null, { timeout: 15000 });
    assert(/Weather fetch failed: Open-Meteo: Test outage/.test(await pg.innerText('#omMsg')), await pg.innerText('#omMsg'));
    assert(/Soil survey lookup failed/.test(await pg.innerText('#sdaMsg')));
    await pg.fill('#zip', '28712'); await pg.click('#findBtn');
    await pg.waitForFunction(() => /data-s="err"/.test(document.getElementById('srcSteps').innerHTML), null, { timeout: 15000 });
    assert(/Zip code lookup failed/.test(await pg.innerText('#srcSteps')), await pg.innerText('#srcSteps'));
    // The paste fallback still works with a real response.
    const one = JSON.stringify(JSON.parse(FX('openmeteo_two_locations.json'))[0]);
    await pg.fill('#omPaste', one); await pg.click('#omImport');
    assert(/^Filled \d+ days/.test(await pg.innerText('#omPasteMsg')), await pg.innerText('#omPasteMsg'));
    await pg.fill('#sgPaste', FX('soilgrids_dupont.json')); await pg.click('#sgImport');
    assert(/sandy clay loam/.test(await pg.innerText('#sgPasteMsg')));
    assert.deepStrictEqual(errs, []);
    ok('outage shows reasons and the paste fallback works');
    await pg.close();
  }

  // 5. Served over HTTP with a trail index next to the page: the index is used and Overpass is not called.
  {
    const http = require('http'), os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twm-'));
    fs.mkdirSync(path.join(dir, 'dist'), { recursive: true }); fs.copyFileSync(path.join(__dirname, '..', 'dist', 'index.html'), path.join(dir, 'dist', 'index.html'));
    const els = JSON.parse(FX('overpass_subset_brevard.json')).elements, tiles = {};
    els.forEach((e, i) => { e.len = 400 * (i + 1); e.up = 10 * i; e.down = 5 * i; e.el5 = [789, 787, 780, 795, 803]; const k = Math.floor(e.center.lat) + '_' + Math.floor(e.center.lon); (tiles[k] = tiles[k] || []).push(e); });
    fs.mkdirSync(path.join(dir, 'data', 'trails'), { recursive: true });
    // Town points: real coordinates of town centers (approximate, rounded), state as in the index format.
    const places = [{ name: 'Brevard', st: 'NC', kind: 'town', lat: 35.2334, lon: -82.7343 }, { name: 'Travelers Rest', st: 'SC', kind: 'city', lat: 34.9676, lon: -82.4434 },
      { name: 'Asheville', st: 'NC', kind: 'city', lat: 35.5951, lon: -82.5515 }];
    places.forEach(p => { const k = Math.floor(p.lat) + '_' + Math.floor(p.lon); tiles[k] = tiles[k] || []; });
    Object.keys(tiles).forEach(k => fs.writeFileSync(path.join(dir, 'data', 'trails', k + '.json'), JSON.stringify({ elements: tiles[k], places: places.filter(p => Math.floor(p.lat) + '_' + Math.floor(p.lon) === k) })));
    const counts = {}; Object.keys(tiles).forEach(k => counts[k] = tiles[k].length);
    fs.writeFileSync(path.join(dir, 'data', 'trails', 'index.json'), JSON.stringify({ built: '2026-12-05T00:00:00Z', covered: [{ name: 'north-carolina', bbox: [34.9, -84.4, 36.6, -75.4] }], tiles: counts }));
    // Made-up ride areas in the format scripts/my_rides.py writes: one near Brevard, one 300 miles away.
    fs.writeFileSync(path.join(dir, 'data', 'my_rides.json'), JSON.stringify({ areas: [
      { id: 'a', name: 'Test Loop', rating: 2, notes: 'test note', lat: 35.2, lon: -82.7, rides: 3, last: '2026-11-11', typicalMi: 4.2, longestMi: 6.1, track: [[35.2, -82.7], [35.201, -82.701], [35.202, -82.7]] },
      { id: 'b', name: 'Far Away', rating: null, lat: 38, lon: -78, rides: 1, typicalMi: 2, track: [] }] }));
    const srv = http.createServer((req, res) => {
      const f = path.join(dir, decodeURIComponent(req.url.split('?')[0]));
      if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/json' }); fs.createReadStream(f).pipe(res);
    }).listen(0);
    const port = srv.address().port;
    const pg = await b.newPage(); const log = [];
    await pg.route('**/*', r => r.request().url().startsWith('http://localhost') ? r.continue() : router('ok', log)(r));
    await pg.goto('http://localhost:' + port + '/dist/index.html?zip=28712');
    await pg.waitForSelector('#trailTable tbody tr', { timeout: 20000 });
    const steps = await pg.innerText('#srcSteps');
    assert(/trail index built 2026-12-05/.test(steps), steps);
    assert(/outside the indexed states/.test(steps), 'circle reaches south of the test index box');
    assert.strictEqual(log.filter(u => u.includes('interpreter')).length, 0);
    // Default filters: 60 mi, 1 to 20 mi long, 0 to 2000 ft. Test segments are 400 m x n long, so the shortest drop out.
    assert.deepStrictEqual(await pg.$$eval('#distMax,#lenMin,#lenMax,#climbMin,#climbMax', els => els.map(e => e.value)), ['60', '1', '20', '0', '2000']);
    assert.strictEqual(await pg.locator('#trailTable tbody tr').count(), 17, 'index trails plus your ride area');
    assert(/1 of your 2 ride areas are within 60 miles/.test(steps), steps);
    const mineRow = await pg.locator('#trailTable tbody tr.mine').innerText();
    assert(/Test Loop/.test(mineRow) && /3 rides, last 2026-11-11/.test(mineRow) && /4\.2 mi/.test(mineRow) && /your rating/.test(mineRow), mineRow);
    await pg.locator('#lvFilter input[value="2"]').uncheck();
    assert.strictEqual(await pg.locator('#trailTable tbody tr.mine').count(), 1, 'your ride area ignores the rating filter');
    await pg.locator('#mineAlways').uncheck();
    assert.strictEqual(await pg.locator('#trailTable tbody tr.mine').count(), 0, 'unless that box is cleared');
    await pg.click('#filterReset');
    await pg.fill('#lenMin', '');
    assert.strictEqual(await pg.locator('#trailTable tbody tr').count(), 19);
    ok('trail index next to the page is used instead of Overpass; default filters');
    // Length column, separate distance column, and filters.
    assert.strictEqual(await pg.innerText('#distHead'), 'DISTANCE FROM 28712');
    const lens = await pg.$$eval('#trailTable tbody tr td:nth-child(4)', tds => tds.map(td => td.innerText));
    assert(lens.every(x => / mi$/.test(x)), lens.join('|'));
    const rowsFor = () => pg.locator('#trailTable tbody tr').count();
    const all = await rowsFor();
    await pg.locator('#lvFilter input[value="2"]').uncheck();
    const noBlue = await rowsFor(); assert(noBlue < all);
    assert(!(await pg.innerText('#trailTable')).match(/\tBlue\t/));
    await pg.locator('#lvFilter input[value="2"]').check();
    await pg.fill('#lenMin', '5');
    const longOnes = await pg.$$eval('#trailTable tbody tr:not(.mine) td:nth-child(4)', tds => tds.map(td => parseFloat(td.innerText)));
    assert(longOnes.length < all && longOnes.every(x => x >= 5), longOnes.join(','));
    await pg.fill('#lenMin', ''); await pg.fill('#lenMax', '1');
    const shortOnes = await pg.$$eval('#trailTable tbody tr:not(.mine) td:nth-child(4)', tds => tds.map(td => parseFloat(td.innerText)));
    assert(shortOnes.length > 0 && shortOnes.every(x => x <= 1), shortOnes.join(','));
    assert(/Showing \d+ of 20 trails/.test(await pg.innerText('#areaSummary')));
    ok('trail length column, distance column and rating/length filters');
    await pg.fill('#lenMax', '');
    const towns = await pg.$$eval('#trailTable tbody tr td:nth-child(2)', tds => tds.map(td => td.innerText.split('\n')[0]));
    assert(towns.includes('Brevard, NC') && towns.includes('Travelers Rest, SC'), towns.join('|'));
    assert(/near (Brevard|Asheville|Travelers Rest), (NC|SC)/.test(await pg.innerText('#vWhere')), await pg.innerText('#vWhere'));
    ok('town and state column from the index');
    // Elevation gain and terrain come from the index (up/down/el5), so no elevation calls are needed.
    const climbs = await pg.$$eval('#trailTable tbody tr:not(.mine) td:nth-child(5)', tds => tds.map(td => td.innerText));
    assert(climbs.every(x => / ft$/.test(x)), climbs.join('|'));
    // Elevation calls: the detail view, plus slope and elevation gain for your ride area (not in the index).
    assert.strictEqual(log.filter(u => u.includes('/v1/elevation')).length, 3, 'elevation calls: ' + log.filter(u => u.includes('/v1/elevation')).length);
    assert(/20 trails \(19 from the trail index, 1 from the Open-Meteo elevation service; Copernicus/.test(await pg.innerText('#srcSteps')), await pg.innerText('#srcSteps'));
    assert(/ ft\non your longest ride/.test(await pg.locator('#trailTable tbody tr.mine td:nth-child(5)').innerText()));
    await pg.locator('#mineAlways').uncheck();
    await pg.fill('#climbMin', '1000000');
    assert.strictEqual(await pg.locator('#trailTable tbody tr').count(), 0);
    assert(/No trails match the filters/.test(await pg.innerText('#areaSummary')));
    await pg.locator('#mineAlways').check();
    await pg.fill('#climbMin', ''); await pg.fill('#distMax', '5');
    const d = await pg.$$eval('#trailTable tbody tr td:nth-child(6)', tds => tds.map(td => parseFloat(td.innerText)));
    assert(d.length > 0 && d.every(x => x <= 5), d.join(','));
    await pg.fill('#distMax', '');
    const box = await pg.$eval('#filterSec', el => el.getBoundingClientRect().bottom), tbl = await pg.$eval('#trailWrap', el => el.getBoundingClientRect().top);
    assert(box < tbl, 'filter section sits above the table');
    ok('elevation gain column and distance / elevation gain filters');
    await pg.click('#filterReset');
    assert.deepStrictEqual(await pg.$$eval('#distMax,#lenMin,#lenMax,#climbMin,#climbMax', els => els.map(e => e.value)), ['60', '1', '20', '0', '2000']);
    ok('reset filters to defaults');
    await pg.close(); srv.close();
  }

  // 6. Elevation rate limit: the first climb call answers "limit exceeded"; the page waits and retries.
  {
    const pg = await b.newPage(); const log = []; let limited = 0;
    const base = router('ok', log);
    await pg.route('**/*', r => {
      const u = r.request().url();
      if (u.includes('/v1/elevation') && new URL(u).searchParams.get('latitude').split(',').length !== 5 && limited++ === 0)
        return r.fulfill({ status: 429, body: '{"error":true,"reason":"Minutely API request limit exceeded. Please try again in one minute."}', contentType: 'application/json' });
      return base(r);
    });
    await pg.addInitScript(() => { Object.defineProperty(window, 'TrailLive', { configurable: true, set(v) { v.retryMs = 200; v.gapMs = 0; Object.defineProperty(window, 'TrailLive', { value: v, writable: true }); } }); });
    const http = require('http');
    // Serve the page with a trail index that has sample points, so climb calls happen.
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'twm-'));
    fs.mkdirSync(path.join(dir, 'dist'), { recursive: true }); fs.copyFileSync(path.join(__dirname, '..', 'dist', 'index.html'), path.join(dir, 'dist', 'index.html'));
    const els = JSON.parse(FX('overpass_subset_brevard.json')).elements.map(e => Object.assign(e, { len: 2000, pts: [[e.center.lat, e.center.lon], [e.center.lat + 0.001, e.center.lon]] })), tiles = {};
    els.forEach(e => { const k = Math.floor(e.center.lat) + '_' + Math.floor(e.center.lon); (tiles[k] = tiles[k] || []).push(e); });
    fs.mkdirSync(path.join(dir, 'data', 'trails'), { recursive: true });
    const counts = {}; Object.keys(tiles).forEach(k => { counts[k] = tiles[k].length; fs.writeFileSync(path.join(dir, 'data', 'trails', k + '.json'), JSON.stringify({ elements: tiles[k], places: [] })); });
    fs.writeFileSync(path.join(dir, 'data', 'trails', 'index.json'), JSON.stringify({ built: '2026-12-05T00:00:00Z', covered: [{ name: 'north-carolina', bbox: [33, -85, 37, -75] }], tiles: counts }));
    const srv = http.createServer((req, res) => { const f = path.join(dir, req.url.split('?')[0]); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); } res.writeHead(200); fs.createReadStream(f).pipe(res); }).listen(0);
    await pg.route('http://localhost:*/**', r => r.continue());
    await pg.goto('http://localhost:' + srv.address().port + '/dist/index.html?zip=28712');
    await pg.waitForFunction(() => document.querySelector('#trailTable tbody') && /Showing/.test(document.getElementById('areaSummary').innerText), null, { timeout: 20000 });
    await pg.fill('#lenMin', '');
    await pg.waitForFunction(() => !/loading|waiting/.test(document.getElementById('trailTable').innerText), null, { timeout: 15000 });
    assert.strictEqual(await pg.locator('#trailTable tbody tr').count(), 18);
    const climbs = await pg.$$eval('#trailTable tbody tr td:nth-child(5)', tds => tds.map(td => td.innerText));
    assert(limited >= 2, 'limit hit ' + limited);
    assert.strictEqual(climbs.filter(x => / ft$/.test(x)).length, 15, climbs.join('|'));
    assert.strictEqual(climbs.filter(x => /not looked up/.test(x)).length, 3);
    ok('trails without index elevation: nearest 15 looked up, waits and retries on the rate limit');
    await pg.close(); srv.close();
  }

  // 4. Bad zip code.
  {
    const { pg, log } = await open(b, 'ok', '');
    await pg.waitForSelector('#trailTable tbody tr', { timeout: 20000 });
    assert(log.some(u => u.endsWith('/us/29607')), 'default zip 29607 runs with no ?zip= and nothing remembered');
    assert.strictEqual(await pg.inputValue('#zip'), '29607');
    ok('default zip code is 29607');
    await pg.fill('#zip', '123'); await pg.click('#findBtn');
    assert(/5-digit/.test(await pg.innerText('#srcSteps')));
    ok('bad zip code message');
    await pg.close();
  }
  await b.close();
  console.log(n, 'browser tests passed');
})().catch(e => { console.error(e); process.exit(1); });
