const test = require('node:test'), assert = require('node:assert'), crypto = require('node:crypto');
const M = require('../src/js/dot1x.js'), P = require('../src/js/dot1x-packets.js'), T = require('./tshark.js');
const cross = o => Object.entries(o).reduce((l, [k, vs]) => l.flatMap(x => vs.map(v => ({ ...x, [k]: v }))), [{}]);
const joins = cross({ dev: ['tls', 'peap', 'mab'], fault: ['none', 'cert', 'reject', 'dead', 'secret'] }).map(M.join);
const hosts = cross({ set: ['phone', 'hub', 'all'], mode: ['single', 'domain', 'auth', 'multi'], open: ['closed', 'low', 'monitor'], b: ['unknown', 'colleague'], viol: ['shut', 'restrict'] }).map(M.hosts);
const waits = cross({ dev: ['pc', 'keep', 'quiet'], tx: [5, 10, 30], reauth: [1, 2], start: ['dot1x', 'mab', 'low'] }).map(M.wait);
const clean = s => { assert.ok(!/undefined|NaN|null/.test(s), s); assert.ok(s.split(/[.?] /).length <= 4, s); };
const host = x => M.hosts({ set: 'all', mode: 'auth', open: 'closed', b: 'unknown', viol: 'shut', ...x }), last = (m, d) => m.at(d, m.end).access;

test('the default timers', () => { assert.equal(M.eapGiveUp(), 90); assert.equal(M.radiusGiveUp, 20); });
test('joining: who gets in, and where', () => {
  for (const m of joins) {
    const { dev, fault } = m.o, e = m.end.s, want = fault === 'dead' || fault === 'secret' ? 40 : fault === 'reject' || (fault === 'cert' && dev !== 'mab') ? null : dev === 'mab' ? 30 : 10;
    assert.equal(e.vlan, want); assert.equal(e.port, want ? 'open' : 'blocked');
    m.ev.forEach((x, i) => { clean(x.note); if (i) assert.ok(x.t >= m.ev[i - 1].t); if (i < m.ev.length - 1) assert.equal(x.s.port, 'blocked', 'nothing opens before the end'); });
    /* The switch only copies: every EAP message it carries on one side appears unchanged on the other. */
    const eap = x => x.pkt?.eap && JSON.stringify(x.pkt.eap);
    m.ev.filter(x => x.from === 'AS' && x.pkt.eap).forEach(x => assert.ok(m.ev.some(y => y.from === 'SW1' && y.to === m.D && eap(y) === eap(x))));
    m.ev.filter(x => x.to === 'AS' && x.pkt.eap).forEach(x => assert.ok(m.ev.some(y => y.from === m.D && eap(y) === eap(x))));
  }
  assert.equal(M.join({ dev: 'tls', fault: 'secret' }).ev.filter(x => x.drop).length, 4);
});
test('host modes', () => {
  assert.deepEqual(['PH', 'A', 'B'].map(d => last(host({}), d)), ['all', 'all', 'none']);
  assert.deepEqual(['PH', 'A', 'B'].map(d => last(host({ mode: 'multi' }), d)), ['all', 'all', 'all']);
  assert.deepEqual(['PH', 'A', 'B'].map(d => last(host({ mode: 'domain' }), d)), ['none', 'none', 'none']);
  assert.deepEqual(['PH', 'A', 'B'].map(d => last(host({ mode: 'domain', viol: 'restrict' }), d)), ['all', 'all', 'none']);
  assert.deepEqual(['PH', 'A'].map(d => last(host({ mode: 'domain', set: 'phone' }), d)), ['all', 'all']);
  assert.equal(host({ mode: 'single', set: 'phone' }).portAt(99), 'down');
  assert.equal(host({ mode: 'single', set: 'phone', open: 'monitor' }).portAt(99), 'down', 'open access doesn’t lift the host mode');
  assert.equal(host({ b: 'colleague' }).at('B', 99).status, 'VLAN conflict');
  assert.equal(last(host({ open: 'monitor' }), 'B'), 'all'); assert.equal(last(host({ open: 'low' }), 'B'), 'acl');
  for (const m of hosts) { m.notes.forEach(n => clean(n.text)); if (m.o.mode === 'auth') assert.notEqual(m.portAt(99), 'down'); if (m.portAt(99) === 'down') m.list.forEach(d => assert.equal(last(m, d), 'none')); }
});
test('timers and DHCP', () => {
  const w = x => M.wait({ dev: 'pc', tx: 30, reauth: 2, start: 'dot1x', ...x });
  assert.deepEqual(M.discovers('keep', 200), [0, 4, 12, 28, 60, 124, 188]); assert.deepEqual(M.discovers('pc', 370), [0, 4, 12, 28, 360, 364]);
  assert.equal(w({}).first, 90); assert.equal(w({}).address, 364); assert.equal(w({ dev: 'keep' }).address, 188);
  assert.equal(w({ tx: 5, reauth: 1 }).address, 28); assert.equal(w({ start: 'mab' }).address, 4); assert.ok(w({ start: 'low' }).address < 1);
  for (const m of waits) { m.notes.forEach(n => clean(n.text)); assert.equal(m.address === Infinity, m.o.dev === 'quiet' && m.o.start !== 'low'); if (!m.early && m.o.dev !== 'quiet' && m.address < Infinity) assert.ok(m.address > m.accept && m.accept > m.first); }
});
test('packets', { skip: T.missing }, () => {
  const good = new Map(), typo = new Map(), put = (p, bad) => (bad ? typo : good).set(p.bytes.join(), p);
  for (const m of joins) m.ev.forEach((x, k) => x.pkt && put(P.join(m, k), x.pkt.rad && m.o.fault === 'secret'));
  for (const m of hosts) m.auths.forEach(a => { put(P.check(a, false)); put(P.check(a, true)); });
  for (const m of waits) m.log.filter(x => x.kind !== 'frame').forEach(x => put(P.timed(m, x)));
  const all = [...good.values()], pref = s => ({ prefs: ['radius.shared_secret:' + s] });
  T.wellFormed([...all, ...typo.values()]); T.judge([...typo.values()], pref(P.TYPO));
  const text = T.judge(all, pref(P.SECRET)), has = T.has(text);
  has(/identity: host\/pc7\.example\.com/i); has(/identity: alice/i); has(/type: 13 /i); has(/type: 25 /i); has(/radius\.example\.com/); has(/pc7\.example\.com/); has(/unknown ca/i);
  has(/service-type.*(call-check|10)/i); has(/calling-station-id.*02-00-00-00-00-0a/i); has(/tunnel-private-group-id.*30/i); has(/device-traffic-class=voice/); has(/#ACSACL#-IP-PERMIT_ALL/); has(/type: 1 \(start\)|type: start \(1\)/i); has(/02000000000a/);
  /* Message-Authenticator and Response Authenticator, computed again from the RFCs. */
  const m = joins.find(x => x.o.dev === 'tls' && x.o.fault === 'none'), acc = P.join(m, m.ev.findIndex(x => x.pkt?.rad === 2)).bytes.slice(42), auth = crypto.createHash('md5').update(`request 24 ${P.MAC.dev}`).digest();
  const md = crypto.createHash('md5').update(Buffer.from([...acc.slice(0, 4), ...auth, ...acc.slice(20)])).update(P.SECRET).digest('hex'); assert.equal(Buffer.from(acc.slice(4, 20)).toString('hex'), md);
  const zero = [...acc.slice(0, 4), ...auth, ...acc.slice(20, -16), ...Array(16).fill(0)]; assert.equal(Buffer.from(acc.slice(-16)).toString('hex'), crypto.createHmac('md5', P.SECRET).update(Buffer.from(zero)).digest('hex'));
});
