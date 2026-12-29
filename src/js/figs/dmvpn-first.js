/* Two pings from A to B, in each phase */
{
  const { TUN, PUB, HOST, first } = Dmvpn, fig = Kit.mount('dmvpn-first', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { phase: '3', routes: 'sum', miss: 'none', look: 'S1' }, ST = 1.6, USUAL = { 1: 'sum', 2: 'keep', 3: 'sum' };
    const links = [['A', 'S1'], ['S1', 'NET'], ['HUB', 'NET'], ['NET', 'S2'], ['NET', 'S3'], ['S2', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b })), id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const topo = new Kit.Topology($('stage'), { nodes: { HUB: { x: 0.5, y: 0.17, up: 1 }, NET: { x: 0.5, y: 0.52, sw: 1 }, S1: { x: 0.22, y: 0.62 }, S2: { x: 0.78, y: 0.62 }, S3: { x: 0.5, y: 0.83 } }, hosts: [{ id: 'A', x: 0.06, y: 0.62 }, { id: 'B', x: 0.94, y: 0.62 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const NAME = { data: 'ping', redirect: 'redir', req: 'ask', rep: 'reply' }, line = text => ({ text }), hotLine = text => ({ hot: true, text });
    const route = (r, hot) => (r.code === 'H' ? { hot, text: `H        ${r.net} [250/255] via ${r.via}, 00:00:01, Tunnel0` } : { hot: hot && !!r.over, text: `D${r.over ? '   %' : '    '}    ${r.net} [90/${r.metric}] via ${r.via}, 00:10:00, Tunnel0` });
    const peers = rows => [line('# Ent  Peer NBMA Addr Peer Tunnel Add State  UpDn Tm Attrb'), line('----- --------------- --------------- ----- -------- -----'), ...rows.map(r => ({ hot: r.hot, text: `    1 ${r.nbma.padEnd(15)} ${r.ip.padStart(15)}    UP ${r.type === 'dynamic' && s.look !== 'HUB' ? '00:00:01' : '00:10:00'} ${r.attr.padStart(5)}` }))];
    const load = at => {
      const m = first({ phase: +s.phase, routes: s.routes, miss: s.miss }), n = m.ev.length, T = n * ST, seg = (test, kind, text) => m.ev.flatMap((e, i) => (e.pkt && test(e) ? [{ a: i * ST, b: (i + 1) * ST, kind: kind(e), text: text(e) }] : []));
      const way = []; m.ev.forEach((e, i) => { const text = e.cef.nbma === PUB.S2 ? 'S2' : 'HUB', l = way[way.length - 1]; if (l && l.text === text) l.b = (i + 1) * ST; else way.push({ a: i * ST, b: (i + 1) * ST, kind: 'path', text }); });
      const lanes = [{ label: 'Pings', segs: seg(e => e.pkt.kind === 'data', () => 'done', e => (e.direct ? 'direct' : e.pkt.from === 'S1' ? 'to HUB' : 'to S2')) }, { label: 'NHRP', segs: seg(e => e.pkt.kind !== 'data', () => 'work', e => NAME[e.pkt.kind]) }, { label: 'Path', segs: way }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], prev = m.ev[i - 1] || e, q = p >= T - 1e-6 ? 1 : Math.max(0, Math.min(1, (p / ST - i) / 0.8)), v = { links: {}, nodes: {}, moving: [] };
        const straight = e.cef.nbma === PUB.S2, band = straight ? ['A-S1', 'S1-NET', 'NET-S2', 'S2-B'] : ['A-S1', 'S1-NET', 'HUB-NET', 'NET-S2', 'S2-B'];
        links.forEach(l => (v.links[l.id] = { band: band.includes(l.id) }));
        for (const r of ['HUB', 'S1', 'S2', 'S3']) v.nodes[r] = { badge: TUN[r], sel: s.look === r }; v.nodes.NET = { sel: s.look === 'NET', badge: '' };
        if (e.path) { const k = e.path.length - 1, x = Math.min(k - 1e-6, q * k), j = Math.floor(x), data = e.pkt.kind === 'data', o = { key: String(i), from: e.path[j], to: e.path[j + 1], p: 0.18 + 0.64 * (x - j) }; v.moving.push(data ? { kind: 'dot', ...o } : { kind: 'slip', text: { redirect: 'Redirect', req: 'Resolve?', rep: 'Reply' }[e.pkt.kind], short: { redirect: 'Redir', req: 'Res?', rep: 'Reply' }[e.pkt.kind], ...o }); v.nodes[e.path[0] === 'A' ? 'S1' : e.path[0]].tone = data ? '' : 'told'; }
        topo.update(v); fig.say(e.note, playing);
        const c = e.cef, was = prev.cef, look = s.look, stat = { ip: TUN.HUB, len: 32, nbma: PUB.HUB, type: 'static' };
        const cache = look === 'S1' ? e.cache : look === 'HUB' ? ['S1', 'S2', 'S3'].map(r => ({ ip: TUN[r], len: 32, nbma: PUB[r], type: 'registered' })) : look === 'NET' ? [] : [stat];
        const by = c.nbma === PUB.S2 && s.phase === '3' && c.via !== Dmvpn.best(e.rib.filter(r => r.code === 'D')).via ? 'NHRP' : 'EIGRP';
        fig.table(Kit.table(['S1’s way to B', 'Now'], [{ hot: c.route !== was.route, cells: ['Route', c.route] }, { hot: c.via !== was.via, cells: ['Next hop', `${c.via}, ${c.via === TUN.HUB ? 'HUB' : 'S2'}`] }, { hot: c.nbma !== was.nbma, cells: ['Sends to', c.nbma ? `${c.nbma}, ${c.nbma === PUB.S2 ? 'S2' : 'HUB'}` : 'no mapping yet, so HUB'] }, { hot: false, cells: ['Next hop set by', by] }])
          + `<h4>${look === 'NET' ? 'The internet has no mappings' : `NHRP mappings on ${look}`}</h4>` + (look === 'NET' ? '<p class="none">It sees GRE between public addresses.</p>' : Kit.table(['Inside', 'Public address', 'Type'], cache.map(x => ({ hot: look === 'S1' && !prev.cache.includes(x), cells: [x.len === 32 ? x.ip : `${x.ip}/${x.len}`, x.nbma, x.type] })))));
        if (look === 'S1') fig.cli(Kit.cli('S1', 'show ip route | include Tunnel0', e.rib.slice().sort((a, b) => (a.net < b.net ? -1 : 1)).map(r => route(r, e.rib !== prev.rib))) + '\n\n' + Kit.cli('S1', 'show dmvpn | begin Peer', peers(e.cache.map(x => ({ hot: !prev.cache.includes(x), nbma: x.nbma, ip: x.next || x.ip, type: x.type, attr: x.type === 'static' ? 'S' : x.next ? (s.routes === 'sum' ? 'DT1' : 'DT2') : 'D' })))));
        else if (look === 'NET') fig.cli(Kit.cli('ISP', `show ip route ${HOST.B}`, [line('% Network not in table')]));
        else fig.cli(Kit.cli(look, 'show dmvpn | begin Peer', peers(cache.map(x => ({ nbma: x.nbma, ip: x.ip, type: x.type, attr: look === 'HUB' ? 'D' : 'S' })))));
        if (!playing) fig.packets(m.ev.map((x, j) => ({ x, j })).filter(o => o.x.pkt && o.j <= i).reverse().map(({ x, j }) => ({ key: String(j), text: DmvpnPackets.title(x.pkt), sub: `${x.pkt.from} to ${x.pkt.to}` })), k => DmvpnPackets.make(m.ev[k].pkt), JSON.stringify([s.phase, s.routes, s.miss]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, Math.min(at, T));
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; if (k === 'phase') { s.routes = USUAL[v]; $('set').querySelector(`[name="dmvpn-first-routes"][value="${s.routes}"]`).checked = true; } load(0); player.play(); });
    load(ST * 6.7);
  }
}
