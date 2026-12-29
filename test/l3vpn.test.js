const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/l3vpn.js'), P = require('../src/js/l3vpn-packets.js'), T = require('./tshark.js');
const FAULTS = ['none', 'typo', 'leak', 'community', 'ldp'], clean = t => { assert.ok(t && !/undefined|NaN|null|\[object/.test(t), t); assert.ok(t.split(/[.?] /).length <= 4, t); };
const PECE = ['none', 'override', 'allowas'].flatMap(fix => ['off', 'on'].flatMap(soo => ['two', 'one'].map(site => ({ fix, soo, site }))));
const go = (f, c, site) => M.walk(M.state(f), c, site, 'ping');

test('same addresses, different VPN label, each to its own customer', () => {
  const a = go('none', 'A', 1), b = go('none', 'B', 1);
  assert.ok(a.ok && b.ok); assert.equal(a.at, 'A2'); assert.equal(b.at, 'B2');
  assert.deepEqual(a.hops.map(h => h.pkt.labels.map(l => l.label)), [[], [204, 410], [304, 410], [410], []]);
  assert.deepEqual(b.hops.map(h => h.pkt.labels.map(l => l.label)), [[], [204, 420], [304, 420], [420], []]);
  a.hops.forEach((h, i) => { assert.equal(h.pkt.src, b.hops[i].pkt.src); assert.equal(h.pkt.dst, b.hops[i].pkt.dst); });
  assert.equal(a.hops[4].pkt.ttl, 59, 'PE1, P1, P2 and PE2 each lower the TTL once');
  assert.deepEqual(go('none', 'A', 2).hops.map(h => h.pkt.labels.map(l => l.label)), [[], [301, 110], [201, 110], [110], []]);
});
test('faults', () => {
  assert.equal(go('typo', 'A', 1).why, 'no route'); assert.ok(go('typo', 'A', 2).ok, 'the other direction still works'); assert.ok(go('typo', 'B', 1).ok);
  assert.equal(go('leak', 'A', 1).at, 'B2'); assert.ok(!go('leak', 'A', 1).ok); assert.ok(go('leak', 'B', 1).ok);
  for (const c of ['A', 'B']) { assert.equal(go('community', c, 1).why, 'no route'); assert.ok(go('community', c, 2).ok); assert.equal(go('ldp', c, 1).at, 'P1'); assert.equal(go('ldp', c, 2).at, 'P2'); assert.ok(M.install(M.state('ldp'), 'PE1', c), 'the route survives a broken label path'); }
  for (const fault of FAULTS) { const { steps } = M.path({ fault }); steps.forEach(s => clean(s.note)); assert.deepEqual(steps.map(s => s.stage).slice(0, 4), [0, 1, 2, 3]); }
});
const reach = (v, x, y) => M.vpn(v).reach[x][y].how;
test('targets: any to any, hub and spoke, shared services', () => {
  for (const x of M.PES) for (const y of M.PES) if (x !== y) {
    assert.equal(reach(M.PRESET.any(), x, y), 'yes');
    assert.equal(reach(M.PRESET.hub(), x, y), x === 'PE1' || y === 'PE1' ? 'yes' : 'no');
    assert.equal(reach(M.PRESET.shared(), x, y), x === 'PE4' || y === 'PE4' ? (x === 'PE1' || y === 'PE1' ? 'yes' : 'no') : 'yes');
  }
  const v = M.PRESET.hub(); v.PE1.imp = []; assert.equal(reach(v, 'PE2', 'PE1'), 'one way'); assert.equal(reach(v, 'PE1', 'PE2'), 'no');
});
test('distinguishers: equal ones collide at the reflector, and never filter', () => {
  const v = M.PRESET.two(); assert.equal(M.vpn(v).hidden.length, 0); assert.equal(reach(v, 'PE1', 'PE2'), 'yes'); assert.equal(reach(v, 'PE4', 'PE3'), 'yes'); assert.equal(reach(v, 'PE1', 'PE4'), 'no');
  v.PE3.rd = 1; const m = M.vpn(v); assert.deepEqual(m.hidden.map(h => [h.pe, h.by]), [['PE3', 'PE1']]); assert.equal(m.reach.PE4.PE3.how, 'no'); assert.equal(m.reach.PE1.PE2.how, 'yes');
  const d = M.PRESET.dual(); assert.equal(M.vpn(d).table.PE3.filter(r => r.prefix === M.net(1)).length, 1); d.PE2.rd = 2; assert.equal(M.vpn(d).table.PE3.filter(r => r.prefix === M.net(1)).length, 2);
  const a = M.PRESET.any(); a.PE2.rd = 7; assert.equal(reach(a, 'PE1', 'PE2'), 'yes');
  const s = M.PRESET.shared(); s.PE4.site = 1; assert.equal(reach(s, 'PE1', 'PE4'), 'wrong', 'shared services can’t serve two equal networks'); assert.equal(reach(s, 'PE4', 'PE1'), 'lost reply');
});
/* Every setting that one or two clicks away from a starting point can reach. */
const sets = []; for (const k in M.PRESET) { const base = M.PRESET[k](); sets.push(base); const subs = [[], ['100'], ['200'], ['300'], ['100', '200'], ['100', '200', '300']];
  for (const pe of M.PES) { for (const rd of [1, 2, 3, 9]) sets.push({ ...base, [pe]: { ...base[pe], rd } }); for (const imp of subs) for (const exp of subs) sets.push({ ...base, [pe]: { ...base[pe], imp, exp } }); } }
test('every edited set: symmetric where it must be, and clean sentences', () => {
  for (const v of sets) { const m = M.vpn(v); assert.equal(m.kept.length + m.hidden.length, 4); for (const x of M.PES) for (const y of M.PES) if (x !== y && m.reach[x][y].how === 'yes' && !m.hidden.length && new Set(M.PES.map(p => v[p].site)).size === 4) assert.equal(m.reach[y][x].how, 'yes'); for (const l of M.PES) M.targets(v, l).notes.forEach(clean); }
});
test('one AS at two sites', () => {
  const r = (fix, soo, site) => M.pece({ fix, soo, site });
  assert.ok(!r('none', 'off', 'two').ok); assert.ok(r('override', 'off', 'two').ok); assert.ok(r('allowas', 'on', 'two').ok, 'different marks don’t interfere');
  assert.deepEqual(r('override', 'off', 'two').path, [65000, 65000]); assert.deepEqual(r('allowas', 'off', 'two').path, [65000, 65010]);
  for (const fix of ['override', 'allowas']) { assert.ok(r(fix, 'off', 'one').ev.some(e => e.pkt === 'data')); assert.ok(r(fix, 'on', 'one').stop); assert.ok(r(fix, 'on', 'one').ev.every(e => e.pkt !== 'data')); }
  PECE.forEach(s => M.pece(s).ev.forEach(e => clean(e.note)));
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const fault of FAULTS) { const m = M.path({ fault }); m.steps.forEach(s => { s.msgs.forEach(g => put(P.update(g, m.n, fault))); s.hops.forEach(h => put(P.hop(h))); }); }
  for (const k in M.PRESET) { const v = M.PRESET[k](), m = M.vpn(v); m.all.forEach(r => { put(P.reflect(m, r)); M.PES.filter(p => p !== r.pe).forEach(p => put(P.reflect(m, r, p))); }); }
  const none = M.PRESET.any(); none.PE1.exp = []; none.PE2.exp = ['100', '200', '300']; const m = M.vpn(none); put(P.reflect(m, m.all[0])); put(P.reflect(m, m.all[1]));
  PECE.forEach(s => M.pece(s).ev.filter(e => e.pkt).forEach(e => put(P.pece(e, s))));
  const all = [...seen.values()]; T.wellFormed(all);
  const text = T.judge(all), has = T.has(text);
  for (const r of [/65000:10\b/, /65000:20\b/, /10\.2\.0\.0\/16|10\.2\.0\.0/, /Label Stack=410|\b410\b/i, /MPLS Label: 204\b|Label: 204\b/i, /Label: 304\b/i, /Label: 420\b/i, /Route Target: 65000:10\b/i, /Route Target: 65000:300\b/i, /Route Origin: 65000:2\b|Site of Origin.*65000:2\b/i, /10\.255\.0\.100/, /65000 65000/, /65000 65010/, /Originator identifier: 10\.255\.0\.11|ORIGINATOR_ID: 10\.255\.0\.11/i]) has(r);
});
