/* An index, a label block, and the label that comes out of them */
{
  const { index, LO, label, sidOf } = Segroute, V = SegrouteView, fig = Kit.mount('segroute-label', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'none', send: 'one', look: 'P1' }, RS = ['PE1', 'P1', 'P2', 'PE2'];
    const topo = new Kit.Topology($('stage'), { nodes: { PE1: { x: 0.24, y: 0.7 }, P1: { x: 0.37, y: 0.34, up: 1 }, P2: { x: 0.63, y: 0.34, up: 1 }, PE2: { x: 0.76, y: 0.7 } }, hosts: [{ id: 'A', x: 0.05, y: 0.7 }, { id: 'B', x: 0.95, y: 0.7 }], links: V.links(['PE1-P1', 'P1-P2', 'P2-PE2']), onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const load = at => {
      const m = index(s); let T = 0; m.steps.forEach(x => { x.a = T; x.d = x.lsp ? 2.6 : 1.9; T += x.d; });
      const n = m.steps.length, good = m.f.end === 'delivered', from = r => (m.net.base[r] === undefined ? 'none' : m.net.base[r]);
      const lanes = [{ label: 'IS-IS', segs: m.steps.filter(x => x.lsp).map(x => ({ a: x.a, b: x.a + x.d, kind: 'work', text: `LSP of ${x.lsp}` })) }, { label: 'Packet', segs: m.steps.filter(x => !x.lsp).map(x => ({ a: x.a, b: x.a + x.d, kind: x.dead ? 'gap' : x.hop.pkt.labels.length ? 'path' : 'done', text: x.dead ? 'dropped' : x.hop.pkt.labels.length ? V.stack(x.hop.pkt) : 'IP' })) }];
      const draw = (t, playing) => {
        let i = m.steps.findIndex(x => t < x.a + x.d - 1e-6); const end = i < 0; if (end) i = n - 1;
        const x = m.steps[i], q = end ? 1 : Math.max(0, Math.min(1, (t - x.a) / x.d)), v = { links: {}, nodes: {}, moving: [] }, hops = m.steps.slice(0, i + 1).filter(y => y.hop).map(y => y.hop);
        for (const r of RS) { const known = m.steps.slice(0, i + 1).some(y => y.lsp === r); v.nodes[r] = { sel: s.look === r, badge: ['P2', 'PE2'].includes(r) && known && !hops.length ? (from(r) === 'none' ? 'no labels' : `from ${from(r)}`) : '', tone: known && !hops.length && from(r) !== 'none' ? 'told' : '' }; }
        const DO = { push: 'push', swap: 'swap', pop: 'pop', ip: 'IP lookup', bare: h => (h.from === 'PE1' ? 'no label' : 'takes it off') };
        for (const h of hops) { const tag = h.pkt.labels.length ? V.stack(h.pkt) : 'IP'; v.links[V.edge(h.from, h.to)] = { band: good, cost: tag, short: h.pkt.labels.length > 1 ? `${h.pkt.labels[0].label}+` : tag }; if (DO[h.op]) { const d = DO[h.op]; Object.assign(v.nodes[h.from], { badge: typeof d === 'function' ? d(h) : d, tone: h.op === 'bare' ? '' : 'done' }); } }
        if (x.lsp) v.moving = V.slips(x.flood, q, `LSP of ${x.lsp}`, k => `l${i}.${k}`); else if (x.dead) { v.nodes[x.dead].badge = m.f.end === 'noroute' ? 'no route' : 'unknown label'; v.nodes[x.dead].tone = ''; v.moving.push({ kind: 'dot', lost: true, from: x.last.from, to: x.last.to, p: 0.76 }); } else if (!end) v.moving.push({ kind: 'dot', key: `h${i}`, from: x.hop.from, to: x.hop.to, p: 0.2 + 0.56 * Math.min(1, q / 0.85) });
        topo.update(v); fig.say(x.note, playing);

        const sid = sidOf(m.net, 'PE2'), row = r => { const S = m.net.sids.find(y => y.node === r), L = sid && m.net.base[r] !== undefined ? label(m.net, r, sid) : null; return { hot: x.lsp === r, sel: s.look === r, cells: [r, from(r), S ? S.idx : 'none', L === null ? 'none' : `${m.net.base[r]} + ${sid.idx} = ${L}`] }; };
        const prev = hops[hops.length - 2], now = hops[hops.length - 1];
        fig.table('<h4>What IS-IS carries</h4>' + Kit.table(['Router', 'First label', 'Its index', 'Its label for PE2'], RS.map(row)) + '<h4>The packet</h4>' + Kit.table(['', 'Now'], now ? [{ hot: !!prev && V.stack(prev.pkt) !== V.stack(now.pkt), cells: ['Labels', V.stack(now.pkt)] }, { cells: ['Last seen', x.dead ? `dropped by ${x.dead}` : `${now.from} to ${now.to}`] }, { cells: ['Length', `${84 + 4 * now.pkt.labels.length} bytes`] }] : [{ cells: ['Labels', 'nothing sent yet'] }]));
        const read = l => now && now.from === s.look && now.was[0] === l;
        fig.cli(Kit.cli(s.look, 'show mpls forwarding-table', V.lfib(m.net, s.look, read)));
        if (!playing) {
          const list = m.steps.slice(0, i + 1).flatMap((y, j) => (y.lsp ? y.flood.flat().map(([a, b], k) => ({ key: `l${j}.${k}`, text: `LSP of ${y.lsp}`, sub: `${a} to ${b}` })) : y.hop ? [{ key: `h${j}`, text: `Ping, ${V.stack(y.hop.pkt)}`, sub: `${y.hop.from} to ${y.hop.to}` }] : [])).reverse();
          fig.packets(list, k => { const [j, c] = k.slice(1).split('.').map(Number), y = m.steps[j]; if (k[0] === 'h') return SegroutePackets.hop(m.net, y.hop); const [a, b] = y.flood.flat()[c]; return SegroutePackets.lsp(m.net, y.lsp, a, b).look(m.net.base[y.lsp] === undefined ? 'LSP ID' : 'Index'); }, JSON.stringify([s.fault, s.send]));
        }
      };
      player.load({ duration: T, stops: m.steps.map(x => x.a).concat(T), lanes, axis: m.steps.map((x, i) => ({ t: x.a, text: String(i + 1) })), draw }, at === undefined ? 0 : m.steps[at].a + 0.9);
    };
    fig.set((k, v) => { s[k] = v; load(); player.play(); });
    load(4);
  }
}
