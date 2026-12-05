// Inlines the scripts in src/ into src/template.html and writes dist/index.html (one self-contained file).
// Run: node build.js
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const html = read('src/template.html')
  .replace('/*MODEL*/', () => read('src/model.js'))
  .replace('/*LOGIC*/', () => read('src/app_logic.js'))
  .replace('/*AREA*/', () => read('src/area.js'))
  .replace('/*LIVE*/', () => read('src/live.js'));
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist/index.html'), html);
console.log('wrote dist/index.html,', html.length, 'characters');
