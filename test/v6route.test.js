const test = require('node:test'), assert = require('node:assert');
const V = require('../src/js/v6route.js'), P = require('../src/js/v6route-packets.js'), W = require('../src/js/wire.js'), T = require('./tshark.js');
const EV = ['lan', 'seg', 'cost'], PROTO = ['ospf', 'eigrp', 'st', 'mt'], FAULT = ['none', 'both', 'one', 'cut'];
const changes = [2, 3].flatMap(ver => EV.map(ev => V.change({ ver, ev }))), gaps = PROTO.flatMap(proto => FAULT.map(fault => V.gap({ proto, fault })));
const bgps = ['v4', 'v6'].flatMap(over => ['default', 'map'].flatMap(nh => ['none', 'act', 'nhs'].map(miss => V.bgp({ over, nh, miss }))));
const clean = ev => ev.forEach(e => { assert.ok(!/undefined|NaN|null/.test(e.note), e.note); assert.ok(e.note.split(/[.?] /).length <= 5, e.note); });

test('OSPFv3 keeps prefixes out of router and network LSAs, OSPFv2 does not', () => {
  for (const m of changes) for (const db of [m.before, m.after]) {
    const map = JSON.stringify(db.filter(L => L.kind === 'router' || L.kind === 'network'));
    assert.equal(/2001:|\d\/\d/.test(map), m.ver === 2);
    if (m.ver === 3) db.filter(L => L.kind === 'router').forEach(L => assert.ok(L.links.every(k => k.t !== 3)));
  }
});
test('only a change to the map costs an SPF run in OSPFv3', () => {
  for (const m of changes) assert.equal(m.full, m.ver === 2 || m.o.ev === 'cost');
  const seg = changes.find(m => m.ver === 3 && m.o.ev === 'seg');
  assert.deepEqual(seg.sent.map(L => [L.kind, L.adv, L.scope]), [['link', 'R1', 'link'], ['intra', 'R3', 'area']]);
  assert.ok(!V.sees('R4', seg.sent[0])); assert.ok(V.sees('R2', seg.sent[0])); assert.ok(V.sees('R4', seg.sent[1]));
  assert.ok(seg.ev.flatMap(e => e.moves).filter(x => x.L.kind === 'link').every(x => !x.to.includes('R4')));
});
test('both versions compute the same costs, from their own LSAs', () => {
  for (const ev of EV) for (const r of V.RS) {
    const [a, b] = [2, 3].map(ver => V.routes(ver, V.change({ ver, ev }).after, r)), at = (ver, p) => V.P[ver][p];
    /* A second IPv4 address is a stub behind R1, so it costs one interface more than the same prefix hung on the segment. */
    if (ev === 'seg' && r !== 'R1') assert.equal(a[at(2, 'seg')[1]].cost, b[at(3, 'seg')[1]].cost + 10);
    for (const p of ['lan', 'seg']) at(2, p).slice(0, p === 'seg' ? 1 : 2).forEach((x, i) => { assert.equal(a[x]?.cost, b[at(3, p)[i]]?.cost); assert.deepEqual(a[x]?.via, b[at(3, p)[i]]?.via); });
  }
  const far = V.routes(3, changes.find(m => m.ver === 3 && m.o.ev === 'lan').after, 'R4'); assert.deepEqual(far['2001:db8:11::/64'], { cost: 30, via: ['R3'] });
  const r1 = V.routes(3, V.change({ ver: 3, ev: 'cost' }).after, 'R1'); assert.equal(r1['2001:db8:ffff::4/128'].cost, 60); assert.equal(V.routes(3, V.change({ ver: 3, ev: 'cost' }).after, 'R4')['2001:db8:10::/64'].cost, 30);
});
test('BGP: IPv6 works only if the family is active and every next hop resolves', () => {
  for (const m of bgps) { const { over, nh, miss } = m.o; assert.equal(m.r3, miss === 'none' && (over === 'v6' || nh === 'map')); assert.equal(m.r2, miss !== 'act' && (over === 'v6' || nh === 'map')); assert.ok(m.ev.some(e => e.kind === 'p4')); assert.equal(m.ev.some(e => e.kind === 'p6'), m.r3); assert.equal(m.nh.length, over === 'v6' && miss !== 'act' ? 2 : 1); }
  assert.deepEqual(W.ip6bytes(P.mapped('::ffff:10.0.12.1')), [...Array(10).fill(0), 255, 255, 10, 0, 12, 1]);
});
test('one link without IPv6', () => {
  const g = (proto, fault) => gaps.find(m => m.o.proto === proto && m.o.fault === fault), p = (m, f, dead = 0) => { const w = m.res[f][dead]; return w.ok ? w.path[2] : `lost at ${w.at}`; };
  for (const x of PROTO) { assert.deepEqual([4, 6].map(f => p(g(x, 'none'), f, 1)), ['R2', 'R2']); assert.deepEqual([4, 6].map(f => p(g(x, 'cut'), f)), ['R3', 'R3']); assert.equal(p(g(x, 'cut'), 4, 1), 'lost at R1'); }
  for (const x of ['ospf', 'eigrp', 'mt']) for (const f of ['both', 'one']) { assert.equal(p(g(x, f), 4, 1), 'R2'); assert.equal(p(g(x, f), 6), 'R3'); assert.equal(p(g(x, f), 6, 1), 'lost at R1'); assert.equal(g(x, f).spare(6), 1); }
  assert.equal(p(g('st', 'both'), 4), 'R2'); assert.equal(p(g('st', 'both'), 6), 'lost at R2'); assert.equal(g('st', 'both').next(6, false, 'R1').via, 'R2', 'R1 still has the route'); assert.equal(g('st', 'both').spare(6), 0);
  assert.equal(p(g('st', 'one'), 4), 'R3'); assert.equal(p(g('st', 'one'), 4, 1), 'lost at R1', 'IPv4 suffers, too');
  /* The number of independent paths is what a failed router reveals. */
  for (const m of gaps) for (const f of [4, 6]) assert.equal(m.res[f].every(w => w.ok), m.spare(f) === 2, JSON.stringify(m.o));
  assert.equal(V.wide(1), 10240); assert.equal(V.wide(21), 112640);
});
test('narration', () => { [...changes, ...gaps, ...bgps].forEach(m => clean(m.ev)); });
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const m of changes) { P.earlier(m).forEach(L => put(P.lsu(m.ver, L.adv, L, 'seg', 1))); m.ev.forEach(e => e.moves.forEach(x => put(P.lsu(m.ver, x.from, x.L, x.via ? 'seg' : 'p2p', m.seq(x.L))))); m.after.forEach(L => put(P.lsu(m.ver, L.adv, L, L.adv === 'R4' ? 'p2p' : 'seg', 2))); }
  for (const m of gaps) { let n = 0; m.ev.forEach(e => { if (e.kind === 'ping') { n++; for (let i = 0; i < e.w.path.length - 1; i++) put(P.ping(e.w, i, n)); if (!e.w.ok && e.w.f === 6) put(P.unreachable(e.w, n)); } else if (e.kind) put(P.hello(m.o, e)); }); }
  const list = [...seen.values()], chat = bgps.map(m => Object.values(P.bgp(m))); T.wellFormed([...list, ...chat.flat()]);
  /* The same address on the same segment in OSPFv2 and OSPFv3 captures that are judged together is fine. BGP runs are separate conversations with the same ports, so judge each alone. */
  const text = T.judge(list) + chat.map(c => T.judge(c)).join('\n'), has = T.has(text);
  for (const r of [/Version: 3\b/, /Instance ID:.*\b0\b/i, /ff02::5/, /ff02::6/, /ff02::a/, /fe80::4/, /0x2009/i, /0x2001/i, /0x2002/i, /0x0008/i, /2001:db8:11::/, /2001:db8:124::/, /Metric: 50\b/i, /Link State ID:.*\b3072\b|Link State ID: 0\.0\.12\.0/i,
    /Autonomous System: 100\b/i, /IPv6.*0x8e/i, /\bIP \(0xcc\)|0xcc/i, /IPv6 unicast.*2\b/i, /::ffff:10\.0\.12\.1/i, /2001:db8:9::\/48/i, /10\.9\.0\.0\/16/, /2001:db8:ffff::2/, /destination unreachable/i, /4200000001|65001/]) has(r);
  /* The next hops, byte for byte, in our own packets. */
  const field = (p, n) => { const f = p.layers.flatMap(l => l.fields).find(x => x.n === n); return f && p.bytes.slice(f.o, f.o + f.l); };
  const u6 = o => { const m = V.bgp(o), i = m.ev.findIndex(e => e.kind === 'u6'); return P.bgp(m)[i]; };
  assert.deepEqual(field(u6({ over: 'v4', nh: 'default', miss: 'none' }), 'Next hop'), [...Array(10).fill(0), 255, 255, 10, 0, 12, 1]);
  assert.deepEqual(field(u6({ over: 'v6', nh: 'default', miss: 'none' }), 'Next hop length'), [32]);
  /* The router LSA in OSPFv3 has no 2001:db8 in it. */
  const c = changes.find(m => m.ver === 3 && m.o.ev === 'cost'), R = P.lsu(3, 'R1', c.sent[0], 'seg', 2); assert.ok(!R.bytes.join().includes('32,1,13,184'));
});
