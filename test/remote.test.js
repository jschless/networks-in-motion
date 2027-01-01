const test = require('node:test'), assert = require('node:assert');
const V = require('../src/js/remote.js'), G = require('../src/js/remote-wg.js'), C = require('../src/js/remote-cloud.js'), P = require('../src/js/remote-packets.js'), W = require('../src/js/wire.js'), T = require('./tshark.js');
const mix = o => Object.entries(o).reduce((all, [k, vs]) => all.flatMap(x => vs.map(v => ({ ...x, [k]: v }))), [{}]);
const vpns = mix({ dest: ['wiki', 'web'], tunnel: ['split', 'full'], dns: ['company', 'home'], outer: ['ike', 'tls'], fault: ['none', 'return', 'clash', 'nonat', 'udp'] }).map(s => ({ s, m: V.vpn(s) }));
const wgs = mix({ scene: ['open', 'move', 'idle'], keep: ['off', 'on'], fault: ['none', 'typo', 'dup', 'short', 'key'] }).filter(s => s.scene === 'open' || s.fault === 'none').map(s => ({ s, m: G.run(s) }));
const clouds = mix({ flow: Object.keys(C.FLOW), fault: ['none', 'sg', 'acl', 'route'] }).map(s => ({ s, m: C.run(s) }));
const vpn = x => V.vpn({ dest: 'wiki', tunnel: 'split', dns: 'company', outer: 'ike', fault: 'none', ...x }), wg = x => G.run({ scene: 'open', keep: 'off', fault: 'none', ...x }), cloud = (flow, fault = 'none') => C.run({ flow, fault });

test('longest match decides what goes into the tunnel', () => {
  const r = [{ net: '0.0.0.0/0', via: 'a' }, { net: '10.20.0.0/16', via: 'b' }, { net: '10.20.0.0/24', via: 'c' }];
  assert.equal(V.best(r, '10.20.0.10').via, 'c'); assert.equal(V.best(r, '10.20.53.53').via, 'b'); assert.equal(V.best(r, '192.0.2.80').via, 'a');
  for (const tunnel of ['split', 'full']) { const m = vpn({ tunnel }); assert.equal(V.best(m.after, V.ADDR.S).dev, 'tunnel'); assert.equal(V.best(m.after, V.ADDR.GW).dev, 'Wi-Fi', 'the tunnel must not run through itself'); }
});
test('the user’s VPN: each fault, and what it costs', () => {
  assert.ok(vpn({}).works); assert.ok(vpn({ dest: 'web' }).works); assert.ok(vpn({ dest: 'web', tunnel: 'full' }).works);
  assert.equal(vpn({ dns: 'home' }).why, 'nx'); assert.ok(vpn({ dns: 'home', dest: 'web' }).works);
  assert.equal(vpn({ fault: 'return' }).why, 'return'); assert.equal(vpn({ fault: 'return', dest: 'web' }).why, 'return', 'company DNS fails even for a public site'); assert.ok(vpn({ fault: 'return', dest: 'web', dns: 'home' }).works);
  assert.equal(vpn({ fault: 'clash' }).why, 'clash'); assert.equal(vpn({ fault: 'clash', tunnel: 'full' }).why, 'clash'); assert.ok(vpn({ fault: 'clash', dest: 'web' }).works);
  assert.equal(vpn({ fault: 'nonat', dest: 'web', tunnel: 'full' }).why, 'nonat'); assert.ok(vpn({ fault: 'nonat', dest: 'web' }).works); assert.ok(vpn({ fault: 'nonat' }).works);
  assert.equal(vpn({ fault: 'udp' }).why, 'udp'); assert.ok(vpn({ fault: 'udp', outer: 'tls' }).works);
});
test('AllowedIPs: one owner per address, longest match first', () => {
  const p = [{ id: 'a', allowed: ['10.0.0.0/8'] }, { id: 'b', allowed: ['10.1.0.0/16'] }];
  assert.equal(G.owner(p, '10.1.2.3').id, 'b'); assert.equal(G.owner(p, '10.2.2.3').id, 'a'); assert.equal(G.owner(p, '192.0.2.1'), null);
  assert.equal(G.owner(G.peers('none').gw, G.ADDR.tun).id, 'PC'); assert.equal(G.owner(G.peers('typo').gw, G.ADDR.tun), null); assert.equal(G.owner(G.peers('dup').gw, G.ADDR.tun).id, 'B');
  assert.equal(G.owner(G.peers('short').pc, G.ADDR.S), null);
});
test('WireGuard counters match a real run of wireguard-go', () => {
  /* One ping with 32 bytes of data gave 244 B received and 188 B sent on the gateway. With the typo: 244 and then 124 after the keepalive. */
  const a = wg({}).ev.at(-1); assert.deepEqual([a.rx, a.tx, a.prx, a.ptx], [244, 188, 188, 244]);
  const b = wg({ fault: 'typo' }).ev.at(-1); assert.deepEqual([b.rx, b.tx], [244, 124]); assert.notEqual(b.shake, null);
  const k = wg({ fault: 'key' }).ev.at(-1); assert.deepEqual([k.rx, k.tx, k.prx, k.ptx, k.shake], [0, 0, 0, 296, null]);
});
test('roaming and keepalives', () => {
  for (const keep of ['off', 'on']) { const m = wg({ scene: 'move', keep }); assert.ok(m.works); assert.equal(m.ev[0].endpoint, G.ends.R); assert.equal(m.ev.at(-1).endpoint, G.ends.M); assert.ok(m.ev.every(e => e.shake === 0), 'no new handshake'); }
  const off = wg({ scene: 'idle' }), on = wg({ scene: 'idle', keep: 'on' }); assert.ok(!off.works); assert.ok(on.works); assert.ok(off.ev.some(e => !e.nat)); assert.ok(on.ev.every(e => e.nat));
  for (const { m } of wgs) m.ev.slice(1).forEach((e, i) => assert.ok(e.t >= m.ev[i].t));
});
test('cloud: who checks what, in which order', () => {
  for (const f of ['office', 'tier', 'peer']) { assert.ok(cloud(f).works); assert.equal(cloud(f, 'sg').why, 'sg'); assert.equal(cloud(f, 'acl').why, 'acl'); }
  assert.equal(cloud('office', 'route').why, 'route'); assert.equal(cloud('peer', 'route').why, 'route'); assert.ok(cloud('tier', 'route').works, 'the local route stays');
  for (const x of ['none', 'sg', 'acl', 'route']) { assert.equal(cloud('hop', x).why, 'hop'); assert.equal(cloud('edge', x).why, 'edge'); }
  const marks = f => cloud('office', f).log.map(l => l[4]); assert.deepEqual(marks('sg'), [false]); assert.deepEqual(marks('acl'), [true, false]); assert.deepEqual(marks('route'), [true, true]); assert.deepEqual(marks('none'), [true, true]);
  assert.ok(!C.routes('A', { flow: 'office', fault: 'route' }).some(r => r[0] === C.NET.office)); assert.ok(!C.routes('B', { flow: 'peer', fault: 'route' }).some(r => r[0] === C.NET.A));
});
test('narration and events are sound', () => {
  for (const { s, m } of [...vpns, ...wgs, ...clouds]) m.ev.forEach((e, i) => { const at = JSON.stringify(s) + i; assert.ok(!/undefined|NaN|null/.test(e.note), at); assert.ok(e.note.split(' ').length < 62, e.note); if (e.lostAt !== undefined) assert.ok(e.lostAt < e.path.length - 1, at); });
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), opened = new Map(), put = v => { const p = v.make(); (v.id === 'opened' && !/cable/.test(v.sub) ? opened : seen).set(p.bytes.join(), p); };
  for (const { s, m } of vpns) m.ev.forEach((e, i) => e.pkt && P.vpn(e, i, s).forEach(put));
  for (const { m } of wgs) m.ev.forEach((e, i) => e.pkt && P.wg(e, i).forEach(put));
  for (const { m } of clouds) m.ev.forEach((e, i) => e.pkt && P.cloud(e, i, m).forEach(put));
  for (const tunnel of ['split', 'full']) { const p = new W.Packet(); W.ether(p, { smac: P.MAC.GW, dmac: P.MAC.ISP }, 0x800, 'IPv4'); P.ikeOn(p, { src: '198.51.100.1', dst: '203.0.113.50', ttl: 60, df: false }, { ex: 35, back: true, list: P.authList({ tunnel }), mode: 'plain', ports: { sport: 4500, dport: 4500 } }); seen.set(tunnel, p.look('INTERNAL_IP4_ADDRESS')); }
  const list = [...seen.values()]; T.wellFormed(list); T.wellFormed([...opened.values()]);
  /* The list mixes many captures, so sequence numbers start again and again. Each run numbers its own packets from 1. */
  const text = T.judge(list, { prefs: ['tcp.analyze_sequence_numbers:FALSE', 'esp.do_esp_sequence_analysis:FALSE'] }), has = T.has(text);
  has(/INTERNAL_IP4_ADDRESS/i); has(/10\.99\.0\.10/); has(/10\.20\.53\.53/); has(/INTERNAL_IP4_SUBNET/i); has(/wiki\.corp\.example/); has(/Reply code: .*\b3\b/i); has(/Encapsulating Security Payload/i);
  has(/WireGuard/i); has(/Sender: 0x2f81c4a7/i); has(/Receiver: 0x9d02e65b/i); has(/Encrypted Timestamp/i); has(/Encrypted Empty/i); has(/Counter: 1\b/); has(/Application Data/i); has(/Target IP address: 10\.20\.0\.10/); has(/Maximum segment size: 1360/i); has(/Destination Port: 5432\b/);
});
test('sizes', () => {
  const size = p => p.bytes.length - 42; for (const { m } of wgs) m.ev.forEach((e, i) => { if (!e.pkt || e.pkt.kind === 'plain') return; P.wg(e, i).forEach(v => assert.equal(size(v.make()), G.SIZE[e.pkt.kind], `${e.pkt.kind} ${v.id}`)); });
  for (const { s, m } of vpns) m.ev.forEach((e, i) => { if (!e.pkt || s.outer === 'tls') return; const v = P.vpn(e, i, s), a = v.find(x => x.id === 'home'), b = v.find(x => x.id === 'opened'); if (a && b) assert.equal(a.make().bytes.length, b.make().bytes.length); });
});
