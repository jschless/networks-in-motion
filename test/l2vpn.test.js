const test = require('node:test'), assert = require('node:assert');
const L = require('../src/js/l2vpn.js'), P = require('../src/js/l2vpn-packets.js'), T = require('./tshark.js');
const pws = ['none', 'id', 'mtu', 'type', 'cw'].flatMap(fault => ['none', 'one', 'two'].map(tags => L.pw({ fault, tags })));
const lans = ['none', 'tree', 'pw', 'split', 'stp', 'loop'].flatMap(what => ['A', 'B'].map(from => L.lan({ what, from })));
const cuts = ['ac', 'core', 'label'].flatMap(fault => ['static', 'ospf', 'bfd'].flatMap(cust => ['off', 'on'].map(pass => L.cut({ fault, cust, pass }))));
const pw = (fault, tags = 'none') => pws.find(m => m.s.fault === fault && m.s.tags === tags), lan = (what, from) => lans.find(m => m.s.what === what && m.s.from === from), cut = (fault, cust, pass = 'off') => cuts.find(m => m.s.fault === fault && m.s.cust === cust && m.s.pass === pass);

test('a pseudowire needs the same ID, type and MTU, and negotiates the control word', () => {
  assert.ok(pw('none').up && pw('none').cw); for (const f of ['id', 'mtu', 'type']) assert.ok(!pw(f).up);
  const c = pw('cw'); assert.ok(c.up); assert.ok(!c.cw); assert.deepEqual(c.ev.filter(e => e.sig && e.sig.kind !== 'hello').map(e => `${e.from} ${e.sig.kind}${e.sig.kind === 'map' ? e.sig.m.cw : ''}`), ['PE1 map1', 'PE2 map0', 'PE1 withdraw', 'PE2 release', 'PE1 map0']);
  assert.equal(c.ev.at(-1).st.got.PE2.cw, 0);
  for (const f of ['id', 'type']) assert.equal(pw(f).reason, 'unknown'); assert.equal(pw('mtu').reason, 'mtu');
  for (const m of pws) for (const e of m.ev) assert.ok(!e.data || m.up || e.drop, 'nothing crosses a pseudowire that is down');
});
test('sizes: what the core has to carry for a 1500-byte customer packet', () => {
  assert.equal(L.need(1500, 0, true), 1526); assert.equal(L.need(1500, 1, true), 1530); assert.equal(L.need(1500, 2, true), 1534); assert.equal(L.need(1500, 0, false), 1522);
  for (const tags of ['none', 'one', 'two']) { const a = P.hop({ k: 'ping', at: 'ac1', tags }), b = P.hop({ k: 'ping', at: 'core1', tags, cw: true }), ipLen = 20 + 8 + 32, n = L.TAGS[tags].length; assert.equal(a.bytes.length, 14 + 4 * n + ipLen); assert.equal(b.bytes.length - 14, L.need(ipLen, n, true)); }
});
test('the customer’s frame comes out exactly as it went in', () => {
  for (const tags of ['none', 'one', 'two']) for (const k of ['req', 'rep', 'ping', 'reply']) for (const cw of [true, false]) {
    const a = P.hop({ k, at: 'ac1', tags }).bytes, b = P.hop({ k, at: 'ac2', tags }).bytes; assert.deepEqual(a, b);
    const east = k === 'req' || k === 'ping';
    for (const at of ['core1', 'core2']) { const two = east === (at === 'core1'), c = P.hop({ k, at, tags, cw }).bytes, head = 14 + (two ? 8 : 4); if (cw) assert.deepEqual(c.slice(head, head + 4), [0, 0, 0, 0]); assert.deepEqual(c.slice(head + (cw ? 4 : 0)), a); const vc = east ? 450 : 150, v = c.slice(head - 4, head - 1); assert.deepEqual(v, [vc >> 12, (vc >> 4) & 255, ((vc & 15) << 4) | 1]); }
  }
});
test('the offer, byte by byte', () => {
  const m = pw('none').ev.filter(e => e.sig?.kind === 'map')[0].sig, b = P.sig(m).bytes.slice(14 + 20 + 20), hex = b.map(x => x.toString(16).padStart(2, '0')).join('');
  assert.equal(hex, '00010036' + '0aff0001' + '0000' + '0400002c' + '0000012c' + '01000014' + '80' + '8005' + '0c' + '00000000' + '00000064' + '010405dc' + '0c040302' + '02000004' + '00000096' + '896a0004' + '00000000');
});
test('one LAN from three pseudowires', () => {
  for (const from of ['A', 'B']) { const m = lan('none', from); assert.ok(m.ok && !m.storm); const ask = m.steps.filter(x => x.kind === 'ask'); assert.equal(ask.flatMap(x => x.wave).filter(w => w.from.startsWith('PE') && w.to.startsWith('PE')).length, 2); assert.ok(m.steps.filter(x => x.kind === 'ping').every(x => x.wave.length === 1)); assert.equal(m.steps.at(-1).moved, 0); }
  assert.ok(lan('pw', 'A').ok); assert.ok(!lan('pw', 'B').ok); assert.ok(lan('tree', 'A').ok); assert.ok(!lan('tree', 'B').ok); assert.equal(lan('tree', 'B').steps.at(-1).got.A, 1, 'the root hears a leaf');
  for (const what of ['split', 'loop']) for (const from of ['A', 'B']) { const m = lan(what, from); assert.ok(m.storm); assert.ok(m.steps.at(-1).moved > 0); assert.ok(m.steps.at(-1).got[from] > 0, 'the question comes back'); }
  assert.ok(lan('stp', 'B').ok);
  for (const m of lans) for (const x of m.steps) { assert.ok(x.note && !/undefined|NaN|  /.test(x.note)); for (const w of x.wave) assert.ok(m.ports[w.from].includes(w.to)); }
});
test('who notices a failure, and when', () => {
  assert.equal(cut('ac', 'static').lost, Infinity); assert.equal(cut('ac', 'ospf').lost, 40); assert.equal(cut('ac', 'bfd').lost, 0.9);
  for (const c of ['static', 'ospf', 'bfd']) { assert.ok(cut('ac', c, 'on').lost < 1); assert.ok(cut('core', c, 'on').lost < 1); assert.equal(cut('label', c, 'on').lost, cut('label', c).lost, 'passing on faults is no help if nobody sees one'); assert.ok(cut('label', c).steps.every(x => x.pw1 === 'up' && x.pw2 === 'up')); }
  assert.equal(cut('label', 'ospf').lost, 45); assert.equal(cut('label', 'bfd').lost, 1.2);
  for (const m of cuts) { let t = -1; for (const x of m.steps) { assert.ok(!/undefined|NaN|Infinity/.test(x.note)); assert.ok((x.t ?? 0) >= t); t = x.t ?? 0; } }
  for (const m of pws) for (const e of m.ev) assert.ok(e.note && !/undefined|NaN/.test(e.note));
});
test('packets', { skip: T.missing }, () => {
  const all = [], seen = new Set(), put = p => { const k = p.bytes.join(); if (!seen.has(k)) { seen.add(k); all.push(p); } return p; };
  pws.filter(m => m.s.tags === 'none').forEach((m, i) => { const s = m.ev.filter(e => e.sig).map(e => e.sig); s.forEach((x, j) => put(P.sig(x, s.slice(0, j), i))); });
  put(P.sig({ kind: 'notify', from: 'PE2', code: 6, m: { id: 100, type: 5, cw: 1 } }, [], 9));
  put(P.bfd({ from: 'R2', state: 'Down' })); put(P.bfd({ from: 'R1', state: 'Up' })); put(P.hello([])); put(P.hello(['10.20.255.1']));
  /* Behind the labels, Wireshark has to guess whether a control word is there. It can only tell for broadcasts, so the other frames are checked against the customer’s own bytes above. */
  for (const [k, at] of [['ping', 'ac1'], ['ping', 'ac2'], ['reply', 'ac1'], ['reply', 'ac2']]) put(P.hop({ k, at, lan: true }));
  for (const tags of ['none', 'one', 'two']) for (const k of ['req', 'rep', 'ping', 'reply']) for (const at of ['ac1', 'core1', 'core2']) for (const cw of [true, false]) if (at === 'ac1' || (cw && k === 'req')) put(P.hop({ k, at, tags, cw }));
  for (const m of lans) for (const x of m.steps) for (const w of x.wave) if (x.kind === 'ask' || (x.kind !== 'end' && !(w.from in L.SITE && w.to in L.SITE))) put(P.copy(w, x.kind));
  /* Wireshark 4 warns about every targeted Hello that doesn’t ask for GTSM, the TTL check. GTSM is for directly connected neighbors. */
  T.wellFormed(all); const text = T.judge(all, { allow: ['GTSM is not supported by the source'] }), has = T.has(text);
has(/targeted/i); has(/Hold Time: 90\b/i); has(/Transport Address: 10\.255\.0\.4\b/i);
  has(/FEC Element Type: .*128\b/i); has(/PW ID: 100\b/i); has(/PW ID: 200\b/i); has(/PW Type: .*0x0*5\b/i); has(/PW Type: .*0x0*4\b/i); has(/MTU:? 1500\b/i); has(/MTU:? 9000\b/i);
  has(/Generic Label: .*\b(0x)?0*(150|96)\b/i); has(/0x0*25\b|\b37\b/i); has(/PW Status: 0x0*6\b/i); has(/Control Word/i);
  has(/MPLS Label: .*\b450\b/i); has(/MPLS Label: .*\b204\b/i); has(/ID: 3100\b/); has(/ID: 110\b/); has(/Sender IP address: 10\.20\.0\.1\b/i); has(/Detect Time Multiplier: 3\b/i); has(/Active Neighbor: 10\.20\.255\.1\b/i);
  assert.equal(P.vcOf('PE3', 'PE1'), 351);
});
