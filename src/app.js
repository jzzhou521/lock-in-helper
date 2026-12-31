{
const $ = id => document.getElementById(id), E = Engine;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f1 = x => x == null || !isFinite(x) ? '–' : x.toFixed(1), pct = x => x == null ? '–' : Math.round(x * 100) + '%';
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('lockin:' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('lockin:' + k, JSON.stringify(v)); } catch { } } };
const V1 = 'https://api.sleeper.app/v1', V0 = 'https://api.sleeper.app', V2 = 'https://api.sleeper.com';
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], dow = d => DAY[new Date(d + 'T12:00:00Z').getUTCDay()];
const shift = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const mdy = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const STAT = { pts: 'Points', reb: 'Rebounds', ast: 'Assists', stl: 'Steals', blk: 'Blocks', to: 'Turnovers', tpm: 'Threes made', dd: 'Double-double', td: 'Triple-double', bonus_pt_40p: '40+ point game', bonus_pt_50p: '50+ point game', bonus_ast_15p: '15+ assist game', bonus_reb_20p: '20+ rebound game', tf: 'Technical foul', ff: 'Flagrant foul', fgm: 'Shots made', fga: 'Shots taken', fgmi: 'Shots missed', ftm: 'Free throws made', fta: 'Free throws taken', ftmi: 'Free throws missed', tpa: 'Threes taken', tpmi: 'Threes missed', oreb: 'Offensive rebounds', dreb: 'Defensive rebounds', pf: 'Personal fouls' };

const VERSION = 'Version 1.1, December 31, 2026'; // shown at the bottom of Scoring; change it with every update
let cfg = store.get('cfg', null), S = {}, tab = 'week', goal = store.get('goal', 'points'), sort = {}, run = 0;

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
    const st = g.status === 'complete' ? 'done' : g.status === 'pre_game' ? 'pre' : 'live'; S.games[g.game_id] = st;
    for (const [a, b, home] of [[g.home, g.away, 1], [g.away, g.home, 0]]) (S.byTeam[a?.team] ||= []).push({ date: g.date, week: +g.week, opp: b?.team, home, st, id: g.game_id });
  }
  for (const t in S.byTeam) S.byTeam[t].sort((a, b) => a.date < b.date ? -1 : 1);
  S.last = Math.max(1, ...S.sched.map(g => +g.week || 0)); S.now = Math.min(S.now, S.last);
  S.info = {}; S.avg = {}; S.gp = {};
  for (const e of list || []) addInfo(e, true);
}
function addInfo(e, totals) {
  const p = e.player; if (!p || !/^\d+$/.test(e.player_id)) return; // whole NBA teams are listed here too, under ids like DET
  if (!S.info[e.player_id]) S.info[e.player_id] = { id: e.player_id, name: `${p.first_name || ''} ${p.last_name || ''}`.trim(), pos: p.fantasy_positions?.length ? p.fantasy_positions : [p.position].filter(Boolean), team: p.team, inj: p.injury_status, part: p.injury_body_part };
  if (totals && e.stats?.gp) { S.gp[e.player_id] = e.stats.gp; S.avg[e.player_id] = E.score(e.stats, S.sc) / e.stats.gp; }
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
  const list = await get(`${V2}/${kind}/nba/${S.season}/${w}${reg}`, kind === 'stats' ? 6e4 : 6e5), m = {};
  for (const e of list || []) { addInfo(e); if (e.date) (m[e.player_id] ||= {})[e.date] = { fp: E.score(e.stats, S.sc), sp: e.stats?.sp || 0, opp: e.opponent, id: e.game_id, stats: e.stats || {} }; }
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
    const q = proj[id]?.[g.date], mean = q && q.sp > 0 ? q.fp : base;
    const sit = E.sitChance(p.inj, fm?.missed || 0, ahead++, team.some(x => x.date === shift(g.date, -1)), fm?.sat ? .3 : 0);
    return { ...E.makeGame(mean, sh, sit, g), id };
  });
}
const nameOf = rid => { const r = S.rosters.find(x => x.roster_id === rid), u = S.users.find(x => x.user_id === r?.owner_id); return u?.metadata?.team_name?.trim() || u?.display_name || 'Team ' + rid; };
const markKey = w => `marks:${cfg.league}:${cfg.roster}:${w}`;

async function buildWeek(w) {
  const [ms, stats, proj] = await Promise.all([matchups(w), weekRows(w, 'stats'), w >= S.now ? weekRows(w, 'projections') : {}]);
  const me = ms.find(m => m.roster_id === cfg.roster), opp = me?.matchup_id != null ? ms.find(m => m.matchup_id === me.matchup_id && m.roster_id !== cfg.roster) : null;
  const names = S.lg.roster_positions.filter(p => !/^(BN|IR|TAXI)$/.test(p)), forms = {};
  const need = [...new Set([...(me?.players || []), ...(opp?.players || [])])].filter(id => id !== '0');
  await pool(need, async id => { forms[id] = await form(id, (me?.players || []).includes(id)); });
  const marks = store.get(markKey(w), {});
  const side = (m, mine) => {
    if (!m) return { slots: [], bench: [] };
    const r = S.rosters.find(x => x.roster_id === m.roster_id), off = new Set([...(r?.reserve || []), ...(r?.taxi || [])]), st = m.starters || [];
    const slots = names.map((slot, i) => {
      const id = st[i]; if (!id || id === '0') return { slot, id: null, state: 'empty', open: true, score: null, games: [], all: [] };
      const all = weekGames(id, w, stats, proj, forms[id]), k = marks[id], s = E.slotState(m.starters_points?.[i] || 0, all, mine && k != null ? k : null);
      return { slot, id, ...s, open: s.state !== 'locked', all, games: all.filter(g => g.st === 'pre'), form: forms[id] };
    });
    for (const s of slots) if (s.state === 'live') { const g = s.all.find(x => x.st === 'live'), m2 = Math.max(S.avg[s.id] || 0, s.score); s.games.unshift({ ...E.makeGame(m2, E.shape(forms[s.id]?.all || []), 0, g), id: s.id }); s.games[0].x = s.games[0].x.map(x => Math.max(x, s.score)); }
    const bench = (m.players || []).filter(id => !st.includes(id) && !off.has(id)).map(id => ({ id, pos: who(id).pos, games: weekGames(id, w, stats, proj, forms[id]).filter(g => g.st === 'pre'), form: forms[id] }));
    E.assignBench(slots, bench); return { slots, bench };
  };
  const A = side(me, true), B = side(opp, false), res = E.decide(A.slots, B.slots, goal);
  return { w, me, opp, A, B, res, past: w < S.now };
}

/* ---------- drawing ---------- */
const busy = t => `<p class="busy">${t}</p>`;
function scale(s) {
  const h = (s.form?.all || []).slice(-30), wait = s.state === 'decide' && s.plan?.games.length ? s.wait : null, top = Math.max(60, ...h, s.score || 0) * 1.04, at = x => Math.max(0, Math.min(100, x / top * 100)), edge = x => at(x) < 14 ? 'R' : at(x) > 86 ? 'L' : '';
  const near = wait != null && Math.abs(at(wait) - at(s.score)) < 14;
  const mark = (cls, v, t) => `<div class="${cls} ${near ? ((cls === 'now') === (s.score >= wait) ? 'R' : 'L') : edge(v)}" style="left:${at(v)}%"><span>${t} ${f1(v)}</span></div>`;
  return `<div class="scale" role="img" aria-label="Last ${h.length} games from ${f1(Math.min(...h, 99))} to ${f1(Math.max(...h, 0))} fantasy points"><div class="ax"></div>${h.map(x => `<i style="left:${at(x)}%"></i>`).join('')}${[0, 20, 40, 60, 80].filter(x => x < top).map(x => `<em style="left:${at(x)}%">${x}</em>`).join('')}${wait != null ? mark('wait', wait, 'waiting') : ''}${s.score != null && s.state !== 'waiting' ? mark('now', s.score, 'has') : ''}</div>`;
}
const dayList = gs => `<div class="days">${gs.map(g => `<span>${dow(g.date)} ${g.home === 0 ? 'at' : 'vs'} ${esc(g.opp)} <b>${g.st === 'pre' ? (g.p >= .6 ? 'likely out' : 'proj ' + f1(g.mean)) : g.st === 'live' ? f1(g.fp) + ' live' : g.played ? f1(g.fp) : 'did not play'}</b></span>`).join('') || '<span>No games this week</span>'}</div>`;
function rowHtml(s, past) {
  if (!s.id) return `<div class="row"><div class="who"><b>Empty ${esc(s.slot)} slot</b></div><div class="mid">${s.help?.length ? `<p>Start ${s.help.map(b => esc(who(b.id).name)).join(', then ')} here.</p>` : ''}</div><div class="call"></div></div>`;
  const p = who(s.id), next = s.games[0], subs = (s.help || []).map(b => `${esc(who(b.id).name)} (${b.games.map(g => dow(g.date)).join(', ')})`).join(' and ');
  let big = '', sub = '', cls = '', btn = '', why = '';
  const mk = `<button data-mark="${s.id}">I locked this</button>`;
  if (past) { big = f1(s.score ?? 0); sub = 'counted'; }
  else if (s.state === 'locked') { big = `Locked ${f1(s.score)}`; btn = s.how === 'you' ? `<button data-unmark="${s.id}">Undo</button>` : ''; sub = s.how === 'you' ? 'marked by you' : 'seen on Sleeper'; }
  else if (s.state === 'live') { big = 'Playing'; sub = f1(s.score) + ' so far'; }
  else if (s.state === 'waiting') { big = next ? `Plays ${dow(next.date)}` : 'No games left'; why = s.uncounted ? 'An earlier game this week did not count for this slot. ' : ''; }
  else if (s.call === 'final') { big = `Final ${f1(s.score)}`; sub = 'no games left'; }
  else if (s.call === 'lock') { big = 'Lock it'; cls = 'lock'; btn = mk; sub = next ? `before ${dow(next.date)}'s tip-off` : 'no games left'; }
  else { big = 'Pass'; btn = mk; sub = next ? 'wait for ' + dow(next.date) : 'use your bench'; }
  if (!past && (s.call === 'lock' || s.call === 'pass')) {
    why = `Waiting is worth <b>${f1(s.wait)}</b> on average, with a ${pct(E.beatChance(s.plan.games, s.score))} chance of beating ${f1(s.score)}.`;
    if (s.winLock != null && B()) why += ` Win chance: <b>${pct(s.winLock)}</b> if you lock, <b>${pct(s.winPass)}</b> if you pass.`;
  } else if (!past && s.state === 'waiting' && s.plan?.games.length) why += `This slot is worth about <b>${f1(s.plan.value)}</b>${s.plan.games.length > 1 && isFinite(s.plan.cut[0]) ? `. Lock the next game if it reaches <b>${f1(s.plan.cut[0])}</b>` : ''}.`;
  if (!past && subs && s.state !== 'locked' && s.call !== 'lock') why += ` Best plan also uses your bench: ${subs}.`;
  return `<div class="row"><div class="who"><button class="link" data-p="${s.id}">${esc(p.name)}</button><small>${esc(s.slot)}, ${esc(p.team || 'no team')}${p.inj ? ` <span class="tag">${esc(p.inj)}</span>` : ''}</small></div><div class="mid">${scale(s)}${dayList(s.all)}</div><div class="call ${cls}"><b>${big}</b><small>${sub}</small>${btn}</div>${why ? `<p class="why">${why}</p>` : ''}</div>`;
}
const B = () => S.wk?.opp;
function drawScore() {
  $('score').hidden = tab !== 'week';
  const k = S.wk; if (!k?.me) { $('score').innerHTML = `<p style="margin-top:14px">No matchup for this week yet.</p>`; return; }
  const n = L => L.filter(s => s.state === 'locked' || s.call === 'final').length, tot = k.A.slots.length;
  const team = (m, side, v) => `<div><span>${esc(nameOf(m.roster_id))}</span><b>${f1(k.past ? m.points : v)}</b><small>${k.past ? 'final' : `expected<br>${f1(m.points || 0)} now, ${n(side.slots)}/${tot} settled`}</small></div>`;
  $('score').innerHTML = `<div class="vs">${team(k.me, k.A, k.res.me)}${k.opp ? team(k.opp, k.B, k.res.opp) : '<div><span>No opponent</span></div>'}</div>${k.opp && !k.past ? `<div class="odds"><i><u style="width:${k.res.win * 100}%"></u></i><p>${pct(k.res.win)} chance to win</p></div>` : ''}`;
}
const views = {
  async week() {
    const k = S.wk = await buildWeek(S.week); if (!k) return '';
    const rank = s => s.call === 'lock' ? 0 : s.call === 'pass' ? 1 : s.state === 'live' ? 2 : s.state === 'empty' ? 2 : s.state === 'waiting' ? 3 : s.call === 'final' ? 4 : 5;
    const list = [...k.A.slots].sort((a, b) => k.past ? 0 : rank(a) - rank(b)), L = list.filter(s => s.call === 'lock').length, P = list.filter(s => s.call === 'pass').length;
    const title = k.past ? `Week ${k.w} is over` : L + P === 0 ? 'Nothing to decide right now' : `${L} to lock, ${P} to pass`;
    const bench = k.past ? [] : k.A.bench.map(b => ({ ...b, v: E.plan(b.games).value })).sort((a, b) => (b.v || 0) - (a.v || 0));
    return `<div class="head"><div><h2>${title}</h2><p class="mute">${k.past ? 'What each starter ended up with.' : 'Orange is the score in hand. The dashed line is what waiting is worth. Dots are recent games.'}</p></div>${k.past ? '' : `<div class="seg" role="group" aria-label="Advice aims for"><button data-goal="points" aria-pressed="${goal === 'points'}">Most points</button><button data-goal="win" aria-pressed="${goal === 'win'}">Best chance to win</button></div>`}</div>
    ${S.lg.settings?.game_mode !== 1 ? '<p class="note">This league is not set to Lock-In mode, so lock advice does not apply to it. Player, free agent and league pages still work.</p>' : ''}
    ${k.past || cfg.sample ? '' : '<p class="note">Sleeper does not share which scores are locked. When you lock one in Sleeper, tap “I locked this” so the totals stay right.</p>'}
    ${list.map(s => rowHtml(s, k.past)).join('')}
    ${bench.length ? `<section><h2>Bench</h2><div class="scroll"><table><tr><th>Player</th><th>Games left</th><th>Worth in an open slot</th></tr>${bench.map(b => `<tr><td><button class="link" data-p="${b.id}">${esc(who(b.id).name)}</button><small>${esc(who(b.id).pos.join('/'))}, ${esc(who(b.id).team || 'no team')} ${esc(who(b.id).inj || '')}</small></td><td>${b.games.map(g => dow(g.date)).join(', ') || 'none'}</td><td>${f1(b.v)}</td></tr>`).join('')}</table></div></section>` : ''}
    ${k.opp ? `<section><h2>${esc(nameOf(k.opp.roster_id))}</h2><div class="scroll"><table><tr><th>Player</th><th>Has</th><th>Games left</th><th>Likely ends near</th></tr>${k.B.slots.filter(s => s.id).map(s => `<tr><td><button class="link" data-p="${s.id}">${esc(who(s.id).name)}</button><small>${esc(s.slot)}</small></td><td>${f1(s.score)}${s.state === 'locked' ? ' locked' : ''}</td><td>${s.state === 'locked' ? 'done' : s.games.length || 'none'}</td><td>${f1(k.past || s.state === 'locked' || s.call === 'lock' || s.call === 'final' ? s.score : s.plan?.value)}</td></tr>`).join('')}</table></div></section>` : ''}`;
  },
  async players() {
    const mine = S.rosters.find(r => r.roster_id === cfg.roster)?.players || [], rows = [];
    await pool(mine, async id => { const f = await form(id), l10 = f.now.slice(-10); rows.push({ id, name: who(id).name, avg: E.avg(f.now), l10: E.avg(l10), lo: E.quantile(f.now, .2), hi: E.quantile(f.now, .8), miss: f.missed, gp: f.now.length }); });
    const opts = Object.values(S.info).filter(p => p.team || S.gp[p.id]).sort((a, b) => (S.avg[b.id] || 0) - (S.avg[a.id] || 0)); S.byName = Object.fromEntries(opts.map(p => [`${p.name} (${p.team || 'FA'})`, p.id]));
    return `<div class="head"><div><h2>Look up any player</h2><p class="mute">Every game played, scored with your league's rules. Add a second player to compare.</p></div></div>
    <datalist id="all">${opts.map(p => `<option value="${esc(p.name)} (${esc(p.team || 'FA')})">`).join('')}</datalist>
    <div class="cols"><label>Player<input id="find" list="all" placeholder="Start typing a name" autocomplete="off"></label><label>Compare with (optional)<input id="find2" list="all" placeholder="Second player" autocomplete="off"></label></div><p style="margin-top:12px"><button class="go" id="lookup">Show games</button></p><div id="cmp"></div>
    <section><h2>Your roster</h2><div class="scroll">${table('roster', [['name', 'Player'], ['avg', 'Average'], ['l10', 'Last 10'], ['lo', 'Bad night'], ['hi', 'Good night'], ['gp', 'Played'], ['miss', 'Missed, last 15']], rows, 'avg', r => `<tr><td><button class="link" data-p="${r.id}">${esc(r.name)}</button><small>${esc(who(r.id).pos.join('/'))}, ${esc(who(r.id).team || 'no team')} ${esc(who(r.id).inj || '')}</small></td><td>${f1(r.avg)}</td><td>${f1(r.l10)}</td><td>${f1(r.lo)}</td><td>${f1(r.hi)}</td><td>${r.gp}</td><td>${r.miss}</td></tr>`)}</div><p class="mute"><small>A bad night is the 20th percentile game and a good night the 80th. A high good night matters more in Lock-In, because you choose which game counts.</small></p></section>`;
  },
  async free() {
    const w = Math.max(S.now, S.week), [stats, proj] = await Promise.all([weekRows(w, 'stats'), weekRows(w, 'projections')]), owned = new Set(S.rosters.flatMap(r => [...(r.players || []), ...(r.reserve || []), ...(r.taxi || [])])), pos = S.pos || '';
    const base = Object.keys(S.info).filter(id => !owned.has(id) && who(id).team && (S.avg[id] || 0) > 8 && (!pos || E.fits(pos, who(id).pos)));
    const quick = base.map(id => ({ id, v: E.plan(weekGames(id, w, stats, proj, null).filter(g => g.st === 'pre')).value || 0 })).sort((a, b) => b.v - a.v).slice(0, 30), rows = [];
    await pool(quick, async ({ id }) => { const f = await form(id), g = weekGames(id, w, stats, proj, f).filter(x => x.st === 'pre'); rows.push({ id, name: who(id).name, v: E.plan(g).value || 0, g, n: g.length, avg: E.avg(f.now), l5: E.avg(f.now.slice(-5)), hi: E.quantile(f.now, .8) }); });
    return `<div class="head"><div><h2>Best pickups, week ${w}</h2><p class="mute">Ranked by what one open slot is worth if you add the player now and lock well.</p></div><label>Position<select id="pos">${[['', 'All'], ['PG', 'PG'], ['SG', 'SG'], ['SF', 'SF'], ['PF', 'PF'], ['C', 'C'], ['G', 'Any guard'], ['F', 'Any forward']].map(([v, t]) => `<option value="${v}" ${v === pos ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
    <div class="scroll">${table('free', [['name', 'Player'], ['v', 'Slot worth'], ['n', 'Games left'], ['avg', 'Average'], ['l5', 'Last 5'], ['hi', 'Good night']], rows, 'v', r => `<tr><td><button class="link" data-p="${r.id}">${esc(r.name)}</button><small>${esc(who(r.id).pos.join('/'))}, ${esc(who(r.id).team)} ${esc(who(r.id).inj || '')}</small></td><td>${f1(r.v)}</td><td>${r.g.map(g => dow(g.date)).join(', ') || 'none'}</td><td>${f1(r.avg)}</td><td>${f1(r.l5)}</td><td>${f1(r.hi)}</td></tr>`)}</div>${w < S.last ? '<p class="mute"><small>To plan ahead, pick a later week at the top.</small></p>' : ''}`;
  },
  async history() {
    const weeks = []; for (let w = S.lg.settings?.start_week || 1; w < S.now + (S.season !== S.st.season ? 1 : 0); w++) weeks.push(w);
    const all = {}; await pool(weeks, async w => { all[w] = await matchups(w); });
    const T = {}; for (const r of S.rosters) T[r.roster_id] = { id: r.roster_id, w: 0, l: 0, t: 0, pf: 0, best: 0, gw: 0 };
    const mine = [], playoff = S.lg.settings?.playoff_week_start || 99;
    for (const w of weeks) for (const m of all[w]) {
      const o = all[w].find(x => x.matchup_id === m.matchup_id && x.matchup_id != null && x !== m), t = T[m.roster_id]; if (!t || !m.points) continue;
      t.pf += m.points; t.gw++; t.best = Math.max(t.best, m.points);
      if (o && w < playoff) m.points > o.points ? t.w++ : m.points < o.points ? t.l++ : t.t++;
      if (m.roster_id === cfg.roster) mine.push({ w, me: m.points, opp: o?.points, on: o?.roster_id, m });
    }
    const ids = [...new Set(mine.flatMap(x => x.m.starters || []))].filter(x => x && x !== '0'), logs = {}, olds = {};
    await pool(ids, async id => { [logs[id], olds[id]] = await Promise.all([log(id).catch(() => []), log(id, prev()).catch(() => [])]); });
    let got = 0, max = 0, rule = 0, ruleGot = 0; const miss = [];
    for (const x of mine) (x.m.starters || []).forEach((id, i) => {
      const L = logs[id]; if (!L) return; const wk = L.filter(g => g.week === x.w), b = x.m.starters_points?.[i] || 0; if (!wk.length) return;
      const top = Math.max(b, ...wk.map(g => g.fp)); got += b; max += top; if (top - b > 3) miss.push({ w: x.w, id, b, top, d: top - b });
      const first = wk[0].date, r = E.replay(wk, [...olds[id], ...L.filter(g => g.date < first)]); if (r) { rule += r.fp; ruleGot += b; }
    });
    miss.sort((a, b) => b.d - a.d);
    const st = Object.values(T).sort((a, b) => b.w - a.w || b.pf - a.pf), h2h = {}; for (const x of mine) if (x.on) { const h = h2h[x.on] ||= { w: 0, l: 0, pf: 0, pa: 0 }; x.me > x.opp ? h.w++ : h.l++; h.pf += x.me; h.pa += x.opp; }
    const past = []; let pid = S.lg.previous_league_id, guard = 0; while (pid && pid !== '0' && guard++ < 8) { const [l, ro, us] = await Promise.all([get(`${V1}/league/${pid}`), get(`${V1}/league/${pid}/rosters`), get(`${V1}/league/${pid}/users`)]); if (!l) break; past.push({ l, ro: ro || [], us: us || [] }); pid = l.previous_league_id; }
    const own = S.rosters.find(r => r.roster_id === cfg.roster)?.owner_id;
    if (!mine.length) return '<h2>No finished weeks yet</h2><p class="mute">Your results and lock review appear here once a week is complete.</p>';
    return `<div class="head"><div><h2>Your locks so far</h2><p class="mute">How much of your starters' best games you kept.</p></div></div>
    <div class="facts"><div><b>${pct(got / max)}</b><span>of the best possible score</span></div><div><b>${f1((max - got) / mine.length)}</b><span>points missed per week</span></div><div><b>${rule >= ruleGot ? '+' : '−'}${f1(Math.abs(rule - ruleGot) / mine.length)}</b><span>per week if you had followed this app's rule</span></div></div>
    <p class="mute"><small>The rule is replayed with only the games known at the time, on the same starters, without bench swaps or injury news. Nobody reaches 100%: the best game is only obvious afterwards.${cfg.sample ? ' Sample teams never lock, so they always take the last game.' : ''}</small></p>
    <section><h3>Weekly scores</h3><div class="chart" id="wkChart"></div><p class="read" id="wkRead"></p></section>
    <div class="cols"><section><h3>Biggest misses</h3><table><tr><th>Player</th><th>Counted</th><th>Best</th></tr>${miss.slice(0, 8).map(m => `<tr><td><button class="link" data-p="${m.id}">${esc(who(m.id).name)}</button><small>Week ${m.w}</small></td><td>${f1(m.b)}</td><td>${f1(m.top)}</td></tr>`).join('')}</table></section>
    <section><h3>Against each team</h3><table><tr><th>Opponent</th><th>Record</th><th>Average margin</th></tr>${Object.entries(h2h).map(([id, h]) => `<tr><td>${esc(nameOf(+id))}</td><td>${h.w}–${h.l}</td><td>${f1((h.pf - h.pa) / (h.w + h.l))}</td></tr>`).join('')}</table></section></div>
    <section><h3>Standings</h3><div class="scroll"><table><tr><th>Team</th><th>Record</th><th>Points per week</th><th>Best week</th></tr>${st.map(t => `<tr class="${t.id === cfg.roster ? 'me' : ''}"><td>${esc(nameOf(t.id))}</td><td>${t.w}–${t.l}${t.t ? '–' + t.t : ''}</td><td>${f1(t.gw ? t.pf / t.gw : 0)}</td><td>${f1(t.best)}</td></tr>`).join('')}</table></div></section>
    ${past.length ? `<section><h3>Past seasons</h3><div class="scroll"><table><tr><th>Season</th><th>Your record</th><th>Your points</th><th>Best record</th></tr>${past.map(({ l, ro, us }) => { const s = r => r?.settings || {}, me = ro.find(r => r.owner_id === own), b = [...ro].sort((x, y) => (s(y).wins || 0) - (s(x).wins || 0) || (s(y).fpts || 0) - (s(x).fpts || 0))[0], u = us.find(x => x.user_id === b?.owner_id); return `<tr><td>${esc(l.season)}</td><td>${me ? `${s(me).wins ?? 0}–${s(me).losses ?? 0}` : 'not in league'}</td><td>${me ? Math.round(s(me).fpts || 0) : '–'}</td><td>${esc(u?.metadata?.team_name || u?.display_name || '–')} ${s(b).wins ?? 0}–${s(b).losses ?? 0}</td></tr>`; }).join('')}</table></div></section>` : ''}`.concat((S.after = () => bars('wkChart', 'wkRead', mine.map(x => ({ v: x.me, on: x.me > (x.opp ?? 0), t: `Week ${x.w}: ${f1(x.me)}${x.on ? ` to ${f1(x.opp)} against ${nameOf(x.on)}, ${x.me > x.opp ? 'won' : 'lost'}` : ''}`, x: x.w })), null, 'Orange weeks are wins. Tap a bar for the score.'), ''));
  },
  async scoring() {
    const keys = [...new Set([...Object.keys(E.STANDARD), ...Object.keys(S.sc).filter(k => S.sc[k])])], diff = keys.filter(k => (S.sc[k] || 0) !== (E.STANDARD[k] || 0));
    const F = [['pts', 28], ['reb', 8], ['ast', 6], ['stl', 1], ['blk', 1], ['to', 3], ['tpm', 3], ['fgm', 10], ['fga', 20], ['ftm', 5], ['fta', 6], ['tf', 0], ['ff', 0]].filter(([k], i) => i < 7 || S.sc[k] || (k === 'fga' && S.sc.fgmi) || (k === 'fta' && S.sc.ftmi) || (S.sc.fgmi && k === 'fgm') || (S.sc.ftmi && k === 'ftm'));
    S.after = () => { const go = () => { const s = {}; F.forEach(([k]) => s[k] = +$('c-' + k).value || 0); s.fgmi = (s.fga || 0) - (s.fgm || 0); s.ftmi = (s.fta || 0) - (s.ftm || 0); const t = [s.pts, s.reb, s.ast, s.stl, s.blk].filter(x => x >= 10).length; s.dd = +(t > 1); s.td = +(t > 2); s.bonus_pt_40p = +(s.pts >= 40); s.bonus_pt_50p = +(s.pts >= 50); s.bonus_ast_15p = +(s.ast >= 15); s.bonus_reb_20p = +(s.reb >= 20); $('calc').textContent = f1(E.score(s, S.sc)); }; F.forEach(([k]) => $('c-' + k).addEventListener('input', go)); go(); };
    return `<div class="cols"><div><h2>${diff.length ? 'Your league changed the standard scoring' : 'Your league uses standard scoring'}</h2><p class="mute">${diff.length ? `Different from standard: ${diff.map(k => STAT[k] || k).join(', ').toLowerCase()}. ` : ''}All advice uses the “Your league” column.</p>
    <table style="margin-top:12px"><tr><th>Stat</th><th>Your league</th><th>Sleeper standard</th></tr>${keys.map(k => `<tr class="${diff.includes(k) ? 'me' : ''}"><td>${esc(STAT[k] || k)}</td><td>${S.sc[k] || 0}</td><td>${E.STANDARD[k] || 0}</td></tr>`).join('')}</table></div>
    <div><h2>Score a stat line</h2><p style="font:700 76px/1.1 var(--num)" id="calc" aria-live="polite"></p><div class="fields">${F.map(([k, v]) => `<label>${STAT[k]}<input id="c-${k}" type="number" inputmode="numeric" min="0" value="${v}"></label>`).join('')}</div>
    <p class="mute" style="margin-top:12px"><small>Bonuses stack: a triple-double also earns the double-double points, and a 50-point game also earns the 40-point bonus.</small></p>
    <section><h3>Lock-In rules</h3><p>Each starter counts one game a week. After a player's game you can lock that score until their next tip-off. Once the next game starts, the old score is gone. If you never lock, the team's last game of the week counts, and that is zero if the player sits. Games played on your bench do not count.</p></section></div></div><p class="mute" id="version" style="margin-top:36px"><small>${VERSION}</small></p>`;
  }
};
function table(key, cols, rows, def, row) {
  const s = sort[key] ||= { k: def, d: -1 }; rows = [...rows].sort((a, b) => (typeof a[s.k] === 'string' ? a[s.k].localeCompare(b[s.k]) : a[s.k] - b[s.k]) * s.d);
  return `<table><tr>${cols.map(([k, t]) => `<th ${s.k === k ? `aria-sort="${s.d < 0 ? 'descending' : 'ascending'}"` : ''}><button data-sort="${key}:${k}">${t}</button></th>`).join('')}</tr>${rows.map(row).join('')}</table>`;
}
function bars(id, read, data, line, hint) {
  const el = $(id); if (!el || !data.length) return; $(read).textContent = hint;
  const W = el.clientWidth || 600, H = 200, top = Math.max(1, ...data.map(d => d.v), line || 0) * 1.08, base = H - 22, w = Math.min(90, (W - 34) / data.length), y = v => base - Math.max(0, v) / top * (base - 6), step = top > 200 ? 100 : top > 90 ? 40 : 20, grid = []; for (let v = 0; v < top; v += step) grid.push(v);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(hint)}">${grid.map(v => `<line x1="30" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="26" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}${data.map((d, i) => `<rect class="b ${d.on ? 'on' : ''}" x="${34 + i * w + 1}" y="${y(d.v)}" width="${Math.max(2, w - 2)}" height="${base - y(d.v)}" rx="${Math.min(3, w / 4)}"/>${d.x != null && (w > 20 || i % 5 === 0) ? `<text x="${34 + i * w + w / 2}" y="${H - 6}" text-anchor="middle">${esc(d.x)}</text>` : ''}<rect data-i="${i}" x="${34 + i * w}" y="0" width="${w}" height="${H}" fill="transparent"/>`).join('')}${line ? `<line x1="30" x2="${W}" y1="${y(line)}" y2="${y(line)}" stroke="var(--ink)" stroke-width="2" stroke-dasharray="5 4"/>` : ''}</svg>`;
  const show = e => { const i = e.target.dataset?.i; if (i != null) $(read).textContent = data[i].t; }; el.onpointermove = show; el.onclick = show;
}

/* ---------- player page ---------- */
async function openPlayer(id, season = S.season) {
  const p = who(id); $('dlgIn').innerHTML = `<h2>${esc(p.name)}</h2>${busy('Loading games…')}`; if (!$('dlg').open) $('dlg').showModal();
  const L = await log(id, season), G = L.filter(g => g.played), fp = G.map(g => g.fp), dates = new Set(L.map(g => g.date)), m = f => E.avg(G.filter(f).map(g => g.fp)), max = Math.max(0, ...fp);
  const own = S.rosters.find(r => r.players?.includes(id)), nx = (S.byTeam[p.team] || []).filter(g => g.st === 'pre').slice(0, 4), wk = {}; for (const g of G) wk[g.week] = Math.max(wk[g.week] || 0, g.fp);
  const opp = {}; for (const g of G) (opp[g.opp] ||= []).push(g.fp);
  $('dlgIn').innerHTML = `<div class="head"><div><h2>${esc(p.name)}</h2><p class="mute">${esc(p.pos.join('/'))}, ${esc(p.team || 'no team')}. ${own ? 'On ' + esc(nameOf(own.roster_id)) : 'Free agent'}. ${p.inj ? `<span class="tag">${esc(p.inj)}${p.part ? ', ' + esc(p.part.toLowerCase()) : ''}</span>` : ''}</p></div><select id="psea" aria-label="Season">${[0, 1, 2, 3, 4].map(i => S.season - i).map(y => `<option value="${y}" ${+season === y ? 'selected' : ''}>${y}–${String(y + 1).slice(2)}</option>`).join('')}</select><button id="pclose">Close</button></div>
  ${G.length ? `<div class="facts">${[['Average', f1(E.avg(fp))], ['Last 10', f1(E.avg(fp.slice(-10)))], ['Bad night', f1(E.quantile(fp, .2))], ['Good night', f1(E.quantile(fp, .8))], ['Best game', f1(max)], ['Best game each week', f1(E.avg(Object.values(wk)))], ['Missed', L.length - G.length], ['Home', f1(m(g => !g.away))], ['Away', f1(m(g => g.away))], ['Back-to-backs', G.some(g => dates.has(shift(g.date, -1))) ? f1(m(g => dates.has(shift(g.date, -1)))) : '–']].map(([t, v]) => `<div><b>${v}</b><span>${t}</span></div>`).join('')}</div>
  <div class="chart" id="pChart"></div><p class="read" id="pRead"></p>
  ${nx.length && season === S.season ? `<p><b>Next:</b> ${nx.map(g => `${dow(g.date)} ${mdy(g.date)} ${g.home ? 'vs' : 'at'} ${esc(g.opp)}${opp[g.opp] ? ` (averages ${f1(E.avg(opp[g.opp]))} in this matchup)` : ''}`).join(', ')}</p>` : ''}
  <div class="scroll" style="margin-top:12px"><table><tr><th>Game</th><th>Fantasy</th><th>Min</th><th>Pts</th><th>Reb</th><th>Ast</th><th>Stl</th><th>Blk</th><th>TO</th><th>3s</th></tr>${[...L].reverse().map(g => `<tr><td>${mdy(g.date)} ${g.away ? 'at' : 'vs'} ${esc(g.opp)}</td>${g.played ? `<td><b>${f1(g.fp)}</b></td><td>${Math.round(g.sp / 60)}</td>${['pts', 'reb', 'ast', 'stl', 'blk', 'to', 'tpm'].map(k => `<td>${g.stats[k] || 0}</td>`).join('')}` : '<td>–</td><td colspan="8">Did not play</td>'}</tr>`).join('')}</table></div>` : '<p class="note">No games in this season.</p>'}`;
  $('pclose').onclick = () => $('dlg').close(); $('psea').onchange = e => openPlayer(id, e.target.value);
  const top = E.quantile(fp, .8); bars('pChart', 'pRead', G.slice(-40).map(g => ({ v: g.fp, on: g.fp >= top, t: `${mdy(g.date)} ${g.away ? 'at' : 'vs'} ${g.opp}: ${f1(g.fp)} (${g.stats.pts || 0} pts, ${g.stats.reb || 0} reb, ${g.stats.ast || 0} ast)` })), E.avg(fp), 'Last 40 games. Orange is the top fifth, the dashed line the average. Tap a bar for details.');
}
async function compare() {
  const ids = ['find', 'find2'].map(k => S.byName[$(k)?.value]).filter(Boolean); if (!$('cmp')) return;
  if (ids.length === 1 && !($('find').value && $('find2').value)) return openPlayer(ids[0]);
  if (ids.length < 2) { $('cmp').innerHTML = '<p class="note">Pick a name from the list that appears as you type.</p>'; return; }
  $('cmp').innerHTML = busy('Comparing…'); const D = await Promise.all(ids.map(async id => { const f = await form(id), L = await log(id), wk = {}; for (const g of L) if (g.played) wk[g.week] = Math.max(wk[g.week] || 0, g.fp); return [E.avg(f.now), E.avg(f.now.slice(-10)), E.quantile(f.now, .2), E.quantile(f.now, .8), E.avg(Object.values(wk)), f.missed]; }));
  $('cmp').innerHTML = `<table style="margin-top:16px"><tr><th></th>${ids.map(id => `<th><button class="link" data-p="${id}">${esc(who(id).name)}</button></th>`).join('')}</tr>${['Average', 'Last 10', 'Bad night', 'Good night', 'Best game each week', 'Missed, last 15'].map((t, i) => { const a = D[0][i], b = D[1][i], w = i === 5 ? (a < b ? 0 : 1) : (a > b ? 0 : 1); return `<tr><td>${t}</td>${[a, b].map((v, j) => `<td>${j === w && a !== b ? `<b>${i === 5 ? v : f1(v)}</b>` : i === 5 ? v : f1(v)}</td>`).join('')}</tr>`; }).join('')}</table><p class="mute"><small>“Best game each week” is the closest thing to a Lock-In ceiling.</small></p>`;
}

/* ---------- moving around ---------- */
const TABS = [['week', 'This week'], ['players', 'Players'], ['free', 'Pickups'], ['history', 'History'], ['scoring', 'Scoring']];
async function show(quiet) {
  const me = ++run; $('tabs').innerHTML = TABS.map(([k, t]) => `<button data-tab="${k}" ${k === tab ? 'aria-current="page"' : ''}>${t}</button>`).join('');
  if (!quiet) $('view').innerHTML = busy(tab === 'history' ? 'Going through every finished week…' : 'Loading from Sleeper…');
  S.after = null;
  try {
    if (tab !== 'week' && S.wk?.w !== S.week) { S.wk = await buildWeek(S.week); if (me !== run) return; }
    const h = await views[tab](); if (me !== run) return;
    $('view').innerHTML = h; $('msg').innerHTML = ''; drawScore(); S.after?.();
  } catch (e) { if (me !== run) return; console.error(e); $('msg').innerHTML = `<p class="note err">${esc(trouble(e))}</p>`; if (!quiet) $('view').innerHTML = ''; }
}
async function start() {
  if (!cfg) { $('gate').hidden = false; $('app').hidden = true; return; }
  $('gate').hidden = true; $('app').hidden = false; $('view').innerHTML = busy('Loading your league…'); S = {};
  try {
    await loadBase(); S.week = S.now; if (!S.rosters.some(r => r.roster_id === cfg.roster)) { cfg = null; return start(); }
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
const fresh = () => { for (const [k] of cache) if (!/&season=/.test(k) || k.includes('season=' + S.season)) cache.delete(k); };
async function reload(quiet) { if (!cfg) return; const w = S.week; try { if (!quiet) { fresh(); $('msg').innerHTML = ''; } if (!S.sched) return start(); const wk = S.wk; await loadBase(); S.week = w; S.wk = wk; if (tab !== 'week') S.wk = await buildWeek(w); await show(true); } catch (e) { $('msg').innerHTML = `<p class="note err">Couldn't refresh, so this is the last data. ${esc(trouble(e))}</p>`; } }

$('gateForm').onsubmit = e => { e.preventDefault(); const q = $('who').value.trim().replace(/^@/, ''); if (q) findLeagues(q); };
$('sampleBtn').onclick = () => connect({ sample: true, league: 'sample', roster: 1 });
$('refresh').onclick = async e => { e.target.textContent = 'Refreshing…'; await reload(); e.target.textContent = 'Refresh'; };
$('switch').onclick = () => { store.set('cfg', null); cfg = null; start(); };
$('weekSel').onchange = e => { S.week = +e.target.value; S.wk = null; show(); };
$('dlg').onclick = e => { if (e.target === $('dlg')) $('dlg').close(); };
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (b.id === 'lookup') compare().catch(x => { $('cmp').innerHTML = `<p class="note err">Couldn't compare: ${esc(x.message)}</p>`; });
  else if (d.tab) { tab = d.tab; scrollTo(0, 0); show(); }
  else if (d.p) openPlayer(d.p).catch(x => { $('dlgIn').innerHTML = `<p class="note err">Couldn't load games: ${esc(x.message)}</p>`; });
  else if (d.goal) { goal = d.goal; store.set('goal', goal); show(true); }
  else if (d.mark || d.unmark) { const k = markKey(S.week), m = store.get(k, {}); if (d.mark) m[d.mark] = S.wk.A.slots.find(s => s.id === d.mark).score; else delete m[d.unmark]; store.set(k, m); show(true); }
  else if (d.sort) { const [t, k] = d.sort.split(':'), s = sort[t]; sort[t] = { k, d: s.k === k ? -s.d : k === 'name' ? 1 : -1 }; show(true); }
});
document.addEventListener('change', e => { if (e.target.id === 'pos') { S.pos = e.target.value; show(true); } });
setInterval(() => { if (!document.hidden && cfg && S.week === S.now && tab === 'week' && !$('dlg').open) reload(true); }, 12e4);
start();
}
