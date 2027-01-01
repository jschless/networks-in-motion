const test = require('node:test'), assert = require('node:assert');
const F = require('../src/js/fabric.js'), S = require('../src/js/fabric-esi.js'), P = require('../src/js/fabric-packets.js'), T = require('./tshark.js');
const cuts = [], plans = [], segs = [];
for (const n of ['2', '4']) for (const fail of ['none', 'near', 'far', 'spine', 'leaf']) for (const found of ['light', 'bfd', 'hold']) cuts.push(F.cut({ n, fail, found }));
for (const plan of ['shared', 'own', 'same', 'allow']) for (const multi of ['one', 'max', 'relax']) for (const event of ['none', 'link', 'leaf']) plans.push(F.story({ plan, multi, event }));
for (const watch of ['uni', 'in', 'out', 'link', 'leaf']) for (const fault of ['none', 'esi', 'lacp']) segs.push(S.esi({ watch, fault }));
const cut = (n, fail) => cuts.find(m => m.n === n && m.s.fail === fail && m.s.found === 'bfd'), plan = (p, multi, event) => plans.find(m => m.s.plan === p && m.s.multi === multi && m.s.event === event), seg = (watch, fault) => segs.find(m => m.s.watch === watch && m.s.fault === fault);

test('one flow, one spine: the same five fields always give the same next hop', () => {
  for (const f of F.FLOWS) { assert.equal(F.pick(f, ['S1', 'S2', 'S3', 'S4']), F.pick({ ...f }, ['S1', 'S2', 'S3', 'S4'])); assert.ok(f.sport > 49151); }
  for (const m of cuts) for (const s of m.steps) { assert.equal(s.list.length, 8); for (const f of s.list) if (f.via) assert.ok(m.up.includes(f.via)); }
});
test('after everyone knows, no flow is sent into a dead link, and only a dead leaf costs traffic for good', () => {
  for (const m of cuts.filter(x => x.after)) { assert.ok(m.lost > 0, 'the failure is felt'); const left = m.after.list.filter(f => f.lost); assert.equal(left.length, m.s.fail === 'leaf' ? 3 : 0); assert.ok(left.every(f => f.to === 'L3' && !f.via)); }
});
test('capacity: one of four spines is a quarter, one of two is half', () => {
  assert.deepEqual([cut(4, 'spine').before.uplink, cut(4, 'spine').after.uplink, cut(2, 'spine').before.uplink, cut(2, 'spine').after.uplink], [400, 300, 200, 100]);
  assert.equal(cut(4, 'spine').after.got, 200); assert.equal(cut(2, 'spine').after.got, 100); assert.equal(cut(2, 'none').before.got, 175);
});
test('a far link: L1 keeps the spine for other leaves, and only traffic for L3 moves', () => {
  const m = cut(4, 'far'); assert.deepEqual(F.hops(F.BROKEN.far, 4, 'L1', 'L3'), ['S2', 'S3', 'S4']); assert.deepEqual(F.hops(F.BROKEN.far, 4, 'L1', 'L2'), F.SP);
  m.after.list.forEach((f, i) => { if (f.to !== 'L3') assert.equal(f.via, m.before.list[i].via); });
  assert.ok(m.steps[2].slips.every(x => x.from === 'S1' && x.net === 'L3')); assert.equal(cut(4, 'spine').steps[2].slips.length, 0);
});
test('no switch accepts its own AS number, except once with allowas-in', () => {
  for (const m of plans) for (const r of m.rounds) for (const x of r.msgs) if (x.path) { const own = x.path.filter(a => a === m.as(x.to)).length; assert.equal(!!x.refused, own > (m.s.plan === 'allow' && x.to[0] === 'L' ? 1 : 0)); assert.equal(x.path[0], m.as(x.from)); }
});
test('spines with one number never take a path through a leaf, spines with their own do', () => {
  const thru = m => ['S1', 'S2'].some(x => m.rounds.some(r => r.held[x].some(h => h.from !== 'L3' && !h.refused)));
  for (const m of plans) assert.equal(thru(m), m.s.plan === 'own');
  assert.deepEqual(plan('own', 'max', 'link').used(plan('own', 'max', 'link').final.S2), ['L1']); assert.deepEqual(plan('shared', 'max', 'link').used(plan('shared', 'max', 'link').final.S2), []);
});
test('path hunting: more rounds and messages, and in the end nobody has a path', () => {
  const a = plan('shared', 'max', 'leaf'), b = plan('own', 'max', 'leaf'); assert.deepEqual([a.n, a.late, b.n, b.late], [2, 6, 4, 9]);
  for (const m of [a, b]) for (const x of ['L1', 'L2', 'S1', 'S2']) assert.equal(m.final[x].filter(r => !r.refused).length, 0);
});
test('multipath: identical paths need maximum-paths, different ones need relax too', () => {
  const k = (p, multi) => plan(p, multi, 'none').used(plan(p, multi, 'none').steady.L1).length;
  assert.deepEqual([k('shared', 'one'), k('shared', 'max'), k('own', 'max'), k('own', 'relax'), k('same', 'relax'), k('allow', 'max')], [1, 2, 1, 2, 0, 2]);
});
test('designated forwarder: VLAN modulo leaves, sorted by address', () => {
  assert.equal(S.forwarder(['L2', 'L1'], 10), 'L1'); assert.equal(S.forwarder(['L1', 'L2'], 11), 'L2'); assert.equal(S.forwarder(['L1', 'L2', 'L3'], 11), 'L3'); assert.equal(S.forwarder([]), null);
});
test('broadcasts: one copy in and none back, unless the segment IDs differ', () => {
  const both = { L1: S.E1, L2: S.E1 }, split = { L1: S.E1, L2: S.E2 };
  assert.equal(S.deliver(both, 'L1', 'L3'), 'yes'); assert.equal(S.deliver(both, 'L2', 'L3'), 'notdf'); assert.equal(S.deliver(both, 'L1', 'L2'), 'split'); assert.equal(S.deliver(split, 'L1', 'L2'), 'yes'); assert.equal(S.deliver({ L1: S.E1 }, 'L2', 'L3'), 'port');
  assert.deepEqual(['none', 'esi', 'lacp'].map(f => seg('in', f).steps.at(-1).got), [1, 2, 1]); assert.deepEqual(['none', 'esi', 'lacp'].map(f => seg('out', f).steps.at(-1).own), [0, 1, 0]);
});
test('aliasing and mass withdrawal follow from the type 1 routes', () => {
  const mac = { from: 'L1', esi: S.E1 }; assert.deepEqual(S.hops(mac, { L1: S.E1, L2: S.E1 }), ['L1', 'L2']); assert.deepEqual(S.hops(mac, { L1: S.E1, L2: S.E2 }), ['L1']); assert.deepEqual(S.hops(mac, { L2: S.E1 }), ['L2']); assert.deepEqual(S.hops(mac, { L2: S.E2 }), []);
  for (const w of ['link', 'leaf']) for (const f of ['none', 'esi', 'lacp']) { const st = seg(w, f).steps; assert.equal(st.at(-2).hops.length, f === 'none' ? 1 : 0); assert.deepEqual(st.at(-1).hops, ['L2']); }
});
test('narration is clean and short', () => { for (const m of [...cuts, ...plans, ...segs]) for (const s of m.steps) { assert.ok(s.note && !/undefined|NaN|\[object| {2}/.test(s.note), s.note); assert.ok(s.note.split(/[.?] /).length <= 5, s.note); } });
test('packets', { skip: T.missing }, () => {
  /* Each figure setting is a capture of its own, so the same connection may appear in several of them. */
  let text = ''; const look = list => { T.wellFormed(list); text += T.judge(list); };
  const bgp = [];
  cuts.forEach((m, k) => { const told = m.steps.flatMap(x => x.slips); told.forEach((_, i) => bgp.push(P.gone(told, i, 'c' + k))); });
  plans.forEach((m, k) => { const list = m.steps.flatMap(x => x.msgs); list.forEach((_, i) => bgp.push(P.plan(list, i, 'p' + k))); });
  segs.forEach((m, k) => { const list = P.messages(m); list.forEach((_, i) => bgp.push(P.evpn(list, i, 'e' + k))); });
  look(bgp);
  for (const m of [cut(4, 'near'), cut(2, 'far')]) for (const p of [m.before, m.after]) look(p.list.filter(f => f.via).map(P.flow));
  look([P.lacp('L1'), P.lacp('L2')]);
  const seen = new Map(); segs.forEach(m => m.steps.forEach(x => x.legs.filter(l => l.kind === 'dot').forEach(l => { const p = P.data(l); seen.set(p.bytes.join(), p); }))); look([...seen.values()]);
  const has = T.has(text);
  for (const r of [/10\.1\.3\.0\/24/, /10\.255\.0\.3\/32/, /65100 65003\b/, /65102 65001 65101 65003\b/, /Route Type: [^\n]*\b4\b/i, /Route Type: [^\n]*\b1\b/i, /00:11:22:33:44:55:66:77:88:01/, /00:11:22:33:44:55:66:77:88:02/, /11:22:33:44:55:66/, /4294967295/, /\b625\b|VNI[^\n]*\b10010\b/i, /VXLAN Network Identifier[^\n]*: 10010\b/i, /65000:10010\b/, /Sequence number: 1\b/i, /02:00:00:00:0e:0a/, /10\.255\.1\.2/]) has(r);
  /* Routes of types 1 and 4 come from this chapter, so check their bytes against the standard's layout. */
  const find = (l, n, k) => { const m = seg('link', 'none'), list = P.messages(m), p = P.evpn(list, list.findIndex(l), 'x'), all = p.layers.at(-1).fields, i = all.findIndex(f => f.n === n); return p.bytes.slice(all[i].o, all[i].o + k); };
  const E = [0, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 1];
  assert.deepEqual(find(x => x.b.type === 4, 'Route type', 25), [4, 23, 0, 1, 10, 255, 0, 1, 0, 1, ...E, 32, 10, 255, 1, 1]);
  assert.deepEqual(find(x => x.b.per === 'es', 'Route type', 27), [1, 25, 0, 1, 10, 255, 0, 1, 0, 1, ...E, 255, 255, 255, 255, 0, 0, 0]);
  assert.deepEqual(find(x => x.b.per === 'evi', 'Route type', 27), [1, 25, 0, 1, 10, 255, 0, 1, 0, 10, ...E, 0, 0, 0, 0, 0, 0x27, 0x1a]);
  assert.deepEqual(find(x => x.b.type === 4, 'ES-Import target', 8), [6, 2, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66]);
});
