{
const $ = id => document.getElementById(id), E = Engine;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f1 = x => x == null || !isFinite(x) ? '–' : x.toFixed(1), pct = x => x == null ? '–' : Math.round(x * 100) + '%';
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('lockin:' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('lockin:' + k, JSON.stringify(v)); } catch { } } };
const V1 = 'https://api.sleeper.app/v1', V0 = 'https://api.sleeper.app', V2 = 'https://api.sleeper.com';
const POS = [['', 'All'], ['PG', 'Point guard'], ['SG', 'Shooting guard'], ['SF', 'Small forward'], ['PF', 'Power forward'], ['C', 'Center'], ['G', 'Any guard'], ['F', 'Any forward']];
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], dow = d => DAY[new Date(d + 'T12:00:00Z').getUTCDay()];
const shift = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const mdy = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const STAT = { pts: 'Points', reb: 'Rebounds', ast: 'Assists', stl: 'Steals', blk: 'Blocks', to: 'Turnovers', tpm: 'Threes made', dd: 'Double-double', td: 'Triple-double', bonus_pt_40p: '40+ point game', bonus_pt_50p: '50+ point game', bonus_ast_15p: '15+ assist game', bonus_reb_20p: '20+ rebound game', tf: 'Technical foul', ff: 'Flagrant foul', fgm: 'Shots made', fga: 'Shots taken', fgmi: 'Shots missed', ftm: 'Free throws made', fta: 'Free throws taken', ftmi: 'Free throws missed', tpa: 'Threes taken', tpmi: 'Threes missed', oreb: 'Offensive rebounds', dreb: 'Defensive rebounds', pf: 'Personal fouls' };

const VERSION = 'Version 3.1, January 2, 2027'; // shown at the bottom of Scoring; change it with every update
let cfg = store.get('cfg', null), S = {}, tab = 'week', goal = store.get('goal', 'points'), sort = {}, run = 0, sub = {};

/* ---------- loading ---------- */
let blocked = false; // true when the page is open somewhere that forbids outside connections, such as an in-app preview
document.addEventListener('securitypolicyviolation', e => { if (/sleeper/.test(e.blockedURI)) blocked = true; });
const trouble = e => blocked ? 'This preview blocks connections to Sleeper, so the app cannot load any league here. Save the file and open it in Chrome, Safari or Edge, or put it online and open the link.' : /fetch|load failed|network/i.test(e.message) ? 'No answer from Sleeper. If you are viewing this inside another app, open it in Chrome, Safari or Edge instead. Otherwise check your internet, and turn off any ad blocker or VPN for this page.' : e.message + '. Wait a minute and try again.';
const cache = new Map();
async function get(url, ttl = 6e5) {
  const c = cache.get(url); if (c && Date.now() - c.t < ttl) return c.p;
  const p = (async () => { for (let i = 0; ; i++) { try { const r = await fetch(url); if (r.status === 404) return null; if (!r.ok) throw Error('Sleeper answered ' + r.status); return await r.json(); } catch (e) { if (i > 1 || blocked) throw e; await new Promise(z => setTimeout(z, 700 * (i + 1))); } } })();
  cache.set(url, { t: Date.now(), p }); p.catch(() => cache.delete(url)); return p;
}
async function pool(items, fn, n = 8) { const q = [...items]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); })); }
const reg = '?season_type=regular';

async function loadBase() {
  S.st = await get(V1 + '/state/nba');
  S.season = S.st.league_season || S.st.season; S.now = Math.max(1, S.st.display_week || S.st.week || 1);
  if (cfg.sample) return loadSample();
  const [lg, users, rosters] = await Promise.all([get(`${V1}/league/${cfg.league}`), get(`${V1}/league/${cfg.league}/users`), get(`${V1}/league/${cfg.league}/rosters`, 6e4)]);
  if (!lg) throw Error('Sleeper has no league with that ID');
  Object.assign(S, { lg, users: users || [], rosters: rosters || [], season: lg.season });
  if (S.season !== S.st.season) S.now = 25;
  S.sc = Object.keys(lg.scoring_settings || {}).length ? lg.scoring_settings : E.STANDARD;
  await loadSeason();
}
async function loadSeason() {
  const [sched, list] = await Promise.all([get(`${V2}/schedule/nba/regular/${S.season}`, 12e4), get(`${V2}/stats/nba/${S.season}${reg}`, 18e5)]);
  S.sched = sched || []; S.games = {}; S.byTeam = {};
  for (const g of S.sched) {
    if (/postp|cancel/.test(g.status)) continue;
    const st = stage(g.status); S.games[g.game_id] = st;
    for (const [a, b, home] of [[g.home, g.away, 1], [g.away, g.home, 0]]) (S.byTeam[a?.team] ||= []).push({ date: g.date, week: +g.week, team: a?.team, opp: b?.team, home, st, id: g.game_id, gid: g.game_id });
  }
  for (const t in S.byTeam) S.byTeam[t].sort((a, b) => a.date < b.date ? -1 : 1);
  S.last = Math.max(1, ...S.sched.map(g => +g.week || 0)); S.now = Math.min(S.now, S.last);
  S.info = {}; S.avg = {}; S.gp = {}; S.std = {}; S.mpg = {};
  for (const e of list || []) addInfo(e, true);
}
function addInfo(e, totals) {
  const p = e.player; if (!p || !/^\d+$/.test(e.player_id)) return; // whole NBA teams are listed here too, under ids like DET
  if (!S.info[e.player_id]) S.info[e.player_id] = { id: e.player_id, name: `${p.first_name || ''} ${p.last_name || ''}`.trim(), pos: p.fantasy_positions?.length ? p.fantasy_positions : [p.position].filter(Boolean), team: p.team, inj: p.injury_status, part: p.injury_body_part, exp: p.years_exp ?? 5 };
  if (totals && e.stats?.gp) { S.gp[e.player_id] = e.stats.gp; S.avg[e.player_id] = E.score(e.stats, S.sc) / e.stats.gp; S.std[e.player_id] = E.score(e.stats, E.STANDARD) / e.stats.gp; S.mpg[e.player_id] = (e.stats.sp || 0) / 60 / e.stats.gp; }
}
const who = id => S.info[id] || { id, name: 'Player ' + id, pos: [], team: null };
/* A pretend league: real players and real box scores, made-up teams. */
async function loadSample() {
  S.sc = E.STANDARD; await loadSeason();
  const slots = ['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'UTIL', 'UTIL'], names = ['Your team', 'Glass Cleaners', 'Corner Three Club', 'Full Court Mess', 'Bank Shot Bandits', 'Triple Trouble', 'Sixth Man Society', 'The Heat Checks'];
  S.lg = { name: 'Sample league', season: S.season, roster_positions: [...slots, ...Array(5).fill('BN')], scoring_settings: E.STANDARD, settings: { game_mode: 1 }, league_id: 'sample' };
  const best = Object.keys(S.avg).filter(id => S.gp[id] > S.now * 1.5 && who(id).team && !/out|ir/i.test(who(id).inj || '')).sort((a, b) => S.avg[b] - S.avg[a]).slice(0, 112);
  const teams = names.map(() => []); best.forEach((id, i) => { const r = Math.floor(i / 8), k = i % 8; teams[r % 2 ? 7 - k : k].push(id); });
  S.users = names.map((n, i) => ({ user_id: 'u' + i, display_name: n }));
  S.rosters = teams.map((players, i) => {
    const left = [...players], starters = slots.map(s => { const j = left.findIndex(id => E.fits(s, who(id).pos)); return j < 0 ? '0' : left.splice(j, 1)[0]; });
    return { roster_id: i + 1, owner_id: 'u' + i, players, starters, settings: {} };
  });
}
async function weekRows(w, kind) {
  const list = await get(`${V2}/${kind}/nba/${S.season}/${w}${reg}`, kind !== 'stats' ? 6e5 : w < S.now ? 18e5 : 6e4), m = {};
  for (const e of list || []) { addInfo(e); if (e.date) (m[e.player_id] ||= {})[e.date] = { fp: E.score(e.stats, S.sc), sp: e.stats?.sp || 0, opp: e.opponent, team: e.team, id: e.game_id, stats: e.stats || {} }; }
  return m;
}
async function matchups(w) {
  if (!cfg.sample) return await get(`${V1}/league/${cfg.league}/matchups/${w}`, w < S.now ? 36e5 : 6e4) || [];
  const rows = await weekRows(w, 'stats');
  return S.rosters.map(r => {
    const sp = r.starters.map(id => { const d = Object.entries(rows[id] || {}).filter(([, x]) => S.games[x.id] === 'done').sort((a, b) => a[0] < b[0] ? -1 : 1); return d.length ? d[d.length - 1][1].fp : 0; });
    const n = S.rosters.length, i = r.roster_id - 1, o = i === n - 1 ? (w * 4) % (n - 1) : 0, k = w % (n - 1), opp = i === n - 1 ? k : i === k ? n - 1 : (2 * k - i + 2 * (n - 1)) % (n - 1);
    return { roster_id: r.roster_id, matchup_id: Math.min(i, opp) + 1, starters: r.starters, players: r.players, starters_points: sp, points: E.r2(sp.reduce((a, b) => a + b, 0)) };
  });
}
/* A player's season, one row per team game, oldest first. */
async function log(id, season = S.season) {
  const raw = await get(`${V0}/stats/nba/player/${encodeURIComponent(id)}${reg}&season=${season}&grouping=week`, season === S.season ? 6e5 : 864e5), out = [];
  if (raw && !Array.isArray(raw)) for (const w in raw) for (const g of raw[w] || []) {
    if (!g?.date || (season === S.season ? S.games[g.game_id] !== 'done' : false)) continue;
    const sp = g.stats?.sp || 0; out.push({ date: g.date, week: +w, opp: g.opponent, away: g.is_away_team, sp, played: sp > 0, fp: E.score(g.stats, S.sc), stats: g.stats || {} });
  }
  return out.sort((a, b) => a.date < b.date ? -1 : 1);
}
/* Exact tip-off times and up-to-the-minute game status. Sleeper's schedule feed has only dates and can run 10 to 20
   minutes behind during games, so these come from the address its own app uses. That one is undocumented: if it
   ever stops answering, the app falls back to the schedule and shows days instead of times. */
const askTips = new Map(), stage = x => x === 'complete' ? 'done' : x === 'pre_game' ? 'pre' : 'live';
async function tips(w) {
  const k = S.season + ':' + w, old = askTips.get(k); S.tips ||= {};
  if (!old || Date.now() - old.t > 3e4) { const p = fetch(V2 + '/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: `query { scores(sport: "nba", season_type: "regular", season: "${+S.season}", week: ${+w}) { game_id start_time status } }` }) }).then(r => r.json()).then(j => j.data.scores).catch(() => { askTips.delete(k); return []; }); askTips.set(k, { t: Date.now(), p }); }
  const now = {}; for (const g of await askTips.get(k)?.p || []) { if (g.start_time) S.tips[g.game_id] = new Date(g.start_time); if (g.status && g.game_id in S.games && !/postp|cancel/.test(g.status)) S.games[g.game_id] = now[g.game_id] = stage(g.status); }
  for (const t in S.byTeam) for (const g of S.byTeam[t]) if (now[g.gid]) g.st = now[g.gid];
}
const tipOf = g => S.tips?.[g.gid] || null, localDay = t => t.toLocaleDateString('en-CA');
const when = g => { const t = tipOf(g); return t ? `${t.toLocaleDateString('en-US', { weekday: 'short' })} ${t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : dow(g.date); };
const isToday = g => { const t = tipOf(g), n = new Date(); return t ? localDay(t) === localDay(n) : g.date === n.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); };
const prev = () => String(S.season - 1);
async function form(id, deep) {
  const [a, b] = await Promise.all([log(id).catch(() => []), deep ? log(id, prev()).catch(() => []) : []]);
  const now = a.filter(g => g.played).map(g => g.fp), old = b.filter(g => g.played).map(g => g.fp), recent = a.slice(-15);
  return { now, all: old.concat(now), missed: recent.filter(g => !g.played).length, sat: recent.length > 0 && !recent[recent.length - 1].played };
}

/* ---------- a week for one player ---------- */
function weekGames(id, w, stats, proj, fm) {
  const p = who(id), team = S.byTeam[p.team] || [], rows = stats[id] || {}, list = team.filter(g => g.week === w).map(g => ({ ...g }));
  for (const d in rows) if (!list.some(g => g.date === d) && rows[d].sp) list.push({ date: d, opp: rows[d].opp, st: S.games[rows[d].id] || 'done' });
  list.sort((a, b) => a.date < b.date ? -1 : 1);
  const base = fm && fm.all.length ? E.avg(fm.all.slice(-25)) : S.avg[id] || 0, sh = E.shape(fm ? fm.all : []); let ahead = 0;
  return list.map(g => {
    const r = rows[g.date];
    if (g.st !== 'pre') return { ...g, fp: r?.fp || 0, played: (r?.sp || 0) > 0, stats: r?.stats };
    const q = proj[id]?.[g.date], mean = E.expect(q && q.sp > 0 ? q.fp : 0, base);
    const sit = E.sitChance(p.inj, fm?.missed || 0, ahead++, team.some(x => x.date === shift(g.date, -1)), fm?.sat ? .3 : 0);
    return { ...E.makeGame(mean, sh, sit, g), id };
  });
}
const nameOf = rid => { const r = S.rosters.find(x => x.roster_id === rid), u = S.users.find(x => x.user_id === r?.owner_id); return u?.metadata?.team_name?.trim() || u?.display_name || 'Team ' + rid; };
const markKey = (w, rid = cfg.roster) => `marks:${cfg.league}:${rid}:${w}`;

/* When each player joined their team this week, from adds, waivers and trades. */
async function joined(w) {
  const J = {}; if (cfg.sample) return J;
  for (const t of await get(`${V1}/league/${cfg.league}/transactions/${w}`, 6e4).catch(() => null) || []) if (t.status === 'complete') for (const id in t.adds || {}) { const k = t.adds[id] + ':' + id, at = t.status_updated || t.created; if (at > (J[k] || 0)) J[k] = at; }
  return J;
}
/* More readings of this week's scores, because one alone can miss a lock (see settle in the engine). */
const readings = async w => cfg.sample || w !== S.now ? [] : (await Promise.all([1, 2, 3, 4].map(n => get(`${V1}/league/${cfg.league}/matchups/${w}?reading=${n}`, 6e4).catch(() => null)))).filter(Array.isArray);
async function buildWeek(w) {
  const [ms, stats, proj, join] = await Promise.all([matchups(w), weekRows(w, 'stats'), w >= S.now ? weekRows(w, 'projections') : {}, joined(w), tips(w)]), extra = await readings(w), seenKey = `seen:${cfg.league}:${w}`, seen = store.get(seenKey, {});
  const me = ms.find(m => m.roster_id === cfg.roster), opp = me?.matchup_id != null ? ms.find(m => m.matchup_id === me.matchup_id && m.roster_id !== cfg.roster) : null;
  const names = S.lg.roster_positions.filter(p => !/^(BN|IR|TAXI)$/.test(p)), forms = {};
  const need = [...new Set([...(me?.players || []), ...(opp?.players || [])])].filter(id => id !== '0');
  await pool(need, async id => { forms[id] = await form(id, (me?.players || []).includes(id)); });
  const side = m => {
    if (!m) return { slots: [], bench: [] };
    const marks = store.get(markKey(w, m.roster_id), {});
    const r = S.rosters.find(x => x.roster_id === m.roster_id), off = new Set([...(r?.reserve || []), ...(r?.taxi || [])]), st = m.starters || [];
    const slots = names.map((slot, i) => {
      const id = st[i]; if (!id || id === '0') return { slot, id: null, state: 'empty', open: true, score: null, games: [], all: [] };
      const { games: all, early } = E.sinceJoin(weekGames(id, w, stats, proj, forms[id]).map(g => ({ ...g, at: tipOf(g)?.getTime() })), join[m.roster_id + ':' + id]);
      // A mark is {d: date, s: score}; older ones are just the score. One made on a game that cannot count is ignored.
      const raw = marks[id], g = raw?.d && all.find(g => g.date === raw.d && g.played), k = raw == null || raw.no ? null : raw.d ? g ? g.fp : null : early.length && !E.credited(raw, all, early) ? null : raw;
      const key = m.roster_id + ':' + id, kept = all.find(g => g.date === seen[key] && g.played);
      let bank = m.starters_points?.[i] || 0;
      if (raw?.no) bank = E.unlocked(all); // you said it is not locked
      else if (w === S.now && !cfg.sample) {
        const V = [bank, ...extra.map(R => { const x = R.find(x => x.roster_id === m.roster_id); return x?.starters?.[i] === id ? x.starters_points?.[i] : 0; }), ...(kept ? [kept.fp] : [])].map(v => E.credited(v || 0, all, early)); bank = E.settle(V, all);
      }
      const s = E.slotState(E.credited(bank, all, early), all, k);
      if (s.state === 'locked' && s.how === 'sleeper' && w === S.now) { const g = all.find(g => g.played && E.same(g.fp, s.score)); if (g && seen[key] !== g.date) { seen[key] = g.date; store.set(seenKey, seen); } }
      return { slot, id, ...s, open: s.state !== 'locked', all, early, lockDay: k != null ? raw.d : null, said: !!raw?.no, games: all.filter(g => g.st === 'pre'), form: forms[id] };
    });
    for (const s of slots) if (s.state === 'live') { const g = s.all.find(x => x.st === 'live'), m2 = Math.max(S.avg[s.id] || 0, s.score); s.games.unshift({ ...E.makeGame(m2, E.shape(forms[s.id]?.all || []), 0, g), id: s.id }); s.games[0].x = s.games[0].x.map(x => Math.max(x, s.score)); }
    const bench = (m.players || []).filter(id => !st.includes(id) && !off.has(id)).map(id => ({ id, pos: who(id).pos, games: isOut(id) ? [] : weekGames(id, w, stats, proj, forms[id]).filter(g => g.st === 'pre'), form: forms[id] }));
    E.assignBench(slots, bench); return { slots, bench };
  };
  const A = side(me), B = side(opp), res = E.decide(A.slots, B.slots, goal);
  return { w, me, opp, A, B, res, past: w < S.now };
}

/* ---------- official results ----------
   For finished Lock-In weeks Sleeper's matchups feed returns different points each time it is asked, so points
   from it are never shown. What is steady: each roster's W/L string (one letter per week, two in leagues that
   also play the median), its season totals, and who played whom. */
async function official() {
  if (S.off) return S.off;
  const first = S.lg.settings?.start_week || 1, R = Object.fromEntries(S.rosters.map(r => [r.roster_id, r])), full = (st, k) => (st?.[k] || 0) + (st?.[k + '_decimal'] || 0) / 100;
  if (cfg.sample) { // made-up league: work everything out here
    const weeks = Array.from({ length: Math.max(0, S.now - 1) }, (_, i) => i + 1), P = {}, T = {}; await pool(weeks, async w => { P[w] = await matchups(w); });
    const find = (id, w) => { const m = P[w]?.find(x => x.roster_id === id); return [m, m && P[w].find(x => x !== m && x.matchup_id === m.matchup_id)]; };
    const result = (id, w) => { const [m, o] = find(id, w); return !m || !o ? null : m.points > o.points ? 'W' : m.points < o.points ? 'L' : 'T'; };
    for (const id in R) { const t = T[id] = { w: 0, l: 0, t: 0, pf: 0, pa: 0 }; for (const w of weeks) { const [m, o] = find(+id, w), x = result(+id, w); if (x) t[x.toLowerCase()]++; t.pf += m?.points || 0; t.pa += o?.points || 0; } }
    return S.off = { trust: true, weeks, result, season: id => T[id], score: (id, w) => find(id, w)[0]?.points ?? null };
  }
  const rec = id => String(R[id]?.metadata?.record || ''), step = S.lg.settings?.league_average_match ? 2 : 1, n = Math.max(0, ...S.rosters.map(r => Math.floor(rec(r.roster_id).length / step)));
  const weeks = Array.from({ length: n }, (_, i) => first + i), last = first + n - 1, k = 'totals:' + cfg.league, saved = store.get(k, {});
  // Season totals saved after each week: the difference between two of them is that week's official score.
  if (n) { saved[last] = Object.fromEntries(S.rosters.map(r => [r.roster_id, full(r.settings, 'fpts')])); saved[first - 1] = Object.fromEntries(S.rosters.map(r => [r.roster_id, 0])); store.set(k, saved); }
  return S.off = { trust: false, weeks, result: (id, w) => rec(id)[(w - first) * step] || null,
    season: id => { const st = R[id]?.settings; return { w: st?.wins || 0, l: st?.losses || 0, t: st?.ties || 0, pf: full(st, 'fpts'), pa: full(st, 'fpts_against') }; },
    score: (id, w) => { const a = saved[w - 1]?.[id], b = saved[w]?.[id]; return a == null || b == null ? null : E.r2(b - a); } };
}

/* ---------- ratings ---------- */
const slotsOf = () => S.lg.roster_positions.filter(p => !/^(BN|IR|TAXI)$/.test(p));
async function rate() {
  if (S.R) return S.R;
  const wks = [3, 2, 1, 0].map(k => S.now - k).filter(w => w > 0), [proj, ...rows] = await Promise.all([get(`${V2}/projections/nba/${S.season}${reg}`, 36e5).catch(() => []), ...wks.map(w => weekRows(w, 'stats'))]);
  const P = {}; for (const e of proj || []) if (e.stats?.sp > 0 && e.stats?.pts > 0) P[e.player_id] = E.score(e.stats, S.sc) / (e.stats.gp || 1);
  const R = {}, played = {};
  for (const m of rows) for (const id in m) for (const d of Object.keys(m[id]).sort()) if (m[id][d].sp > 0 && S.games[m[id][d].id] === 'done') (played[id] ||= []).push(m[id][d].fp);
  for (const id in S.info) {
    if (!who(id).team || !(S.avg[id] > 0 || P[id] > 0)) continue;
    const fps = played[id] || [], due = (S.byTeam[who(id).team] || []).filter(g => g.st === 'done' && wks.includes(g.week)).length;
    const season = S.gp[id] >= 3 ? S.avg[id] : null, recent = fps.length >= 3 ? E.avg(fps) : null, lvl = E.trueLevel(season, recent, P[id]);
    const miss = due ? Math.max(0, due - fps.length) * 15 / due : 0; R[id] = { lvl, season, recent, fps, miss, v: E.weekValue(lvl, fps, miss) };
  }
  const n = S.rosters.length || 10, { rate, spare } = E.rater(Object.values(R).map(x => x.v), n * slotsOf().length, n * S.lg.roster_positions.filter(p => p !== 'IR').length);
  for (const id in R) R[id].r = rate(R[id].v);
  S.spare = spare; return S.R = R;
}
/* ---------- who is on the way up ---------- */
const isOut = id => /^(out|ir|sus|ofs|nba)/i.test(who(id).inj || '');
async function outlook() {
  if (S.look) return S.look;
  const wks = [4, 3, 2, 1, 0].map(n => S.now - n).filter(w => w > 0), [old, ...rows] = await Promise.all([get(`${V2}/stats/nba/${prev()}${reg}`, 864e5).catch(() => []), ...wks.map(w => weekRows(w, 'stats'))]);
  const last = {}; for (const e of old || []) if (e.stats?.gp >= 10) last[e.player_id] = E.score(e.stats, S.sc) / e.stats.gp;
  const done = {}, end = S.sched.filter(g => g.status === 'complete').reduce((m, g) => g.date > m ? g.date : m, ''), from = end ? shift(end, -28) : '';
  for (const t in S.byTeam) done[t] = S.byTeam[t].filter(g => g.st === 'done' && g.date > from).map(g => g.date);
  const played = {}; for (const m of rows) for (const id in m) for (const d in m[id]) { const g = m[id][d]; if (g.sp > 0 && d > from && S.games[g.id] === 'done') (played[id] ||= []).push({ d, t: g.team, m: g.sp / 60, fp: g.fp }); }
  const L = Object.keys(S.avg).filter(id => who(id).team && S.gp[id]).map(id => ({ id, team: who(id).team, pos: who(id).pos, exp: who(id).exp, avg: S.avg[id], mpg: S.mpg[id], gp: S.gp[id], prev: last[id] ?? null, listed: isOut(id), games: (played[id] || []).sort((a, b) => a.d < b.d ? -1 : 1) }));
  const near = []; for (const m of rows) for (const id in m) for (const d in m[id]) { const g = m[id][d]; if (g.sp > 0 && d > from && S.games[g.id] === 'done') near.push({ opp: g.opp, date: d, fp: g.fp }); } S.soft = E.softness(near);
  const big = Object.keys(S.std).filter(id => S.gp[id] >= 3).sort((a, b) => S.std[b] - S.std[a]).slice(0, 150), k = E.avg(big.map(id => S.avg[id])) / E.avg(big.map(id => S.std[id])) || 1, O = E.outlook(L, done, k);
  const now = L.filter(p => p.games.length >= 3).map(p => .75 * p.avg + .25 * E.avg(p.games.map(g => g.fp))).sort((a, b) => b - a), bar = now[Math.min(now.length, (S.rosters.length || 10) * slotsOf().length) - 1] || 0;
  for (const id in O) O[id].chance = E.reach(O[id].pred, bar, k);
  return S.look = O;
}
/* Weeks ahead: how many games, against whom, and what that is worth in a Lock-In slot. */
const gamesIn = (id, w) => (S.byTeam[who(id).team] || []).filter(g => g.week === w && g.st === 'pre');
const worthIn = (id, w, flat) => { const q = S.R[id], m = S.look?.[id]?.pred && w <= S.now + 4 ? S.look[id].pred : q?.lvl; return q && m ? E.weekValue(m, q.fps, q.miss, flat ? [1, 1, 1] : gamesIn(id, w).map(g => S.soft?.[g.opp] || 1)) : 0; };
function finals() { // the league's playoff weeks
  const t = S.lg.settings || {}, a = t.playoff_week_start; if (!a || cfg.sample) return [];
  const n = Math.ceil(Math.log2(t.playoff_teams || 4)), k = t.playoff_round_type === 2 ? n * 2 : t.playoff_round_type === 1 ? n + 1 : n;
  return Array.from({ length: k }, (_, i) => a + i).filter(w => w <= S.last && w >= S.now);
}
const nextWeeks = () => [1, 2, 3, 4].map(k => S.now + k).filter(w => w <= S.last);
const active = () => { const r = S.rosters.find(r => r.roster_id === cfg.roster), off = new Set([...(r?.reserve || []), ...(r?.taxi || [])]); return { r, ids: (r?.players || []).filter(id => !off.has(id)) }; };
const taken = () => new Set(S.rosters.flatMap(r => [...(r.players || []), ...(r.reserve || []), ...(r.taxi || [])]));
function irMoves() { // injured players who could free a roster spot
  const { r, ids } = active(), t = S.lg.settings || {}, room = (t.reserve_slots || 0) - (r?.reserve || []).length; if (room <= 0) return [];
  const on = new Set(r.starters || []); return ids.filter(id => { if (on.has(id)) return false; const x = (who(id).inj || '').toLowerCase(); return x === 'ir' || (x === 'out' && t.reserve_allow_out) || (/^sus/.test(x) && t.reserve_allow_sus); }).sort((a, b) => val(b) - val(a)).slice(0, room);
}
const nth = n => ['Rookie', 'Second', 'Third', 'Fourth'][n];
function why(id) {
  const o = S.look?.[id]; if (!o) return []; const x = o.x, R = [], n = i => esc(who(i).name), a = S.avg[id];
  if (x.mins >= 3) R.push([1, `Playing more: ${Math.round(o.m5)} minutes a night over the last five games, ${Math.round(S.mpg[id])} for the season.`]);
  if (o.wo.d >= .8) R.push([1, `Averages ${f1(o.wo.m)} in ${o.wo.n} recent games without ${n(o.wo.id)}, who ${isOut(o.wo.id) ? 'is out' : 'has been missing games'}.`]);
  else if (o.outId) R.push([x.mins >= 1 ? 1 : 0, `${n(o.outId)} ${isOut(o.outId) ? 'is out' : 'has been missing games'}, which can open up minutes.`]);
  if (o.f5 - a >= 2) R.push([1, `${f1(o.f5)} fantasy points a game over the last five.`]);
  if (x.last >= 2) R.push([1, `Averaged ${f1(o.prev)} last season, so there is room to climb.`]);
  if (x.rise3) R.push([0, `${nth(who(id).exp)} season, often a step-up year.`]);
  const C = [];
  if (o.wb.d >= .8) C.push(`${n(o.wb.id)} is back, so the bigger role may shrink.`); else if (x.back > 0 && o.backId) C.push(`${n(o.backId)} just came back and may take some minutes.`);
  if (x.mins <= -3) C.push(`Playing less: ${Math.round(o.m5)} minutes a night lately, ${Math.round(S.mpg[id])} for the season.`);
  return [...R.sort((p, q) => q[0] - p[0]).slice(0, 3).map(z => [z[1]]), ...C.slice(0, 1).map(z => [z, 1])];
}
const whyList = id => { const w = why(id); return w.length ? `<ul class="why">${w.map(([t, bad]) => `<li${bad ? ' class="bad"' : ''}>${bad ? '<b>Watch out:</b> ' : ''}${t}</li>`).join('')}</ul>` : ''; };
const more = (t, html) => `<details class="more"><summary>${t}</summary>${html}</details>`;
const seg = (k, list) => { const on = list.some(x => x[0] === sub[k]) ? sub[k] : list[0][0]; sub[k] = on; return `<div class="sub" role="group" aria-label="Show">${list.map(([v, t]) => `<button data-sub="${k}:${v}" aria-pressed="${v === on}">${t}</button>`).join('')}</div>`; };
const riser = id => { const o = S.look[id]; return `<article class="card">${pl(id)}${duel([['Next 4 weeks', o.pred], ['Season', S.avg[id]]], 0).replace('class="w"', 'class="g"')}${whyList(id)}<div class="foot"><small><b>${pct(o.chance)}</b> chance to average like a starter in your league</small></div></article>`; };

const rt = id => S.R?.[id]?.r ?? null, val = id => S.R?.[id]?.v ?? 0;
const TIER = [[90, 't5', 'Superstar'], [80, 't4', 'Star'], [70, 't3', 'Strong starter'], [60, 't2', 'Starter'], [45, '', 'Bench'], [0, 't0', 'Free agent']], tier = r => TIER.find(t => r >= t[0]);
const tile = (id, cls = '') => { const r = rt(id); return r == null ? `<span class="rt t0 ${cls}" title="No rating">–</span>` : `<span class="rt ${tier(r)[1]} ${cls}" title="${tier(r)[2]}, rated ${r} out of 100">${r}</span>`; };
const key = () => `<div class="key">${TIER.map(([n, c, t], i) => `<span><i class="rt ${c}"></i>${t}${i < 5 ? ' ' + n + '+' : ''}</span>`).join('')}</div>`;
const pl = (id, sub, cls = '') => `<div class="pl">${cls === null ? '' : tile(id, cls)}<div><button class="link" data-p="${id}">${esc(who(id).name)}</button><small>${sub ?? `${esc(who(id).pos.join('/'))}, ${esc(who(id).team || 'no team')}`}${who(id).inj ? ` <span class="tag">${esc(who(id).inj)}</span>` : ''}</small></div></div>`;

/* ---------- drawing ---------- */
const busy = t => `<div class="busy" role="status"><p>${t}</p><i></i><i></i><i></i></div>`;
const dayList = (gs, early = []) => `<div class="days">${early.filter(g => g.played).map(g => `<span class="d"><s>${dow(g.date)} ${f1(g.fp)}</s> before pickup</span>`).join('')}${gs.map(g => `<span class="${g.st === 'pre' ? '' : 'd'}">${dow(g.date)} <b>${g.st === 'pre' ? (g.p >= .6 ? 'likely out' : '~' + Math.round(g.mean)) : g.st === 'live' ? f1(g.fp) + ' live' : g.played ? f1(g.fp) : 'sat'}</b></span>`).join('') || (early.length ? '' : '<span>No games</span>')}</div>`;
/* Which finished game was locked? Works after the fact too. */
function which(s, theirs) {
  const L = s.all.filter(g => g.st === 'done' && g.played), set = s.state === 'locked' && s.how === 'you', on = g => s.state === 'locked' && (s.lockDay ? g.date === s.lockDay : E.same(g.fp, s.score)), o = theirs ? 'data-opp' : '';
  if (!L.length || (!theirs && L.length < 2 && s.state !== 'live' && s.state !== 'waiting')) return '';
  return `<div class="which" role="group" aria-label="${theirs ? 'Which game did they lock?' : 'Which game did you lock?'}"><p>${theirs ? 'Which game did they lock?' : 'Locked a different game? Tap it.'}</p>${L.map(g => `<button ${o} data-mark="${s.id}" data-date="${g.date}" aria-pressed="${on(g)}">${dow(g.date)} <b>${f1(g.fp)}</b></button>`).join('')}${s.state === 'locked' ? `<button ${o} data-unmark="${s.id}"${set ? '' : ' data-no'}>${theirs || !set ? 'Not locked' : 'Undo'}</button>` : ''}</div>`;
}
const opens = (id, sub, n, label, body) => `<details class="row" data-row="${id}"><summary>${tile(id)}<span class="who"><b>${esc(who(id).name)}</b><small>${sub}${who(id).inj ? ` <span class="tag">${esc(who(id).inj)}</span>` : ''}</small></span><span class="num"><b>${n}</b><small>${label}</small></span></summary><div class="in2">${body}<button class="link" data-p="${id}">See every game</button></div></details>`;
const plays = s => { const L = s.games.filter(g => g.st === 'pre'); return L.length ? 'plays ' + [...new Set(L.map(g => isToday(g) ? 'today' : dow(g.date)))].join(', ') : 'no games left'; };
const lockNote = s => s.how === 'you' ? `locked${s.lockDay ? ' ' + dow(s.lockDay) : ''}` : 'locked on Sleeper';
const duel = (rows, hot) => { const top = Math.max(1, ...rows.map(r => r[1])); return `<div class="duel">${rows.map(([t, v], i) => `<span>${t}</span><i class="${i === hot ? (t === 'Waiting' ? 'g' : 'w') : ''}" style="width:${Math.max(1, v / top * 100)}%"></i><b>${f1(v)}</b>`).join('')}</div>`; };
function card(s, past) {
  if (!s.id) return `<div class="card"><h3>Empty ${esc(s.slot)} slot</h3><p>${s.help?.length ? `Start ${s.help.map(b => esc(who(b.id).name)).join(', then ')} here.` : 'Nobody on your bench fits here.'}</p></div>`;
  const next = s.games[0], subs = (s.help || []).map(b => `${esc(who(b.id).name)} (${b.games.map(g => dow(g.date)).join(', ')})`).join(' and '), mk = cls => `<button class="${cls}" data-mark="${s.id}">I locked this</button>`;
  let mid = '', note = '', btn = '';
  if (past) { const best = ['Best', Math.max(0, ...s.all.map(g => g.fp || 0))]; mid = S.off.trust ? duel([['Counted', s.score ?? 0], best], 0) : duel([best], -1); }
  else if (s.call === 'lock' || s.call === 'pass') {
    mid = duel([['In hand', s.score], ['Waiting', s.wait]], s.call === 'lock' ? 0 : 1); btn = mk(s.call === 'lock' ? 'go' : '');
    note = `${pct(E.beatChance(s.plan.games, s.score))} chance to beat ${f1(s.score)}${s.winLock != null && B() ? `<br>Win odds: ${pct(s.winLock)} lock, ${pct(s.winPass)} wait` : ''}`;
  } else if (s.state === 'locked') { mid = duel([['Locked', s.score]], -1); note = s.how === 'you' ? 'Marked by you' : 'Seen on Sleeper'; if (s.how === 'you' && !which(s)) btn = `<button data-unmark="${s.id}">Undo</button>`; }
  else if (s.state === 'live') { mid = duel([['So far', s.score]], -1); note = 'Playing now'; }
  else if (s.call === 'final') { mid = duel([['Final', s.score]], -1); note = 'No games left'; }
  else if (s.plan?.games.length) { mid = duel([['Worth', s.plan.value]], -1); note = s.plan.games.length > 1 && isFinite(s.plan.cut[0]) ? `Lock the next game at ${f1(s.plan.cut[0])} or more` : 'One game left, so it counts whatever happens'; if (s.uncounted) note += '<br>An earlier game did not count for this slot'; }
  else note = 'No games left this week';
  if (!past && next && s.call === 'lock') note = `Lock before ${when(next)}<br>` + note;
  if (!past && subs && s.state !== 'locked' && s.call !== 'lock') note += `<br>Also use your bench: ${subs}`;
  const foot = note || btn ? `<div class="foot"><small>${note}</small>${btn}</div>` : '';
  if (!past) { const live = s.state === 'live', has = s.score != null && (live || s.call || s.state === 'locked'), n = has ? f1(s.score) : s.plan?.games.length ? '~' + Math.round(s.plan.value) : '–';
    return opens(s.id, `${esc(s.slot)}, ${plays(s)}`, n, s.state === 'locked' ? lockNote(s) : live ? 'playing now' : s.call === 'final' ? 'final' : has ? 'in hand' : 'expected', `${mid}${dayList(s.all, s.early)}${foot}${which(s)}`); }
  return `<div class="card">${pl(s.id, `${esc(s.slot)}, ${esc(who(s.id).team || 'no team')}`)}${mid}${dayList(s.all, s.early)}${foot}</div>`;
}
const B = () => S.wk?.opp;
const theirRow = s => { const has = s.score != null; return opens(s.id, `${esc(s.slot)}, ${plays(s)}`, has ? f1(s.score) : s.plan?.games.length ? '~' + Math.round(s.plan.value) : '–', s.state === 'locked' ? lockNote(s) : s.state === 'live' ? 'playing now' : s.call === 'final' ? 'final' : has ? 'not locked' : 'expected', `${dayList(s.all, s.early)}${s.state === 'locked' || !s.games.length ? '' : `<p class="mute">Likely ends near ${f1(s.call === 'lock' ? s.score : s.plan?.value)}.</p>`}${which(s, true)}`); };
const list = rows => `<ul class="hits">${rows.map(([left, n, label, btn]) => `<li>${left}<span><b>${n}</b>${label ? `<small>${label}</small>` : ''}${btn || ''}</span></li>`).join('')}</ul>`;
/* What needs doing, soonest first. */
function todo(k) {
  const T = [], name = id => esc(who(id).name), at = g => tipOf(g) || new Date(g.date + 'T23:59:00Z'), days = gs => [...new Set(gs.map(g => isToday(g) ? 'today' : dow(g.date)))].join(' and ');
  for (const s of k.A.slots) {
    const g = s.games[0];
    if (s.call === 'lock' && g) T.push({ id: s.id, at: at(g), now: isToday(g), t: `Lock ${name(s.id)} at ${f1(s.score)}`, d: `By tip-off ${when(g)}. Waiting is worth about ${f1(s.wait)}.`, b: `<button class="go" data-mark="${s.id}">I locked this</button>` });
    if (s.open && s.call !== 'lock') for (const b of s.help || []) { const use = s.plan.games.filter(x => x.id === b.id); if (!use.length) continue; T.push({ id: b.id, at: at(use[0]), now: isToday(use[0]), t: `Start ${name(b.id)} at ${esc(s.slot)} ${/today/.test(days(use)) ? '' : 'on '}${days(use)}`, d: s.id ? (s.state === 'live' ? `${name(s.id)} is playing now. Swap before ${when(use[0])}, but only if that score is not worth locking.` : g && g.id === s.id && g.date < use[0].date ? `${name(s.id)} plays first, ${isToday(g) ? 'today' : 'on ' + dow(g.date)}. Swap before ${when(use[0])}, but only if that score is not worth locking.` : `${name(s.id)} ${g ? `next plays ${isToday(g) ? 'today' : dow(g.date)}` : 'has no games left'}. Swap before ${when(use[0])}.`) : `That slot is empty. Set it before ${when(use[0])}.` }); }
    if (s.id && isOut(s.id) && s.state === 'waiting' && g && !(s.help || []).length) T.push({ id: s.id, at: at(g), now: false, t: `Replace ${name(s.id)} at ${esc(s.slot)}`, d: 'Listed as out, and nobody on your bench helps there.', b: '<button data-tab="free" data-open="moves">Find a pickup</button>' });
  }
  T.sort((a, b) => a.at - b.at);
  for (const id of cfg.sample ? [] : irMoves()) T.push({ id, t: `Move ${name(id)} to your injured spot`, d: 'That opens a roster spot for a pickup.', b: '<button data-tab="free" data-open="moves">Find a pickup</button>' });
  return T;
}
function drawTodo(k) {
  const T = todo(k), today = T.filter(x => x.now).length, wait = k.A.slots.filter(s => s.call === 'pass'), live = k.A.slots.filter(s => s.state === 'live').length, next = k.A.slots.filter(s => s.open).flatMap(s => s.games.filter(g => g.st === 'pre')).sort((a, b) => a.date < b.date ? -1 : 1)[0];
  const title = today ? `${today} ${today === 1 ? 'thing' : 'things'} to do today` : T.length ? 'Nothing urgent today' : 'You are all set';
  return `<section class="todo" aria-label="To do"><h2>${title}</h2>${T.length ? `<ul>${T.map(x => `<li class="${x.now ? 'now' : ''}">${tile(x.id, 's')}<div><b>${x.t}</b><small>${x.d}</small></div>${x.b || ''}</li>`).join('')}</ul>` : ''}
  <p class="mute">${live ? `${live} of your starters ${live === 1 ? 'is' : 'are'} playing now. ` : ''}${wait.length ? `Keep waiting on ${wait.map(s => esc(who(s.id).name)).join(', ')}.` : T.length ? '' : next ? `Your next game is ${when(next)}.` : 'No games left this week.'}</p>
  ${reminders(k).length ? '<button id="remind">Add lock reminders to my calendar</button>' : ''}</section>`;
}
/* One reminder per tip-off that ends a chance to lock. */
function reminders(k) {
  const by = {}, now = Date.now();
  for (const s of k.A.slots) { if (!s.id || s.state === 'locked') continue; const all = s.all.filter(g => g.st !== 'done' || g.played); all.forEach((g, i) => { const t = tipOf(g); if (i > 0 && g.st === 'pre' && t && t - now > 36e5) (by[+t] ||= []).push(s.id); }); }
  return Object.entries(by).sort((a, b) => a[0] - b[0]).map(([t, ids]) => ({ at: new Date(+t), title: `Lock check: ${ids.map(id => who(id).name).join(', ')}`, text: `Last chance to lock the previous score on Sleeper before this game starts. Check the app for advice.${/^https/.test(location.href) ? '\n' + location.origin : ''}` }));
}
function saveReminders() {
  const u = URL.createObjectURL(new Blob([E.calendar(reminders(S.wk))], { type: 'text/calendar;charset=utf-8' })), a = document.createElement('a'); a.href = u; a.download = `lock-reminders-week-${S.wk.w}.ics`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 6e4);
  const b = $('remind'); if (b) b.insertAdjacentHTML('afterend', '<p class="mute" role="status"><small>Open the downloaded file to add the reminders. Each alert comes 45 minutes before tip-off. If you swap players, add them again.</small></p>'), b.remove();
}
function ahead() {
  const P = finals(), W = [...new Set([...nextWeeks(), ...P])], { ids } = active(), slots = slotsOf(); if (!W.length) return '<p class="note">The season has no more weeks after this one.</p>';
  const mine = ids.filter(id => S.R[id]).sort((a, b) => val(b) - val(a)), fit = mine.filter(id => !isOut(id)), tot = w => E.teamValue(fit.map(id => ({ id, pos: who(id).pos, v: worthIn(id, w) })), slots, 0), T = W.map(tot), mid = E.avg(T), hi = W[T.indexOf(Math.max(...T))], lo = W[T.indexOf(Math.min(...T))];
  const cls = (v, base) => !base ? '' : v / base >= 1.05 ? 'up' : v / base <= .93 ? 'dn' : '', head = W.map(w => `<th class="${P.includes(w) ? 'po' : ''}"><span class="sr">Week </span>${w}</th>`).join('');
  const own = taken(), best = P.length ? Object.keys(S.R).filter(id => !own.has(id) && !isOut(id)).sort((a, b) => val(b) - val(a)).slice(0, 60).map(id => ({ id, v: E.avg(P.map(w => worthIn(id, w))), n: P.map(w => gamesIn(id, w).length) })).sort((a, b) => b.v - a.v).slice(0, 5) : [];
  return `<h2>Look ahead</h2><p class="mute">Games each player has in the coming weeks${P.length ? `, including your playoffs (weeks ${P[0]} to ${P[P.length - 1]})` : ''}. More games means more chances at a big score.</p>
  <div class="facts"><div><b>Week ${hi}</b><span>your strongest, about ${Math.round(Math.max(...T))}</span></div><div><b>Week ${lo}</b><span>your thinnest, about ${Math.round(Math.min(...T))}</span></div></div>
  <div class="scroll"><table class="grid"><tr><th>Week</th>${head}</tr><tr class="me"><td>Your lineup</td>${T.map(t => `<td class="${cls(t, mid)}">${Math.round(t)}</td>`).join('')}</tr>${mine.map(id => `<tr><td><button class="link" data-p="${id}">${esc(who(id).name)}</button>${isOut(id) ? ' <span class="tag">Out</span>' : ''}</td>${W.map(w => `<td class="${cls(worthIn(id, w), worthIn(id, w, true))}">${gamesIn(id, w).length}</td>`).join('')}</tr>`).join('')}</table></div>
  <div class="key" style="margin-top:12px"><span><i class="up"></i>Good week</span><span><i class="dn"></i>Thin week</span>${P.length ? '<span><i class="po"></i>Playoffs</span>' : ''}</div>
  ${best.length ? `<section><h3>Free agents with good playoff weeks</h3>${list(best.map(x => [pl(x.id), f1(x.v), `a week, ${x.n.join(', ')} games`]))}</section>` : ''}
  ${more('How this is worked out', '<p class="mute">Each week uses the number of games and how many fantasy points those opponents have allowed over the last four weeks. Players who are out are left out of your lineup total, and schedules can still change. In three past seasons, adding the opponents made later weeks slightly easier to predict.</p>')}`;
}
function drawScore() {
  const box = $('score'), k = S.wk; box.hidden = tab !== 'week' || sub.week === 'ahead'; if (box.hidden) return;
  if (!k?.me) { box.innerHTML = '<div class="wrap solo">No matchup for this week yet.</div>'; return; }
  const n = L => L.filter(s => s.state === 'locked' || s.call === 'final').length, tot = k.A.slots.length;
  const final = id => { const x = S.off?.score(id, k.w); return x != null ? f1(x) : { W: 'Won', L: 'Lost', T: 'Tied' }[S.off?.result(id, k.w)] || '–'; };
  const team = (m, side, v) => `<div><span>${esc(nameOf(m.roster_id))}</span><b>${k.past ? final(m.roster_id) : f1(v)}</b><small>${k.past ? (S.off?.score(m.roster_id, k.w) != null ? 'final score' : S.off?.result(m.roster_id, k.w) ? 'official result' : 'no official result yet') : `expected<br>${f1(side.slots.reduce((t, s) => t + (s.score || 0), 0))} now, ${n(side.slots)}/${tot} settled`}</small></div>`, w = Math.max(.01, Math.min(.99, k.res.win ?? .5));
  box.innerHTML = `<div class="wrap"><div class="vs">${team(k.me, k.A, k.res.me)}${k.opp ? team(k.opp, k.B, k.res.opp) : '<div><span>No opponent</span></div>'}</div>${k.opp && !k.past ? `<div class="tug" role="img" aria-label="You have a ${pct(w)} chance to win"><i style="width:${Math.max(30, Math.min(80, w * 100))}%">${pct(w)} to win</i><i>${100 - Math.round(w * 100)}%</i></div>` : ''}</div>`;
}
const views = {
  async week() {
    const [k] = await Promise.all([buildWeek(S.week), rate(), official()]); S.wk = k;
    const head = seg('week', [['now', k.past ? 'My team' : 'My week'], ['opp', 'Opponent'], ['ahead', 'Look ahead']]);
    if (sub.week === 'ahead') { await outlook(); return head + ahead(); }
    if (sub.week === 'opp') {
      if (!k.opp) return head + '<p class="note">No opponent this week.</p>'; const old = k.past && !S.off.trust;
const L = k.B.slots.filter(s => s.id), any = L.some(s => s.all.some(g => g.st === 'done' && g.played));
      return `${head}<h2>${esc(nameOf(k.opp.roster_id))}</h2><p class="mute" style="margin-bottom:12px">${old ? 'Their starters and best game of the week.' : k.past ? 'Final scores.' : any ? 'Tap a player, then the game they locked. You can do this any time, even after their next game. Sleeper does not always report locks, so compare with the Sleeper app.' : 'What each starter has so far.'}</p>${k.past ? list(L.map(s => old ? [pl(s.id, esc(s.slot)), f1(Math.max(0, ...s.all.map(g => g.fp || 0))), 'best game'] : [pl(s.id, esc(s.slot)), f1(s.score ?? 0), 'final'])) : `<div class="rows">${L.map(theirRow).join('')}</div>`}`;
    }
    if (k.past) return `${head}<div class="sech"><h2>Your starters</h2>${S.off.trust ? '' : '<p>Sleeper does not reliably report which game you locked in a finished week, so this shows every game.</p>'}</div><div class="cards">${k.A.slots.map(s => card(s, true)).join('')}</div>`;
    const G = [['Lock now', 'These beat what waiting is worth.', k.A.slots.filter(s => s.call === 'lock')], ['Keep waiting', 'A better score is likely still to come.', k.A.slots.filter(s => s.call === 'pass')], ['Playing now', '', k.A.slots.filter(s => s.state === 'live')], ['Still to play', '', k.A.slots.filter(s => s.state === 'waiting' || s.state === 'empty')]].filter(g => g[2].length);
    const set = k.A.slots.filter(s => s.state === 'locked' || s.call === 'final'), bench = k.A.bench.map(b => ({ ...b, v: E.plan(b.games).value })).sort((a, b) => (b.v || 0) - (a.v || 0));
    return `${head}${S.lg.settings?.game_mode !== 1 ? '<p class="note">This league is not set to Lock-In mode, so lock advice does not apply. Ratings, trades and pickups still work.</p>' : ''}${drawTodo(k)}
    <div class="aim"><b>Aim for</b><div class="seg" role="group" aria-label="Advice aims for"><button data-goal="points" aria-pressed="${goal === 'points'}">Most points</button><button data-goal="win" aria-pressed="${goal === 'win'}">Best chance to win</button></div></div>
    ${G.map(([t, d, L]) => `<div class="sech"><h2>${t}</h2>${d ? `<p>${d}</p>` : ''}</div><div class="rows">${L.map(s => card(s)).join('')}</div>`).join('')}
    ${set.length ? `<section><h2>Settled</h2><div class="rows">${set.map(s => card(s)).join('')}</div></section>` : ''}
    ${bench.length ? `<section><h2>Bench</h2>${list(bench.map(b => [pl(b.id), b.games.length ? f1(b.v) : '–', b.games.length ? b.games.map(g => dow(g.date)).join(', ') : isOut(b.id) ? 'out' : 'no games left']))}</section>` : ''}
    ${cfg.sample ? '' : '<p class="mute" style="margin-top:14px"><small>Sleeper does not share which scores are locked. After you lock one there, tap “I locked this” to keep your totals right.</small></p>'}`;
  },
  async players() {
    await rate(); const mine = S.rosters.find(r => r.roster_id === cfg.roster)?.players || [], rows = [];
    await pool(mine, async id => { const f = await form(id), l10 = f.now.slice(-10); rows.push({ id, name: who(id).name, r: rt(id) ?? 0, avg: E.avg(f.now), l10: E.avg(l10), lo: E.quantile(f.now, .2), hi: E.quantile(f.now, .8), miss: f.missed, gp: f.now.length }); });
    const opts = Object.values(S.info).filter(p => p.team || S.gp[p.id]).sort((a, b) => val(b.id) - val(a.id)); S.byName = Object.fromEntries(opts.map(p => [`${p.name} (${p.team || 'FA'})`, p.id]));
    if ((sub.players || 'find') === 'find') S.after = hits;
    const head = seg('players', [['find', 'Search'], ['mine', 'My roster'], ['two', 'Compare']]);
    if (sub.players === 'mine') return `${head}<h2>Your roster</h2><p class="mute" style="margin-bottom:12px">Tap a name for every game.</p><div class="scroll">${table('roster', [['name', 'Player'], ['r', 'Rating'], ['avg', 'Average'], ['l10', 'Last 10'], ['lo', 'Bad night'], ['hi', 'Good night'], ['gp', 'Played'], ['miss', 'Missed, last 15']], rows, 'r', r => `<tr><td>${pl(r.id, null, null)}</td><td>${tile(r.id, 's')}</td><td>${f1(r.avg)}</td><td>${f1(r.l10)}</td><td>${f1(r.lo)}</td><td>${f1(r.hi)}</td><td>${r.gp}</td><td>${r.miss}</td></tr>`)}</div>${about()}`;
    if (sub.players === 'two') return `${head}<h2>Compare two players</h2><datalist id="all">${opts.map(p => `<option value="${esc(p.name)} (${esc(p.team || 'FA')})">`).join('')}</datalist>
    <div class="cols"><label>First player<input id="find" list="all" placeholder="Start typing a name" autocomplete="off"></label><label>Second player<input id="find2" list="all" placeholder="Start typing a name" autocomplete="off"></label></div><p style="margin-top:12px"><button id="lookup">Compare</button></p><div id="cmp"></div>`;
    return `${head}<h2>Find a player</h2><p class="mute">Search by name, team or position. Tap a name for every game and the four-week outlook.</p>
    <div class="find"><label class="grow">Search<input id="search" type="search" value="${esc(S.q || '')}" placeholder="Try “Lakers guard” or “SGA”" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"></label><label>Show<select id="whose">${[['', 'Everyone'], ['free', 'Free agents'], ['mine', 'My team'], ['taken', 'Other teams']].map(([v, t]) => `<option value="${v}" ${v === (S.whose || '') ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
    <div id="hits" aria-live="polite"></div>`;
  },
  async trades() {
    await rate(); const T = S.tr ||= { give: new Set, get: new Set, opp: S.rosters.find(r => r.roster_id !== cfg.roster)?.roster_id }, slots = slotsOf(), others = S.rosters.filter(r => r.roster_id !== cfg.roster);
    const squad = rid => (S.rosters.find(r => r.roster_id === rid)?.players || []).map(id => ({ id, pos: who(id).pos, v: val(id) })), mine = squad(cfg.roster), fit = L => L.filter(p => !/^(out|ir|sus|ofs|nba)/i.test(who(p.id).inj || ''));
    const ok = t => (!T.move || t.give.some(p => p.id === T.move)) && (!T.want || t.get.some(p => E.fits(T.want, p.pos))), ideas = [];
    if (sub.trades !== 'check') for (const r of others) { for (const t of E.findTrades(fit(mine), fit(squad(r.roster_id)), slots, S.spare, 6, ok)) ideas.push({ ...t, rid: r.roster_id }); await new Promise(z => setTimeout(z)); }
    ideas.sort((a, b) => b.rank - a.rank); const uses = {}; if (sub.trades !== 'check') S.ideas = ideas.filter(t => { const k = [...t.give.filter(p => p.id !== T.move), ...t.get].map(p => p.id), team = 'team' + t.rid; if (k.some(id => uses[id] >= 2) || uses[team] >= 3) return false; for (const x of [...k, team]) uses[x] = (uses[x] || 0) + 1; return true; }).slice(0, 10); const dl = S.lg.settings?.trade_deadline, sign = x => `${x >= 0 ? '+' : '−'}${f1(Math.abs(x))}`;
    const check = () => {
      const well = L => { const ok = new Set(fit(L)); return L.filter(p => ok.has(p) || T.give.has(p.id) || T.get.has(p.id)); }, us = well(mine), theirs = well(squad(T.opp)), g = us.filter(p => T.give.has(p.id)), h = theirs.filter(p => T.get.has(p.id)); if (!g.length || !h.length) { $('verdict').innerHTML = '<p class="mute" style="margin-top:12px">Tick at least one player on each side.</p>'; return; }
      const j = E.judge(us, theirs, g, h, slots, S.spare), fair = j.in ? j.out / j.in : 9, hurt = [...g, ...h].filter(p => who(p.id).inj);
      const say = j.me > .5 ? (fair >= .9 ? 'Good for you, and they might say yes' : 'Good for you, but they will probably say no') : j.me >= -.5 ? (fair > 1.2 ? 'Little change for you, and you give up more talent' : 'About even') : 'This makes your team worse';
      $('verdict').innerHTML = `<div class="verdict"><h3>${say}</h3><div class="facts"><div><b>${sign(j.me)}</b><span>points a week for you</span></div><div><b>${sign(j.them)}</b><span>points a week for them</span></div><div><b>${fair > 1.1 ? 'You' : fair < .9 ? 'They' : 'Even'}</b><span>${fair > 1.1 || fair < .9 ? 'give up more talent' : 'talent on both sides'}</span></div></div>${hurt.length ? `<p><span class="tag">Check injuries:</span> ${hurt.map(p => `${esc(who(p.id).name)} (${esc(who(p.id).inj)})`).join(', ')}. Ratings assume they play.</p>` : ''}</div>`;
    };
    const list = (L, side) => [...L].sort((a, b) => T[side].has(b.id) - T[side].has(a.id) || b.v - a.v).map(p => `<label>${tile(p.id, 's')}<span>${esc(who(p.id).name)}<br><small class="mute">${esc(p.pos.join('/'))}${who(p.id).inj ? ` <span class="tag">${esc(who(p.id).inj)}</span>` : ''}</small></span><input type="checkbox" data-side="${side}" value="${p.id}" ${T[side].has(p.id) ? 'checked' : ''}></label>`).join('');
    S.after = () => { if (sub.trades === 'check') check(); $('view').onchange = e => { const x = e.target; if (tab !== 'trades') return; if (x.dataset.side) { x.checked ? T[x.dataset.side].add(x.value) : T[x.dataset.side].delete(x.value); check(); } else if (x.id === 'topp') { T.opp = +x.value; T.get.clear(); show(true); } else if (x.id === 'tmove') { T.move = x.value; show(true); } else if (x.id === 'twant') { T.want = x.value; show(true); } }; };
    const head = seg('trades', [['find', 'Trade finder'], ['check', 'Trade checker']]);
    if (sub.trades === 'check') return `${head}<h2>Trade checker</h2><p class="mute" style="margin-bottom:12px">Got an offer? Tick who moves and see who wins.</p><label style="max-width:360px;margin-bottom:12px">Trading with<select id="topp">${others.map(r => `<option value="${r.roster_id}" ${r.roster_id === T.opp ? 'selected' : ''}>${esc(nameOf(r.roster_id))}</option>`).join('')}</select></label><div id="verdict" aria-live="polite" style="margin-bottom:16px"></div>
    <div class="cols"><div><h3 style="margin-bottom:8px">You give</h3><div class="picks">${list(mine, 'give')}</div></div><div><h3 style="margin-bottom:8px">You get</h3><div class="picks">${list(squad(T.opp), 'get')}</div></div></div>${about()}`;
    return `${head}<div class="head"><div><h2>Trade finder</h2><p class="mute">Swaps that make your weekly lineup better and that the other team has a reason to accept.</p></div></div>
    ${dl && dl < 90 && S.now > dl ? `<p class="note">Your league's trade deadline was week ${dl}, so these are for reference only.</p>` : ''}
    <div class="cols" style="margin-bottom:14px"><label>I want to trade away<select id="tmove"><option value="">Anyone</option>${[...mine].sort((a, b) => b.v - a.v).map(p => `<option value="${p.id}" ${T.move === p.id ? 'selected' : ''}>${esc(who(p.id).name)} (${rt(p.id) ?? '–'})</option>`).join('')}</select></label><label>I want to get<select id="twant">${POS.map(([v, t]) => `<option value="${v}" ${(T.want || '') === v ? 'selected' : ''}>${v ? t : 'Any position'}</option>`).join('')}</select></label></div>
    ${S.ideas.length ? `<div class="cards">${S.ideas.map((t, i) => `<div class="trade"><h3>${esc(nameOf(t.rid))}</h3><div class="swap"><div><p>You give</p>${t.give.map(p => pl(p.id, null, 's')).join('')}</div><div><p>You get</p>${t.get.map(p => pl(p.id, null, 's')).join('')}</div></div><div class="foot"><small>You <b>${sign(t.me)}</b> a week, them <b>${sign(t.them)}</b></small><button data-idea="${i}">Check it</button></div></div>`).join('')}</div>` : `<p class="note">No fair trade improves your team with these choices.${T.move || T.want ? ' Try “Anyone” or “Any position”.' : ' Your lineup already uses its best players well. Try the checker below.'}</p>`}${about()}`;
  },
  async free() {
    const head = seg('free', [['moves', 'Add and drop'], ['rise', 'On the rise'], ['all', 'All players']]); await Promise.all([rate(), outlook()]);
    const own = taken(), pos = S.pos || '', { r, ids } = active(), base = Object.keys(S.R).filter(id => !own.has(id) && (S.hurt || !isOut(id)) && (!pos || E.fits(pos, who(id).pos)));
    const pick = `<label>Position<select id="pos">${POS.map(([v, t]) => `<option value="${v}" ${v === pos ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
    if (sub.free === 'moves') {
      const W = nextWeeks(), four = id => W.length ? E.avg(W.map(w => worthIn(id, w))) : val(id), me = ids.filter(id => S.R[id] && !isOut(id)).map(id => ({ id, pos: who(id).pos, v: four(id) })), fr = Object.keys(S.R).filter(id => !own.has(id) && !isOut(id)).sort((a, b) => (S.look[b]?.pred ?? S.R[b].lvl) - (S.look[a]?.pred ?? S.R[a].lvl)).slice(0, 60).map(id => ({ id, pos: who(id).pos, v: four(id) }));
      const size = S.lg.roster_positions.filter(p => !/^(IR|TAXI)$/.test(p)).length, room = size - ids.length, ir = cfg.sample ? [] : irMoves(), spare = Math.min([...fr].sort((a, b) => b.v - a.v)[Math.min(fr.length - 1, 9)]?.v || 0, ...me.map(p => p.v)), M = E.addDrop(me, fr, slotsOf(), spare, room > 0 || ir.length > 0), left = id => gamesIn(id, S.now).length, hurt = ids.filter(isOut);
      const on = new Set(r?.starters || []), line = id => `${left(id)} ${left(id) === 1 ? 'game' : 'games'} left this week`, warn = d => d && on.has(d) ? `<p class="warn"><b>${esc(who(d).name)} is starting for you this week.</b> Wait until the week ends, or you may lose that score.</p>` : d && S.look[d]?.up >= 1 ? `<p class="warn"><b>Before you drop ${esc(who(d).name)}:</b> this player is trending up, ${f1(S.look[d].pred)} expected against ${f1(S.avg[d])} for the season.</p>` : '';
      const go = ms => `<div class="cards">${ms.map(m => `<div class="trade"><div class="swap"><div><p>Add</p>${pl(m.add.id, null, 's')}<small class="mute">${line(m.add.id)}</small></div><div><p>${m.drop ? 'Drop' : 'Roster spot'}</p>${m.drop ? `${pl(m.drop.id, null, 's')}<small class="mute">${line(m.drop.id)}</small>` : room > 0 ? '<b>You have one open</b>' : `<b>Move ${esc(who(ir[0]).name)} to your injured spot</b>`}</div></div>${warn(m.drop?.id)}<div class="foot"><small><b>+${f1(m.gain)}</b> points a week over the next ${W.length || 1} ${W.length === 1 ? 'week' : 'weeks'}</small></div></div>`).join('')}</div>`;
      return `${head}<h2>Best moves for your team</h2><p class="mute" style="margin-bottom:12px">Each one is worked out against your whole lineup and everyone's schedule for the next ${W.length || 1} weeks.</p>
      ${M.length ? go(M) : '<p class="note">No free agent would clearly improve your lineup right now. Check “On the rise” for players worth watching.</p>'}
      ${hurt.length ? `<p class="mute" style="margin-top:12px">Never suggested as drops because they are out: ${hurt.map(id => esc(who(id).name)).join(', ')}.</p>` : ''}
      ${more('How this is worked out', '<p class="mute">Gain is how much your best lineup improves, using the four-week forecast, number of games and opponents. A bench upgrade counts for a little, a new starter for a lot. Pick one move at a time, because each changes the next. Only games that start after you add a player can be locked. Check waivers on Sleeper first.</p>')}`;
    }
    if (sub.free === 'rise') {
      const up4 = base.filter(id => S.look[id] && !isOut(id) && S.look[id].up >= .5 && S.gp[id] >= 5 && S.look[id].m5 >= 12).sort((a, b) => S.look[b].pred + .5 * S.look[b].up - S.look[a].pred - .5 * S.look[a].up).slice(0, 6);
      return `${head}<div class="head"><div><h2>On the rise</h2><p class="mute">Free agents most likely to beat their season average over the next four weeks.</p></div>${pick}</div>
      ${up4.length ? `<div class="cards">${up4.map(riser).join('')}</div>` : '<p class="note">Nobody available stands out right now. Check again after the next few games.</p>'}
      ${more('How good is this?', '<p class="mute">It looks at minutes, injuries to teammates, recent form and track record. Tested on three past seasons with about 130 players already taken, 71% of picks like these beat their season average and 37% played like starters. Simply taking the hottest players gave 69% and 32%. If more players are taken in your league, the odds are lower, so go by the chance on each card.</p>')}`;
    }
    const w = Math.max(S.now, S.week), [stats, proj] = await Promise.all([weekRows(w, 'stats'), weekRows(w, 'projections')]), left = id => weekGames(id, w, stats, proj, null).filter(g => g.st === 'pre');
    const byWeek = base.filter(id => (S.avg[id] || 0) > 8).map(id => ({ id, v: E.plan(left(id)).value || 0 })).sort((a, b) => b.v - a.v).slice(0, 22).map(x => x.id), byRate = [...base].sort((a, b) => val(b) - val(a)).slice(0, 22), rows = [];
    await pool([...new Set([...byRate, ...byWeek])], async id => { const f = await form(id), g = weekGames(id, w, stats, proj, f).filter(x => x.st === 'pre'); rows.push({ id, name: who(id).name, r: rt(id) ?? 0, v: E.plan(g).value || 0, g, n: g.length, fc: S.look[id]?.pred ?? 0, avg: E.avg(f.now), l5: E.avg(f.now.slice(-5)), hi: E.quantile(f.now, .8) }); });
    return `${head}<div class="head"><div><h2>All free agents</h2><p class="mute">“Week ${w}” is what the player adds to an open slot in week ${w}.</p></div>${pick}</div><label class="tick"><input type="checkbox" id="hurt" ${S.hurt ? 'checked' : ''}>Show players who are out injured</label>
    <div class="scroll">${table('free', [['name', 'Player'], ['r', 'Rating'], ['v', `Week ${w}`], ['n', 'Games left'], ['fc', 'Next 4 weeks'], ['avg', 'Average'], ['l5', 'Last 5'], ['hi', 'Good night']], rows, 'r', r => `<tr><td>${pl(r.id, null, null)}</td><td>${tile(r.id, 's')}</td><td>${f1(r.v)}</td><td>${r.g.map(g => dow(g.date)).join(', ') || 'none'}</td><td>${r.fc ? f1(r.fc) : '–'}</td><td>${f1(r.avg)}</td><td>${f1(r.l5)}</td><td>${f1(r.hi)}</td></tr>`, 15)}</div>${about()}`;
  },
  async history() {
    await rate(); await official();
    const O = S.off, weeks = O.weeks, all = {}; await pool(weeks, async w => { all[w] = await matchups(w); });
    const T = S.rosters.map(r => ({ id: r.roster_id, ...O.season(r.roster_id) })), mine = [];
    for (const w of weeks) { const m = all[w].find(x => x.roster_id === cfg.roster), o = m && all[w].find(x => x.matchup_id === m.matchup_id && x.matchup_id != null && x !== m); if (m) mine.push({ w, m, on: o?.roster_id, res: O.result(cfg.roster, w), me: O.score(cfg.roster, w), opp: o ? O.score(o.roster_id, w) : null }); }
    if (!mine.length) return '<h2>No finished weeks yet</h2><p class="mute">Your results and lock review appear here once a week is complete.</p>';
    const ids = [...new Set(mine.flatMap(x => x.m.starters || []))].filter(x => x && x !== '0'), logs = {}, olds = {};
    await pool(ids, async id => { [logs[id], olds[id]] = await Promise.all([log(id).catch(() => []), log(id, prev()).catch(() => [])]); });
    let max = 0, rule = 0; const miss = [];
    for (const x of mine) (x.m.starters || []).forEach((id, i) => {
      const L = logs[id]; if (!L) return; const wk = L.filter(g => g.week === x.w); if (!wk.length) return;
      const top = Math.max(0, ...wk.map(g => g.fp)), r = E.replay(wk, [...olds[id], ...L.filter(g => g.date < wk[0].date)]), end = wk[wk.length - 1]; max += top; rule += r ? r.fp : end.played ? end.fp : 0;
      if (O.trust) { const b = x.m.starters_points?.[i] || 0; if (top - b > 3) miss.push({ w: x.w, id, b, top, d: top - b }); }
    });
    miss.sort((a, b) => b.d - a.d);
    const got = O.season(cfg.roster).pf, per = (rule - got) / mine.length, h2h = {}; for (const x of mine) if (x.on && x.res) { const h = h2h[x.on] ||= { W: 0, L: 0, T: 0 }; h[x.res]++; }
    T.sort((a, b) => b.w - a.w || b.pf - a.pf); const n = mine.length, me = T.find(t => t.id === cfg.roster), known = mine.some(x => x.me != null), word = { W: 'Won', L: 'Lost', T: 'Tied' };
    const past = []; let pid = S.lg.previous_league_id, guard = 0; while (pid && pid !== '0' && guard++ < 8) { const [l, ro, us] = await Promise.all([get(`${V1}/league/${pid}`), get(`${V1}/league/${pid}/rosters`), get(`${V1}/league/${pid}/users`)]); if (!l) break; past.push({ l, ro: ro || [], us: us || [] }); pid = l.previous_league_id; }
    const own = S.rosters.find(r => r.roster_id === cfg.roster)?.owner_id;
    const head = seg('history', [['mine', 'My season'], ['all', 'Standings']]);
    if (sub.history === 'all') return `${head}<h2 style="margin-bottom:12px">Standings</h2><div class="scroll"><table><tr><th>Team</th><th>Record</th><th>Points a week</th><th>Against</th></tr>${T.map(t => `<tr class="${t.id === cfg.roster ? 'me' : ''}"><td>${esc(nameOf(t.id))}</td><td>${t.w}–${t.l}${t.t ? '–' + t.t : ''}</td><td>${f1(t.pf / n)}</td><td>${f1(t.pa / n)}</td></tr>`).join('')}</table></div>
    ${past.length ? `<section><h3>Past seasons</h3><div class="scroll"><table><tr><th>Season</th><th>Your record</th><th>Your points</th><th>Best record</th></tr>${past.map(({ l, ro, us }) => { const s = r => r?.settings || {}, me = ro.find(r => r.owner_id === own), b = [...ro].sort((x, y) => (s(y).wins || 0) - (s(x).wins || 0) || (s(y).fpts || 0) - (s(x).fpts || 0))[0], u = us.find(x => x.user_id === b?.owner_id); return `<tr><td>${esc(l.season)}</td><td>${me ? `${s(me).wins ?? 0}–${s(me).losses ?? 0}` : 'not in league'}</td><td>${me ? Math.round(s(me).fpts || 0) : '–'}</td><td>${esc(u?.metadata?.team_name || u?.display_name || '–')} ${s(b).wins ?? 0}–${s(b).losses ?? 0}</td></tr>`; }).join('')}</table></div></section>` : ''}`;
    return `${head}<div class="head"><div><h2>${me.w}–${me.l}${me.t ? '–' + me.t : ''} this season</h2><p class="mute">${f1(me.pf / n)} points a week, ${f1(me.pa / n)} against.</p></div></div>
    <div class="weeks">${mine.map(x => `<button class="${x.res || ''}" data-week="${x.w}"><b>${word[x.res] || '–'}</b><span>Week ${x.w}</span><span>${x.on ? esc(nameOf(x.on)) : 'no opponent'}</span>${x.me != null ? `<span>${f1(x.me)}${x.opp != null ? ` to ${f1(x.opp)}` : ''}</span>` : ''}</button>`).join('')}</div>
    ${O.trust ? '' : `<p class="mute" style="margin-top:12px"><small>Wins, losses and season points are Sleeper's official numbers. ${known ? 'Weeks without a score were finished before this app started saving them.' : 'Exact scores are missing for finished weeks because Sleeper gives other apps unreliable ones for Lock-In leagues. From now on the app saves each week\'s official score on this device, as long as you open it at least once a week.'}</small></p>`}
    <section><h2>Your locks so far</h2><div class="facts"><div><b>${pct(got / max)}</b><span>of the best possible score</span></div><div><b>${f1((max - got) / n)}</b><span>points missed per week</span></div><div><b>${per >= 0 ? '+' : '−'}${f1(Math.abs(per))}</b><span>per week if you had followed this app's rule</span></div></div>
    ${more('How this is worked out', `<p class="mute">Based on your season total and the lineup you ended each week with. The rule is replayed with only the games known at the time, without bench swaps or injury news. Nobody reaches 100%: the best game is only obvious afterwards.${cfg.sample ? ' Sample teams never lock, so they always take the last game.' : ''}</p>`)}</section>
    <div class="cols">${miss.length ? `<section><h3>Biggest misses</h3><div class="scroll"><table><tr><th>Player</th><th>Counted</th><th>Best</th></tr>${miss.slice(0, 8).map(m => `<tr><td>${pl(m.id, `Week ${m.w}`, 's')}</td><td>${f1(m.b)}</td><td>${f1(m.top)}</td></tr>`).join('')}</table></div></section>` : ''}
    <section><h3>Against each team</h3><div class="scroll"><table><tr><th>Opponent</th><th>Record</th></tr>${Object.entries(h2h).map(([id, h]) => `<tr><td>${esc(nameOf(+id))}</td><td>${h.W}–${h.L}${h.T ? '–' + h.T : ''}</td></tr>`).join('')}</table></div></section></div>`;
  },
  async scoring() {
    const keys = [...new Set([...Object.keys(E.STANDARD), ...Object.keys(S.sc).filter(k => S.sc[k])])], diff = keys.filter(k => (S.sc[k] || 0) !== (E.STANDARD[k] || 0));
    const F = [['pts', 28], ['reb', 8], ['ast', 6], ['stl', 1], ['blk', 1], ['to', 3], ['tpm', 3], ['fgm', 10], ['fga', 20], ['ftm', 5], ['fta', 6], ['tf', 0], ['ff', 0]].filter(([k], i) => i < 7 || S.sc[k] || (k === 'fga' && S.sc.fgmi) || (k === 'fta' && S.sc.ftmi) || (S.sc.fgmi && k === 'fgm') || (S.sc.ftmi && k === 'ftm'));
    S.after = () => { const go = () => { const s = {}; F.forEach(([k]) => s[k] = +$('c-' + k).value || 0); s.fgmi = (s.fga || 0) - (s.fgm || 0); s.ftmi = (s.fta || 0) - (s.ftm || 0); const t = [s.pts, s.reb, s.ast, s.stl, s.blk].filter(x => x >= 10).length; s.dd = +(t > 1); s.td = +(t > 2); s.bonus_pt_40p = +(s.pts >= 40); s.bonus_pt_50p = +(s.pts >= 50); s.bonus_ast_15p = +(s.ast >= 15); s.bonus_reb_20p = +(s.reb >= 20); $('calc').textContent = f1(E.score(s, S.sc)); }; F.forEach(([k]) => $('c-' + k).addEventListener('input', go)); go(); };
    return `<div class="cols"><div><h2>${diff.length ? 'Your league changed the standard scoring' : 'Your league uses standard scoring'}</h2><p class="mute">${diff.length ? `Different from standard: ${diff.map(k => STAT[k] || k).join(', ').toLowerCase()}. ` : ''}All advice uses the “Your league” column.</p>
    <div class="scroll" style="margin-top:12px"><table><tr><th>Stat</th><th>Your league</th><th>Sleeper standard</th></tr>${keys.map(k => `<tr class="${diff.includes(k) ? 'me' : ''}"><td>${esc(STAT[k] || k)}</td><td>${S.sc[k] || 0}</td><td>${E.STANDARD[k] || 0}</td></tr>`).join('')}</table></div></div>
    <div><h2>Score a stat line</h2><p style="font-size:68px;font-weight:900;line-height:1.1;letter-spacing:-.04em" id="calc" aria-live="polite"></p><div class="fields">${F.map(([k, v]) => `<label>${STAT[k]}<input id="c-${k}" type="number" inputmode="numeric" min="0" value="${v}"></label>`).join('')}</div>
    <p class="mute" style="margin-top:12px"><small>Bonuses stack: a triple-double also earns the double-double points, and a 50-point game also earns the 40-point bonus.</small></p>
    <section><h3>Lock-In rules</h3><p>Each starter counts one game a week. After a player's game you can lock that score until their next tip-off. Once the next game starts, the old score is gone. If you never lock, the team's last game of the week counts, and that is zero if the player sits. Games played on your bench, or before you picked the player up, do not count.</p></section></div></div><section><h3>Put it on your home screen</h3><p><b>iPhone:</b> open this page in Safari, tap Share, then “Add to Home Screen”. <b>Android:</b> open it in Chrome, tap the menu, then “Add to Home screen” or “Install app”. You will connect your league once more there, and locks you marked in the browser stay in the browser.</p></section><p class="mute" id="version" style="margin-top:36px"><small>${VERSION}</small></p>`;
  }
};
const about = () => more('What the ratings mean', `${key()}<p class="mute">Each player's season average, last four weeks and Sleeper projection are turned into what they are worth in a Lock-In week under your scoring. Swingy scorers get a small boost because you choose the game that counts. 60 is the last player worth starting in a league your size. Ratings do not include a current injury, so check the red tag.</p>`);
function table(key, cols, rows, def, row, n = 99) {
  const s = sort[key] ||= { k: def, d: -1 }; rows = [...rows].sort((a, b) => (typeof a[s.k] === 'string' ? a[s.k].localeCompare(b[s.k]) : a[s.k] - b[s.k]) * s.d);
  return `<label class="ph sortby">Sort by<select data-sortby="${key}">${cols.map(([k, t]) => `<option value="${k}" ${s.k === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label><table class="stack"><tr>${cols.map(([k, t]) => `<th ${s.k === k ? `aria-sort="${s.d < 0 ? 'descending' : 'ascending'}"` : ''}><button data-sort="${key}:${k}">${t}</button></th>`).join('')}</tr>${(S.full === key ? rows : rows.slice(0, n)).map(x => { let i = 0; return row(x).replace(/<td>/g, () => `<td data-l="${esc(cols[i++][1])}">`); }).join('')}</table>${rows.length > n && S.full !== key ? `<p class="all"><button data-full="${key}">Show all ${rows.length}</button></p>` : ''}`;
}
function bars(id, read, data, line, hint) {
  const el = $(id); if (!el || !data.length) return; $(read).textContent = hint;
  const W = el.clientWidth || 600, H = 200, top = Math.max(1, ...data.map(d => d.v), line || 0) * 1.08, base = H - 22, w = Math.min(90, (W - 34) / data.length), y = v => base - Math.max(0, v) / top * (base - 6), step = top > 200 ? 100 : top > 90 ? 40 : 20, grid = []; for (let v = 0; v < top; v += step) grid.push(v);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(hint)}">${grid.map(v => `<line x1="30" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="26" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}${data.map((d, i) => `<rect class="b ${d.on ? 'on' : ''}" x="${34 + i * w + 1}" y="${y(d.v)}" width="${Math.max(2, w - 2)}" height="${base - y(d.v)}" rx="${Math.min(3, w / 4)}"/>${d.x != null && (w > 20 || i % 5 === 0) ? `<text x="${34 + i * w + w / 2}" y="${H - 6}" text-anchor="middle">${esc(d.x)}</text>` : ''}<rect data-i="${i}" x="${34 + i * w}" y="0" width="${w}" height="${H}" fill="transparent"/>`).join('')}${line ? `<line x1="30" x2="${W}" y1="${y(line)}" y2="${y(line)}" stroke="var(--ink)" stroke-width="2" stroke-dasharray="5 4"/>` : ''}</svg>`;
  const show = e => { const i = e.target.dataset?.i; if (i != null) $(read).textContent = data[i].t; }; el.onpointermove = show; el.onclick = show;
}

/* ---------- player search ---------- */
const CLUB = { ATL: 'Atlanta Hawks', BOS: 'Boston Celtics', BKN: 'Brooklyn Nets', CHA: 'Charlotte Hornets', CHI: 'Chicago Bulls', CLE: 'Cleveland Cavaliers Cavs', DAL: 'Dallas Mavericks Mavs', DEN: 'Denver Nuggets', DET: 'Detroit Pistons', GSW: 'Golden State Warriors', HOU: 'Houston Rockets', IND: 'Indiana Pacers', LAC: 'Los Angeles Clippers', LAL: 'Los Angeles Lakers', MEM: 'Memphis Grizzlies', MIA: 'Miami Heat', MIL: 'Milwaukee Bucks', MIN: 'Minnesota Timberwolves Wolves', NOP: 'New Orleans Pelicans', NYK: 'New York Knicks', OKC: 'Oklahoma City Thunder', ORL: 'Orlando Magic', PHI: 'Philadelphia 76ers Sixers', PHX: 'Phoenix Suns', POR: 'Portland Trail Blazers', SAC: 'Sacramento Kings', SAS: 'San Antonio Spurs', TOR: 'Toronto Raptors', UTA: 'Utah Jazz', WAS: 'Washington Wizards' };
const SPOT = { PG: 'guard point', SG: 'guard shooting', SF: 'forward small', PF: 'forward power', C: 'center big' };
function hits() {
  const el = $('hits'); if (!el) return; const own = {}; for (const r of S.rosters) for (const id of [...(r.players || []), ...(r.reserve || []), ...(r.taxi || [])]) own[id] = r.roster_id;
  const q = S.q || '', w = S.whose || '', L = Object.values(S.info).filter(p => p.team || S.gp[p.id]).filter(p => !w || (w === 'free' ? !own[p.id] : w === 'mine' ? own[p.id] === cfg.roster : own[p.id] && own[p.id] !== cfg.roster)).map(p => ({ id: p.id, name: p.name, words: [p.team, CLUB[p.team], ...p.pos, ...p.pos.map(x => SPOT[x])].join(' '), rank: val(p.id) }));
  const F = E.search(L, q), n = S.more ? 60 : q ? 12 : 6;
  el.innerHTML = F.length ? `<p class="mute"><small>${q.trim() ? `${F.length} ${F.length === 1 ? 'player' : 'players'} found` : 'Highest rated'}</small></p><ul class="hits">${F.slice(0, n).map(p => `<li>${pl(p.id, `${esc(who(p.id).pos.join('/'))}, ${esc(who(p.id).team || 'no team')}. ${own[p.id] ? esc(nameOf(own[p.id])) : 'Free agent'}`)}<span><b>${S.gp[p.id] ? f1(S.avg[p.id]) : '–'}</b><small>average</small></span></li>`).join('')}</ul>${F.length > n ? '<p><button id="more">Show more</button></p>' : ''}` : `<p class="note">No player matches “${esc(q)}”${w ? ' in this group. Try “Everyone”' : '. Check the spelling or try the last name'}.</p>`;
}

/* ---------- player page ---------- */
async function openPlayer(id, season = S.season) {
  const p = who(id); $('dlgIn').innerHTML = `<div class="ptop"><div><h2>${esc(p.name)}</h2></div></div>${busy('Loading games…')}`; if (!$('dlg').open) $('dlg').showModal();
  const [L] = await Promise.all([log(id, season), rate(), outlook().catch(() => null)]), G = L.filter(g => g.played), fp = G.map(g => g.fp), dates = new Set(L.map(g => g.date)), m = f => E.avg(G.filter(f).map(g => g.fp)), max = Math.max(0, ...fp);
  const own = S.rosters.find(r => r.players?.includes(id)), nx = (S.byTeam[p.team] || []).filter(g => g.st === 'pre').slice(0, 4), wk = {}; for (const g of G) wk[g.week] = Math.max(wk[g.week] || 0, g.fp);
  const opp = {}; for (const g of G) (opp[g.opp] ||= []).push(g.fp);
  const q = S.R[id], move = q?.season && q.recent ? q.recent - q.season : 0;
  $('dlgIn').innerHTML = `<div class="ptop"><div><h2>${esc(p.name)}</h2><small class="mute">${esc(p.pos.join('/'))}, ${esc(p.team || 'no team')}. ${own ? esc(nameOf(own.roster_id)) : 'Free agent'}. ${p.inj ? `<span class="tag">${esc(p.inj)}${p.part ? ', ' + esc(p.part.toLowerCase()) : ''}</span>` : ''}</small></div><button id="pclose">Close</button></div>
  <div class="pl" style="margin-block:18px;gap:16px">${tile(id, 'xl')}<div><h3>${q ? tier(q.r)[2] : 'No rating yet'}</h3><p class="mute">${q ? `Worth about ${f1(q.v)} in a normal week. ${move > 2.5 ? `Hot: ${f1(move)} above the season average lately.` : move < -2.5 ? `Cold: ${f1(-move)} below the season average lately.` : 'Playing close to the season average.'}` : 'Not enough games or projections.'}</p></div></div>
  ${S.look?.[id] ? `<div class="outlook"><h3>Next four weeks</h3><p>${isOut(id) ? 'Listed as out, so this is what to expect once back: about' : 'Expect about'} <b>${f1(S.look[id].pred)}</b> a game. The season average is ${f1(+season === +S.season && fp.length ? E.avg(fp) : S.avg[id])}.</p>${whyList(id)}</div>` : ''}
  <label style="max-width:180px">Season<select id="psea">${[0, 1, 2, 3, 4].map(i => S.season - i).map(y => `<option value="${y}" ${+season === y ? 'selected' : ''}>${y}–${String(y + 1).slice(2)}</option>`).join('')}</select></label>
  ${G.length ? `<div class="facts">${[['Average', f1(E.avg(fp))], ['Last 10', f1(E.avg(fp.slice(-10)))], ['Bad night', f1(E.quantile(fp, .2))], ['Good night', f1(E.quantile(fp, .8))], ['Best game', f1(max)], ['Best game each week', f1(E.avg(Object.values(wk)))], ['Missed', L.length - G.length], ['Home', f1(m(g => !g.away))], ['Away', f1(m(g => g.away))], ['Back-to-backs', G.some(g => dates.has(shift(g.date, -1))) ? f1(m(g => dates.has(shift(g.date, -1)))) : '–']].map(([t, v]) => `<div><b>${v}</b><span>${t}</span></div>`).join('')}</div>
  <div class="chart" id="pChart"></div><p class="read" id="pRead"></p>
  ${nx.length && season === S.season ? `<p><b>Next:</b> ${nx.map(g => `${dow(g.date)} ${mdy(g.date)} ${g.home ? 'vs' : 'at'} ${esc(g.opp)}${opp[g.opp] ? ` (averages ${f1(E.avg(opp[g.opp]))} in this matchup)` : ''}`).join(', ')}</p>` : ''}
  <div class="scroll" style="margin-top:12px"><table class="log"><tr><th>Game</th><th>Fantasy</th><th>Min</th><th>Pts</th><th>Reb</th><th>Ast</th><th>Stl</th><th>Blk</th><th>TO</th><th>3s</th></tr>${[...L].reverse().map(g => `<tr><td>${mdy(g.date)} ${g.away ? 'at' : 'vs'} ${esc(g.opp)}${g.played ? `<small class="ph">${Math.round(g.sp / 60)} min, ${g.stats.pts || 0} pts, ${g.stats.reb || 0} reb, ${g.stats.ast || 0} ast, ${g.stats.stl || 0} stl, ${g.stats.blk || 0} blk</small>` : '<small class="ph">Did not play</small>'}</td>${g.played ? `<td><b>${f1(g.fp)}</b></td><td>${Math.round(g.sp / 60)}</td>${['pts', 'reb', 'ast', 'stl', 'blk', 'to', 'tpm'].map(k => `<td>${g.stats[k] || 0}</td>`).join('')}` : '<td>–</td><td colspan="8">Did not play</td>'}</tr>`).join('')}</table></div>` : '<p class="note">No games in this season.</p>'}`;
  $('pclose').onclick = () => $('dlg').close(); $('psea').onchange = e => openPlayer(id, e.target.value);
  const top = E.quantile(fp, .8); bars('pChart', 'pRead', G.slice(-40).map(g => ({ v: g.fp, on: g.fp >= top, t: `${mdy(g.date)} ${g.away ? 'at' : 'vs'} ${g.opp}: ${f1(g.fp)} (${g.stats.pts || 0} pts, ${g.stats.reb || 0} reb, ${g.stats.ast || 0} ast)` })), E.avg(fp), 'Last 40 games. Teal is the top fifth, the dashed line the average. Tap a bar for details.');
}
async function compare() {
  const ids = ['find', 'find2'].map(k => S.byName[$(k)?.value]).filter(Boolean); if (!$('cmp')) return;
  if (ids.length === 1 && !($('find').value && $('find2').value)) return openPlayer(ids[0]);
  if (ids.length < 2) { $('cmp').innerHTML = '<p class="note">Pick a name from the list that appears as you type.</p>'; return; }
  $('cmp').innerHTML = busy('Comparing…'); const D = await Promise.all(ids.map(async id => { const f = await form(id), L = await log(id), wk = {}; for (const g of L) if (g.played) wk[g.week] = Math.max(wk[g.week] || 0, g.fp); return [rt(id) ?? 0, E.avg(f.now), E.avg(f.now.slice(-10)), E.quantile(f.now, .2), E.quantile(f.now, .8), E.avg(Object.values(wk)), f.missed]; }));
  $('cmp').innerHTML = `<div class="scroll" style="margin-top:16px"><table><tr><th></th>${ids.map(id => `<th><button class="link" data-p="${id}">${esc(who(id).name)}</button></th>`).join('')}</tr>${['Rating', 'Average', 'Last 10', 'Bad night', 'Good night', 'Best game each week', 'Missed, last 15'].map((t, i) => { const a = D[0][i], b = D[1][i], whole = i === 0 || i === 6, w = i === 6 ? (a < b ? 0 : 1) : (a > b ? 0 : 1); return `<tr><td>${t}</td>${[a, b].map((v, j) => `<td>${j === w && a !== b ? `<b>${whole ? v : f1(v)}</b>` : whole ? v : f1(v)}</td>`).join('')}</tr>`; }).join('')}</table></div><p class="mute"><small>“Best game each week” is the closest thing to a Lock-In ceiling.</small></p>`;
}

/* ---------- moving around ---------- */
const TABS = [['week', 'Week'], ['trades', 'Trades'], ['free', 'Pickups'], ['players', 'Players'], ['history', 'History'], ['scoring', 'Scoring']];
async function show(quiet) {
  const me = ++run; $('tabs').innerHTML = TABS.map(([k, t]) => `<button data-tab="${k}" ${k === tab ? 'aria-current="page"' : ''}>${t}</button>`).join('');
  if (!quiet) $('score').hidden = tab !== 'week' || sub.week === 'ahead' || !S.wk, $('view').innerHTML = busy(tab === 'history' ? 'Going through every finished week…' : tab === 'trades' ? 'Trying trades with every team…' : 'Loading from Sleeper…');
  S.after = null;
  try {
    if (tab !== 'week' && S.wk?.w !== S.week) { S.wk = await buildWeek(S.week); if (me !== run) return; }
    const h = await views[tab](); if (me !== run) return;
    $('view').onchange = null; const was = quiet ? [...document.querySelectorAll('[data-row][open]')].map(x => x.dataset.row) : []; $('view').innerHTML = h; for (const x of document.querySelectorAll('[data-row]')) if (was.includes(x.dataset.row)) x.open = true; $('msg').innerHTML = ''; drawScore(); S.after?.();
  } catch (e) { if (me !== run) return; console.error(e); $('msg').innerHTML = `<p class="note err">${esc(trouble(e))}</p>`; if (!quiet) $('view').innerHTML = ''; }
}
async function start() {
  if (!cfg) { $('gate').hidden = false; $('app').hidden = true; return; }
  $('gate').hidden = true; $('app').hidden = false; $('view').innerHTML = busy('Loading your league…'); S = {};
  try {
    await loadBase(); await official(); S.week = S.now; if (!S.rosters.some(r => r.roster_id === cfg.roster)) { cfg = null; return start(); }
    $('lgName').textContent = S.lg.name; $('weekSel').innerHTML = Array.from({ length: S.last }, (_, i) => `<option value="${i + 1}" ${i + 1 === S.now ? 'selected' : ''}>Week ${i + 1}</option>`).join('');
    await show();
  } catch (e) { console.error(e); $('msg').innerHTML = `<p class="note err">${esc(trouble(e))}</p>`; $('view').innerHTML = ''; }
}
function connect(c) { cfg = c; store.set('cfg', c); $('pick').innerHTML = ''; $('gateMsg').textContent = ''; tab = 'week'; start(); }
async function findLeagues(q) {
  const say = t => { $('gateMsg').innerHTML = `<p class="note">${esc(t)}</p>`; }; $('pick').innerHTML = ''; say('Looking on Sleeper…');
  try {
    const pickTeam = async id => { const [ro, us, l] = await Promise.all([get(`${V1}/league/${id}/rosters`), get(`${V1}/league/${id}/users`), get(`${V1}/league/${id}`)]); if (!l) return say('No league has that ID.'); if (l.sport !== 'nba') return say('That league is not an NBA league.'); say(`${l.name}: which team is yours?`); $('pick').innerHTML = ''; for (const r of ro || []) { const u = us?.find(x => x.user_id === r.owner_id), b = document.createElement('button'); b.textContent = u?.metadata?.team_name || u?.display_name || 'Team ' + r.roster_id; b.onclick = () => connect({ league: id, roster: r.roster_id }); $('pick').append(b); } };
    const id = q.match(/\d{15,}/); if (id) return await pickTeam(id[0]);
    if (/@/.test(q)) return say('That looks like an email address. Use your Sleeper username instead: in Sleeper, tap your profile picture to see it.');
    const u = await get(`${V1}/user/${encodeURIComponent(q)}`); if (!u?.user_id) return say(`Sleeper has no user called “${q}”. Check the spelling: it is your username, not your team name.`);
    const st = await get(V1 + '/state/nba'); let ls = await get(`${V1}/user/${u.user_id}/leagues/nba/${st.league_season || st.season}`); if (!ls?.length) ls = await get(`${V1}/user/${u.user_id}/leagues/nba/${st.previous_season}`);
    if (!ls?.length) return say(`${u.display_name} has no NBA leagues on Sleeper this season or last.`);
    const go = async l => { const ro = await get(`${V1}/league/${l.league_id}/rosters`), r = (ro || []).find(x => x.owner_id === u.user_id || x.co_owners?.includes(u.user_id)); r ? connect({ league: l.league_id, roster: r.roster_id, user: q }) : pickTeam(l.league_id); };
    if (ls.length === 1) return await go(ls[0]); say('Which league?');
    for (const l of ls) { const b = document.createElement('button'); b.textContent = `${l.name} (${l.total_rosters} teams${l.settings?.game_mode === 1 ? ', Lock-In' : ''})`; b.onclick = () => go(l); $('pick').append(b); }
  } catch (e) { say(trouble(e)); }
}
const fresh = () => { askTips.clear(); for (const [k] of cache) if (!/&season=/.test(k) || k.includes('season=' + S.season)) cache.delete(k); };
async function reload(quiet) { if (!cfg) return; const w = S.week; try { if (!quiet) { fresh(); $('msg').innerHTML = ''; } if (!S.sched) return start(); const wk = S.wk; await loadBase(); S.off = S.R = S.look = null; await official(); S.week = w; S.wk = wk; if (tab !== 'week') S.wk = await buildWeek(w); await show(true); } catch (e) { $('msg').innerHTML = `<p class="note err">Couldn't refresh, so this is the last data. ${esc(trouble(e))}</p>`; } }

$('gateForm').onsubmit = e => { e.preventDefault(); const q = $('who').value.trim().replace(/^@/, ''); if (q) findLeagues(q); };
$('sampleBtn').onclick = () => connect({ sample: true, league: 'sample', roster: 1 });
$('refresh').onclick = async () => { const b = $('refresh'); b.classList.add('spin'); await reload(); b.classList.remove('spin'); };
$('switch').onclick = () => { store.set('cfg', null); cfg = null; start(); };
$('weekSel').onchange = e => { S.week = +e.target.value; S.wk = null; show(); };
$('dlg').onclick = e => { if (e.target === $('dlg')) $('dlg').close(); };
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (b.id === 'lookup') compare().catch(x => { $('cmp').innerHTML = `<p class="note err">Couldn't compare: ${esc(x.message)}</p>`; });
  else if (b.id === 'more') { S.more = true; hits(); }
  else if (d.full) { S.full = d.full; show(true); }
  else if (b.id === 'remind') saveReminders();
  else if (d.sub) { const [k, v] = d.sub.split(':'); sub[k] = v; show(); }
  else if (d.tab) { tab = d.tab; if (d.open) sub[d.tab] = d.open; scrollTo(0, 0); show(); }
  else if (d.p) openPlayer(d.p).catch(x => { $('dlgIn').innerHTML = `<p class="note err">Couldn't load games: ${esc(x.message)}</p>`; });
  else if (d.idea) { const t = S.ideas[d.idea]; Object.assign(S.tr, { opp: t.rid, give: new Set(t.give.map(p => p.id)), get: new Set(t.get.map(p => p.id)) }); sub.trades = 'check'; scrollTo(0, 0); show(); }
  else if (d.week) { S.week = +d.week; $('weekSel').value = d.week; S.wk = null; tab = 'week'; sub.week = 'now'; scrollTo(0, 0); show(); }
  else if (d.goal) { goal = d.goal; store.set('goal', goal); show(true); }
  else if (d.mark || d.unmark) { // data-opp: the lock belongs to the opponent
    const theirs = 'opp' in d, k = markKey(S.wk.w, theirs ? S.wk.opp.roster_id : cfg.roster), m = store.get(k, {}); if (d.mark) { const x = (theirs ? S.wk.B : S.wk.A).slots.find(s => s.id === d.mark), g = d.date ? x.all.find(g => g.date === d.date) : [...x.all].reverse().find(g => g.st === 'done' && g.played && E.same(g.fp, x.score)); m[d.mark] = g ? { d: g.date, s: g.fp } : x.score; } else if ('no' in d) m[d.unmark] = { no: 1 }; else delete m[d.unmark]; store.set(k, m); show(true);
  }
  else if (d.sort) { const [t, k] = d.sort.split(':'), s = sort[t]; sort[t] = { k, d: s.k === k ? -s.d : k === 'name' ? 1 : -1 }; show(true); }
});
document.addEventListener('change', e => { if (e.target.id === 'pos') { S.pos = e.target.value; show(true); } if (e.target.dataset.sortby) { const k = e.target.value; sort[e.target.dataset.sortby] = { k, d: k === 'name' ? 1 : -1 }; show(true); } if (e.target.id === 'whose') { S.whose = e.target.value; S.more = false; hits(); } if (e.target.id === 'hurt') { S.hurt = e.target.checked; show(true); } });
document.addEventListener('input', e => { if (e.target.id === 'search') { S.q = e.target.value; S.more = false; hits(); } });
setInterval(() => { if (!document.hidden && cfg && S.week === S.now && tab === 'week' && !$('dlg').open) reload(true); }, 12e4);
// Coming back to an app left open: refresh the numbers, and load the newest version if it has been half a day.
const opened = Date.now(); let seen = Date.now(); document.addEventListener('visibilitychange', () => { if (document.hidden) { seen = Date.now(); return; } if (Date.now() - opened > 432e5) location.reload(); else if (cfg && Date.now() - seen > 12e4 && !$('dlg').open) reload(true); });
start();
}
