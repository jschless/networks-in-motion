const test = require('node:test'), assert = require('node:assert');
const X = require('../src/js/acls.js'), P = require('../src/js/acls-packets.js'), T = require('./tshark.js');
const start = () => X.build(X.START), at = (list, p) => { const w = X.walk(list, { ...p }); return w.index < 0 ? w.act : `${list[w.index].seq} ${w.act}`; }, K = X.PACKETS;
/* Every list that the buttons can reach within a few moves. */
const orders = (() => { const seen = new Map(), q = [X.START]; while (q.length && seen.size < 400) { const o = q.shift(), k = o.map(x => x[0]).join(); if (seen.has(k)) continue; seen.set(k, o); for (const id of Object.keys(X.LINES)) for (const w of ['up', 'down', 'toggle']) q.push(X.edit(o, id, w).order); } return [...seen.values()]; })();

test('wildcard masks', () => {
  assert.ok(X.same('10.0.10.200', ['10.0.10.0', '0.0.0.255'])); assert.ok(!X.same('10.0.11.1', ['10.0.10.0', '0.0.0.255']));
  for (let v = 0; v < 256; v++) assert.equal(X.same(`10.0.${v}.9`, ['10.0.0.0', '0.0.254.255']), v % 2 === 0, 'a mask with a gap picks the even subnets');
  assert.ok(X.same('255.1.2.3', X.ANY)); assert.ok(!X.same('10.0.20.11', ['10.0.20.10', '0.0.0.0'])); assert.ok(X.same('200.0.0.1', ['200.0.0.0', '0.0.0.255']), 'the top bit must not turn negative');
  assert.equal(X.dotted(X.num('200.7.0.255')), '200.7.0.255'); assert.ok(!X.valid('10.0.300.1') && !X.valid('10.0.1') && X.valid('0.0.0.0'));
});
test('first match and implicit deny', () => {
  const l = start();
  assert.equal(at(l, K.web), '10 permit'); assert.equal(at(l, K.ssh), '20 deny'); assert.equal(at(l, K.ping), 'deny'); assert.equal(at(l, { ...K.ping, src: '10.0.40.10' }), '40 permit');
  assert.equal(at(l, K.reply), '50 permit'); assert.equal(at(l, K.forged), '50 permit', 'established believes any ACK'); assert.equal(at(l, { ...K.forged, flags: ['SYN'] }), 'deny'); assert.equal(at(l, { ...K.forged, flags: ['RST'] }), '50 permit');
  assert.equal(at([], K.ssh), 'permit', 'IOS: a list with no lines permits everything');
  assert.equal(at(X.build(X.edit(X.START, 'admin', 'up').order), K.ssh), '15 permit');
});
test('later fragments: a permit with ports matches on addresses, a deny with ports is skipped', () => {
  const only = (...ids) => X.build(ids.map((x, i) => [x, (i + 1) * 10]));
  assert.equal(at(start(), K.frag), '10 permit'); assert.equal(at(only('nossh', 'all'), K.frag), '20 permit'); assert.equal(at(only('nofrag', 'web'), K.frag), '10 deny'); assert.equal(at(only('nofrag', 'web'), K.web), '20 permit');
});
test('editing keeps numbers in order and prints the commands that do it', () => {
  assert.equal(orders.length, 400);
  for (const o of orders) { o.forEach((x, i) => assert.ok(Number.isInteger(x[1]) && x[1] > (i ? o[i - 1][1] : 0), JSON.stringify(o))); assert.equal(new Set(o.map(x => x[0])).size, o.length); assert.ok(o.length); }
  assert.deepEqual(X.edit(X.START, 'admin', 'up').cmd, ['ip access-list extended SERVERS-OUT', ' no 30', ' 15 permit tcp host 10.0.10.10 host 10.0.20.10 eq 22']);
  let o = X.START; for (let i = 0; i < 12; i++) o = X.edit(o, i % 2 ? 'admin' : 'nossh', 'down').order; assert.equal(o.length, 5);
});
test('a line reported as never matching never matches', () => {
  let r = 7; const pick = a => a[(r = (r * 48271) % 2147483647) % a.length], pkts = [];
  for (let i = 0; i < 4000; i++) { const proto = pick(['tcp', 'tcp', 'udp', 'icmp']), frag = pick([0, 0, 1]); pkts.push({ proto, src: pick([X.A, '10.0.10.9', '10.0.35.10', '10.0.40.10', '192.0.2.1']), dst: pick([X.S, '10.0.20.11', X.D]), ...(frag ? { frag: true } : proto === 'icmp' ? {} : { sport: 40000, dport: pick([22, 443, 3389]), flags: pick([['SYN'], ['ACK'], ['RST']]) }) }); }
  assert.deepEqual(X.shadow(start(), 2), { by: 20, all: true }); assert.equal(X.shadow(start(), 4), null);
  assert.deepEqual(X.shadow(X.build([['nossh', 10], ['admin', 20]]), 1), { by: 10, all: false }, 'later fragments still reach it');
  for (const o of orders) { const l = X.build(o), hit = l.map(() => [0, 0]); for (const p of pkts) { const w = X.walk(l, p); if (w.index >= 0) hit[w.index][+!!p.frag]++; } l.forEach((x, i) => { const s = X.shadow(l, i); if (s) assert.equal(hit[i][0] + (s.all ? hit[i][1] : 0), 0); }); }
});
const runs = Object.keys(X.LISTS).flatMap(list => X.PORTS.flatMap(port => ['in', 'out'].map(dir => X.run({ list, port, dir }))));
const res = (list, port, dir) => Object.fromEntries(X.run({ list, port, dir }).flows.map(f => [f.id, f.right]));
test('placement', () => {
  const good = runs.filter(m => !m.wrong.length).map(m => [m.o.list, m.o.port, m.o.dir].join(' '));
  assert.deepEqual(good, ['est Gi0/2 out', 'guard Gi0/1 in'], 'exactly two of the thirty choices do the job');
  assert.deepEqual(res('short', 'Gi0/1', 'in'), { https: true, ssh: true, dns: false, update: true, dhcp: false, ospf: true });
  assert.deepEqual(res('short', 'Gi0/2', 'out'), { https: true, ssh: true, dns: true, update: false, dhcp: true, ospf: true });
  assert.deepEqual(res('short', 'Gi0/3', 'in'), { https: true, ssh: false, dns: false, update: false, dhcp: false, ospf: false });
  for (const m of runs) {
    if (m.o.dir === 'out') assert.ok(m.flows.find(f => f.id === 'ospf').ok && m.flows.find(f => f.id === 'dhcp').ok, 'an outbound list never sees what R1 sends itself');
    if (m.o.list === 'typo') assert.deepEqual(m.wrong.map(f => f.id), ['ssh']);
    if (m.o.list === 'std') assert.ok(m.wrong.length, 'a standard list can’t tell HTTPS from SSH');
    assert.equal(m.lost !== null, !m.flows.find(f => f.id === 'ospf').ok);
    m.log.filter(x => x.icmp).forEach(x => assert.ok(!['ospf'].includes(x.f)));
  }
});
test('narration', () => {
  const all = [...runs.flatMap(m => m.notes.map(n => n.text)), ...orders.flatMap(o => Object.values(K).flatMap(p => X.notes(X.build(o), p).text))];
  for (const t of all) { assert.ok(!/undefined|NaN|\[object|  /.test(t), t); assert.ok(t.split(/[.?] /).length <= 5, t); }
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const p of [...Object.values(K), { ...K.ping, src: '10.0.40.10' }]) { put(P.asked(p)); if (!p.frag) put(P.refused(p)); }
  for (const m of runs) for (const x of m.log) for (let k = 0; k < x.hops; k++) put(P.logged(x, k));
  const list = [...seen.values()]; T.wellFormed(list);
  /* The same DNS packet is captured on each cable it crosses, which Wireshark reports as a retransmission. */
  const text = T.judge(list, { allow: ['DNS query retransmission', 'DNS response retransmission'] }), has = re => assert.match(text, re);
  has(/Type: 3 [\s\S]{0,80}Code: 13 /); has(/Protocol: OSPF[^\n]*\(89\)/); has(/Fragment Offset: 1480/i); has(/Option: \(53\)[^\n]*Offer|DHCP: Offer \(2\)/i); has(/Relay agent IP address: 10\.0\.10\.1\b/); has(/updates\.example\.com: type A[\s\S]{0,40}addr 203\.0\.113\.80/); has(/Hello Interval \[sec\]: 10\b/);
});
