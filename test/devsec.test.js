const test = require('node:test'), assert = require('node:assert'), crypto = require('node:crypto');
const D = require('../src/js/devsec.js'), P = require('../src/js/devsec-packets.js'), K = require('../src/js/devsec-keys.js'), T = require('./tshark.js');
const kinds = m => m.ev.map(e => e.kind), clean = s => { assert.ok(s && !/undefined|NaN|\[object|  |—/.test(s), s); };

test('token bucket: the burst passes at once, then one packet per token, and never more than rate × time + burst', () => {
  const b = new D.Bucket(10, 5); let n = 0;
  for (let i = 0; i < 20; i++) if (b.take(0)) n++;
  assert.equal(n, 5); assert.ok(!b.take(0.05)); assert.ok(b.take(0.1)); assert.ok(!b.take(0.11)); assert.equal(b.level(100), 5, 'it never holds more than the burst');
  for (const [rate, burst] of [[2, 2], [100, 50], [333, 7]]) { const x = new D.Bucket(rate, burst); let k = 0; for (let i = 0; i <= 50000; i++) if (x.take(i / 5000)) k++; assert.ok(Math.abs(k - (burst + rate * 10)) <= 1, `${rate} ${burst} ${k}`); }
  const slow = new D.Bucket(10, 5); let ok = 0; for (let i = 0; i < 100; i++) if (slow.take(i / 9)) ok++; assert.equal(ok, 100, 'below the rate nothing is lost');
});
test('no policy: a flood to the CPU fills the queue and takes OSPF and SSH with it, and transit does neither', () => {
  for (const flood of ['ping', 'ttl']) for (const policy of ['none', 'count']) { const m = D.cpu({ policy, flood }); assert.equal(m.load(60), 100); assert.ok(kinds(m).includes('down')); assert.equal(m.session(60).word, 'frozen'); assert.equal(m.at(D.END).state, 'Full', 'it recovers'); }
  for (const policy of Object.keys(D.POLICY)) assert.ok(D.cpu({ policy, flood: 'transit' }).load(60) < 10);
  let down = 0; for (let seed = 1; seed <= 40; seed++) if (kinds(D.cpu({ policy: 'none', flood: 'ping', seed })).includes('down')) down++; assert.equal(down, 37, 'the number that the page gives');
});
test('sensible rates: each class is limited and OSPF never drops', () => {
  for (const flood of ['none', 'ping', 'ttl', 'transit']) { const m = D.cpu({ policy: 'good', flood }); assert.deepEqual(kinds(m), ['change', 'synced']); assert.ok(m.load(60) < 25); assert.equal(m.session(60).word, 'responsive'); }
  const m = D.cpu({ policy: 'good', flood: 'ping' }); assert.equal(m.rate(60, 'icmp').pass, 100); assert.equal(m.rate(60, 'icmp').over, 19900); assert.equal(m.at(60).n.routing.over, 0);
});
test('routing rate too low: fine until the network changes, then OSPF fails with an idle CPU', () => {
  const m = D.cpu({ policy: 'low', flood: 'none' }), down = m.ev.find(e => e.kind === 'down');
  assert.ok(m.at(D.CHANGE).n.routing.over === 0); assert.ok(down.t > D.CHANGE); assert.ok(m.load(down.t) < 10);
  assert.ok(!kinds(D.cpu({ policy: 'low', flood: 'none', rates: { routing: 64 } })).includes('down'), 'raising the rate cures it');
});
test('OSPF forgotten: the dead timer ends it 40 seconds after the last Hello, with or without a flood', () => {
  for (const flood of ['none', 'ping']) { const m = D.cpu({ policy: 'forgot', flood }), down = m.ev.find(e => e.kind === 'down'); assert.ok(Math.abs(down.t - 43.27) < 0.02); assert.ok(!kinds(m).includes('loading')); }
});
test('packets are conserved, and every sentence is clean', () => {
  for (const policy of Object.keys(D.POLICY)) for (const flood of ['none', 'ping', 'ttl', 'transit']) {
    const m = D.cpu({ policy, flood }), n = m.at(D.END).n, all = Object.values(n);
    assert.equal(all.reduce((s, c) => s + c.off - (m.P && !m.P.count ? c.over : 0) - c.tail, 0), m.at(D.END).busy + m.at(D.END).q, 'offered minus dropped is served plus queued');
    for (const x of m.samples) { assert.ok(x.q <= D.QUEUE); if (m.P) for (const c of D.CLASSES) assert.ok(x.level[c] >= -1e-9 && x.level[c] <= m.rates[c][1] + 1e-9); }
    for (let t = 0; t <= D.END; t += 0.5) clean(D.story(m, t));
  }
});

const all = []; for (const from of ['admin', 'user', 'mgmt']) for (const app of ['ssh', 'telnet']) for (const acl of ['none', 'in', 'vrf']) for (const input of ['ssh', 'both']) for (const copp of ['off', 'on']) for (const key of ['known', 'first', 'changed']) all.push(D.login({ from, app, acl, input, copp, key }));
test('gates: who gets a prompt, and what the others see', () => {
  for (const m of all) {
    const { from, app, acl, input, copp, key } = m.o, want = copp === 'on' && from === 'user' ? ['timeout', 'copp'] : app === 'telnet' && input === 'ssh' ? ['refused', 'port'] : (acl !== 'none' && from === 'user') || (acl === 'in' && from === 'mgmt') ? ['refused', 'acl'] : app === 'telnet' ? ['telnet', 'login'] : key === 'changed' ? ['changed', 'key'] : ['prompt', 'login'];
    assert.deepEqual([m.outcome, m.gate], want, JSON.stringify(m.o)); m.ev.forEach(e => { clean(e.note); assert.ok(D.GATES.includes(e.gate)); });
    if (m.outcome === 'timeout') assert.ok(m.ev.every(e => e.from !== 'R1'), 'silence'); if (m.outcome === 'refused') assert.deepEqual(m.ev.map(e => e.pkt.tcp), ['SYN', 'RST']);
    if (m.outcome === 'changed') assert.ok(!m.ev.some(e => e.pkt?.ssh === 'secret'), 'no password leaves the client');
  }
});
test('the SSH exchange is genuine: both signatures cover the messages on the page', () => {
  /* The shared secret of a throwaway exchange that was made for this figure. */
  const secret = P.hex('39d850bc40c3b803b47a4dccad279570f8d4276651ccafcf0955705a50c58d63'), str = s => P.str([...Buffer.from(s)]);
  for (const k of ['old', 'new']) {
    const hash = crypto.createHash('sha256').update(Buffer.from([...str(P.VC), ...str(P.VS), ...P.str(P.kexinit('C')), ...P.str(P.kexinit('S')), ...P.str(P.hostKey(k)), ...P.str(P.hex(K.qc)), ...P.str(P.hex(K.qs)), ...P.mpint(secret)])).digest();
    const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'RSA', e: 'AQAB', n: Buffer.from(K.host[k].n, 'hex').toString('base64url') } });
    assert.ok(crypto.verify('sha512', hash, key, Buffer.from(K.host[k].sig, 'hex')), k);
    assert.equal(K.host[k].fp, 'SHA256:' + crypto.createHash('sha256').update(Buffer.from(P.hostKey(k))).digest('base64').replace(/=+$/, ''));
  }
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const kind of ['hello', 'lsu', 'ssh', 'ping', 'ttl', 'transit']) { const p = P.cpu(kind); assert.equal(p.bytes.length, D.SIZE[kind], kind); put(p); }
  T.wellFormed([...seen.values()]); const first = T.judge([...seen.values()]);
  /* Each different login is a capture of its own, because they all use the same ports. */
  const captures = new Map(); let text = first;
  for (const m of all) { const list = m.ev.flatMap((e, i) => (e.pkt ? [P.login(m, i)] : [])); captures.set(list.map(p => p.bytes.join()).join('|'), list); }
  for (const list of captures.values()) { T.wellFormed(list); text += T.judge(list, { allow: ['Connection reset (RST)'] /* the refusal is the point */ }); }
  const has = T.has(text);
  has(/ssh-2\.0-cisco-1\.25/i); has(/ssh-2\.0-openssh_9\.6/i); has(/curve25519-sha256/i); has(/rsa-sha2-512/i); has(/key exchange init/i); has(/new keys/i); has(/destination port: 23\b/i); has(/time to live: 1\b/i); has(/password: /i); has(/hello interval \[sec\]: 10\b/i);
});
