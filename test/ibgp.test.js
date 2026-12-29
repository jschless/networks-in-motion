const test = require('node:test'), assert = require('node:assert');
const I = require('../src/js/ibgp.js'), P = require('../src/js/ibgp-packets.js'), T = require('./tshark.js');
const base = { mesh: 'rr', nh: 'self', clients: 'all', core: 'bgp', cut: [], down: [] }, sp = o => I.spread({ ...base, ...o });
const has = (m, ids) => assert.deepEqual(I.FIVE.filter(x => m.net.best(x)), ids), out = (m, ids) => assert.deepEqual(['R2', 'R3', 'R4', 'R5'].filter(x => m.net.forward(x).end === 'out'), ids);
const each = (keys, fn) => { const go = (o, [k, ...rest]) => (k ? keys[k].forEach(v => go({ ...o, [k]: v }, rest)) : fn(o)); go({}, Object.keys(keys)); };

test('an iBGP route is not passed on, so only direct peers of the border router hear it', () => {
  const m = sp({ mesh: 'partial' }); has(m, ['R1', 'R2', 'R3']); out(m, ['R2', 'R3']); assert.equal(m.net.sessions.length, 5);
  const f = sp({ mesh: 'full' }); has(f, I.FIVE); assert.equal(f.net.sessions.length, 10); assert.equal(f.net.log.length, 4);
});
test('an outside next hop makes the route unusable, and a reflector doesn’t pass it on', () => {
  const f = sp({ mesh: 'full', nh: 'keep' }); has(f, ['R1']); assert.equal(f.net.paths('R5').length, 1); assert.match(f.net.show('R5').join('\n'), /no best path[\s\S]*192\.0\.2\.1 \(inaccessible\)/);
  const r = sp({ nh: 'keep' }); has(r, ['R1']); assert.equal(r.net.paths('R3').length, 1); assert.equal(r.net.paths('R5').length, 0);
  for (const mesh of ['full', 'rr']) { const g = sp({ mesh, nh: 'igp' }); has(g, I.FIVE); assert.equal(g.net.best('R5').nh, '192.0.2.1'); out(g, ['R2', 'R3', 'R4', 'R5']); }
});
test('RFC 4456 section 6: a client’s route goes to all, a non-client’s only to clients', () => {
  has(sp({}), I.FIVE); has(sp({ clients: 'one' }), I.FIVE); has(sp({ clients: 'two' }), ['R1', 'R2', 'R3', 'R4']);
  const p = sp({}).net.best('R5'); assert.deepEqual([p.nh, p.orig, p.list], ['10.255.0.1', '10.255.0.1', ['10.255.0.3']]);
});
test('a router without BGP on the path drops what others send', () => { const m = sp({ core: 'none' }); has(m, ['R1', 'R2', 'R3', 'R5']); assert.deepEqual(m.net.forward('R5'), { hops: ['R5', 'R4'], end: 'drop', at: 'R4' }); });
test('sessions between loopbacks survive a link failure', () => { const m = sp({ down: ['R2-R4'] }); has(m, I.FIVE); assert.deepEqual(m.net.forward('R5').hops, ['R5', 'R4', 'R3', 'R1', 'ISP']); has(sp({ down: ['R4-R5'] }), ['R1', 'R2', 'R3', 'R4']); });

test('redundant reflectors: who refuses what', () => {
  const same = I.redundant({ id: 'same', fault: 'none' }), own = I.redundant({ id: 'own', fault: 'none' }), no = m => m.net.log.filter(x => x.refused).map(x => `${x.from}>${x.to} ${x.refused}`).sort();
  assert.deepEqual(no(same), ['RR1>C1 originator', 'RR1>RR2 cluster', 'RR2>C1 originator', 'RR2>RR1 cluster']); assert.deepEqual(no(own), ['RR1>C1 originator', 'RR2>C1 originator']);
  assert.equal(same.net.paths('RR2').length, 1); assert.equal(own.net.paths('RR2').length, 2); assert.equal(own.net.best('RR2').from, 'C1'); assert.equal(own.net.best('C2').from, 'RR1');
});
test('redundant reflectors: failures', () => {
  const at = (id, fault) => I.redundant({ id, fault }).net;
  assert.equal(at('same', 'one').best('RR2'), null); assert.equal(at('same', 'one').best('C2').from, 'RR1'); assert.equal(at('own', 'one').best('RR2').from, 'RR1');
  assert.equal(at('same', 'two').best('C2'), null); assert.deepEqual(at('own', 'two').best('C2').list, ['10.255.0.2', '10.255.0.1']);
  for (const id of ['same', 'own']) assert.equal(at(id, 'dead').best('C2').from, 'RR2');
  const one = at('own', 'one'); assert.equal(one.paths('C2').length, 2); assert.equal(one.best('C2').from, 'RR1', 'the shorter cluster list wins before the peer address');
});
test('running message by message gives the same end as running at once', () => {
  for (const id of ['same', 'own']) { const m = I.redundant({ id, fault: 'none' }), n = new I.Net({ routers: Object.fromEntries(Object.entries(m.net.R).map(([k, r]) => [k, { rid: r.rid, cluster: r.cluster, nhs: r.nhs }])), links: m.net.links, exits: m.net.exits, sessions: m.net.sessions }).start(); assert.deepEqual(n.snap(), m.net.snap()); }
});

test('exits: a reflector hides the far exit, and crossed sessions loop', () => {
  const go = (design, down = []) => { const { net } = I.exits({ design, down }); return ['A', 'B'].map(x => { const f = net.forward(x); return f.end === 'out' ? f.at : f.end; }).join(); };
  assert.equal(go('full'), 'W,E'); assert.equal(go('one'), 'W,W'); assert.equal(go('add'), 'W,E'); assert.equal(go('near'), 'W,E'); assert.equal(go('cross'), 'loop,loop');
  for (const d of Object.keys(I.DESIGN)) { assert.equal(go(d, ['ISP-E']), 'W,W'); assert.equal(go(d, ['ISP-W']), 'E,E'); assert.equal(go(d, ['ISP-E', 'ISP-W']), 'drop,drop'); }
  assert.equal(go('cross', ['A-B']), 'drop,drop'); assert.equal(go('near', ['A-B']), 'W,E'); assert.equal(go('full', ['A-B']), 'W,E'); assert.equal(go('one', ['A-B']), 'W,drop');
  assert.equal(I.exits({ design: 'one', down: [] }).net.paths('B').length, 1); assert.equal(I.exits({ design: 'add', down: [] }).net.paths('B').length, 2);
});

/* Every packet that any figure can show. */
const all = new Map(), put = p => all.set(String(p.bytes), p);
const every = (m, scope) => { const net = m.net; m.ev.forEach(e => { (e.msgs || []).forEach(x => put(P.update(net, x.i === undefined ? x : net.log[x.i], scope))); if (e.from) put(P.update(net, e.pkt, scope)); else if (e.pkt) for (let i = 0; i < e.pkt.hops.length - 1; i++) put(P.data(e.pkt, i)); }); };
const notes = []; const say = m => m.ev.forEach(e => notes.push(e.note));
each({ mesh: ['partial', 'full', 'rr'], nh: ['keep', 'self', 'igp'], clients: ['all', 'one', 'two'], core: ['bgp', 'none'] }, o => { const m = sp(o); say(m); every(m, JSON.stringify(o)); });
each({ id: ['same', 'own'], fault: ['none', 'one', 'two', 'dead'] }, o => { const m = I.redundant(o); say(m); every(m, JSON.stringify(o)); });
each({ design: Object.keys(I.DESIGN), down: [[], ['ISP-E'], ['A-B'], ['W-RR']] }, o => { const m = I.exits(o); say(m); every(m, JSON.stringify(o)); });
test('narration has no holes', () => notes.forEach(n => { assert.doesNotMatch(n, /undefined|null|NaN|: \.|  /, n); assert.match(n, /[.?]$/); }));
test('packets', { skip: T.missing }, () => {
  const list = [...all.values()]; T.wellFormed(list); const has = T.has(T.judge(list));
  for (const r of [/Originator(_| )id: 10\.255\.0\.11\b/i, /Cluster list: .*10\.255\.0\.100\b/i, /Cluster list: .*10\.255\.0\.2 10\.255\.0\.1\b/i, /Next hop: 10\.255\.0\.1\b/i, /Next hop: 192\.0\.2\.1\b/i, /Local(_| )pref(erence)?: 100\b/i, /198\.51\.100\.0\/24/, /Withdrawn Routes/i, /Path (id|identifier): 2\b/i, /Time to live: 255\b/i, /Destination.*198\.51\.100\.10\b/i]) has(r);
});
