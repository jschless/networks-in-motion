const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/segroute.js'), P = require('../src/js/segroute-packets.js'), T = require('./tshark.js');
const pick = (o, i = 0) => { const k = Object.keys(o); return i === k.length ? [{}] : o[k[i]].flatMap(v => pick(o, i + 1).map(r => ({ [k[i]]: v, ...r }))); };
const A = pick({ fault: ['none', 'base', 'off', 'dup'], send: ['one', 'index', 'typed'] }), R = pick({ far: ['5', '10', '100'], tilfa: ['off', 'on'], avoid: ['off', 'on'] }), C = pick({ list: ['none', 'node', 'pin', 'flex'], color: ['100', '200'], event: ['none', 'cut'] });
const stacks = f => f.hops.map(h => h.pkt.labels.map(l => l.label).join(' ') || 'ip'), way = f => f.hops.map(h => h.to).join(' '), idx = (fault, send) => M.index({ fault, send });

test('a label is the first label of the router that reads it, plus the index', () => {
  assert.deepEqual(stacks(idx('none', 'one').f), ['ip', '16004', '16004', 'ip', 'ip']);
  assert.deepEqual(stacks(idx('base', 'one').f), ['ip', '16004', '18004', 'ip', 'ip']);
  assert.deepEqual(stacks(idx('base', 'index').f), ['ip', '16003 18004', '18004', 'ip', 'ip']);
  assert.equal(M.label({ base: { P1: 16000 }, size: 8000 }, 'P1', { idx: 7999 }), 23999); assert.equal(M.label({ base: { P1: 16000 }, size: 8000 }, 'P1', { idx: 8000 }), null);
});
test('what each fault breaks, and where', () => {
  const end = (f, s) => { const x = idx(f, s).f; return `${x.end} ${x.at}`; };
  assert.equal(end('base', 'typed'), 'nolabel P2'); assert.equal(end('off', 'one'), 'noroute P2'); assert.equal(end('off', 'typed'), 'nolabel P1'); assert.equal(end('dup', 'one'), 'noroute P1'); assert.equal(end('dup', 'typed'), 'nolabel P1');
  for (const f of ['off', 'dup']) assert.ok(idx(f, 'index').fell); assert.ok(!idx('dup', 'one').has);
});
test('the backup needs no label, a node, or a link, depending on one cost', () => {
  const b = far => M.repair({ far, tilfa: 'on', avoid: 'off' });
  assert.deepEqual([b('5').b.kind, b('5').list], ['lfa', [16004]]); assert.deepEqual([b('10').b.kind, b('10').list], ['node', [16006, 16004]]); assert.deepEqual([b('100').b.kind, b('100').list], ['adj', [24056, 16004]]);
  assert.deepEqual([b('100').b.p, b('100').b.q], ['P3', 'P4']); assert.ok(!b('10').b.Q.includes('P3')); assert.ok(!b('100').b.P.includes('P4'));
});
test('the backup follows the later path for any costs, while everyone else still uses the old map', () => {
  let seed = 7, used = 0; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n, kinds = new Set();
  for (let i = 0; i < 2000; i++) {
    const old = M.full().links; for (const id in old) old[id].cost = [1, 2, 3, 5, 10, 20, 50, 100][rnd(8)];
    for (const id of ['P1-P2', 'P1-P3', 'P3-P4', 'P2-P4']) for (const at of M.ENDS[id]) {
      const dest = ['P1', 'P3'].includes(at) ? 'PE2' : 'PE1', other = M.ENDS[id].find(x => x !== at), n = M.nexts(old, at, dest); if (n[0] !== other) continue;
      const b = M.backup(old, at, id, dest), net = M.full({ links: M.without(old, id), view: Object.fromEntries(M.RS.map(r => [r, old])) }), e = M.encode(net, at, [...b.segs, { node: dest }], b.nh); used++; kinds.add(b.segs.length);
      /* Walk the repaired packet by hand, always taking the first of several equal next hops, then the last. */
      for (const last of [0, 1]) { let r = e.nh, ls = [...e.labels]; const path = [at, r]; for (let k = 0; k < 12 && r !== dest; k++) { const x = M.entry(net, r, ls[0]); assert.ok(x, `${id} ${at} ${ls} at ${r}`); if (x.own) { ls.shift(); continue; } const to = last ? x.nh[x.nh.length - 1] : x.nh[0], o = x.adj ? 'pop' : x.outs[x.nh.indexOf(to)]; assert.ok(net.links[M.linkOf(r, to)].up, `${id} from ${at} uses the dead link`); o === 'pop' ? ls.shift() : (ls[0] = o); r = to; path.push(r); } assert.equal(r, dest); if (!last) assert.ok(path.length <= 6); }
    }
  }
  assert.ok(used > 1000 && kinds.size >= 2, `${used} ${[...kinds]}`);
});
test('outage, microloop and avoidance', () => {
  for (const s of R) { const m = M.repair(s); assert.ok(m.ok); assert.equal(m.lost, s.tilfa === 'on' ? 10 : 70, JSON.stringify(s)); assert.equal(m.loop, s.avoid === 'off' && s.far !== '5' ? 100 : 0, JSON.stringify(s)); }
  assert.match(way(M.repair({ far: '100', tilfa: 'on', avoid: 'off' }).steps.find(x => x.t === 70).f), /P3 P1 P3 P1/);
});
test('policies: a node leaves a choice, a link doesn’t, and algorithm 128 needs one label', () => {
  const rows = o => M.policy({ list: 'none', color: '100', event: 'none', ...o }).rows;
  assert.deepEqual(rows({}).map(r => [r.d, r.n]), [[34, 1]]); assert.deepEqual(rows({ list: 'node' }).map(r => [r.d, r.n]), [[19, 2], [44, 2]]); assert.deepEqual(rows({ list: 'pin' }).map(r => [r.d, r.n]), [[19, 3]]); assert.deepEqual(rows({ list: 'flex' }).map(r => [r.d, r.n]), [[19, 1]]);
  assert.deepEqual(rows({ list: 'pin', event: 'cut' }).map(r => r.d), [19, null, 34]); assert.deepEqual(rows({ list: 'node', event: 'cut' }).map(r => r.d), [19, 44, 44]); assert.deepEqual(rows({ list: 'flex', event: 'cut' }).map(r => r.d), [19, 34]);
  for (const list of ['node', 'pin', 'flex']) assert.deepEqual(rows({ list, color: '200' }).map(r => r.d), [34]);
  assert.deepEqual(stacks(M.policy({ list: 'pin', color: '100', event: 'none' }).steps[2].f).slice(1, 3), ['16005 24056 16004', '24056 16004']);
  assert.equal(M.policy({ list: 'flex', color: '100', event: 'none' }).steps[2].f.hops[1].pkt.labels[0].label, 16104);
});
test('header cost of SRv6', () => { assert.deepEqual([1, 3, 6].map(M.bytes), [{ mpls: 4, full: 64, reduced: 40, micro: 40 }, { mpls: 12, full: 96, reduced: 80, micro: 40 }, { mpls: 24, full: 144, reduced: 128, micro: 40 }]); });
test('narration is complete', () => { for (const t of [...A.map(M.index), ...R.map(M.repair), ...C.map(M.policy)]) for (const s of t.steps) assert.ok(s.note && !/undefined|NaN|null|Infinity/.test(s.note), s.note); });

test('packets', { skip: T.missing }, () => {
  const seen = new Set(), once = l => l.filter(p => { const k = p.bytes.join(); return !seen.has(k) && seen.add(k); });
  const flood = (net, x) => x.flood.flat().map(([a, b], i) => P.lsp(net, x.lsp || (i < 2 ? 'P1' : 'P2'), a, b, x.lsp ? 7 : 8));
  const all = once([...A.flatMap(s => { const m = M.index(s); return m.steps.flatMap(x => (x.lsp ? flood(m.net, x) : x.hop ? [P.hop(m.net, x.hop)] : [])); }), ...R.flatMap(s => M.repair(s).steps.flatMap(x => [...(x.flood ? flood(x.net, x) : []), ...x.f.hops.map(h => P.hop(x.net, h))])), ...C.flatMap(s => M.policy(s).steps.flatMap(x => (x.f ? x.f.hops.map(h => P.hop(x.net, h)) : x.bgp ? [P.route(+s.color), P.lsp(x.net, 'PE2', 'PE2', 'P2')] : [])))]);
  all.forEach(p => p.focus || p.look('LSP ID')); T.wellFormed(all); const text = T.judge(all), has = T.has(text);
  for (const r of [/(SID|Index|SID\/Label\/Index)[^\n]*\b(4|0x0*4)\b/i, /Algorithm[^\n]*\b128\b/i, /\b18000\b/, /\b16000\b/, /\b8000\b/, /\b24056\b/, /Label: 16004\b/i, /Label: 16104\b/i, /Label: 18004\b/i, /10\.255\.0\.4/, /Color[^\n]*(0x0064|\b100\b)/i]) has(r);
  assert.doesNotMatch(text, /checksum: [^\n]*incorrect/i);
});
