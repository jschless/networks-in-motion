const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/l2sec.js'), P = require('../src/js/l2sec-packets.js'), T = require('./tshark.js');
const EVENTS = ['none', 'dhcp', 'arp', 'ip'], STORIES = ['desk', 'swap', 'reload', 'flood'], MODES = ['off', 'protect', 'restrict', 'shutdown'], LEARN = ['dynamic', 'sticky', 'saved'];
const edges = [], ports = [];
for (const event of EVENTS) for (const mistake in M.NEEDS) for (let level = M.NEEDS[mistake][0]; level <= M.NEEDS[mistake][1]; level++) edges.push(M.edge({ event, level, mistake }));
for (const story of STORIES) for (const max of [1, 2, 3]) for (const learn of LEARN) for (const mode of MODES) ports.push(M.port({ story, max, learn, mode }));
const edge = (event, level, mistake = 'none') => M.edge({ event, level, mistake }), kinds = m => m.steps.map(s => s.kind), port = x => M.port({ story: 'desk', max: 1, learn: 'dynamic', mode: 'shutdown', ...x });

test('each attack is stopped by its own check and by nothing weaker', () => {
  [0, 1, 2, 3].forEach(l => assert.equal(edge('dhcp', l).end.A.gw, l >= 1 ? M.IP.R1 : M.IP.X, `rogue server at ${l}`));
  [0, 1, 2, 3].forEach(l => assert.equal(edge('arp', l).end.A.arp, l >= 2 ? M.MAC.R1 : M.MAC.X, `false ARP at ${l}`));
  [0, 1, 2, 3].forEach(l => assert.equal(edge('ip', l).end.ipDrops, l >= 3 ? 1 : 0, `borrowed address at ${l}`));
});
test('with everything right, honest hosts lose nothing', () => {
  for (const l of [0, 1, 2, 3]) { const m = edge('none', l); assert.equal(m.end.A.state, 'online'); assert.ok(m.steps.every(s => !s.dropAt)); }
  assert.deepEqual(edge('none', 3).end.table, [{ who: 'X', mac: M.MAC.X, ip: M.IP.X, port: 'Gi0/2' }, { who: 'A', mac: M.MAC.A, ip: M.IP.A, port: 'Gi0/1' }]);
});
test('each mistake cuts off the right host', () => {
  for (const l of [1, 2, 3]) for (const x of ['uplink', 'option']) { const m = edge('none', l, x); assert.equal(m.end.A.state, 'no address'); assert.equal(m.end.table.length, 0); }
  assert.equal(edge('none', 1, 'uplink').steps.find(s => s.dropAt).dropAt, 'S1'); assert.equal(edge('none', 1, 'option').steps.find(s => s.dropAt).dropAt, 'R1');
  for (const x of ['arptrust', 'alone', 'reload']) assert.equal(edge('none', 2, x).end.A.state, 'cut off', x);
  const p = edge('none', 2, 'printer'); assert.equal(p.end.A.state, 'online'); assert.ok(kinds(p).includes('printerdown'));
  for (const x of ['alone', 'reload']) assert.ok(kinds(edge('none', 2, x)).includes('printer'), 'an ARP ACL needs no table');
});
test('the checks one by one', () => {
  const cfg = { snoop: true, dai: true, ipsg: true, trust: ['Gi0/24'], arpTrust: ['Gi0/24'], acl: [], fixed: [] }, t = [{ mac: M.MAC.A, ip: M.IP.A, port: 'Gi0/1' }];
  assert.ok(M.snoop(cfg, 'Gi0/2', { type: 'Discover' })); for (const type of ['Offer', 'Ack', 'Nak']) { assert.ok(!M.snoop(cfg, 'Gi0/2', { type })); assert.ok(M.snoop(cfg, 'Gi0/24', { type })); }
  assert.ok(M.dai(cfg, t, 'Gi0/1', { smac: M.MAC.A, sip: M.IP.A })); assert.ok(!M.dai(cfg, t, 'Gi0/2', { smac: M.MAC.A, sip: M.IP.A }), 'right pair, wrong port'); assert.ok(!M.dai(cfg, t, 'Gi0/1', { smac: M.MAC.X, sip: M.IP.A }));
  assert.ok(M.ipsg(cfg, t, 'Gi0/1', M.IP.A)); assert.ok(!M.ipsg(cfg, t, 'Gi0/2', M.IP.A)); assert.ok(M.ipsg(cfg, t, 'Gi0/24', M.IP.far));
  /* The story must agree with the checks. */
  for (const m of edges) m.steps.forEach((s, i) => { if (!s.pkt || !i) return; const at = M.PORT[s.from], tab = m.steps[i - 1].now.table;
    if (s.pkt.arp) assert.equal(s.dropAt !== 'S1', M.dai(m.cfg, tab, at, s.pkt)); if (s.pkt.dhcp && s.from !== 'A') assert.equal(s.dropAt !== 'S1', M.snoop(m.cfg, at, s.pkt)); if (s.pkt.ping) assert.equal(s.dropAt !== 'S1', M.ipsg(m.cfg, tab, at, s.pkt.src)); });
});
test('port security: maximum, modes and sticky', () => {
  for (const r of ports) for (const s of r.steps) { if (r.o.mode !== 'off') assert.ok(s.now.secure.length <= r.o.max); if (r.o.mode !== 'shutdown') assert.ok(!s.now.err); if (r.o.mode === 'protect') { assert.equal(s.now.count, 0); assert.equal(s.now.log.length, 0); } }
  assert.ok(port({}).end.err, 'recovery without a fix trips again'); assert.ok(port({}).steps.some(s => s.kind === 'recover'));
  const r = port({ mode: 'restrict', max: 2 }).end; assert.equal(r.count, 1); assert.equal(r.log.length, 1);
  assert.ok(!port({ max: 3 }).end.err);
  const holds = x => port({ mode: 'restrict', ...x }).end.secure.map(e => e.m).join();
  assert.equal(holds({ story: 'swap' }), 'B'); assert.equal(holds({ story: 'swap', learn: 'sticky' }), 'A'); assert.equal(holds({ story: 'reload', learn: 'sticky' }), 'B'); assert.equal(holds({ story: 'reload', learn: 'saved' }), 'A');
  assert.equal(port({ story: 'flood', mode: 'off' }).steps.find(s => s.kind === 'leak').hops.length, 3); assert.equal(port({ story: 'flood' }).steps.find(s => s.kind === 'leak').hops.length, 2);
});
test('narration is clean and short', () => {
  for (const m of [...edges, ...ports]) for (const s of m.steps) { assert.ok(!/undefined|NaN|null/.test(s.text), s.text); assert.ok(s.text.split(/[.?:] /).length <= 5, s.text); }
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const m of edges) m.steps.forEach(s => s.pkt && put(P.build(s.pkt)));
  for (const r of ports) r.steps.forEach(s => s.hops.length && put(s.leak ? P.leak() : P.frame(s.m)));
  const all = [...seen.values()]; T.wellFormed(all);
  /* Two devices claim the gateway's address here, which is the subject. */
  const text = T.judge(all, { allow: ['Duplicate IP address configured'] }), has = T.has(text);
  has(/Agent Circuit ID: 00040000a0001|Agent Circuit ID: 0004000a0001/i); has(/Agent Remote ID: 0006020000002001/i); has(/Router: 10\.0\.10\.66/); has(/Router: 10\.0\.10\.1\b/); has(/DHCP Server Identifier[^\n]*10\.0\.10\.66/); has(/Lease Time[^\n]*28800/i);
  has(/Sender MAC address: [^\n]*02:00:00:00:00:66[^\n]*\n\s*Sender IP address: 10\.0\.10\.1\b/); has(/Sender IP address: 10\.0\.10\.50/); has(/Source Address: 10\.0\.10\.21/);
});
