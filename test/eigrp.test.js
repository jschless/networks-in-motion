const test = require('node:test'), assert = require('node:assert');
const E = require('../src/js/eigrp.js'), P = require('../src/js/eigrp-packets.js'), T = require('./tshark.js');
const rng = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/* Independent of the model: Bellman-Ford over the links that are up. */
function shortest(sim) {
  const d = Object.fromEntries([...sim.ids, 'N'].map(id => [id, Infinity])); d.N = 0;
  for (let i = 0; i <= sim.ids.length; i++) for (const l of Object.values(sim.L)) if (!l.down) { d[l.a] = Math.min(d[l.a], d[l.b] + l.cost); if (l.b !== 'N') d[l.b] = Math.min(d[l.b], d[l.a] + l.cost); }
  return d;
}
/* Every neighbor a router could use at this moment: the frozen successor while active, if it still offers a route, any feasible neighbor while passive. */
const next = r => (r.o !== null ? (r.s && r.D < Infinity ? [r.s] : []) : Object.keys(r.n).filter(k => r.n[k].up && r.n[k].rd < r.FD));
function loop(sim) {
  const seen = {}, walk = id => { if (id === 'N' || seen[id] === 2) return false; if (seen[id] === 1) return true; seen[id] = 1; const bad = next(sim.R[id]).some(walk); seen[id] = 2; return bad; };
  return sim.ids.some(walk);
}
function random(seed) {
  const r = rng(seed), n = 4 + Math.floor(r() * 5), nodes = [...Array(n)].map((_, i) => 'R' + (i + 1)), cost = () => 1 + Math.floor(r() * 30), links = [], has = new Set();
  const add = (a, b) => { const id = a + '-' + b; if (a !== b && !has.has(id) && !has.has(b + '-' + a)) { has.add(id); links.push({ id, a, b, cost: cost() }); } };
  for (let i = 1; i < n; i++) add(nodes[Math.floor(r() * i)], nodes[i]); for (let i = 0; i < n; i++) add(nodes[Math.floor(r() * n)], nodes[Math.floor(r() * n)]);
  links.push({ id: nodes[n - 1] + '-N', a: nodes[n - 1], b: 'N', cost: cost() });
  return { r, cost, sim: new E.Sim({ nodes, links, latency: () => 0.1 + r() * 5 }) };
}
const settled = (sim, why) => { const d = shortest(sim); for (const id of sim.ids) { const j = sim.R[id]; assert.equal(j.o, null, `${why}: ${id} still active`); assert.equal(j.D, d[id], `${why}: ${id}`); assert.ok(j.FD <= j.D); for (const k in j.n) assert.ok(!j.n[k].wait && !j.n[k].owe, why); } };

test('DUAL ends on the shortest paths and never forms a loop, whatever changes and whenever', () => {
  let events = 0, active = 0, again = 0;
  for (let seed = 1; seed <= 3000; seed++) {
    const { r, cost, sim } = random(seed), links = Object.values(sim.L);
    sim.watch = s => { events++; if (loop(s)) assert.fail(`loop, seed ${seed} at ${s.now}`); };
    if (seed % 2) { sim.run(); settled(sim, `seed ${seed} start`); }
    for (let i = 0; i < 12; i++) {
      const l = links[Math.floor(r() * links.length)]; if (l.down) sim.restore(l.id); else if (r() < 0.5) sim.cut(l.id); else sim.price(l.id, cost()); sim.watch(sim);
      /* Half of the changes arrive while the last one is still being worked out. */
      if (r() < 0.5) sim.run(sim.now + r() * 8); else { sim.run(); settled(sim, `seed ${seed} change ${i}`); }
      sim.acts.forEach(a => { active += a.what === 'active'; again += a.what === 'again'; }); sim.acts = [];
    }
    sim.run(); settled(sim, `seed ${seed} end`);
  }
  assert.ok(events > 1e5 && active > 5000 && again > 50, `${events} events, ${active} times active, ${again} repeated`);
});

test('without the feasibility condition the same runs do loop, so the check above can fail', () => {
  class Naive extends E.Sim { pick(j) { const up = Object.keys(j.n).filter(k => j.n[k].up), min = Math.min(Infinity, ...up.map(k => this.via(j, k))); return min === Infinity ? null : { k: up.find(k => this.via(j, k) === min), d: min }; } }
  let loops = 0;
  for (let seed = 1; seed <= 200; seed++) { const { sim } = random(seed), bad = new Naive({ nodes: sim.ids, links: Object.values(sim.L), latency: () => 1 }); bad.run(60); const owner = Object.keys(bad.L).pop(); bad.cut(owner); let hit = false;
    bad.watch = s => { for (const id of s.ids) { let at = id, n = 0; while (at && at !== 'N' && n++ < 20) at = s.R[at].D < Infinity ? s.R[at].s : null; if (at && at !== 'N') hit = true; } }; bad.run(bad.now + 12); loops += hit; }
  assert.ok(loops > 50, `${loops} loops`);
});
test('stubs and summaries keep queries away and still end on usable paths', () => {
  for (let seed = 1; seed <= 500; seed++) {
    const { r, sim } = random(seed), links = Object.values(sim.L), owner = links.at(-1).a, stubs = sim.ids.filter(id => id !== owner && r() < 0.4), s = new E.Sim({ nodes: sim.ids, links, latency: () => 0.1 + r() * 5, stubs });
    s.run(); for (let i = 0; i < 6; i++) { const l = links[Math.floor(r() * links.length)]; if (s.L[l.id].down) s.restore(l.id); else s.cut(l.id); s.watch = x => assert.ok(!loop(x)); s.run(); }
    assert.ok(!s.log.some(m => m.type === 'query' && stubs.includes(m.to)), 'a stub was queried');
    const d = Object.fromEntries(s.ids.map(id => [id, Infinity])); for (let i = 0; i <= s.ids.length; i++) for (const l of Object.values(s.L)) if (!l.down) for (const [a, b] of [[l.a, l.b], [l.b, l.a]]) if (a !== 'N') d[a] = Math.min(d[a], (b === 'N' ? 0 : stubs.includes(b) ? Infinity : d[b]) + l.cost);
    for (const id of s.ids) assert.equal(s.R[id].D, d[id], `seed ${seed} ${id}`);
  }
});
test('the nearest neighbor must be feasible, a feasible successor alone is not enough', () => {
  const far = E.dual([{ id: 'R1-R3', cost: 40 }, { id: 'R1-R2', cut: true }]), before = far.steps[0].snap.R.R1;
  assert.equal(E.verdict(before, 'R3'), 'feasible successor'); assert.equal(far.steps[1].snap.R.R1.o, 1); assert.deepEqual([far.steps.at(-1).snap.R.R1.s, far.steps.at(-1).snap.R.R1.D], ['R5', 45]);
});
test('figure 1: the three failures', () => {
  const at = k => E.dual(E.PRESET[k]), end = m => m.steps.at(-1).snap.R.R1;
  assert.equal(at('ready').asked, 0); assert.deepEqual([end(at('ready')).D, end(at('ready')).FD], [40, 30]);
  assert.equal(at('ask').asked, 2); assert.deepEqual([end(at('ask')).s, end(at('ask')).D, end(at('ask')).FD], ['R3', 50, 50]); assert.match(E.verdict(at('ask').steps[0].snap.R.R1, 'R3'), /30 equals 30/);
  assert.ok(Object.values(at('gone').steps.at(-1).snap.R).every(r => r.s === null && r.o === null));
  assert.equal(E.verdict(at('gone').steps[0].snap.R.R1, 'R5'), 'no, 35 is over 30');
});
test('figure 2: who is asked, for how long, and who is dropped', () => {
  const want = { 'none none': [0.04, 4, null], 'none S2': [180, 3, 'S2'], 'none X': [180, 4, 'X'], 'summary none': [0.02, 3, null], 'summary S2': [180, 3, 'S2'], 'summary X': [0.02, 3, null], 'stub none': [0.02, 1, null], 'stub S2': [0.02, 1, null], 'stub X': [0.02, 1, null] };
  for (const [key, [out, asked, lost]] of Object.entries(want)) { const [shield, silent] = key.split(' '), m = E.reach({ shield, silent }); assert.ok(Math.abs(m.out - out) < 0.05, `${key} ${m.out}`); if (out < 1) assert.ok(Math.abs(m.out - out) < 1e-6); assert.equal(m.asked.length, asked, key); assert.equal(m.lost?.with ?? null, lost, key); assert.equal(m.steps.at(-1).snap.R.HQ1.s, 'HQ2'); }
  const x = E.reach({ shield: 'none', silent: 'X' }).steps.flatMap(s => s.msgs).filter(m => /sia/.test(m.type)); assert.deepEqual(x.map(m => m.type + m.from), ['siaqHQ1', 'siaqS2', 'siarS2', 'siaqHQ1']);
});
test('figure 3: metric, feasibility and variance', () => {
  assert.equal(E.classic([1e6], [2]), 3072); assert.equal(E.classic([1e4], [100]), 281600); assert.equal(E.metric(10), 5120);
  const on = v => E.share(E.LINKS, v).on; assert.deepEqual(on(1), ['R2']); assert.deepEqual(on(2), ['R2', 'R3']); assert.deepEqual(on(10), ['R2', 'R3']);
  const m = E.share(E.LINKS, 2); assert.deepEqual(m.rows.map(r => Math.round(r.part * 100)), [65, 35, 0]);
  const fixed = E.share({ ...E.LINKS, 'R4-R5': { bw: 100, delay: 10 } }, 2); assert.equal(fixed.rows[2].rd, 28416); assert.ok(fixed.rows[2].on);
  const r = rng(7), rnd = () => ({ bw: [1, 10, 50, 100, 1000][Math.floor(r() * 5)], delay: 1 + Math.floor(r() * 200) });
  for (let i = 0; i < 3000; i++) { const s = E.share(Object.fromEntries(Object.keys(E.LINKS).map(k => [k, rnd()])), 1 + Math.floor(r() * 10)); assert.ok(s.rows.find(x => x.best).safe); assert.ok(s.rows.every(x => !x.on || x.rd < s.fd)); assert.ok(Math.abs(s.rows.reduce((n, x) => n + x.part, 0) - 1) < 1e-9); assert.ok(s.notes.every(t => t && !/undefined|NaN/.test(t))); }
});
const runs = () => [...Object.values(E.PRESET), [{ id: 'R1-R3', cost: 40 }, { id: 'R1-R2', cut: true }], [{ id: 'R4-N', cut: true }, { id: 'R4-N', up: true }], ...E.BASE.flatMap(l => [[{ id: l.id, cut: true }], [{ id: l.id, cost: l.cost + 30 }], [{ id: l.id, cut: true }, { id: l.id, up: true }]])].map(E.dual).concat(['none', 'summary', 'stub'].flatMap(shield => ['none', 'S2', 'X'].map(silent => E.reach({ shield, silent }))));
test('narration and device output are clean and agree with the model', () => {
  for (const m of runs()) for (const s of m.steps) {
    assert.ok(s.note && !/undefined|NaN|Infinity/.test(s.note)); assert.ok(s.note.split(/[.?] /).length <= 6 && s.note.split(' ').length <= 75, s.note);
    for (const r of Object.values(s.snap.R)) { const out = E.topology(r, 90).map(x => x.text).join('\n'); assert.ok(!/undefined|NaN/.test(out)); assert.equal(/^A /m.test(out), r.o !== null); if (r.o === null && r.s) assert.match(out, new RegExp(`FD is ${E.metric(r.FD)}`)); }
  }
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const m of runs()) for (const x of m.steps.flatMap(s => s.msgs)) { put(P.msg(x)); put(P.ack(x)); }
  put(P.hello('R2', 'R1')); put(P.hello('S1', 'HQ1', { stub: true }));
  const all = [...seen.values()]; T.wellFormed(all); const text = T.judge(all), has = T.has(text);
  assert.ok(!/checksum[^\n]*(incorrect|bad: true)/i.test(text));
  for (const [n, name] of [[1, 'update'], [3, 'query'], [4, 'reply'], [5, 'hello'], [10, 'sia'], [11, 'sia']]) has(new RegExp(`opcode: [^\\n]*(${name}[^\\n]*\\(${n}\\)|${n}\\b)`, 'i'));
  has(/autonomous system[^\n]*100\b/i); has(/hold time[^\n]*15\b/i); has(/k1[^\n]*1\b/i); has(/scaled delay[^\n]*(4294967295|infinity)/i); has(/scaled delay[^\n]*10240\b/i); has(/scaled bw[^\n]*2560\b/i); has(/mtu[^\n]*1500\b/i); has(/destination[^\n]*10\.9\.0\.0/i); has(/prefix length[^\n]*24\b/i);
  has(/stub options/i); has(/active[^\n]*(set|true)/i); has(/224\.0\.0\.10/);
  const r = P.msg({ type: 'reply', from: 'R3', to: 'R1', d: 30, hops: 1, n: 1 }).bytes; assert.deepEqual(r.slice(54, 58), [1, 2, 0, 28]); assert.deepEqual(r.slice(62, 70), [0, 0, 0x1e, 0, 0, 0, 0x0a, 0]);
});
