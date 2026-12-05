/* Trail wetness and damage-risk model (hourly water balance for the top of a trail tread).
   Sources for parameters are listed in the app and in notes.md. Heuristic parts are marked HEURISTIC.
   Units: mm, hours, deg C unless noted. */
(function (root) {
  'use strict';

  var DEG = Math.PI / 180;

  // ---- Soil presets -------------------------------------------------------------------------
  // ks: saturated conductivity mm/h (Rawls texture means, PNNL table, cm/s x 36000)
  // phi: porosity, thr: residual water content, n: exponent 2b+3 in K = Ks * Se^n (Illinois table: 1/(2b+3))
  // rew/tew: FAO-56 evaporation parameters, mid-range of typical values (mm).
  // sePL: relative saturation above which a plastic (clay/silt) soil turns to paste. HEURISTIC.
  var SOILS = {
    dupont:   { label: 'DuPont ridge and side slope, granitic sandy loam', tex: 'sandy loam', ks: 25.9, phi: 0.442, thr: 0.041, n: 12.5, rew: 8,  tew: 17.5, sePL: 1.0,  rock: 0.15 },
    grus:     { label: 'Decomposed granite, loamy sand',                   tex: 'loamy sand', ks: 68.4, phi: 0.437, thr: 0.035, n: 11.8, rew: 6,  tew: 11.5, sePL: 1.0,  rock: 0.10 },
    scl:      { label: 'Sandy clay loam (SoilGrids reading for DuPont)', tex: 'sandy clay loam', ks: 3.96, phi: 0.398, thr: 0.068, n: 17.2, rew: 9, tew: 19.5, sePL: 0.85, rock: 0.0 },
    loam:     { label: 'Loam',                                             tex: 'loam',       ks: 13.3, phi: 0.466, thr: 0.027, n: 13.7, rew: 9,  tew: 19,   sePL: 0.9,  rock: 0.05 },
    siltloam: { label: 'Silt loam',                                        tex: 'silt loam',  ks: 7.2,  phi: 0.463, thr: 0.015, n: 13.5, rew: 9.5,tew: 21.5, sePL: 0.8,  rock: 0.0 },
    clayloam: { label: 'Clay loam, or clay-rich subsoil exposed',          tex: 'clay loam',  ks: 2.23, phi: 0.477, thr: 0.075, n: 20.0, rew: 9.5,tew: 22,   sePL: 0.78, rock: 0.0 },
    clay:     { label: 'Heavy clay',                                       tex: 'clay',       ks: 0.68, phi: 0.475, thr: 0.09,  n: 25.6, rew: 10, tew: 25.5, sePL: 0.72, rock: 0.0 }
  };

  var CANOPY = {
    open:     { label: 'Open or ridge, full sun',                  tau: 1.00, wind: 1.00, lw: 1.00, tauS: 4 },
    hardwood: { label: 'Leaf-off hardwoods (winter)',             tau: 0.60, wind: 0.55, lw: 0.80, tauS: 5 },
    mixed:    { label: 'Mixed pine and hardwood',                  tau: 0.40, wind: 0.45, lw: 0.65, tauS: 6 },
    dense:    { label: 'Dense evergreen, laurel, hemlock',         tau: 0.20, wind: 0.30, lw: 0.50, tauS: 8 }
  };

  var ASPECT = {
    south: { label: 'South-facing',       az: 180 },
    flat:  { label: 'Flat or ridge top',  az: null },
    ew:    { label: 'East or west-facing', az: 90 },
    north: { label: 'North-facing',       az: 0 }
  };

  var SUBSOIL = {
    free: { label: 'Free-draining', f: 1.0 },
    clay: { label: 'Clay layer or shallow bedrock below', f: 0.25 }
  };

  var ANTECEDENT = { dry: 0.65, normal: 0.92, wet: 1.02 };   // multiples of field-capacity saturation (wet climate: soil sits near field capacity)

  // ---- Reference evapotranspiration, FAO-56 Penman-Monteith, daily ---------------------------
  function esat(T) { return 0.6108 * Math.exp(17.27 * T / (T + 237.3)); }
  function slopeVP(T) { return 4098 * esat(T) / Math.pow(T + 237.3, 2); }

  function solarGeometry(latDeg, doy) {
    var phi = latDeg * DEG;
    var dr = 1 + 0.033 * Math.cos(2 * Math.PI * doy / 365);
    var dec = 0.409 * Math.sin(2 * Math.PI * doy / 365 - 1.39);
    var ws = Math.acos(Math.max(-1, Math.min(1, -Math.tan(phi) * Math.tan(dec))));
    var Ra = (24 * 60 / Math.PI) * 0.0820 * dr *
      (ws * Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.sin(ws));
    return { Ra: Ra, N: 24 / Math.PI * ws, dec: dec, phi: phi };
  }

  // inp: Tmax, Tmin, RHmean(%), u2 (m/s at 2 m), nN (sunshine fraction), lat, doy, z (m), tau (canopy), aspFac, lwFac
  function et0daily(inp) {
    var g = solarGeometry(inp.lat, inp.doy);
    var P = 101.3 * Math.pow((293 - 0.0065 * inp.z) / 293, 5.26);
    var gam = 0.000665 * P;
    var Tm = (inp.Tmax + inp.Tmin) / 2;
    var D = slopeVP(Tm);
    var es = (esat(inp.Tmax) + esat(inp.Tmin)) / 2;
    var ea = inp.ea != null ? inp.ea : es * inp.RHmean / 100;
    var Rs = (0.25 + 0.50 * inp.nN) * g.Ra;
    var Rso = (0.75 + 2e-5 * inp.z) * g.Ra;
    var tau = inp.tau == null ? 1 : inp.tau;
    var asp = inp.aspFac == null ? 1 : inp.aspFac;
    var lw = inp.lwFac == null ? 1 : inp.lwFac;
    var Rns = 0.77 * Rs * tau * asp;
    var sig = 4.903e-9;
    var ratio = Math.min(1, Rso > 0 ? Rs / Rso : 0);
    var Rnl = lw * sig * ((Math.pow(inp.Tmax + 273.16, 4) + Math.pow(inp.Tmin + 273.16, 4)) / 2) *
      (0.34 - 0.14 * Math.sqrt(Math.max(ea, 0))) * (1.35 * ratio - 0.35);
    var Rn = Rns - Rnl;
    var u2 = inp.u2 * (inp.windFac == null ? 1 : inp.windFac);
    var num = 0.408 * D * Rn + gam * (900 / (Tm + 273)) * u2 * (es - ea);
    var den = D + gam * (1 + 0.34 * u2);
    var et = num / den;
    return { et0: Math.max(0, et), Rs: Rs, Rn: Rn, N: g.N, dec: g.dec, phi: g.phi, Ra: g.Ra };
  }

  // Slope and aspect adjustment of direct-beam radiation at solar noon. Slope fixed by caller (deg).
  function aspectFactor(latDeg, doy, aspectKey, slopeDeg, cloud) {
    var a = ASPECT[aspectKey];
    if (!a || a.az == null) return 1;
    var g = solarGeometry(latDeg, doy);
    var h = Math.PI / 2 - Math.abs(g.phi - g.dec); // noon elevation
    var s = slopeDeg * DEG;
    var alpha = a.az * DEG;
    var sinh = Math.sin(h);
    var cosi = sinh * Math.cos(s) - Math.cos(h) * Math.sin(s) * Math.cos(alpha);
    var ratio = Math.max(0, cosi) / Math.max(0.05, sinh);
    var fb = 0.7 * (1 - cloud);
    return Math.max(0.2, 1 + fb * (ratio - 1));
  }

  // ---- Soil derived quantities ---------------------------------------------------------------
  function soilDerived(sp, opts) {
    var rock = opts && opts.rock != null ? opts.rock : sp.rock;
    var phi = sp.phi * (1 - rock);
    var thr = sp.thr * (1 - rock);
    var Kfc = (opts && opts.kfc != null) ? opts.kfc : CAL.kfc; // mm/h, conductivity at which drainage is treated as finished
    var seFC = Math.pow(Math.min(1, Kfc / sp.ks), 1 / sp.n);
    return { phi: phi, thr: thr, dth: phi - thr, seFC: seFC, rock: rock };
  }

  // thresholds on relative saturation of the tread layer
  var CAL = { okOffset: 0.03, badFrac: 0.55, kfc: 0.0005, treadK: 0.25, wSkin: 0.8 }; // calibrated in tune.js, see notes
  function thresholds(sp, der) {
    var seOk = Math.min(der.seFC + CAL.okOffset, sp.sePL);
    seOk = Math.max(seOk, 0.3);
    var seBad = seOk + CAL.badFrac * (1 - seOk);
    return { seOk: seOk, seBad: seBad };
  }

  // ---- Temperature helper --------------------------------------------------------------------
  function makeTemp(days) {
    var ext = [];
    for (var d = 0; d < days.length; d++) {
      ext.push({ t: d * 24 + 6, T: days[d].Tmin });
      ext.push({ t: d * 24 + 15, T: days[d].Tmax });
    }
    return function (t) {
      if (t <= ext[0].t) return ext[0].T;
      if (t >= ext[ext.length - 1].t) return ext[ext.length - 1].T;
      for (var i = 0; i < ext.length - 1; i++) {
        if (t >= ext[i].t && t <= ext[i + 1].t) {
          var f = (t - ext[i].t) / (ext[i + 1].t - ext[i].t);
          var w = (1 - Math.cos(Math.PI * f)) / 2;
          return ext[i].T + (ext[i + 1].T - ext[i].T) * w;
        }
      }
      return ext[0].T;
    };
  }

  // ---- Simulation ---------------------------------------------------------------------------
  // cfg.days: [{doy, Tmax, Tmin, RH, cloud (0..1), wind (m/s at 2 m, open), rainMm, rainStart (h 0..23), rainHrs}]
  function simulate(cfg) {
    var sp = SOILS[cfg.soil] || SOILS.dupont;
    var can = CANOPY[cfg.canopy] || CANOPY.hardwood;
    var sub = SUBSOIL[cfg.subsoil] || SUBSOIL.free;
    var der = soilDerived(sp, { rock: cfg.rock, kfc: cfg.kfc });
    var th = thresholds(sp, der);
    var lat = cfg.lat == null ? 35.19 : cfg.lat;
    var z = cfg.z == null ? 800 : cfg.z;
    var kscale = cfg.kscale == null ? 1 : cfg.kscale;
    var etscale = cfg.etscale == null ? 1 : cfg.etscale;
    var treadK = cfg.treadK == null ? CAL.treadK : cfg.treadK; // compacted tread conducts less (MN stormwater table)
    var slab = !!cfg.slab;
    var wSkin = cfg.wSkin == null ? CAL.wSkin : cfg.wSkin;

    var DZ = slab ? [20] : [25, 25, 50, 100, 200];   // layer thickness, mm (top 3 cm is the tire shear zone)
    var NL = DZ.length;
    var Wsat = [], Wr = [], Wfc = [];
    for (var L = 0; L < NL; L++) {
      Wsat.push(der.phi * DZ[L]); Wr.push(der.thr * DZ[L]);
      Wfc.push(der.thr * DZ[L] + der.seFC * (der.phi - der.thr) * DZ[L]);
    }
    var antecM = cfg.antecedent == null ? ANTECEDENT.normal : (typeof cfg.antecedent === 'string' ? ANTECEDENT[cfg.antecedent] : cfg.antecedent);
    var W = [];
    for (L = 0; L < NL; L++) W.push(Wr[L] + Math.min(1, antecM * der.seFC) * (Wsat[L] - Wr[L]));
    function seOf(L) { return Math.max(0, Math.min(1, (W[L] - Wr[L]) / (Wsat[L] - Wr[L]))); }

    var nH = cfg.days.length * 24;
    var T = makeTemp(cfg.days);
    var rain = new Array(nH).fill(0);
    var etH = new Array(nH).fill(0);
    var daily = [];
    for (var d = 0; d < cfg.days.length; d++) {
      var day = cfg.days[d];
      var hrs = Math.max(1, Math.round(day.rainHrs || 1));
      var st = day.rainStart == null ? 0 : day.rainStart;
      for (var k = 0; k < hrs; k++) {
        var idx = d * 24 + st + k;
        if (idx >= 0 && idx < nH) rain[idx] += (day.rainMm || 0) / hrs;
      }
      var aspF = aspectFactor(lat, day.doy, cfg.aspect, cfg.slope == null ? 12 : cfg.slope, day.cloud);
      var nN = Math.max(0.05, Math.min(1, 1 - 0.9 * day.cloud));
      var r = et0daily({
        Tmax: day.Tmax, Tmin: day.Tmin, RHmean: day.RH, u2: day.wind, nN: nN, lat: lat, doy: day.doy, z: z,
        tau: can.tau, aspFac: aspF, lwFac: can.lw, windFac: can.wind
      });
      var et0 = r.et0 * etscale;
      daily.push({ et0: et0, N: r.N });
      var N = r.N, sr = 12.5 - N / 2, ss = 12.5 + N / 2;
      var w = new Array(24).fill(0), tot = 0;
      for (var h = 0; h < 24; h++) {
        var hm = h + 0.5;
        if (hm > sr && hm < ss) { w[h] = Math.sin(Math.PI * (hm - sr) / N); tot += w[h]; }
      }
      var nightShare = 0.10;
      for (var h2 = 0; h2 < 24; h2++) {
        var inDay = w[h2] > 0;
        var share = inDay ? (1 - nightShare) * w[h2] / (tot || 1) : nightShare / Math.max(1, 24 - (N | 0));
        etH[d * 24 + h2] = et0 * share;
      }
    }

    var Ts = T(0), Tb = T(0);
    var snow = 0;
    var prevFrozenSurf = false;
    var thawHoldUntil = -1;
    var seriesSe = [], seriesR = [], seriesW1 = [], seriesRun = [], seriesState = [], seriesTemp = [], seriesTs = [], seriesTb = [], seriesRain = [], seriesE = [], seriesDeep = [];
    var cycles = [];
    var nExp = sp.n;
    var fbot = cfg.subsoil === 'clay' ? 0.15 : sub.f;
    var steps = 12, dt = 1 / steps;

    for (var i = 0; i < nH; i++) {
      var Ta = T(i + 0.5);
      Ts += (Ta - Ts) * (1 - Math.exp(-1 / can.tauS));
      Tb += (Ta - Tb) * (1 - Math.exp(-1 / 40));
      var frozenSurf = Ts < -1.0;
      var frozenSub = Tb < -0.5;

      var pr = rain[i];
      var inflow = 0;
      if (pr > 0) { if (Ta < 0.5) snow += pr; else inflow += pr; }
      if (snow > 0 && Ta > 0.5) { var melt = Math.min(snow, 0.15 * Ta); snow -= melt; inflow += melt; }

      var runoff = 0;
      if (frozenSurf) { runoff += inflow; inflow = 0; }

      if (prevFrozenSurf && !frozenSurf && frozenSub) {   // HEURISTIC: ice-lens meltwater on thaw over frozen base
        W[0] += 0.15 * Math.max(0, Wsat[0] - W[0]);
        cycles.push(i);
      }
      prevFrozenSurf = frozenSurf;

      for (var s = 0; s < steps; s++) {
        W[0] += inflow * dt;
        if (W[0] > Wsat[0]) { runoff += (W[0] - Wsat[0]); W[0] = Wsat[0]; }
        if (slab) {
          var qs = Math.max(0, W[0] - Wfc[0]) / 2;
          W[0] -= qs * dt;
        } else if (!frozenSub) {
          var pot = [];
          for (var a = 0; a < NL; a++) {
            var kk = sp.ks * kscale * Math.pow(seOf(a), nExp);
            if (a < 2) kk *= treadK;
            if (a === NL - 1) kk *= fbot;
            pot.push(kk);
          }
          var q = new Array(NL);
          q[NL - 1] = Math.min(pot[NL - 1], Math.max(0, (W[NL - 1] - Wr[NL - 1]) / dt));
          for (var b = NL - 2; b >= 0; b--) {
            var room = Math.max(0, (Wsat[b + 1] - W[b + 1]) / dt);
            q[b] = Math.min(pot[b], Math.max(0, (W[b] - Wr[b]) / dt), room + q[b + 1]);
          }
          for (var c = 0; c < NL; c++) {
            var qin = c === 0 ? 0 : q[c - 1];
            W[c] += (qin - q[c]) * dt;
            if (W[c] > Wsat[c]) W[c] = Wsat[c];
            if (W[c] < Wr[c]) W[c] = Wr[c];
          }
        }
      }

      var E = 0;
      if (!frozenSurf && pr < 0.3 && snow <= 0.01) {
        var De = 0, nev = Math.min(NL, 3);
        for (var e1 = 0; e1 < nev; e1++) De += Math.max(0, Wfc[e1] - W[e1]);
        var kr = De <= sp.rew ? 1 : (De >= sp.tew ? 0 : (sp.tew - De) / (sp.tew - sp.rew));
        var dem = etH[i] * 1.1 * kr;
        var wts = [0.6, 0.4, 0, 0, 0];
        for (var e2 = 0; e2 < nev; e2++) {
          var want = dem * (wts[e2] || 0);
          var take = Math.min(want, Math.max(0, W[e2] - Wr[e2]));
          W[e2] -= take; E += take;
        }
      }

      var mid = 0, midSat = 0, nm = Math.min(NL, 4);
      for (var q4 = 0; q4 < nm; q4++) { mid += W[q4] - Wr[q4]; midSat += Wsat[q4] - Wr[q4]; }
      var seTop = (W[0] + W[Math.min(1, NL - 1)] - Wr[0] - Wr[Math.min(1, NL - 1)]) / (Wsat[0] + Wsat[Math.min(1, NL - 1)] - Wr[0] - Wr[Math.min(1, NL - 1)]);
      var seSkin = wSkin * seTop + (1 - wSkin) * (mid / midSat);   // HEURISTIC blend of tire skin and top ~20 cm
      var Rm = Math.max(0, Math.min(1, (seSkin - th.seOk) / (th.seBad - th.seOk)));
      var state = 'ok';
      if (frozenSurf && frozenSub) state = 'frozen';
      else if (frozenSub && !frozenSurf) state = 'thawing';
      var R = Rm;
      if (state === 'thawing') { R = 1; thawHoldUntil = i + 18; }
      else if (state === 'ok' && i < thawHoldUntil) R = Math.max(R, 0.6);
      if (pr >= 0.5 || runoff > 0.5) R = 1;
      if (state === 'frozen') R = 0;

      seriesSe.push(seSkin); seriesR.push(R); seriesW1.push(W[0]); seriesRun.push(runoff); seriesState.push(state);
      seriesTemp.push(Ta); seriesTs.push(Ts); seriesTb.push(Tb); seriesRain.push(pr); seriesE.push(E);
      var wd = 0, wdSat = 0; for (var m = 0; m < NL; m++) { wd += W[m] - Wr[m]; wdSat += Wsat[m] - Wr[m]; }
      seriesDeep.push(wd / wdSat);
    }

    return {
      Se: seriesSe, R: seriesR, W1: seriesW1, runoff: seriesRun, state: seriesState, temp: seriesTemp,
      Ts: seriesTs, Tb: seriesTb, rain: seriesRain, E: seriesE, daily: daily, deep: seriesDeep,
      th: th, der: der, sp: sp, seFC: der.seFC, nH: nH, cycles: cycles
    };
  }

  // first hour >= from where R stays below lim for hold hours
  function firstOk(sim, from, lim, hold) {
    lim = lim == null ? 0.25 : lim; hold = hold || 3;
    for (var i = from; i < sim.nH; i++) {
      var ok = true;
      for (var k = 0; k < hold && i + k < sim.nH; k++) { if (sim.R[i + k] > lim) { ok = false; break; } }
      if (ok) return i;
    }
    return -1;
  }

  root.TrailModel = {
    SOILS: SOILS, CANOPY: CANOPY, ASPECT: ASPECT, SUBSOIL: SUBSOIL, ANTECEDENT: ANTECEDENT, CAL: CAL,
    et0daily: et0daily, aspectFactor: aspectFactor, simulate: simulate, firstOk: firstOk,
    thresholds: thresholds, soilDerived: soilDerived, solarGeometry: solarGeometry, esat: esat
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TrailModel;
})(typeof window !== 'undefined' ? window : globalThis);
