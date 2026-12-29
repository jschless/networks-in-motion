const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/wlc.js'), P = require('../src/js/wlc-packets.js'), T = require('./tshark.js');
const LEARN = ['opt43', 'dns', 'stored', 'same', 'none'], FAULT = ['none', 'ctl', 'data', 'clock', 'country'], joins = [], paths = [];
for (const learn of LEARN) for (const fault of FAULT) joins.push(M.join({ learn, fault }));
for (const mode of ['central', 'local']) for (const to of ['S', 'P']) for (const port of ['trunk', 'access']) for (const fault of ['none', 'wlc', 'wan']) paths.push(M.path({ mode, to, port, fault }));
const J = (learn, fault = 'none') => joins.find(m => m.learn === learn && m.fault === fault), W = x => paths.find(m => Object.entries({ mode: 'central', to: 'S', port: 'trunk', fault: 'none', ...x }).every(([k, v]) => m[k] === v));

test('an AP joins only if something tells it the address, or the controller is in its VLAN', () => {
  for (const l of ['opt43', 'dns', 'stored', 'same']) assert.equal(J(l).ev.at(-1).state.AP1, 'Run', l);
  const none = J('none'); assert.equal(none.end, 'lost'); assert.equal(none.ev.at(-1).state.WLC, '', 'the controller never hears of it');
  assert.ok(J('opt43').ev.find(e => e.pkt?.how === 'broadcast').drop); assert.ok(!J('same').ev.find(e => e.pkt?.how === 'broadcast').drop);
});
test('each fault stops the join where it should', () => {
  for (const l of ['opt43', 'dns', 'stored']) {
    assert.equal(J(l, 'ctl').reached, 'Discovery'); assert.equal(J(l, 'ctl').ev.at(-1).hits, 1);
    assert.equal(J(l, 'clock').ev.at(-1).state.WLC, 'Refused'); assert.ok(!J(l, 'clock').ev.some(e => e.label === 'Join Request'));
    assert.ok(J(l, 'data').ev.some(e => e.label === 'Change State Response'), 'control works'); assert.equal(J(l, 'data').ev.at(-1).state.AP1, 'Discovery');
    assert.equal(J(l, 'country').ev.at(-1).state.AP1, 'Run'); assert.equal(J(l, 'country').ev.at(-1).radio, '2.4 GHz only');
  }
  for (const f of ['ctl', 'data']) { assert.equal(J('same', f).end, 'up', 'R1 isn’t on the way'); assert.ok(!J('same', f).applies); }
});
test('central switching: the WAN carries the ping, twice as often for a neighbor', () => {
  assert.equal(W({}).end.crossed, 2); assert.equal(W({ to: 'P' }).end.crossed, 4); assert.equal(W({ mode: 'local' }).end.crossed, 2); assert.equal(W({ mode: 'local', to: 'P' }).end.crossed, 0);
});
test('failures', () => {
  for (const to of ['S', 'P']) for (const fault of ['wlc', 'wan']) { assert.ok(!W({ to, fault }).works); assert.equal(W({ to, fault }).end.ap, 'Discovery'); assert.equal(W({ mode: 'local', to, fault }).end.ap, 'Standalone'); }
  assert.ok(W({ mode: 'local', fault: 'wlc' }).works); assert.ok(!W({ mode: 'local', fault: 'wan' }).works); assert.ok(W({ mode: 'local', to: 'P', fault: 'wan' }).works);
  assert.ok(W({ port: 'access' }).works, 'the tunnel needs no trunk'); assert.ok(!W({ mode: 'local', port: 'access' }).works);
});
test('hops join up, TTLs fall only at routers, narration is clean', () => {
  const ttl = x => W(x).ev.filter(e => e.from).map(e => (e.pkt.form === 'tunnel' ? e.pkt.ttl + '/' + e.pkt.inner : e.pkt.ttl)).join(' ');
  assert.equal(ttl({}), '64 64/64 63/64 62/64 64 63 64 63 64/63 63/63 62/63 63'); assert.equal(ttl({ to: 'P' }), '64 64/64 63/64 62/64 64 63 62 64 63 62 64/62 63/62 62/62 62');
  assert.equal(ttl({ mode: 'local' }), '64 64 63 62 64 63 62 62'); assert.equal(ttl({ mode: 'local', to: 'P' }), '64 64 63 64 63 63');
  for (const m of paths) {
    const h = m.ev.filter(e => e.from); h.slice(1).forEach((e, i) => assert.equal(e.from, h[i].to));
    if (m.works) { assert.equal(h[0].from, 'A'); assert.equal(h.at(-1).to, 'A'); } else assert.ok(h.at(-1).pkt.lost);
  }
  for (const m of [...joins, ...paths]) for (const e of m.ev) { assert.ok(e.note && !/undefined|NaN|—|!/.test(e.note), e.note); assert.ok(e.note.split(/[.?] /).length <= 4, e.note); }
});
test('the tunnel adds 70 bytes toward the AP and 78 toward the controller', () => { assert.equal(P.overhead(false), 70); assert.equal(P.overhead(true), 78); });
test('packets', { skip: T.missing }, () => {
  const wired = new Map(), air = new Map();
  for (const m of joins) for (const e of m.ev) if (e.pkt) for (const k of e.pkt.sealed ? [e.pkt, { ...e.pkt, opened: true }] : [e.pkt]) { const p = P.make(k); wired.set(p.bytes.join(), p); }
  for (const m of paths) for (const e of m.ev) if (e.pkt) { const p = P.hop(e.pkt); (e.pkt.form === 'air' ? air : wired).set(p.bytes.join(), p); }
  T.wellFormed([...wired.values(), ...air.values()]);
  /* The frame control field is written the way Cisco APs write it, so Wireshark has to swap it. That is its default. */
  const has = T.has(T.judge([...wired.values()], { prefs: ['capwap.swap_fc:TRUE'] }));
  for (const n of [1, 2, 3, 4, 5, 6, 11, 12]) has(new RegExp(`Message Type: ${n}\\b`, 'i'));
  for (const n of [0, 1, 2, 3]) has(new RegExp(`Discovery Type: (.*\\()?${n}\\b`, 'i'));
  has(/Active WTPs: 12\b/i); has(/Max WTPs: 250\b/i); has(/AC Name: WLC/i); has(/WTP Name: AP1/i); has(/Echo Request \(Sec\): 30/i); has(/Result Code: .*\b12\b/i); has(/RSSI \(dBm\): -58/i); has(/SNR \(dB\): 37/i); has(/Data Rate \(Mbps\): 240?\b/i);
  has(/Destination Port: 5246/i); has(/Destination Port: 5247/i); has(/Keep-?Alive/i); has(/43\)?[^\n]*\n\s*Length: 6\b/i); assert.ok([...wired.values()].some(p => Buffer.from(p.bytes).includes(Buffer.from('2b06f1040a006314', 'hex'))), 'option 43 bytes'); has(/cisco-capwap-controller\.example\.com/i); has(/2021-03-01/); has(/2030-03-01/); has(/Certificate Expired/i); has(/To DS: 1/i); has(/From DS: 1/i); has(/QoS Data/i); has(/ID: 120\b/); has(/ID: 20\b/);
  const over = T.has(T.judge([...air.values()], { link: 127, prefs: ['wlan.check_checksum:TRUE'] })); over(/Protected flag: Data is protected/i); over(/QoS Data/i);
});
