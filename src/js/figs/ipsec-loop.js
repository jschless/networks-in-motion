/* A tunnel whose destination is learned through the tunnel */
{
  const { recurse } = Ipsec, fig = Kit.mount('ipsec-loop', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, s = { fix: 'none' }, ST = 2.4;
    const links = [['A', 'R1'], ['R1', 'P1'], ['P1', 'R2'], ['R1', 'R2'], ['R2', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.27, y: 0.35, up: 1 }, P1: { x: 0.51, y: 0.76 }, R2: { x: 0.75, y: 0.35, up: 1 } }, hosts: [{ id: 'A', x: 0.07, y: 0.35 }, { id: 'B', x: 0.94, y: 0.35 }], links, onNode: () => {} });
    const net = r => `${r.net}/${r.len}`;
    const load = at => {
      const m = recurse(s.fix), n = m.ev.length, T = n * ST;
      const run = (f, kind) => { const out = []; m.ev.forEach((e, i) => { const text = f(e), l = out[out.length - 1]; if (l && l.text === text) l.b += ST; else out.push({ a: i * ST, b: (i + 1) * ST, kind: kind(e), text }); }); return out; };
      const lanes = [{ label: 'Tunnel', segs: run(e => (e.up ? 'up' : 'down'), e => (e.up ? 'done' : 'gap')) }, { label: 'OSPF', segs: run(e => e.ospf, e => (e.ospf === 'Full' ? 'done' : e.downs ? 'gap' : 'wait')) }, { label: 'Its end', segs: run(e => (e.loop ? 'via Tunnel0' : 'via P1'), e => (e.loop ? 'loop' : 'path')) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], prev = m.ev[i - 1] || e, q = p >= T - 1e-6 ? 1 : Math.max(0, p / ST - i), v = { links: {}, nodes: { R1: { badge: 'looks for 198.51.100.2' }, R2: { badge: '198.51.100.2' }, P1: {} }, moving: [] };
        links.forEach(l => (v.links[l.id] = {})); v.links['R1-R2'] = { cost: 'Tunnel0', cut: !e.up, band: e.loop }; v.links['R1-P1'].band = !e.loop; v.links['P1-R2'].band = !e.loop;
        const way = ['A', 'R1', 'P1', 'R2', 'B']; if (e.data === 'ok') { const k = Math.min(3.999, q * 4), j = Math.floor(k); v.moving.push({ kind: 'dot', from: way[j], to: way[j + 1], p: 0.15 + 0.7 * (k - j) }); } else if (q < 0.55) v.moving.push({ kind: 'dot', from: 'A', to: 'R1', p: 0.15 + q }); else v.moving.push({ kind: 'dot', lost: true, from: 'A', to: 'R1', p: 0.62 });
        topo.update(v); fig.say(e.note, playing);
        const row = r => ({ hot: !prev.rib.includes(r) || e.end === r && prev.end !== r, sel: e.end === r, cells: [r.c, net(r), r.via, r.out] });
        fig.table((e.inet ? '<h4>Table INET, where the tunnel looks</h4>' + Kit.table(['', 'Route', 'Next hop', 'Out'], e.inet.map(row).map(x => ({ ...x, hot: false }))) + '<h4>Normal table</h4>' : '<h4>R1’s routing table</h4>') + (e.rib.length ? Kit.table(['', 'Route', 'Next hop', 'Out'], e.rib.map(row)) : '<p class="none">No routes besides its own networks.</p>')
          + '<h4>Where does the tunnel end?</h4>' + Kit.table(['Lookup', 'Result'], [{ hot: e.loop !== prev.loop, cells: ['198.51.100.2 matches', net(e.end)] }, { hot: e.loop, cells: ['So send it out of', e.loop ? 'Tunnel0, the tunnel itself' : 'Gi0/1, to P1'] }]));
        const fresh = e.log.slice(prev.log.length), short = e.log.slice(-5); fig.cli(`<b>R1’s log</b>\n${short.map((x, k) => (e !== prev && k >= short.length - fresh.length ? `<mark>${Kit.esc(x)}</mark>` : Kit.esc(x))).join('\n') || 'nothing yet'}`);
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(ST * 1.7);
  }
}
