/* A route, its TLOCs and the tunnels to them, and what a failure does to each */
{
  const { SITE, COLOR, UP, NEW, overlay } = Sdwan, fig = Kit.mount('sdwan-routes', { read: true });
  if (fig) {
    const { $, player } = fig, s = { policy: 'mesh', color: 'open', fail: 'none', look: 'E1' }, ST = 1.7;
    const links = [['A', 'E1'], ['E1', 'INET'], ['E1', 'MPLS'], ['CTL', 'INET'], ['CTL', 'MPLS'], ['HUB', 'INET'], ['HUB', 'MPLS'], ['E2', 'INET'], ['E2', 'MPLS'], ['E2', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { INET: { x: 0.5, y: 0.12, sw: 1, up: 0 }, MPLS: { x: 0.5, y: 0.86, sw: 1 }, E1: { x: 0.19, y: 0.5 }, E2: { x: 0.81, y: 0.5 }, CTL: { x: 0.385, y: 0.47, sw: 1 }, HUB: { x: 0.615, y: 0.47 } }, hosts: [{ id: 'A', x: 0.05, y: 0.5 }, { id: 'B', x: 0.95, y: 0.5 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const P = SdwanPackets, link = (a, b) => (links.find(l => l.id === `${a}-${b}`) ? `${a}-${b}` : `${b}-${a}`), col = x => (x === 'MPLS' ? 'mpls' : 'inet');
    const load = at => {
      const m = overlay(s), n = m.ev.length, T = n * ST;
      const segs = f => { const out = []; m.ev.forEach((e, i) => { const [kind, text] = f(e, i), l = out[out.length - 1]; if (l && l.text === text) l.b = (i + 1) * ST; else out.push({ a: i * ST, b: (i + 1) * ST, kind, text }); }); return out.filter(x => x.kind); };
      const bfd = c => segs(e => { if (e.stage < 3 || e.stage > 8) return ['', '']; const t = e.tun.find(t => t.local === c && t.remote === c); return t.up ? ['done', 'up'] : e.stage === 3 ? ['wait', 'try'] : ['gap', 'down']; });
      const lanes = [{ label: 'CTL', segs: segs(e => ({ up: ['done', 'up'], lost: ['gap', 'dead'], grace: ['wait', 'graceful restart'], gone: ['gap', 'gone'] }[e.ctl])) }, { label: 'mpls', segs: bfd('mpls') }, { label: 'internet', segs: bfd('inet') },
        { label: 'A to B', segs: segs((e, i) => { let f = e.data || e.now; if (!f) return ['', '']; return f.lost ? ['gap', 'lost'] : ['path', f.used.map(c => (c === 'mpls' ? 'mpls' : 'inet')).join(', ')]; }) }]; lanes[2].label = 'inet';
      const packetsOf = (e, i) => {
        if (e.msg) { const [kind, x, y, c] = e.msg.pkt; return [{ key: `${i}.m`, text: kind === 'bfd' ? 'BFD in the tunnel' : `OMP, ${x === 'CTL' ? 'to E1' : 'to CTL'}`, sub: kind === 'bfd' ? `${x} to ${y}, ${COLOR[c]}` : `${x === 'CTL' ? 'CTL to E1' : `${x} to CTL`}, sealed` }]; }
        if (!e.data) return [];
        const p = e.data.path, out = [{ key: `${i}.lan`, text: 'Ping', sub: 'A to E1' }];
        for (let j = 1, leg = 0; j + 1 < p.length && p[j] !== 'E2'; j += 2, leg++) { const y = p[j + 2] || m.nh, sub = `${p[j]} to ${y}, ${COLOR[col(p[j + 1])]}`; out.push({ key: `${i}.s.${p[j]}.${y}.${col(p[j + 1])}.${leg}`, text: 'Ping, sealed', sub }, { key: `${i}.o.${p[j]}.${y}.${col(p[j + 1])}.${leg}`, text: 'Ping, opened', sub: `what ${p[j]} and ${y} see` }); }
        if (!e.data.lost) out.push({ key: `${i}.lan2`, text: 'Ping', sub: 'E2 to B' }); return out.reverse();
      };
      const make = key => { const [i, what, x, y, c, leg] = key.split('.'), e = m.ev[+i]; if (what === 'm') { const k = e.msg.pkt; return k[0] === 'bfd' ? P.bfd(k[1], k[2], k[3], 40 + +i) : k[1] === 'CTL' ? P.sealed('CTL', 'E1', 10 + +i, 420, k[2]) : P.sealed('E2', 'CTL', 10 + +i, +i === 1 ? 360 : 140, k[2]); } if (what === 'lan') return P.lan('ping', 'A', 'E1', +i, 64); if (what === 'lan2') return P.lan('ping', 'E2', 'B', +i, m.hub ? 61 : 62); return P.data('ping', x, y, c, +i, +leg, what === 'o'); };
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], prev = m.ev[i - 1] || e, q = p >= T - 1e-6 ? 1 : Math.max(0, Math.min(1, (p / ST - i) / 0.85)), v = { links: {}, nodes: {}, moving: [] };
        const f = e.data || e.now, band = new Set(); if (f && !f.lost) f.path.slice(1).forEach((x, j) => band.add(link(f.path[j], x)));
        links.forEach(l => (v.links[l.id] = { band: band.has(l.id) })); e.cut.forEach(c => { const [x, y] = c.split('-'); v.links[link(x, UP[y])].cut = true; });
        v.nodes = { E1: { badge: e.stage > 8 ? 'no routes' : '' }, E2: { badge: e.extra ? 'new network' : '' }, HUB: {}, INET: {}, MPLS: {}, CTL: { badge: e.ctl === 'up' ? '' : 'off', tone: e.ctl === 'up' ? 'told' : '' } }; v.nodes[s.look].sel = true;
        const way = e.msg ? e.msg.path : e.data ? e.data.path : null;
        if (way) { const legs = way.length - 1, dead = e.data?.lost, noRoute = e.data?.why === 'no route', cutAt = dead && !noRoute ? link(way[legs - 1], way[legs]) : '', x = Math.min(legs - 1e-6, q * legs), j = Math.floor(x), u = x - j, stop = dead && j === legs - 1 && u > (noRoute ? 0.7 : 0.35);
          v.moving.push({ ...(e.msg ? { kind: 'slip', text: e.msg.text, short: e.msg.short, key: `${i}.m` } : { kind: 'dot', key: j === 0 ? `${i}.lan` : way[j + 1] === 'B' ? `${i}.lan2` : `${i}.s.${j % 2 ? way[j] : way[j - 1]}.${(j % 2 ? way[j + 2] : way[j + 1]) || m.nh}.${col(j % 2 ? way[j + 1] : way[j])}.${Math.floor((j - 1) / 2)}` }), from: way[j], to: way[j + 1], p: stop ? (noRoute ? 0.55 : 0.25) : e.msg ? 0.25 + 0.45 * u : 0.15 + 0.7 * u, lost: stop && !e.msg }); }
        topo.update(v); fig.say(e.note, playing);
        const st = t => (!t.known ? 'none' : t.up ? 'up' : e.stage < 4 ? 'trying' : 'down'), was = k => prev.tun[k] && st({ ...prev.tun[k] });
        const prevSt = k => { const t = prev.tun[k]; return !t.known ? 'none' : t.up ? 'up' : prev.stage < 4 ? 'trying' : 'down'; };
        fig.table(Kit.table([`Tunnels to ${m.nh}`, 'BFD on E1'], e.tun.map((t, k) => ({ hot: i > 0 && st(t) !== prevSt(k), cells: [t.local === t.remote ? COLOR[t.local] : `${COLOR[t.local]} to ${COLOR[t.remote]}`, st(t)] })))
          + `<h4>OMP routes to ${SITE.E2.lan} on E1</h4>` + Kit.table(['Next hop', 'Status'], e.omp.length ? e.omp.map((o, k) => ({ hot: i > 0 && o.status !== prev.omp[k]?.status, cells: [`${o.peer}, ${COLOR[o.color]}`, o.ok ? 'in use' : 'invalid'] })) : [{ hot: e.stage > 8 && prev.stage < 9, cells: ['none', e.stage > 8 ? 'deleted' : 'not heard yet'] }]));
        const L = s.look, head = { text: '                           ADDRESS   PATH   REMOTE      LOCAL         REMOTE' }, out = [];
        if (L === 'E1') out.push(Kit.cli('E1', 'show sdwan bfd sessions', [{ text: 'SYSTEM IP    SITE ID  STATE  LOCAL COLOR   REMOTE COLOR  DETECT MULT  INTERVAL' }, ...(e.stage > 2 ? e.tun.map((t, k) => ({ hot: i > 0 && st(t) !== prevSt(k), text: `${SITE[m.nh].sys.padEnd(12)} ${String(SITE[m.nh].id).padEnd(8)} ${(t.up ? 'up' : 'down').padEnd(6)} ${COLOR[t.local].padEnd(13)} ${COLOR[t.remote].padEnd(13)} 7            1000` })) : [{ text: '(none)' }])]),
          Kit.cli('E1', `show sdwan omp routes vpn 10 ${SITE.E2.lan}`, e.omp.length ? [{ text: 'FROM PEER    LABEL  STATUS  TLOC IP      COLOR         ENCAP' }, ...e.omp.map((o, k) => ({ hot: i > 0 && o.status !== prev.omp[k]?.status, text: `10.255.0.30  ${P.LABEL[m.nh]}   ${o.status.padEnd(7)} ${SITE[o.peer].sys.padEnd(12)} ${COLOR[o.color].padEnd(13)} ipsec` }))] : [{ hot: e.stage > 8, text: '(no routes)' }]));
        else if (L === 'CTL') out.push(e.ctl === 'up' ? Kit.cli('CTL', 'show omp tlocs', [{ text: 'TLOC IP      COLOR         ENCAP  FROM PEER' }, ...(e.stage > 0 ? ['mpls', 'inet'].map(c => ({ hot: e.stage === 1, text: `10.255.0.2   ${COLOR[c].padEnd(13)} ipsec  10.255.0.2` })) : [{ text: '(nothing from E2 yet)' }])]) : Kit.cli('CTL', '', [{ hot: true, text: '(powered off)' }]));
        else if (L === 'E2') out.push(Kit.cli('E2', 'show ip route vrf 10 connected', [{ text: `C        ${SITE.E2.lan} is directly connected, GigabitEthernet0/0/2` }, ...(e.extra ? [{ hot: true, text: `C        ${NEW} is directly connected, GigabitEthernet0/0/3` }] : [])]));
        else if (L === 'HUB') out.push(Kit.cli('HUB', 'show sdwan bfd sessions system-ip 10.255.0.2', e.stage < 4 ? [{ text: '(not followed at this point)' }] : [{ text: 'SYSTEM IP    SITE ID  STATE  LOCAL COLOR   REMOTE COLOR' }, ...['mpls', 'inet'].map(c => { const d = e.seen.includes(`E2-${c}`); return { hot: d, text: `10.255.0.2   200      ${d ? 'down  ' : 'up    '} ${COLOR[c].padEnd(13)} ${COLOR[c]}` }; })]));
        else out.push(Kit.cli('ISP', `show ip route 10.10.2.20`, [{ text: '% Network not in table' }, { text: '(The provider sees UDP packets between the edge routers and nothing inside them.)' }]));
        fig.cli(out.join('\n\n'));
        if (!playing) { const list = m.ev.flatMap((x, k) => (k <= i ? [packetsOf(x, k)] : [])).reverse().flat(); fig.packets(list, make, JSON.stringify([s.policy, s.color, s.fail]), list.find(x => x.key.startsWith(`${i}.o`))?.key); }
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: e.at })), draw }, Math.min(at, T));
    };
    fig.set((k, v) => { s[k] = v; if (k === 'fail' && v !== 'none') { load(ST * 6); } else load(0); player.play(); });
    load(ST * 6.45);
  }
}
