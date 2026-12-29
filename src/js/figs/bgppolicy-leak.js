/* A customer of two providers becomes the road between them */
{
  const { L, leak } = Bgppolicy, PK = BgppolicyPackets, K = BgppolicyFig, fig = Kit.mount('bgppolicy-leak', { read: true });
  if (fig) {
    const { $, player } = fig, s = { out: 'none', inn: 'none', look: 'P1' }, BN = L.NET.B, big = 'about a million', num = n => (n >= 1e6 ? 'about 1,000,000' : String(n));
    const links = [['A', 'P1'], ['P1', 'P2'], ['P2', 'B'], ['P1', 'C'], ['C', 'P2']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { P1: { x: 0.31, y: 0.24, up: 1 }, P2: { x: 0.69, y: 0.24, up: 1 }, A: { x: 0.11, y: 0.76 }, C: { x: 0.5, y: 0.76 }, B: { x: 0.89, y: 0.76 } }, links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const note = (m, e) => {
      const { out, inn } = s, gets = out === 'none' ? `C has no filter toward P1, so it also announces what it learned from P2: ${big} routes.` : `C’s filter toward P1 has a hole, and ${m.count} routes that C learned from P2 slip through.`;
      const two = `P1 now has two ways to B: 2 ASs through its peer P2, or 3 ASs through C. It takes the longer one. C is a customer, so its route has local preference ${L.LP.customer} against ${L.LP.peer}, and that is compared before the path length.`;
      switch (e.kind) {
        case 'before': return `A sends B ${L.DEMAND} Gbit/s through its provider P1 and then P2. C is a customer of P2 and is about to turn up a second line, to P1.`;
        case 'table': return `The session with P1 comes up, and P1 sends C ${big} routes, the whole Internet. One of them is B’s ${BN}. C keeps using P2 for it, because that path is one AS shorter.`;
        case 'own': return `C announces its own network, ${L.NET.C}, to P1. That is the only route that P1 should ever get from C.`;
        case 'held': return `C’s filter toward P1 permits ${L.NET.C} and nothing else. All other routes stay inside C, and P1 never learns that C could reach B.`;
        case 'refused': return `${gets} P1 has a prefix list for C with one line, ${L.NET.C}. It refuses everything else.`;
        case 'leaked': return m.steps.some(x => x.kind === 'trip') ? `${gets} P1 accepts them and counts.` : `${gets} ${{ none: 'P1 checks nothing and accepts them.', max: `That makes ${1 + m.count} routes, far below P1’s limit of ${L.LIMIT}, so nothing happens.`, rpki: 'P1 checks the origin. B’s route still ends in AS 64502, which is correct, so it is valid.' }[inn]}`;
        case 'choose': return two;
        case 'trip': return `Route number ${L.LIMIT + 1} is one too many. P1 sends a NOTIFICATION and closes the session. The leak is gone, and so is C’s own route on this line. P1 can still reach C, but only through P2.`;
        case 'spread': return `P1 tells A about its new best path. A now sees 64510 64500 64511 64502. That is the evidence: a small customer in the middle, between two large providers.`;
        case 'loop': return 'P1 tells its peer P2 as well, because customer routes go to everybody. P2 finds its own number, 64511, in the path and refuses. This check stops loops. It doesn’t stop leaks.';
        case 'traffic': return m.via ? `A’s ${L.DEMAND} Gbit/s for B now go down to C and up again. C’s line carries ${L.LINE} Gbit/s, so three of four packets are lost. B’s answers still take the short way, so each side sees a different path.`
          : m.session === 'idle' ? 'A’s traffic stays on the short path, but C has only one provider again. On IOS, this session stays down until somebody clears it, unless you configured a restart time.'
          : inn === 'list' && out !== 'list' ? 'A’s traffic still goes from P1 to P2. C’s mistake is still there, though. It waits for the next neighbor that doesn’t filter.'
          : 'A’s traffic still goes from P1 to P2. C is connected twice and carries only its own traffic. That is what multihoming is supposed to look like.';
      }
    };
    const load = at => {
      const m = leak(s), notes = m.steps.map(e => note(m, e)), tl = K.steps(notes), n = notes.length, viaC = e => e.way.hops.includes('C');
      const way = e => ({ hops: e.way.hops, end: e.way.end, lose: viaC(e) ? { from: 'P1', keep: L.DEMAND / L.LINE } : null });
      const lanes = [{ label: 'Session', segs: tl.segs(i => ({ down: { kind: 'loop', text: 'not up yet' }, up: { kind: 'done', text: 'P1 and C: up' }, idle: { kind: 'gap', text: 'Idle' } }[m.steps[i].session])) },
        { label: 'From C', segs: tl.segs(i => { const e = m.steps[i]; return e.session === 'idle' ? { kind: 'gap', text: 'no routes' } : e.offered ? { kind: e.offered > 1 ? 'work' : 'wait', text: `${num(e.offered)} route${e.offered > 1 ? 's' : ''}` } : null; }) },
        { label: 'A to B', segs: tl.segs(i => ({ kind: 'path', text: m.steps[i].way.hops.slice(1).join(', ') })) }, { label: 'Lost', segs: tl.segs(i => (viaC(m.steps[i]) ? { kind: 'gap', text: '3 of 4' } : null)) }];
      const text = e => ({ table: 'All routes', own: '192.0.2.0/24', leaked: s.out === 'none' ? 'All routes' : `${m.count} routes`, refused: s.out === 'none' ? 'All routes' : `${m.count} routes`, trip: 'NOTIFICATION', spread: '203.0.113.0/24', loop: '203.0.113.0/24' }[e.kind]), short = { table: 'All', own: 'Own', leaked: 'Leak', refused: 'Leak', trip: 'NOTIF', spread: 'Update', loop: 'Update' };
      const draw = (t, playing) => {
        const { i, q } = tl.where(t), e = m.steps[i], prev = m.steps[Math.max(0, i - 1)], v = { links: {}, nodes: {}, moving: [] }, used = new Set(e.way.hops.slice(1).map((x, k) => id(e.way.hops[k], x)));
        links.forEach(l => (v.links[l.id] = { band: used.has(l.id) })); v.links['P1-P2'].cost = 'peers'; Object.assign(v.links['P1-C'], { cost: e.session === 'down' ? 'new line' : '1 Gbit/s', short: e.session === 'down' ? 'new' : '1 G', cut: e.session === 'idle' }); Object.assign(v.links['C-P2'], { cost: '1 Gbit/s', short: '1 G' });
        for (const r in L.AS) v.nodes[r] = { badge: `AS ${L.AS[r]}`, sel: s.look === r, tone: (e.kind === 'refused' && r === 'P1') || (e.kind === 'held' && r === 'C') || (e.kind === 'loop' && r === 'P2') ? 'told' : '' };
        v.moving.push(...K.stream(t, x => way(m.steps[tl.where(x).i]), 'd'));
        const from = e.kind === 'trip' ? 'P1' : e.m?.from, to = e.kind === 'trip' ? 'C' : e.m?.to;
        if (from) v.moving.push({ kind: 'slip', key: 'm' + i, from, to, p: 0.32 + 0.36 * q, text: text(e), short: short[e.kind], hollow: ['refused', 'loop'].includes(e.kind) && q >= 1 });
        topo.update(v); fig.say(notes[i], playing);

        const all = e.view.P1[BN].all, had = prev.view.P1[BN].all, load = viaC(e) ? `${L.DEMAND} Gbit/s on a ${L.LINE} Gbit/s line` : 'C’s own traffic only';
        fig.table('<h4>P1’s routes to B</h4>' + Kit.table(['Through', 'Local pref', 'ASs', ''], all.map((r, k) => ({ hot: JSON.stringify(r) !== JSON.stringify(had[k]), cells: [`${r.from}, a ${r.from === 'C' ? 'customer' : 'peer'}`, r.lp, r.path.length, k ? '' : 'best'] })))
          + '<h4 style="margin-top:12px">C’s line to P1</h4>' + Kit.table(['', 'Now'], [{ hot: i > 0 && e.session !== prev.session, cells: ['Session', { down: 'not up yet', up: 'Established', idle: 'Idle, limit exceeded' }[e.session]] }, { hot: e.offered !== prev.offered, cells: ['Routes sent to P1', num(e.offered)] }, { hot: viaC(e) !== viaC(prev), cells: ['Load', e.session === 'up' ? load : 'none'] }]));

        const r = s.look, target = r === 'B' ? L.NET.A : BN, sees = e.view[r][target], peer = x => (x.from ? [PK.addr(x.from, r), `10.255.0.${Object.keys(L.AS).indexOf(x.from) + 1}`] : ['0.0.0.0', `10.255.0.${Object.keys(L.AS).indexOf(r) + 1}`]);
        let out = K.show(r, target, sees?.all, peer, i > 0 && JSON.stringify(sees) !== JSON.stringify(prev.view[r][target]), x => (r === 'P1' && x.from === 'C' && s.inn === 'rpki' ? 'RPKI state valid' : ''));
        if (r === 'P1') out += '\n\n' + Kit.cli('P1', `show bgp ipv4 unicast summary | include Neighbor|${PK.addr('C', 'P1')}`, [{ text: 'Neighbor        V           AS  Up/Down  State/PfxRcd' }, { hot: e.kind === 'trip', text: `${PK.addr('C', 'P1').padEnd(16)}4        ${L.AS.C}  ${e.session === 'down' ? 'never    Idle' : e.session === 'idle' ? '00:00:05 Idle (PfxCt)' : `00:00:${String(10 + i * 5)} ${s.inn === 'list' ? Math.min(1, e.offered) : m.session === 'idle' ? Math.min(L.LIMIT, e.offered) : e.offered}`}` }]);
        if (r === 'C' && e.session !== 'idle') out += '\n\n' + Kit.cli('C', `show bgp ipv4 unicast neighbors ${PK.addr('P1', 'C')} advertised-routes`, [{ text: '     Network          Next Hop       Path' }, ...(e.offered ? [{ text: ` *>  ${L.NET.C.padEnd(17)}0.0.0.0        i` }] : []), ...(e.offered > 1 ? [{ hot: true, text: ` *>  ${BN.padEnd(17)}${PK.addr('P2', 'C')}       64511 64502 i` }] : []), { text: '' }, { hot: e.offered > 1, text: `Total number of prefixes ${e.offered}` }]);
        fig.cli(out);

        if (!playing) {
          const from2 = e.way.hops[1], to2 = e.way.hops[2], list = m.steps.map((x, k) => ({ x, k })).filter(o => o.k <= i && (o.x.m || o.x.kind === 'trip')).reverse().map(({ x, k }) => ({ key: 'm' + k, text: x.kind === 'trip' ? 'NOTIFICATION' : `UPDATE ${x.m.prefix}`, sub: x.kind === 'trip' ? 'P1 to C, limit reached' : `${x.m.from} to ${x.m.to}${{ table: `, one of ${big}`, leaked: `, one of ${m.count > 9 ? big : m.count}`, refused: ', refused', loop: ', refused' }[x.kind] || ''}` }));
          fig.packets([...list, { key: 'd', text: 'A’s data for B', sub: `${from2} to ${to2}` }], k => (k === 'd' ? PK.data(from2, to2, '198.51.100.10', '203.0.113.10', 62) : m.steps[+k.slice(1)].kind === 'trip' ? PK.limit('P1', 'C', L.LIMIT, 9) : PK.update(m.steps[+k.slice(1)].m, +k.slice(1))), JSON.stringify([s.out, s.inn, to2]), e.m || e.kind === 'trip' ? 'm' + i : e.kind === 'choose' ? 'm' + (i - 1) : undefined);
        }
      };
      /* Opens where a lost packet is in view. */
      const lossy = t0 => { let t = t0; while (t < tl.T - 0.2 && !K.stream(t, () => way(m.steps[n - 1]), 'd').some(d => d.lost)) t += 0.1; return t + 0.1; };
      player.load({ duration: tl.T, stops: tl.stops, lanes, axis: tl.axis, draw }, at === 'end' ? lossy(tl.at[n - 1] + 3) : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load('end');
  }
}
