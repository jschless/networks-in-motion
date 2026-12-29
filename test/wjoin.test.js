const test = require('node:test'), assert = require('node:assert'), crypto = require('node:crypto');
const C = require('../src/js/wjoin-crypto.js'), M = require('../src/js/wjoin.js'), P = require('../src/js/wjoin-packets.js'), T = require('./tshark.js');
const FAULTS = ['none', 'hidden', 'security', 'rates', 'full', 'pass', 'dhcp'], SHAKES = ['none', 'pass', 'fake', 'beacon', 'lost'];
const joins = Object.fromEntries(FAULTS.map(fault => [fault, M.join({ fault })])), shakes = Object.fromEntries(SHAKES.map(fault => [fault, M.shake({ fault })]));
const B = Buffer.from, hex = b => B(b).toString('hex'), some = (n, k = 7) => Array.from({ length: n }, (_, i) => (i * k + n) & 255), last = m => m.ev[m.ev.length - 1];
const packets = m => m.ev.flatMap((e, k) => (e.pkt ? [P.build(m, k)] : [])), kinds = m => m.ev.filter(e => e.pkt).map(e => e.pkt.kind + (e.pkt.n || ''));

test('the arithmetic agrees with Node’s crypto', () => {
  for (const n of [0, 1, 55, 56, 64, 100, 300]) { assert.equal(hex(C.sha1(some(n))), crypto.createHash('sha1').update(B(some(n))).digest('hex')); for (const k of [16, 64, 80]) assert.equal(hex(C.hmac(some(k, 3), some(n))), crypto.createHmac('sha1', B(some(k, 3))).update(B(some(n))).digest('hex')); }
  for (const p of [M.PASS, M.TYPO, M.GUESS]) assert.equal(hex(M.pmk(p)), crypto.pbkdf2Sync(p, M.SSID, 4096, 32, 'sha1').toString('hex'));
  /* The test vector of the 802.11 standard. */
  assert.equal(hex(C.pbkdf2('password', 'IEEE')), 'f42c6fc52df0ebef9ebb4b90b38a5f902e83fe1b135a70e23aed762e9710a12e');
  const c = crypto.createCipheriv('aes-128-ecb', B(some(16)), null).setAutoPadding(false); assert.equal(hex(C.aes(some(16), some(16, 5))), c.update(B(some(16, 5))).toString('hex'));
  for (const n of [16, 48, 56]) { const w = crypto.createCipheriv('id-aes128-wrap', B(some(16)), Buffer.alloc(8, 0xa6)); assert.equal(hex(C.wrap(some(16), some(n))), w.update(B(some(n))).toString('hex') + w.final('hex')); }
  for (const n of [1, 16, 301]) { const x = crypto.createCipheriv('aes-128-ccm', B(some(16)), B(some(13)), { authTagLength: 8 }); x.setAAD(B(some(24)), { plaintextLength: n }); const e = x.update(B(some(n))); x.final(); const r = C.ccm(some(16), some(13), some(24), some(n)); assert.equal(hex(r.data), e.toString('hex')); assert.equal(hex(r.mic), x.getAuthTag().toString('hex')); }
});
test('the PTK depends on every input and not on the order of the two sides', () => {
  const [a, b] = [M.bytes(M.MAC.AP1), M.bytes(M.MAC.Phone)], k = M.pmk(M.PASS), one = C.ptk(k, a, b, M.ANONCE, M.SNONCE).all;
  assert.equal(one.length, 48); assert.deepEqual(C.ptk(k, b, a, M.SNONCE, M.ANONCE).all, one);
  for (const x of [C.ptk(M.pmk(M.TYPO), a, b, M.ANONCE, M.SNONCE), C.ptk(k, a, a, M.ANONCE, M.SNONCE), C.ptk(k, a, b, M.ANONCE, M.ANONCE)]) assert.notDeepEqual(x.all, one);
});
test('joining: each fault stops at its own step', () => {
  const end = f => last(joins[f]).s;
  assert.deepEqual(FAULTS.map(f => end(f).step), ['DHCP', 'DHCP', 'scan', 'associate', 'associate', 'keys', 'DHCP']);
  assert.deepEqual(FAULTS.map(f => end(f).wlc), ['Run', 'Run', 'not known', 'refused', 'refused', 'deleted', 'deleted']);
  assert.deepEqual(FAULTS.map(f => end(f).port), ['open', 'open', 'none', 'none', 'none', 'none', 'none']);
  assert.equal(joins.rates.ev.at(-1).pkt.status, 18); assert.equal(joins.full.ev.at(-1).pkt.status, 17); assert.equal(joins.pass.ev.at(-1).pkt.reason, 15);
  assert.ok(Math.abs(last(joins.pass).t - M.RETRY * M.TRIES) < 0.1); assert.equal(last(joins.dhcp).t, M.LEARN);
  /* The rate problem is real: a required rate that the client doesn’t have. The client can still read the beacon. */
  const need = joins.rates.wlan.rates.filter(r => r[1]).map(r => r[0]), can = joins.rates.sta.rates.map(r => r[0]); assert.ok(need.some(r => !can.includes(r))); assert.ok(can.includes(Math.min(...need)));
});
test('joining: the port opens only after message 4, and no data goes before that', () => {
  for (const m of Object.values(joins)) { let open = false;
    m.ev.forEach((e, i) => { if (e.data) assert.ok(open); if (e.pkt?.n === 4 && e.pkt.kind === 'key') { assert.equal(e.s.port, 'open'); open = true; } else if (!open) assert.notEqual(e.s.port, 'open'); if (i) assert.ok(e.t >= m.ev[i - 1].t); assert.equal(e.s.port === 'none', e.s.state < 3); }); }
});
test('the handshake: who knows what, and when', () => {
  const has = (e, id, k) => !!e.know[id][k];
  for (const m of Object.values(shakes)) {
    m.ev.forEach((e, i) => { for (const id of ['Phone', 'AP1']) { if (has(e, id, 'ptk')) assert.ok(has(e, id, 'an') && has(e, id, 'sn')); } if (has(e, 'AP1', 'sn')) assert.ok(m.ev.slice(0, i + 1).some(x => x.pkt?.n === 2)); if (e.port === 'open') assert.ok(m.ev.slice(0, i).some(x => x.pkt?.n === 4)); });
    const end = last(m); assert.equal(end.port, ['none', 'lost'].includes(m.f) ? 'open' : 'gone'); assert.equal(has(end, 'Phone', 'gtk'), end.port === 'open');
  }
  const same = m => assert.deepEqual(last(m).know.Phone.ptk, last(m).know.AP1.ptk); same(shakes.none); same(shakes.lost); same(shakes.beacon);
  assert.notDeepEqual(last(shakes.pass).know.Phone.ptk, last(shakes.pass).know.AP1.ptk);
  assert.deepEqual(kinds(shakes.pass), ['key1', 'key2', 'key1', 'key2', 'key1', 'key2', 'deauth']); assert.deepEqual(kinds(shakes.none), ['key1', 'key2', 'key3', 'key4']);
});
test('integrity codes fit when both sides have the same passphrase, and only then', () => {
  for (const m of Object.values(shakes)) m.ev.forEach((e, k) => { if (!(e.pkt?.kind === 'key' && e.pkt.n > 1)) return; const { sent, mine } = P.mics(m, e.pkt, m.pass[e.to]); assert.equal(hex(sent) === hex(mine), m.f !== 'pass' && m.f !== 'fake');
    /* Computed again from the bytes on the page: EAPOL from version to end, with the code set to zero. */
    const b = P.build(m, k).bytes, at = b.findIndex((x, i) => x === 0x88 && b[i + 1] === 0x8e && b[i - 6] === 0xaa) + 2, body = b.slice(at, -4), zero = [...body.slice(0, 81), ...Array(16).fill(0), ...body.slice(97)];
    assert.equal(hex(body.slice(81, 97)), crypto.createHmac('sha1', B(M.ptk(e.pkt.pass).kck)).update(B(zero)).digest('hex').slice(0, 32));
    if (e.pkt.n === 3) { const d = crypto.createDecipheriv('id-aes128-wrap', B(M.ptk(e.pkt.pass).kek), Buffer.alloc(8, 0xa6)), plain = d.update(B(body.slice(99))).toString('hex') + d.final('hex'); assert.ok(plain.includes(hex(M.GTK))); } });
});
test('narration is short and has no gaps', () => { for (const m of [...Object.values(joins), ...Object.values(shakes)]) for (const e of m.ev) { assert.ok(e.note && !/undefined|NaN|null|object/.test(e.note), e.note); assert.ok(e.note.split(/[.?”] (?=[A-Z])/).length <= 4, e.note); if (e.label) assert.ok(e.short.length <= 10, e.short); } });
test('Wireshark reads every frame', { skip: T.missing }, () => {
  const all = [...Object.values(joins), ...Object.values(shakes)].flatMap(packets); T.wellFormed(all);
  const has = T.has(T.judge(all, { link: 127, prefs: ['wlan.check_checksum:TRUE'] }));
  for (let n = 1; n <= 4; n++) has(new RegExp(`message number: ${n}`, 'i')); has(/ssid.*Corp/i); has(/sae/i); /* Older versions cut this long text before the number. */ has(/rates in the BSSBasicRateSet|status code: .*0x0012/i); has(/status code: .*0x0011/i); for (const r of ['000f', '0011', '0003']) has(new RegExp(`reason code: .*0x${r}`, 'i'));
  has(/authentication algorithm: open system \(0\)|authentication algorithm: 0 \(open system\)/i); has(/channel frequency: 2437/i); has(/channel frequency: 5180/i); has(/replay counter: 3/i); has(/beacon interval: 0\.102400/i); has(/association id: 0x0001/i); has(/12\(B\)/);
});
/* Wireshark derives the same keys from the passphrase and reads the DHCP messages inside the encrypted frames. */
const opened = (m, pass = M.PASS) => T.judge(packets(m), { link: 127, prefs: ['wlan.enable_decryption:TRUE', `uat:80211_keys:"wpa-pwd","${pass}:${M.SSID}"`] });
test('Wireshark decrypts the join with the passphrase', { skip: T.missing }, () => {
  for (const f of ['none', 'hidden']) { const text = opened(joins[f]), has = T.has(text); for (const n of [1, 2, 3, 5]) has(new RegExp(`DHCP Message Type.*\\b${n}\\b|Option: \\(53\\)[^]{0,80}: ${n}|DHCP: \\w+ \\(${n}\\)`, 'i')); has(/10\.0\.10\.21/); has(new RegExp(hex(M.GTK).match(/../g).join(':?'))); has(new RegExp(hex(M.ptk(M.PASS).tk))); }
  assert.ok(!/10\.0\.10\.21/.test(opened(joins.none, M.TYPO)), 'the wrong passphrase opens nothing');
});
