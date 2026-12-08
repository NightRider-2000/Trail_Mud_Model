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
// A folder laid out like the repository: dist/index.html, a trail index (used only for town names) and a ride file.
// The ride areas are made up, in the format scripts/my_rides.py writes; one is 300 miles from the others.
const http = require('http');
function serve() {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'twm-'));
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true }); fs.copyFileSync(path.join(__dirname, '..', 'dist', 'index.html'), path.join(dir, 'dist', 'index.html'));
  fs.mkdirSync(path.join(dir, 'data', 'trails'), { recursive: true });
  const places = [{ name: 'Brevard', st: 'NC', kind: 'town', lat: 35.2334, lon: -82.7343 }];
  fs.writeFileSync(path.join(dir, 'data', 'trails', '35_-83.json'), JSON.stringify({ elements: [], places }));
  fs.writeFileSync(path.join(dir, 'data', 'trails', 'index.json'), JSON.stringify({ built: '2026-12-05T00:00:00Z', covered: [{ name: 'north-carolina', bbox: [33, -85, 37, -75] }], tiles: { '35_-83': 0 } }));
  const track = (la, lo) => Array.from({ length: 30 }, (_, i) => [+(la + i * 4e-4).toFixed(5), +(lo + (i % 5) * 4e-4).toFixed(5)]);
  fs.writeFileSync(path.join(dir, 'data', 'my_rides.json'), JSON.stringify({ areas: [
    { id: 'a', name: 'Test Loop', rating: 2, notes: 'test note', lat: 35.21, lon: -82.72, rides: 3, last: '2026-11-11', typicalMi: 4.2, longestMi: 6.1, track: track(35.2, -82.72) },
    { id: 'b', name: 'Another Loop', rating: null, lat: 35.17, lon: -82.62, rides: 1, last: '2026-10-01', typicalMi: 1.8, longestMi: 1.8, track: track(35.16, -82.62) },
    { id: 'c', name: 'Far Away', rating: 4, lat: 38, lon: -78, rides: 1, typicalMi: 2, track: [] }] }));
  const srv = http.createServer((req, res) => {
    const f = path.join(dir, decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/json' }); fs.createReadStream(f).pipe(res);
  }).listen(0);
  return { url: 'http://localhost:' + srv.address().port + '/dist/index.html', close: () => srv.close() };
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

  // 1. Your rides: every ride area is listed, with weather, gauge rain, soil, terrain and a 10-day chart. No trail search.
  {
    const s1 = serve();
    const pg = await b.newPage({ viewport: { width: 1100, height: 900 } }); const errs = [], log = [];
    pg.on('pageerror', e => errs.push(String(e)));
    const base = router('ok', log);
    await pg.route('**/*', r => r.request().url().startsWith('http://localhost') ? r.continue() : base(r));
    await pg.goto(s1.url + '?zip=28712');
    await pg.waitForSelector('#trailTable tbody tr', { timeout: 20000 });
    await pg.waitForFunction(() => !/loading|waiting/.test(document.getElementById('trailTable').innerText), null, { timeout: 15000 });
    const steps = await pg.innerText('#srcSteps');
    assert(/3 ride areas from your MTB_DAQ recordings/.test(steps), steps);
    assert(/airport gauge/.test(steps) && /soil survey texture for 3 of 3/.test(steps), steps);
    assert(!/OpenStreetMap/.test(steps), 'no trail search: ' + steps);
    assert.strictEqual(log.filter(u => u.includes('interpreter')).length, 0, 'no Overpass requests');
    assert.strictEqual(await pg.locator('#trailTable tbody tr').count(), 3, 'all ride areas, near or far');
    assert.strictEqual(await pg.locator('#trailTable tbody tr.mine').count(), 3);
    assert.strictEqual(await pg.locator('#filterSec, #lvFilter, #radius').count(), 0, 'no filter controls');
    assert.strictEqual(await pg.locator('#trailTable tbody tr svg.minichart').count(), 3, 'a 10-day chart in every card');
    assert.strictEqual(await pg.locator('#trailTable tbody tr').first().locator('svg.minichart text.dl').count(), 10, '3 past days and 7 ahead');
    assert(await pg.evaluate(() => document.getElementById('trailWrap').scrollWidth <= document.getElementById('trailWrap').clientWidth + 1), 'no sideways scrolling');
    const first = await pg.locator('#trailTable tbody tr').first().innerText();
    assert(/Test Loop/.test(first) && /3 rides, last 2026-11-11/.test(first) && /Brevard, NC/.test(first) && /your rating/.test(first) && /4\.2 mi/.test(first), first);
    assert(/ ft\non your longest ride/.test(await pg.locator('#trailTable tbody tr').first().locator('td:nth-child(5)').innerText()));
    assert(/^3 ride areas/.test(await pg.innerText('#areaSummary')));
    ok('only your ride areas are listed, with towns, gauge rain, soil, slope, elevation gain and charts');

    await pg.click('#trailTable th[data-sort="name"]');
    assert.strictEqual((await pg.locator('#trailTable tbody tr').first().innerText()).match(/Another Loop/) != null, true);
    await pg.locator('#trailTable tbody tr').first().locator('button').click();
    assert(/^Another Loop/.test(await pg.innerText('#vWhere')), await pg.innerText('#vWhere'));
    ok('sort by name and Details button');

    const before = log.length;
    await pg.click('#findBtn'); await pg.waitForSelector('#trailTable tbody tr'); await pg.waitForTimeout(300);
    assert.strictEqual(log.length, before, 'cached: ' + log.slice(before).join(', '));
    assert.deepStrictEqual(errs, []);
    ok('repeat update is served from the cache');
    await pg.close(); s1.close();
  }

  // 2. No ride file (page opened as a plain file): a clear message instead of a list.
  {
    const { pg, log } = await open(b, 'ok', '');
    await pg.waitForFunction(() => /data-s="err"/.test(document.getElementById('srcSteps').innerHTML), null, { timeout: 15000 });
    assert(/No recorded rides found/.test(await pg.innerText('#srcSteps')), await pg.innerText('#srcSteps'));
    assert(log.some(u => u.endsWith('/us/29607')), 'default zip 29607 runs with no ?zip= and nothing remembered');
    assert.strictEqual(await pg.inputValue('#zip'), '29607');
    ok('no ride file: message; default zip code is 29607');
    await pg.fill('#zip', '123'); await pg.click('#findBtn');
    assert(/5-digit/.test(await pg.innerText('#srcSteps')));
    ok('bad zip code message');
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

  // 4. Elevation rate limit: the first elevation-gain call answers "limit exceeded"; the page waits and retries.
  {
    const s2 = serve();
    const pg = await b.newPage(); const log = []; let limited = 0;
    const base = router('ok', log);
    await pg.route('**/*', r => {
      const u = r.request().url();
      if (u.startsWith('http://localhost')) return r.continue();
      if (u.includes('/v1/elevation') && new URL(u).searchParams.get('latitude').split(',').length > 5 && limited++ === 0)
        return r.fulfill({ status: 429, body: '{"error":true,"reason":"Minutely API request limit exceeded. Please try again in one minute."}', contentType: 'application/json' });
      return base(r);
    });
    await pg.addInitScript(() => { Object.defineProperty(window, 'TrailLive', { configurable: true, set(v) { v.retryMs = 200; v.gapMs = 0; Object.defineProperty(window, 'TrailLive', { value: v, writable: true }); } }); });
    await pg.goto(s2.url + '?zip=28712');
    await pg.waitForSelector('#trailTable tbody tr', { timeout: 20000 });
    await pg.waitForFunction(() => !/loading|waiting/.test(document.getElementById('trailTable').innerText), null, { timeout: 15000 });
    const climbs = await pg.$$eval('#trailTable tbody tr td:nth-child(5)', tds => tds.map(td => td.innerText));
    assert(limited >= 2, 'limit hit ' + limited);
    assert.strictEqual(climbs.filter(x => / ft\n/.test(x)).length, 2, climbs.join('|'));
    ok('elevation gain waits and retries on the rate limit');
    await pg.close(); s2.close();
  }
  await b.close();
  console.log(n, 'browser tests passed');
})().catch(e => { console.error(e); process.exit(1); });
