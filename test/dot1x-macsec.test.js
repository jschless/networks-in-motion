const test = require('node:test'), assert = require('node:assert'), crypto = require('node:crypto');
const C = require('../src/js/dot1x-macsec-crypto.js'), M = require('../src/js/dot1x-macsec.js'), P = require('../src/js/dot1x-macsec-packets.js'), T = require('./tshark.js');
const all = []; for (const fault in M.NEEDS) for (const pair of M.NEEDS[fault]) for (const policy of ['must', 'should']) all.push(M.run({ pair, fault, policy }));
const run = (fault, policy = 'must', pair = 'sw') => all.find(m => m.o.fault === fault && m.o.policy === policy && m.o.pair === pair), B = b => Buffer.from(b), same = (a, b) => assert.equal(M.hex([...a]), M.hex([...b]));
const step = (m, kind) => m.steps.find(s => s.kind === kind), build = (m, kind) => P.build(m.F, step(m, kind).pkt);
/* CMAC by hand from Node's AES, so that the check doesn't use our own AES. */
const ecb = (k, b) => { const c = crypto.createCipheriv('aes-128-ecb', B(k), null).setAutoPadding(false); return [...c.update(B(b)), ...c.final()]; };
const open = (sak, f) => { const d = crypto.createDecipheriv('aes-128-gcm', B(sak), B([...f.slice(20, 28), ...f.slice(16, 20)])); d.setAAD(B(f.slice(0, 28))); d.setAuthTag(B(f.slice(-16))); return [...d.update(B(f.slice(28, -16))), ...d.final()]; };

test('CMAC, RFC 4493', () => {
  const k = M.bytes('2b7e151628aed2a6abf7158809cf4f3c'), m = M.bytes('6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e5130c81c46a35ce411e5fbc1191a0a52eff69f2445df4f9b17ad2b417be66c3710');
  same(C.cmac(k, []), M.bytes('bb1d6929e95937287fa37d129b756746')); same(C.cmac(k, m.slice(0, 16)), M.bytes('070a16b46b4d4144f79bdd9dd04a287c')); same(C.cmac(k, m.slice(0, 40)), M.bytes('dfa66747de9ae63030ca32611497c827')); same(C.cmac(k, m), M.bytes('51f0bebf7e3b9d92fc49741779363cfe'));
});
test('GCM and the key wrap, against Node', () => {
  const k = M.PSK.cak, iv = [...Array(12).keys()];
  for (const n of [0, 1, 16, 47, 66]) { const a = Array.from({ length: 28 }, (_, i) => i * 7 & 255), d = Array.from({ length: n }, (_, i) => i * 13 & 255), c = crypto.createCipheriv('aes-128-gcm', B(k), B(iv)); c.setAAD(B(a)); const e = [...c.update(B(d)), ...c.final()], g = C.gcm(k, iv, a, d); same(g.data, e); same(g.icv, c.getAuthTag()); }
  const w = crypto.createCipheriv('id-aes128-wrap', B(k), B(Array(8).fill(0xa6))); same(C.wrap(k, M.bytes('00112233445566778899aabbccddeeff')), Buffer.concat([w.update(B(M.bytes('00112233445566778899aabbccddeeff'))), w.final()]));
});
test('who ends up with what', () => {
  const want = { none: ['secured', 'arrived', 'arrived'], keys: ['no peer', 'lost', 'arrived'], nomac: ['no peer', 'lost', 'arrived'], eapol: ['no peer', 'lost', 'arrived'], ether: ['secured', 'lost', 'lost'], replay: ['secured', 'arrived', 'arrived'] };
  for (const m of all) { const [mka, must, should] = want[m.o.fault]; assert.equal(m.end.mka, mka); assert.equal(m.end.ping, m.o.policy === 'must' ? must : should); assert.equal(m.end.port, mka === 'secured' ? 'encrypted' : m.o.policy === 'must' ? 'blocked' : 'clear');
    /* must-secure never lets readable data across the link, and nothing that is protected is ever sent without a session. */
    for (const s of m.steps) if (s.pkt?.data && s.hops.some(h => h.includes('M'))) { if (m.secured) assert.ok(s.pkt.sec); else { assert.ok(!s.pkt.sec); if (m.o.policy === 'must') assert.ok(s.dropAt); } } }
  assert.ok(M.late(1, 2)); assert.ok(!M.late(2, 2)); assert.ok(!M.late(1, 2, 64)); assert.ok(step(run('replay'), 'replay').dropAt === 'SW2' && run('replay').end.P.late === 1);
  assert.deepEqual(M.PSK.cak.map((x, i) => x === M.PSK.typo[i]).filter(x => !x).length, 1);
});
test('the overhead is 32 bytes, and the receiver gets the original back', () => {
  for (const pair of ['sw', 'host']) {
    const m = run('none', 'must', pair), f = build(m, 'secure').bytes, clear = pair === 'sw' ? 78 : 74; assert.equal(f.length, clear + 32); assert.equal(m.size(step(m, 'secure').pkt), f.length);
    const plain = P.build(m.F, { ...step(m, 'secure').pkt, sec: false }).bytes; assert.equal(plain.length, clear); same([...f.slice(0, 12), ...open(m.F.sak, f)], plain);
    const bent = [...f]; bent[3] ^= 1; assert.throws(() => open(m.F.sak, bent), 'a changed MAC address is noticed');
    const back = build(m, 'back').bytes; open(m.F.sak, back); assert.notEqual(M.hex(back.slice(20, 28)), M.hex(f.slice(20, 28)));
  }
  same(build(run('replay'), 'replay').bytes, build(run('replay'), 'secure').bytes);
  assert.equal(build(run('keys', 'should'), 'clear').bytes.length, 78); assert.equal(build(run('none'), 'in').bytes.length, 74);
});
test('the MKA check value and the wrapped SAK', () => {
  const m = run('none'), f = build(m, 'sak').bytes, icv = k => C.cmac(C.keys(k, m.F.ckn).ick, f.slice(0, -16)); same(f.slice(-16), icv(M.PSK.cak)); assert.notEqual(M.hex(f.slice(-16)), M.hex(icv(M.PSK.typo)));
  /* The KEK from the standard's formula, with Node's AES. The input is exactly two blocks. */
  const dbl = b => { let n = BigInt('0x' + M.hex(b)) << 1n; if (b[0] & 128) n ^= 0x87n; return M.bytes((n & (1n << 128n) - 1n).toString(16).padStart(32, '0')); }, x = (a, b) => a.map((v, i) => v ^ b[i]);
  const msg = [1, ...B('IEEE8021 KEK'), 0, ...m.F.ckn, 0, 128], cak = M.PSK.cak; assert.equal(msg.length, 32);
  same(C.keys(cak, m.F.ckn).kek, ecb(cak, x(x(msg.slice(16), dbl(ecb(cak, Array(16).fill(0)))), ecb(cak, msg.slice(0, 16)))));
  const d = crypto.createDecipheriv('id-aes128-wrap', B(C.keys(M.PSK.cak, m.F.ckn).kek), B(Array(8).fill(0xa6))); same([...d.update(B(f.slice(-40, -16))), ...d.final()], m.F.sak);
  /* A typo on one end: each end's messages fail the other's check. */
  const t = run('keys'), g = P.build(t.F, t.steps.find(s => s.from === 'SW2').pkt).bytes; assert.notEqual(M.hex(g.slice(-16)), M.hex(C.cmac(C.keys(M.PSK.cak, t.F.ckn).ick, g.slice(0, -16))));
});
test('narration is clean and short', () => { for (const m of all) for (const s of m.steps) { assert.ok(!/undefined|NaN|null/.test(s.text), s.text); assert.ok(s.text.split(/[.?:] /).length <= 5, s.text); } });
test('packets', { skip: T.missing }, () => {
  const seen = new Map(); for (const m of all) m.steps.forEach(s => { if (s.pkt) { const p = P.build(m.F, s.pkt); seen.set(p.bytes.join(), p); } });
  const list = [...seen.values()]; T.wellFormed(list); const has = T.has(T.judge(list));
  has(/key server priority: 10\b/i); has(/key server priority: 255/i); has(/distributed sak/i); has(/live peer list/i); has(/potential peer list/i); has(/packet number: 1\b/i); has(/0x88e5/i); has(/0x888e/i); has(/02:00:00:00:51:01/); has(/10000000000000000000000000000000/);
});
