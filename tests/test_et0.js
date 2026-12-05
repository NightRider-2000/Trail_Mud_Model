const M = require('../src/model.js');
// FAO-56 Example 18: Uccle, 6 July, lat 50.8, z 100 m, Tmax 21.5, Tmin 12.3, RHmax 84, RHmin 63, u2 2.078, n 9.25 h
const es = (M.esat(21.5) + M.esat(12.3)) / 2;
const ea = (M.esat(12.3) * 0.84 + M.esat(21.5) * 0.63) / 2;
const doy = 187;
const g = M.solarGeometry(50.8, doy);
const nN = 9.25 / 16.3; // as used in the source
const r = M.et0daily({ Tmax: 21.5, Tmin: 12.3, ea: ea, u2: 2.078, nN: nN, lat: 50.8, doy: doy, z: 100 });
console.log('Ra', g.Ra.toFixed(2), 'N', g.N.toFixed(2), 'Rs', r.Rs.toFixed(2), 'Rn', r.Rn.toFixed(2), 'es', es.toFixed(3), 'ea', ea.toFixed(3), 'ET0', r.et0.toFixed(2), '(FAO: Rs 22.07, Rn 13.28, es 1.997, ea 1.409, ET0 3.88)');
const r2 = M.et0daily({ Tmax: 21.5, Tmin: 12.3, ea: ea, u2: 2.078, nN: 9.25 / g.N, lat: 50.8, doy: doy, z: 100 });
console.log('with N from our Ra:', r2.et0.toFixed(2));
// December DuPont check
const dec = M.et0daily({ Tmax: 10, Tmin: 2, RHmean: 65, u2: 2, nN: 0.6, lat: 35.19, doy: 340, z: 800 });
console.log('Dec open ET0 mm/d', dec.et0.toFixed(2));
const decF = M.et0daily({ Tmax: 10, Tmin: 2, RHmean: 75, u2: 2, nN: 0.6, lat: 35.19, doy: 340, z: 800, tau: 0.6, lwFac: 0.8, windFac: 0.55 });
console.log('Dec leaf-off forest ET0 mm/d', decF.et0.toFixed(2));
const jul = M.et0daily({ Tmax: 29, Tmin: 17, RHmean: 70, u2: 1.5, nN: 0.7, lat: 35.19, doy: 190, z: 800 });
console.log('Jul open ET0 mm/d', jul.et0.toFixed(2));
