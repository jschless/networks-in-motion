const test = require('node:test'), assert = require('node:assert'), T = require('./tshark.js');
const L = require('../src/js/etherchannel.js'), P = require('../src/js/etherchannel-packets.js'), B = L.BIT;
const every = fn => { for (const mode1 of L.MODES) for (const mode2 of L.MODES) for (const fault of L.FAULTS) for (const alone of [false, true]) fn({ mode1, mode2, fault, alone }, L.bundle({ mode1, mode2, fault, alone })); };
const st = r => Object.fromEntries(Object.values(r.ports).map(p => [p.name, p.st]));

test('modes: at least one active end bundles, passive with passive never does, on never matches LACP', () => every((c, r) => {
  if (c.fault !== 'none') return; const m = [c.mode1, c.mode2], on = m.filter(x => x === 'on').length;
  assert.equal(r.verdict, on === 2 || (!on && m.includes('active')) ? 'good' : on ? (c.alone ? 'loop' : 'blackhole') : c.alone ? 'single' : 'down', JSON.stringify(c));
}));
test('a switch that runs mode on neither sends nor reads an LACPDU, and a passive end never speaks first', () => every((c, r) => {
  const mode = p => (r.ports['a1'].sw === p.sw ? c.mode1 : c.mode2);
  r.steps.forEach(s => s.msgs.forEach(m => { const p = Object.values(r.ports).find(x => x.name === m.from); assert.notEqual(mode(p), 'on'); }));
  const first = r.steps.find(s => s.kind === 'pdu'); if (first) first.msgs.forEach(m => assert.ok(m.pdu.bits & B.active));
  if (c.mode1 !== 'active' && c.mode2 !== 'active') assert.ok(!r.steps.some(s => s.kind === 'pdu'));
}));
test('members share one partner system and key, are in sync at both ends, and only then collect and distribute', () => every((c, r) => {
  for (const s of r.steps) for (const p of Object.values(s.ports)) {
    const cd = !!(p.bits & B.collecting) && !!(p.bits & B.distributing); assert.equal(cd, p.st === 'bundled'); assert.equal(!!(p.bits & B.collecting), !!(p.bits & B.distributing));
    if (cd) { assert.ok(p.bits & B.sync); assert.ok(p.partner.bits & B.sync); } }
  for (const sw of ['S1', 'S2', 'S3']) for (const key of [1, 2]) { const g = Object.values(r.ports).filter(p => p.sw === sw && p.key === key && p.st === 'bundled'); assert.ok(new Set(g.map(p => p.partner.sys + p.partner.key)).size <= 1); }
  for (const i of L.LINK) assert.equal(r.ports['a' + i].st === 'bundled', r.ports['b' + i].st === 'bundled');
}));
test('LACP contains every fault to the third cable; mode on at both ends catches only what one switch can see alone', () => {
  for (const fault of ['speed', 'vlan', 'key', 'cable']) { const r = L.bundle({ fault }), s = st(r); assert.equal(r.verdict, 'partial'); assert.equal(s.Gi1, 'bundled'); assert.equal(s.Gi2, 'bundled'); assert.equal(s.Gi3, 'suspended'); assert.ok(r.traffic.flows.every(f => !f.lost)); }
  const v = f => L.bundle({ mode1: 'on', mode2: 'on', fault: f }); assert.equal(v('speed').verdict, 'partial'); assert.equal(v('cable').verdict, 'blackhole'); assert.equal(v('vlan').verdict, 'blackhole'); assert.equal(v('key').verdict, 'loop');
  assert.deepEqual(v('cable').traffic.flows.filter(f => f.lost).map(f => [f.dir, f.to]), [['S1', 'Gi21']]);
});
test('without a disagreement, one broadcast arrives once and never returns', () => every((c, r) => { if (['good', 'partial', 'single'].includes(r.verdict)) r.traffic.spread.forEach(s => { assert.equal(s.back, 0); assert.equal(s.got, 1); }); if (r.verdict === 'loop') assert.ok(r.traffic.spread.some(s => s.back || s.got > 1)); }));
test('state bits of a clean start: 0xc5, 0x05, 0x0d, 0x3d', () => {
  assert.deepEqual([...new Set(L.bundle().steps.flatMap(s => s.msgs.map(m => m.pdu.bits)))], [0xc5, 0x05, 0x0d, 0x3d]);
  const r = L.bundle({ mode2: 'passive' }); assert.ok(r.steps.flatMap(s => s.msgs).filter(m => m.from[2] === '1' && m.from.length > 3).every(m => !(m.pdu.bits & 1)));
});

test('hash: same flow, same member; conservation; no flow above one member', () => {
  for (const set in L.SETS) for (const by in L.INPUTS) for (const up of [[1, 2, 3, 4], [1, 2, 3], [2, 4], [3], []]) {
    const r = L.spreadFlows(set, by, up); r.flows.forEach(f => { if (up.length) assert.ok(up.includes(f.member) && f.got <= L.CAP && f.got <= f.want); else assert.equal(f.member, null); });
    assert.ok(Object.values(r.load).every(l => l.got <= L.CAP)); assert.ok(Math.abs(r.flows.reduce((a, f) => a + (f.got || 0), 0) - r.got) < 1e-6); }
  const used = (s, by) => new Set(L.spreadFlows(s, by, [1, 2, 3, 4]).flows.map(f => f.member)).size;
  assert.equal(used('router', 'mac'), 1); assert.equal(used('router', 'ip'), 4); assert.equal(used('pair', 'ip'), 1); assert.equal(used('pair', 'port'), 4); assert.equal(used('few', 'ip'), 1); assert.equal(used('many', 'mac'), 4);
  assert.equal(L.spreadFlows('big', 'port', [1, 2, 3, 4]).got, 1000);
  const f = L.SETS.many.flows[0]; assert.equal(L.pick(f, 'ip', [1, 2, 3, 4]).x, 10 ^ 0 ^ 10 ^ 11 ^ 10 ^ 0 ^ 10 ^ 100);
});

test('vPC: what each failure costs', () => {
  const end = f => L.mlag(f).at(-1), ok = f => L.talks(end(f)).map(t => +t.ok).join('');
  assert.equal(ok('none'), '1111'); assert.equal(ok('member'), '1111'); assert.equal(ok('keepalive'), '1111');
  assert.equal(ok('peerlink'), '1100'); assert.equal(ok('primary'), '0011'); assert.equal(ok('split'), '1001');
  assert.equal(end('peerlink').port.N2, false); assert.equal(end('peerlink').role.N2, 'secondary');
  assert.equal(end('primary').role.N2, 'primary'); assert.equal(end('primary').port.N2, true);
  assert.deepEqual(end('split').role, { N1: 'primary', N2: 'primary' }); assert.deepEqual(end('split').port, { N1: true, N2: true });
  const m = end('member'); assert.deepEqual(L.path(m, 'P', 'H').hops, ['P', 'N1', 'N2', 'A', 'H']); assert.deepEqual(L.path(m, 'H', 'P', 0).hops, ['H', 'A', 'N2', 'N1', 'P']);
});

const all = [], pdus = [];
every((c, r) => { for (const s of r.steps) for (const m of s.msgs) { const p = P.fromBundle(m); all.push(p); pdus.push(m); } r.traffic.flows.forEach(f => all.push(P.flow(f))); });
all.push(P.cast('S1'), P.cast('S2')); for (const s in L.SETS) for (const f of L.SETS[s].flows) for (const by in L.INPUTS) all.push(P.hashed(f, by));
for (const n of ['N1', 'N2']) for (const d of [true, false]) all.push(P.vpc(n, d));
for (const [a, b] of [['H', 'P'], ['P', 'H'], ['H', 'Q'], ['Q', 'H']]) for (const t of [true, false]) all.push(P.talk(a, b, 0, t), P.talk(a, b, 1, t));
test('every byte belongs to one explained field, and an LACPDU is 124 bytes before its frame checksum', () => { T.wellFormed(all); pdus.forEach(m => assert.equal(P.fromBundle(m).bytes.length, 124)); });
test('Wireshark accepts every frame and reads the same values', { skip: T.missing && 'tshark not installed' }, () => {
  const text = T.judge(all); console.log(all.length, 'packets,', pdus.length, 'LACPDUs from figure 1');
  const states = [...text.matchAll(/Actor State: 0x(\w\w)/g)].map(m => parseInt(m[1], 16)); assert.deepEqual(states.slice(0, pdus.length), pdus.map(m => m.pdu.bits));
  const ps = [...text.matchAll(/Partner State: 0x(\w\w)/g)].map(m => parseInt(m[1], 16)); assert.deepEqual(ps.slice(0, pdus.length), pdus.map(m => m.pdu.partner?.bits ?? 0));
  for (const re of [/Slow Protocols subtype: LACP \(0x01\)/, /Actor System ID: .*\(00:23:04:ee:be:0a\)/, /Actor System Priority: 32667/, /Actor Key: 32778/, /Collector Max Delay: 0/, /TLV Type: Terminator/]) assert.match(text, re);
});
