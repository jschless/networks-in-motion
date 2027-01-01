/* A color, a policy, and the path that the labels spell out */
{
  const { policy, LO, ENDS } = Segroute, V = SegrouteView, fig = Kit.mount('segroute-policy', { read: true });
  if (fig) {
    const { $, player } = fig, s = { list: 'node', color: '100', event: 'none', look: 'PE1' };
    const topo = new Kit.Topology($('stage'), { ...V.map, links: V.links(Object.keys(ENDS)), onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const load = at => {
      const m = policy(s), n = m.steps.length; let T = 0; m.steps.forEach(x => { x.a = T; x.d = x.f ? 4.4 : 2.6; T += x.d; });
      const seg = f => m.steps.map(x => ({ a: x.a, b: x.a + x.d, ...f(x) })), state = x => (!m.L ? 'none' : s.color !== '100' ? 'no match' : x.down ? 'down' : 'in use'), cutAt = m.steps.findIndex(x => x.cut);
      const lanes = [{ label: 'Policy', segs: V.merge(seg(x => ({ kind: { none: 'gap', 'no match': 'gap', down: 'gap', 'in use': 'done' }[state(x)], text: x.bgp ? 'waits' : state(x) }))) }, { label: 'P3-P4', segs: V.merge(seg(x => ({ kind: x.net.links['P3-P4'].up ? 'done' : 'gap', text: x.net.links['P3-P4'].up ? 'up' : 'down' }))) }, { label: 'Traffic', segs: m.steps.filter(x => x.f).map(x => ({ a: x.a, b: x.a + x.d, kind: x.f.end === 'delivered' ? 'path' : 'gap', text: x.f.end === 'delivered' ? `${m.rows[x.row].d} ms` : 'lost' })) }];
      const draw = (t, playing) => {
        let i = m.steps.findIndex(x => t < x.a + x.d - 1e-6); const end = i < 0; if (end) i = n - 1;
        const x = m.steps[i], q = end ? 1 : Math.max(0, Math.min(1, (t - x.a) / x.d)), v = { links: {}, nodes: {}, moving: [] };
        for (const id in ENDS) { const l = x.net.links[id]; v.links[id] = { cost: `${l.delay} ms`, short: String(l.delay), cut: !l.up }; }
        for (const r of Segroute.RS) v.nodes[r] = { sel: s.look === r };
        if (!x.bgp) Object.assign(v.nodes.PE1, { badge: !m.use || x.down ? 'IS-IS path' : 'policy', tone: m.use && !x.down ? 'done' : '' });
        const way = ['PE2', 'P2', 'P1', 'PE1'], j = Math.min(2, Math.floor(q * 3)); if (x.bgp && q < 1) v.moving.push({ kind: 'slip', key: 'r', text: `BGP, color ${s.color}`, short: 'BGP', from: way[j], to: way[j + 1], p: 0.28 + 0.44 * Math.min(1, (q * 3 - j) / 0.9) });
        if (x.f) { if (x.f.end === 'delivered') x.f.hops.forEach(h => { const e = V.edge(h.from, h.to); v.links[e] = { ...v.links[e], band: true }; }); else v.nodes[x.f.at].badge = 'no such link'; v.moving.push(...V.run(x.f, q, k => `h${i}.${k}`)); }
        topo.update(v); fig.say(x.note, playing);
        const shown = m.rows.filter((r, k) => m.steps.some((y, j) => y.row === k && j <= i)), f = x.f || m.steps.slice(0, i).reverse().find(y => y.f)?.f;
        fig.table('<h4>What a packet needs</h4>' + Kit.table(['Traffic', 'Path', 'One way', 'Labels'], shown.length ? shown.map((r, k) => ({ hot: x.row === k, cells: [r.flow + (r.cut ? ', link down' : ''), r.way, r.d === null ? 'never' : `${r.d} ms`, `${r.n}, ${4 * r.n} bytes`] })) : [{ cells: ['None yet', '', '', ''] }])
          + (f ? '<h4>Labels on each link</h4>' + Kit.table(['Link', 'Labels'], f.hops.slice(1, f.end === 'delivered' ? -1 : undefined).map(h => ({ cells: [`${h.from} to ${h.to}`, V.stack(h.pkt)] }))) : ''));
        const R = s.look; let out;
        if (R === 'PE1') {
          const up = m.L && !(x.down), txt = { node: ['16006 [Prefix-SID, 10.255.0.6]', '16004 [Prefix-SID, 10.255.0.4]'], pin: ['16005 [Prefix-SID, 10.255.0.5]', '24056 [Adjacency-SID, 10.0.56.5 - 10.0.56.6]', '16004 [Prefix-SID, 10.255.0.4]'], flex: ['16104 [Prefix-SID, 10.255.0.4, algorithm 128]'] }[s.list];
          out = Kit.cli('PE1', 'show segment-routing traffic-eng policy all', !m.L ? [{ text: '(no policies)' }] : [{ text: `Name: LOW-DELAY (Color: 100 End-point: ${LO.PE2})` }, { hot: !!x.down, text: `  Status: Admin: up, Operational: ${up ? 'up' : 'down'}` }, { text: '  Candidate-paths:' }, { text: '    Preference 100:' }, { text: `      segment-list VIA (${up ? 'active' : 'inactive'})` }, ...txt.map(text => ({ text: '        ' + text }))])
            + `\n\n<b>PE1#</b> show ip bgp 198.51.100.0 | include Extended|Color\n` + `      Extended Community: Color:${s.color}`;
        } else out = Kit.cli(R, 'show mpls forwarding-table', V.lfib(x.net, R));
        fig.cli(out);
        if (!playing) {
          const list = [...(x.f ? x.f.hops.map((h, k) => ({ key: `h${i}.${k}`, text: `Ping, ${V.stack(h.pkt)}`, sub: `${h.from} to ${h.to}` })) : []), ...(s.list === 'flex' ? [{ key: 'l', text: 'LSP of PE2', sub: 'two indexes' }] : []), { key: 'r', text: `BGP route, color ${s.color}`, sub: 'PE2 to PE1' }];
          fig.packets(list, k => { if (k === 'r') return SegroutePackets.route(+s.color); if (k === 'l') return SegroutePackets.lsp(m.steps[0].net, 'PE2', 'PE2', 'P2').look('Index for algorithm 128'); const [a, b] = k.slice(1).split('.').map(Number); return SegroutePackets.hop(m.steps[a].net, m.steps[a].f.hops[b]); }, JSON.stringify([s.list, s.color, s.event]), x.f ? `h${i}.1` : x.bgp || s.list !== 'flex' ? 'r' : 'l');
        }
      };
      player.load({ duration: T, stops: m.steps.map(x => x.a).concat(T), lanes, axis: m.steps.map((x, i) => ({ t: x.a, text: String(i + 1) })), draw }, at === undefined ? 0 : m.steps[at].a + 2);
    };
    fig.set((k, v) => { s[k] = v; load(); player.play(); });
    load(3);
  }
}
