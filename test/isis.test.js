const test = require('node:test'), assert = require('node:assert');
const I = require('../src/js/isis.js'), A = require('../src/js/isis-areas.js'), P = require('../src/js/isis-packets.js'), T = require('./tshark.js');
const clean = (s, most = 5) => { assert.ok(s && !/undefined|NaN|null|\[object/.test(s), s); assert.ok(s.split(/[.?] /).length <= most, s); };
const adjs = []; for (const l1 of ['1', '2', '12']) for (const l2 of ['1', '2', '12']) for (const area of ['same', 'other']) for (const mtu of ['1500', '1400']) for (const pad of ['on', 'off']) adjs.push(I.adjacency({ l1, l2, area, mtu, pad, ...P.sizes }));
const get = o => adjs.find(m => Object.entries({ l1: '12', l2: '12', area: 'same', mtu: '1500', pad: 'on', ...o }).every(([k, v]) => m.o[k] === v));
const pris = [[64, 64, 64], [64, 100, 64], [100, 64, 64], [0, 0, 0], [117, 117, 0], [64, 64, 100]].map(([R1, R2, R3]) => ({ R1, R2, R3 }));
const lans = pris.flatMap(pri => ['ok', 'loss', 'dead', 'raise'].map(event => I.lan({ link: 'lan', event, pri }))), p2ps = ['ok', 'loss'].map(event => I.lan({ link: 'p2p', event, pri: pris[0] }));

test('levels: level 1 needs a common area, level 2 doesn’t', () => {
  assert.deepEqual(get({}).up, [1, 2]); assert.deepEqual(get({ area: 'other' }).up, [2]);
  assert.equal(get({ l1: '1', area: 'other' }).why, 'area'); assert.equal(get({ l1: '1', l2: '2' }).why, 'level'); assert.deepEqual(get({ l1: '1' }).up, [1]); assert.deepEqual(get({ l1: '2', area: 'other' }).up, [2]);
  for (const m of adjs) { const end = m.ev.at(-1).state, up = m.up.length && !m.giant; assert.equal(end.R1.startsWith('Up'), !!up); assert.equal(end.R2.startsWith('Up'), !!up); m.ev.forEach(e => clean(e.note)); }
});
test('MTU: padding stops the adjacency, no padding hides the fault', () => {
  const on = get({ mtu: '1400' }), off = get({ mtu: '1400', pad: 'off' });
  assert.deepEqual(on.ev.at(-1).state, { R1: 'Init', R2: 'Down' }); assert.ok(off.stuck); assert.equal(off.ev.at(-1).state.R2, 'Up');
  assert.ok(P.sizes.big > 1400 && P.sizes.big <= 1500 && P.sizes.small < 100, JSON.stringify(P.sizes));
});
test('DIS: priority, then MAC address. Zero still counts', () => {
  assert.equal(I.elect({ R1: 64, R2: 64, R3: 64 }, ['R1', 'R2', 'R3']), 'R3'); assert.equal(I.elect({ R1: 65, R2: 64, R3: 64 }, ['R1', 'R2', 'R3']), 'R1'); assert.equal(I.elect({ R1: 0, R2: 0, R3: 0 }, ['R1', 'R2']), 'R2');
});
test('LAN: every scenario ends with equal databases', () => {
  for (const m of [...lans, ...p2ps]) {
    const live = m.on.filter(r => m.alive(r, m.end)); live.forEach(r => assert.deepEqual(m.db(r, m.end), m.db(live[0], m.end)));
    m.notes.forEach(n => clean(n.text)); assert.ok(m.log.every(e => e.t < m.end));
    const dis = m.dis(m.end).id;
    if (m.D) { assert.deepEqual(Object.keys(m.db(live[0], m.end)).filter(k => k.endsWith('.01')), [dis + '.01']); assert.equal(dis === m.D, ['ok', 'loss'].includes(m.o.event)); }
    if (m.o.event === 'dead') { const last = Math.max(...m.log.filter(e => e.from === m.D && e.kind === 'hello').map(e => e.t)); assert.ok(Math.abs(m.disLog.at(-1).t - last - I.DISHOLD) < 1e-9); assert.ok(m.log.every(e => e.from !== m.D || e.t <= I.AT)); }
  }
});
test('a lost LSP: the CSNP finds it on a LAN, the missing PSNP on a point-to-point link', () => {
  const l = I.lan({ link: 'lan', event: 'loss', pri: pris[0] }), p = p2ps[1], kinds = m => m.log.filter(e => e.t >= I.AT && e.kind !== 'hello').map(e => e.kind).join();
  assert.equal(kinds(l), 'lsp,csnp,psnp,lsp'); assert.equal(l.log.find(e => e.kind === 'psnp').seq, 0x11); assert.equal(kinds(p), 'lsp,lsp,psnp'); assert.equal(p.log.find(e => e.again).t, I.AT + I.RETRY);
  assert.equal(l.db('R2', 12).R1 ?? l.db('R2', 12)['R1.00'], 0x11);
});

const cfg = x => ({ cut: [], ol: 'none', leak: false, ...x }), end = x => A.change(cfg(x), cfg(x), null).v;
test('attached bit: the nearest exit, not the best path, until routes are leaked', () => {
  const a = end({}), b = end({ leak: true });
  assert.equal(a.go.path.join(), 'R1,R2,R4,R5,R6'); assert.equal(a.go.cost, 70); assert.equal(a.top.cost, 40); assert.equal(a.back.path.join(), 'R6,R5,R3,R1');
  assert.equal(b.go.path.join(), 'R1,R3,R5,R6'); assert.equal(b.go.cost, 40);
});
test('attached bit: cleared when the backbone is out of reach, kept when only part of it is', () => {
  const near = A.converge(cfg({ cut: ['R2-R4'] })).db, far = A.converge(cfg({ cut: ['R4-R5'] })).db;
  assert.equal(near['R2/1'].att, false); assert.equal(end({ cut: ['R2-R4'] }).go.path.join(), 'R1,R3,R5,R6');
  assert.equal(far['R2/1'].att, true); assert.equal(end({ cut: ['R4-R5'] }).go.at, 'R2'); assert.equal(end({ cut: ['R4-R5'], leak: true }).go.ok, true);
});
test('overload: no transit, adjacencies stay', () => {
  assert.equal(end({ ol: 'R2' }).go.path.join(), 'R1,R3,R5,R6'); assert.equal(end({ ol: 'R4' }).go.at, 'R2'); assert.ok(end({ ol: 'R4', leak: true }).go.ok);
  const { db } = A.converge(cfg({ ol: 'R4' })); assert.equal(db['R4/2'].nbrs.length, 2); assert.equal(A.routes(db, 'R2')['10.0.0.4'].cost, 10); assert.equal(A.routes(db, 'R2')['10.0.0.5'], undefined);
});
test('leaked routes carry the down bit and never go back up', () => {
  const { db } = A.converge(cfg({ leak: true, cut: ['R4-R5'] })); assert.ok(db['R3/1'].prefixes.find(p => p.p === A.GOAL).down); assert.ok(!db['R2/2'].prefixes.some(p => p.p === A.GOAL)); assert.equal(A.routes(db, 'R2')[A.GOAL].type, 'ia');
});
const cuts = A.LINKS.reduce((all, l) => all.concat(all.map(c => [...c, l.id])), [[]]), changes = [];
for (const leak of [false, true]) for (const ol of ['none', 'R2', 'R4']) for (const cut of cuts) { const c = { leak, ol, cut }; changes.push(A.change(cfg(), c, 'Something changes.'), A.change(c, cfg(), 'Something changes.')); }
test('every change settles, never loops and explains itself', () => {
  for (const m of changes) { /* Up to eight things change at once here. The figure changes one. */ m.steps.forEach(s => clean(s.text, 8)); for (const w of [m.v.go, m.v.back]) assert.ok(w.ok || w.why === 'none', w.why); if (m.v.go.ok) assert.ok(m.v.go.cost >= m.v.top.cost); }
});

test('one change at a time, as in the figure, takes a few sentences', () => {
  for (const leak of [false, true]) for (const ol of ['none', 'R2', 'R4']) for (const cut of cuts) { const c = { leak, ol, cut }, next = [{ ...c, leak: !leak }, ...['none', 'R2', 'R4'].map(o => ({ ...c, ol: o })), ...A.LINKS.map(l => ({ ...c, cut: cut.includes(l.id) ? cut.filter(x => x !== l.id) : [...cut, l.id] }))];
    next.forEach(n => A.change(c, n, 'A thing changes.', n.ol !== c.ol).steps.forEach(s => clean(s.text))); }
});

test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  adjs.forEach(m => m.ev.filter(e => e.from).forEach(e => put(P.adj(m, e)))); [...lans, ...p2ps].forEach(m => m.log.forEach(e => put(P.lan(m, e))));
  changes.forEach(m => m.steps.forEach(s => { if (s.kind === 'flood') s.hops.forEach(h => put(P.areaLsp(s.db[h.key], h.from, h.to))); if (s.v && s.kind !== 'rest') { s.v.go.path.slice(1).forEach((_, i) => put(P.leg(s.v.go.path, i))); if (s.v.go.ok) s.v.back.path.slice(1).forEach((_, i) => put(P.leg(s.v.back.path, i, true))); } }));
  const all = [...seen.values()]; T.wellFormed(all);
  assert.ok(all.every(p => !p.size || p.size <= 1500)); assert.ok(all.some(p => p.size === 1500) && all.some(p => p.size === 1400));
  const has = T.has(T.judge(all));
  for (const r of [/PDU type: .*\b(17|0x11)\b/i, /PDU type: .*\b(16|0x10)\b/i, /PDU type: .*\b20\b/i, /PDU type: .*\b18\b/i, /PDU type: .*\b25\b/i, /PDU type: .*\b27\b/i, /Holding timer: 30\b/i, /Holding timer: 10\b/i, /Priority: 74\b/i, /0100\.0000\.0003\.01/, /49\.0001/, /49\.0002/, /49\.0003/, /Sequence number: 0x0*12\b/i, /Remaining lifetime: 0\b/i, /Remaining lifetime: 1199\b/i, /Hostname: R3\b/i, /Metric: 40\b/i, /10\.0\.0\.6\/32/, /Distribution: Down/i, /10\.0\.50\.0\/24/, /10\.20\.169\.0/, /Adjacency state: .*Init/i])
    has(r);
  const text = T.judge(all.filter(p => p.layers.some(l => l.name === 'LSP'))), good = (text.match(/Checksum: 0x[0-9a-f]+ \[correct\]/gi) || []).length; assert.ok(good > 0 || /Checksum Status: Good/i.test(text));
});
