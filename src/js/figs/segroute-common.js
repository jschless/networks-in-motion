/* What the three segment routing figures share: the map, a packet running along its hops, and the forwarding table as IOS prints it. */
const SegrouteView = (() => {
  const { LO, PORT, N, RS, ENDS, linkOf, entry, addr, adj, stack } = Segroute;
  const map = { nodes: { PE1: { x: 0.18, y: 0.3, up: 1 }, P1: { x: 0.385, y: 0.3, up: 1 }, P2: { x: 0.615, y: 0.3, up: 1 }, PE2: { x: 0.82, y: 0.3, up: 1 }, P3: { x: 0.385, y: 0.78 }, P4: { x: 0.615, y: 0.78 } }, hosts: [{ id: 'A', x: 0.04, y: 0.3 }, { id: 'B', x: 0.96, y: 0.3 }] };
  const links = ids => [['A', 'PE1'], ...ids.map(id => ENDS[id]), ['PE2', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
  const edge = (a, b) => (a === 'A' || b === 'A' ? 'A-PE1' : a === 'B' || b === 'B' ? 'PE2-B' : linkOf(a, b));
  /* One dot that runs through f.hops while q goes from 0 to 1, and a cross where it ends badly. key(i) names hop i. */
  function run(f, q, key) {
    const n = f.hops.length, x = Math.min(n + 0.6, Math.max(0, q) * (n + 0.7)), i = Math.floor(x), last = f.hops[n - 1], out = [];
    const dead = f.end !== 'delivered' && f.end !== 'loop';
    if (i < n && q < 1) { const h = f.hops[i]; out.push(h.lost && x - i > 0.45 ? { kind: 'dot', lost: true, from: h.from, to: h.to, p: 0.4 } : { kind: 'dot', key: key(i), from: h.from, to: h.to, p: 0.2 + (h.lost ? 0.5 : 0.6) * (x - i) }); }
    else if (dead) out.push({ kind: 'dot', lost: true, from: last.from, to: last.to, p: last.lost ? 0.4 : 0.74 });
    return out;
  }
  /* Slips for a flood that spreads in waves. */
  function slips(waves, q, text, key) {
    if (!waves || q >= 1) return [];
    const x = Math.min(waves.length - 1e-9, Math.max(0, q) * waves.length), i = Math.floor(x), u = Math.min(1, (x - i) / 0.9); let before = waves.slice(0, i).flat().length;
    return waves[i].map(([from, to]) => ({ kind: 'slip', key: key(before++), text, short: 'LSP', from, to, p: 0.28 + 0.44 * u }));
  }
  const portLong = (r, x) => PORT[r][x].replace('Gi', 'GigabitEthernet');
  /* hot(label) marks rows. */
  function lfib(net, r, hot = () => false) {
    const head = [{ text: 'Local  Outgoing    Prefix           Outgoing   Next Hop' }, { text: 'Label  Label       or Tunnel Id     interface' }], rows = [];
    if (net.base[r] === undefined) return [...head, { text: '(nothing from segment routing)' }];
    const line = (l, out, pre, x) => rows.push({ hot: !!hot(l, x), text: `${String(l).padEnd(7)}${String(out === 'pop' ? 'Pop Label' : out === 'none' ? 'No Label' : out).padEnd(12)}${pre.padEnd(17)}${PORT[r][x].padEnd(11)}${addr(x, r)}` });
    [...net.sids].sort((a, b) => a.idx - b.idx).forEach(s => { const e = entry(net, r, net.base[r] + s.idx); if (e && !e.own && e.sid === s) e.nh.forEach((x, i) => line(net.base[r] + s.idx, e.outs[i], `${LO[s.node]}/32`, x)); });
    RS.forEach(x => { if (PORT[r][x] && entry(net, r, adj(r, x))) line(adj(r, x), 'pop', `${addr(x, r)}-A`, x); });
    return [...head, ...rows];
  }
  /* Consecutive segments with the same text become one. items: [{ a, b, kind, text }] */
  const merge = items => items.reduce((out, x) => { const l = out[out.length - 1]; if (l && l.text === x.text && l.kind === x.kind) l.b = x.b; else out.push({ ...x }); return out; }, []);
  return { map, links, edge, run, slips, lfib, merge, stack, portLong, N };
})();
