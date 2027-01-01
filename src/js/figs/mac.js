/* MAC learning */
{
  const { HOSTS, talk } = Switching, { Topology } = Kit, fig = Kit.mount('mac', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2, s = { to: 'B', start: 'empty', trunk: 'both', look: 'S1' }, KIND = { request: 'ARP', gateway: 'ARP', reply: 'ARP' };
    const spot = { A: [0.08, 0.24], C: [0.08, 0.78], B: [0.92, 0.16], E: [0.92, 0.5], D: [0.92, 0.84] };
    const topo = new Topology($('stage'), { nodes: { S1: { x: 0.32, y: 0.5, sw: 1 }, S2: { x: 0.68, y: 0.5, sw: 1 } }, hosts: Object.keys(spot).map(id => ({ id, x: spot[id][0], y: spot[id][1] })),
      links: [...Object.keys(HOSTS).map(h => ({ id: h + '-' + HOSTS[h].sw, a: h, b: HOSTS[h].sw })), { id: 'S1-S2', a: 'S1', b: 'S2' }], onNode: r => { s.look = r; player.show(); }, onPacket: fig.choose });
    const long = { request: 'ARP request', gateway: 'ARP request', reply: 'ARP reply', ping: 'Ping', pong: 'Ping reply' };
    const load = at => {
      const t = talk('A', s.to, { learned: s.start === 'full', allowed: s.trunk === 'both' ? [10, 20] : [20] }), n = t.steps.length, T = n * ST;
      const tone = { floods: 'work', forwards: 'path', drops: 'gap' };
      const lanes = ['S1', 'S2'].map(w => ({ label: w, segs: t.steps.flatMap((x, i) => (x.did[w] ? [{ a: i * ST, b: (i + 1) * ST, kind: tone[x.did[w]], text: x.did[w] }] : [])) }))
        .concat(['B', 'E', 'D', 'C'].map(h => ({ label: h, segs: [], ticks: t.steps.flatMap((x, i) => (x.hops.some(k => k.to === h) ? [(i + 0.9) * ST] : [])) })));
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST)), x = t.steps[i], q = (p - i * ST) / ST, v = { links: {}, nodes: {}, moving: [] };
        topo.links.forEach(l => { const busy = q < 0.92 && p < T && x.hops.some(h => KIND[h.frame.kind] && [h.from, h.to].includes(l.a) && [h.from, h.to].includes(l.b)), vl = busy ? '' : l.id === 'S1-S2' ? (s.trunk === 'both' ? 'trunk 10, 20' : 'trunk 20') : 'VLAN ' + HOSTS[l.a].vlan; v.links[l.id] = { cost: vl, short: vl.replace(/VLAN |trunk /, ''), band: x.hops.length === 1 && x.hops[0].frame.dst && [x.hops[0].from + '-' + x.hops[0].to, x.hops[0].to + '-' + x.hops[0].from].includes(l.id) }; });
        ['S1', 'S2'].forEach(w => (v.nodes[w] = { sel: w === s.look, badge: x.did[w] || '', tone: x.did[w] === 'floods' ? 'told' : x.did[w] === 'forwards' ? 'done' : '' }));
        if (q < 0.92 && p < T) x.hops.forEach((h, k) => v.moving.push({ kind: KIND[h.frame.kind] ? 'slip' : 'dot', key: i + '.' + k, from: h.from, to: h.to, p: 0.12 + (q / 0.92) * 0.76, text: h.tag ? 'ARP, tag ' + h.tag : 'ARP', short: h.tag ? 'ARP+' : 'ARP' }));
        topo.update(v); fig.say(x.note, playing);
        const L = s.look, rows = Object.values(x.tables[L]).sort((a, b) => a.vlan - b.vlan || (a.who < b.who ? -1 : 1)), was = i ? t.steps[i - 1].tables[L] : x.tables[L];
        fig.table(`<h4>${L}’s MAC table</h4>` + (rows.length ? Kit.table(['VLAN', 'MAC address', 'Host', 'Port'], rows.map(r => ({ hot: !was[r.vlan + r.mac], cells: [r.vlan, r.mac, r.who, r.port] }))) : '<p class="none">Empty. This switch has seen no traffic yet.</p>'));
        const dots = m => m.replace(/:/g, '').replace(/(.{4})(?=.)/g, '$1.');
        fig.cli(Kit.cli(L, 'show mac address-table dynamic', [{ text: 'Vlan    Mac Address       Type        Ports' }, { text: '----    -----------       --------    -----' }, ...rows.map(r => ({ hot: !was[r.vlan + r.mac], text: `${String(r.vlan).padStart(4)}    ${dots(r.mac)}    DYNAMIC     ${r.port}` }))]));
        const list = t.steps.slice(0, i + 1).flatMap((y, a) => y.hops.map((h, b) => ({ key: a + '.' + b, text: long[h.frame.kind], sub: `${h.from} to ${h.to}${h.tag ? ', tagged ' + h.tag : ''}`, a }))).reverse();
        if (!playing) fig.packets(list, k => { const [a, b] = k.split('.'); return Packets.l2(t.steps[a].hops[b]); }, JSON.stringify([s.to, s.start, s.trunk]), list.find(y => y.a === i && y.sub.includes('tagged'))?.key);
      };
      player.load({ duration: T, stops: t.steps.map((x, i) => i * ST).concat(T), lanes, axis: t.steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(ST * 1.45);
  }
}
