const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/trouble.js'), P = require('../src/js/trouble-packets.js'), T = require('./tshark.js');
const clean = t => assert.ok(t && !/undefined|NaN|null|\[object/.test(t), t);

test('the real cause is never ruled out, and the method always finds it', () => {
  assert.deepEqual([...M.TICKETS].sort(), [...M.ALL].sort());
  for (const c of M.ALL) {
    const all = M.replay(c, Object.keys(M.TESTS).map(test => ({ test }))); assert.deepEqual(all.left, [c]);
    const log = M.method(c); assert.ok(log.length <= 4, `${c} takes ${log.length}`); const r = M.replay(c, [...log, { fix: c }]); assert.ok(r.solved); assert.equal(r.steps.at(-1).cls, 'ok');
  }
});
test('facts that the text relies on', () => {
  const same = (t, a, b) => M.answer(t, a).cls === M.answer(t, b).cls;
  assert.ok(same('trace', 'route', 'back'), 'a trace can’t tell the direction'); assert.ok(!same('r1', 'route', 'back')); assert.ok(!same('r2', 'route', 'back'));
  assert.ok(same('gate', 'gw', undefined), 'a wrong gateway doesn’t matter inside the subnet'); assert.ok(!same('ping', 'mtu', 'route')); assert.ok(!same('big', 'mtu', 'dns'));
  assert.equal(M.answer('compare', 'acl').cls, 'ok');
});
test('a wrong fix costs time and rules out one cause', () => {
  const r = M.replay('back', [{ test: 'page' }, { fix: 'gw' }]); assert.equal(r.minutes, 6); assert.ok(!r.solved); assert.ok(!r.left.includes('gw')); assert.ok(r.left.includes('back'));
  const again = M.replay('back', [{ fix: 'back' }, { fix: 'gw' }, { test: 'ping' }]); assert.ok(again.solved); assert.equal(again.steps[2].cls, 'ok');
});
test('every sentence', () => { for (const c of M.ALL) for (const t of Object.keys(M.TESTS)) for (const f of M.ALL) { const { steps } = M.replay(c, [{ test: t }, { fix: f }]); steps.forEach((_, i) => [false, true].forEach(h => clean(M.note(steps, i, h)))); } });
test('packets', () => {
  const all = [], keys = new Set();
  for (const c of [...M.ALL]) for (const t of Object.keys(M.TESTS)) for (const x of P.seen({ test: t }, c)) { const p = x.make(), k = JSON.stringify(p.bytes); if (!keys.has(k)) { keys.add(k); all.push(p); } }
  assert.ok(all.length >= 14, String(all.length)); T.wellFormed(all); const has = T.has(T.judge(all));
  has(/portal\.example/); has(/10\.0\.30\.90/); has(/10\.0\.10\.254/); assert.equal(Math.max(...all.map(p => p.bytes.length)), 1514);
});
