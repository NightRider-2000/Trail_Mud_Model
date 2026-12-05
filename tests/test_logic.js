global.TrailModel = require('../src/model.js');
const A = require('../src/app_logic.js');
const M = global.TrailModel;
const row = (tmax,tmin,rain,rs,rh,cloud,rhum,wind)=>({tmax,tmin,rain,rs,rh,cloud,rhum,wind});
const st = { soil:'dupont', canopy:'mixed', aspect:'flat', subsoil:'free', surface:'tread', antecedent:'normal', startDate:'2026-12-05', nowHour:8,
  days:[ row(50,40,1.2,0,6,90,90,3), row(52,42,0.88,2,14,95,92,4), row(50,36,0,0,1,50,70,5), row(52,35,0,0,1,40,65,4.5), row(50,38,0.15,12,6,80,85,4), row(46,34,0.06,6,6,70,80,4.5), row(38,30,0,0,1,60,70,5.5), row(40,26,0,0,1,30,60,4.5) ] };
console.log(A.dayInfo('2026-12-05',0), A.dayInfo('2026-12-05',7));
const cfg = A.buildCfg(st); const sim = M.simulate(cfg);
const v = A.verdict(st, cfg, sim);
console.log(JSON.stringify(v, null, 1));
console.log(A.events(sim,36));
console.log(A.calibrationRows().map(r=>[r.soil,r.season,r.rain,r.rule,r.model].join(' ')).join('\n'));
