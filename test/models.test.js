const test = require('node:test'), assert = require('node:assert');
const G = require('../src/js/segment.js'), X = require('../src/js/switching.js');
const P1 = { R1: 1, R2: 1, R3: 1, R4: 1 };
const last = (s, p = P1) => { const e = G.election(s, p).at(-1); return [e.dr, e.bdr]; };
test('DR election: priority, router ID, no preemption, priority 0', () => {
  assert.deepEqual(last('boot'), ['R4', 'R3']);
  assert.deepEqual(last('boot', { ...P1, R1: 200 }), ['R1', 'R4']);
  assert.deepEqual(last('late', { ...P1, R4: 255 }), ['R3', 'R2']);
  assert.deepEqual(last('fail'), ['R3', 'R2']);
  assert.deepEqual(last('boot', { R1: 0, R2: 0, R3: 0, R4: 0 }), [null, null]);
  assert.deepEqual(last('boot', { R1: 1, R2: 0, R3: 0, R4: 0 }), ['R1', null]);
});
test('summary hides a flap until the last subnet goes', () => {
  assert.equal(G.flap(false, [], 1).hops.filter(h => h.area !== 1).length, 2);
  assert.equal(G.flap(true, [], 1).hops.filter(h => h.area !== 1).length, 0);
  assert.equal(G.flap(true, [0, 1, 2], 3).hops.filter(h => h.dead).length, 2);
});
test('route preference order', () => {
  const off = [], order = []; for (let i = 0; i < 5; i++) { const w = G.prefer(off).win; order.push(w.join()); off.push(...w); }
  assert.deepEqual(order, ['R2', 'R3', 'R4', 'R5', 'R6']);
});
test('MAC learning', () => {
  const t = X.talk('A', 'B'); assert.ok(t.ok);
  const e = t.steps.at(-1).tables; assert.deepEqual(Object.values(e.S1).map(x => x.who + x.port).sort(), ['AGi0/1', 'BGi0/24']);
  assert.ok(t.steps.every(s => s.hops.every(h => !['C', 'D'].includes(h.to))), 'VLAN 20 hosts see nothing');
  assert.ok(t.steps.every(s => s.hops.every(h => !!h.tag === (h.from[0] === 'S' && h.to[0] === 'S'))), 'tag only on the trunk');
  assert.ok(!X.talk('A', 'B', { allowed: [20] }).ok); assert.ok(!X.talk('A', 'C').ok);
  assert.ok(X.talk('A', 'B', { learned: true }).steps.every(s => s.hops.length <= 1), 'nothing floods once learned');
});
test('spanning tree: lowest bridge ID is root, costs are shortest, forwarding links form a tree, for many priorities and every cut', () => {
  for (let i = 0; i < 256; i++) for (const cut of [null, ...X.LINKS.map(l => l.id)]) {
    const pri = Object.fromEntries(X.SW.map((s, k) => [s, 4096 * (1 + ((i >> (2 * k)) & 3))])), r = X.stp(pri, cut), links = X.LINKS.filter(l => l.id !== cut);
    const want = [...X.SW].sort((a, b) => pri[a] - pri[b] || (X.MAC[a] < X.MAC[b] ? -1 : 1))[0];
    assert.equal(r.root, want); assert.ok(X.SW.every(s => r.view[s].root === want));
    const d = { [want]: 0 }, q = [want]; while (q.length) { const s = q.shift(); for (const l of links) for (const [a, b] of [[l.a, l.b], [l.b, l.a]]) if (a === s && d[b] === undefined) { d[b] = d[a] + 4; q.push(b); } }
    X.SW.forEach(s => assert.equal(r.view[s].cost, d[s]));
    assert.equal(links.length - r.blocked.length, 3);
    links.forEach(l => assert.equal([r.roles[l.a][l.b], r.roles[l.b][l.a]].filter(x => x === 'designated').length, 1));
    assert.ok(X.SW.every(s => X.broadcast('S3', r.roles, cut).at(-1).seen[s] === 1));
  }
});
test('without a tree one broadcast multiplies', () => { const n = X.broadcast('S3', null).map(s => s.hops.length); console.log('copies per step', n.join()); assert.ok(n.at(-1) > n[0]); });
