/* Lock-In decision engine. Pure functions, no network, no page access. */
const Engine = (() => {
  // Sleeper's standard points scoring for NBA leagues. A connected league's own settings replace it.
  const STANDARD = { pts: .5, reb: 1, ast: 1, stl: 2, blk: 2, to: -1, tpm: .5, dd: 1, td: 2, bonus_pt_40p: 2, bonus_pt_50p: 2, tf: -2, ff: -2 };
  const r2 = x => Math.round(x * 100) / 100;
  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const same = (a, b) => Math.abs(a - b) < .011;
  const score = (stats, sc) => { let t = 0; for (const k in sc) if (stats && stats[k]) t += stats[k] * sc[k]; return r2(t); };
  const quantile = (a, q) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), i = (s.length - 1) * q, l = Math.floor(i); return s[l] + (s[Math.ceil(i)] - s[l]) * (i - l); };

  // Typical game-to-game swing, used to steady players with few games.
  const Z = [-1.73, -1.15, -.81, -.55, -.32, -.1, .1, .32, .55, .81, 1.15, 1.73];
  const PRIOR_CV = .38;
  /** How a player's scores spread around the average, as multiples of that average. */
  function shape(fps) {
    const g = fps.slice(-50), m = avg(g), own = m > 5 ? g.map(x => x / m) : [];
    const all = own.concat(Z.map(z => 1 + z * PRIOR_CV)), k = avg(all);
    return all.map(x => x / k);
  }
  /** Chance of sitting out. Base rates are measured on two seasons of game logs (top 130 players);
      the injury-tag numbers are judgement. ahead = 0 for the next game. satLast: missed the latest team game. */
  function sitChance(tag, missed, ahead = 0, b2b = false, satLast = 0) {
    const m = Math.min(missed, 8), t = (tag || '').toLowerCase();
    let p = .055 + .012 * m + .025 * Math.min(ahead, 3) + (b2b ? .01 + .018 * m : 0);
    if (/^(out|ir|sus|nba|cov|pup|ofs)/.test(t)) return Math.max(p, [1, .9, .8, .7][Math.min(ahead, 3)]);
    if (/^doubt/.test(t)) return Math.max(p, [.75, .5, .35][Math.min(ahead, 2)]);
    if (/^(quest|gtd|dtd|q$)/.test(t)) return Math.max(p, [.35, .2, .15][Math.min(ahead, 2)]);
    return Math.max(p, satLast * [1, .85, .75, .65][Math.min(ahead, 3)]);
  }
  const makeGame = (mean, shp, p, info = {}) => ({ ...info, mean, p, x: shp.map(r => r * mean) });

  /** Optimal stopping. value = what the slot is worth from here; cut[i] = score needed to lock after game i. */
  function plan(games) {
    const cut = Array(games.length).fill(-Infinity);
    let v = 0;
    for (let i = games.length - 1; i >= 0; i--) {
      const last = i === games.length - 1, g = games[i];
      if (!last) cut[i] = v;
      const play = last ? avg(g.x) : avg(g.x.map(x => Math.max(x, v)));
      v = (1 - g.p) * play + g.p * (last ? 0 : v);
    }
    return { value: games.length ? v : null, cut, games };
  }
  const beatChance = (games, s) => 1 - games.reduce((q, g) => q * (1 - (1 - g.p) * g.x.filter(x => x > s).length / g.x.length), 1);

  function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function simulate(pl, n, rand) {
    const out = new Float64Array(n), G = pl.games;
    for (let k = 0; k < n; k++) for (let i = 0; i < G.length; i++) {
      const last = i === G.length - 1;
      if (rand() < G[i].p) continue;
      const x = G[i].x[Math.floor(rand() * G[i].x.length)];
      if (last || x >= pl.cut[i]) { out[k] = x; break; }
    }
    return out;
  }

  const FITS = { G: ['PG', 'SG'], F: ['SF', 'PF'], UTIL: null, FLEX: null };
  const fits = (slot, pos) => !(slot in FITS) ? pos.includes(slot) : FITS[slot] === null || pos.some(p => FITS[slot].includes(p) || p === slot);
  /** One game per date: whoever projects higher takes the slot that day. */
  function merge(list) {
    const by = {};
    for (const g of list) { const e = g.mean * (1 - g.p), c = by[g.date]; if (!c || e > c.mean * (1 - c.p)) by[g.date] = g; }
    return Object.values(by).sort((a, b) => a.date < b.date ? -1 : 1);
  }
  /** Give each bench player to the open slot he helps most (at most two per slot). */
  function assignBench(slots, bench) {
    const open = slots.filter(s => s.open), used = new Set();
    for (const s of open) { s.help = []; s.plan = plan(merge(s.games)); s.own = s.plan.value; }
    for (;;) {
      let best = null;
      for (const s of open) if (s.help.length < 2) for (const b of bench) {
        if (used.has(b.id) || !b.games.length || !fits(s.slot, b.pos)) continue;
        const p = plan(merge([...s.games, ...s.help.flatMap(h => h.games), ...b.games]));
        const now = Math.max(s.plan.value ?? 0, s.score ?? 0), gain = Math.max(p.value, s.score ?? 0) - now;
        if (gain > .75 && (!best || gain > best.gain)) best = { s, b, p, gain };
      }
      if (!best) return;
      used.add(best.b.id); best.s.help.push(best.b); best.s.plan = best.p;
    }
  }

  /** Games that started before a player joined the team can never be locked. since: join time in ms, or null.
      Each game may carry at (tip-off in ms); without it the day is compared. */
  function sinceJoin(games, since) {
    if (!since) return { games, early: [] };
    const day = new Date(since).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), before = g => g.st !== 'pre' && (g.at ? g.at < since : g.date < day);
    return { games: games.filter(g => !before(g)), early: games.filter(before) };
  }
  /** Sleeper's credited score, ignoring one that can only have come from a game before the player joined. */
  const credited = (banked, games, early) => early.some(g => g.played && same(g.fp, banked)) && !games.some(g => g.played && same(g.fp, banked)) ? 0 : banked;
  /** Sleeper's feed gives about one starter in twelve a different score each time it is asked: sometimes the locked
      game, sometimes the latest one. Against official totals, an older game that shows up in any reading is usually
      the real lock. readings: scores for one starter; games: the ones that can count, in date order. */
  function settle(readings, games) {
    const played = games.filter(g => g.st === 'done' && g.played), live = games.some(g => g.st === 'live'), done = games.filter(g => g.st === 'done'), newest = live ? null : done[done.length - 1];
    const n = f => { const c = new Map(); for (const v of readings) if (v && f(v)) c.set(v, (c.get(v) || 0) + 1); return [...c].sort((a, b) => b[1] - a[1])[0]?.[0]; };
    const old = n(v => !(newest?.played && same(newest.fp, v)) && played.some(g => g !== newest && same(g.fp, v)));
    return old ?? n(() => true) ?? 0;
  }
  /** The score in hand when you know nothing is locked: the game being played, or else the latest finished one. */
  const unlocked = games => { const g = games.find(g => g.st === 'live') || games.filter(g => g.st === 'done').pop(); return g && (g.st === 'live' || g.played) ? g.fp || 0 : 0; };
  /** Work out where a starter's slot stands. games: [{date,st:'done'|'live'|'pre',fp,played}] in date order. */
  function slotState(banked, games, mark) {
    const done = games.filter(g => g.st === 'done'), live = games.find(g => g.st === 'live'), left = games.filter(g => g.st === 'pre');
    if (mark != null) return { state: 'locked', score: mark, how: 'you' };
    const played = done.filter(g => g.played), latest = done[done.length - 1];
    const earlier = (live ? played : played.filter(g => g !== latest)).some(g => same(g.fp, banked)) && banked !== 0;
    if (live) return earlier && !same(live.fp || 0, banked) ? { state: 'locked', score: banked, how: 'sleeper' } : { state: 'live', score: live.fp || 0 };
    if (!done.length) return { state: 'waiting', score: null };
    if (!(latest.played && same(latest.fp, banked)) && earlier) return { state: 'locked', score: banked, how: 'sleeper' };
    if (latest.played && banked !== 0) return { state: left.length ? 'decide' : 'last', score: banked };
    if (!left.length) return { state: 'last', score: banked || 0 };
    return { state: 'waiting', score: null, uncounted: played.length > 0 };
  }

  /** Lock or pass on every open slot, then the odds of winning. goal: 'points' | 'win'. */
  function decide(mine, theirs, goal, n = 6000) {
    const rand = rng(27), zero = new Float64Array(n), fill = v => new Float64Array(n).fill(v);
    const outcome = s => {
      const pass = s.plan && s.plan.games.length ? simulate(s.plan, n, rand) : (s.state === 'last' ? fill(s.score) : zero);
      if (s.state === 'locked') return { cur: fill(s.score) };
      if (s.state === 'decide' || s.state === 'last') {
        const hasPlan = s.plan && s.plan.games.length;
        s.wait = hasPlan ? s.plan.value : null;
        s.call = !hasPlan ? 'final' : s.score >= s.wait ? 'lock' : 'pass';
        const lock = fill(s.score); return { lock, pass, cur: s.call === 'pass' ? pass : lock };
      }
      return { cur: pass };
    };
    const A = mine.map(outcome), B = theirs.map(outcome);
    const sum = L => { const t = new Float64Array(n); for (const o of L) for (let i = 0; i < n; i++) t[i] += o.cur[i]; return t; };
    const ta = sum(A), tb = sum(B);
    const win = (t, off, on) => { let w = 0; for (let i = 0; i < n; i++) { const d = t[i] - (off ? off[i] - on[i] : 0) - tb[i]; w += d > 0 ? 1 : d === 0 ? .5 : 0; } return w / n; };
    for (let round = 0; round < 3; round++) mine.forEach((s, i) => {
      const o = A[i]; if (!o.lock || s.call === 'final') return;
      s.winLock = win(ta, o.cur, o.lock); s.winPass = win(ta, o.cur, o.pass);
      if (goal !== 'win' || !theirs.length || Math.abs(s.winLock - s.winPass) < .005) return;
      const call = s.winLock > s.winPass ? 'lock' : 'pass';
      if (call !== s.call) { const nx = o[call]; for (let k = 0; k < n; k++) ta[k] += nx[k] - o.cur[k]; o.cur = nx; s.call = call; }
    });
    return { me: avg([...ta]), opp: avg([...tb]), win: theirs.length ? win(ta) : null };
  }

  /** Replay one finished week for one starter with only what was known at the time.
      weekGames and before: [{date, fp, played}] in date order. Also returns each forecast made, for checking. */
  function replay(weekGames, before) {
    const h = before.filter(g => g.played).map(g => g.fp); if (h.length < 5) return null;
    const m = avg(h.slice(-25)), sh = shape(h), seen = [...before], calls = [];
    for (let i = 0; i < weekGames.length; i++) {
      const g = weekGames[i]; seen.push(g);
      if (i === weekGames.length - 1) return { fp: g.played ? g.fp : 0, calls };
      if (!g.played) continue;
      const missed = seen.slice(-15).filter(x => !x.played).length;
      const rest = weekGames.slice(i + 1).map((x, k) => makeGame(m, sh, sitChance('', missed, k, Date.parse(x.date) - Date.parse(weekGames[i + k].date) === 864e5)));
      const wait = plan(rest).value; calls.push({ i, wait });
      if (g.fp >= wait) return { fp: g.fp, calls };
    }
    return { fp: 0, calls };
  }
  /* ---- ratings and trades ---- */
  /** What a player is worth to a Lock-In slot in a normal three-game week. */
  const weekValue = (mean, fps, missed, games = [1, 1, 1]) => { const sh = shape(fps); return mean > 0 && games.length ? plan(games.map((f, i) => makeGame(mean * f, sh, sitChance('', missed, i)))).value : 0; };
  /** One game's expected score. Sleeper's projections ran about a point high in 2024 and 2025; this mix with the
      last 25 games, trimmed 3%, had the smallest error in both. Projections already allow for the opponent. */
  const expect = (proj, form) => proj > 0 && form > 0 ? .97 * (.6 * proj + .4 * form) : proj > 0 ? .95 * proj : form || 0;
  /** How much more or less than usual players score against each team, steadied for few games. rows: [{opp, date, fp}]. */
  function softness(rows) {
    const T = {}, out = {}; for (const g of rows) { const t = T[g.opp] ||= {}; t[g.date] = (t[g.date] || 0) + g.fp; }
    const M = Object.entries(T).map(([t, d]) => [t, avg(Object.values(d)), Object.keys(d).length]), all = avg(M.map(x => x[1]));
    for (const [t, m, n] of M) out[t] = all > 0 ? 1 + (m / all - 1) * n / (n + 10) : 1;
    return out;
  }
  /** Season average steadied with the last four weeks. A 25% weight on recent games predicted the next
      eight weeks best over three seasons of logs. Sleeper's own projection, when there is one, counts for half. */
  function trueLevel(season, recent, proj) {
    const form = season == null ? null : recent == null ? season : .75 * season + .25 * recent;
    return form == null ? proj ?? 0 : proj ? (form + proj) / 2 : form;
  }
  /** Turns week values into ratings out of 100, set by this league's size: the last player worth starting
      is 60, the last one worth a roster spot is 45, and the best three average 97. */
  function rater(values, starters, rostered) {
    const v = [...values].sort((x, y) => y - x), at = n => v[Math.min(v.length - 1, Math.max(0, n - 1))] || 0;
    const pts = [[0, 0], [at(rostered), 45], [at(starters), 60], [avg(v.slice(0, 3)), 97]];
    const rate = x => { for (let i = 1; i < pts.length; i++) { const [a, ra] = pts[i - 1], [b, rb] = pts[i]; if (x <= b || i === pts.length - 1) return Math.max(1, Math.min(99, Math.round(b > a ? ra + (x - a) / (b - a) * (rb - ra) : rb))); } };
    return { rate, spare: at(rostered) };
  }
  /** Best possible weekly lineup from a roster, plus a little for bench depth. players: [{pos, v}]. */
  function teamValue(players, slots, spare) {
    const order = [...players].sort((a, b) => b.v - a.v), at = Array(slots.length).fill(null), bench = [];
    const place = (p, seen) => { for (let i = 0; i < slots.length; i++) if (!seen[i] && fits(slots[i], p.pos)) { seen[i] = 1; if (!at[i] || place(at[i], seen)) { at[i] = p; return true; } } return false; };
    for (const p of order) if (p.v <= spare || !place(p, [])) bench.push(p);
    return at.reduce((t, p) => t + (p ? p.v : spare), 0) + .12 * bench.slice(0, 5).reduce((t, p) => t + Math.max(0, p.v - spare), 0);
  }
  /** Trade price: value above a free pickup, with a premium for stars, since two good players rarely buy a great one. */
  const price = (v, spare) => Math.pow(Math.max(0, v - spare), 1.35);
  function judge(mine, theirs, give, get, slots, spare) {
    const swap = (r, out, inn) => r.filter(p => !out.includes(p)).concat(inn), P = L => L.reduce((t, p) => t + price(p.v, spare), 0);
    return { me: teamValue(swap(mine, give, get), slots, spare) - teamValue(mine, slots, spare), them: teamValue(swap(theirs, get, give), slots, spare) - teamValue(theirs, slots, spare), out: P(give), in: P(get) };
  }
  /** Trades that help you and that the other side has a reason to accept. */
  function findTrades(mine, theirs, slots, spare, keep = 4, ok = () => true) {
    const useful = L => [...L].filter(p => p.v > spare).sort((a, b) => b.v - a.v).slice(0, 13), A = useful(mine), B = useful(theirs), out = [];
    const sets = L => { const r = L.map(p => [p]); for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) r.push([L[i], L[j]]); return r.map(s => ({ s, c: s.reduce((t, p) => t + price(p.v, spare), 0) })); };
    const mb = teamValue(mine, slots, spare), tb = teamValue(theirs, slots, spare), SA = sets(A), SB = sets(B);
    for (const g of SA) for (const t of SB) {
      if (g.c < t.c * .93 || g.c > t.c * 1.2 || !ok({ give: g.s, get: t.s })) continue;
      const me = teamValue(mine.filter(p => !g.s.includes(p)).concat(t.s), slots, spare) - mb; if (me < .5) continue;
      const them = teamValue(theirs.filter(p => !t.s.includes(p)).concat(g.s), slots, spare) - tb; if (them < -.2) continue;
      out.push({ give: g.s, get: t.s, me, them, in: t.c, out: g.c, rank: me + Math.min(them, 2) * .6 - .25 * (g.s.length + t.s.length) });
    }
    out.sort((a, b) => b.rank - a.rank);
    const seen = new Map(), pick = []; for (const t of out) { const k = [...t.give, ...t.get]; if (k.some(p => (seen.get(p) || 0) >= 2)) continue; k.forEach(p => seen.set(p, (seen.get(p) || 0) + 1)); pick.push(t); if (pick.length >= keep) break; }
    return pick;
  }
  /** Best single add/drop moves. mine and free: [{id, pos, v}] with v = points a week; openSpot: no drop needed. */
  function addDrop(mine, free, slots, spare, openSpot, keep = 5, least = .3) {
    const base = teamValue(mine, slots, spare), all = [], uses = {}, adds = new Set();
    const pool = [...free].sort((a, b) => b.v - a.v).slice(0, 40);
    for (const a of pool) for (const d of openSpot ? [null] : mine) {
      if (d && d.v >= a.v) continue;
      const gain = teamValue(mine.filter(p => p !== d).concat(a), slots, spare) - base; if (gain >= least) all.push({ add: a, drop: d, gain });
    }
    all.sort((a, b) => b.gain - a.gain || b.add.v - a.add.v);
    return all.filter(m => { const k = m.drop?.id; if (adds.has(m.add.id) || (k && uses[k] >= 3)) return false; adds.add(m.add.id); if (k) uses[k] = (uses[k] || 0) + 1; return true; }).slice(0, keep);
  }
  /** Calendar file with one reminder per deadline. events: [{at: Date, title, text}]; the alert comes `lead` minutes before. */
  function calendar(events, lead = 45, now = new Date()) {
    const z = d => d.toISOString().replace(/[-:]|\.\d+/g, ''), t = x => String(x).replace(/\\/g, '\\\\').replace(/[,;]/g, m => '\\' + m).replace(/\n/g, '\\n');
    const fold = l => { const out = []; let cur = '', n = 0; for (const ch of l) { const b = new TextEncoder().encode(ch).length; if (n + b > 73) { out.push(cur); cur = ' '; n = 1; } cur += ch; n += b; } return [...out, cur].join('\r\n'); };
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lock-In helper//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...events.flatMap(e => ['BEGIN:VEVENT', `UID:lockin-${z(e.at)}@lock-in-helper`, `DTSTAMP:${z(now)}`, `DTSTART:${z(new Date(e.at - lead * 6e4))}`, `DTEND:${z(e.at)}`, `SUMMARY:${t(e.title)}`, `DESCRIPTION:${t(e.text)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${t(e.title)}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT']), 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
  }

  /* ---- who is on the way up ---- */
  /** Weights learned from past seasons (see README). Fantasy points are in Sleeper-standard units, minutes in minutes. */
  const LOOK = { c: 0.836, season: 0.942, month: 0.142, five: 0.027, mins: 0.128, rise3: 0.311, vet: -0.427, last: 0.151, nolast: 0.287, fresh: 0.001, long: 0.005, back: -0.011, without: 0.233, withBack: -0.165, sd: 3.181 };
  const role = pos => { const h = q => pos.includes(q), guard = h('PG') || h('SG'), big = h('C') || (h('PF') && !guard); return big ? 'big' : guard && !h('PF') ? 'guard' : 'wing'; };
  const alike = (a, b) => { const x = role(a), y = role(b); return x === y || ((x === 'wing' || y === 'wing') && a.some(q => b.includes(q))); };
  /** Expected average over the next four weeks, with the reasons.
      players: [{id, team, pos, exp, avg, mpg, gp, prev, listed, games: [{d, t, m, fp}]}], games = played in the last 28 days, oldest first.
      dates: finished game dates per team in that window. k: this league's points per Sleeper-standard point. */
  function outlook(players, dates, k = 1, W = LOOK) {
    const teams = {}, out = {};
    for (const p of players) {
      const all = dates[p.team] || [], on = new Set(p.games.map(g => g.d)), three = all.slice(-3), end = all[all.length - 1], gone = three.filter(d => !on.has(d)).length, share = all.length ? all.filter(d => !on.has(d)).length / all.length : 0;
      const o = !!p.listed || (three.length === 3 && gone >= 2 && !on.has(end));
      (teams[p.team] ||= []).push({ p, on, out: o, fresh: share < .6, back: !o && share >= .45 && on.has(end) });
    }
    for (const t of Object.values(teams)) for (const { p, out: hurt } of t) {
      if (p.games.length < 3 || !(p.avg > 0)) continue;
      const five = p.games.slice(-5), a = p.avg / k, near = t.filter(x => x.p !== p && x.p.mpg >= 20 && (x.out || x.back)), same = near.filter(x => alike(x.p.pos, p.pos)), sum = f => same.filter(f).reduce((n, x) => n + x.p.mpg, 0);
      const apart = f => { let best = { d: 0 }; for (const x of near.filter(f)) { const g = p.games.filter(g => g.t === p.team && !x.on.has(g.d)); if (g.length < 2) continue; const m = avg(g.map(g => g.fp)), d = (m / k - a) * g.length / (g.length + 6); if (Math.abs(d) > Math.abs(best.d)) best = { d, id: x.p.id, n: g.length, m }; } return best; };
      const wo = apart(x => x.out), wb = apart(x => x.back), m5 = avg(five.map(g => g.m)), f5 = avg(five.map(g => g.fp));
      const x = { season: a, month: avg(p.games.map(g => g.fp)) / k - a, five: f5 / k - a, mins: m5 - p.mpg, rise3: p.exp === 2 || p.exp === 3 ? 1 : 0, vet: p.exp >= 10 ? 1 : 0, last: p.prev == null ? 0 : p.prev / k - a, nolast: p.prev == null ? 1 : 0,
        fresh: sum(x => x.out && x.fresh), long: sum(x => x.out && !x.fresh), back: sum(x => x.back), without: wo.d, withBack: wb.d };
      let y = W.c; for (const q in x) y += W[q] * x[q];
      const top = f => same.filter(f).sort((u, v) => v.p.mpg - u.p.mpg)[0]?.p.id ?? null;
      out[p.id] = { x, hurt, pred: Math.max(0, y) * k, up: Math.max(0, y) * k - p.avg, m5, f5, prev: p.prev, wo, wb, outId: top(x => x.out), backId: top(x => x.back) };
    }
    return out;
  }
  /** Chance of averaging at least `bar`, from how far past forecasts missed. */
  const reach = (pred, bar, k = 1, W = LOOK) => { const z = (pred - bar) / (W.sd * k), t = 1 / (1 + .2316419 * Math.abs(z)), q = .3989423 * Math.exp(-z * z / 2) * t * (.3193815 + t * (-.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - q : q; };
  /* ---- player search ---- */
  const plain = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ı/g, 'i').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const typos = (a, b) => { let r = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const n = [i]; for (let j = 1; j <= b.length; j++) n[j] = Math.min(n[j - 1] + 1, r[j] + 1, r[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); r = n; } return r[b.length]; };
  /** Finds players by name, initials, position, team or fantasy team. list: [{name, words, rank}]. Small typos are forgiven only when nothing matches exactly. */
  function search(list, text) {
    const q = plain(text).split(' ').filter(Boolean); if (!q.length) return [...list].sort((a, b) => b.rank - a.rank);
    const hit = loose => list.map(p => {
      const n = plain(p.name).split(' '), o = plain(p.words).split(' '), ini = n.map(x => x[0]).join(''); let s = 0;
      for (const t of q) {
        const own = n.some(x => x === t) ? 4 : n.some(x => x.startsWith(t)) ? 3 : n.join('').startsWith(t) || (t.length > 2 && ini === t) ? 3 : o.some(x => x === t) ? 2 : t.length > 2 && o.some(x => x.startsWith(t)) ? 1 : loose && t.length > 3 && n.some(x => typos(t, x) <= (t.length > 6 ? 2 : 1) || (x.length > t.length && typos(t, x.slice(0, t.length)) <= 1)) ? .5 : 0;
        if (!own) return null; s += own;
      }
      return { p, s };
    }).filter(Boolean).sort((a, b) => b.s - a.s || b.p.rank - a.p.rank).map(x => x.p);
    const exact = hit(false); return exact.length ? exact : hit(true);
  }
  return { unlocked, settle, sinceJoin, credited, expect, softness, addDrop, calendar, search, LOOK, outlook, reach, weekValue, trueLevel, rater, teamValue, judge, findTrades, STANDARD, score, avg, quantile, shape, sitChance, makeGame, plan, beatChance, simulate, rng, fits, merge, assignBench, slotState, decide, replay, same, r2 };
})();
if (typeof module !== 'undefined') module.exports = Engine;
