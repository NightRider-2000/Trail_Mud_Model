const M = require('../src/model.js');
const F = x => (x - 32) * 5 / 9, mm = i => i * 25.4;
// Snapshot 2026-12-05 (Sat). Highs are ASSUMED (not read from forecast): lows from the forecast summary.
const days = [
  { n:'Sat 12/5', doy:339, Tmax:F(50), Tmin:F(40), RH:90, cloud:0.9, wind:1.5, rainMm:mm(1.2), rainStart:0, rainHrs:6 },  // 1.2 in ended ~6 AM
  { n:'Sun 12/6', doy:340, Tmax:F(52), Tmin:F(42), RH:92, cloud:0.95, wind:1.8, rainMm:mm(0.88), rainStart:2, rainHrs:14 },
  { n:'Mon 12/7', doy:341, Tmax:F(50), Tmin:F(36), RH:70, cloud:0.5, wind:2.2, rainMm:0, rainStart:0, rainHrs:1 },
  { n:'Tue 12/8', doy:342, Tmax:F(52), Tmin:F(35), RH:65, cloud:0.4, wind:2.0, rainMm:0, rainStart:0, rainHrs:1 },
  { n:'Wed 12/9', doy:343, Tmax:F(50), Tmin:F(38), RH:85, cloud:0.8, wind:1.8, rainMm:mm(0.15), rainStart:12, rainHrs:6 },
  { n:'Thu 12/10',doy:344, Tmax:F(46), Tmin:F(34), RH:80, cloud:0.7, wind:2.0, rainMm:mm(0.06), rainStart:6, rainHrs:6 },
  { n:'Fri 12/11',doy:345, Tmax:F(38), Tmin:F(30), RH:70, cloud:0.6, wind:2.5, rainMm:0, rainStart:0, rainHrs:1 },
  { n:'Sat 12/12',doy:346, Tmax:F(40), Tmin:F(26), RH:60, cloud:0.3, wind:2.0, rainMm:0, rainStart:0, rainHrs:1 },
];
function run(soil, canopy, extra) {
  const sim = M.simulate(Object.assign({ soil, canopy, aspect:'flat', antecedent:'normal', subsoil:'free', lat:35.19, z:650, days }, extra||{}));
  const tag = i => { const d = Math.floor(i/24), h = i%24; return days[d].n + ' ' + String(h).padStart(2,'0') + ':00'; };
  const start = 6 + 24*0; // rain ended Sat 6 AM
  const out = [];
  for (let d = 0; d < days.length; d++) { let mx=0, mn=1; for (let h=0;h<24;h++){ const R=sim.R[d*24+h]; mx=Math.max(mx,R); mn=Math.min(mn,R);} out.push(days[d].n+' R min '+mn.toFixed(2)+' max '+mx.toFixed(2)+' state@15 '+sim.state[d*24+15]+' Se@15 '+sim.Se[d*24+15].toFixed(2)); }
  return { sim, tag, out };
}
if (require.main === module) {
  for (const [s,c] of [['dupont','mixed'],['dupont','open'],['clayloam','mixed']]) {
    const r = run(s, c); console.log('\n'+s+' / '+c); console.log(r.out.join('\n'));
    const rainEndSun = 24+16; const ok = M.firstOk(r.sim, rainEndSun, 0.25, 3);
    console.log('first ok after Sunday rain:', ok < 0 ? 'none in 8 d' : r.tag(ok), ' | cycles', r.sim.cycles.map(r.tag));
  }
  const slab = run('dupont','open',{ slab:true });
  console.log('\nSLAB'); console.log(slab.out.join('\n'));
}
module.exports = { days, run };
