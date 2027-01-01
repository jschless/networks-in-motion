const test = require('node:test'), assert = require('node:assert');
const H = require('../src/js/hostnet.js'), S = require('../src/js/hostnet-svc.js'), O = require('../src/js/hostnet-pods.js'), P = require('../src/js/hostnet-packets.js'), T = require('./tshark.js');
const paths = [], svcs = [], pods = [];
for (const dir of H.DIRS) for (const fault of H.FAULTS) paths.push(H.path({ dir, fault }));
for (const policy of ['Cluster', 'Local']) for (const ready of [true, false]) for (const route of ['bgp', 'static']) for (const node of ['N1', 'N2']) svcs.push(S.svc({ policy, ready, route, node }));
for (const net of ['overlay', 'routed']) for (const mtu of O.MTUS) for (const path of O.PATHS) pods.push(O.pods({ net, mtu, path }));
const last = m => m.ev.at(-1).st;

/* The same cases were run with network namespaces, a bridge and iptables on Linux 6.18. */
test('the host: what works is what worked on a Linux kernel', () => {
  const ok = { out: ['none', 'bind'], in: ['none', 'masq'], peer: ['none', 'forward', 'policy', 'masq', 'overlap'] };
  for (const m of paths) assert.equal(m.works, ok[m.o.dir].includes(m.o.fault), JSON.stringify(m.o));
});
test('the host: addresses', () => {
  const g = (dir, fault = 'none') => H.path({ dir, fault }).ev.filter(e => e.seg);
  const out = g('out'); assert.deepEqual(out.map(e => e.seg.src), [H.IP.C1, H.IP.H1, H.IP.S, H.IP.S]); assert.deepEqual(out.map(e => e.seg.dst), [H.IP.S, H.IP.S, H.IP.H1, H.IP.C1]);
  const inn = g('in'); assert.deepEqual(inn.map(e => e.seg.dport), [8080, 80, 40001, 40001]); assert.equal(inn[1].seg.src, H.IP.S); assert.equal(inn[3].seg.src, H.IP.H1); assert.equal(inn[3].seg.sport, 8080);
  assert.equal(g('out', 'masq')[1].seg.src, H.IP.C1); assert.ok(g('out', 'masq')[2].lost);
  for (const d of ['in', 'peer']) assert.ok(g(d, 'bind').at(-1).seg.flags.includes('RST'));
  for (const m of paths.filter(m => m.works)) { const s = m.ev.filter(e => e.seg); assert.equal(s.at(-1).seg.src, s[0].seg.dst); assert.equal(s.at(-1).seg.sport, s[0].seg.dport); }
  assert.ok(H.path({ dir: 'peer', fault: 'none' }).ev.every(e => !e.way || !e.way.includes('H1')));
});
test('the service: who sees what', () => {
  const r = (policy, node, ready = true, route = 'bgp') => S.svc({ policy, node, ready, route });
  assert.equal(last(r('Cluster', 'N2')).sees, S.IP.N2); assert.equal(last(r('Cluster', 'N1', false)).sees, '10.244.1.1'); assert.equal(last(r('Local', 'N2')).sees, S.IP.C);
  assert.deepEqual(r('Local', 'N1').share, { P1: 25, P2: 25, P3: 50, lost: 0 }); assert.deepEqual(r('Cluster', 'N1').share, { P1: 33.3, P2: 33.3, P3: 33.3, lost: 0 });
  assert.deepEqual(r('Local', 'N2', false).nodes, ['N1']); assert.equal(r('Local', 'N2', false).node, 'N1'); assert.deepEqual(r('Cluster', 'N2', false).nodes, ['N1', 'N2']);
  const bad = r('Local', 'N2', false, 'static'); assert.ok(!bad.works); assert.equal(bad.share.lost, 50);
  for (const m of svcs) { assert.equal(m.works, m !== undefined && !(m.s.policy === 'Local' && !m.s.ready && m.s.route === 'static' && m.s.node === 'N2')); assert.ok(Math.abs(Object.values(m.share).reduce((a, b) => a + b) - 100) < 0.2); if (!m.works) continue;
    const s = m.ev.filter(e => e.seg); assert.equal(s.at(-1).seg.src, S.IP.VIP); assert.equal(s[2].seg.dst, s[1].seg.src); if (m.local) assert.ok(!s[1].way.includes('TOR')); if (!m.s.ready) assert.notEqual(m.pod, 'P3'); }
});
test('pods: which sizes get through, as on a Linux kernel', () => {
  const r = (net, mtu, path) => O.pods({ net, mtu, path }), icmp = m => m.ev.some(e => e.kind === 'icmp');
  assert.ok(r('overlay', 1450, 'all1500').works && !icmp(r('overlay', 1450, 'all1500'))); assert.ok(r('overlay', 1500, 'all1500').works && icmp(r('overlay', 1500, 'all1500'))); assert.equal(r('overlay', 1500, 'all1500').exit, 1450);
  assert.ok(r('overlay', 1450, 'mixed').works); assert.ok(!r('overlay', 1500, 'mixed').works); assert.ok(r('routed', 1500, 'mixed').works); assert.ok(!r('routed', 8950, 'mixed').works); assert.ok(r('routed', 8950, 'all1500').works && icmp(r('routed', 8950, 'all1500')));
  for (const mtu of O.MTUS) { assert.ok(!r('overlay', mtu, 'acl').works); assert.ok(r('routed', mtu, 'acl').works); assert.ok(r('overlay', mtu, 'all9000').works); }
  for (const m of pods) m.ev.forEach(e => { if (e.size && !e.lost) assert.ok(m.wire(e.size) <= m.sw && e.size <= m.exit, JSON.stringify(m.s)); });
});
test('narration is clean', () => { for (const m of [...paths, ...svcs, ...pods]) for (const e of m.ev) { const x = e.note; assert.ok(x && !/undefined|NaN|  |—|Infinity/.test(x), x); assert.ok(x.split(/[.?] /).length <= 6, x); } });
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const m of paths) m.ev.filter(e => e.way).forEach(e => put(P.path(e)));
  for (const m of svcs) m.ev.forEach(e => { if (e.moves) e.moves.forEach((_, k) => put(P.svc(e, k))); else if (e.way) put(P.svc(e)); });
  let vx; for (const m of pods) m.ev.forEach((e, i) => { if (!e.way) return; const p = P.pods(m, i); if (e.size && e.lost !== 'N2') assert.equal(p.wire || p.bytes.length, 14 + m.wire(e.size)); if (m.over && e.kind === 'syn') vx = p; put(p); });
  assert.deepEqual(vx.bytes.slice(42, 50), [8, 0, 0, 0, 0, 0x10, 0, 0]); assert.deepEqual(vx.bytes.slice(36, 38), [0x12, 0xb5]);
  const list = [...seen.values()]; T.wellFormed(list);
  /* The list mixes many runs of the same connections, and big packets are kept only in part. */
  const text = T.judge(list, { allow: ['Connection reset (RST)', 'not captured', '(suspected) out-of-order segment', 'Duplicate IP address configured'] }), has = T.has(text);
  for (const r of [/172\.17\.5\.9/, /198\.51\.100\.100\/32/, /MTU of next hop: 1450\b/i, /MTU of next hop: 1500\b/i, /VXLAN Network Identifier[^\n]*: 4096\b/i, /Maximum segment size: 8910\b/i, /Destination Port: 8080\b/i, /GET \/big/, /AS Path[^\n]*65001/i]) has(r);
});
