/* One request through a balancer, and the way the answer takes */
{
  const { IP, MODE, GOOD, CP, LP, run } = Loadbal, fig = Kit.mount('loadbal-path', { read: true });
  if (fig) {
    const { $, player } = fig, s = { mode: 'dnat', gw: 'R1', vip: 'none', client: 'C', look: 'LB' }, ST = 1.6, dot4 = m => m.replace(/:/g, '').replace(/(.{4})(?=.)/g, '$1.');
    const links = [['C', 'R1'], ['R1', 'SW1'], ['LB', 'SW1'], ['SW1', 'S1'], ['SW1', 'S2'], ['D', 'SW1']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.3, y: 0.52 }, SW1: { x: 0.58, y: 0.52, sw: 1 }, LB: { x: 0.58, y: 0.24, sw: 1, up: 1 } }, hosts: [{ id: 'C', x: 0.07, y: 0.52 }, { id: 'D', x: 0.58, y: 0.86 }, { id: 'S1', x: 0.92, y: 0.32 }, { id: 'S2', x: 0.92, y: 0.76 }], links,
      zones: [{ id: 'users', x0: 0, x1: 0.3, label: 'Users' }, { id: 'farm', x0: 0.3, x1: 1, label: 'VLAN 20' }], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const name = e => (e.kind === 'arp' ? (e.arp.op === 1 ? 'ARP request' : 'ARP reply') : e.seg.line ? 'PROXY line' : e.seg.body ? 'Page' : e.seg.lines ? 'Request' : e.seg.flags);
    const load = at => {
      const m = run(s), n = m.n, T = n * ST, arp = { LB: LoadbalPackets.MAC.LB, S1: LoadbalPackets.MAC.S1, S2: LoadbalPackets.MAC.S2 };
      const row = f => m.ev.flatMap((e, i) => { const x = f(e); return x ? [{ a: i * ST, b: (i + 1) * ST, ...x }] : []; });
      const lanes = [{ label: 'Ask', segs: row(e => e.seg && e.dir === 'in' && { kind: e.lost ? 'gap' : 'done', text: e.seg.flags === 'RST' ? 'RST' : name(e).replace('PSH, ACK', '') }) }, { label: 'Answer', segs: row(e => e.seg && e.dir === 'out' && { kind: e.lost ? 'gap' : 'done', text: name(e).replace(', ', '-') }) },
        { label: 'At LB', segs: row(e => e.seg && { kind: e.way.includes('LB') ? 'done' : 'gap', text: e.way.includes('LB') ? 'sees it' : 'blind' }) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], q = p >= T - 1e-6 ? 1 : Math.min(1, Math.max(0, p / ST - i) / 0.85), v = { links: {}, nodes: {}, moving: [], zones: [] }, z = e.st, over = e.kind === 'end';
        links.forEach(l => (v.links[l.id] = {})); if (e.way && !e.flood) e.way.slice(1).forEach((x, k) => (v.links[id(e.way[k], x)].band = true));
        v.nodes = { R1: { sel: s.look === 'R1' }, SW1: { sel: s.look === 'SW1' }, LB: { sel: s.look === 'LB', badge: IP.VIP, tone: 'done' } };
        const put = (way, key, slip) => { const k = way.length - 1, u = Math.min(k - 1e-6, 0.12 + q * (k - 0.34)), a = Math.floor(u), base = { key, from: way[a], to: way[a + 1], p: u - a };
          v.moving.push(slip ? { ...base, kind: 'slip', text: name(e), short: 'ARP' } : e.lost && q > 0.95 ? { kind: 'dot', lost: true, from: way[k - 1], to: way[k], p: 0.66 } : { ...base, kind: 'dot' }); };
        if (e.flood && q > 0.5) ['LB', 'S1', 'S2', ...(s.client === 'C' ? ['D'] : ['R1'])].forEach(x => v.moving.push({ kind: 'slip', key: String(i), text: 'ARP', short: 'ARP', from: 'SW1', to: x, p: 0.2 + (q - 0.5) * 0.7 })); else if (e.way) put(e.way, String(i), e.kind === 'arp');
        topo.update(v); fig.say(e.note, playing);

        const old = (m.ev[i - 1] || e).st, hot = k => i > 0 && old[k] !== z[k], answers = m.ev.slice(0, i + 1).filter(x => x.seg?.body && x.way.at(-1) === s.client).length;
        fig.table(Kit.table(['', 'Now'], [{ hot: hot('sees'), cells: ['S1 sees a client at', z.sees || 'nobody yet'] }, { hot: hot('real'), cells: ['Real client known from', z.real === 'not yet' ? 'nothing yet' : z.real || 'nothing yet'] }, { cells: ['Packets from client via LB', String(z.lbIn)] }, { cells: ['Packets to client via LB', String(z.lbOut)] }, { hot: over, cells: [`${s.client} gets the page`, answers ? 'yes' : over ? 'no, timeout' : 'not yet'] }])
          + '<h4>S1’s settings</h4>' + Kit.table(['What', 'Value'], [{ cells: ['Default gateway', s.gw === 'R1' ? `${IP.R1}, R1` : `${IP.LB}, balancer`] }, { cells: [`${IP.VIP} on loopback`, { none: 'no', quiet: 'yes, silent in ARP', loud: 'yes, answers ARP' }[s.vip]] }]));

        const me = IP[s.client], ln = (text, h) => ({ text, hot: h }), proxy = s.mode === 'l7' || s.mode === 'l4', pair = (a, b) => `${a.padEnd(18)}${b}`; let out;
        if (s.look === 'LB' && proxy) { const r = []; if (z.front) r.push(ln(`${z.front === 'open' ? 'ESTAB    ' : 'SYN-RECV '} ${pair(IP.VIP + ':80', `${me}:${CP}`)}`, hot('front'))); if (z.back && z.sees === IP.LB) r.push(ln(`${z.back === 'open' ? 'ESTAB    ' : 'SYN-SENT '} ${pair(`${IP.LB}:${LP}`, IP.S1 + ':80')}`, hot('back'))); out = ['ss -tan', [ln(`State     ${pair('Local', 'Peer')}`), ...(r.length ? r : [ln('(no connections)')])]]; }
        else if (s.look === 'LB') out = ['ipvsadm -Lnc', [ln('IPVS connection entries'), ln(`pro state       ${pair('source', pair('virtual', 'destination'))}`), ...(z.front ? [ln(`TCP ${(z.front === 'open' ? 'ESTABLISHED' : 'SYN_RECV').padEnd(11)} ${`${me}:${CP}`.padEnd(18)}${pair(IP.VIP + ':80', IP.S1 + ':80')}`, hot('front'))] : [])]];
        else if (s.look === 'R1') { const k = s.client === 'C' ? z.arp : ''; out = ['show ip arp ' + IP.VIP, [ln('Protocol  Address      Age (min)  Hardware Addr   Type  Interface'), ...(k ? [ln(`Internet  ${IP.VIP}          0  ${dot4(arp[k])}  ARPA  GigabitEthernet0/1`, hot('arp') || k !== 'LB')] : [])]]; }
        else out = ['show mac address-table dynamic vlan 20', [ln('Vlan    Mac Address       Type        Ports'), ln('----    -----------       --------    -----'), ...[['LB', 1], ['S1', 2], ['S2', 3], ['R1', 24]].map(([x, port]) => ln(`  20    ${dot4(LoadbalPackets.MAC[x])}    DYNAMIC     Gi1/0/${port}`))]];
        const peer = z.sees === IP.LB ? `${IP.LB}:${LP}` : `${me}:${CP}`, mine = z.sees === IP.LB || (s.mode === 'dnat' && z.arp !== 'S1') ? IP.S1 : IP.VIP, state = { open: 'ESTAB    ', 'SYN received': 'SYN-RECV ', 'SYN sent': 'SYN-RECV ' }[z.back];
        fig.cli(Kit.cli(s.look, ...out) + '\n\n' + Kit.cli('S1', 'ss -tan', [ln(`State     ${pair('Local', 'Peer')}`), ...(z.sees && state ? [ln(`${state} ${pair(mine + ':80', peer)}`, hot('back'))] : [ln('(no connections)')])]));
        if (!playing) fig.packets(m.ev.map((x, j) => ({ x, j })).filter(o => o.x.kind !== 'end' && o.j <= i).reverse().map(({ x, j }) => ({ key: String(j), text: name(x), sub: x.kind === 'arp' ? `${x.arp.from}, ${x.arp.op === 1 ? 'to everyone' : 'to ' + x.arp.to}` : `${x.way[0]} to ${x.way.at(-1)}${x.lost ? ', dropped' : ''}` })), k => LoadbalPackets.path(m.ev[k], s.mode), JSON.stringify([s.mode, s.gw, s.vip, s.client]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'bad' ? 3.5 * ST - 0.001 : at);
    };
    const check = (k, v) => { s[k] = v; const r = $('set').querySelector(`input[name="loadbal-path-${k}"][value="${v}"]`); if (r) r.checked = true; };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; if (k === 'mode') { check('gw', GOOD[v].gw); check('vip', GOOD[v].vip); } load(0); player.play(); });
    load('bad');
  }
}
