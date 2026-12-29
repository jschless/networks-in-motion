const test = require('node:test'), assert = require('node:assert');
const O = require('../src/js/ospf.js');

/* Independent check: brute-force every simple path. */
function brute(links, a, b) {
  let best = Infinity, hops = new Set();
  (function go(at, seen, cost, first) {
    if (at === b) { if (cost < best) { best = cost; hops = new Set([first]); } else if (cost === best) hops.add(first); return; }
    for (const n of O.neighbours(links, at)) if (!seen.includes(n.to)) go(n.to, [...seen, n.to], cost + n.cost, first || n.to);
  })(a, [a], 0, null);
  return { best, hops: [...hops].sort() };
}
test('SPF costs and equal-cost first hops match brute force on random costs', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 200; i++) {
    const links = O.LINKS.map(l => ({ ...l, cost: 10 * (1 + Math.floor(rnd() * 4)) }));
    for (const r of O.ROUTERS) { const f = O.spf(links, r).final;
      for (const d of O.ROUTERS) if (d !== r) { const b = brute(links, r, d);
        assert.equal(f[d].cost, b.best); assert.deepEqual([...f[d].hops].sort(), b.hops); } }
  }
});
test('every single cut heals, and every LSA reaches every router before SPF runs', () => {
  for (const l of O.LINKS) for (const detect of [10, 150, 40000]) {
    const s = O.cutLink(l.id, { detect });
    assert.equal(s.flow.at(-1).end, 'ok', l.id);
    for (const r of O.ROUTERS) for (const o of [l.a, l.b])
      assert.ok(r === o || s.msgs.some(m => m.to === r && m.origin === o && !m.dup), `${r} ${o}`);
    assert.ok(s.lastMsg <= Math.min(...O.ROUTERS.map(r => s.node[r].spf)), l.id);
    assert.ok(s.msgs.every(m => l.id !== m.from + '-' + m.to && l.id !== m.to + '-' + m.from));
  }
});
test('claims the prose makes', () => {
  const s = O.cutLink('R4-R6', { detect: 10 });
  assert.deepEqual(s.flow.map(f => f.end), ['hole', 'loop', 'ok']);
  assert.deepEqual([s.hole, s.loop], [77, 12]);
  assert.equal(O.cutLink('R4-R6', { detect: 150 }).hole - O.cutLink('R4-R6', { detect: 45 }).hole, 105);
  const links = O.LINKS.map(l => (l.id === 'R1-R2' ? { ...l, cost: 100 } : l));
  const fib = Object.fromEntries(O.ROUTERS.map(r => [r, O.spf(links, r).final.R6]));
  assert.deepEqual(O.walk(fib, '', 'R1', 'R6').path, ['R1', 'R3', 'R2', 'R4', 'R6']);
});
test('lowering R4-R5 to 10 gives R1 two equal paths to R5', () => {
  const links = O.LINKS.map(l => (l.id === 'R4-R5' ? { ...l, cost: 10 } : l));
  const f = O.spf(links, 'R1').final.R5; assert.equal(f.cost, 30); assert.deepEqual([...f.hops].sort(), ['R2', 'R3']);
});
test('adjacency ends in the documented states', () => {
  const end = f => { const e = O.adjacency(f).ev.at(-1).state; return e.R1 + '/' + e.R2; };
  assert.equal(end('none'), 'Full/Full'); assert.equal(end('net'), 'Full/Full');
  assert.equal(end('timers'), 'Down/Down'); assert.equal(end('area'), 'Down/Down');
  assert.equal(end('mtu'), 'Exchange/ExStart');
});
