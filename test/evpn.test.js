const test = require('node:test'), assert = require('node:assert');
const E = require('../src/js/evpn.js'), P = require('../src/js/evpn-packets.js'), T = require('./tshark.js');
const learns = []; for (const mode of ['flood', 'evpn']) for (const sup of ['on', 'off']) for (const b of ['known', 'silent']) for (const fault of ['none', 'vni', 'rt', 'list', 'lo']) learns.push(E.learn({ mode, sup, b, fault }));
const irbs = []; for (const how of ['sym', 'asym']) for (const vlans of ['both', 'own']) for (const fault of ['none', 'silent', 'l3vni', 'mtu']) irbs.push(E.irb({ how, vlans, fault }));
const moves = []; for (const what of ['move', 'quiet', 'twice']) for (const seq of ['on', 'off']) moves.push(E.move({ what, seq }));
const learn = x => E.learn({ mode: 'evpn', sup: 'on', b: 'known', fault: 'none', ...x }), irb = x => E.irb({ how: 'sym', vlans: 'own', fault: 'none', ...x });
const legs = m => m.steps.flatMap(s => s.tracks.flatMap(t => t.legs.filter(Boolean).map(l => ({ l, t, s }))));

test('flood and learn works without BGP and disturbs every leaf', () => {
  const m = learn({ mode: 'flood' }); assert.ok(m.ok); assert.equal(m.steps.at(-1).state.bgp, 0);
  assert.equal(m.steps.at(-1).state.copies, 5); assert.deepEqual(m.steps.at(-1).state.leaf.L3.mac.A, { at: 'L1', how: 'tunnel' });
  assert.ok(learn({ mode: 'flood', fault: 'rt' }).ok, 'no route targets without BGP'); for (const fault of ['vni', 'list', 'lo']) assert.equal(learn({ mode: 'flood', fault }).stuck, 'arp');
});
test('EVPN: suppression keeps broadcasts out of the fabric', () => {
  const m = learn({}), off = learn({ sup: 'off' }); assert.ok(m.ok && off.ok); assert.equal(m.steps.at(-1).state.copies, 2); assert.equal(off.steps.at(-1).state.copies, 5);
  assert.deepEqual(m.steps[0].state.leaf.L1.flood, ['L2', 'L3']);
  const quiet = learn({ b: 'silent' }); assert.ok(quiet.ok); assert.equal(quiet.steps.at(-1).state.copies, 5); assert.equal(quiet.steps.at(-1).state.leaf.L3.mac.B.how, 'bgp');
});
test('EVPN faults stop where they should', () => {
  assert.equal(learn({ fault: 'vni' }).stuck, 'arp'); assert.equal(learn({ fault: 'lo' }).stuck, 'arp'); assert.ok(learn({ fault: 'lo' }).steps.at(-1).state.leaf.L1.dead.length, 'the route is there and unusable');
  assert.equal(learn({ fault: 'rt' }).stuck, 'back', 'one way only'); assert.equal(learn({ fault: 'rt', sup: 'off' }).stuck, 'reply');
  assert.ok(learn({ fault: 'list' }).ok, 'suppression hides a missing type 3'); assert.equal(learn({ fault: 'list', sup: 'off' }).stuck, 'arp'); assert.equal(learn({ fault: 'list', b: 'silent' }).stuck, 'arp');
});
test('no copy goes back to the sender, and EVPN leaves never learn from a tunnel', () => {
  for (const m of learns) { for (const { l } of legs(m)) if (l.vx) assert.notEqual(l.sl, l.dl); if (m.s.mode === 'evpn') for (const s of m.steps) for (const x of E.LEAVES) assert.ok(Object.values(s.state.leaf[x].mac).every(y => y.how !== 'tunnel')); }
});
test('symmetric: one VNI both ways, two routing steps', () => {
  for (const vlans of ['own', 'both']) { const m = irb({ vlans }), vx = legs(m).filter(x => x.l.vx); assert.ok(m.ok); assert.deepEqual([...new Set(vx.map(x => x.l.vni))], [E.L3VNI]); assert.deepEqual([...new Set(vx.map(x => x.t.pk.dmac))].sort(), [E.RMAC.L1, E.RMAC.L2]);
    assert.deepEqual(legs(m).filter(x => ['A', 'B'].includes(x.l.to)).map(x => x.t.pk.ttl), [62, 62]); }
});
test('asymmetric: the destination’s VNI each way, one routing step, and every VLAN everywhere', () => {
  const m = irb({ how: 'asym', vlans: 'both' }), vx = legs(m).filter(x => x.l.vx && x.s.way === 'out'); assert.ok(m.ok); assert.ok(vx.every(x => x.l.vni === 10020 && x.t.pk.dmac === E.B20.mac));
  assert.ok(legs(m).filter(x => x.l.vx && x.s.way === 'back').every(x => x.l.vni === 10010)); assert.deepEqual(legs(m).filter(x => ['A', 'B'].includes(x.l.to)).map(x => x.t.pk.ttl), [63, 63]);
  assert.equal(irb({ how: 'asym' }).stuck, 'out');
});
test('IRB faults', () => {
  assert.equal(irb({ fault: 'l3vni' }).stuck, 'out'); for (const how of ['sym', 'asym']) assert.equal(irb({ how, vlans: 'both', fault: 'mtu' }).stuck, 'out');
  const s = irb({ fault: 'silent' }); assert.ok(s.ok); assert.ok(s.steps[0].state.rows.L1.some(r => r.net === E.NETS.B && r.code === 'B')); assert.ok(!s.steps[0].state.rows.L1.some(r => r.net === '10.1.20.12/32')); assert.ok(s.steps.at(-1).state.rows.L1.some(r => r.net === '10.1.20.12/32'));
});
test('mobility: the higher number wins, then the lower address', () => {
  const a = { from: 'L1', seq: 0 }, b = { from: 'L2', seq: 1 }; assert.equal(E.better(a, b, true).from, 'L2'); assert.equal(E.better(a, b, false).from, 'L1'); assert.equal(E.better({ from: 'L1', seq: 1 }, b, true).from, 'L1');
  const f = (what, seq) => E.move({ what, seq }).ev; assert.ok(!f('move', 'on').some(e => e.drop)); assert.ok(f('move', 'off').at(-1).drop); assert.ok(f('quiet', 'on').some(e => e.drop)); assert.ok(!f('quiet', 'on').at(-1).drop); assert.equal(f('twice', 'on').at(-1).best.seq, 9);
});
test('narration is clean', () => { for (const m of [...learns, ...irbs]) for (const s of m.steps) assert.ok(!/undefined|NaN|\[object/.test(s.note) && s.note.split(/[.?] /).length <= 4, s.note); for (const m of moves) for (const e of m.ev) assert.ok(!/undefined|NaN/.test(e.note)); });
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p); let first;
  learns.forEach((m, k) => { legs(m).filter(x => x.t.pk).forEach(x => put(P.data(x.l, x.t.pk))); const list = legs(m).filter(x => x.t.route).map(x => ({ ...x.l, route: x.t.route })); list.forEach((_, i) => put(P.bgp(list, i, 'learn' + k))); });
  irbs.forEach((m, k) => { legs(m).filter(x => x.t.pk).forEach(x => { const p = P.data(x.l, x.t.pk, E.IRB); if (x.l.vx && x.t.pk.kind === 'ping') { first = first || p; assert.equal(p.bytes.length, 14 + 50 + m.size); } put(p); }); const list = P.routes(m); list.forEach((_, i) => put(P.bgp(list, i, 'irb' + k))); });
  moves.forEach((m, k) => { const list = m.ev.filter(e => e.pkt && !e.pkt.data).map(P.moved); list.forEach((_, i) => put(P.bgp(list, i, 'move' + k))); m.ev.filter(e => e.pkt?.data).forEach(e => put(P.toVm(e.pkt.at))); });
  put(P.data({ from: 'A', to: 'L1' }, irb({ fault: 'mtu' }).steps[0].tracks[0].pk, E.IRB));
  const all = [...seen.values()]; T.wellFormed(all);
  /* The byte layout of the VXLAN header, against our own packet: flags, reserved, VNI, reserved. */
  assert.deepEqual(first.bytes.slice(42, 50), [8, 0, 0, 0, 0x00, 0xc3, 0x51, 0]); assert.deepEqual(first.bytes.slice(36, 38), [0x12, 0xb5]);
  /* The list mixes separate captures, in which one address can belong to a host and to the leaf that answers for it. */
  const text = T.judge(all, { allow: ['Duplicate IP address configured'] }), has = T.has(text);
  for (const r of [/Virtual eXtensible Local Area Network/i, /VXLAN Network Identifier[^\n]*: 10010\b/i, /VXLAN Network Identifier[^\n]*: 10020\b/i, /VXLAN Network Identifier[^\n]*: 50001\b/i, /Destination Port: 4789\b/i, /10\.255\.1\.2/, /02:00:00:0f:00:02/i, /65000:10010\b/, /65000:10020\b/, /65000:50001\b/, /VNI: 10010\b/i, /Sequence number: 3\b/i, /10\.1\.10\.50/, /Originat[a-z_ ]+: 10\.255\.0\.2\b/i, /Route Type: [^\n]*2/i, /Route Type: [^\n]*3/i, /Target IP address: 10\.1\.10\.12/i, /Sender MAC address: [^\n]*02:00:00:00:0b:0b/i, /Time to Live: 62\b/i]) has(r);
});
