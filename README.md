# lock-in-helper

A web app for Sleeper NBA Lock-In leagues. It says whether to lock a starter's score or wait for the next game, and rates every player out of 100, finds and checks trades, and shows pickups, player history, league results and scoring.

It reads Sleeper's public API straight from the browser. There is no server and no password, and it cannot lock scores for you.

## Changing the app

1. Edit the files in `src/`: `engine.js` (lock advice), `app.js` (screens) and `page.html` (layout and styles).
2. Run `node --test test/engine.test.js`.
3. Run `node build.js` to rebuild `public/index.html`, and commit it with the change.

Netlify serves the `public` folder, so a push to `main` updates the site.

Not affiliated with Sleeper or the NBA.
