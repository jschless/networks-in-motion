/* Two families in one network, and one link where IPv6 was forgotten */
{
  const V = V6route, fig = Kit.mount('v6route-gap', { read: true });
  if (fig) {
    const { $, player } = fig, s = { proto: 'ospf', fault: 'both', look: 'R1' }, ST = 1.8;
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.25, y: 0.5 }, R2: { x: 0.5, y: 0.2, up: 1 }, R3: { x: 0.5, y: 0.8 }, R4: { x: 0.75, y: 0.5 } }, hosts: [{ id: 'A', x: 0.06, y: 0.5 }, { id: 'S', x: 0.94, y: 0.5 }],
      links: [['A', 'R1'], ['R1', 'R2'], ['R1', 'R3'], ['R2', 'R4'], ['R3', 'R4'], ['R4', 'S']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const PORT = { R1: { R2: 'GigabitEthernet0/1', R3: 'GigabitEthernet0/2' }, R2: { R1: 'GigabitEthernet0/1', R4: 'GigabitEthernet0/2' }, R3: { R1: 'GigabitEthernet0/1', R4: 'GigabitEthernet0/2' }, R4: { R2: 'GigabitEthernet0/1', R3: 'GigabitEthernet0/2' } };
    const net = (a, b) => `10.0.${[a, b].map(x => x[1]).sort().join('')}.${b[1]}`;
    const load = at => {
      const m = V.gap(s), n = m.ev.length, start = []; let T = 0; m.ev.forEach(e => { start.push(T); T += e.dur * ST; });
      const dies = start[m.ev.findIndex(e => e.dead)], w = (f, dead) => m.res[f][dead ? 1 : 0], seg = (f, dead, a, b) => ({ a, b, kind: w(f, dead).ok ? 'done' : 'gap', text: w(f, dead).ok ? `via ${w(f, dead).path[2]}` : 'lost' });
      const lanes = [4, 6].map(f => ({ label: 'IPv' + f, segs: [seg(f, false, 0, dies), seg(f, true, dies, T)] })).concat({ label: 'R3', segs: [{ a: 0, b: dies, kind: 'done', text: 'up' }, { a: dies, b: T, kind: 'gap', text: 'off' }] });
      const no4 = !m.n4 && s.fault !== 'cut';
      const draw = (q, playing) => {
        const i = Math.max(0, start.findLastIndex(x => x <= q + 1e-6)), e = m.ev[i], len = e.dur * ST, u = q >= T - 1e-6 ? 1 : Math.max(0, q - start[i]) / len, v = { links: {}, nodes: {}, moving: [] }, D = e.dead;
        for (const [k, c] of Object.entries(V.LK)) v.links[k] = { cost: String(c), cut: D && k.includes('R3') };
        Object.assign(v.links['R2-R4'], s.fault === 'cut' ? { cut: true } : no4 ? { cost: 'no neighbor', short: 'refused' } : s.fault !== 'none' ? { cost: 'IPv4 only', short: 'v4 only' } : {});
        for (const r of V.RS) v.nodes[r] = { sel: r === s.look }; if (D) v.nodes.R3.badge = 'off';
        if (e.kind === 'ping') { const path = e.w.path; path.slice(1).forEach((x, k) => { const l = [path[k], x].includes('A') ? 'A-R1' : x === 'S' ? 'R4-S' : V.lk(path[k], x); (v.links[l] ||= {}).band = true; }); const hops = path.length - 1, x = Math.min(0.999, u / 0.85) * hops, h = Math.floor(x); if (u < 0.85) v.moving.push({ kind: 'dot', key: `${i}.${h}`, from: path[h], to: path[h + 1], p: x - h }); if (!e.w.ok) v.nodes[e.w.at].badge = u >= 0.85 ? 'no route' : ''; }
        else if (e.from && u < 0.95) { const text = e.kind === 'iih' ? 'Hello' : e.kind === 'h4' ? 'Hello, IPv4' : 'Hello, IPv6', g = Math.min(1, u / 0.8); v.moving.push(e.drop && g > 0.75 ? { kind: 'dot', lost: true, from: e.from, to: e.to, p: 0.75 } : { kind: 'slip', key: String(i), text, short: text.replace('Hello, ', ''), from: e.from, to: e.to, p: 0.2 + 0.6 * g }); }
        topo.update(v); fig.say(e.note, playing);

        const word = f => (f === 4 ? (m.n4 ? 'up' : 'none') : m.n6 ? 'up' : m.map ? 'up, without IPv6' : 'none'), route = f => { const x = m.next(f, D, 'R1'); return x.via ? `via ${x.via}` : 'none'; }, end = f => (w(f, D).ok ? 'reaches S' : `lost at ${w(f, D).at}`), left = f => m.res[f][D ? 1 : 0].ok ? (D ? 1 : m.spare(f)) : 0;
        fig.table(Kit.table(['', 'IPv4', 'IPv6'], [{ hot: i === 1 && s.fault !== 'none', cells: ['Neighbors on R2–R4', word(4), word(6)] }, { hot: i > 1 && !e.kind && !D, cells: ['Route on R1', route(4), route(6)] }, { cells: ['A’s ping', end(4), end(6)] }, { hot: D && !m.ev[i - 1]?.dead, cells: ['Working paths', String(left(4)), String(left(6))] }])
          + '<h4>What an IPv4 monitor says</h4>' + Kit.table(['Check', 'Result'], [{ cells: ['Interfaces', D || s.fault === 'cut' ? 'something is down' : 'all up'] }, { cells: ['IPv4 neighbors', D || !m.n4 ? 'one missing' : 'all up'] }, { cells: ['Ping S', w(4, D).ok ? 'fine' : 'fails'] }]));

        const L = (text, hot) => ({ text, hot }), r = s.look, eig = s.proto === 'eigrp', cost = d => (eig ? V.wide(d + 1) : d + 10), known = f => ({ ospf: `"ospf 1", distance 110`, eigrp: `"eigrp 100", distance 90`, st: `"isis", distance 115`, mt: `"isis", distance 115` }[s.proto]), type = { ospf: 'type intra area', eigrp: 'type internal', st: 'type level-2', mt: 'type level-2' }[s.proto];
        const rt = f => { const cmd = f === 4 ? 'show ip route 10.0.40.10' : 'show ipv6 route 2001:db8:40::10', x = r === 'R4' ? null : m.next(f, D, r), head = `Routing entry for ${f === 4 ? '10.0.40.0/24' : '2001:DB8:40::/64'}`;
          if (r === 'R4') return Kit.cli(r, cmd, [L(head), L(`  Known via "connected", distance 0, metric 0${f === 4 ? ' (connected, via interface)' : ', type connected'}`)]);
          if (!x.via) return Kit.cli(r, cmd, [L(f === 4 ? '% Subnet not in table' : '% Route not found', true)]);
          return Kit.cli(r, cmd, [L(head), L(`  Known via ${known(f)}, metric ${cost(x.d)}, ${type}`), ...(f === 4 ? [L('  Routing Descriptor Blocks:'), L(`  * ${net(r, x.via)}, via ${PORT[r][x.via]}`)] : [L('  Route count is 1/1, share count 0'), L('  Routing paths:'), L(`    ${V.ll(x.via).toUpperCase()}, ${PORT[r][x.via]}`)])]); };
        const nbrs = Object.keys(PORT[r]).filter(x => !(D && (x === 'R3' || r === 'R3'))), on = x => (V.lk(r, x) !== 'R2-R4' || (m.isis ? m.n4 : m.n6)), sh = p => p.replace('GigabitEthernet', 'Gi');
        const nb = D && r === 'R3' ? '' : m.isis ? Kit.cli(r, 'show isis neighbors', [L('System Id  Type Interface   IP Address      State Holdtime'), ...nbrs.filter(on).map(x => L(`${x.padEnd(11)}L2   ${sh(PORT[r][x]).padEnd(12)}${net(r, x).padEnd(16)}UP    26`))])
          : eig ? Kit.cli(r, 'show eigrp address-family ipv6 neighbors', [L('EIGRP-IPv6 VR(CAMPUS) Address-Family Neighbors for AS(100)'), L('H   Address                 Interface       Hold Uptime'), ...nbrs.filter(on).flatMap((x, k) => [L(`${k}   Link-local address:     ${sh(PORT[r][x]).padEnd(16)}12   3w1d`), L(`    ${V.ll(x).toUpperCase()}`)])])
          : Kit.cli(r, 'show ipv6 ospf neighbor', [L('Neighbor ID     Pri   State      Dead Time   Interface ID    Interface'), ...nbrs.filter(on).map(x => L(`${V.rid(x).padEnd(16)}  0   FULL/  -   00:00:36    ${String(V.no(r)).padEnd(16)}${PORT[r][x]}`))]);
        fig.cli(D && r === 'R3' ? '<b>R3#</b> (powered off)' : [rt(4), rt(6), nb].join('\n\n'));
        if (!playing) {
          let k = 0; const list = m.ev.flatMap((x, a) => { if (x.kind === 'ping') { k++; const N = k; return x.w.path.slice(1).map((b, h) => ({ key: `${a}.${h}`, at: a, h, x, N, text: `Ping, IPv${x.w.f}`, sub: `${x.w.path[h]} to ${b}` })).concat(!x.w.ok && x.w.f === 6 ? [{ key: `${a}.u`, at: a, h: 9, x, N, text: 'Unreachable', sub: `${x.w.at} to A` }] : []); } return x.kind ? [{ key: String(a), at: a, x, text: x.kind === 'iih' ? 'IS-IS Hello' : `Hello, IPv${x.kind[1]}`, sub: `${x.from} to ${x.to}${x.drop ? (m.isis ? ', refused' : ', ignored') : ''}` }] : []; });
          const now = list.filter(x => x.at < i || (x.at === i && (x.h === undefined || (x.h === 9 ? u >= 0.85 : (u / 0.85) * (x.x.w.path.length - 1) >= x.h)))).reverse().slice(0, 9);
          fig.packets(now, key => { const x = list.find(y => y.key === key); return x.h === undefined ? V6routePackets.hello(m.o, x.x) : x.h === 9 ? V6routePackets.unreachable(x.x.w, x.N) : V6routePackets.ping(x.x.w, x.h, x.N); }, s.proto + s.fault);
        }
      };
      player.load({ duration: T, stops: [...start, T], lanes, axis: start.map((t, i) => ({ t, text: String(i + 1) })), draw }, at === 'v6' ? start[m.ev.findIndex(e => e.kind === 'ping' && e.w.f === 6)] + 1.2 : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('v6');
  }
}
