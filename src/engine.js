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
  return { STANDARD, score, avg, quantile, shape, sitChance, makeGame, plan, beatChance, simulate, rng, fits, merge, assignBench, slotState, decide, replay, same, r2 };
})();
if (typeof module !== 'undefined') module.exports = Engine;
