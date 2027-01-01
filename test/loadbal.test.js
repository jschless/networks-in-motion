const test = require('node:test'), assert = require('node:assert');
const L = require('../src/js/loadbal.js'), H = require('../src/js/loadbal-health.js'), S = require('../src/js/loadbal-sites.js'), P = require('../src/js/loadbal-packets.js'), T = require('./tshark.js');
const paths = [], health = [], sites = [];
for (const mode of Object.keys(L.MODE)) for (const gw of ['R1', 'LB']) for (const vip of ['none', 'quiet', 'loud']) for (const client of ['C', 'D']) paths.push(L.run({ mode, gw, vip, client }));
for (const fail of ['process', 'power', 'app', 'db']) for (const check of ['none', 'tcp', 'page', 'deep']) for (const algo of ['rr', 'lc']) health.push(H.run({ fail, check, algo }));
for (const steer of Object.keys(S.STEER)) for (const tied of [true, false]) for (const fail of ['svc', 'site', 'path']) sites.push(S.run({ steer, tied, fail }));
const go = (mode, x = {}) => L.run({ mode, client: 'C', ...L.GOOD[mode], ...x });

test('each design works for a remote client with its own settings', () => { for (const mode of Object.keys(L.MODE)) assert.ok(go(mode).works, mode); });
test('a proxy doesn’t depend on the servers’ gateway or on where the client is', () => {
  for (const mode of ['l7', 'l4']) for (const gw of ['R1', 'LB']) for (const client of ['C', 'D']) for (const vip of ['none', 'quiet']) { const m = go(mode, { gw, client, vip }); assert.ok(m.works); assert.equal(m.ev.at(-1).st.sees, L.IP.LB); }
});
test('destination NAT needs the answer to come back through the balancer', () => {
  for (const x of [{ gw: 'R1' }, { client: 'D' }]) { const m = go('dnat', x), sa = m.ev.find(e => e.seg?.flags === 'SYN, ACK'), rst = m.ev.find(e => e.seg?.flags === 'RST'); assert.ok(!m.works); assert.equal(sa.seg.src, L.IP.S1); assert.ok(!sa.way.includes('LB')); assert.equal(rst.seg.dst, L.IP.S1); assert.equal(m.ev.at(-1).st.lbOut, 0); }
  const m = go('dnat'); assert.equal(m.ev.at(-1).st.sees, L.IP.C); assert.deepEqual([m.ev.at(-1).st.lbIn, m.ev.at(-1).st.lbOut], [2, 2]);
});
test('direct return needs the address on the server, silence in ARP and a gateway other than the balancer', () => {
  const m = go('dsr'), z = m.ev.at(-1).st; assert.deepEqual([z.lbIn, z.lbOut], [2, 0]);
  const fw = m.ev.find(e => e.seg && e.way[0] === 'LB').seg; assert.equal(fw.dst, L.IP.VIP); assert.equal(fw.dmac, 'S1'); assert.equal(fw.ttl, 62);
  assert.equal(go('dsr', { vip: 'none' }).ev.at(-1).st.dead, 'at S1'); assert.equal(go('dsr', { gw: 'LB' }).ev.at(-1).st.dead, 'at the balancer'); assert.ok(go('dsr', { gw: 'LB', client: 'D' }).works);
  const loud = go('dsr', { vip: 'loud' }); assert.ok(loud.works); assert.equal(loud.arp, 'S1'); assert.equal(loud.ev.at(-1).st.lbIn, 0);
});
test('whoever accepts an answer gets it from the address it called', () => { for (const m of paths) if (m.works) assert.ok(m.ev.filter(e => e.seg && e.way.at(-1) === m.o.client).every(e => e.seg.src === L.IP.VIP)); });
test('TCP numbers add up', () => {
  for (const m of paths) { const next = {}; for (const e of m.ev) if (e.seg && e.seg.flags !== 'RST') { const g = e.seg, a = `${g.src}:${g.sport}`, k = a + '>' + g.dst + e.way[0], n = (g.lines ? L.size(g.lines) + (g.body || '').length : 0) + (g.line ? g.line.length + 2 : 0) + (g.flags.includes('SYN') ? 1 : 0); if (next[k] !== undefined) assert.equal(g.seq, next[k], JSON.stringify(m.o)); next[k] = g.seq + n; } }
});
test('health checks: what they see, when they act', () => {
  const r = (fail, check, algo = 'rr') => H.run({ fail, check, algo });
  assert.equal(r('process', 'tcp').down, 8); assert.equal(r('power', 'tcp').down, 10); assert.equal(r('process', 'tcp').up, 22);
  for (const c of ['tcp', 'page']) assert.equal(r('app', c).down, undefined); assert.equal(r('app', 'deep').down, 8);
  assert.ok(r('db', 'deep').errors() > r('db', 'tcp').errors(), 'a check through to the database makes a shared fault worse');
  assert.ok(r('app', 'tcp', 'lc').share > 50 && r('app', 'tcp').share < 40, 'least connections prefers the server that fails fast');
  assert.ok(r('power', 'none', 'lc').share < r('power', 'none').share);
  for (const m of health) for (const q of m.reqs) { if (q.s) assert.ok(m.state(q.s, q.t)); else assert.equal(q.got, '503'); if (q.t < H.FAULT || q.t > 23) assert.equal(q.got, 'ok'); }
});
test('sites: outages', () => {
  const r = (steer, tied, fail) => S.run({ steer, tied, fail });
  assert.equal(r('ttl30', true, 'svc').outage, 20); assert.equal(r('ttl300', true, 'site').outage, 290); assert.equal(r('pin', true, 'svc').outage, Infinity); assert.equal(r('any', true, 'svc').outage, 6);
  assert.equal(r('any', false, 'svc').outage, Infinity, 'the route outlives the service'); assert.equal(r('any', false, 'site').outage, 1);
  assert.ok(r('ttl30', true, 'path').openKept); assert.ok(!r('any', true, 'path').openKept); assert.equal(r('any', false, 'svc').last.route, 'E');
  for (const m of sites) m.ev.reduce((a, e) => { assert.ok(e.t >= a); return e.t; }, 0);
});
test('narration is clean', () => { const t = [...paths, ...sites].flatMap(m => m.ev.map(e => e.note)).concat(health.flatMap(m => m.notes.map(n => n.text))); for (const x of t) { assert.ok(x && !/undefined|NaN|  |—|Infinity/.test(x), x); assert.ok(x.split(/[.?] /).length <= 5, x); } });
test('the PROXY line is what HAProxy sends', () => { const e = go('l4').ev.find(e => e.seg?.line), b = P.path(e, 'l4').bytes; assert.equal(String.fromCharCode(...b.slice(54)), 'PROXY TCP4 10.0.50.7 10.0.20.10 40001 80\r\n'); });
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const m of paths) m.ev.filter(e => e.way).forEach(e => put(P.path(e, m.o.mode)));
  for (const want of ['tcp', 'page', 'deep', 'home', 'cart']) for (const code of want === 'tcp' ? ['L4OK', 'L4CON', 'L4TOUT'] : ['L7OK', 'L4CON', 'L4TOUT', 'L7STS']) { const port = 42000 + seen.size; put(P.talk('S1', 'ask', want, code, port)); if (code !== 'L4TOUT') put(P.talk('S1', 'answer', want, code, port)); }
  for (const m of sites) m.ev.filter(e => e.kind).forEach(e => put(P.site(e)));
  const list = [...seen.values()]; T.wellFormed(list);
  /* The list mixes many runs of the same connection. Servers that fight over one address are one of the faults on show. */
  const text = T.judge(list, { allow: ['Duplicate IP address configured', 'Connection reset (RST)', 'not captured', "ACKed segment that wasn't captured"] }), has = T.has(text);
  has(/X-Forwarded-For: 10\.0\.50\.7/i); has(/GET \/ready/); has(/500/); has(/10\.9\.9\.80\/32/); has(/Time to live: 300\b/i); has(/Address: 10\.2\.0\.80/i); has(/65102/);
});
