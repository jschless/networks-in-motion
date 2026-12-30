const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/trouble.js'), P = require('../src/js/trouble-pair.js'), F = require('../src/js/trouble-flap.js'), K = require('../src/js/trouble-packets.js'), Q = require('../src/js/trouble-flap-packets.js'), T = require('./tshark.js');
const clean = t => assert.ok(t && !/undefined|NaN|null|\[object/.test(t), t);

test('every pair of faults: keeping a fix that changed any answer always solves it', () => {
  for (const a of M.ALL) for (const b of M.ALL) if (a < b) {
    const w = P.walk([a, b], 'test'); assert.ok(w.solved, `${a} and ${b}`); assert.deepEqual([...w.fixed].sort(), [a, b].sort());
    assert.ok(!P.walk([a, b], 'open').solved, `${a} and ${b}: asking only for the page can’t work`);
    for (const r of Object.keys(P.RULES)) for (const s of P.walk([a, b], r).steps) [false, true].forEach(h => clean(P.note(s, h, r)));
  }
});
test('two faults: a test shows the nearer one, and one fault behaves as before', () => {
  for (const c of M.ALL) for (const t of Object.keys(M.TESTS)) assert.equal(P.answer(t, [c]).cls, M.answer(t, c).cls);
  assert.equal(P.answer('ping', ['acl', 'route']).cls, 'silent'); assert.equal(P.answer('tcp', ['mtu', 'acl']).cls, 'silent'); assert.equal(P.answer('page', ['mtu', 'dns']).cls, 'timeout'); assert.equal(P.answer('r1', []).cls, 'fine');
  /* The trap of ticket 10: the right fix leaves the same error. In the other tickets the error changes. */
  assert.deepEqual(P.PAIRS.map(p => P.walk(p, 'error').solved), [true, false, true, true]);
  P.PAIRS.forEach(p => assert.equal(P.walk(p, 'test').steps.find(s => s.kind === 'fix').changed, p[0] !== 'route'));
});
test('now and then: what is caught and what fits', () => {
  const e = (...a) => F.evidence(...a);
  assert.deepEqual([e('flap', 'five', 'ping', false).log, e('flap', 'five', 'ping', false).change, e('flap', 'five', 'ping', true).log], [3, 1, 0]);
  assert.equal(e('dup', 'five', 'ping', false).seen, 0); assert.equal(e('dup', 'five', 'tcp', false).arp, 2); assert.equal(e('queue', 'five', 'ping', false).counters, 4); assert.equal(e('queue', 'five', 'ping', false).log, 0);
  assert.ok(Math.abs(F.chance('flap', 'minute', 'ping') - 16 / 60) < 1e-9); assert.ok(Math.abs(F.chance('queue', 'five', 'ping') - (1 - 0.75 ** 12)) < 1e-9);
  /* The stated chance of one probe a minute agrees with sliding the probes across the drop. */
  let hit = 0; for (let s = 0; s < 60; s++) { const [a, b] = F.FAULTS.flap.out[0]; for (let t = s; t < 3600; t += 60) if (t >= a && t < b) hit++; } assert.equal(hit, 16);
  for (const f in F.FAULTS) for (const v in F.EVERY) for (const k of ['ping', 'tcp']) for (const c of [false, true]) { F.moments(f, v, k, c).forEach(m => clean(m.text)); const x = e(f, v, k, c); ['log', 'change', 'counters', 'arp'].forEach(n => assert.ok(x[n] <= x.seen)); }
  assert.equal(F.clock(497), '09:08:17');
});
test('packets', () => {
  const all = [], keys = new Set(), add = p => { const k = JSON.stringify(p.bytes); if (!keys.has(k)) { keys.add(k); all.push(p); } };
  for (const p of P.PAIRS) for (const r of Object.keys(P.RULES)) for (const s of P.walk(p, r).steps) for (const x of K.seen({ test: s.test }, s.seen)) add(x.make());
  for (const f in F.FAULTS) for (const k of ['ping', 'tcp']) for (const p of F.probes(f, 'minute', k)) { add(Q.packet(p, k)); if (p.result !== 'lost') add(Q.packet(p, k, true)); }
  T.wellFormed(all); const has = T.has(T.judge(all, { allow: ['Connection reset (RST)'] })); /* X refuses the connection, which is the point. */ has(/time to live: 125/i); has(/time to live: 61/i); has(/443/);
});
