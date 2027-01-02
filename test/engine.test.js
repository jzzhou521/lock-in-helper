const test = require('node:test'), assert = require('node:assert'), E = require('../src/engine.js');
const near = (a, b, e = .01) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const G = (x, p = 0, date = '1') => ({ x, p, date, mean: E.avg(x) });
test('standard scoring', () => near(E.score({ pts: 42, reb: 10, ast: 11, stl: 2, blk: 1, to: 4, tpm: 3, dd: 1, td: 1, bonus_pt_40p: 1 }, E.STANDARD), 21 + 10 + 11 + 4 + 2 - 4 + 1.5 + 1 + 2 + 2));
test('one game left is worth its mean, less the chance of sitting', () => near(E.plan([G([20, 40], .1)]).value, 27));
test('two games: pass low, lock high', () => { const p = E.plan([G([20, 40]), G([20, 40])]); near(p.cut[0], 30); near(p.value, 35); });
test('a sat final game is zero but a sat earlier game is not', () => near(E.plan([G([30], 1), G([30], 0)]).value, 30));
test('beatChance', () => near(E.beatChance([G([20, 40]), G([20, 40])], 30), .75));
test('simulation agrees with the plan', () => { const p = E.plan([G([10, 30, 50], .1), G([20, 40], .1), G([5, 45], .2)]); near(E.avg([...E.simulate(p, 200000, E.rng(1))]), p.value, .2); });
test('shape averages one and handles no history', () => { near(E.avg(E.shape([30, 40, 50])), 1); near(E.avg(E.shape([])), 1); });
test('sit chance follows injury tags, back-to-backs and recent absences', () => { const c = E.sitChance; assert.equal(c('Out', 0), 1); assert.ok(c('', 0) < .07); assert.ok(c('', 6, 0, true) > c('', 6)); assert.ok(c('GTD', 0) >= .35); assert.ok(c('Out', 0, 2) < 1); });
test('replay uses only earlier games', () => { const g = (date, fp, played = true) => ({ date, fp, played }), b = Array.from({ length: 20 }, (_, i) => g('2025-11-' + String(i + 1).padStart(2, '0'), 25 + i % 5)); assert.equal(E.replay([g('2025-12-01', 50), g('2025-12-03', 10)], b).fp, 50); assert.equal(E.replay([g('2025-12-01', 10), g('2025-12-03', 0, false)], b).fp, 0); assert.equal(E.replay([g('2025-12-01', 10)], []), null); });
test('slot fit', () => { assert.ok(E.fits('G', ['SG'])); assert.ok(!E.fits('G', ['C'])); assert.ok(E.fits('UTIL', ['C'])); assert.ok(!E.fits('PG', ['SG'])); });
const d = (fp, played = true) => ({ st: 'done', fp, played }), pre = { st: 'pre' }, live = fp => ({ st: 'live', fp });
test('slot states', () => {
  const s = (b, g, m) => E.slotState(b, g, m).state;
  assert.equal(s(0, [pre, pre]), 'waiting');
  assert.equal(s(30, [d(30), pre]), 'decide');
  assert.equal(s(30, [d(30), d(20), pre]), 'locked');
  assert.equal(s(20, [d(30), d(20), pre]), 'decide');
  assert.equal(s(20, [d(30), d(20)]), 'last');
  assert.equal(s(30, [d(30), live(12)]), 'locked');
  assert.equal(s(12, [d(30), live(12)]), 'live');
  assert.equal(s(0, [d(30), d(0, false), pre]), 'waiting');
  assert.equal(s(30, [d(30), d(0, false), pre]), 'locked');
  assert.equal(s(0, [d(30), pre]), 'waiting');
  assert.equal(s(30, [d(30), pre], 30), 'locked');
});
test('decide locks a great score and passes a poor one', () => {
  const mk = sc => ({ slot: 'UTIL', state: 'decide', open: true, score: sc, games: [G([20, 40], .05, '2'), G([20, 40], .05, '3')] });
  const m = [mk(60), mk(10)]; E.assignBench(m, []); const r = E.decide(m, [{ state: 'locked', score: 70 }], 'points');
  assert.deepEqual(m.map(x => x.call), ['lock', 'pass']); assert.ok(r.win > .5); assert.ok(m[1].winPass > m[1].winLock);
});
test('win goal gambles when only a big game can win', () => {
  const mk = () => ({ slot: 'UTIL', state: 'decide', open: true, score: 40, games: [G([10, 60], 0, '2')] });
  const a = [mk()]; E.assignBench(a, []); E.decide(a, [{ state: 'locked', score: 50 }], 'points'); assert.equal(a[0].call, 'lock');
  const b = [mk()]; E.assignBench(b, []); E.decide(b, [{ state: 'locked', score: 50 }], 'win'); assert.equal(b[0].call, 'pass');
});
test('bench help goes to one slot only', () => {
  const mk = slot => ({ slot, state: 'last', open: true, score: 5, games: [] }), s = [mk('C'), mk('UTIL')];
  E.assignBench(s, [{ id: 'b', pos: ['C'], games: [G([30, 50], .05, '5')] }]);
  assert.equal(s.reduce((n, x) => n + x.help.length, 0), 1);
});

test('rating scale: best near 97, last starter 60, last rostered 45, never outside 1-99', () => {
  const v = Array.from({ length: 200 }, (_, i) => 60 - i * .25), { rate, spare } = E.rater(v, 90, 130);
  assert.equal(rate(v[89]), 60); assert.equal(rate(v[129]), 45); near(spare, v[129]); assert.ok(rate(v[0]) >= 97 && rate(999) <= 99 && rate(0) >= 1);
  for (let i = 1; i < 200; i++) assert.ok(rate(v[i]) <= rate(v[i - 1]));
});
const P = (id, v, ...pos) => ({ id, v, pos });
test('best lineup moves players around to fit everyone', () => {
  near(E.teamValue([P('a', 40, 'PG', 'SG'), P('b', 30, 'PG')], ['PG', 'SG'], 10), 70);
  near(E.teamValue([P('a', 40, 'PG'), P('b', 30, 'PG')], ['PG', 'C'], 10), 40 + 10 + .12 * 20);
});
test('trade finder swaps surplus for need, helps both, and stays fair', () => {
  const slots = ['PG', 'C'], mine = [P('g1', 40, 'PG'), P('g2', 38, 'PG'), P('c1', 20, 'C')], theirs = [P('c2', 40, 'C'), P('c3', 38, 'C'), P('g3', 20, 'PG')];
  const r = E.findTrades(mine, theirs, slots, 15); assert.ok(r.length);
  for (const t of r) { assert.ok(t.me >= .5 && t.them >= -.2 && t.out >= t.in * .93); const j = E.judge(mine, theirs, t.give, t.get, slots, 15); near(j.me, t.me); near(j.them, t.them); }
});
test('trade finder never offers scraps for a star', () => assert.equal(E.findTrades([P('a', 22, 'PG'), P('b', 21, 'C')], [P('s', 60, 'PG'), P('c', 18, 'C')], ['PG', 'C'], 15).length, 0));
test('level leans on the season, not the last few weeks', () => { near(E.trueLevel(40, 20, null), 35); near(E.trueLevel(40, 20, 45), 40); near(E.trueLevel(null, null, 30), 30); });

const day = i => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), DATES = Array.from({ length: 12 }, (_, i) => day(i));
const man = (id, o = {}) => ({ id, team: 'AAA', pos: ['PG'], exp: 5, avg: 15, mpg: 20, gp: 30, prev: 15, games: DATES.map(d => ({ d, t: 'AAA', m: 20, fp: 15 })), ...o });
test('forecast: more minutes lately and better play without an injured teammate both raise it', () => {
  const plainMan = E.outlook([man('a')], { AAA: DATES }).a, more = E.outlook([man('a', { games: DATES.map((d, i) => ({ d, t: 'AAA', m: i > 6 ? 30 : 20, fp: 15 })) })], { AAA: DATES }).a;
  assert.ok(more.pred > plainMan.pred + 1);
  const star = man('s', { mpg: 34, avg: 40, games: DATES.slice(0, 7).map(d => ({ d, t: 'AAA', m: 34, fp: 40 })) }), up = { games: DATES.map((d, i) => ({ d, t: 'AAA', m: 20, fp: i > 6 ? 25 : 15 })) };
  const o = E.outlook([man('a', up), star], { AAA: DATES }).a, solo = E.outlook([man('a', up)], { AAA: DATES }).a;
  assert.equal(o.wo.id, 's'); assert.equal(o.wo.n, 5); assert.equal(o.outId, 's'); assert.ok(o.pred > solo.pred);
});
test('forecast: scales with the league scoring and never lists a player with too few games', () => {
  const twice = p => ({ ...p, avg: p.avg * 2, prev: p.prev * 2, games: p.games.map(g => ({ ...g, fp: g.fp * 2 })) });
  const a = E.outlook([man('a')], { AAA: DATES }).a, b = E.outlook([twice(man('a'))], { AAA: DATES }, 2).a; assert.ok(Math.abs(b.pred - 2 * a.pred) < 1e-9);
  assert.equal(E.outlook([man('a', { games: [] })], { AAA: DATES }).a, undefined);
  assert.ok(Math.abs(E.reach(20, 20) - .5) < 1e-6); assert.ok(E.reach(10, 20) < .01); assert.ok(E.reach(30, 20) > .99);
});
test('search: accents, initials, teams, punctuation and small typos', () => {
  const L = [['Luka Dončić', 'LAL Los Angeles Lakers PG guard', 90], ['Shai Gilgeous-Alexander', 'OKC Oklahoma City Thunder PG guard', 95], ["Day'Ron Sharpe", 'BKN Brooklyn Nets C center', 50], ['Alperen Şengün', 'HOU Houston Rockets C center', 85], ['Luke Kennard', 'LAL Los Angeles Lakers SG guard', 40]].map(([name, words, rank]) => ({ name, words, rank }));
  const f = q => E.search(L, q).map(p => p.name);
  assert.deepEqual(f('doncic'), ['Luka Dončić']); assert.deepEqual(f('SGA'), ['Shai Gilgeous-Alexander']); assert.deepEqual(f('dayron'), ["Day'Ron Sharpe"]); assert.deepEqual(f('sengun'), ['Alperen Şengün']);
  assert.deepEqual(f('lakers guard'), ['Luka Dončić', 'Luke Kennard']); assert.deepEqual(f('donkic'), ['Luka Dončić']); assert.deepEqual(f('zzzzz'), []); assert.equal(f('')[0], 'Shai Gilgeous-Alexander');
});

test('game forecast mixes projection and form, and copes with either missing', () => {
  assert.ok(Math.abs(E.expect(30, 20) - .97 * 26) < 1e-9); assert.equal(E.expect(0, 20), 20); assert.ok(Math.abs(E.expect(20, 0) - 19) < 1e-9); assert.equal(E.expect(undefined, undefined), 0);
});
test('softness: teams that give up more rate above 1, and few games count for less', () => {
  const g = (opp, n, fp) => Array.from({ length: n }, (_, i) => ({ opp, date: 'd' + i, fp })), s = E.softness([...g('SOFT', 20, 120), ...g('HARD', 20, 80)]), few = E.softness([...g('SOFT', 2, 120), ...g('HARD', 20, 80)]);
  assert.ok(s.SOFT > 1.1 && s.HARD < .9); assert.ok(few.SOFT < s.SOFT && few.SOFT > 1);
});
test('a four-game week is worth more than two games, and no games is worth nothing', () => {
  const v = n => E.weekValue(25, [], 0, Array(n).fill(1)); assert.ok(v(4) > v(3) && v(3) > v(2)); assert.equal(v(0), 0);
});
test('add/drop: drops the weakest, never a better player, and uses an open spot first', () => {
  const p = (id, v, pos = ['PG']) => ({ id, v, pos }), mine = [p('star', 50), p('ok', 25), p('weak', 12)], free = [p('good', 30), p('meh', 14), p('bad', 5)], slots = ['PG', 'UTIL', 'UTIL'];
  const m = E.addDrop(mine, free, slots, 10, false); assert.equal(m[0].add.id, 'good'); assert.equal(m[0].drop.id, 'weak'); assert.ok(Math.abs(m[0].gain - 18) < 1e-9); assert.ok(!m.some(x => x.drop.id === 'star' || x.add.id === 'bad'));
  assert.equal(E.addDrop(mine, free, slots, 10, true)[0].drop, null); assert.deepEqual(E.addDrop([p('a', 50)], [p('b', 20)], ['PG'], 10, false), []);
});
test('calendar: one alert per deadline, in UTC, escaped and folded', () => {
  const c = E.calendar([{ at: new Date('2027-01-03T01:00:00Z'), title: 'Lock check: Dončić, Maxey', text: 'x'.repeat(200) }]);
  assert.ok(c.includes('DTSTART:20270103T001500Z\r\n') && c.includes('DTEND:20270103T010000Z\r\n') && c.includes('SUMMARY:Lock check: Dončić\\, Maxey')); assert.equal(c.match(/BEGIN:VALARM/g).length, 1); assert.ok(c.split('\r\n').every(l => Buffer.byteLength(l) <= 75));
});

test('a player picked up after a game cannot be credited with it', () => {
  const at = h => Date.parse('2027-01-01T00:00:00Z') + h * 36e5, mon = { date: '2026-12-29', st: 'done', fp: 31, played: true, at: at(-70) }, sat = { date: '2027-01-02', st: 'pre', at: at(30) };
  const { games, early } = E.sinceJoin([mon, sat], at(0)); assert.deepEqual([games, early], [[sat], [mon]]);
  assert.equal(E.credited(31, games, early), 0); assert.equal(E.slotState(E.credited(31, games, early), games, null).state, 'waiting');
  const fri = { date: '2027-01-01', st: 'done', fp: 20, played: true, at: at(2) }; const b = E.sinceJoin([mon, fri, sat], at(0)); assert.equal(b.games.length, 2); assert.equal(E.slotState(E.credited(20, b.games, b.early), b.games, null).state, 'decide');
  assert.equal(E.sinceJoin([mon], null).early.length, 0); assert.equal(E.sinceJoin([{ ...mon, at: undefined }], at(0)).early.length, 1);
});
test('settle: an older game in any reading means it was locked', () => {
  const tue = { st: 'done', played: true, fp: 26 }, thu = { st: 'done', played: true, fp: 13 }, sat = { st: 'pre' };
  assert.equal(E.settle([13, 13, 26, 13], [tue, thu, sat]), 26); assert.equal(E.settle([13, 13], [tue, thu, sat]), 13); assert.equal(E.settle([0, 26, 26], [tue, sat]), 26); assert.equal(E.settle([0, 0], [tue, thu]), 0);
  assert.equal(E.slotState(E.settle([13, 26], [tue, thu, sat]), [tue, thu, sat], null).state, 'locked');
  const live = { st: 'live', fp: 4 }; assert.equal(E.slotState(E.settle([4, 26, 0], [tue, live]), [tue, live], null).state, 'locked'); assert.equal(E.slotState(E.settle([4, 0], [tue, live]), [tue, live], null).state, 'live');
});
test('told it is not locked: an older score is never treated as a lock', () => {
  const tue = { st: 'done', played: true, fp: 26 }, thu = { st: 'done', played: true, fp: 13 }, live = { st: 'live', fp: 4 }, sat = { st: 'pre' }, out = { st: 'done', played: false };
  const s = g => { const r = E.slotState(E.unlocked(g), g, null); return [r.state, r.score]; };
  assert.deepEqual(s([tue, live, sat]), ['live', 4]); assert.deepEqual(s([tue, { st: 'live' }]), ['live', 0]); assert.deepEqual(s([tue, thu, sat]), ['decide', 13]); assert.deepEqual(s([tue, thu]), ['last', 13]); assert.equal(s([tue, out, sat])[0], 'waiting'); assert.equal(s([sat])[0], 'waiting');
});
