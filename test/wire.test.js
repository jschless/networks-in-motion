/* Encodes every packet the page can show and has Wireshark's dissector judge it. Needs tshark. */
const test = require('node:test'), assert = require('node:assert'), T = require('./tshark.js');
const O = require('../src/js/ospf.js'), A = require('../src/js/areas.js'), P = require('../src/js/packets-ospf.js'), W = require('../src/js/wire.js');
const KINDS = ['normal', 'stub', 'tstub', 'nssa'];
const all = [];
for (const l of O.LINKS) for (const d of [true, false]) for (const m of O.cutLink(l.id).msgs) all.push(P.flooded(m, l.id, d));
for (const f of ['none', 'timers', 'area', 'mtu', 'net']) { const a = O.adjacency(f); for (const e of a.ev) if (e.from) all.push(P.adjacent(e, a.cfg, f)); }
for (const k of KINDS) for (const L of A.lsdb(k)) for (const h of A.flood(L, k).hops) all.push(P.areaHop(L, h));
all.push(P.data({ from: 'A', to: 'R1' }, 0, 1), P.data({ from: 'R4', to: 'R2' }, 3, 2), P.data({ from: 'R6', to: 'B' }, 4, 3));

const G = require('../src/js/segment.js'), X = require('../src/js/switching.js'), PRI = { R1: 1, R2: 1, R3: 1, R4: 1 }, BP = { S1: 32768, S2: 32768, S3: 32768, S4: 32768 };
for (const s of ['boot', 'late', 'fail']) for (const e of G.election(s, PRI)) for (const r of e.hello) all.push(P.drHello(r, e, PRI));
for (const on of [true, false]) for (const d of [[], [1], [0, 1, 2]]) for (const n of G.NET) { const f = G.flap(on, d, n); f.hops.forEach(h => all.push(P.flapHop(h, f.down))); }
for (const to of ['B', 'C']) for (const learned of [true, false]) for (const allowed of [[10, 20], [20]]) for (const s of X.talk('A', to, { learned, allowed }).steps) for (const h of s.hops) all.push(P.l2(h));
for (const r of X.stp(BP).rounds) for (const m of r.msgs) all.push(P.bpduOf(m, false), P.bpduOf(m, true));
all.push(P.bcast());

const h4 = { smac: '02:00:00:00:00:01', dmac: '02:00:00:00:00:02', src: '10.0.0.1', dst: '10.0.0.2' }, h6 = { ...h4, src: '2001:db8::1', dst: '2001:db8::2' };
for (const h of [h4, h6]) all.push(W.udp(h, { sport: 50000, dport: 9 }, p => { p.layer('Data'); p.f('Data', '3 bytes', [1, 2, 3], 'Test'); }).look('Length'), W.tcp(h, { sport: 50000, dport: 179, name: 'BGP', flags: ['SYN'], mss: 1460 }).look('Flags'));
all.push(W.icmp6({ ...h6, hop: 64 }, { type: 128, name: 'echo request' }, p => { p.f('Identifier', 1, W.u16(1), 'Test'); p.f('Sequence number', 1, W.u16(1), 'Test'); }).look('Type'));

test('fields cover every byte exactly once, in order, and focus names a real field', () => T.wellFormed(all));
test('Wireshark finds no malformed packet and no bad checksum', { skip: T.missing && 'tshark not installed' }, () => {
  const text = T.judge(all);
  console.log(all.length, 'packets;', (text.match(/hecksum: 0x\w+ \[correct\]/g) || []).length, 'checksums confirmed');
});
test('every LSA checksum passes the receiver check in RFC 905: both running sums come to zero', () => {
  let n = 0;
  for (const p of all) p.layers.forEach((l, i) => { if (l.name !== 'LSA header' || !p.layers.some(x => x.name === 'Link State Update')) return;
    const a = l.fields[0].o, len = +l.fields.at(-1).v; let c0 = 0, c1 = 0;
    for (const x of p.bytes.slice(a + 2, a + len)) { c0 = (c0 + x) % 255; c1 = (c1 + c0) % 255; }
    assert.deepEqual([c0, c1], [0, 0]); n++; });
  assert.ok(n > 300);
});
test('the LSDB follows the area rules', () => {
  const types = (k, r, a) => [...new Set(A.held(A.lsdb(k), r, k).filter(L => L.area === a || (a === 'x' && L.area === null)).map(L => L.type))].join();
  assert.equal(types('normal', 'R5', 2), '1,3,4'); assert.equal(types('normal', 'R5', 'x'), '5');
  assert.equal(types('stub', 'R5', 2), '1,3'); assert.equal(types('stub', 'R5', 'x'), '');
  assert.equal(types('nssa', 'R5', 2), '1,3,7'); assert.equal(types('nssa', 'R5', 'x'), '');
  const t3 = A.held(A.lsdb('tstub'), 'R5', 'tstub').filter(L => L.type === 3); assert.deepEqual(t3.map(L => L.id), ['0.0.0.0']);
  for (const k of KINDS) { const db = A.lsdb(k); assert.equal(new Set(db.map(L => L.key)).size, db.length); }
});
