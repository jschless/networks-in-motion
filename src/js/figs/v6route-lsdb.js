/* What one change does to the database, in OSPFv2 and in OSPFv3 */
{
  const V = V6route, fig = Kit.mount('v6route-lsdb', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { ver: '3', ev: 'seg', look: 'R1' }, ST = 1.7, SHORT = { router: 'Router LSA', network: 'Network LSA', link: 'Link LSA', intra: 'Prefix LSA' };
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.24, y: 0.22, up: 1 }, R2: { x: 0.24, y: 0.78 }, S1: { x: 0.42, y: 0.5, sw: 1 }, R3: { x: 0.65, y: 0.5 }, R4: { x: 0.9, y: 0.5 } }, hosts: [{ id: 'A', x: 0.06, y: 0.22 }],
      links: [['A', 'R1'], ['R1', 'S1'], ['R2', 'S1'], ['S1', 'R3'], ['R3', 'R4']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { if (x !== 'S1') s.look = x; player.show(); }, onPacket: fig.choose });
    const load = at => {
      const m = V.change({ ver: +s.ver, ev: s.ev }), v3 = m.ver === 3, T3 = v3 ? V.LSA3 : V.LSA2, n = m.ev.length, T = n * ST, calc = m.ev.findIndex(e => e.work.R1);
      const lanes = V.RS.map(r => { const got = m.ev.findIndex(e => e.got.includes(r)); return { label: r, segs: [{ a: 0, b: got * ST, kind: 'done', text: 'quiet' }, { a: got * ST, b: calc * ST, kind: 'wait', text: r === 'R1' ? 'writes' : 'new LSA' }, { a: calc * ST, b: (calc + 1) * ST, kind: m.full ? 'work' : 'done', text: m.full ? 'full SPF' : 'prefix' }, { a: (calc + 1) * ST, b: T, kind: 'done', text: 'quiet' }] }; });
      const target = m.prefix || (v3 ? '2001:db8:ffff::4/128' : '10.255.0.4/32');
      const draw = (q, playing) => {
        const i = Math.min(n - 1, Math.floor(q / ST + 1e-6)), e = m.ev[i], u = q >= T - 1e-6 ? 1 : (q / ST - i), db = m.db(i), have = L => { if (i < 1) return false; const k = m.ev.findIndex(x => x.moves.some(y => y.L.key === L.key && y.to.includes(s.look))); return L.adv === s.look || (k >= 0 && k <= i); };
        const isNew = L => m.changed.some(x => x.key === L.key) && (L.adv !== V.DR || !v3 || s.ev !== 'seg' || i >= 3) && have(L), old = L => (isNew(L) ? L : m.before.find(x => x.key === L.key)), v = { links: {}, nodes: {}, moving: [] };
        v.links['R1-S1'] = { cost: String(i >= 1 && s.ev === 'cost' ? 50 : 10) }; for (const k of ['R2-S1', 'S1-R3', 'R3-R4']) v.links[k] = { cost: '10' };
        V.RS.forEach(r => (v.nodes[r] = { sel: r === s.look, badge: e.work[r] ? (m.full ? 'full SPF' : 'prefixes only') : r === 'R3' ? 'DR' : '', tone: e.work[r] ? (m.full ? 'told' : 'done') : i >= 1 && m.ev.some((x, k) => k >= 1 && k <= i && x.got.includes(r)) ? 'done' : '' }));
        const seen = new Set(); e.moves.forEach((x, j) => { const text = SHORT[x.L.kind], base = { kind: 'slip', text, short: { router: 'Router', network: 'Network', link: 'Link', intra: 'Prefix' }[x.L.kind], key: `${i}.${j}` }; if (u >= 0.96) return;
          if (!x.via) v.moving.push({ ...base, from: x.from, to: x.to[0], p: 0.25 + u * 0.5 }); else if (u < 0.45) v.moving.push({ ...base, from: x.from, to: x.via, p: 0.3 + u * 0.7 }); else x.to.forEach(t => { const k = x.via + t; if (!seen.has(k)) { seen.add(k); v.moving.push({ ...base, from: x.via, to: t, p: 0.25 + (u - 0.45) * 0.9 }); } }); });
        topo.update(v); fig.say(e.note, playing);

        const mine = db.map(old).filter(L => V.sees(s.look, L)), rows = Object.entries(T3).map(([k, [type, name]]) => { const ls = mine.filter(L => L.kind === k), pre = ls.flatMap(L => (L.prefixes || []).concat((L.links || []).filter(x => x.t === 3))).length + (v3 ? 0 : ls.filter(L => L.prefix).length); return { hot: ls.some(isNew), cells: [`${v3 ? Wire.hex(type, 4) : type}, ${name.toLowerCase()}`, String(ls.length), pre ? String(pre) : 'none'] }; });
        const calcd = i >= calc && calc >= 0, way = r => { const x = V.routes(m.ver, calcd || (r === 'R1' && m.prefix && i >= 1) ? m.after : m.before, r)[target]; return !x ? 'none' : !x.via.length ? `own, cost ${x.cost}` : `${x.cost} via ${V.hop(m.ver, r, x.via[0])}`; };
        fig.table(Kit.table([`${s.look}’s database`, 'LSAs', 'Prefixes'], rows) + `<h4>Route to ${Kit.esc(target)}</h4>` + Kit.table(['Router', 'Cost and next hop'], V.RS.map(r => ({ hot: calcd && !m.ev[i].end && way(r) !== (x => (!x ? 'none' : !x.via.length ? `own, cost ${x.cost}` : `${x.cost} via ${V.hop(m.ver, r, x.via[0])}`))(V.routes(m.ver, m.before, r)[target]), sel: r === s.look, cells: [r, way(r)] }))));

        const out = [], put = (text, hot) => out.push({ text, hot }), sq = L => Wire.hex(0x80000000 + (isNew(L) ? 2 : 1), 8), age = L => String(isNew(L) ? 2 : 612).padEnd(5), id = r => V.rid(r).padEnd(16), sect = (t, h) => { put(''); put(t.padStart(t.length + 16)); put(''); put(h); };
        const of = k => mine.filter(L => L.kind === k).sort((a, b) => (a.adv < b.adv ? -1 : 1));
        if (v3) {
          put(`            OSPFv3 Router with ID (${V.rid(s.look)}) (Process ID 1)`);
          sect('Router Link States (Area 0)', 'ADV Router       Age   Seq#        Fragment ID  Link count  Bits'); of('router').forEach(L => put(` ${id(L.adv)}${age(L)} ${sq(L)}  0            ${L.links.length}           None`, isNew(L)));
          sect('Net Link States (Area 0)', 'ADV Router       Age   Seq#        Link ID    Rtr count'); of('network').forEach(L => put(` ${id(L.adv)}${age(L)} ${sq(L)}  3          3`, isNew(L)));
          sect('Link (Type-8) Link States (Area 0)', 'ADV Router       Age   Seq#        Link ID    Interface'); of('link').forEach(L => put(` ${id(L.adv)}${age(L)} ${sq(L)}  ${V6routePackets.lsid(L)}          ${V.NAME[V.IF[s.look][L.on]]}`, isNew(L)));
          sect('Intra Area Prefix Link States (Area 0)', 'ADV Router       Age   Seq#        Link ID    Ref-lstype  Ref-LSID'); of('intra').forEach(L => put(` ${id(L.adv)}${age(L)} ${sq(L)}  ${String(V6routePackets.lsid(L)).padEnd(10)} ${L.ref === 'network' ? '0x2002      3' : '0x2001      0'}`, isNew(L)));
        } else {
          put(`            OSPF Router with ID (${V.rid(s.look)}) (Process ID 1)`);
          sect('Router Link States (Area 0)', 'Link ID         ADV Router      Age   Seq#       Link count'); of('router').forEach(L => put(`${id(L.adv)}${id(L.adv)}${age(L)} ${sq(L)} ${L.links.length}`, isNew(L)));
          sect('Net Link States (Area 0)', 'Link ID         ADV Router      Age   Seq#'); of('network').forEach(L => put(`${'10.0.123.3'.padEnd(16)}${id(L.adv)}${age(L)} ${sq(L)}`, isNew(L)));
        }
        fig.cli(Kit.cli(s.look, v3 ? 'show ipv6 ospf database' : 'show ip ospf database', out));
        if (!playing) {
          const early = V6routePackets.earlier(m).map((L, k) => ({ key: 'e' + k, text: T3[L.kind][1] + ' LSA', sub: `from ${L.adv}, sent earlier` })), sent = m.ev.slice(0, i + 1).flatMap((x, a) => x.moves.map((y, b) => ({ key: `${a}.${b}`, text: `New ${T3[y.L.kind][1].toLowerCase()} LSA`, sub: `${y.from} to ${y.via ? 'the segment' : y.to[0]}` }))).reverse();
          fig.packets([...sent, ...early], k => { if (k[0] === 'e') { const L = V6routePackets.earlier(m)[+k.slice(1)]; return V6routePackets.lsu(m.ver, L.adv, L, 'seg', 1); } const [a, b] = k.split('.').map(Number), x = m.ev[a].moves[b]; return V6routePackets.lsu(m.ver, x.from, x.L, x.via ? 'seg' : 'p2p', 2); }, s.ver + s.ev);
        }
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, Math.min(at, T));
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(3.15 * ST);
  }
}
