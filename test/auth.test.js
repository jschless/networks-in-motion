const test = require('node:test'), assert = require('node:assert'), crypto = require('node:crypto');
const A = require('../src/js/auth.js'), T = require('./tshark.js');
const hex = b => Buffer.from(b).toString('hex');
test('MD5 and HMAC-MD5 agree with a known implementation', () => {
  for (let n = 0; n < 200; n++) { const b = [...crypto.randomBytes(n)], k = [...crypto.randomBytes(n % 90 + 1)]; assert.equal(hex(A.md5(b)), crypto.createHash('md5').update(Buffer.from(b)).digest('hex')); assert.equal(hex(A.hmac(k, b)), crypto.createHmac('md5', Buffer.from(k)).update(Buffer.from(b)).digest('hex')); }
});
test('RADIUS and EAPOL packets', { skip: T.missing }, () => {
  const up = { smac: '02:00:00:00:00:51', dmac: '02:00:00:00:00:99', src: '10.0.99.2', dst: '10.0.99.10' }, down = { smac: up.dmac, dmac: up.smac, src: up.dst, dst: up.src };
  const auth = Array.from({ length: 16 }, (_, i) => i * 7 + 3), secret = 'Radius4all', note = 'x';
  const id = { code: 2, id: 1, type: 1, data: A.text('alice') };
  const eapMsg = e => ({ type: 79, name: 'EAP-Message', bytes: A.eap(e), note });
  const all = [
    A.radius(up, { code: 1, id: 9, secret, auth, sport: 50000, attrs: [{ type: 1, name: 'User-Name', shown: 'alice', bytes: A.text('alice'), note }, { type: 2, name: 'User-Password', bytes: A.password('S3cret', secret, auth), note }, { type: 4, name: 'NAS-IP-Address', shown: '10.0.99.2', bytes: [10, 0, 99, 2], note }, eapMsg(id)] }),
    A.radius(down, { code: 2, id: 9, secret, reqAuth: auth, sport: 1812, dport: 50000, attrs: [{ type: 64, name: 'Tunnel-Type', shown: 'VLAN', bytes: [0, 0, 0, 13], note }, { type: 26, name: 'Cisco-AVPair', bytes: A.vendor(9, 1, A.text('ip:inacl#1=permit ip any any')), note }, eapMsg({ code: 3, id: 2 })] }),
    A.radius(down, { code: 43, id: 3, secret, sport: 50001, dport: 3799, attrs: [{ type: 31, name: 'Calling-Station-Id', bytes: A.text('02-00-00-00-00-0A'), note }] }),
    A.radius(up, { code: 4, id: 4, secret, sport: 50000, dport: 1813, attrs: [{ type: 40, name: 'Acct-Status-Type', shown: 'Start', bytes: A.int(1), note }] }),
    A.eapol({ smac: '02:00:00:00:00:0a' }, { type: 1 }), A.eapol({ smac: '02:00:00:00:00:0a' }, { e: id }), A.eapol({ smac: '02:00:00:00:00:51' }, { e: { code: 3, id: 2 } })];
  T.wellFormed(all);
  /* Newer Wireshark versions check a CoA-Request's Message-Authenticator with the authenticator from the packet.
     RFC 5176 and FreeRADIUS compute it with zeros, so that packet is checked by hand below. */
  const prefs = ['radius.shared_secret:' + secret], coa = all[2];
  const text = (T.judge(all.filter(p => p !== coa), { prefs: [...prefs, 'radius.validate_authenticator:TRUE'] }) + T.judge([coa], { prefs })).toLowerCase(), has = T.has(text);
  const c = coa.bytes.slice(42), zero = Array(16).fill(0), key = Buffer.from(secret);
  assert.equal(hex(c.slice(-16)), crypto.createHmac('md5', key).update(Buffer.from([...c.slice(0, 4), ...zero, ...c.slice(20, -16), ...zero])).digest('hex'));
  assert.equal(hex(c.slice(4, 20)), crypto.createHash('md5').update(Buffer.from([...c.slice(0, 4), ...zero, ...c.slice(20), ...key])).digest('hex'));
  has(/user-name.*alice/); has(/s3cret/); has(/coa-request/); has(/vlan/); has(/identity: alice/); has(/code: success/); has(/permit ip any any/);
  /* The answer's hash, checked against RFC 2865: MD5 over code, id, length, request authenticator, attributes, secret. */
  const b = all[1].bytes.slice(42), md = crypto.createHash('md5').update(Buffer.from([...b.slice(0, 4), ...auth, ...b.slice(20), ...A.text(secret)])).digest('hex');
  assert.equal(hex(b.slice(4, 20)), md);
});
