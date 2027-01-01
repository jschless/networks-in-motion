const test = require('node:test'), assert = require('node:assert'), D = require('../src/js/dci.js'), P = require('../src/js/dci-packets.js'), T = require('./tshark.js');
const storms = [], gates = [], splits = [];
for (const join of Object.keys(D.JOIN)) for (const event of ['one', 'loop']) storms.push(D.storm({ join, event }));
for (const [design, watch, fault] of [['one', 'ping', 'none'], ['one', 'cast', 'none'], ['multi', 'ping', 'none'], ['multi', 'ping', 'rt'], ['multi', 'ping', 'nh'], ['multi', 'cast', 'none'], ['multi', 'cast', 'site'], ['l3', 'ping', 'none'], ['l3', 'ping', 'rt'], ['l3', 'ping', 'nh'], ['l3', 'cast', 'none']]) gates.push(D.gate({ design, watch, fault }));
for (const announce of Object.keys(D.ANNOUNCE)) for (const event of ['steady', 'cut', 'dead']) for (const vote of ['none', 'third']) splits.push(D.split({ announce, event, vote }));
const gate = (design, watch, fault) => gates.find(m => m.s.design === design && m.s.watch === watch && m.s.fault === fault), split = (a, e, v) => splits.find(m => m.s.announce === a && m.s.event === e && m.s.vote === v), ok = f => f.filter(x => x.ok).length;

test('a loop fills a trunk, a limit protects the link and not the hosts, and a router passes nothing', () => {
  const t = D.load('trunk', true), l = D.load('limit', true), r = D.load('routed', true);
  assert.equal(t.want, 14); assert.ok(Math.abs(t.lost - 4 / 14) < 1e-9); assert.ok(Math.abs(t.apps + t.into - D.LINK) < 1e-9); assert.equal(l.lost, 0); assert.equal(Math.round(l.pps), 148810); assert.equal(l.good, 0.01); assert.deepEqual([r.across, r.pps, r.lost], [0, 0, 0]);
  for (const m of storms) { const over = m.steps.some(x => x.legs.some(g => g.from === 'DA' && g.to === 'DB')); assert.equal(over, m.s.join !== 'routed'); }
  for (const m of storms.filter(x => x.s.event === 'one')) assert.ok(m.steps.every(x => x.legs.every(g => !(g.from === 'SA' && g.to === 'SC' && !g.lost))), 'the blocked port passes nothing');
});
test('border gateways: each side sees only the gateway of its own side', () => {
  for (const d of ['multi', 'l3']) { const k = gate(d, 'ping', 'none').steps.at(-1).known, v = d === 'l3' ? 50001 : 10010; assert.deepEqual([k.L1, k.A1, k.L2].map(r => [r.nh, r.rt]), [[D.VTEP.L1, `65001:${v}`], [D.VIP.A, `65000:${v}`], [D.VIP.B, `65002:${v}`]]); assert.equal(new Set([k.L1.rd, k.A1.rd, k.L2.rd]).size, 3); }
  const one = gate('one', 'ping', 'none').steps.at(-1).known; assert.ok(['L1', 'A1', 'B1', 'L2'].every(x => one[x].nh === D.VTEP.L1));
});
test('three tunnels with gateways, one without', () => {
  const tunnels = (d, i) => new Set(gate(d, 'ping', 'none').steps[i].legs.filter(l => l.pk.out).map(l => l.pk.out.join())).size;
  for (const i of [3, 4]) { assert.equal(tunnels('multi', i), 3); assert.equal(tunnels('l3', i), 3); assert.equal(tunnels('one', i), 1); }
  const legs = gate('multi', 'ping', 'none').steps[3].legs.filter(l => l.pk.out); legs.slice(1).forEach((l, i) => assert.equal(l.pk.out[0], legs[i].pk.out[1], 'a tunnel starts where the last one ended'));
});
test('faults: a wrong target stops at the gateway, a next hop left alone stops at the leaf', () => {
  for (const d of ['multi', 'l3']) { const a = gate(d, 'ping', 'rt').steps.at(-1).known, b = gate(d, 'ping', 'nh').steps.at(-1).known; assert.ok(a.B1.refused && !a.L2); assert.ok(b.L2.stuck && b.L2.nh === D.VIP.A); }
  for (const m of gates.filter(x => ['rt', 'nh'].includes(x.s.fault))) assert.ok(!m.steps.some(x => x.legs.some(l => l.to === 'H')));
});
test('one forwarder per site, unless the site IDs differ', () => {
  const good = { A1: 1, A2: 1, B1: 2, B2: 2 }, bad = { ...good, B2: 3 }, who = (ids, vni) => Object.keys(ids).filter(g => D.forwarder(ids, g, vni));
  assert.deepEqual(who(good), ['A1', 'B1']); assert.deepEqual(who(good, 10011), ['A2', 'B2']); assert.deepEqual(who(bad), ['A1', 'B1', 'B2']);
  for (const [f, n, cross] of [['none', 1, 2], ['site', 2, 4]]) { const m = gate('multi', 'cast', f), x = m.steps.at(-1); assert.deepEqual([x.got, x.cross], [n, cross]); assert.equal(x.legs.filter(l => l.to === 'H').length, n); assert.equal(m.steps[1].legs.filter(l => !l.lost && l.from[0] === 'B' && l.to[0] === 'A').length, cross); }
  assert.deepEqual(D.scale('one'), { peers: 79, copies: 79, cross: 40 }); assert.deepEqual(D.scale('multi'), { peers: 40, copies: 41, cross: 2 }); assert.equal(D.scale('l3').cross, 0);
});
test('a cut subnet: what each way of announcing it saves', () => {
  const r = (a, v) => { const x = split(a, 'cut', v).steps[3]; return [ok(x.v), ok(x.c), x.copies]; };
  assert.deepEqual(r('both', 'third'), [1, 1, 1]); assert.deepEqual(r('prefer', 'third'), [2, 0, 1]); assert.deepEqual(r('host', 'third'), [2, 2, 1]); assert.deepEqual(r('both', 'none'), [2, 1, 2]); assert.deepEqual(r('prefer', 'none'), [2, 0, 2]); assert.deepEqual(r('host', 'none'), [2, 2, 2]);
});
test('before and after: everything reachable, detours only without host routes', () => {
  for (const m of splits) { const a = m.steps[1], z = m.steps.at(-1); assert.deepEqual([ok(a.v), ok(a.c), ok(z.v), ok(z.c)], [2, 2, 2, 2]); assert.equal(z.st.act.length, 1); assert.equal([...a.v, ...a.c].filter(f => f.tromb).length, { both: 2, prefer: 2, host: 0 }[m.s.announce]); }
  for (const m of splits.filter(x => x.s.event === 'dead')) { assert.equal(ok(m.steps[2].v), 0); assert.ok(m.steps.every(x => x.copies === 1)); }
});
test('the longest prefix wins, and no packet crosses a cut link', () => {
  const up = { GA: true, GB: true }; assert.deepEqual(D.pick(D.routes('host', up, ['A']), D.C).via, ['GB']); assert.deepEqual(D.pick(D.routes('both', up, ['A']), D.C).via, ['GA', 'GB']);
  for (const m of splits) for (const x of m.steps) if (!x.st.dci) assert.ok(!x.legs.some(l => l.from[0] === 'G' && l.to[0] === 'G'));
});
test('distance: the numbers in the text', () => {
  assert.deepEqual([10, 100, 500, 1000, 5000].map(D.rtt), [0.1, 1, 5, 10, 50]); assert.equal(D.rtt(1200), 12); assert.deepEqual([0.1, 1, 5, 10, 50].map(ms => D.windowFor(10, ms)), [125e3, 1.25e6, 6.25e6, 12.5e6, 62.5e6]); assert.equal(Math.round(65536 * 8 / 0.01 / 1e6), 52);
});
test('narration is clean and short', () => { for (const m of [...storms, ...gates, ...splits]) { assert.ok(m.T < 75); for (const s of m.steps) { assert.ok(s.note && !/undefined|NaN|\[object| {2}/.test(s.note), s.note); assert.ok(s.note.split(/[.?:] /).length <= 6, s.note); } } });
test('packets', { skip: T.missing }, () => {
  let text = ''; const look = list => { T.wellFormed(list); text += T.judge(list); }, seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const m of storms) for (const x of m.steps) for (const l of x.legs) if (l.pk.arp) put(P.storm(l));
  for (const m of gates) for (const x of m.steps) for (const l of x.legs) if (!l.pk.bgp && Object.keys(l.pk).length) put(P.gate(l, m.s));
  for (const m of splits) for (const x of m.steps) for (const l of x.legs) if (l.pk.dst) put(P.web(l));
  look([...seen.values()]);
  gates.forEach((m, k) => { const list = P.messages(m); if (list.length) look(list.map((_, i) => P.evpn(list, i, 'g' + k))); });
  splits.forEach((m, k) => { const list = P.messages(m); look(list.map((_, i) => P.plain(list, i, 's' + k))); });
  const has = T.has(text); for (const r of [/VXLAN Network Identifier[^\n]*: 10010\b/i, /VXLAN Network Identifier[^\n]*: 50001\b/i, /65001:10010\b/, /65000:10010\b/, /65002:10010\b/, /65000:50001\b/, /10\.11\.1\.100\b/, /10\.12\.1\.100\b/, /Route Type: [^\n]*\b[2]\b/i, /Route Type: [^\n]*\b4\b/i, /Route Type: [^\n]*\b5\b/i, /10\.1\.10\.0\/24/, /10\.1\.10\.50\/32/, /65002 65002 65002 65002/, /\bID: 10\b/, /Time to Live: 60\b/i, /02:00:00:0f:02:aa/]) has(r);
  const m = gate('multi', 'cast', 'site'), list = P.messages(m), i = list.findIndex(x => x.from === 'B2'), p = P.evpn(list, i, 'x'), f = p.layers.at(-1).fields, at = f.findIndex(x => x.n === 'Route type');
  assert.deepEqual(p.bytes.slice(f[at].o, f[at].o + 25), [4, 23, 0, 1, 10, 12, 0, 12, 0, 1, 3, 0, 0, 0, 0, 0, 3, 0, 0, 1, 32, 10, 12, 1, 12]);
});
