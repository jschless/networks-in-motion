const test = require('node:test'), assert = require('node:assert');
const F = require('../src/js/firewall.js'), P = require('../src/js/firewall-packets.js'), T = require('./tshark.js');
const SIDES = ['A', 'B', 'W', 'ISP'], subsets = SIDES.reduce((l, x) => l.concat(l.map(y => [...y, x])), [[]]);
const Z = []; for (const who in F.FLOWS) for (const policy of F.POLICIES) for (const proto of ['tcp', 'udp']) for (const unzoned of who === 'self' ? [[]] : subsets) Z.push(F.zones({ who, policy, proto, unzoned }));
const Q = []; for (const event of ['open', 'idle', 'keep', 'fail']) for (const back of ['same', 'other']) for (const pair of ['alone', 'cluster']) Q.push(F.paths({ event, back, pair }));
const z = (who, policy, x = {}) => F.zones({ who, policy, proto: 'tcp', unzoned: [], ...x }), pk = m => m.steps.filter(e => e.kind === 'packet'), by = m => pk(m).map(e => e.v.by);

test('default deny between zones, allow within a zone and to the self zone', () => {
  for (const proto of ['tcp', 'udp']) {
    for (const who of ['as', 'aw', 'sw', 'sa', 'wa']) { const m = z(who, 'none', { proto }); assert.ok(!m.works); assert.ok(pk(m).every(e => e.v.by === 'nopair' && !e.now.session)); }
    assert.ok(by(z('ab', 'none', { proto })).every(x => x === 'same')); assert.ok(by(z('self', 'none', { proto })).every(x => x === 'self'));
    assert.ok(z('ab', 'none', { proto }).works && z('self', 'none', { proto }).works);
  }
});
test('inspect creates one session, and only its first packet asks the policy', () => {
  for (const who in F.FLOWS) for (const proto of ['tcp', 'udp']) {
    const m = z(who, 'inspect', { proto }), l = pk(m).filter(e => !e.p.stray); assert.ok(m.works);
    assert.equal(l[0].v.by, 'new'); assert.ok(l.slice(1).every(e => e.v.by === 'session')); assert.equal(m.steps.find(e => e.kind === 'wait').now.session, null, 'removed at the end');
  }
  const m = z('as', 'inspect'); assert.deepEqual(pk(m).slice(0, 6).map(e => e.now.session.state), ['opening', 'opening', 'open', 'closing', 'closing', 'closing']);
  assert.deepEqual([pk(m)[5].now.session.sent, pk(m)[5].now.session.got], [44 + 40 * 3, 44 + 40]);
});
test('pass needs a rule for the way back, and then lets a stranger in', () => {
  for (const who of ['as', 'aw', 'sw', 'sa', 'wa', 'ab']) { const m = z(who, 'pass'); assert.ok(!m.works); assert.ok(m.reached); assert.ok(pk(m).every(e => !e.now.session)); assert.ok(z(who, 'both').works); }
  assert.ok(z('self', 'pass').works, 'no pair names self to outside');
  const stray = m => pk(m).find(e => e.p.stray);
  assert.equal(stray(z('as', 'inspect')).v.by, 'nopair'); assert.ok(stray(z('as', 'both')).v.ok); assert.equal(stray(z('sw', 'inspect')).v.by, 'notsyn'); assert.ok(stray(z('sw', 'both')).v.ok);
});
test('an interface without a zone', () => {
  for (const policy of F.POLICIES) for (const proto of ['tcp', 'udp']) {
    for (const u of [['A'], ['ISP']]) assert.ok(by(z('as', policy, { proto, unzoned: u })).every(x => x === 'mixed'));
    const m = z('as', policy, { proto, unzoned: ['A', 'ISP'] }); assert.ok(m.works); assert.ok(by(m).every(x => x === 'nozones')); assert.ok(pk(m).at(-1).p.stray && pk(m).at(-1).v.ok);
  }
});
test('two firewalls: split paths need a cluster', () => {
  for (const m of Q) {
    assert.equal(m.up, m.cluster || !m.asym);
    if (!m.up) { assert.ok(m.steps.filter(e => e.kind === 'packet' && !e.ok).every(e => e.owner === 'FW2' && e.p.what === 'SYN-ACK')); assert.equal(m.state('A', m.end), 'gave up'); continue; }
    const data = m.steps.filter(e => e.p?.what === 'data'), end = k => m.state(k, m.end);
    if (m.o.event === 'idle') { assert.ok(data.every(e => !e.ok)); assert.equal(end('S'), 'open', 'S still believes'); assert.equal(end('FW1'), null); if (m.cluster) assert.equal(end('FW2'), null); }
    if (m.o.event === 'keep' || m.o.event === 'open') assert.ok(data.every(e => e.ok) && end('A') === 'open');
    if (m.o.event === 'fail') { assert.equal(data.every(e => e.ok), m.cluster); assert.ok(data.every(e => e.owner === 'FW2')); }
    m.steps.filter(e => e.idle).forEach(e => assert.ok(e.idle[1] <= F.IDLE));
  }
});
test('every run: events in order, narration is clean and short', () => {
  for (const m of [...Z, ...Q]) { let t = 0; for (const e of m.steps) {
    assert.ok(Math.abs(e.a - t) < 1e-9 && e.at >= e.a && e.b > e.at); t = e.b;
    for (const s of [e.say, e.why].filter(Boolean)) { assert.ok(!/undefined|NaN|null/.test(s), s); assert.ok(s.split(/[.?] /).length <= 4, s); }
    assert.ok(e.kind !== 'packet' || e.say && e.why);
  } assert.ok(Math.abs(t - m.end) < 1e-9); }
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const m of Z) for (const e of pk(m)) for (let j = 0; j < P.path(e.p).length - 1; j++) put(P.zoned(e.p, j));
  for (const m of Q) for (const e of pk(m)) for (const l of P.legs(e)) put(P.pathed(e, l.i));
  const all = [...seen.values()]; T.wellFormed(all);
  const text = T.judge(all), has = T.has(text);
  has(/Source Port: 443\b/); has(/Destination Port: 443\b/); has(/Destination Port: 22\b/); has(/Flags: 0x002/); has(/Flags: 0x012/); has(/Flags: 0x011/); has(/Flags: 0x018/); has(/Time to Live: 63/i); has(/Time to Live: 62/i); has(/Time to Live: 61/i);
  has(/Mode: client \(3\)/i); has(/Mode: server \(4\)/i); has(/Reference ID: 192\.0\.2\.123/i); has(/Maximum segment size: 1460/i);
  /* The TTL drops once per device, also when a cluster hands the packet over. */
  for (const m of Q) for (const e of pk(m).filter(x => x.ok)) { const l = P.legs(e).at(-1), p = P.pathed(e, l.i); assert.equal(p.bytes[22], 61); }
});
