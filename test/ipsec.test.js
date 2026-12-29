const test = require('node:test'), assert = require('node:assert'), crypto = require('node:crypto');
const I = require('../src/js/ipsec.js'), P = require('../src/js/ipsec-packets.js'), T = require('./tshark.js');
const FORMS = ['gre', 'esp', 'greesp'], base = { form: 'esp', send: 'tcp', path: 1500, mtu: 'fit', icmp: 'ok' }, go = x => I.journey({ ...base, ...x });
const trips = []; for (const form of ['plain', ...FORMS]) for (const send of ['ping', 'udp', 'tcp']) for (const path of [1500, 1400]) for (const mtu of ['fit', 1400, 1300]) for (const icmp of ['ok', 'blocked']) trips.push(go({ form, send, path, mtu, icmp }));
const FAULTS = ['none', 'proposal', 'group', 'psk', 'ts', 'udp500', 'udp4500', 'esp'], talks = ['direct', 'nat'].flatMap(path => FAULTS.map(fault => I.negotiate({ path, fault }))), talk = (path, fault) => talks.find(m => m.o.path === path && m.o.fault === fault);
const clean = (m, max) => m.ev.forEach(e => { assert.ok(!/undefined|NaN/.test(e.note)); assert.ok(e.note.split(/[.?] /).length <= max, e.note); });

test('sizes come from the encoders', () => {
  assert.deepEqual(FORMS.map(f => I.fit(f, 1500)), [1476, 1446, 1442]); assert.deepEqual(FORMS.map(f => I.fit(f, 1400)), [1376, 1346, 1342]);
  for (const form of FORMS) for (const n of [84, 1300, 1346, 1400, 1442, 1446]) { const q = P.wrap(P.inner({ kind: 'udp', n }), { form, id: 1, seq: 1 }); assert.equal(q.bytes.length, I.outer(form, n)); assert.equal(I.parts(form, n).reduce((s, x) => s + x[1], 0), I.outer(form, n)); }
});
test('a fragmented packet can be put together again', () => {
  const q = P.wrap(P.inner({ kind: 'udp', n: 1446 }), { form: 'esp', id: 5, seq: 9 }), f = P.split(q, 1400), back = [];
  f.forEach((x, i) => { const off = ((x.bytes[6] & 31) * 256 + x.bytes[7]) * 8; assert.ok(x.bytes.length <= 1400); assert.equal(!!(x.bytes[6] & 0x20), i < f.length - 1); x.bytes.slice(20).forEach((b, k) => (back[off + k] = b)); });
  assert.deepEqual(back, q.bytes.slice(20));
});
test('trips: who gets through, and how', () => {
  for (const m of trips) {
    const { form, send, path, mtu, icmp } = m.o, tag = JSON.stringify(m.o);
    if (form === 'plain') { assert.ok(!m.ok); continue; }
    const hole = send === 'tcp' && icmp === 'blocked' && (mtu === 'fit' || (form === 'esp' && path < I.outer('esp', mtu)));
    assert.equal(m.ok, !hole, tag);
    for (const e of m.ev) for (const p of e.pkts || []) { if (e.from === 'P1' && e.to === 'P2') assert.ok(p.size <= path, tag); assert.ok(p.size <= 1500, tag); }
    if (send === 'tcp' && m.ok && form === 'esp') assert.equal(m.frags.R1 + m.frags.R2, 0, 'DF: never fragments');
    if (send === 'udp') assert.ok(m.frags.R1 > 0);
  }
  assert.equal(go({ path: 1400 }).last, 1346); assert.equal(go({ path: 1400 }).ev.filter(e => e.pkts?.[0].kind === 'icmp').length, 3);
  assert.equal(go({ form: 'gre', path: 1400 }).frags.R2, 2); assert.equal(go({ path: 1400, mtu: 1300, icmp: 'blocked' }).last, 1300);
});
test('IKEv2: what comes up', () => {
  for (const m of talks) { const f = m.o.fault, n = m.o.path === 'nat'; assert.equal(m.up, ['none', 'group'].includes(f) || (f === 'udp4500' && !n) || (f === 'esp' && n), JSON.stringify(m.o)); }
  const end = m => m.ev.at(-1).info.R1; assert.ok(end(talk('direct', 'ts')).ike && !end(talk('direct', 'ts')).child); assert.ok(!end(talk('direct', 'psk')).ike); assert.equal(end(talk('direct', 'esp')).sent, 1); assert.equal(end(talk('direct', 'esp')).got, undefined);
  assert.equal(talk('nat', 'none').ev[2].info.R2.behind, true); assert.equal(talk('direct', 'none').ev[2].info.R2.behind, false);
});
test('NAT detection uses the real hash', () => {
  const h = crypto.createHash('sha1').update(Buffer.from([...P.IKE.R1, ...Array(8).fill(0), 203, 0, 113, 1, 1, 244])).digest('hex'); assert.equal(P.hex(P.natHash(P.IKE.R1, Array(8).fill(0), '203.0.113.1', 500)), h);
});
test('recursive routing: longest match, two rounds, three cures', () => {
  const r = I.recurse('none'); assert.equal(r.ev.at(-1).downs, 2); assert.ok(r.ev.filter(e => e.loop).every(e => e.end.len === 24)); assert.ok(r.ev.every(e => e.data === 'lost'));
  for (const f of ['omit', 'static', 'vrf']) { const m = I.recurse(f); assert.ok(m.stable && m.ev.every(e => !e.loop && e.up)); assert.equal(m.ev.at(-1).data, 'ok'); }
});
test('narration', () => { trips.forEach(m => clean(m, 4)); talks.forEach(m => clean(m, 4)); ['none', 'omit', 'static', 'vrf'].forEach(f => clean(I.recurse(f), 3)); });
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), opened = [], put = (m, p) => seen.set(p.bytes.join(), p);
  for (const m of trips) for (const e of m.ev) for (const k of e.pkts || []) { put(m, P.onLink(k.make(false), e.from, e.to)); if ((k.form === 'esp' || k.form === 'greesp') && !k.frag) { const o = P.onLink(k.make(true), e.from, e.to); opened.push(o); assert.equal(o.bytes.length, Math.max(60, k.size + 14)); } }
  const ike = [], plain = [];
  for (const m of talks) for (const e of m.ev) if (e.msg) for (const side of m.nat && !e.drop ? [0, 1] : [0]) { ike.push(I.packet(e, side)); if (e.msg.sealed) { const o = I.packet(e, side, true); opened.push(o); assert.equal(o.bytes.length, ike.at(-1).bytes.length); } if (e.msg.body) plain.push(I.packet(e, side, false, true)); }
  const uniq = l => [...new Map(l.map(p => [p.bytes.join(), p])).values()], trip = [...seen.values()];
  T.wellFormed([...trip, ...opened, ...ike]);
  /* The list mixes many separate trips, so ESP sequence numbers start again and again. */
  const has = T.has(T.judge(trip, { allow: ['Wrong Sequence Number'] }));
  has(/next.hop mtu: 1346\b|MTU of next hop: 1346\b/i); has(/Fragment Offset: 1376\b/i); has(/SPI: 0x9b04e6d1/i); has(/Generic Routing Encapsulation/i); has(/MSS Value: 1360\b/i); has(/Code: 4\b/);
  /* The inner payloads once more without encryption, so that Wireshark can check their layout. */
  const say = T.has(T.judge([...uniq(ike), ...uniq(plain)], { allow: ['Wrong Sequence Number'] }));
  [/Initiator SPI: a1c35e07924db816/i, /Version: 2\.0/, /Exchange type.*\b34\b/i, /Exchange type.*\b35\b/i, /Notify Message Type.*\b14\b/i, /Notify Message Type.*\b17\b/i, /Notify Message Type.*\b24\b/i, /Notify Message Type.*\b38\b/i, /Notify Message Type.*\b16388\b/i, /Notify Message Type.*\b16389\b/i, /Key Length: 256\b/i, /r1\.example\.com/, /Starting Addr: 10\.1\.1\.0/i, /Ending Addr: 10\.2\.2\.255/i, /Authentication Method.*\b2\b/i, /SPI: 0?x?3f7a21c4/i, /NAT-keepalive/i, /Non-ESP Marker/i, /Transform ID.*\b20\b/i].forEach(r => say(r));
});
