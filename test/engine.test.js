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
