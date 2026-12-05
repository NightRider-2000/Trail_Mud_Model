// Builds the trail index served with the page: data/trails/<lat>_<lon>.json (1-degree tiles) plus data/trails/index.json.
// Input: GeoJSON text sequences made by `osmium export -f geojsonseq --add-unique-id=type_id` from OpenStreetMap
// extracts that were filtered to mountain-bike ways (see .github/workflows/trail-index.yml).
// Output elements use the same shape as an Overpass `out tags center` response, so the page parses both the same way.
// Usage: node scripts/build_trail_index.js <outDir> <state-name>:<file.geojsonseq> [...]
const fs = require('fs'), path = require('path'), readline = require('readline');
const KEEP = ['name', 'highway', 'mtb:scale', 'mtb:scale:imba', 'surface', 'bicycle', 'mtb', 'access', 'route'];
const HW = /^(path|track|cycleway|bridleway|footway)$/;
// Geofabrik extract name -> two-letter state abbreviation, for the town labels.
const ABBR = { 'alabama': 'AL', 'alaska': 'AK', 'arizona': 'AZ', 'arkansas': 'AR', 'california': 'CA', 'colorado': 'CO', 'connecticut': 'CT', 'delaware': 'DE',
  'district-of-columbia': 'DC', 'florida': 'FL', 'georgia': 'GA', 'hawaii': 'HI', 'idaho': 'ID', 'illinois': 'IL', 'indiana': 'IN', 'iowa': 'IA', 'kansas': 'KS',
  'kentucky': 'KY', 'louisiana': 'LA', 'maine': 'ME', 'maryland': 'MD', 'massachusetts': 'MA', 'michigan': 'MI', 'minnesota': 'MN', 'mississippi': 'MS',
  'missouri': 'MO', 'montana': 'MT', 'nebraska': 'NE', 'nevada': 'NV', 'new-hampshire': 'NH', 'new-jersey': 'NJ', 'new-mexico': 'NM', 'new-york': 'NY',
  'north-carolina': 'NC', 'north-dakota': 'ND', 'ohio': 'OH', 'oklahoma': 'OK', 'oregon': 'OR', 'pennsylvania': 'PA', 'rhode-island': 'RI',
  'south-carolina': 'SC', 'south-dakota': 'SD', 'tennessee': 'TN', 'texas': 'TX', 'utah': 'UT', 'vermont': 'VT', 'virginia': 'VA', 'washington': 'WA',
  'west-virginia': 'WV', 'wisconsin': 'WI', 'wyoming': 'WY' };
const PLACE = /^(city|town|village)$/;

function bboxOf(coords, b) {
  if (typeof coords[0] === 'number') { b[0] = Math.min(b[0], coords[1]); b[1] = Math.min(b[1], coords[0]); b[2] = Math.max(b[2], coords[1]); b[3] = Math.max(b[3], coords[0]); return b; }
  coords.forEach(c => bboxOf(c, b)); return b;
}
// Length in meters of a LineString or Polygon outline (lon, lat pairs).
function lengthM(coords) {
  if (typeof coords[0][0] !== 'number') return coords.reduce((s, c) => s + lengthM(c), 0);
  const r = Math.PI / 180; let m = 0;
  for (let i = 1; i < coords.length; i++) {
    const [lo1, la1] = coords[i - 1], [lo2, la2] = coords[i];
    const h = Math.sin((la2 - la1) * r / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin((lo2 - lo1) * r / 2) ** 2;
    m += 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return m;
}
// Points every ~100 m along a LineString (lon, lat pairs), ends included, as [lat, lon] rounded to 5 decimals.
// Used by the page to look up elevations for the trail's climb. Polygons use their outer ring.
function sample(coords, step) {
  if (typeof coords[0][0] !== 'number') coords = coords[0];
  const out = [[+coords[0][1].toFixed(5), +coords[0][0].toFixed(5)]], r = Math.PI / 180;
  let carry = 0;
  for (let i = 1; i < coords.length; i++) {
    const [lo1, la1] = coords[i - 1], [lo2, la2] = coords[i];
    const h = Math.sin((la2 - la1) * r / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin((lo2 - lo1) * r / 2) ** 2;
    const d = 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
    let at = step - carry;
    while (at < d) { const f = at / d; out.push([+(la1 + (la2 - la1) * f).toFixed(5), +(lo1 + (lo2 - lo1) * f).toFixed(5)]); at += step; }
    carry = d - (at - step);
  }
  const last = coords[coords.length - 1], end = [+last[1].toFixed(5), +last[0].toFixed(5)];
  const prev = out[out.length - 1]; if (prev[0] !== end[0] || prev[1] !== end[1]) out.push(end);
  return out;
}
function wanted(t) {
  if (!HW.test(t.highway || '')) return false;
  if (t['mtb:scale'] != null || t['mtb:scale:imba'] != null) return true;
  if (/^(yes|designated)$/.test(t.mtb || '') && t.highway !== 'footway') return true;
  if (t.bicycle === 'designated' && /^(path|cycleway|bridleway)$/.test(t.highway)) return true;
  return false;
}
async function readSeq(file, onFeature) {
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (let line of rl) {
    line = line.replace(/^\x1e/, '').trim();
    if (!line) continue;
    try { onFeature(JSON.parse(line)); } catch (e) { /* skip a bad line */ }
  }
}
async function main() {
  const [outDir, ...inputs] = process.argv.slice(2);
  if (!outDir || !inputs.length) { console.error('usage: node scripts/build_trail_index.js <outDir> <name>:<file> ...'); process.exit(2); }
  const tiles = {}, places = {}, covered = [], seen = new Set();
  for (const spec of inputs) {
    const i = spec.indexOf(':'), name = spec.slice(0, i), file = spec.slice(i + 1);
    const area = [90, 180, -90, -180]; let n = 0;
    const abbr = ABBR[name] || name.slice(0, 2).toUpperCase();
    await readSeq(file, f => {
      const t = f.properties || {}, id = String(f.id || t['@id'] || '');
      if (f.geometry && f.geometry.type === 'Point' && PLACE.test(t.place || '') && t.name) {
        // Point extracts overlap at state borders; Geofabrik clips by state polygon, so a town appears in its own state's file.
        const [lon, lat] = f.geometry.coordinates, k = Math.floor(lat) + '_' + Math.floor(lon);
        (places[k] = places[k] || []).push({ name: t.name, st: abbr, kind: t.place, lat: +lat.toFixed(4), lon: +lon.toFixed(4) });
        return;
      }
      if (!f.geometry || !wanted(t)) return;
      const m = id.match(/^([wnr])(\d+)$/); if (!m) return;
      if (seen.has(id)) return; seen.add(id);
      const b = bboxOf(f.geometry.coordinates, [90, 180, -90, -180]);
      bboxOf([[b[1], b[0]], [b[3], b[2]]], area);
      const lat = +((b[0] + b[2]) / 2).toFixed(5), lon = +((b[1] + b[3]) / 2).toFixed(5);
      const tags = {}; KEEP.forEach(k => { if (t[k] != null) tags[k] = String(t[k]); });
      const len = Math.round(lengthM(f.geometry.coordinates));
      const pts = sample(f.geometry.coordinates, 100);
      const key = Math.floor(lat) + '_' + Math.floor(lon);
      (tiles[key] = tiles[key] || []).push({ type: { w: 'way', n: 'node', r: 'relation' }[m[1]], id: +m[2], center: { lat, lon }, tags, len, pts });
      n++;
    });
    covered.push({ name, ways: n, bbox: area.map(x => +x.toFixed(3)) });
    console.log(name, n, 'ways, bbox', area.map(x => x.toFixed(2)).join(','));
  }
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir)) if (/^-?\d+_-?\d+\.json$/.test(f)) fs.unlinkSync(path.join(outDir, f));
  const counts = {};
  const keys = new Set(Object.keys(tiles).concat(Object.keys(places)));
  [...keys].sort().forEach(k => { counts[k] = (tiles[k] || []).length; fs.writeFileSync(path.join(outDir, k + '.json'), JSON.stringify({ elements: tiles[k] || [], places: places[k] || [] })); });
  const index = { built: new Date().toISOString(), source: 'OpenStreetMap contributors, via Geofabrik extracts (ODbL)', covered, tiles: counts };
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index, null, 1));
  console.log('tiles', Object.keys(counts).length, 'ways', Object.values(counts).reduce((a, b) => a + b, 0));
}
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { sample, lengthM };
