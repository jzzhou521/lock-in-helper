// Puts src/engine.js and src/app.js inside src/page.html -> public/index.html, the one file the site serves.
const fs = require('fs'), path = require('path'), at = (...p) => path.join(__dirname, ...p), r = f => fs.readFileSync(at('src', f), 'utf8');
fs.mkdirSync(at('public'), { recursive: true });
fs.writeFileSync(at('public', 'index.html'), r('page.html').replace('/*ENGINE*/', () => r('engine.js')).replace('/*APP*/', () => r('app.js')));
