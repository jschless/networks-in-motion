/* A Kubernetes service behind BGP: which node, which pod, and who the pod thinks is calling */
{
  const { IP, svc, AS } = HostnetSvc, fig = Kit.mount('hostnet-svc', { read: true });
  if (fig) {
    const { $, player } = fig, s = { policy: 'Cluster', ready: 'yes', route: 'bgp', node: 'N2', look: 'TOR' }, ST = 1.6;
    const links = [['C', 'TOR'], ['TOR', 'N1'], ['TOR', 'N2'], ['N1', 'P1'], ['N1', 'P2'], ['N2', 'P3']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { TOR: { x: 0.32, y: 0.52 }, N1: { x: 0.62, y: 0.3, up: 1 }, N2: { x: 0.62, y: 0.78 } }, hosts: [{ id: 'C', x: 0.07, y: 0.52 }, { id: 'P1', x: 0.92, y: 0.18 }, { id: 'P2', x: 0.92, y: 0.44 }, { id: 'P3', x: 0.92, y: 0.78 }], links,
      zones: [{ id: 'net', x0: 0, x1: 0.47, label: 'Network' }, { id: 'kube', x0: 0.47, x1: 1, label: 'Cluster' }], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id, name = e => e.seg.flags;
    const load = at => {
      const m = svc({ ...s, ready: s.ready === 'yes' }), n = m.n, T = n * ST, row = f => m.ev.flatMap((e, i) => { const x = f(e, i); return x ? [{ a: i * ST, b: (i + 1) * ST, ...x }] : []; });
      const lanes = [{ label: 'Routes', segs: row(e => ({ kind: 'path', text: e.st.paths.length === 2 ? '2 paths' : '1 path' })) }, { label: 'Ask', segs: row(e => e.seg?.dir === 'ask' && { kind: e.lost ? 'gap' : 'done', text: e.lost ? 'dropped' : `to ${e.way.at(-1)}` }) }, { label: 'Answer', segs: row(e => e.seg?.dir === 'ans' && { kind: 'done', text: `to ${e.way.at(-1)}` }) }, { label: 'BGP', segs: row(e => e.kind === 'bgp' && { kind: 'work', text: e.gone ? 'withdraw' : 'announce' }) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], z = e.st, q = p >= T - 1e-6 ? 1 : Math.min(1, Math.max(0, p / ST - i) / 0.85), v = { links: {}, nodes: {}, moving: [] }, over = e.kind === 'end', down = s.ready === 'no' && i > 0;
        links.forEach(l => (v.links[l.id] = {})); if (e.seg) e.way.slice(1).forEach((x, k) => (v.links[id(e.way[k], x)].band = true)); else z.paths.forEach(x => (v.links['TOR-' + x].band = true));
        if (down) v.links['N2-P3'] = { cost: 'not ready' };
        v.nodes = { TOR: { sel: s.look === 'TOR', badge: z.paths.length === 2 ? 'two paths' : 'one path' }, N1: { sel: s.look === 'N1', badge: z.paths.includes('N1') ? 'next hop' : '', tone: z.paths.includes('N1') ? 'done' : '' }, N2: { sel: s.look === 'N2', badge: z.dead === 'at N2' ? 'drops it' : z.paths.includes('N2') ? 'next hop' : 'no route', tone: z.paths.includes('N2') ? 'done' : '' } };
        if (e.moves) e.moves.forEach((x, k) => v.moving.push({ kind: 'slip', key: `${i}.${k}`, text: e.gone ? 'withdraw' : 'BGP', short: 'BGP', from: x.from, to: x.to, p: 0.2 + 0.6 * q }));
        if (e.seg) { const w = e.way, k = w.length - 1, u = Math.min(k - 1e-6, 0.12 + q * (k - 0.34)), a = Math.floor(u); v.moving.push(e.lost && q > 0.95 ? { kind: 'dot', lost: true, from: w[k - 1], to: w[k], p: 0.66 } : { kind: 'dot', key: `${i}.0`, from: w[a], to: w[a + 1], p: u - a }); }
        topo.update(v); fig.say(e.note, playing);

        const old = (m.ev[i - 1] || e).st, share = k => (k === 'P3' && !m.pods.includes('P3') ? 'none, not ready' : m.share[k] + '%');
        fig.table(Kit.table(['', 'Now'], [{ hot: i > 0 && old.paths.length !== z.paths.length, cells: ['Paths on TOR', z.paths.join(' and ')] }, { hot: old.pod !== z.pod, cells: ['Pod chosen', z.pod || (over || z.dead ? 'none' : 'not yet')] }, { hot: old.sees !== z.sees, cells: ['That pod logs', z.sees || (over || z.dead ? 'nothing' : 'nothing yet')] }, { hot: over, cells: ['C’s connection', over ? (m.works ? 'open' : 'timeout') : 'not open yet'] }])
          + '<h4>Share of many connections</h4>' + Kit.table(['Goes to', 'Share'], [...['P1', 'P2', 'P3'].map(k => ({ sel: k === z.pod, cells: [`${k}, on ${HostnetSvc.HOME[k]}`, share(k)] })), { hot: m.share.lost > 0 && !!z.dead, cells: ['Dropped at N2', m.share.lost + '%'] }]));

        const ln = (text, hot) => ({ text, hot }); let out;
        if (s.look === 'TOR') out = ['show ip route 198.51.100.100', [ln(`Routing entry for ${IP.VIP}/32`), ln(s.route === 'bgp' ? `  Known via "bgp ${AS.TOR}", distance 20, metric 0` : '  Known via "static", distance 1, metric 0'), ln('  Routing Descriptor Blocks:'), ...z.paths.map((x, k) => ln(`  ${k ? ' ' : '*'} ${IP[x]}`, i > 0 && old.paths.length !== z.paths.length))]];
        else {
          const mine = m.pods.filter(x => HostnetSvc.HOME[x] === s.look), list = m.local ? mine : m.pods, real = i ? list : m.local ? ['P1', 'P2', 'P3'].filter(x => HostnetSvc.HOME[x] === s.look) : ['P1', 'P2', 'P3'], ch = m.local ? 'KUBE-SVL-WEB' : 'KUBE-SVC-WEB', k = real.length;
          out = ['iptables-save | grep WEB', [ln(`-A KUBE-SERVICES -d ${IP.VIP}/32 -p tcp --dport 80 -j KUBE-EXT-WEB`), ...(m.local ? [] : [ln('-A KUBE-EXT-WEB -j KUBE-MARK-MASQ')]), ...(k ? [ln(`-A KUBE-EXT-WEB -j ${ch}`), ...real.map((x, j) => ln(`-A ${ch} ${j < k - 1 ? `-m statistic --mode random --probability ${(1 / (k - j)).toFixed(3)} ` : ''}-j KUBE-SEP-${x}`, z.pod === x && s.look === m.node))] : [ln(`-A KUBE-EXTERNAL-SERVICES -d ${IP.VIP}/32 -p tcp --dport 80 -j DROP`, true)])]];
        }
        const peer = z.sees ? `${z.sees}:${m.local ? HostnetSvc.CP : HostnetSvc.SP}` : '', who = z.pod || m.pod || 'P1';
        fig.cli(Kit.cli(s.look, ...out) + '\n\n' + Kit.cli(who, 'ss -tan', [ln(`State     ${'Local'.padEnd(18)}Peer`), z.sees ? ln(`${over ? 'ESTAB    ' : 'SYN-RECV '} ${(IP[who] + ':80').padEnd(18)}${peer}`, old.sees !== z.sees) : ln('(no connections)')]));
        if (!playing) fig.packets(m.ev.map((x, j) => ({ x, j })).filter(o => (o.x.moves || o.x.way) && o.j <= i).reverse().flatMap(({ x, j }) => (x.moves ? x.moves.map((y, k) => ({ key: `${j}.${k}`, text: x.gone ? 'Withdraw' : 'BGP UPDATE', sub: `${y.from} to ${y.to}` })) : [{ key: `${j}.0`, text: name(x), sub: `${x.way[0]} to ${x.way.at(-1)}${x.lost ? ', dropped' : ''}` }])), k => { const [j, x] = k.split('.'); return HostnetPackets.svc(m.ev[j], +x); }, JSON.stringify([s.policy, s.ready, s.route, s.node]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(2.45 * ST);
  }
}
