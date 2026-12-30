/* IPv6 on the same access switch: a real router, a laptop that shares its connection, and four checks to switch on and off */
{
  const M = L2secV6, fig = Kit.mount('l2sec-raguard', { read: true });
  if (fig) {
    const { MAC, PORT, CHECKS, NAME } = M, { dots } = L2sec, { $, player } = fig, ST = 2.4, s = { event: 'ra', net: 'v6', ra: false, dhcp: false, nd: false, src: false, look: 'S1' };
    const topo = new Kit.Topology($('stage'), { nodes: { S1: { x: 0.45, y: 0.5, sw: 1 }, R1: { x: 0.86, y: 0.5 } }, hosts: [{ id: 'A', x: 0.08, y: 0.2 }, { id: 'X', x: 0.08, y: 0.8 }], links: [['A', 'S1'], ['X', 'S1'], ['S1', 'R1']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const link = (a, b) => topo.links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const LABEL = { rs: ['Router solicitation', 'RS'], ra: ['Router advertisement', 'RA'], na: ['Neighbor advertisement', 'NA'], Solicit: ['DHCPv6 Solicit', 'Solicit'], Reply: ['DHCPv6 Reply', 'Reply'], ping: ['Ping', 'Ping'], dns: ['DNS query', 'DNS'] };
    const KIND = { looking: 'wait', 'router found': 'work', 'no router': 'gap', online: 'done', 'via X': 'loop', 'DNS from X': 'loop' }, ONLY = { ra: 'router advertisements', dhcp: 'DHCPv6', nd: 'neighbor discovery', src: 'data packets' };
    const load = at => {
      const m = M.first(s), steps = m.steps, n = steps.length, T = n * ST;
      const lane = (label, get) => { const segs = []; steps.forEach((x, i) => { const v = get(x); if (!v) return; const l = segs[segs.length - 1]; if (l && l.text === v[1] && Math.abs(l.b - i * ST) < 1e-6) l.b = (i + 1) * ST; else segs.push({ a: i * ST, b: (i + 1) * ST, kind: v[0], text: v[1] }); }); return { label, segs }; };
      const lanes = [lane('A', x => [KIND[x.now.A.state], x.now.A.state]), lane('Router', x => (x.now.A.gwBy ? [x.now.A.gwBy === 'X' ? 'loop' : 'done', x.now.A.gwBy] : null)), lane('Drops', x => (x.by ? ['gap', x.from === 'R1' ? 'R1’s' : 'X’s'] : null))];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), x = steps[i], q = p >= T - 1e-6 ? 1 : Math.min(1, (p / ST - i) / 0.7), now = x.now, was = i ? steps[i - 1].now : now, v = { links: {}, nodes: {}, moving: [] };
        topo.links.forEach(l => { const h = l.a === 'S1' ? 'R1' : l.a; v.links[l.id] = { cost: PORT[h], short: PORT[h].slice(2) }; });
        const data = x.pkt && ['ping', 'dns'].includes(x.pkt.type); if (data && !x.dropAt) x.hops.forEach(([a, b]) => (v.links[link(a, b)].band = true));
        const on = CHECKS.filter(c => s[c]); v.nodes.S1 = { sel: s.look === 'S1', badge: on.length ? `${on.length} check${on.length > 1 ? 's' : ''} on` : 'no checks' }; v.nodes.R1 = { sel: s.look === 'R1', badge: s.net === 'v4' ? 'IPv4 only' : M.R1LL };
        if (x.hops.length) {
          const [text, short] = LABEL[x.pkt.type], base = { key: String(i), kind: data ? 'dot' : 'slip', text: short, short };
          const put = ([a, b, drop], z) => { if (drop && z >= 0.62) v.moving.push({ kind: 'dot', lost: true, from: a, to: b, p: 0.7 }); else v.moving.push({ ...base, from: a, to: b, p: 0.16 + z * (drop ? 0.6 : 0.66) }); };
          if (x.serial) { const k = Math.min(x.hops.length - 0.001, q * x.hops.length), h = Math.floor(k); put(x.hops[h], k - h); } else if (x.hops.length === 1) put(x.hops[0], q); else if (q < 0.45) put(x.hops[0], q / 0.45); else x.hops.slice(1).forEach(h => put(h, (q - 0.45) / 0.55));
        }
        topo.update(v); fig.say(x.text, playing);

        const A = now.A, B = was.A, tell = [...steps.slice(0, i + 1)].reverse().find(y => y.verdicts), hot = (a, b) => i > 0 && String(a) !== String(b);
        const believe = Kit.table(['', 'A'], [{ hot: hot(A.ips, B.ips), cells: ['Global address', A.ips.join(', ') || 'none'] }, { hot: hot(A.gw, B.gw), cells: ['Default router', A.gw ? `${A.gw} (${A.gwBy})` : 'none'] }, { hot: hot(A.gwMac, B.gwMac), cells: ['Its MAC', A.gwMac ? `${dots(A.gwMac)} (${A.gwMac === MAC.X ? 'X' : 'R1'})` : 'unknown'] }, { hot: hot(A.dns, B.dns), cells: ['DNS server', A.dns ? `${A.dns}${A.dnsBy === 'X' ? ' (X)' : ''}` : 'none'] }]).replace(/<td>/g, '<td style="overflow-wrap:anywhere">');
        const checks = Kit.table(['Check', tell ? 'X’s message' : 'Reads'], CHECKS.map(c => { const z = tell?.verdicts.find(y => y.c === c); return { hot: !!z && z.sees && tell === x, cells: [`${NAME[c]}, ${s[c] ? 'on' : 'off'}`, !z ? ONLY[c] : z.sees ? (z.on ? 'dropped' : 'would drop it') : z.on ? `passes: reads ${ONLY[c]}` : 'wouldn’t read it'] }; }));
        fig.table('<h4>What A believes</h4>' + believe + '<h4>The four checks on S1</h4>' + checks);

        const news = now.log.length > was.log.length, logs = now.log.map((t, k) => ({ text: t, hot: news && k === now.log.length - 1 })), out = [];
        if (s.look === 'R1') out.push(s.net === 'v4' ? Kit.cli('R1', 'show ipv6 interface brief', [{ text: '(no interface has an IPv6 address)' }]) : Kit.cli('R1', 'show ipv6 dhcp binding', now.leases.flatMap(w => [{ hot: !was.leases.includes(w), text: `Client: ${M.ll(MAC[w]).toUpperCase()}` }, { text: `  DUID: 00030001${MAC[w].replace(/:/g, '').toUpperCase()}` }, { hot: !was.leases.includes(w), text: `    Address: ${M.IP[w].toUpperCase()}` }])));
        else {
          const row = b => ({ hot: !was.table.some(o => o.ip === b.ip) && i > 0, text: `${b.how.padEnd(4)}${b.ip.toUpperCase().padEnd(41)}${dots(b.mac)}  ${PORT[b.who].padEnd(8)}10    REACHABLE` });
          out.push(Kit.cli('S1', 'show device-tracking database', m.table ? [...logs, ...(logs.length ? [{ text: '' }] : []), { text: '    Network Layer Address                    Link Layer Address  Interface  vlan  state'.replace('Address  Interface  ', 'Addr  Intf    ').replace('Link Layer Addr ', 'Link Layer Addr') }, ...now.table.map(row)] : [...logs, ...(logs.length ? [{ text: '' }] : []), { text: '(empty: neither ND inspection nor source guard is on)' }]));
        }
        out.push(Kit.cli('A', 'ip -6 route show default', [{ hot: hot(A.gw, B.gw), text: A.gw ? `default via ${A.gw} dev eth0 proto ra` : '(no IPv6 route)' }]), Kit.cli('A', 'ip -6 neighbor show', [...(A.gw ? [{ hot: hot(A.gwMac, B.gwMac), text: `${A.gw} dev eth0 lladdr ${A.gwMac} router` }] : [{ text: '(nothing)' }])]));
        fig.cli(out.join('\n\n'));
        if (!playing) fig.packets(steps.map((y, k) => ({ y, k })).filter(z => z.y.pkt && z.k <= i).map(({ y, k }) => ({ key: String(k), text: LABEL[y.pkt.type][0], sub: `from ${y.from}${y.dropAt ? ', dropped' : ''}` })).reverse(), k => L2secV6Packets.build(steps[+k].pkt), JSON.stringify([s.event, s.net, ...CHECKS.map(c => s[c])]));
      };
      const start = at === 'act' ? steps.findIndex(x => x.kind === 'rogue') : 0;
      player.load({ duration: T, stops: steps.map((x, i) => i * ST).concat(T), lanes, axis: steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, start * ST + (at === 'act' ? ST * 0.52 : 0));
    };
    const show = () => ['event', 'net', ...CHECKS].forEach(k => { const v = CHECKS.includes(k) ? (s[k] ? 'on' : 'off') : s[k], e = $('set').querySelector(`input[name="l2sec-raguard-${k}"][value="${v}"]`); if (e) e.checked = true; });
    /* Some choices need another one to mean anything, so the older choice gives way. */
    fig.set((k, v) => {
      s[k] = CHECKS.includes(k) ? v === 'on' : v;
      if (s.net === 'v4' && M.NEEDS6.includes(s.event)) { if (k === 'event') s.net = 'v6'; else s.event = 'none'; }
      if (s.net === 'uplink' && !s.ra && !s.dhcp) { if (k === 'net') s.ra = true; else s.net = 'v6'; }
      show(); load(0); player.play();
    });
    load('act');
  }
}
