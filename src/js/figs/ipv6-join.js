/* A host joins an IPv6 LAN */
{
  const { MAC, WEB, R1LL, NET, join, short, parse } = Ipv6, fig = Kit.mount('ipv6-join', { read: true });
  if (fig) {
    const { $, player } = fig, s = { ra: 'a', iid: 'stable', fault: 'none', look: 'R1' }, ST = 2, dots = m => m.replace(/:/g, '').replace(/(.{4})(?=.)/g, '$1.');
    const PORT = { A: 'Gi0/1', B: 'Gi0/2', R1: 'Gi0/24' }, links = [['A', 'S1'], ['B', 'S1'], ['S1', 'R1'], ['R1', 'S']];
    const topo = new Kit.Topology($('stage'), { nodes: { S1: { x: 0.37, y: 0.5, sw: 1 }, R1: { x: 0.68, y: 0.5 } }, hosts: [{ id: 'A', x: 0.08, y: 0.2 }, { id: 'B', x: 0.08, y: 0.8 }, { id: 'S', x: 0.94, y: 0.5 }], links: links.map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const what = p => (p.kind === 'nd' ? { ns: 'Neighbor solicitation', na: 'Neighbor advertisement', rs: 'Router solicitation', ra: 'Router advertisement' }[p.type] : p.kind === 'dhcp' ? 'DHCPv6 ' + p.msg : p.reply ? 'TCP SYN-ACK' : 'TCP SYN');
    const clock = t => `${Math.round(t * 100) / 100} s`;
    const load = at => {
      const m = join(s), n = m.ev.length, T = n * ST, when = i => (i ? (i + (m.ev[i].from ? 0.65 : 0)) * ST : 0);
      const lane = (label, of) => { const segs = []; m.ev.forEach((e, i) => { const v = of(e.st), l = segs[segs.length - 1]; if ((l ? l.key : undefined) === (v ? v.join() : null)) return; if (l) l.b = when(i); segs.push({ a: when(i), b: T, key: v ? v.join() : null, kind: v?.[0], text: v?.[1] }); }); return { label, segs: segs.filter(x => x.key) }; };
      const KIND = { tentative: 'wait', preferred: 'done', duplicate: 'gap' };
      const lanes = [lane('fe80::', x => x.ll && [KIND[x.ll.state], x.ll.state]), lane('Global', x => x.globals.length ? (g => [KIND[g], g])(x.globals.some(g => g.state === 'tentative') ? 'tentative' : 'preferred') : null), lane('Router', x => x.gws.length ? (x.gws[0].who === 'B' ? ['loop', 'B, a laptop'] : ['done', 'R1']) : null), lane('TCP', x => x.web ? { waiting: ['wait', 'waiting'], open: ['done', 'open'], failed: ['gap', 'failed'] }[x.web] : null)];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), f = pos - i, e = m.ev[i], done = !e.from || f >= 0.65 || p >= T, st = done ? e.st : m.ev[i - 1].st, was = i ? m.ev[i - 1].st : null;
        const v = { links: { 'A-S1': {}, 'B-S1': {}, 'S1-R1': {}, 'R1-S': {} }, nodes: { S1: { sel: s.look === 'S1' }, R1: { sel: s.look === 'R1', badge: s.fault === 'nora' ? 'not routing IPv6' : s.fault === 'acl' ? 'ACL denies ICMPv6' : `${R1LL}`, tone: s.fault === 'nora' ? '' : 'told' } }, moving: [] };
        const path = e.st.path || (st.path ?? []); for (let k = 1; k < path.length; k++) { const a = path[k - 1], b = path[k]; (a === 'A' ? ['A-S1', b === 'B' ? 'B-S1' : 'S1-R1'] : ['R1-S']).forEach(id => (v.links[id].band = true)); }
        /* A frame crosses the switch in two halves. A multicast leaves on every other port. */
        if (e.from && p < T && f < 0.98) {
          const x = { kind: e.data ? 'dot' : 'slip', key: `${i}.0`, text: e.slip, short: e.short || e.slip }, wan = [e.from, e.to[0]].includes('S'), u = f / 0.65, hop = (from, to, q) => v.moving.push({ ...x, from, to, p: 0.22 + 0.6 * Math.min(1, q) });
          if (wan) hop(e.from, e.to[0], u); else if (u < 0.5) hop(e.from, 'S1', u * 2); else e.to.forEach(to => { if (e.drop === to && u >= 0.95) v.moving.push({ kind: 'dot', lost: true, from: 'S1', to, p: 0.72 }); else hop('S1', to, (u - 0.5) * 2); });
        } else if (e.from && e.drop) v.moving.push({ kind: 'dot', lost: true, from: 'S1', to: e.drop, p: 0.72 });
        topo.update(v); fig.say(e.note, playing);

        const hot = (now, before) => done && !!was && JSON.stringify(now) !== JSON.stringify(before), rows = [];
        rows.push({ hot: hot(st.ll, was?.ll), cells: ['Link-local', `${st.ll.addr}, ${st.ll.state}`] });
        st.globals.forEach((g, k) => rows.push({ hot: hot(g, was?.globals[k]), cells: [g.how === 'EUI-64' ? 'Global, EUI-64' : `Global, ${g.how}`, `${g.addr}, ${g.state}`] })); if (!st.globals.length) rows.push({ cells: ['Global', 'none'] });
        rows.push({ hot: hot(st.gws, was?.gws), cells: ['Default router', st.gws.map(g => `${g.via} (${g.who}${st.gws.length > 1 ? `, ${g.pref}` : ''})`).join(', then ') || 'none'] }, { hot: hot(st.dns, was?.dns), cells: ['DNS server', st.dns || 'none'] });
        fig.table(Kit.table(['What A has', clock(e.t) + ' after link up'], rows).replace(/<td>/g, '<td style="overflow-wrap:anywhere">'));

        const addr = [{ text: `2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500` }, ...(st.up ? [st.ll, ...st.globals].reverse() : [st.ll]).map((x, k, all) => { const g = st.globals.indexOf(x); return { hot: g < 0 ? hot(st.ll, was?.ll) : hot(x, was?.globals[g]), text: `    inet6 ${x.addr}/${x.len || 64} scope ${g < 0 ? 'link' : 'global'}${x.how === 'temporary' ? ' temporary' : ''}${{ tentative: ' tentative', duplicate: ' dadfailed tentative', preferred: '' }[x.state]}${g < 0 ? '' : ' dynamic'}` }; })];
        const def = st.gws.map(g => ({ hot: hot(st.gws, was?.gws), text: `default via ${g.via} dev eth0 proto ra pref ${g.pref}` }));
        const seen = {}; m.ev.slice(0, i + 1).forEach((x, k) => { if (x.from && PORT[x.from] && (k < i || f > 0.3 || p >= T) && !(x.from === 'R1' && x.to[0] === 'S')) seen[x.from] = 1; });
        const other = s.look === 'S1' ? ['show mac address-table dynamic', [{ text: 'Vlan    Mac Address       Type        Ports' }, ...Object.keys(PORT).filter(x => seen[x]).map(x => ({ text: `  10    ${dots(MAC[x])}    DYNAMIC     ${PORT[x]}` }))]]
          : ['show ipv6 neighbors', [{ text: 'IPv6 Address                              Age Link-layer Addr State Interface' }, ...st.r1.map(x => { const o = was?.r1.find(y => y.addr === x.addr); return { hot: hot(x, o), text: `${x.addr.toUpperCase().padEnd(42)}${x.state === 'INCMP' ? '  0 -              ' : '  0 ' + dots(x.mac) + ' '} ${x.state.padEnd(5)} Gi0/0` }; })]];
        fig.cli(Kit.cli('A', 'ip -6 address show dev eth0', addr) + '\n\n' + Kit.cli('A', 'ip -6 route show default', def) + '\n\n' + Kit.cli(s.look, ...other));
        if (!playing) {
          const list = m.ev.flatMap((x, k) => (x.from && k <= pos ? x.pkts.map((q, j) => ({ key: `${k}.${j}`, text: what(q), sub: `${x.from} to ${x.data || x.to.length === 1 ? x.to[0] : q.dst}${x.drop ? ', dropped' : ''}` })) : [])).reverse();
          fig.packets(list, k => { const [a, b] = k.split('.').map(Number); return Ipv6Packets.packet(m.ev[a].pkts[b]); }, JSON.stringify([s.ra, s.iid, s.fault]), list[0]?.key);
        }
      };
      player.load({ duration: T, stops: [...m.ev.map((e, i) => i * ST), T], lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: clock(e.t) })), draw }, at === 'ra' ? (m.ev.findIndex(e => e.slip === 'RA') + 0.4) * ST : 0);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('ra');
  }
}
