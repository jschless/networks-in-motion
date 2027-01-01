/* Something breaks in the service, and the customer's routers find out, or don't */
{
  const M = L2vpn, fig = Kit.mount('l2vpn-cut', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'ac', cust: 'ospf', pass: 'off', look: 'PE1' }, ST = 2.4, WAY = ['R1', 'PE1', 'P', 'PE2', 'R2'], SIDE = ['R1', 'ISP', 'R2'], SEGS = ['ac1', 'core1', 'core2', 'ac2'];
    const links = [...WAY.slice(1).map((b, i) => [WAY[i], b]), ['R1', 'ISP'], ['ISP', 'R2']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.08, y: 0.36, up: 1 }, PE1: { x: 0.29, y: 0.36, up: 1 }, P: { x: 0.5, y: 0.36, up: 1 }, PE2: { x: 0.71, y: 0.36, up: 1 }, R2: { x: 0.92, y: 0.36, up: 1 }, ISP: { x: 0.5, y: 0.82 } }, links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const clock = t => (t === null ? 'before' : t === 0 ? '0' : t < 1 ? `${Math.round(t * 1000)} ms` : `${t} s`);
    const load = at => {
      const m = M.cut(s), n = m.steps.length, T = n * ST, merge = f => { const out = []; m.steps.forEach((x, i) => { const g = f(x), l = out[out.length - 1]; if (l && l.text === g.text) l.b += ST; else out.push({ a: i * ST, b: (i + 1) * ST, ...g }); }); return out; };
      const ud = k => merge(x => ({ kind: x[k] === 'up' ? 'done' : 'gap', text: x[k] })), tr = k => merge(x => (x[k] === 'lost' ? { kind: 'gap', text: 'lost' } : { kind: 'path', text: x[k] === 'pw' ? 'service' : 'backup' }));
      const lanes = [{ label: 'R1 port', segs: ud('R1') }, { label: 'PW', segs: ud('pw1') }, { label: 'R1→R2', segs: tr('fwd') }, { label: 'R2→R1', segs: tr('back') }];
      /* Where a frame gets to: the list of places, and whether it is lost on the last leg. */
      const trip = (x, dir) => { const mode = x[dir], east = dir === 'fwd'; if (mode === 'backup') return { way: east ? SIDE : [...SIDE].reverse() }; const way = east ? WAY : [...WAY].reverse(); if (mode === 'pw') return { way };
        const upto = (east ? x.pw1 : x.pw2) === 'down' ? 1 : { ac: 3, core: east ? 2 : 1, label: 3 }[s.fault]; return { way: way.slice(0, upto + 2), lost: true }; };
      const msgs = m.steps.map((x, i) => ({ x, i })).filter(o => o.x.msg && !o.x.end);
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), x = m.steps[i], w = m.steps[i - 1] || x, q = p >= T - 1e-6 ? 1 : Math.max(0, Math.min(1, p / ST - i)), v = { links: {}, nodes: {}, moving: [] }, f = trip(x, 'fwd'), b = trip(x, 'back');
        links.forEach(l => (v.links[l.id] = {})); v.links['R1-ISP'].cost = v.links['ISP-R2'].cost = 'backup'; v.links['R1-ISP'].short = v.links['ISP-R2'].short = '';
        if (x.broken) { if (s.fault === 'ac') v.links['PE2-R2'].cut = true; if (s.fault === 'core') v.links['P-PE2'].cut = true; }
        [f, b].forEach(r => { if (!r.lost) r.way.slice(1).forEach((y, j) => (v.links[id(r.way[j], y)].band = true)); });
        const on = id => x[id === 'R1' ? 'r1' : 'r2'] === 'backup';
        WAY.concat('ISP').forEach(id => (v.nodes[id] = { sel: s.look === id })); ['R1', 'R2'].forEach(id => Object.assign(v.nodes[id], { badge: on(id) ? 'backup' : x[id] === 'down' ? 'port down' : 'port up' })); [['PE1', 'pw1'], ['PE2', 'pw2']].forEach(([id, k]) => Object.assign(v.nodes[id], { badge: 'PW ' + x[k], tone: x[k] === 'up' ? 'done' : '' })); if (x.broken && s.fault === 'label') Object.assign(v.nodes.PE2, { badge: 'no entry', tone: '' });
        const go = (r, u, key) => { const k = r.way.length - 1, z = Math.min(k - 1e-6, Math.max(0, u) * k), j = Math.floor(z), dead = r.lost && j === k - 1; v.moving.push(dead ? { kind: 'dot', lost: true, from: r.way[j], to: r.way[j + 1], p: 0.34 } : { kind: 'dot', key: `${key}${i}.${j}`, from: r.way[j], to: r.way[j + 1], p: 0.2 + 0.6 * (z - j) }); };
        if (q < 0.5) go(f, q / 0.5, 'f'); else if (q < 1) go(b, (q - 0.5) / 0.5, 'b'); else { if (f.lost) go(f, 1, 'f'); if (b.lost) go(b, 1, 'b'); }
        if (x.msg && !x.end && q < 1) { const way = x.msg.kind === 'notify' ? ['PE2', 'P', 'PE1'] : ['R2', 'PE2', 'P', 'PE1', 'R1'], k = way.length - 1, z = Math.min(k - 1e-6, q * k), j = Math.floor(z); v.moving.push({ kind: 'slip', key: 'm' + i, text: { notify: 'Status', hello: 'Hello', bfd: 'BFD down' }[x.msg.kind], short: { notify: 'Stat', hello: 'Hello', bfd: 'BFD' }[x.msg.kind], from: way[j], to: way[j + 1], p: 0.3 + 0.4 * (z - j) }); }
        topo.update(v); fig.say(x.note, playing);
        const row = (name, k, a, c = a) => ({ hot: k.some(y => x[y] !== w[y]), cells: [name, a(x[k[0]]), c(x[k[1]])] }), nb = { none: 'not used', Full: 'Full', Down: 'gone', Init: 'Init' }, word = { pw: 'arrives', backup: 'arrives by the backup', lost: 'lost' };
        fig.table(Kit.table(['', 'At R1 and PE1', 'At R2 and PE2'], [row('Router’s port', ['R1', 'R2'], y => y), row('Pseudowire', ['pw1', 'pw2'], y => y), row('OSPF neighbor', ['n1', 'n2'], y => nb[y])]) + '<h4>Traffic</h4>' + Kit.table(['Direction', 'Now'], [{ hot: x.fwd !== w.fwd, cells: ['R1 to R2', word[x.fwd]] }, { hot: x.back !== w.back, cells: ['R2 to R1', word[x.back]] }]) + `<p class="none">Time since the failure: ${x.t === null ? 'not yet' : clock(x.t)}</p>`);

        const L = s.look, line = text => ({ text }); let out;
        if (L === 'PE1' || L === 'PE2') { const k = L === 'PE1' ? 'pw1' : 'pw2', peer = M.LO[L === 'PE1' ? 'PE2' : 'PE1'], own = L === 'PE2' && x.R2 === 'down' && s.fault === 'ac'; out = ['show mpls l2transport vc 100', [line('Local intf     Local circuit      Dest address    VC ID      Status'), line('-------------  -----------------  --------------- ---------- ------'), { hot: x[k] !== w[k], text: `Gi0/0/0        Ethernet           ${peer.padEnd(16)}100        ${x[k].toUpperCase()}` }, line(''), line(`${L}# show mpls l2transport vc 100 detail | include circuit status|TLV`), line(`      Last local  SSS circuit status rcvd: ${own ? 'DOWN(hard-down)' : 'No fault'}`), { hot: x.why1 !== w.why1 && L === 'PE1', text: `      Last remote LDP TLV    status rcvd: ${L === 'PE1' && x.why1 === 'ac' ? 'DOWN AC(rx,tx faults)' : 'No fault'}` }]]; }
        else if (L === 'P') out = [`show mpls forwarding-table ${M.LO.PE2}`, [line('Local      Outgoing   Prefix           Outgoing   Next Hop'), line('Label      Label      or Tunnel Id     interface'), x.broken && s.fault === 'core' ? { hot: x.t === 0, text: '(no route to this prefix)' } : line(`${M.LSP.PE2}        Pop Label  ${M.LO.PE2}/32    Gi0/1      10.0.24.4`)]];
        else if (L === 'ISP') out = ['show ip interface brief', [line('(another provider, which works all the time)')]];
        else { const me = L === 'R1', k = me ? 'n1' : 'n2', nn = x[k], far = me ? '10.20.0.2' : '10.20.0.1', net = me ? '10.21.2.0/24' : '10.21.1.0/24', dn = x[L] === 'down', bk = on(L), hot = bk !== (w[me ? 'r1' : 'r2'] === 'backup'), nx = me ? '192.0.2.1' : '198.51.100.1';
          out = ['show ip interface brief | include Gi0/0/0', [{ hot: x[L] !== w[L], text: `GigabitEthernet0/0/0   ${me ? '10.20.0.1' : '10.20.0.2'}   YES NVRAM  ${dn ? 'down                  down' : 'up                    up'}` }, line(''), line(`${L}# show ip route | include ${net.split('/')[0]}`), { hot, text: bk ? `S        ${net} [250/0] via ${nx}` : s.cust === 'static' ? `S        ${net} [1/0] via ${far}, GigabitEthernet0/0/0` : `O        ${net} [110/2] via ${far}, 00:41:07, GigabitEthernet0/0/0` }, ...(s.cust === 'static' ? [] : [line(''), line(`${L}# show ip ospf neighbor | include ${far}`), ...(nn === 'Down' ? [] : [{ hot: nn !== w[k], text: nn === 'Init' ? `10.20.255.2       1   INIT/DROTHER    ${far}       GigabitEthernet0/0/0` : `10.20.255.${me ? 2 : 1}       1   FULL/${me ? 'DR ' : 'BDR'}        ${far}       GigabitEthernet0/0/0` }])])]]; }
        fig.cli(Kit.cli(L, ...out));
        if (!playing) {
          const legs = (r, k, name) => (r.way.includes('ISP') ? [] : r.way.slice(1, r.lost ? -1 : undefined).map((y, j) => ({ key: `${k}${i}.${j}`, text: name, sub: `${r.way[j]} to ${y}${r.lost && j === r.way.length - 3 ? ', then lost' : ''}` })));
          const list = [...msgs.filter(o => o.i <= i).reverse().map(o => ({ key: 'm' + o.i, text: { notify: 'Status message', hello: 'OSPF Hello', bfd: 'BFD, state Down' }[o.x.msg.kind], sub: `${o.x.msg.from} to ${o.x.msg.kind === 'notify' ? 'PE1' : 'R1'}` })), ...legs(f, 'f', 'Ping'), ...legs(b, 'b', 'Reply')];
          fig.packets(list, k => { if (k[0] === 'm') { const g = m.steps[+k.slice(1)].msg; return g.kind === 'notify' ? L2vpnPackets.sig({ ...g, m: { id: 100, type: 5, cw: 1 } }, [], 9) : g.kind === 'bfd' ? L2vpnPackets.bfd(g) : L2vpnPackets.hello(g.seen); } const j = +k.split('.')[1]; return L2vpnPackets.hop({ k: k[0] === 'f' ? 'ping' : 'reply', at: k[0] === 'f' ? SEGS[j] : SEGS[3 - j], cw: true, lan: true }); }, JSON.stringify([s.fault, s.cust, s.pass]), list.find(y => y.key === 'f' + i + '.1')?.key && !x.msg ? 'f' + i + '.1' : undefined);
        }
      };
      player.load({ duration: T, stops: m.steps.map((x, i) => i * ST).concat(T), lanes, axis: m.steps.map((x, i) => ({ t: i * ST, text: x.end ? 'result' : clock(x.t) })), draw }, Math.min(at, T));
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(ST * 2.4);
  }
}
