/* Where the layer 3 boundary sits */
{
  const M = Intervlan, fig = Kit.mount('ivr-edge', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, ST = 3.2, s = { design: 'l2', fail: 'A1-D1', look: 'A1' }, RADIO = ['A1-D1', 'C1-D1', 'D1-D2', 'D1'];
    const at = (x, y, up) => ({ x, y, sw: 1, up });
    const topo = new Kit.Topology($('stage'), { nodes: { C1: at(0.5, 0.13), D1: at(0.28, 0.47, 1), D2: at(0.72, 0.47, 1), A1: at(0.2, 0.83), A2: at(0.9, 0.83) }, hosts: [{ id: 'H', at: 'A1', x: 0.05, y: 0.83 }, { id: 'X', at: 'C1', x: 0.75, y: 0.13 }], links: M.LINKS, linkVerb: 'Cut',
      onNode: x => { s.look = x; player.show(); }, onLink: id => { s.fail = id; document.querySelectorAll('[name=ivr-edge-fail]').forEach(r => (r.checked = r.value === id)); load(ST * 0.7); player.play(); } });
    const PORT = { A1: { D1: 'Te1/1/1', D2: 'Te1/1/2' }, A2: { D1: 'Te1/1/1', D2: 'Te1/1/2' }, D1: { A1: 'Te1/0/1', A2: 'Te1/0/2', C1: 'Te1/0/23', D2: 'Te1/0/24' }, D2: { A1: 'Te1/0/1', A2: 'Te1/0/2', C1: 'Te1/0/23', D1: 'Te1/0/24' }, C1: { D1: 'Te1/0/1', D2: 'Te1/0/2' } };
    const NET = { 'A1-D1': '10.1.11.', 'A1-D2': '10.1.12.', 'A2-D1': '10.1.21.', 'A2-D2': '10.1.22.', 'C1-D1': '10.1.1.', 'C1-D2': '10.1.2.', 'D1-D2': '10.1.3.' }, UPPER = { 'A1-D1': 'D1', 'A1-D2': 'D2', 'A2-D1': 'D1', 'A2-D2': 'D2', 'C1-D1': 'C1', 'C1-D2': 'C1', 'D1-D2': 'D1' };
    const ipOf = (n, to) => { const l = M.linkId(n, to); return NET[l] + (UPPER[l] === n ? 0 : 1); }, full = p => p.replace('Te', 'TenGigabitEthernet');
    const route = (me, net, e, changed, l2) => e.hops.map((h, i) => ({ hot: changed, text: `${i ? ' '.repeat(9 + net.length + 1) : 'O        ' + net + ' '}[110/${e.cost + (l2 ? 0 : 1)}] via ${ipOf(h, me)}, ${changed ? '00:00:01' : '01:12:40'}, ${full(PORT[me][h])}` }));
    const load = start => {
      const steps = M.fail(s.design, s.fail), n = steps.length, T = n * ST, l2 = s.design === 'l2';
      const lanes = [0, 1].map(k => ({ label: 'Flow ' + (k + 1), segs: steps.reduce((o, x, i) => { const kind = x.up[k].lost < 0 ? 'path' : 'gap', l = o[o.length - 1]; if (l && l.kind === kind) l.b = (i + 1) * ST; else o.push({ a: i * ST, b: (i + 1) * ST, kind, text: kind === 'path' ? 'delivered' : 'lost' }); return o; }, []) }))
        .concat({ label: 'Repair', segs: steps.flatMap((x, i) => (['before', 'failure', 'after'].includes(x.tag) ? [] : [{ a: i * ST, b: (i + 1) * ST, kind: 'work', text: { STP: 'spanning tree', local: 'local ports', OSPF: 'OSPF', HSRP: 'HSRP' }[x.tag] }])) });
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST)), x = steps[i], was = steps[Math.max(0, i - 1)], v = { links: {}, nodes: {}, moving: [] }, dead = id => x.broken && id === s.fail;
        const used = new Set(x.up.filter(u => u.lost < 0).flatMap(u => u.path.slice(1).map((b, k) => M.linkId(u.path[k], b))));
        M.LINKS.forEach(l => (v.links[l.id] = { cost: l2 && l.a !== 'C1' ? 'L2' : 'L3', cut: x.broken && M.hits(s.fail, l.a, l.b), band: used.has(l.id), block: l2 ? x.t.blocked.filter(([a, b]) => M.linkId(a, b) === l.id && !(x.broken && M.hits(s.fail, a, b))).map(b => b[0]) : [] }));
        M.NODES.forEach(id => { const gate = l2 ? id === x.active : id[0] === 'A'; v.nodes[id] = { sel: id === s.look, tone: dead(id) ? '' : gate ? 'done' : '', badge: dead(id) ? 'failed' : gate ? (l2 ? 'active' : 'gateway') : l2 && id === x.standby ? 'standby' : '' }; });
        x.up.forEach((u, k) => { const nodes = ['H', ...u.path, ...(u.lost < 0 ? ['X'] : [])], len = u.lost < 0 ? nodes.length - 1 : u.lost + 1.5, gap = 1.5;
          for (let d = 0; d * gap < len; d++) { const cycle = Math.ceil(len / gap) * gap, z = (p * 1.25 + d * gap + k * gap / 2) % cycle; if (z >= len) continue; const j = Math.floor(z); v.moving.push({ kind: 'dot', from: nodes[j], to: nodes[j + 1], p: z - j }); } });
        topo.update(v); fig.say(x.note, playing);
        const path = us => M.both(us.map(u => u.path)) + (us.every(u => u.lost >= 0) ? ', all lost' : us.some(u => u.lost >= 0) ? ', half lost' : '');
        const role = n => (x.broken && M.hits(s.fail, 'A1', n) ? 'down' : l2 ? (x.t.blocked.some(([a, b]) => a === 'A1' && b === n) ? 'blocking' : 'forwarding') : 'routed'), roleWas = n => (was.broken && M.hits(s.fail, 'A1', n) ? 'down' : l2 ? (was.t.blocked.some(([a, b]) => a === 'A1' && b === n) ? 'blocking' : 'forwarding') : 'routed');
        const row = (name, now, before) => ({ hot: i > 0 && now !== before, cells: [name, now] }), old = us => M.both(us.map(u => u.path)) + (us.every(u => u.lost >= 0) ? ', all lost' : us.some(u => u.lost >= 0) ? ', half lost' : '');
        fig.table(Kit.table(['', 'Now'], [row('H’s gateway', l2 ? (x.broken && x.active === s.fail ? 'none' : x.active) : 'A1', l2 ? (was.broken && was.active === s.fail ? 'none' : was.active) : 'A1'), row('A1 to D1', role('D1'), roleWas('D1')), row('A1 to D2', role('D2'), roleWas('D2')), row('H to server', path(x.up), old(was.up)), row('Server to H', path(x.down), old(was.down))]));
        const D = s.look;
        let out;
        if (dead(D)) out = Kit.esc(`${D} is down. Its console is silent.`);
        else if (l2 && D[0] === 'A') { const r = x.t.roles[D], w = was.t.roles[D]; out = Kit.cli(D, 'show spanning-tree vlan 10 | begin Interface', [{ text: 'Interface           Role Sts Cost      Prio.Nbr Type' }, { text: '------------------- ---- --- --------- -------- --------------------------------' }, { text: 'Gi1/0/1             Desg FWD 4         128.1    P2p Edge' },
          ...Object.keys(r).sort().filter(o => !(x.broken && M.hits(s.fail, D, o))).map((o, k) => ({ hot: w[o] !== r[o], text: `${PORT[D][o].padEnd(20)}${{ root: 'Root FWD', designated: 'Desg FWD', alternate: 'Altn BLK' }[r[o]]} 2         128.${o === 'D1' ? 49 : 50}   P2p` }))]); }
        else if (l2 && D[0] === 'D') { const o = D === 'D1' ? 'D2' : 'D1', act = x.active === D, ip = { D1: '10.0.10.2', D2: '10.0.10.3' }, sb = act ? (x.standby ? ip[x.standby] : 'unknown') : 'local', hot = was.active !== x.active || was.standby !== x.standby;
          out = Kit.cli(D, 'show standby brief', [{ text: '                     P indicates configured to preempt.' }, { text: '                     |' }, { text: 'Interface   Grp  Pri P State   Active          Standby         Virtual IP' }, { hot, text: `Vl10        10   ${D === 'D1' ? 110 : 100} P ${(act ? 'Active' : 'Standby').padEnd(8)}${(act ? 'local' : ip[o]).padEnd(16)}${sb.padEnd(16)}10.0.10.1` }]); }
        else if (D === 'C1') { const cmp = JSON.stringify(x.toHost) !== JSON.stringify(was.toHost); out = Kit.cli('C1', 'show ip route ospf | include 10.0.10.0|via', route('C1', '10.0.10.0/24', x.toHost, cmp, l2)); }
        else { const e = x.toCore[D]; out = Kit.cli(D, 'show ip route ospf | include 10.0.99.0|via', route(D, '10.0.99.0/24', e, JSON.stringify(e) !== JSON.stringify(was.toCore[D]))); }
        fig.cli(out);
      };
      player.load({ duration: T, stops: steps.map((x, i) => i * ST).concat(T), lanes, axis: steps.map((x, i) => ({ t: i * ST, text: x.tag })), draw }, start);
    };
    fig.set((k, v) => { s[k] = v; load(ST * 0.7); player.play(); });
    load(ST * 1.4);
  }
}
