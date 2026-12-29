/* One prefix crosses two borders, and may come back */
{
  const { X, RS, metric, n0, run, TTL } = Routecontrol, PK = RoutecontrolPackets, fig = Kit.mount('routecontrol-loop', { read: true });
  if (fig) {
    const { $, player } = fig, s = { origin: 'ext', seed: 'good', fix: 'none', look: 'B2' }, ST = 1.8, CODE = { static: 'S', connected: 'C', ospf: 'O E2' };
    const links = [['R1', 'B1'], ['R1', 'B2'], ['B1', 'R2'], ['B2', 'R2'], ['R2', 'R3'], ['R3', 'X'], ['H', 'B2']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.13, y: 0.46 }, B1: { x: 0.38, y: 0.24, up: 1 }, B2: { x: 0.38, y: 0.74 }, R2: { x: 0.62, y: 0.46 }, R3: { x: 0.8, y: 0.46, up: 1 } }, hosts: [{ id: 'H', x: 0.1, y: 0.86 }, { id: 'X', x: 0.95, y: 0.46 }], links,
      zones: [{ id: 'ospf', x0: 0, x1: 0.38, label: 'OSPF' }, { id: 'eigrp', x0: 0.38, x1: 1, label: 'EIGRP' }], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id, bare = v => (v.src === 'eigrp' ? (v.ad === 90 ? 'D' : 'D EX') : CODE[v.src]), port = (r, via) => (via === 'X' ? 'GigabitEthernet0/2' : `GigabitEthernet0/${{ R1: { B1: 1, B2: 2 }, B1: { R1: 1, R2: 2 }, B2: { R1: 1, R2: 2 }, R2: { B1: 1, B2: 2, R3: 3 }, R3: { R2: 1 } }[r][via]}`);
    const load = at => {
      const m = run(s), n = m.steps.length, T = n * ST;
      const lanes = RS.map(r => { const segs = []; m.steps.forEach((e, i) => { const b = e.state.rib[r], text = b ? (b.via === 'X' ? 'own' : b.via) : 'none', kind = b && e.good[r] ? 'done' : b ? 'loop' : 'gap', l = segs.at(-1); if (l && l.text === text && l.kind === kind) l.b = (i + 1) * ST; else segs.push({ a: i * ST, b: (i + 1) * ST, kind, text }); }); return { label: r, segs }; });
      const pk = []; m.steps.forEach((e, i) => e.moves.forEach((x, j) => pk.push({ ...x, n: pk.length + 1, key: `m${i}.${j}`, i })));
      const draw = (t, playing) => {
        const i = Math.min(n - 1, Math.floor(t / ST + 1e-6)), e = m.steps[i], q = t >= T - 1e-6 ? 1 : Math.min(1, (t / ST - i) / 0.8), v = { links: {}, nodes: {}, moving: [], zones: [] }, rib = e.state.rib, way = e.way, used = way.end === 'none' ? [] : way.hops.slice(0, 8);
        links.forEach(l => (v.links[l.id] = {})); used.slice(1).forEach((x, k) => (v.links[id(used[k], x)].band = true)); v.links['R3-X'].cut = !e.state.alive;
        for (const r of RS) { const b = rib[r]; v.nodes[r] = { badge: b ? (b.via === 'X' ? 'own route' : `to ${b.via}, ${b.ad}`) : 'no route', tone: e.changed.includes(r) ? 'told' : b && e.good[r] ? 'done' : '', sel: s.look === r }; }
        const label = x => (x.kind === 'lsa' ? (x.lsa.tag ? `LSA, tag ${x.lsa.tag}` : 'LSA') : x.kind === 'flush' ? 'LSA withdrawn' : x.kind === 'update' ? `Update ${n0(metric(x.info.v))}` : x.kind === 'query' ? 'Query' : x.info ? `Reply ${n0(metric(x.info.v))}` : 'Reply: none'), small = x => ({ lsa: 'LSA', flush: 'Old LSA', update: 'Update', query: 'Query', reply: 'Reply' }[x.kind]);
        pk.filter(x => x.i === i).forEach(x => v.moving.push({ kind: 'slip', key: x.key, from: x.from, to: x.to, p: 0.3 + 0.4 * q, text: label(x), short: small(x) }));
        if (e.kind === 'probe') { const h = way.hops.slice(0, 12), legs = h.length - 1, k = Math.min(legs - 0.5, 0.4 + q * (legs - 0.8)), a = Math.floor(k); if (way.end === 'none') v.moving.push({ kind: 'dot', lost: q > 0.6, key: 'p0', from: 'H', to: 'B2', p: Math.min(0.6, 0.3 + q * 0.5) }); else v.moving.push({ kind: 'dot', key: 'p' + a, from: h[a], to: h[a + 1], p: k - a, lost: way.end === 'ttl' && q >= 1 }); }
        topo.update(v); fig.say(e.notes.join(' '), playing);

        const prev = m.steps[i - 1]?.state.rib || rib, KIND = { static: 'static', connected: 'connected', ospf: 'OSPF external', eigrp: 'EIGRP' };
        fig.table(Kit.table(['Router', 'X through', 'Learned by', 'Distance'], RS.map(r => { const b = rib[r]; return { sel: s.look === r, hot: i > 0 && JSON.stringify(b) !== JSON.stringify(prev[r]), cells: b ? [r, b.via === 'X' ? 'itself' : b.via, KIND[b.src] + (b.src === 'eigrp' ? (b.ad === 90 ? ' internal' : ' external') : ''), String(b.ad)] : [r, 'no route', '–', '–'] }; })) + '<h4 style="margin-top:12px">H’s packets to X</h4>' + Kit.table(['', 'Now'], [{ cells: ['Path', way.end === 'none' ? 'H, B2' : way.end === 'ttl' ? 'a circle' : way.hops.join(', ')] }, { cells: ['Result', { ok: 'arrives', ttl: `dies after ${TTL} routers`, none: 'dropped at B2', dead: 'dropped' }[way.end]] }]));

        const r = s.look, b = rib[r], hot = e.changed.includes(r), topoOf = e.state.topo[r]; let out = Kit.cli(r, `show ip route | include ${X.split('/')[0]}`, [{ hot, text: !b ? '(no output)' : b.src === 'connected' ? `C        ${X} is directly connected, ${port(r, 'X')}` : b.src === 'static' ? `S        ${X} is directly connected, ${port(r, 'X')}` : `${bare(b).padEnd(9)}${X} [${b.ad}/${b.metric}] via ${PK.addr(b.via, r)}, ${port(r, b.via)}` }]);
        if (topoOf) {
          const L = [], act = topoOf.active, all = [...(topoOf.local ? [{ via: r === 'R3' ? (s.origin === 'ext' ? 'Rstatic' : 'Connected') : 'Redistributed', d: metric(topoOf.local.v), rd: 0 }] : []), ...Object.entries(topoOf.nb).filter(([, x]) => x).map(([k, x]) => ({ via: `${PK.addr(k, r)}`, d: metric({ ...x.v, dly: x.v.dly + 1 }), rd: metric(x.v), name: k }))];
          if (all.length || act) { L.push({ hot: act, text: `${act ? 'A' : 'P'} ${X}, ${act || !topoOf.succ ? 0 : 1} successors, FD is ${act || topoOf.fd === null ? 'Infinity' : topoOf.fd}` }); all.sort((a, c) => a.d - c.d).forEach(x => L.push({ text: `        via ${x.via} (${x.d}/${x.rd})${x.name ? `, ${port(r, x.name)}` : ''}` })); } else L.push({ text: '(no output)' });
          out += '\n\n' + Kit.cli(r, `show ip eigrp topology all-links | section ${X.split('/')[0]}`, L);
        }
        if (e.state.lsdb[r]) { const L = Object.values(e.state.lsdb[r]); out += '\n\n' + Kit.cli(r, 'show ip ospf database | begin Type-5', [{ text: '                Type-5 AS External Link States' }, { text: '' }, { text: 'Link ID         ADV Router      Seq#       Tag' }, ...L.map(l => ({ text: `${X.split('/')[0].padEnd(16)}${PK.RID[l.adv].padEnd(16)}0x${(0x80000000 + l.seq).toString(16)} ${l.tag}` }))]); }
        fig.cli(out);

        if (!playing) {
          const list = pk.filter(x => x.i <= i).reverse().map(x => ({ key: x.key, text: ['lsa', 'flush'].includes(x.kind) ? (x.kind === 'lsa' ? 'External LSA' : 'LSA withdrawn') : `EIGRP ${x.kind}`, sub: `${x.from} to ${x.to}${['lsa', 'flush'].includes(x.kind) ? '' : x.info ? `, ${n0(metric(x.info.v))}` : ', unreachable'}` }));
          const h = way.hops, show = way.end === 'ttl' ? [0, 1, 2, 3, 4, 5, h.length - 2] : h.slice(1).map((_, k) => k); if (e.kind === 'probe') list.unshift(...show.map(k => ({ key: 'p' + k, text: `Packet, TTL ${TTL - k}`, sub: `${h[k]} to ${h[k + 1]}${way.end === 'ttl' && k === h.length - 2 ? ', the last link' : ''}` })));
          fig.packets(list, k => (k[0] === 'p' ? PK.hop(h, +k.slice(1)) : PK.message(pk.find(x => x.key === k))), JSON.stringify([s.origin, s.seed, s.fix, e.kind === 'probe' ? i : 0]));
        }
      };
      const mark = { B1: 'B1 on', B2: 'B2 on', dead: 'X dies' }, axis = m.steps.map((e, i) => ({ t: i * ST, text: mark[e.kind] || (i ? '' : 'start') })).filter(a => a.text);
      player.load({ duration: T, stops: m.steps.map((e, i) => i * ST).concat(T), lanes, axis, draw, pace: t => { const e = m.steps[Math.min(n - 1, Math.floor(t / ST + 1e-6))]; return e.kind === 'probe' ? Math.min(1, 3 / Math.min(11, e.way.hops.length - 1)) : 1; } }, typeof at === 'function' ? at(m) : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(m => (m.steps.findIndex((e, i) => e.kind === 'probe' && i > 2) + 0.5) * ST);
  }
}
