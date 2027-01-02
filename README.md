# lock-in-helper

A web app for Sleeper NBA Lock-In leagues. It says whether to lock a starter's score or wait for the next game, and rates every player out of 100, finds and checks trades, and shows pickups, player history, league results and scoring.

It reads Sleeper's public API straight from the browser. There is no server and no password, and it cannot lock scores for you.

## Changing the app

1. Edit the files in `src/`: `engine.js` (lock advice), `app.js` (screens) and `page.html` (layout and styles).
2. Run `node --test test/engine.test.js`.
3. Run `node build.js` to rebuild `public/index.html`, and commit it with the change.

Netlify serves the `public` folder, so a push to `main` updates the site.

Not affiliated with Sleeper or the NBA.

## The four-week forecast

"On the rise" estimates each player's average over the next four weeks from the season average, the last four weeks, minutes over the last five games, last season, experience, and which teammates of a similar position are out or just back. The weights in `src/engine.js` (`LOOK`) were fitted on the 2023, 2024 and 2025 seasons. Each season was tested with weights learned from the other two: 71% of the top six picks beat their season average and 37% averaged like a starter, against 69% and 32% for picking the best last five games.

## Other things the numbers rest on

- **Game forecasts** mix Sleeper's projection (60%) with the player's last 25 games (40%) and trim 3%. Projections alone ran about a point high. The mix had the smallest error in both 2024 and 2025 (6.99 and 6.75, against 7.08 and 6.86).
- **Opponents** are only used for later weeks. Sleeper's projections already allow for them, and counting them twice made this week's forecasts worse.
- **Tip-off times and live status** come from an undocumented Sleeper address. If it stops answering, the app shows days instead of times.
- **Locks reported by Sleeper** are not steady: about one starter in twelve gets a different score each time the feed is asked. The app asks five times and takes an older game seen in any answer as the lock, which came closest to official season totals. It is still sometimes wrong, so a lock you mark yourself always wins.
- **Pickups** use the time Sleeper records for each add. Games that tipped off before it cannot be locked.

`src/icon.svg` is the source of the icons in `public/`. `node build.js` writes `public/index.html`; the other files in `public/` are kept as they are.
