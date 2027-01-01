/* A request between pods on two nodes: what is on the wire, and what doesn't fit */
{
  const { IP, pods, VXLAN } = HostnetPods, fig = Kit.mount('hostnet-mtu', { read: true });
  if (fig) {
    const { $, player } = fig, s = { net: 'overlay', mtu: '1500', path: 'mixed', look: 'N2' }, ST = 1.6, num = x => x.toLocaleString('en-US');
    const ids = ['P1', 'N1', 'SW1', 'N2', 'P3'], links = ids.slice(1).map((b, i) => ({ id: ids[i] + '-' + b, a: ids[i], b }));
    const topo = new Kit.Topology($('stage'), { nodes: { N1: { x: 0.26, y: 0.66 }, SW1: { x: 0.5, y: 0.4, sw: 1, up: 1 }, N2: { x: 0.74, y: 0.66 } }, hosts: [{ id: 'P1', x: 0.08, y: 0.34 }, { id: 'P3', x: 0.92, y: 0.34 }], links,
      zones: [{ id: 'a', x0: 0, x1: 0.35, label: 'Node N1' }, { id: 'f', x0: 0.35, x1: 0.65, label: 'Rack' }, { id: 'b', x0: 0.65, x1: 1, label: 'Node N2' }], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const NAME = { syn: 'SYN', synack: 'SYN, ACK', get: 'Request', big: 'Full packet', icmp: 'ICMP too big' };
    const load = at => {
      const m = pods({ ...s, mtu: +s.mtu }), n = m.n, T = n * ST, row = f => m.ev.flatMap((e, i) => { const x = f(e); return x ? [{ a: i * ST, b: (i + 1) * ST, ...x }] : []; });
      const lanes = [{ label: 'Packet', segs: row(e => e.way && e.kind !== 'icmp' && { kind: e.lost ? 'gap' : 'done', text: e.lost ? 'lost' : e.kind === 'synack' ? 'SYN-ACK' : NAME[e.kind] }) }, { label: 'On wire', segs: row(e => e.size && e.lost !== 'N2' && { kind: e.lost ? 'gap' : 'done', text: num(m.wire(e.size)) + ' B' }) }, { label: 'ICMP', segs: row(e => e.kind === 'icmp' && { kind: 'work', text: 'too big' }) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], z = e.st, q = p >= T - 1e-6 ? 1 : Math.min(1, Math.max(0, p / ST - i) / 0.85), v = { links: {}, nodes: {}, moving: [] }, over = e.kind === 'end', old = (m.ev[i - 1] || e).st;
        links.forEach(l => { const pod = /P/.test(l.id), x = pod ? m.s.mtu : m.node; v.links[l.id] = { cost: `MTU ${x}`, short: String(x) }; });
        for (const x of ['N1', 'SW1', 'N2']) v.nodes[x] = { sel: s.look === x };
        v.nodes.SW1.badge = z.dead.startsWith('SW1') ? 'drops it' : `takes ${m.sw}`; if (m.over) { v.nodes.N1.badge = v.nodes.N2.badge = `tunnel ${m.exit}`; } if (z.dead.startsWith('N2')) v.nodes.N2.badge = 'too big';
        if (e.way && e.kind !== 'icmp') e.way.slice(1, e.lost ? e.way.indexOf(e.lost) + 1 : undefined).forEach((x, k) => { const l = links.find(l => l.id.split('-').includes(x) && l.id.split('-').includes(e.way[k])); v.links[l.id].band = true; });
        if (e.kind === 'icmp') v.moving.push({ kind: 'slip', key: String(i), text: 'ICMP', from: 'N2', to: 'P3', p: 0.25 + 0.5 * q });
        else if (e.way) { const w = e.way, k = e.lost ? w.indexOf(e.lost) : w.length - 1, u = Math.min(k - 1e-6, 0.12 + q * (k - 0.34)), a = Math.floor(u); v.moving.push(e.lost && q > 0.95 ? { kind: 'dot', lost: true, from: w[k - 1], to: w[k], p: 0.66 } : { kind: 'dot', key: String(i), from: w[a], to: w[a + 1], p: u - a }); }
        topo.update(v); fig.say(e.note, playing);
        fig.table(Kit.table(['', 'Bytes'], [{ cells: ['Agreed segment (MSS)', num(m.mss)] }, { hot: old.inner !== z.inner, cells: ['Last packet from a pod', z.inner ? num(z.inner) : 'none yet'] }, { cells: ['Tunnel adds', m.over ? VXLAN : 0] }, { hot: old.outer !== z.outer, cells: ['The same packet on the wire', z.outer ? num(z.outer) : 'never sent'] }, { cells: ['SW1’s ports take', num(m.sw)] }])
          + Kit.table(['', 'Now'], [{ hot: !!z.dead && old.dead !== z.dead, cells: ['Dropped by', z.dead || 'nobody'] }, { hot: over, cells: ['P1 has', z.got] }]));
        const ln = (text, hot) => ({ text, hot }); let out;
        if (s.look === 'SW1') out = ['show interfaces Gi1/0/12 | include MTU|giants', [ln(`  MTU ${m.sw} bytes, BW 10000000 Kbit/sec, DLY 10 usec,`), ln(`     0 runts, ${m.ev.slice(0, i + 1).filter(x => x.lost === 'SW1' && x.kind === 'big').length} giants, 0 throttles`, e.lost === 'SW1' && e.kind === 'big')]];
        else { const me = s.look, o = me === 'N1' ? 'N2' : 'N1', net = o === 'N1' ? '10.244.1' : '10.244.2'; out = [`ip route get ${o === 'N1' ? IP.P1 : IP.P3}`, [ln(m.over ? `${o === 'N1' ? IP.P1 : IP.P3} via ${net}.0 dev vxlan.calico src ${me === 'N1' ? '10.244.1' : '10.244.2'}.0` : `${o === 'N1' ? IP.P1 : IP.P3} via ${IP[o]} dev eth0 src ${IP[me]}`), ln(`# MTU of ${m.over ? 'vxlan.calico' : 'eth0'}: ${m.exit}`)]]; }
        const test = m.works && !m.ev.some(x => x.lost), sz = m.s.mtu - 28, res = !m.works && s.path === 'acl' ? ['2 packets transmitted, 0 received, 100% packet loss'] : test ? [`${sz + 8} bytes from ${IP.P1}: icmp_seq=1 ttl=62`] : m.s.mtu > m.exit ? [`From ${IP.GW} icmp_seq=1 Frag needed and DF set (mtu = ${m.exit})`] : ['2 packets transmitted, 0 received, 100% packet loss'];
        fig.cli(Kit.cli(s.look, ...out) + `\n\n<b>P3#</b> ping -M do -s ${sz} ${IP.P1}\n${over ? res.map(x => `<mark>${Kit.esc(x)}</mark>`).join('\n') : '(run at the end)'}`);
        if (!playing) fig.packets(m.ev.map((x, j) => ({ x, j })).filter(o => o.x.way && o.j <= i).reverse().map(({ x, j }) => ({ key: String(j), text: NAME[x.kind], sub: `${x.way[0]} to ${x.way.at(-1)}${x.lost ? ', dropped' : ''}` })), k => HostnetPackets.pods(m, +k), JSON.stringify([s.net, s.mtu, s.path]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(4 * ST - 0.001);
  }
}
