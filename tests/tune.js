const M = require('../src/model.js');
const S = require('./scen.js');
// Targets: [soil, canopy, wxKey, rainIn, targetHours, source label]
const TARGETS = [
  ['dupont','mixed','SUMMER',0.5,24,'sandy soil ~1 day for 0.5 in'],
  ['grus','mixed','SUMMER',0.5,24,'sandy soil ~1 day for 0.5 in'],
  ['dupont','mixed','SUMMER',1.0,36,'24-48 h per inch'],
  ['dupont','hardwood','WINTER',1.0,48,'winter ~48 h per inch'],
  ['dupont','hardwood','WINTER',0.5,36,'between summer 24 h and winter 48 h'],
  ['loam','mixed','SUMMER',0.5,36,'between sand and clay'],
  ['clayloam','mixed','SUMMER',0.5,48,'clay 2-3 days for 0.5 in (low end)'],
  ['clay','mixed','SUMMER',0.5,60,'clay 2-3 days for 0.5 in'],
  ['dupont','mixed','SUMMER',3.0,72,'heavy rain: several days'],
];
const WX = { SUMMER: [S.SUMMER, 190], WINTER: [S.WINTER, 340] };
function run(treadK, kfc, extra) {
  let err = 0; const rows = [];
  for (const [soil, can, wk, a, tgt, lab] of TARGETS) {
    const [wx, doy] = WX[wk];
    const r = S.waitHours(soil, can, a, wx, doy, Object.assign({ treadK, kfc }, extra || {}));
    const h = isNaN(r.h) ? 400 : r.h;
    const e = Math.log((h + 6) / (tgt + 6));
    err += e * e; rows.push([soil, wk, a, tgt, Math.round(h)]);
  }
  return { err: Math.sqrt(err / TARGETS.length), rows };
}
if (require.main === module) {
  let best = null;
  for (const ws of [0.3, 0.6, 0.8, 1.0]) for (const tk of [0.03, 0.06, 0.1, 0.15, 0.25]) {
    for (const kfc of [0.00002, 0.00005, 0.0001, 0.0002, 0.0005]) {
      const r = run(tk, kfc, { wSkin: ws });
      if (!best || r.err < best.err) best = Object.assign({ tk, kfc, ws }, r);
    }
  }
  console.log('best wSkin', best.ws, 'treadK', best.tk, 'kfc', best.kfc, 'rms log err', best.err.toFixed(3));
  for (const r of best.rows) console.log(r.join('\t'));
}
module.exports = { run, TARGETS };
