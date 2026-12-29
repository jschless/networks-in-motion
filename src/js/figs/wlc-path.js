/* A client's frame, hop by hop, with central and local switching */
{
  const { path, V, ADDR } = Wlc, fig = Kit.mount('wlc-path', { read: true });
  if (fig) {
    const { $, player } = fig, s = { mode: 'central', to: 'S', port: 'trunk', fault: 'none', look: 'SW1' }, ST = 1.5, FORM = { air: 'air', tunnel: 'tunnel' };
    const links = [['A', 'AP1'], ['AP1', 'SW1'], ['SW1', 'P'], ['SW1', 'CORE'], ['CORE', 'WLC'], ['CORE', 'S']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { AP1: { x: 0.24, y: 0.52, ap: 1 }, SW1: { x: 0.44, y: 0.52, sw: 1, up: 1 }, CORE: { x: 0.74, y: 0.52, sw: 1 }, WLC: { x: 0.74, y: 0.2, sw: 1, up: 1 } }, hosts: [{ id: 'A', x: 0.06, y: 0.52 }, { id: 'P', x: 0.44, y: 0.88 }, { id: 'S', x: 0.94, y: 0.52 }], links,
      zones: [{ id: 'branch', x0: 0, x1: 0.56, label: 'Branch' }, { id: 'hq', x0: 0.56, x1: 1, label: 'Head office' }], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const load = at => {
      const m = path(s), n = m.ev.length, T = n * ST, C = s.mode === 'central', trunk = s.port === 'trunk';
      const where = k => (k.form === 'plain' ? (k.tag ? 'VLAN ' + k.tag : 'plain') : FORM[k.form]);
      const frame = []; m.ev.forEach((e, i) => { if (!e.pkt) return; const text = e.pkt.lost ? 'lost' : where(e.pkt), l = frame[frame.length - 1], kind = e.pkt.lost ? 'gap' : e.pkt.form === 'tunnel' ? 'wait' : 'done'; if (l && l.text === text && l.b === i * ST) l.b += ST; else frame.push({ a: i * ST, b: (i + 1) * ST, kind, text }); });
      const st = []; m.ev.forEach((e, i) => { const l = st[st.length - 1]; if (l && l.text === e.ap) l.b = (i + 1) * ST; else st.push({ a: i * ST, b: (i + 1) * ST, kind: e.ap === 'Connected' ? 'done' : e.ap === 'Standalone' ? 'wait' : 'gap', text: e.ap }); });
      const fail = m.ev.findIndex(e => e.broken), lanes = [{ label: 'Frame', segs: frame }, { label: 'AP1', segs: st }, { label: s.fault === 'wan' ? 'WAN' : 'WLC', segs: fail < 0 ? [{ a: 0, b: T, kind: 'done', text: 'up' }] : [{ a: 0, b: fail * ST, kind: 'done', text: 'up' }, { a: fail * ST, b: T, kind: 'gap', text: 'down' }] }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], q = p >= T - 1e-6 ? 1 : Math.min(1, (p / ST - i) / 0.75), down = e.broken, v = { links: {}, nodes: {}, moving: [], zones: [] };
        const route = new Set(m.works ? m.ev.filter(x => x.from).map(x => id(x.from, x.to)) : []), known = m.ev.slice(0, i + 1).filter(x => x.from && !x.pkt.lost);
        links.forEach(l => (v.links[l.id] = { band: route.has(l.id) && !e.down }));
        Object.assign(v.links['SW1-CORE'], { cost: 'WAN', cut: down && s.fault === 'wan' }); v.links['CORE-WLC'].cut = down && s.fault === 'wlc'; if (!C) v.links['CORE-WLC'].cost = 'control'; v.links['A-AP1'].cut = !!e.down;
        v.nodes = { AP1: { badge: { Connected: C ? 'local mode' : 'connected', Standalone: 'standalone', Discovery: 'searching' }[e.ap], tone: e.ap === 'Connected' ? 'done' : '', sel: s.look === 'AP1' }, SW1: { sel: s.look === 'SW1', badge: trunk ? 'trunk 10, 20' : 'access 10' }, CORE: { sel: s.look === 'CORE' }, WLC: { sel: s.look === 'WLC', badge: down && s.fault === 'wlc' ? 'off' : '', tone: down && s.fault === 'wlc' ? '' : 'done' } };
        if (e.from) v.moving.push(e.pkt.lost && q > 0.6 ? { kind: 'dot', lost: true, from: e.from, to: e.to, p: 0.6 } : { kind: 'dot', key: String(i), from: e.from, to: e.to, p: 0.22 + 0.56 * q });
        topo.update(v); fig.say(e.note, playing);
        const last = m.ev.slice(0, i + 1).reverse().find(x => x.pkt), size = last ? (last.pkt.form === 'air' ? 'not a wired frame' : `${WlcPackets.hop(last.pkt).bytes.length} bytes`) : 'none yet', hot = (a, b) => i > 0 && a !== b;
        const psk = e.ap === 'Discovery' ? 'nobody can join' : 'yes', eap = { Discovery: 'nobody can join', Standalone: 'only with RADIUS in the branch or users on AP1' }[e.ap] || (down ? 'not now' : 'yes'), prev = m.ev[i - 1] || e;
        fig.table(Kit.table(['', 'Now'], [{ hot: hot(e.ap, prev.ap), cells: ['AP1', e.ap === 'Discovery' ? 'looking for a controller' : e.ap.toLowerCase()] }, { cells: ['A’s address', e.down ? 'no network' : port20() ? `${m.me}, set by hand` : m.me] }, { cells: ['A enters the wire at', C ? `WLC, VLAN ${V.central}` : `AP1’s switch port, VLAN ${V.local}`] }, { hot: hot(e.crossed, prev.crossed), cells: ['Crossed the WAN', `${e.crossed} time${e.crossed === 1 ? '' : 's'}`] }, { cells: ['Last frame', size] }])
          + '<h4>Can a new client join?</h4>' + Kit.table(['Network', 'Now'], [{ hot: hot(e.ap, prev.ap), cells: ['WPA2 password', C && down && e.ap === 'Connected' ? 'not now' : psk] }, { hot: hot(e.ap, prev.ap), cells: ['802.1X', eap] }]));
        function port20() { return !C && !trunk; }

        const line = text => ({ text }), hotLine = text => ({ hot: true, text }), here = x => known.some(k => k.from === x || k.to === x), learnedAt = (sw, from) => known.some(k => k.from === from && k.to === sw && k.pkt.form === 'plain'), W = down && s.fault === 'wlc';
        const table = rows => [line('Vlan    Mac Address       Type        Ports'), line('----    -----------       --------    -----'), ...rows]; let out;
        if (s.look === 'SW1') out = ['show mac address-table interface Gi1/0/1', table([line(`  ${V.mgmt}    0200.0000.a101    DYNAMIC     Gi1/0/1`), ...(learnedAt('SW1', 'AP1') ? [hotLine(`  ${V.local}    0200.0000.0a0a    DYNAMIC     Gi1/0/1`)] : [])])];
        else if (s.look === 'CORE') out = ['show mac address-table interface Te1/0/1', table([...(W ? [] : [line('  99    0200.0000.0020    DYNAMIC     Te1/0/1')]), ...(learnedAt('CORE', 'WLC') ? [hotLine(` ${V.central}    0200.0000.0a0a    DYNAMIC     Te1/0/1`)] : [])])];
        else if (s.look === 'WLC') out = ['show wireless client summary', W ? [line('(powered off)')] : down && s.fault === 'wan' && e.ap !== 'Connected' ? [line('Number of Clients: 0')] : [line('Number of Clients: 1'), line('MAC Address     AP Name   State      Method'), line('0200.0000.0a0a  AP1       Run        Dot1x')]];
        else out = ['show capwap client rcb', [line('Name                 : AP1'), { hot: e.ap !== 'Connected', text: `OperationState       : ${e.ap === 'Connected' ? 'UP' : 'DISCOVERY'}` }, line(`ApMode               : ${C ? 'Local' : 'FlexConnect'}`), line('MwarName             : WLC'), line(`MwarApMgrIp          : ${ADDR.WLC}`)]];
        fig.cli(Kit.cli(s.look, ...out));
        if (!playing) { const text = k => `${k.reply ? 'Reply' : 'Ping'}, ${where(k)}`; fig.packets(m.ev.map((x, j) => ({ x, j })).filter(o => o.x.pkt && o.j <= i).reverse().map(({ x, j }) => ({ key: String(j), text: text(x.pkt), sub: `${x.from} to ${x.to}${x.pkt.lost ? ', lost' : ''}` })), k => WlcPackets.hop(m.ev[k].pkt), JSON.stringify([s.mode, s.to, s.port, s.fault])); }
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, Math.min(at, T));
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(ST * 1.55);
  }
}
