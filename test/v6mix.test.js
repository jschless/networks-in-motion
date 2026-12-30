const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/v6mix.js'), P = require('../src/js/v6mix-packets.js'), T = require('./tshark.js');
const cross = o => Object.entries(o).reduce((l, [k, vs]) => l.flatMap(x => vs.map(v => ({ ...x, [k]: v }))), [{}]);
const races = cross({ client: ['eyes', 'one'], addr: ['global', 'ula', 'mixed'], fault: ['none', 'hole', 'reset', 'big', 'late'] }).map(M.race);
const trips = cross({ form: ['6in4', 'gre', '6to4'], send: ['ping', 'tcp', 'udp'], fault: ['none', 'ptb', 'outer'], fix: ['none', 'mss'] }).map(M.trip);
const nats = cross({ app: ['name', 'literal'], host: ['plain', 'clat'], fault: ['none', 'resolver', 'route', 'dead'] }).map(M.nat64);
const R = (client, addr, fault) => M.race({ client, addr, fault }), Z = (form, send, fault, fix = 'none') => M.trip({ form, send, fault, fix }), X = (app, host, fault) => M.nat64({ app, host, fault });

test('policy table and the examples of RFC 6724, section 10.2', () => {
  const pl = a => { const x = M.policy(a); return [x.precedence, x.label]; };
  assert.deepEqual(pl('::1'), [50, 0]); assert.deepEqual(pl('2001:db8::1'), [40, 1]); assert.deepEqual(pl('10.0.0.1'), [35, 4]); assert.deepEqual(pl('2002::1'), [30, 2]); assert.deepEqual(pl('2001::1'), [5, 5]); assert.deepEqual(pl('fd00::1'), [3, 13]); assert.deepEqual(pl('fec0::1'), [1, 11]); assert.deepEqual(pl('3ffe::1'), [1, 12]);
  const go = (d, s) => { const r = M.order(d, s); return [r.list.map(x => x.dst), r.rule]; };
  assert.deepEqual(go(['2001:db8:1::1', '198.51.100.121'], ['2001:db8:1::2', 'fe80::1', '169.254.13.78']), [['2001:db8:1::1', '198.51.100.121'], 'scope']);
  assert.deepEqual(go(['2001:db8:1::1', '198.51.100.121'], ['fe80::1', '198.51.100.117']), [['198.51.100.121', '2001:db8:1::1'], 'scope']);
  assert.deepEqual(go(['2001:db8:1::1', '10.1.2.3'], ['2001:db8:1::2', 'fe80::1', '10.1.2.4']), [['2001:db8:1::1', '10.1.2.3'], 'precedence']);
  assert.deepEqual(go(['2001:db8:1::1', 'fe80::1'], ['2001:db8:1::2', 'fe80::2']), [['fe80::1', '2001:db8:1::1'], 'smaller scope']);
  assert.deepEqual(go(['2002:c633:6401::1', '2001:db8:1::1'], ['2002:c633:6401::2', 'fe80::2']), [['2002:c633:6401::1', '2001:db8:1::1'], 'label']);
  assert.deepEqual(go(['2001:db8:1::1', '10.0.0.1'], ['10.0.0.2']), [['10.0.0.1', '2001:db8:1::1'], 'usable']);
});
test('the race: who wins and when', () => {
  const at = (...a) => { const m = R(...a); return [m.page, m.via]; };
  assert.deepEqual(at('eyes', 'global', 'none'), [104, 6]); assert.deepEqual(at('one', 'global', 'none'), [104, 6]);
  assert.deepEqual(at('eyes', 'global', 'hole'), [354, 4]); assert.deepEqual(at('one', 'global', 'hole'), [127104, 4]);
  assert.deepEqual(at('eyes', 'global', 'reset'), [144, 4]); assert.deepEqual(at('one', 'global', 'reset'), [144, 4]);
  assert.deepEqual(at('eyes', 'global', 'late'), [150, 4]); assert.deepEqual(at('one', 'global', 'late'), [3080, 6]);
  assert.deepEqual(at('eyes', 'global', 'big'), [null, 0]); assert.deepEqual(at('one', 'global', 'big'), [null, 0]);
  for (const c of ['eyes', 'one']) for (const a of ['ula', 'mixed']) for (const f of ['none', 'hole', 'reset', 'big']) assert.deepEqual(at(c, a, f), [104, 4], 'a ULA hides every IPv6 fault');
  assert.equal(R('one', 'ula', 'none').sort.rule, 'precedence'); assert.equal(R('one', 'mixed', 'none').sort.rule, 'label');
  for (const m of races) m.ev.forEach((e, i) => assert.ok(!i || e.t >= m.ev[i - 1].t));
});
test('the tunnel: sizes, what gets through, and what hides a fault', () => {
  assert.equal(M.limit('6in4'), 1480); assert.equal(M.limit('gre'), 1476); assert.equal(M.ends('6to4').S, '2002:c633:6402:99::80'); assert.equal(M.ends('6to4').A, '2002:cb00:7101:10::10');
  for (const form of ['6in4', 'gre', '6to4']) {
    assert.ok(Z(form, 'ping', 'ptb').ok, 'a small ping proves nothing'); assert.ok(Z(form, 'tcp', 'none').ok); assert.ok(!Z(form, 'tcp', 'ptb').ok); assert.ok(Z(form, 'tcp', 'ptb', 'mss').ok);
    assert.ok(!Z(form, 'udp', 'ptb', 'mss').ok, 'the MSS does nothing for UDP'); assert.ok(Z(form, 'udp', 'none').ok);
    for (const send of ['ping', 'tcp', 'udp']) for (const fix of ['none', 'mss']) assert.ok(!Z(form, send, 'outer', fix).ok);
    assert.equal(Z(form, 'tcp', 'none').ev.at(-1).pmtu, M.limit(form)); assert.equal(Z(form, 'tcp', 'none', 'mss').ev.at(-1).pmtu, 1500);
  }
  assert.deepEqual(Z('6in4', 'udp', 'none').ev.at(-1).pk.map(x => x.size), [1480, 76]); assert.deepEqual(Z('gre', 'udp', 'none').ev.at(-1).pk.map(x => x.size), [1472, 84]);
  for (const m of trips) for (const e of m.ev) for (const x of e.pk || []) { assert.equal(P.plain(m, x).bytes.length, x.size, x.kind); assert.equal(M.parts(m.o.form, x.size).reduce((n, y) => n + y[1], 0), x.size + M.ADD[m.o.form]); if (e.route.includes('R1') && e.route.includes('P')) assert.equal(P.leg(m, x, 'R1', 'P').bytes.length, 14 + x.size + M.ADD[m.o.form]); }
  for (const m of trips.filter(m => m.ok)) for (const x of m.ev.at(-1).pk) assert.ok(x.size + M.ADD[m.o.form] <= 1500);
});
test('NAT64: names, typed addresses and bad records', () => {
  assert.equal(M.embed('192.0.2.80'), '2001:db8:64::c000:250');
  const ok = (...a) => X(...a).ok;
  assert.deepEqual(['none', 'resolver', 'route', 'dead'].map(f => ok('name', 'plain', f)), [true, false, false, false]);
  assert.deepEqual(['none', 'resolver', 'route', 'dead'].map(f => ok('name', 'clat', f)), [true, true, false, true]);
  assert.deepEqual(['none', 'resolver', 'route', 'dead'].map(f => ok('literal', 'plain', f)), [false, false, false, false]);
  assert.deepEqual(['none', 'resolver', 'route', 'dead'].map(f => ok('literal', 'clat', f)), [true, true, false, true]);
  const m = X('name', 'plain', 'none'), size = k => P.nat64(m, k).bytes.length - 14, k = m.ev.findIndex(e => e.pk.kind === 'data');
  assert.equal(size(k), 1480); assert.equal(size(k + 1), 1500);
  const g = m.ev.findIndex(e => e.pk.kind === 'get'); assert.equal(size(g) - size(g + 1), 20);
});
test('narration', () => {
  for (const m of [...races, ...trips, ...nats]) m.ev.forEach(e => { assert.ok(!/undefined|NaN|  /.test(e.note), e.note); assert.ok(e.note.split(/[.?] /).length <= 5, e.note); });
});
const key = p => p.bytes.join(), uniq = l => [...new Map(l.map(p => [key(p), p])).values()];
test('packets', { skip: T.missing }, () => {
  const one = races.flatMap((m, i) => uniq(m.ev.flatMap((e, k) => (e.pk ? [P.race(m, k, i * 7)] : []))));
  const three = nats.flatMap((m, i) => uniq(m.ev.flatMap((e, k) => (e.pk ? [P.nat64(m, k, i * 7)] : []))));
  const two = uniq(trips.flatMap(m => m.ev.flatMap(e => (e.pk && e.route ? e.pk.flatMap(x => e.route.slice(1).map((to, i) => P.leg(m, x, e.route[i], to))) : []))));
  const big = p => p.layers.some(l => l.fields.some(f => f.n === 'Start of the dropped packet'));
  T.wellFormed([...one, ...two, ...three]);
  /* Every variant of the trip uses the same ports, and each packet appears once per link, so sequence analysis would only see repeats. */
  const quiet = ['tcp.analyze_sequence_numbers:FALSE'], has = T.has(T.judge([...one, ...three], { prefs: quiet, allow: ['RST'] /* One fault is a refused connection. */ }) + T.judge(two.filter(p => !big(p)), { prefs: quiet })
    /* Some versions of Wireshark check the TCP checksum over the quoted part of a segment, which can never be right. */
    + T.judge(two.filter(big), { prefs: [...quiet, 'tcp.check_checksum:FALSE'] }));
  has(/app\.example\.com: type AAAA, class IN, addr 2001:db8:99::80/i); has(/app\.example\.com: type A, class IN, addr 10\.0\.99\.80/i); has(/type AAAA, class IN, addr 2001:db8:64::c000:250/i); has(/addr fd5c:1a2b:3c4d:99::80/i);
  has(/Protocol: IPv6 \(41\)|Protocol: 41/i); has(/Protocol: Generic Routing Encapsulation \(47\)|Protocol: 47/i); has(/Protocol Type: IPv6 \(0x86dd\)|0x86dd/i);
  has(/Packet Too Big/i); has(/MTU: 1480\b/); has(/MTU: 1476\b/); has(/Next Header: Fragment Header for IPv6 \(44\)|Fragment Header/i);
  has(/MSS Value: 1420\b/i); has(/MSS Value: 1416\b/i); has(/MSS Value: 1440\b/i); has(/2002:c633:6402:99::80/i); has(/203\.0\.113\.64/); has(/GET \/ HTTP\/1\.1/);
});
