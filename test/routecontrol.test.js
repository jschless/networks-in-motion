const test = require('node:test'), assert = require('node:assert');
const R = require('../src/js/routecontrol.js'), M = require('../src/js/routecontrol-map.js'), B = require('../src/js/routecontrol-pbr.js'), P = require('../src/js/routecontrol-packets.js'), T = require('./tshark.js');
const runs = []; for (const origin of ['ext', 'int']) for (const seed of ['good', 'bad']) for (const fix of R.FIXES) runs.push(R.run({ origin, seed, fix }));
const get = (origin, seed, fix) => runs.find(m => m.o.origin === origin && m.o.seed === seed && m.o.fix === fix), clean = t => { assert.ok(t.length > 10 && !/undefined|NaN|\[object|null|Infinity/.test(t), t); assert.ok(t.split(/[.?] /).length <= 4, t); };

test('EIGRP metrics follow the classic formula', () => {
  assert.equal(R.metric({ bw: 1000000, dly: 1 }), 2816); assert.equal(R.metric({ bw: 100000, dly: 10 }), 28160); assert.equal(R.metric({ bw: 10000, dly: 1000 }), 512000);
});
test('unfixed, external, better metric: a loop while X is alive, for the stated reason', () => {
  for (const fix of ['none', 'half']) {
    const m = get('ext', 'good', fix); assert.equal(m.mid.way.end, 'ttl'); assert.deepEqual([...m.mid.way.loop].sort(), ['B1', 'B2', 'R1', 'R2']); assert.equal(m.mid.way.hops.length, R.TTL + 1);
    assert.deepEqual([m.mid.rib.B2.src, m.mid.rib.B2.ad, m.mid.rib.R2.via, m.mid.rib.B1.src], ['ospf', 110, 'B2', 'eigrp']);
    const turn = m.steps.find(s => s.changed.includes('B2') && s.state.rib.B2.src === 'ospf'); assert.ok(!turn.state.on.B2, 'B2 is fooled by distance before it redistributes anything');
    assert.deepEqual(m.ghosts, R.RS, 'after X dies, everybody still believes in it'); assert.equal(m.end.way.end, 'ttl'); assert.ok(m.quiet, 'and nothing is left that could change that');
  }
});
test('unfixed, worse metric: no loop, only a detour', () => { const m = get('ext', 'bad', 'none'); assert.deepEqual(m.mid.way.hops, ['H', 'B2', 'R1', 'B1', 'R2', 'R3', 'X']); assert.equal(m.end.way.end, 'none'); });
test('tags and prefix lists stop the feedback but not the detour', () => {
  for (const fix of ['tags', 'prefix']) for (const seed of ['good', 'bad']) { const m = get('ext', seed, fix); assert.equal(m.mid.way.hops.length, 7); assert.equal(m.mid.rib.B2.src, 'ospf'); assert.ok(m.steps.every(s => !s.state.topo.B2.local && !s.state.topo.B1.local), 'nothing goes back'); assert.deepEqual(m.ghosts, []); }
});
test('distance fixes the path. Without tags there is feedback for a moment after X dies', () => {
  for (const fix of ['distance', 'both']) { const m = get('ext', 'good', fix); assert.deepEqual(m.mid.way.hops, ['H', 'B2', 'R2', 'R3', 'X']); assert.deepEqual(m.ghosts, []); assert.equal(m.steps.some(s => s.state.topo.B1.local || s.state.topo.B2.local), fix === 'distance'); }
});
test('an internal EIGRP route is protected by distance 90', () => { for (const fix of R.FIXES) for (const seed of ['good', 'bad']) { const m = get('int', seed, fix); assert.equal(m.mid.way.hops.length, 5); assert.equal(m.mid.rib.B2.ad, 90); assert.deepEqual(m.ghosts, []); } });
test('results that depend on timers: the fixes always end clean, the unfixed loop never does, and the detour case can go either way', () => {
  const seen = {};
  for (const fix of R.FIXES) for (const seed of ['good', 'bad']) for (const eigrp of [2, 10, 30]) for (const flood of [2, 10, 30]) for (const spf of [0, 5, 50, 200]) for (const again of [100, 1000, 5000]) { let end; try { end = R.run({ fix, seed, wait: { eigrp, flood, spf, again } }).ghosts.length > 0; } catch (e) { assert.equal(e.message, 'no end'); end = 'endless'; } (seen[fix + seed] ??= new Set()).add(end); }
  for (const f of ['tags', 'prefix', 'distance', 'both']) for (const s of ['good', 'bad']) assert.deepEqual([...seen[f + s]], [false], f + s);
  assert.deepEqual([...seen.nonegood], [true]); assert.deepEqual([...seen.nonebad].map(String).sort(), ['endless', 'false', 'true'], 'clean, a lasting ghost, or routers that chase each other without end');
});
test('no border uses its own LSA, no route is advertised to the router it points to, and every sentence is clean', () => {
  for (const m of runs) { for (const s of m.steps) { clean(s.notes.join(' ')); for (const b of R.BORDERS) if (s.state.rib[b]?.src === 'ospf') assert.ok(!s.state.rib[b].adv.includes(b)); for (const x of s.moves) if (x.info && x.kind === 'update') assert.notEqual(s.state.topo[x.from].succ, x.to); } }
});

test('prefix lists: length ranges', () => {
  const l = (prefix, x, p) => M.lineHits({ prefix, ...x }, p);
  assert.ok(l('10.2.0.0/16', {}, '10.2.0.0/16')); assert.ok(!l('10.2.0.0/16', {}, '10.2.1.0/24')); assert.ok(l('10.2.0.0/16', { le: 24 }, '10.2.0.0/16')); assert.ok(!l('10.2.0.0/16', { le: 24 }, '10.2.1.128/25'));
  assert.ok(!l('10.2.0.0/16', { ge: 24 }, '10.2.0.0/16')); assert.ok(l('10.2.0.0/16', { ge: 24 }, '10.2.1.128/25')); assert.ok(!l('10.2.0.0/16', { le: 32 }, '10.3.0.0/24')); assert.ok(l('0.0.0.0/0', { le: 32 }, '192.0.2.0/24')); assert.ok(!l('0.0.0.0/0', {}, '192.0.2.0/24'));
});
test('route map: first match, implicit deny, and a deny inside a prefix list is only a miss', () => {
  const at = (o, p) => { const w = M.walk(M.build(o), M.ROUTES.find(r => r.p === p)); return `${w.act} ${w.seq}`; };
  assert.equal(at({}, '10.2.1.0/24'), 'permit 20'); assert.equal(at({}, '10.2.9.0/24'), 'deny null'); assert.equal(at({}, '10.2.1.128/25'), 'deny null'); assert.equal(at({}, '10.2.7.0/24'), 'deny 10'); assert.equal(at({}, '0.0.0.0/0'), 'permit 30');
  assert.equal(at({ wide: true }, '10.2.9.0/24'), 'permit 30'); assert.equal(at({ order: ['tag', 'sites', 'dflt', 'rest'] }, '10.2.9.0/24'), 'permit 40'); assert.equal(at({ order: ['sites', 'tag', 'dflt'] }, '10.2.7.0/24'), 'permit 10'); assert.equal(at({ acts: { sites: 'deny' } }, '10.2.1.0/24'), 'deny 20');
  for (const size of Object.keys(M.SIZES)) for (const wide of [true, false]) for (const order of [['tag', 'sites', 'dflt'], ['sites', 'tag', 'dflt', 'rest'], ['rest', 'tag', 'sites', 'dflt']]) for (const sites of ['permit', 'deny']) { const m = M.build({ size, wide, order, acts: { sites } }); M.ROUTES.forEach(r => clean(M.note(m, r))); }
});

test('PBR: what each policy does with inside traffic and with a dead next hop', () => {
  const ends = o => B.run(o).steps.filter(s => s.pkt).map(s => `${s.pkt.from}${s.pkt.to} ${s.pkt.via} ${s.pkt.end}`);
  assert.deepEqual(ends({}), ['AS R3 ok', 'AD R3 noroute', 'BS R2 ok', 'AS R3 dead', 'AS R3 dead', 'BS R2 ok']);
  assert.deepEqual(ends({ policy: 'except', check: 'track' }), ['AS R3 ok', 'AD R4 ok', 'BS R2 ok', 'AS R3 dead', 'AS R2 ok', 'BS R2 ok']);
  assert.equal(ends({ policy: 'default' })[1], 'AD R4 ok'); assert.equal(ends({ policy: 'default' })[4], 'AS R3 dead'); assert.equal(ends({ fault: 'link' })[3], 'AS R2 ok');
  for (const policy of ['plain', 'except', 'default']) for (const fault of ['far', 'link']) for (const check of ['none', 'track']) B.run({ policy, fault, check }).steps.forEach(s => clean(s.note));
});

test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p); let n = 0;
  for (const m of runs) { const own = new Set(); for (const s of m.steps) { for (const x of s.moves) { const k = JSON.stringify(x); if (!own.has(k)) { own.add(k); const p = P.message({ ...x, n: ++n }); if (!seen.has(k)) seen.set(k, p); } } if (s.kind === 'probe') s.way.hops.slice(0, -1).forEach((_, i) => put(P.hop(s.way.hops, i))); } }
  for (const policy of ['plain', 'except', 'default']) B.run({ policy, check: 'track' }).steps.forEach(s => s.pkt && s.pkt.path.slice(0, -1).forEach((_, i) => put(P.policy(s.pkt, i)))); put(P.probe());
  const all = [...seen.values()]; T.wellFormed(all); const has = T.has(T.judge(all));
  has(/External Route Tag: 90\b/i); has(/External Route Tag: 0\b/i); has(/LS Age[^\n]*: 3600/i); has(/Advertising Router: 11\.11\.11\.11/); has(/Autonomous System[^\n]*: 100\b/i);
  has(/Opcode: [^\n]*3/i); has(/Opcode: [^\n]*4/i); has(/Tag: 110\b/i); has(/Originating RouterID: 12\.12\.12\.12/i); has(/10\.2\.50\.0\/24/); has(/Scaled Delay: 256\b/i); has(/Scaled BW: 2560\b/i);
  /* The bytes that matter, against our own packet. */
  const field = (p, n) => { const f = p.layers.flatMap(l => l.fields).filter(x => x.n === n).pop(); return p.bytes.slice(f.o, f.o + f.l); }, first = (m, k) => m.steps.flatMap(s => s.moves).find(x => x.kind === k);
  assert.deepEqual(field(P.message(first(get('ext', 'good', 'tags'), 'lsa')), 'External route tag'), [0, 0, 0, 90]); assert.deepEqual(field(P.message(first(get('ext', 'good', 'none'), 'lsa')), 'External route tag'), [0, 0, 0, 0]); assert.deepEqual(field(P.message(first(get('ext', 'bad', 'none'), 'query')), 'Scaled delay'), [255, 255, 255, 255]);
});
