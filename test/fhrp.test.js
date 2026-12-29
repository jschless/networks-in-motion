const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const F = require('../src/js/fhrp.js'), P = require('../src/js/fhrp-packets.js'), T = require('./tshark.js');
const base = { proto: 'hsrp', event: 'power', pri: { R1: 110, R2: 100 }, preempt: 'on', uplink: 'none' }, run = x => F.run({ ...base, ...x });
const PRI = [[110, 100], [100, 100], [100, 110], [120, 100], [150, 100], [254, 1], [1, 254]];
const all = [];
for (const proto of ['hsrp', 'vrrp']) for (const event of ['power', 'uplink', 'back']) for (const preempt of ['off', 'on', 'wait']) for (const uplink of ['none', 'detour', 'track']) for (const [R1, R2] of PRI) all.push(run({ proto, event, preempt, uplink, pri: { R1, R2 } }));
const active = (m, t) => F.RS.filter(id => m.state(id, t) === 'Active');

test('timers and virtual MACs', () => {
  assert.equal(F.downInterval(100), 3.609375); assert.equal(F.downInterval(254).toFixed(4), '3.0078');
  assert.equal(F.dots(F.PROTO.hsrp.vmac(10)), '0000.0c9f.f00a'); assert.equal(F.dots(F.PROTO.hsrp.vmac(4095)), '0000.0c9f.ffff'); assert.equal(F.dots(F.PROTO.vrrp.vmac(10)), '0000.5e00.010a');
});
test('losing the active router costs the hold time or the down interval', () => {
  const h = run({}), v = run({ proto: 'vrrp' });
  assert.equal(h.seg.R2.at(-1).a, 3 + F.HOLD); assert.equal(h.lost, 9);
  assert.equal(v.seg.R2.at(-1).a, 4 + F.downInterval(100)); assert.equal(v.lost, 4);
  for (const proto of ['hsrp', 'vrrp']) assert.equal(run({ proto, pri: { R1: 100, R2: 110 } }).lost, 0, 'losing the standby costs nothing');
  assert.equal(run({ preempt: 'off' }).lost, 9, 'a dead peer needs no preemption');
});
test('uplink failure: tracking needs preemption and a large enough decrement', () => {
  for (const proto of ['hsrp', 'vrrp']) {
    const u = x => run({ proto, event: 'uplink', ...x });
    assert.ok(u({ uplink: 'none' }).stuck); assert.equal(u({ uplink: 'detour' }).lost, 0); assert.ok(u({ uplink: 'detour' }).pings.some(p => p.detour));
    assert.ok(!u({ uplink: 'track' }).stuck); assert.ok(u({ uplink: 'track', preempt: 'off' }).stuck);
    assert.ok(u({ uplink: 'track', pri: { R1: 150, R2: 100 } }).stuck, 'still higher'); assert.ok(u({ uplink: 'track', pri: { R1: 120, R2: 100 } }).stuck, 'a tie doesn’t preempt');
  }
});
test('a returning router: preempting at once loses pings, waiting or not preempting loses none', () => {
  for (const proto of ['hsrp', 'vrrp']) {
    const b = preempt => run({ proto, event: 'back', preempt });
    assert.ok(b('on').lost > 10); assert.equal(b('wait').lost, 0); assert.equal(b('off').lost, 0);
    assert.deepEqual(active(b('off'), 41), ['R2']); assert.deepEqual(active(b('wait'), 41), ['R1']);
  }
});
test('every run: never two active routers, the MAC table follows the active one, narration is clean', () => {
  for (const m of all) {
    for (let t = 0; t < m.end; t += 0.25) { const a = active(m, t); assert.ok(a.length < 2); if (a.length) assert.equal(m.port(t), a[0]); }
    m.notes.forEach(n => { assert.ok(!/undefined|NaN/.test(n.text)); assert.ok(n.text.split(/[.?] /).length <= 4, n.text); });
    if (m.o.proto === 'vrrp') m.log.filter(e => e.kind !== 'garp').forEach(e => assert.equal(e.state, 'Active', 'only the active VRRP router talks'));
    assert.ok(m.pings.every(p => p.ok === (p.path.at(-1) === 'B')));
  }
});
test('elections: one winner, or two when they can’t hear each other', () => {
  for (const proto of ['hsrp', 'vrrp']) for (const fault of ['none', 'group', 'auth', 'vip', 'l2']) {
    const e = F.elect(proto, fault), end = e.ev.at(-1).state, split = fault === 'group' || fault === 'l2' || (proto === 'hsrp' && fault === 'auth');
    assert.equal(end.R1, 'Active'); assert.equal(end.R2, split ? 'Active' : proto === 'hsrp' ? 'Standby' : 'Backup');
    assert.ok(e.ev.every(x => !/undefined|NaN/.test(x.note)));
  }
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const m of all) { const L = m.o.proto; m.log.forEach(e => put(e.kind === 'garp' ? P.garp(L) : P.say(L, e))); m.pings.slice(0, 12).forEach(p => P.legs(p).forEach((x, i) => put(P.ping(L, p, i)))); }
  for (const proto of ['hsrp', 'vrrp']) for (const fault of ['none', 'group', 'auth', 'vip', 'l2']) { const e = F.elect(proto, fault); e.ev.filter(x => x.pkt).forEach(x => put(P.elected(e, x))); }
  const list = [...seen.values()];
  T.wellFormed(list);
  /* The list mixes separate captures, and two of the faults are duplicate addresses, so Wireshark is right to report those. */
  /* RFC 9568 leaves the pseudo-header out for IPv4. Wireshark needs a preference to agree. */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-')), was = process.env.WIRESHARK_CONFIG_DIR;
  fs.writeFileSync(path.join(dir, 'preferences'), 'vrrp.v3_checksum_as_in_v2: TRUE\n'); process.env.WIRESHARK_CONFIG_DIR = dir;
  let text; try { text = T.judge(list, { allow: ['Duplicate IP address configured'] }); } finally { if (was === undefined) delete process.env.WIRESHARK_CONFIG_DIR; else process.env.WIRESHARK_CONFIG_DIR = was; fs.rmSync(dir, { recursive: true }); }
  const has = (re, why) => assert.match(text, re, why);
  has(/Virtual Router Redundancy Protocol[\s\S]*?Version 3[\s\S]*?Virtual Rtr ID: 10\b[\s\S]*?Priority: 110\b[\s\S]*?Adver Int: 100\b[\s\S]*?\[correct\][\s\S]*?IP Address: 10\.0\.10\.1\b/);
  has(/Group State TLV: Type=1 Len=40[\s\S]*?Version: 2[\s\S]*?Op Code: Hello \(0\)[\s\S]*?State: Active \(6\)[\s\S]*?Group: 10\b[\s\S]*?Priority: 110\b[\s\S]*?Hellotime: Default \(3000\)[\s\S]*?Holdtime: Default \(10000\)[\s\S]*?Virtual IP Address: 10\.0\.10\.1\b/);
  has(/Op Code: Coup \(1\)/); has(/State: Speak \(4\)/); has(/State: Standby \(5\)/); has(/Group: 20\b/); has(/Virtual Rtr ID: 20\b/); has(/Virtual IP Address: 10\.0\.10\.254/); has(/Gratuitous ARP|Is gratuitous: True/);
  has(/All-HSRP-Routers_|00:00:0c:9f:f0:0a/); has(/00:00:5e:00:01:0a/);
});
