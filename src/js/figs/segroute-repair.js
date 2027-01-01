/* A link fails: the backup path, the microloop and how to avoid it */
{
  const { repair, LO, TIME, addr, nexts } = Segroute, V = SegrouteView, fig = Kit.mount('segroute-repair', { read: true });
  if (fig) {
    const { $, player } = fig, s = { far: '100', tilfa: 'on', avoid: 'off', look: 'P1' }, ST = 3.4;
    const topo = new Kit.Topology($('stage'), { ...V.map, links: V.links(Object.keys(Segroute.ENDS)), onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const clock = t => (t < 0 ? 'before' : t >= 1000 ? `${t / 1000} s` : `${t} ms`);
    const load = at => {
      const m = repair(s), n = m.steps.length, T = n * ST, seg = f => V.merge(m.steps.map((x, i) => ({ a: i * ST, b: (i + 1) * ST, ...f(x) })));
      const P1 = { direct: ['done', 'old path'], repair: ['wait', 'backup'], explicit: ['wait', 'spelled out'], new: ['done', 'new path'] }, fate = x => ({ delivered: 'arrives', cut: 'lost at P1', loop: 'loops' }[x.f.end]);
      const lanes = [{ label: 'P1 uses', segs: seg(x => ({ kind: P1[x.p1][0], text: P1[x.p1][1] })) }, { label: 'P3 uses', segs: seg(x => ({ kind: 'done', text: x.p3 === 'old' ? 'old map' : 'new map' })) }, { label: 'Traffic', segs: seg(x => (x.f.end === 'delivered' ? { kind: 'path', text: x.p1 === 'direct' ? 'P1, P2' : 'P1, P3, P4, P2' } : x.f.end === 'loop' ? { kind: 'loop', text: 'loop' } : { kind: 'gap', text: 'lost' })) }];
      const flooded = (x, k) => x.flood.flat()[k], writer = k => (k === 2 || k === 3 || k === 5 ? 'P2' : 'P1');
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), x = m.steps[i], w = m.steps[i - 1] || x, q = p >= T - 1e-6 ? 1 : Math.max(0, Math.min(1, p / ST - i)), v = { links: {}, nodes: {}, moving: [] }, up = i === 0, bad = x.f.end !== 'delivered';
        for (const id in Segroute.ENDS) v.links[id] = { cost: x.net.links[id].cost, cut: !x.net.links[id].up };
        if (!bad) x.f.hops.forEach(h => { const e = V.edge(h.from, h.to); v.links[e] = { ...v.links[e], band: true }; });
        for (const r of Segroute.RS) v.nodes[r] = { sel: s.look === r };
        Object.assign(v.nodes.P1, { badge: { direct: up ? '' : i === 1 ? 'unaware' : 'no backup', repair: 'backup', explicit: 'spelled out', new: 'new path' }[x.p1], tone: ['repair', 'explicit', 'new'].includes(x.p1) ? 'done' : '' });
        if (!up) Object.assign(v.nodes.P3, { badge: x.p3 === 'old' ? 'old map' : 'new map', tone: x.p3 === 'new' ? 'done' : '' });
        v.moving = V.run(x.f, q, k => `h${i}.${k}`); if (x.flood) v.moving.push(...V.slips(x.flood, q, 'LSP', k => `l${i}.${k}`));
        topo.update(v); fig.say(x.note, playing);

        const at = x.f.hops.filter(h => h.from === 'P1').pop(), was = w.f.hops.filter(h => h.from === 'P1').pop(), old = m.steps[0].net.links, far3 = nexts(x.net.view.P3, 'P3', 'PE2').join(' or '), prev3 = nexts(w.net.view.P3, 'P3', 'PE2').join(' or ');
        fig.table(Kit.table(['', 'Now'], [{ hot: V.stack(at.pkt) !== V.stack(was.pkt), cells: ['P1 sends out', V.stack(at.pkt)] }, { hot: at.to !== was.to, cells: ['toward', at.to] }, { hot: far3 !== prev3, cells: ['P3 sends 16004 to', far3] }, { hot: fate(x) !== fate(w), cells: ['The packet', fate(x)] }])
          + '<h4>How P1 builds its backup</h4>' + Kit.table(['', 'Routers'], [{ cells: ['P space: P3 gets there on the old map without the link', m.b.P.filter(r => ['P3', 'P4'].includes(r)).join(', ')] }, { cells: ['Q space: gets to PE2 on the old map without the link', m.b.Q.filter(r => ['P3', 'P4'].includes(r)).join(', ')] }, { sel: true, cells: ['So P1 pushes', m.b.kind === 'lfa' ? 'nothing extra' : m.b.kind === 'node' ? `${m.list[0]}, P4’s index` : `${m.list[0]}, the link P3 to P4`] }]));

        const R = s.look, out = V.lfib({ ...x.net, over: {}, links: x.net.view[R] || x.net.links }, R, l => l === 16004 && x.p1 !== w.p1 && R === 'P1' && x.p1 !== 'repair'), rib = [];
        if (R === 'P1') { const d = x.p1 === 'direct' || x.p1 === 'repair'; rib.push({ text: '' }, { text: `P1# show isis rib ${LO.PE2}` }, { text: `${LO.PE2}/32 prefix attr: N:1, SID index: 4` }, { text: `  via ${addr(d ? 'P2' : 'P3', 'P1')} (${V.portLong('P1', d ? 'P2' : 'P3')})` }); if (d && s.tilfa === 'on') rib.push({ hot: x.p1 === 'repair', text: `    repair path: ${addr('P3', 'P1')} (${V.portLong('P1', 'P3')}), labels ${m.list.join(' ')}` }); if (x.p1 === 'explicit') rib.push({ hot: w.p1 !== x.p1, text: `    microloop avoidance: labels ${m.list.join(' ')}` }); }
        fig.cli(Kit.cli(R, 'show mpls forwarding-table', [...out, ...rib]));
        if (!playing) {
          const data = x.f.hops.map((h, k) => ({ key: `h${i}.${k}`, text: `Ping, ${V.stack(h.pkt)}`, sub: `${h.from} to ${h.to}${h.lost ? ', lost' : ''}` })), lsps = m.steps.slice(0, i + 1).flatMap((y, j) => (y.flood ? y.flood.flat().map(([a, b], k) => ({ key: `l${j}.${k}`, text: `New LSP of ${writer(k)}`, sub: `${a} to ${b}` })) : []));
          fig.packets([...data, ...lsps], k => { const [j, c] = k.slice(1).split('.').map(Number), y = m.steps[j]; if (k[0] === 'h') return SegroutePackets.hop(y.net, y.f.hops[c]); const [a, b] = flooded(y, c); return SegroutePackets.lsp(y.net, writer(c), a, b, 8).look('Sequence number'); }, JSON.stringify([s.far, s.tilfa, s.avoid]), (x.f.hops.findIndex(h => h.from === 'P1') >= 0 ? `h${i}.${x.f.hops.findIndex(h => h.from === 'P1')}` : undefined));
        }
      };
      player.load({ duration: T, stops: m.steps.map((x, i) => i * ST).concat(T), lanes, axis: m.steps.map((x, i) => ({ t: i * ST, text: clock(x.t) })), draw }, Math.min(at, T));
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(ST * 2.5);
  }
}
