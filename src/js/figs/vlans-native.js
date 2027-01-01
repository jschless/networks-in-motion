/* The native VLAN, and a frame with two tags */
{
  const { HOSTS, native, packet } = Vlans, { Topology } = Kit, fig = Kit.mount('vlans-native', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2.4, s = { s1: 10, s2: 20, tag: 'off', send: 'normal', look: 'S2' };
    const spot = { A: [0.07, 0.24], C: [0.07, 0.78], B: [0.93, 0.24], D: [0.93, 0.78] }, NAME = { request: 'ARP request', reply: 'ARP reply', attack: 'Ping', answer: 'ARP request' };
    const topo = new Topology($('stage'), { nodes: { S1: { x: 0.36, y: 0.5, sw: 1 }, S2: { x: 0.64, y: 0.5, sw: 1 } }, hosts: Object.keys(spot).map(id => ({ id, x: spot[id][0], y: spot[id][1] })),
      links: [...Object.keys(HOSTS).map(h => ({ id: h + '-' + HOSTS[h].sw, a: h, b: HOSTS[h].sw })), { id: 'S1-S2', a: 'S1', b: 'S2' }], onNode: r => { s.look = r; player.show(); }, onPacket: fig.choose });
    const wire = t => (t.length > 1 ? 'tags ' + t.join(', ') : t.length ? 'tag ' + t[0] : 'no tag');
    const load = at => {
      const t = native({ natives: { S1: s.s1, S2: s.s2 }, tagNative: s.tag === 'on', send: s.send }), n = t.steps.length, T = n * ST, tone = { floods: 'work', forwards: 'path', drops: 'gap' };
      const lanes = ['S1', 'S2'].map(w => ({ label: w, segs: t.steps.flatMap((x, i) => (x.did[w] ? [{ a: i * ST, b: (i + 1) * ST, kind: tone[x.did[w]], text: x.did[w] }] : [])) }))
        .concat(['B', 'D', 'A', 'C'].map(h => ({ label: h, segs: [], ticks: t.steps.flatMap((x, i) => (x.hops.some(k => k.to === h) ? [(i + 0.9) * ST] : [])) })));
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST)), x = t.steps[i], q = (p - i * ST) / ST, v = { links: {}, nodes: {}, moving: [] }, fly = q < 0.92 && p < T;
        topo.links.forEach(l => {
          const h = fly && x.hops.find(k => [k.from, k.to].includes(l.a) && [k.from, k.to].includes(l.b)), dot = h && h.frame.kind === 'attack';
          const idle = l.id === 'S1-S2' ? ($('stage').clientWidth < 480 || x.lost ? '' : 'trunk') : 'VLAN ' + HOSTS[l.a].vlan;
          /* A slip carries its own words and would cover the label. A dot can’t, so the link says what tags it has. */
          v.links[l.id] = { cost: dot ? wire(h.tags) : h ? '' : idle, short: dot ? h.tags.join(',') || 'none' : h ? '' : idle.replace('VLAN ', ''), band: !!h && x.hops.length === 1 && Object.values(x.did)[0] === 'forwards' };
        });
        ['S1', 'S2'].forEach(w => (v.nodes[w] = { sel: w === s.look, badge: 'native ' + t.natives[w], tone: x.did[w] === 'floods' ? 'told' : x.did[w] === 'forwards' ? 'done' : '' }));
        /* Slips keep clear of the native VLAN label under each switch. */
        const go = h => { if (h.frame.kind === 'attack') return 0.14 + (q / 0.92) * 0.72; const a = HOSTS[h.to] ? 0.42 : 0.14, b = HOSTS[h.from] ? 0.58 : 0.86; return a + (q / 0.92) * (b - a); };
        if (fly) x.hops.forEach((h, k) => v.moving.push({ kind: h.frame.kind === 'attack' ? 'dot' : 'slip', key: i + '.' + k, from: h.from, to: h.to, p: go(h), text: 'ARP, ' + wire(h.tags), short: h.tags.length ? 'ARP+' + h.tags[0] : 'ARP' }));
        if (x.lost) v.moving.push({ kind: 'dot', lost: 1, from: x.lost.from, to: x.lost.to, p: 0.62 });
        topo.update(v); fig.say(x.note, playing);
        /* Where the frame went, and where each receiver filed it. A frame still in flight has not been filed yet. */
        const f = x.trail[0].frame.kind;
        fig.table(`<h4>${NAME[f]} from ${x.trail[0].from}</h4>` + Kit.table(['Link', 'Tags on the wire', 'Lands in'], x.trail.map((h, k) => ({ hot: k > 0 && h.into !== undefined && (h.into === 'dropped' || h.into !== HOSTS[x.trail[0].from].vlan), cells: [`${h.from} to ${h.to}`, h.tags.length ? h.tags.join(', then ') : 'none', h.into === undefined ? '' : h.into === 'dropped' ? 'dropped' : 'VLAN ' + h.into] }))));
        const L = s.look, rows = Object.values(x.tables[L]).sort((a, b) => a.vlan - b.vlan || (a.who < b.who ? -1 : 1)), was = i ? t.steps[i - 1].tables[L] : x.tables[L], dots = m => m.replace(/:/g, '').replace(/(.{4})(?=.)/g, '$1.');
        fig.cli(Kit.cli(L, 'show interfaces trunk', [{ text: 'Port        Mode             Encapsulation  Status        Native vlan' }, { text: `Gi0/24      on               802.1q         trunking      ${t.natives[L]}` }, { text: '' }, { text: 'Port        Vlans allowed on trunk' }, { text: 'Gi0/24      10,20' }]) + '\n\n'
          + Kit.cli(L, 'show mac address-table dynamic', [{ text: 'Vlan    Mac Address       Type        Ports' }, { text: '----    -----------       --------    -----' }, ...rows.map(r => ({ hot: !was[r.vlan + r.mac], text: `${String(r.vlan).padStart(4)}    ${dots(r.mac)}    DYNAMIC     ${r.port}` }))]));
        const list = t.steps.slice(0, i + 1).flatMap((y, a) => y.hops.map((h, b) => ({ key: a + '.' + b, text: NAME[h.frame.kind], sub: `${h.from} to ${h.to}, ${wire(h.tags)}`, a, on: h.from[0] === 'S' && h.to[0] === 'S' }))).reverse();
        if (!playing) fig.packets(list, k => { const [a, b] = k.split('.'); return packet(t.steps[a].hops[b]); }, JSON.stringify([s.s1, s.s2, s.tag, s.send]), list.find(y => y.on)?.key);
      };
      player.load({ duration: T, stops: t.steps.map((x, i) => i * ST).concat(T), lanes, axis: t.steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at);
    };
    fig.set((k, v) => { s[k] = /^\d/.test(v) ? +v : v; load(0); player.play(); });
    load(ST * 2.4);
  }
}
