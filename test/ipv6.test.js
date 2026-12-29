const test = require('node:test'), assert = require('node:assert'), crypto = require('node:crypto');
const V = require('../src/js/ipv6.js'), P = require('../src/js/ipv6-packets.js'), T = require('./tshark.js');
const joins = [], caches = [], labs = [];
for (const ra of ['a', 'ao', 'm', 'both']) for (const iid of ['eui', 'stable']) for (const fault of ['none', 'dup', 'acl', 'rogue', 'nora']) joins.push(V.join({ ra, iid, fault }));
for (const event of ['stay', 'die', 'mac']) for (const traffic of ['udp', 'tcp']) caches.push(V.cache({ event, traffic }));
for (const how of ['eui', 'stable', 'hand']) for (const prefix of ['2001:db8:10::', '2001:db8:20::', 'fe80::']) for (const mac of ['02:00:00:12:34:56', '00-1A-2B-3C-4D-5E']) labs.push(V.derive({ how, prefix, mac }));
const J = (ra, iid, fault) => joins.find(m => m.o.ra === ra && m.o.iid === iid && m.o.fault === fault), end = m => m.ev.at(-1).st;

test('reading and shortening addresses follows RFC 5952', () => {
  const s = x => V.short(V.parse(x));
  assert.equal(s('2001:0DB8:0000:0000:0000:0000:0000:0001'), '2001:db8::1'); assert.equal(s('2001:db8:0:0:1:0:0:1'), '2001:db8::1:0:0:1', 'first run wins a tie');
  assert.equal(s('2001:0:0:1:0:0:0:1'), '2001:0:0:1::1', 'longest run'); assert.equal(s('2001:db8:0:1:1:1:1:1'), '2001:db8:0:1:1:1:1:1', 'one zero group stays'); assert.equal(s('::'), '::'); assert.equal(s('fe80::'), 'fe80::');
  for (const bad of ['', '1::2::3', '2001:db8', '12345::', ':::', '1:2:3:4:5:6:7:8:9', 'g::', '1:', ':1::']) assert.equal(V.parse(bad), null, bad);
});
test('EUI-64, solicited-node groups and multicast MACs', () => {
  assert.equal(V.join8('fe80::', V.eui64(V.macBytes('00:1a:2b:3c:4d:5e'))), 'fe80::21a:2bff:fe3c:4d5e', 'the bit goes to 1');
  assert.equal(V.join8('fe80::', V.eui64(V.macBytes('0200.0000.000a'))), 'fe80::ff:fe00:a', 'and back to 0');
  assert.equal(V.group('2001:db8::12:3456'), 'ff02::1:ff12:3456'); assert.equal(V.groupMac('ff02::1:ff12:3456'), '33:33:ff:12:34:56'); assert.equal(V.groupMac('ff02::2'), '33:33:00:00:00:02');
  assert.equal(V.macBytes('02:00:00'), null); assert.equal(V.macBytes('zz0200000000000a'), null);
});
test('the stable method is a real hash and depends on prefix and counter', () => {
  for (const n of [0, 3, 55, 56, 64, 200]) { const b = Array.from({ length: n }, (_, i) => (i * 7) & 255); assert.deepEqual(V.sha256(b), [...crypto.createHash('sha256').update(Buffer.from(b)).digest()]); }
  assert.notDeepEqual(V.stable(V.NET), V.stable(V.BAD)); assert.notDeepEqual(V.stable(V.NET), V.stable(V.NET, 1)); assert.deepEqual(V.stable(V.NET), V.stable(V.NET));
});
test('derivation rows agree with the functions', () => {
  for (const m of labs) { const t = m.rows.map(r => r.segs.map(s => s[0]).join('')); assert.equal(V.short(V.parse(t.at(-4))), m.addr); assert.equal(t.at(-3), m.addr); assert.equal(V.short(V.parse(t.at(-2))), m.group); assert.equal(t.at(-1), m.mac); assert.equal(m.group, V.group(m.addr)); }
});
test('no address is used before its duplicate check, and the check comes from ::', () => {
  for (const m of joins) {
    const free = new Set([V.R1LL, V.BLL, V.NET + '1', V.WEB]), asked = new Map();
    for (const e of m.ev) {
      for (const x of [e.st.ll, ...e.st.globals]) if (x.state === 'preferred') { assert.ok(asked.has(x.addr), x.addr); assert.ok(e.t - asked.get(x.addr) >= 0.999, 'waits a second'); free.add(x.addr); }
      for (const p of e.pkts || []) { if (p.dad) { assert.equal(p.src, '::'); asked.set(p.target, e.t); } else if (e.from === 'A') assert.ok(free.has(p.src), p.src); }
    }
  }
});
test('what the flags do', () => {
  const how = m => end(m).globals.map(x => x.how).sort().join();
  assert.equal(how(J('a', 'eui', 'none')), 'EUI-64'); assert.equal(how(J('a', 'stable', 'none')), 'stable,temporary'); assert.equal(how(J('m', 'stable', 'none')), 'DHCPv6'); assert.equal(how(J('both', 'eui', 'none')), 'DHCPv6,EUI-64', 'M does not turn SLAAC off');
  for (const m of joins.filter(m => m.o.fault === 'none')) { assert.equal(end(m).web, 'open'); assert.equal(end(m).dns, V.DNS); assert.equal(end(m).gws[0].via, V.R1LL); }
  const src = m => end(m).src; assert.ok(end(J('a', 'stable', 'none')).globals.find(x => x.addr === src(J('a', 'stable', 'none'))).how === 'temporary');
  const msgs = m => m.ev.flatMap(e => (e.pkts || []).filter(p => p.kind === 'dhcp').map(p => p.msg)).join(); assert.equal(msgs(J('m', 'eui', 'none')), 'Solicit,Advertise,Request,Reply'); assert.equal(msgs(J('ao', 'eui', 'none')), 'Information-request,Reply'); assert.equal(msgs(J('a', 'eui', 'none')), '');
});
test('what the faults do', () => {
  for (const ra of ['a', 'ao', 'm', 'both']) for (const iid of ['eui', 'stable']) {
    const d = end(J(ra, iid, 'dup')); assert.equal(d.up, iid === 'stable'); assert.equal(d.web, iid === 'stable' ? 'open' : 'failed');
    assert.equal(end(J(ra, iid, 'acl')).web, 'failed'); assert.equal(end(J(ra, iid, 'acl')).globals.length > 0, ra !== 'm', 'SLAAC still works with ICMPv6 blocked at the router');
    const r = end(J(ra, iid, 'rogue')); assert.equal(r.gws[0].who, 'B'); assert.ok(r.src.startsWith('2001:db8:bad:')); assert.equal(r.web, 'failed');
    const n = end(J(ra, iid, 'nora')); assert.equal(n.globals.length + n.gws.length, 0); assert.equal(n.ll.state, 'preferred'); assert.equal(J(ra, iid, 'nora').ev.filter(e => e.slip === 'RS').length, 3);
  }
  for (const m of joins.filter(m => m.o.fault === 'acl')) for (const e of m.ev) { if (e.from === 'A' && e.to[0] === 'R1' && e.pkts[0].kind === 'nd') assert.equal(e.drop, 'R1'); if (e.data || e.pkts?.[0].kind === 'dhcp') assert.ok(!e.drop); }
});
test('the neighbor cache follows RFC 4861', () => {
  const next = { '': ['INCOMPLETE'], INCOMPLETE: ['INCOMPLETE', 'REACHABLE', ''], REACHABLE: ['REACHABLE', 'STALE'], STALE: ['STALE', 'DELAY'], DELAY: ['DELAY', 'REACHABLE', 'PROBE'], PROBE: ['PROBE', 'REACHABLE', ''] };
  for (const m of caches) m.ev.forEach((e, i) => { assert.ok(next[e.was].includes(e.entry), `${e.was} to ${e.entry}`); if (i) assert.ok(e.t >= m.ev[i - 1].t); if (e.pkt?.type === 'ns') assert.equal(!e.pkt.dst.startsWith('ff'), e.entry === 'PROBE', 'only probes are unicast'); });
  const C = (event, traffic) => caches.find(m => m.o.event === event && m.o.traffic === traffic), probes = m => m.ev.filter(e => e.entry === 'PROBE').length;
  assert.equal(probes(C('stay', 'tcp')), 0); assert.equal(probes(C('stay', 'udp')), 1); assert.equal(probes(C('die', 'udp')), 3); assert.equal(C('die', 'udp').found, 48); assert.equal(C('die', 'tcp').found, 72); assert.equal(C('mac', 'udp').ev.at(-1).mac, V.NEWMAC);
  for (const m of caches) { let proof = 0; for (const e of m.ev) { if (e.was === 'REACHABLE' && e.entry === 'STALE' && !e.from) assert.equal(e.t - proof, V.REACHABLE); if (e.from === 'B' && !(e.pkt.type === 'na' && !e.pkt.S)) proof = e.t; } }
});
test('narration is complete', () => {
  for (const x of [...joins, ...caches].flatMap(m => m.ev.map(e => e.note)).concat(labs.flatMap(m => m.rows.map(r => r.say)))) { assert.ok(!/undefined|NaN|  |—/.test(x), x); assert.ok(x.split(/[.?] /).length <= 4, x); }
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  joins.forEach(m => m.ev.forEach(e => (e.pkts || []).forEach(p => put(P.packet(p))))); caches.forEach(m => m.ev.forEach(e => e.pkt && put(P.packet(e.pkt)))); labs.forEach(m => put(P.ask(m.addr)));
  const list = [...seen.values()]; T.wellFormed(list);
  for (const p of list) if (p.bytes[20] === 58) assert.equal(p.bytes[21], 255, 'neighbor discovery needs hop limit 255');
  const text = T.judge(list).toLowerCase(), has = re => assert.match(text, re);
  has(/type: neighbor solicitation \(135\)[\s\S]*?target address: fe80::ff:fe00:a\b/); has(/source address: ::\n/); has(/type: router solicitation \(133\)/); has(/type: router advertisement \(134\)/);
  has(/managed address configuration: set/); has(/other configuration: set/); has(/router lifetime \(s\): 1800/); has(/\(default router preference\): high/); has(/autonomous address-configuration flag\(a\): not set/); has(/autonomous address-configuration flag\(a\): set/); has(/valid lifetime: 2592000/); has(/preferred lifetime: 604800/); has(/recursive dns servers?: 2001:db8:99::53/);
  has(/solicited: set/); has(/override: set/); has(/message type: solicit \(1\)/); has(/message type: information-request \(11\)/); has(/identity association[\s\S]*?2001:db8:10::1005/); has(/duid type: link-layer address \(3\)/); has(/33:33:ff:00:00:0a/);
});
