/* One connection through the network inside a server */
{
  const { IP, path, seen } = Hostnet, fig = Kit.mount('hostnet-path', { read: true });
  if (fig) {
    const { $, player } = fig, s = { dir: 'out', fault: 'masq', look: 'H1' }, ST = 1.6;
    const links = [['C1', 'br0'], ['C2', 'br0'], ['br0', 'H1'], ['H1', 'R1'], ['R1', 'S']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { br0: { x: 0.29, y: 0.52, sw: 1 }, H1: { x: 0.52, y: 0.52 }, R1: { x: 0.76, y: 0.52 } }, hosts: [{ id: 'C1', x: 0.08, y: 0.28 }, { id: 'C2', x: 0.08, y: 0.78 }, { id: 'S', x: 0.94, y: 0.52 }], links,
      zones: [{ id: 'in', x0: 0, x1: 0.63, label: 'Inside server H1' }, { id: 'out', x0: 0.63, x1: 1, label: 'Network' }], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id, name = e => (e.kind === 'arp' ? 'ARP request' : e.seg.flags);
    const load = at => {
      const m = path(s), n = m.n, T = n * ST, row = f => m.ev.flatMap((e, i) => { const x = f(e); return x ? [{ a: i * ST, b: (i + 1) * ST, ...x }] : []; }), side = d => row(e => e.seg?.dir === d && { kind: e.lost ? 'gap' : 'done', text: e.seg.flags.replace('SYN, ACK', 'SYN-ACK').replace('RST, ACK', 'RST') });
      const lanes = [{ label: 'Ask', segs: side('ask') }, { label: 'Answer', segs: side('ans') }, { label: 'Where', segs: row(e => e.seg && { kind: 'done', text: e.way.includes('br0') ? 'inside' : 'outside' }) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], z = e.st, q = p >= T - 1e-6 ? 1 : Math.min(1, Math.max(0, p / ST - i) / 0.85), v = { links: {}, nodes: {}, moving: [] }, over = e.kind === 'end';
        links.forEach(l => (v.links[l.id] = {})); if (e.seg) e.way.slice(1).forEach((x, k) => (v.links[id(e.way[k], x)].band = true));
        for (const x of ['br0', 'H1', 'R1']) v.nodes[x] = { sel: s.look === x };
        v.nodes.H1.badge = z.dead === 'at H1' ? 'drops it' : z.entry ? (s.fault === 'masq' && s.dir === 'out' ? 'no NAT' : 'NAT entry') : ''; if (z.entry) v.nodes.H1.tone = 'done'; if (z.dead === 'at R1') v.nodes.R1.badge = 'no route';
        if (e.kind === 'arp') { if (q < 0.5) v.moving.push({ kind: 'slip', key: String(i), text: 'ARP', from: 'C1', to: 'br0', p: 0.25 + q }); else ['C2', 'H1'].forEach(x => v.moving.push({ kind: 'slip', key: String(i), text: 'ARP', from: 'br0', to: x, p: 0.25 + (q - 0.5) })); }
        else if (e.seg) { const w = e.way, k = w.length - 1, u = Math.min(k - 1e-6, 0.12 + q * (k - 0.34)), a = Math.floor(u); v.moving.push(e.lost && q > 0.95 ? { kind: 'dot', lost: true, from: w[k - 1], to: w[k], p: 0.66 } : { kind: 'dot', key: String(i), from: w[a], to: w[a + 1], p: u - a }); }
        topo.update(v); fig.say(e.note, playing);

        const c = seen(m.ev, i), old = i ? seen(m.ev, i - 1) : { inner: {}, outer: {} }, rows = [['br0, asked', 'inner', 'ask'], ['br0, answer', 'inner', 'ans'], ['H1’s eth0, asked', 'outer', 'ask'], ['H1’s eth0, answer', 'outer', 'ans']];
        /* What R1 drops never comes back to H1. */
        const val = ([, k, d]) => (k === 'outer' && d === 'ans' && z.dead === 'at R1' ? '' : c[k][d]);
        fig.table('<h4>What a capture shows</h4>' + Kit.table(['Taken at', 'Packet'], rows.map(r => ({ hot: !!val(r) && val(r) !== old[r[1]][r[2]], cells: [r[0], val(r) || (over ? 'nothing' : 'nothing yet')] }))) + Kit.table(['', 'Now'], [{ hot: over, cells: ['Connection', !over ? 'not open yet' : m.works ? 'open' : ({ bind: 'refused' }[s.fault] || (z.dead === 'no ARP answer' && s.dir === 'out' ? 'no route to host' : 'timeout'))] }]));

        const ln = (text, hot) => ({ text, hot }), none = ln('(no entries)'), line = e => { const g = e.seg, f = { SYN: 'S', 'SYN, ACK': 'S.', 'RST, ACK': 'R.' }[g.flags]; return `IP ${g.src}.${g.sport} > ${g.dst}.${g.dport}: Flags [${f}], length 0`; }; let out;
        const dump = k => { const r = m.ev.slice(0, i + 1).flatMap((x, j) => (k === 'inner' && x.kind === 'arp' ? [ln(`ARP, Request who-has ${x.arp.ip} tell ${IP[x.arp.from]}, length 28`, j === i)] : x.seg && x.way.includes('br0') === (k === 'inner') && !(k === 'outer' && x.lost && x.way[0] === 'S') ? [ln(line(x), j === i)] : [])); return r.length ? r : [ln('(nothing yet)')]; };
        if (s.look === 'br0') out = ['tcpdump -ni br0', dump('inner')];
        else if (s.look === 'H1') out = ['conntrack -L -p tcp', z.entry ? [ln(`tcp 6 ${z.entry.state} ${z.entry.a}${z.entry.state === 'SYN_SENT' ? ' [UNREPLIED]' : ''}`, e.seg && !over), ln(`      ${z.entry.b}`)] : [none]];
        else out = ['show ip route ' + IP.C1, [m.far === IP.X ? ln('% Subnet not in table') : ln('% Network not in table', z.dead === 'at R1')]];
        fig.cli(Kit.cli(s.look === 'br0' ? 'H1' : s.look, ...out) + '\n\n' + Kit.cli('H1', 'tcpdump -ni eth0', dump('outer')));
        if (!playing) fig.packets(m.ev.map((x, j) => ({ x, j })).filter(o => o.x.way && o.j <= i).reverse().map(({ x, j }) => ({ key: String(j), text: name(x), sub: x.kind === 'arp' ? 'C1, to everyone' : `${x.way[0]} to ${x.way.at(-1)}${x.lost ? ', dropped' : ''}` })), k => HostnetPackets.path(m.ev[k]), JSON.stringify([s.dir, s.fault]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(3 * ST - 0.001);
  }
}
