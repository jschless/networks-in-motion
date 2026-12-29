const test = require('node:test'), assert = require('node:assert');
const S = require('../src/js/bgpsess.js'), P = require('../src/js/bgpsess-packets.js'), T = require('./tshark.js');
const LOSS = ['near', 'far', 'acl', 'blip'].flatMap(fault => [180, 90, 9].flatMap(hold => [false, true].map(bfd => S.loss({ fault, hold, bfd })))), SET = ['def', 'mh2', 'mh255', 'sec'];
const TTL = [1, 2, 3].flatMap(dist => SET.flatMap(me => SET.map(peer => S.ttl({ dist, me, peer })))), t = (dist, me, peer = me) => S.ttl({ dist, me, peer });

test('a session comes up only when every check passes', () => {
  for (const f of S.FAULTS) {
    const m = S.up(f); assert.equal(m.works, f === 'none' || f === 'source1', f);
    m.ev.forEach(e => { assert.ok(!/undefined|NaN/.test(e.note + (e.label || ''))); assert.ok(e.note.split(/[.?] /).length <= 5, e.note); });
    const kinds = m.ev.map(e => e.kind); if (f !== 'as' && !m.works) assert.ok(!kinds.includes('open'), `${f} fails before BGP`);
    if (kinds.includes('update')) assert.ok(kinds.indexOf('update') > kinds.lastIndexOf('ka'));
  }
  const last = f => S.up(f).ev.at(-1).state;
  assert.deepEqual(last('as'), { R1: 'Idle', R2: 'Idle' }); assert.equal(last('refuse').R1, 'Active'); assert.deepEqual(last('pass'), { R1: 'Active', R2: 'Active' }); assert.equal(last('route').R1, 'Idle');
  assert.equal(S.up('none').hold, 90, 'the lower offer wins');
  assert.equal(S.up('source1').ev.find(e => e.kind === 'open').from, 'R2', 'only the side with the right source can open');
  assert.match(S.up('as').ev.find(e => e.kind === 'notif').log.R2, /2\/2 .* FDE9/);
  assert.ok(S.up('refuse').ev.every(e => !Object.keys(e.log).length)); assert.ok(S.up('pass').ev.some(e => e.log.R2));
});
test('states move only along RFC 4271', () => {
  const NEXT = { Idle: ['Connect', 'Active'], Connect: ['Active', 'OpenSent'], Active: ['Connect', 'OpenSent'], OpenSent: ['OpenConfirm', 'Idle'], OpenConfirm: ['Established', 'Idle'], Established: ['Idle'], 'no BGP': [] };
  for (const f of S.FAULTS) S.up(f).ev.reduce((a, b) => { for (const r of ['R1', 'R2']) assert.ok(a.state[r] === b.state[r] || NEXT[a.state[r]].includes(b.state[r]), `${f} ${r} ${a.state[r]} to ${b.state[r]}`); return b; });
});
test('the first detector wins', () => {
  const g = (fault, hold = 180, bfd = false) => S.loss({ fault, hold, bfd });
  assert.deepEqual(g('near').by.R1, ['port', 0]); assert.equal(g('near').out, 0);
  assert.deepEqual(g('far').by, { R1: ['hold', 160], R2: ['port', 0] }); assert.equal(g('far').out, 160); assert.equal(g('far', 90).out, 80); assert.equal(g('far', 9).out, 8);
  assert.equal(g('far', 180, true).how, 'bfd'); assert.ok(Math.abs(g('far', 180, true).out - 0.9) < 1e-9);
  assert.equal(g('acl', 180, true).how, 'hold'); assert.equal(g('acl').out, 0, 'data still flows');
  assert.equal(g('blip').how, null); assert.equal(g('blip').out, S.BLIP); assert.equal(g('blip', 9, true).how, 'bfd'); assert.equal(g('blip', 9).how, null);
  for (const m of LOSS) { m.notes.forEach(n => assert.ok(!/undefined|NaN|Infinity/.test(n.text))); assert.ok(m.expire >= m.hold * 2 / 3 && m.expire <= m.hold); assert.ok(m.notes.every((n, i) => !i || n.t > m.notes[i - 1].t)); }
});
test('TTL', () => {
  assert.equal(S.walk('M', 'R1', 255).arrives, 252); assert.equal(S.walk('R1', 'R4', 2).dead, 'R3'); assert.equal(S.walk('R1', 'R2', 1).arrives, 1);
  assert.ok(t(1, 'def').up); assert.ok(!t(2, 'def').up); assert.ok(t(2, 'mh2').up); assert.ok(!t(3, 'mh2').up); assert.ok(t(3, 'mh255').up);
  for (const d of [1, 2, 3]) { assert.ok(t(d, 'sec').up); assert.ok(t(d, 'mh255', 'sec').up); assert.ok(t(d, 'mh255').forged.ok); assert.equal(t(d, 'sec').R.R1.min, 255 - d); }
  assert.ok(!t(1, 'sec', 'def').up); assert.ok(!t(2, 'sec', 'mh2').up, 'both sides have to send 255');
  assert.ok(!t(1, 'sec').forged.ok); assert.ok(!t(2, 'sec').forged.ok); assert.ok(t(3, 'sec').forged.ok, 'one hop of slack');
  for (const m of TTL) for (const l of m.legs) assert.ok(!/undefined|NaN/.test(l.note + l.end));
});
test('packets', { skip: T.missing }, () => {
  const groups = S.FAULTS.map(f => P.up(S.up(f)).filter(Boolean)), rest = [];
  LOSS.filter(m => m.fault === 'far' && m.hold === 180 && !m.bfd).forEach(m => { m.kas.forEach((k, i) => k.from.forEach(r => rest.push(P.keepalive(r, i, k.lost ? 1 : i)))); rest.push(P.expired('R1', m.kas.length, 1), P.bfd('R1'), P.bfd('R2')); ['', 'R2', 'R3'].forEach((l, i) => rest.push(P.data(l, i + 1))); });
  const hops = new Map(); TTL.forEach(m => m.legs.forEach(l => l.hops.forEach((h, i) => { const p = P.hop(m, l, i); hops.set(p.bytes.join(), p); })));
  const all = [...groups.flat(), ...rest, ...hops.values()]; T.wellFormed(all);
  /* Each ladder is judged as its own capture. Repeated SYNs in a ladder are meant, so Wireshark may call them retransmissions. A reset is what two of the faults are about. */
  const text = [...groups, rest].map(g => T.judge(g, { allow: ['Connection reset'] })).join('\n') + [...hops.values()].map(p => T.judge([p])).join('\n'), has = T.has(text);
  for (const r of [/My AS: 65001\b/i, /Hold time: 180\b/i, /Hold time: 90\b/i, /Bad Peer AS/i, /Hold Timer Expired/i, /10\.255\.0\.1\b/, /MD5 signature/i, /Time to live: 1\b/i, /Time to live: 252\b/i, /Type: 11\b/, /3784/, /Local preference: 100\b|LOCAL_PREF: 100\b/i]) has(r);
  /* RFC 2385: sender and receiver get the same digest only with the same password. */
  const h = { smac: '02:00:00:00:12:01', dmac: '02:00:00:00:12:02', src: '10.0.12.1', dst: '10.0.12.2', ttl: 1 }, dig = key => P.md5syn(h, { sport: 50001, seq: 1, key }).bytes.slice(-18, -2).join();
  assert.equal(dig('a'), dig('a')); assert.notEqual(dig('a'), dig('b'));
  const key = 'Example-key-1', b = P.md5syn(h, { sport: 50001, seq: 1, key }).bytes, head = b.slice(34, 54); head[16] = head[17] = 0;
  assert.deepEqual(b.slice(-18, -2), [...require('node:crypto').createHash('md5').update(Buffer.from([...b.slice(26, 34), 0, 6, 0, 44, ...head, ...Buffer.from(key)])).digest()]);
});
