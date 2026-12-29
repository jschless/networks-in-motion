const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/dhcp.js'), P = require('../src/js/dhcp-packets.js'), T = require('./tshark.js');
const runs = [], leases = [];
for (const fault of M.FAULTS) for (const reply of ['unicast', 'broadcast']) for (const o82 of ['on', 'off']) runs.push(M.dora({ fault, reply, o82 }));
for (const dies of ['never', '2', '6']) for (const down of ['3', '5.25', '8', 'good']) for (const renew of ['open', 'acl']) for (const partner of ['no', 'yes']) leases.push(M.lease({ dies, down, renew, partner }));
const get = (fault, x = {}) => runs.find(m => m.o.fault === fault && m.o.reply === (x.reply || 'unicast') && m.o.o82 === (x.o82 || 'on'));
const dh = m => m.ev.filter(e => e.pkt?.d), types = m => dh(m).filter(e => e.from !== 'R1').map(e => e.pkt.d.type), end = m => m.ev.at(-1);
const lease = x => M.lease({ dies: 'never', down: '3', renew: 'open', partner: 'no', ...x }), hours = l => l.map(x => x.t / M.H);

test('timers', () => {
  assert.equal(M.T1, 14400); assert.equal(M.T2, 25200);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(M.backoff), [4, 8, 16, 32, 64, 64]);
  assert.equal(M.nextTry(0, 1000), 500); assert.equal(M.nextTry(990, 1000), 1050, 'never less than 60 seconds');
});
test('DORA: the relay writes giaddr and hops, and the server answers the relay on port 67', () => {
  const m = get('none'); assert.deepEqual(types(m), ['Discover', 'Offer', 'Request', 'Ack']); assert.equal(end(m).pc.ip, '10.0.10.21');
  for (const r of runs) for (const e of dh(r)) {
    const { d, src, dst, sport, dport } = e.pkt;
    if (e.from === 'PC') { assert.equal(d.giaddr, M.ZERO); assert.equal(d.hops, 0); assert.equal(src, M.ZERO); assert.equal(dst, M.ALL); assert.ok(!d.o82); assert.deepEqual([sport, dport], [68, 67]); }
    else if (e.to[0] === 'S') { assert.equal(d.giaddr, r.r.primary); assert.equal(d.hops, 1); assert.equal(!!d.o82, r.o.o82 === 'on'); assert.notEqual(dst, M.ALL); }
    else if (e.from[0] === 'S') { assert.equal(dst, d.giaddr); assert.equal(dport, 67); assert.equal(!!d.o82, r.o.o82 === 'on', 'option 82 comes back'); }
    else { assert.ok(!d.o82, 'the client never sees option 82'); assert.equal(dport, 68); assert.equal(dst === M.ALL, r.o.reply === 'broadcast' || d.type === 'Nak'); }
  }
});
test('each fault fails where it should, and the counters show it', () => {
  const c = (f, dir) => end(get(f)).srv.S1[dir];
  for (const f of ['norelay', 'helper']) assert.deepEqual(c(f, 'got'), {});
  for (const f of ['giaddr', 'full']) { assert.deepEqual(c(f, 'got'), { Discover: 3 }); assert.deepEqual(c(f, 'sent'), {}); }
  assert.deepEqual(c('acl', 'sent'), { Offer: 3 }); assert.ok(!c('acl', 'got').Request);
  for (const f of ['norelay', 'helper', 'giaddr', 'full', 'acl']) { const m = get(f); assert.match(end(m).pc.ip, /^169\.254\./); assert.deepEqual(m.ev.filter(e => e.from === 'PC' && e.pkt.d).map(e => [Math.floor(e.t), e.pkt.d.secs]), [[0, 0], [4, 4], [12, 12]]); }
  assert.equal(end(get('gw')).pc.gw, '10.0.10.254'); assert.equal(end(get('gw')).pc.state, 'Bound');
});
test('two servers: the loser withdraws its offer', () => {
  const e = end(get('two')); assert.equal(e.pc.ip, '10.0.10.21'); assert.equal(e.srv.S2.held, null); assert.deepEqual(e.srv.S2.sent, { Offer: 1 });
});
test('a duplicate is declined and not offered again', () => {
  const m = get('dup'), d = dh(m).find(e => e.pkt.d.type === 'Decline').pkt.d; assert.equal(d.req, '10.0.10.21'); assert.equal(d.sid, M.IP.S1); assert.equal(d.ciaddr, M.ZERO);
  assert.deepEqual(end(m).srv.S1.bad, ['10.0.10.21']); assert.equal(end(m).srv.S1.held.ip, '10.0.10.22');
});
test('a client from another VLAN gets a broadcast NAK, then a new address with a new transaction ID', () => {
  const m = get('nak'); assert.deepEqual(types(m), ['Request', 'Nak', 'Discover', 'Offer', 'Request', 'Ack']);
  const [q, , n] = dh(m); assert.equal(q.pkt.d.sid, undefined, 'no server identifier in init-reboot'); assert.ok(dh(m).find(e => e.pkt.d.type === 'Nak').pkt.d.bcast);
  assert.notEqual(q.pkt.d.xid, dh(m).find(e => e.pkt.d.type === 'Discover').pkt.d.xid); assert.ok(n);
});
test('leases: T1, T2 and expiry', () => {
  assert.deepEqual(hours(lease({}).ex), [4, 8, 12, 16]);
  const dead = lease({ dies: '2', down: 'good' }), of = k => hours(dead.ex.filter(x => x.kind === k));
  assert.deepEqual(of('renew').slice(0, 4), [4, 5.5, 6.25, 6.625]); assert.deepEqual(of('rebind').slice(0, 3), [7, 7.5, 7.75]); assert.equal(of('discover')[0], 8);
  assert.ok(of('renew').at(-1) < 7 && of('rebind').at(-1) < 8); assert.equal(dead.state(8 * M.H), 'No address');
  assert.equal(lease({ dies: '2', down: '3' }).terms[1].a / M.H, 5.5); assert.equal(lease({ dies: '2', down: '5.25' }).terms[1].a / M.H, 7.5); assert.equal(lease({ dies: '2', down: '8' }).terms[1].a / M.H, 10);
  const two = lease({ dies: '2', down: 'good', partner: 'yes' }); assert.equal(two.terms[1].srv, 'S2'); assert.equal(two.terms[1].a / M.H, 7); assert.ok(!two.seg.some(x => x.state === 'No address'));
  assert.deepEqual(lease({ renew: 'acl' }).terms.map(x => x.a / M.H), [0, 7, 14], 'every renewal fails and every rebind works');
});
test('a renewal is routed, a rebind is relayed', () => {
  for (const m of leases) for (const x of m.ex) for (const l of x.legs) {
    const { d, ttl, dst } = l.pkt;
    if (x.kind === 'renew') { assert.equal(d.giaddr, M.ZERO); assert.equal(d.ciaddr, M.OUR); assert.ok(!d.sid || d.type === 'Ack'); assert.equal(ttl, l.from === 'PC' || l.from[0] === 'S' ? 64 : 63); assert.notEqual(dst, M.ALL); }
    if (x.kind === 'rebind' && d.type === 'Request') { assert.equal(d.ciaddr, M.OUR); assert.equal(d.req, undefined); assert.equal(d.sid, undefined); }
  }
});
test('narration is clean and complete', () => {
  for (const m of [...runs.map(r => r.ev.map(e => ({ text: e.note }))), ...leases.map(l => l.notes)]) for (const n of m) { assert.ok(!/undefined|NaN|\[object/.test(n.text), n.text); assert.ok(n.text.split(/[.?] /).length <= 5, n.text); }
  for (const m of leases) assert.ok(m.seg.every((x, i) => x.b > x.a && (!i || x.a === m.seg[i - 1].b)));
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = f => { const p = P.build(f); seen.set(p.bytes.join(), p); };
  runs.forEach(m => m.ev.forEach(e => e.pkt && put(e.pkt))); leases.forEach(m => m.ex.slice(0, 25).forEach(x => x.legs.forEach(l => put(l.pkt))));
  const list = [...seen.values()]; T.wellFormed(list); assert.ok(list.every(p => p.bytes.length >= 60));
  /* One fault is a duplicate address, so Wireshark is right to report it. */
  const text = T.judge(list, { allow: ['Duplicate IP address configured'] }).toLowerCase(), has = re => assert.match(text, re);
  for (const [n] of [[1], [2], [3], [4], [5], [6]]) has(new RegExp(`option: \\(53\\)[^\\n]*\\n\\s+length: 1\\n\\s+dhcp: [a-z]+ \\(${n}\\)`));
  has(/hops: 1\b/); has(/transaction id: 0x3d1e5a01/); has(/bootp flags: 0x8000/); has(/relay agent ip address: 10\.0\.10\.1\b/); has(/relay agent ip address: 10\.0\.11\.1\b/);
  has(/client ip address: 10\.0\.10\.21/); has(/your \(client\) ip address: 10\.0\.10\.21/); has(/client mac address: 02:00:00:00:00:0a/);
  has(/option: \(51\)[\s\S]{0,120}28800/); has(/option: \(58\)[\s\S]{0,120}14400/); has(/option: \(59\)[\s\S]{0,120}25200/); has(/option: \(54\)[\s\S]{0,120}10\.0\.99\.5\b/); has(/option: \(50\)[\s\S]{0,120}10\.0\.10\.21/); has(/option: \(3\) router[\s\S]{0,80}10\.0\.10\.254/);
  has(/option 82 suboption: \(1\)/); has(/option 82 suboption: \(2\)/); has(/host name: pc-10/); has(/domain name: example\.com/);
});
