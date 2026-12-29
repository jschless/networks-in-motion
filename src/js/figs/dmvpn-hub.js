/* H1 dies: what keeps working */
{
  const { TUN, PUB, SUM, LAN, SUMMARY, VIA_HUB, hub } = Dmvpn, fig = Kit.mount('dmvpn-hub', { read: true });
  if (fig) {
    const { $, player } = fig, s = { phase: '3', hubs: '1', look: 'S1' }, ST = 1.7;
    const make = two => { const links = [['A', 'S1'], ['S1', 'NET'], ['H1', 'NET'], ...(two ? [['H2', 'NET']] : []), ['NET', 'S2'], ['NET', 'S3'], ['S2', 'B'], ['S3', 'C']].map(([a, b]) => ({ id: a + '-' + b, a, b })), box = document.createElement('div'); $('stage').append(box);
      const nodes = { H1: { x: two ? 0.32 : 0.5, y: 0.17, up: 1 }, ...(two ? { H2: { x: 0.68, y: 0.17, up: 1 } } : {}), NET: { x: 0.5, y: 0.5, sw: 1 }, S1: { x: 0.22, y: 0.6 }, S2: { x: 0.78, y: 0.6 }, S3: { x: 0.5, y: 0.82 } };
      return { box, links, topo: new Kit.Topology(box, { nodes, hosts: [{ id: 'A', x: 0.06, y: 0.6 }, { id: 'B', x: 0.94, y: 0.6 }, { id: 'C', x: 0.72, y: 0.88 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose }) }; };
    const V = { 1: make(false), 2: make(true) };
    const load = at => {
      const m = hub({ phase: +s.phase, hubs: +s.hubs }), n = m.ev.length, T = n * ST, { topo, links } = V[s.hubs]; for (const k in V) V[k].box.style.display = k === s.hubs ? '' : 'none';
      const segs = f => { const out = []; m.ev.forEach((e, i) => { const [kind, text] = f(e), l = out[out.length - 1]; if (l && l.text === text) l.b = (i + 1) * ST; else out.push({ a: i * ST, b: (i + 1) * ST, kind, text }); }); return out; };
      let tried = false; const c = m.ev.map(e => { if (e.flow === 'S3') tried = true; return e.s3 ? ['done', 'direct'] : e.flow === 'S3' && !e.lost && !e.fail ? ['done', 'H2'] : tried ? ['gap', 'lost'] : ['wait', 'unused']; });
      const lanes = [{ label: 'H1', segs: segs(e => (e.up ? ['done', 'up'] : ['gap', 'off'])) }, { label: 'EIGRP', segs: segs(e => (e.route ? ['wait', e.route] : ['gap', 'nothing'])) }, { label: 'A to B', segs: segs(e => (e.s2 ? ['path', 'direct'] : ['gap', 'lost'])) }, { label: 'A to C', segs: segs(e => c[m.ev.indexOf(e)]) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], prev = m.ev[i - 1] || e, q = p >= T - 1e-6 ? 1 : Math.max(0, Math.min(1, (p / ST - i) / 0.8)), v = { links: {}, nodes: {}, moving: [] }, P3 = s.phase === '3';
        const band = e.s2 ? ['A-S1', 'S1-NET', 'NET-S2', 'S2-B'] : []; links.forEach(l => (v.links[l.id] = { band: band.includes(l.id), cut: !e.up && l.id === 'H1-NET' }));
        v.nodes = { H1: { badge: e.up ? 'up' : 'off', tone: e.up ? 'done' : '' }, H2: { badge: 'up', tone: 'done' }, NET: {}, S1: { badge: e.route ? '' : 'no neighbor' }, S2: {}, S3: {} };
        if (e.path) { const k = e.path.length - 1, x = Math.min(k - 1e-6, q * k), j = Math.floor(x), dead = (e.lost && j === k - 1 && x - j > 0.4) || (e.fail && q > 0.6), f = dead ? (e.lost ? 0.3 : 0.55) : 0.18 + 0.64 * (x - j); v.moving.push({ kind: 'dot', ...(e.pkt ? { key: String(i) } : {}), from: e.path[j], to: e.path[j + 1], p: f, lost: dead }); }
        if (!v.nodes[s.look] || (s.look === 'H2' && s.hubs === '1')) s.look = 'S1'; v.nodes[s.look].sel = true;
        topo.update(v); fig.say(e.note, playing);
        const h = f => i > 0 && f(e) !== f(prev), hubName = e.route || 'none', cs = c[i][1];
        fig.table(Kit.table(['On S1', 'Now'], [{ hot: h(x => x.route), cells: ['EIGRP neighbor in use', hubName] }, { hot: h(x => x.route), cells: [P3 ? 'Summary for all sites' : 'Route to B’s network', P3 ? (e.route ? `via ${TUN[e.route]}` : 'gone') : e.route ? `via ${TUN.S2}` : 'gone'] }, ...(P3 ? [{ hot: h(x => x.short), cells: ['NHRP route to B’s network', e.short ? `via ${TUN.S2}` : 'gone'] }] : []), { hot: h(x => x.short), cells: ['Mapping for S2', e.short ? PUB.S2 : 'expired'] }])
          + '<h4>What works</h4>' + Kit.table(['Traffic', 'Now'], [{ hot: h(x => x.s2), cells: ['A to B, running', e.s2 ? 'direct' : 'lost'] }, { hot: i > 0 && cs !== c[i - 1][1], cells: ['A to C, new', { unused: 'not tried yet', lost: 'lost', H2: 'through H2', direct: 'direct' }[cs]] }]));
        const r = []; if (P3) { if (e.route) r.push({ hot: h(x => x.route), text: `D        ${SUM} [90/${SUMMARY}] via ${TUN[e.route]}, Tunnel0` }); if (e.short) r.push({ text: `H        ${LAN.S2} [250/255] via ${TUN.S2}, Tunnel0` }); if (e.s3) r.push({ hot: !prev.s3, text: `H        ${LAN.S3} [250/255] via ${TUN.S3}, Tunnel0` }); } else if (e.route) for (const x of ['S2', 'S3']) r.push({ text: `D        ${LAN[x]} [90/${VIA_HUB}] via ${TUN[x]}, Tunnel0` });
        const peers = ids => [{ text: '# Ent  Peer NBMA Addr Peer Tunnel Add State  UpDn Tm Attrb' }, { text: '----- --------------- --------------- ----- -------- -----' }, ...ids.map(([x, attr]) => ({ text: `    1 ${PUB[x].padEnd(15)} ${TUN[x].padStart(15)}    UP 00:10:00     ${attr}` }))], L = s.look;
        if (L === 'S1') fig.cli(Kit.cli('S1', 'show ip route | include Tunnel0', r.length ? r : [{ hot: true, text: '(no routes)' }]));
        else if (L === 'NET') fig.cli(Kit.cli('ISP', 'show ip route 10.10.2.20', [{ text: '% Network not in table' }]));
        else if (L === 'H1' && !e.up) fig.cli(Kit.cli('H1', '', [{ hot: true, text: '(powered off)' }]));
        else if (L.startsWith('H')) fig.cli(Kit.cli(L, 'show dmvpn | begin Peer', peers(['S1', 'S2', 'S3'].map(x => [x, 'D']))));
        else fig.cli(Kit.cli(L, 'show ip nhrp nhs', [{ text: 'Legend: E=Expecting replies, R=Responding, W=Waiting' }, { text: 'Tunnel0:' }, { hot: !e.up, text: `${TUN.H1}  ${e.up || e.t < 100 ? 'RE' : 'E '} priority = 0 cluster = 0` }, ...(s.hubs === '2' ? [{ text: `${TUN.H2}  RE priority = 0 cluster = 0` }] : [])]));
        if (!playing) fig.packets(m.ev.map((x, j) => ({ x, j })).filter(o => o.x.pkt && o.j <= i).reverse().map(({ x, j }) => ({ key: String(j), text: DmvpnPackets.title(x.pkt), sub: `${x.pkt.from} to ${x.pkt.to}${x.lost ? ', lost' : ''}` })), k => DmvpnPackets.make(m.ev[k].pkt), s.phase + s.hubs);
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: e.t + ' s' })), draw }, Math.min(at, T));
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(ST * 4.6);
  }
}
