/* What happens to a frame's marks on the way */
{
  const M = Qos, fig = Kit.mount('qos-trust', { read: true });
  if (fig) {
    const { $, player } = fig, s = { who: 'phone', edge: 'trust', isp: 'zero', look: 'ISP' }, ST = 2.2, DEV = ['SW1', 'R1', 'ISP', 'R2', 'SW2'];
    const links = [['P', 'SW1'], ['C', 'SW1'], ['SW1', 'R1'], ['R1', 'ISP'], ['ISP', 'R2'], ['R2', 'SW2'], ['SW2', 'Q'], ['SW2', 'S']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { SW1: { x: 0.33, y: 0.2, sw: 1, up: 1 }, R1: { x: 0.63, y: 0.2, up: 1 }, ISP: { x: 0.88, y: 0.5 }, R2: { x: 0.63, y: 0.78 }, SW2: { x: 0.33, y: 0.78, sw: 1 } }, hosts: [{ id: 'P', x: 0.06, y: 0.12 }, { id: 'C', x: 0.06, y: 0.38 }, { id: 'Q', x: 0.06, y: 0.66 }, { id: 'S', x: 0.06, y: 0.92 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const load = at => {
      const m = M.path(s), n = m.ev.length, T = n * ST, hops = m.ev.filter(e => e.from), way = new Set(hops.map(e => topo.linkId ? links.find(l => (l.a === e.from && l.b === e.to) || (l.b === e.from && l.a === e.to)).id : ''));
      const join = f => { const o = []; hops.forEach((e, i) => { const [text, kind] = f(e), l = o[o.length - 1]; if (l && l.text === text && l.b === i * ST) l.b += ST; else o.push({ a: i * ST, b: (i + 1) * ST, text, kind }); }); return o; };
      const lanes = [{ label: 'DSCP', segs: join(e => [e.dscp ? '46, EF' : '0', e.dscp ? 'done' : 'hush']) }, { label: 'Tag', segs: join(e => (e.vlan ? [`prio ${e.pcp}`, e.pcp ? 'done' : 'hush'] : ['none', 'hush'])) }, { label: 'Queue', segs: join(e => (e.queue ? [e.queue === 'priority' ? 'priority' : 'default', e.queue === 'priority' ? 'done' : 'hush'] : ['', 'hush'])) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], u = Math.min(1, (p / ST - i) / 0.8), seen = hops.slice(0, i + 1), v = { links: {}, nodes: {}, moving: [] };
        links.forEach(l => (v.links[l.id] = { band: way.has(l.id) }));
        hops.forEach((h, k) => { if (k < i) { const id = links.find(l => (l.a === h.from && l.b === h.to) || (l.b === h.from && l.a === h.to)).id; Object.assign(v.links[id], { cost: h.dscp ? 'EF' : 'DSCP 0', short: h.dscp ? 'EF' : '0' }); } });
        DEV.forEach(d => { const h = seen.find(x => x.from === d); v.nodes[d] = { sel: s.look === d, badge: h ? h.queue : '', tone: h && h.queue === 'priority' ? 'done' : '' }; });
        if (e.from) v.moving.push({ kind: 'dot', key: String(i), from: e.from, to: e.to, p: 0.2 + 0.6 * u });
        topo.update(v); fig.say(e.note, playing);
        fig.table(Kit.table(['Link', 'VLAN', 'Priority', 'DSCP', 'Queue it came from'], seen.map((h, k) => ({ hot: k === i || (k > 0 && k === seen.length - 1 && h.dscp !== seen[k - 1].dscp), cells: [`${h.from} to ${h.to}`, h.vlan || 'no tag', h.vlan ? h.pcp : 'none', h.dscp ? '46, EF' : '0', h.queue || 'the sender’s'] }))));
        const d = DEV.includes(s.look) ? s.look : 'SW1', h = seen.find(x => x.from === d), L = text => ({ text }), PORT = { SW1: 'GigabitEthernet1/0/24', R1: 'GigabitEthernet0/0/1', R2: 'GigabitEthernet0/0/0', SW2: `GigabitEthernet1/0/${m.V ? 1 : 2}` };
        fig.cli(d === 'ISP' ? '<b>ISP</b> isn’t your device, so there is nothing to type.\nCapture on R1’s WAN port and on R2’s,\nand compare the DSCP of the same packet.'
          : Kit.cli(d, `show policy-map interface ${PORT[d]} output`, [L('  Class-map: VOICE (match-any)'), { hot: !!h && h.queue === 'priority', text: `    ${h && h.queue === 'priority' ? 1 : 0} packets` }, L('    Match: dscp ef (46)'), L('  Class-map: class-default (match-any)'), { hot: !!h && h.queue !== 'priority', text: `    ${h && h.queue !== 'priority' ? 1 : 0} packets` }]));
        if (!playing) fig.packets(seen.map((x, k) => ({ key: String(k), text: `${x.from} to ${x.to}`, sub: `${x.vlan ? `VLAN ${x.vlan}, priority ${x.pcp}` : 'no tag'}, DSCP ${x.dscp}` })).reverse(), k => { const q = QosPackets.hop(m, +k); return q; }, JSON.stringify([s.who, s.edge, s.isp]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: hops.map((e, i) => ({ t: i * ST, text: e.from })), draw }, Math.min(at, T));
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(ST * 3.4);
  }
}
