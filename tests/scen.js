const M = require('../src/model.js');

function mkDays(opts) {
  // Event day 0: rain of rainIn ending at endHour (rain window = hrs), then dry days with given weather
  const nDays = opts.nDays || 9;
  const days = [];
  for (let d = 0; d < nDays; d++) {
    const w = opts.weather[Math.min(d, opts.weather.length - 1)];
    days.push({ doy: (opts.doy + d) % 365, Tmax: w.Tmax, Tmin: w.Tmin, RH: w.RH, cloud: w.cloud, wind: w.wind, rainMm: 0, rainStart: 0, rainHrs: 1 });
  }
  // put the event in day 1, so there is a spin-up day before it. Rain ends at endHour on day 1.
  const hrs = opts.hrs || 8;
  const endH = opts.endHour == null ? 12 : opts.endHour;
  days[1].rainMm = opts.rainIn * 25.4; days[1].rainStart = endH - hrs; days[1].rainHrs = hrs;
  return days;
}

const WINTER = [{ Tmax: 9, Tmin: 2, RH: 70, cloud: 0.5, wind: 1.8 }];
const WINTER_CLEAR = [{ Tmax: 12, Tmin: 1, RH: 55, cloud: 0.15, wind: 2.0 }];
const SUMMER = [{ Tmax: 28, Tmin: 17, RH: 70, cloud: 0.4, wind: 1.5 }];
const SPRING = [{ Tmax: 19, Tmin: 7, RH: 65, cloud: 0.4, wind: 2.0 }];

function waitHours(soil, canopy, rainIn, wx, doy, extra) {
  const cfg = Object.assign({ soil, canopy, aspect: 'flat', antecedent: 'normal', subsoil: 'free',
    days: mkDays({ rainIn, weather: wx, doy, endHour: 12, hrs: 8, nDays: 14 }) }, extra || {});
  const sim = M.simulate(cfg);
  const rainEnd = 24 + 12;
  const iOk = M.firstOk(sim, rainEnd, 0.25, 3);
  return { h: iOk < 0 ? NaN : iOk - rainEnd, sim };
}

if (require.main === module) {
  const soils = ['grus', 'dupont', 'loam', 'siltloam', 'clayloam', 'clay'];
  const amounts = [0.25, 0.5, 1.0, 1.5, 2.0, 3.0];
  for (const [name, wx, doy, can] of [['WINTER Dec leaf-off', WINTER, 340, 'hardwood'], ['WINTER clear Dec open', WINTER_CLEAR, 340, 'open'], ['SPRING Apr', SPRING, 100, 'mixed'], ['SUMMER Jul mixed', SUMMER, 190, 'mixed']]) {
    console.log('\n' + name + '  (hours after rain ends until risk < 0.25 for 3 h)');
    console.log('soil'.padEnd(10) + amounts.map(a => (a + '"').padStart(7)).join(''));
    for (const s of soils) {
      const row = amounts.map(a => { const r = waitHours(s, can, a, wx, doy); return (isNaN(r.h) ? '>13d' : String(Math.round(r.h))).padStart(7); });
      console.log(s.padEnd(10) + row.join(''));
    }
  }
  // seFC and thresholds
  for (const s of soils) { const sp = M.SOILS[s]; const der = M.soilDerived(sp); const th = M.thresholds(sp, der); console.log(s, 'seFC', der.seFC.toFixed(2), 'seOk', th.seOk.toFixed(2), 'seBad', th.seBad.toFixed(2)); }
}
module.exports = { mkDays, waitHours, WINTER, WINTER_CLEAR, SUMMER, SPRING };
