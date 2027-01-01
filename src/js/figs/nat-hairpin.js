/* A host opens an inside server by its public address */
{
  const { IP, hairpin, at } = NatModel, fig = Kit.mount('nat-hairpin', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fix: 'dst', look: 'R1' }, ST = 1.8;
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.5, y: 0.22, up: 1 }, S1: { x: 0.5, y: 0.68, sw: 1 } }, hosts: [{ id: 'A', x: 0.1, y: 0.68 }, { id: 'W', x: 0.9, y: 0.68 }], links: [['A', 'S1'], ['S1', 'R1'], ['S1', 'W']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const load = t0 => {
      const m = hairpin(s.fix), n = m.hops.length, T = n * ST;
      const lanes = ['A', 'R1', 'W'].map(id => ({ label: id, segs: m.hops.flatMap((h, i) => (h.from === id ? [{ a: i * ST, b: (i + 1) * ST, kind: h.bad ? 'gap' : 'path', text: h.p.what }] : h.to === id ? [{ a: (i + 0.6) * ST, b: (i + 1) * ST, kind: h.odd || h.bad ? 'gap' : 'done', text: h.odd ? 'who?' : h.bad ? 'closed' : 'gets it' }] : [])) }));
      const draw = (t, playing) => {
        const i = Math.min(n - 1, Math.floor(t / ST)), u = t >= T ? 1 : t / ST - i, h = m.hops[i], v = { links: {}, nodes: { R1: { badge: '10.0.1.1', sel: s.look === 'R1' }, S1: { sel: s.look === 'S1' } }, moving: [] };
        const on = x => x + '-S1', use = [h.from, h.to].map(x => (x === 'A' ? on('A') : 'S1-' + x)); for (const l of topo.links) v.links[l.id] = { band: use.includes(l.id) };
        const q = Math.min(1, u / 0.7), leg = q < 0.5 ? [h.from, 'S1', 0.22 + q * 1.1] : ['S1', h.to, 0.25 + (q - 0.5) * 0.95];
        v.moving.push({ kind: 'dot', key: String(i), from: leg[0], to: leg[1], p: Math.min(leg[2], 0.74), lost: h.odd && u >= 0.7 });
        topo.update(v); fig.say(h.note, playing);
        const sent = m.hops.slice(0, i + 1);
        fig.table(Kit.table(['Packet', 'From', 'To'], sent.map((x, k) => ({ hot: k === i, cells: [`${x.p.what}, ${x.from} to ${x.to}`, at(x.p.src, x.p.sport), at(x.p.dst, x.p.dport)] }))) + `<p class="none" style="margin-top:10px">A called ${at(m.hops[0].p.dst, 443)}. ${u >= 0.7 && i === n - 1 ? (m.ok ? 'It works.' : 'It fails.') : ''}</p>`);
        const back = m.hops.findIndex(x => x.p.what === 'SYN-ACK' && x.to === 'A'), got = back >= 0 && (i > back || (i === back && u >= 0.7)) && m.ok, dst = m.hops[0].p.dst;
        const refused = m.fix === 'none' && i === 1 && u >= 0.7;
        const a = `<b>A$</b> ss -tn dst ${dst}\n` + 'State      Local Address:Port     Peer Address:Port\n' + (refused ? '' : `${(got ? 'ESTAB' : 'SYN-SENT').padEnd(11)}${at(IP.A, 50000).padEnd(23)}${at(dst, 443)}`);
        const w = m.hops.findIndex(x => x.to === 'W'), seen = w >= 0 && (i > w || (i === w && u >= 0.7)), rst = m.fix === 'dst' && i === n - 1 && u >= 0.7;
        const b = '<b>W$</b> ss -tn state syn-recv state established sport 443\n' + 'State      Local Address:Port     Peer Address:Port\n' + (seen && !rst ? `${(got ? 'ESTAB' : 'SYN-RECV').padEnd(11)}${at(IP.W, 443).padEnd(23)}${at(m.hops[w].p.src, m.hops[w].p.sport)}` : '');
        const mac = [['000a', 'Gi0/1'], ['0080', 'Gi0/2'], ['1001', 'Gi0/24']].filter(([k], j) => [ 'A', 'W', 'R1' ].some((x, y) => y === j && sent.some(z => z.from === x)));
        const sw = Kit.cli('S1', 'show mac address-table dynamic', [{ text: 'Vlan    Mac Address       Type        Ports' }, { text: '----    -----------       --------    -----' }, ...mac.map(([k, p]) => ({ text: `   1    0200.0000.${k}    DYNAMIC     ${p}` }))]);
        fig.cli(s.look === 'S1' ? sw : a + '\n\n' + b);
        if (!playing) fig.packets(sent.map((x, k) => ({ key: String(k), text: x.p.what, sub: `${x.from} to ${x.to}` })).reverse(), k => NatPackets.frame(m.hops[k]).look(m.hops[k].from === 'W' || m.hops[k].from === 'R1' && m.hops[k].to === 'A' ? 'Source address' : 'Destination address'), s.fix, String(i));
      };
      player.load({ duration: T, stops: m.hops.map((_, i) => (i + 0.95) * ST).concat(T), lanes, axis: m.hops.map((_, i) => ({ t: i * ST, text: String(i + 1) })), draw }, t0 === undefined ? 0 : t0);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(2.95 * ST);
  }
}
