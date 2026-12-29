/* Two exits, and who tells whom about them */
{
  const I = Ibgp, fig = Kit.mount('ibgp-exit', { read: true });
  if (fig) {
    const { $, player } = fig, s = { design: 'cross', down: [], look: 'A' }, IDS = ['W', 'A', 'B', 'E', 'RR'];
    const topo = new Kit.Topology($('stage'), { nodes: { ISP: { x: 0.5, y: 0.1 }, W: { x: 0.15, y: 0.34, up: 1 }, A: { x: 0.36, y: 0.6 }, B: { x: 0.64, y: 0.6 }, E: { x: 0.85, y: 0.34, up: 1 }, RR: { x: 0.15, y: 0.82 } }, links: [['ISP', 'W'], ['ISP', 'E'], ...I.CHAIN.map(([a, b]) => [a, b])].map(([a, b]) => ({ id: a + '-' + b, a, b })),
      onNode: x => { s.look = x; player.show(); }, onLink: id => { s.down = s.down.includes(id) ? s.down.filter(x => x !== id) : [...s.down, id]; load(0); player.play(); }, onPacket: fig.choose, linkVerb: 'Cut' });
    const role = x => { if (!I.USED[s.design].includes(x)) return 'no BGP'; const of = I.DESIGN[s.design].filter(z => (z.clients || []).includes(x)).map(z => (z.a === x ? z.b : z.a)); return of.length ? `client of ${of.join()}` : I.DESIGN[s.design].some(z => (z.clients || []).length && (z.a === x || z.b === x)) ? 'reflector' : 'full mesh'; };
    const load = at => {
      const m = I.exits(s), scope = JSON.stringify([s.design, s.down]), STAG = 0.7;
      /* One slip per receiver, although each path is a message of its own. */
      let t0 = 0; const ev = m.ev.map(e => { const to = [...new Set(e.msgs.map(x => x.to))].map(d => ({ to: d, all: e.msgs.filter(x => x.to === d) })), dt = e.pkt ? (e.pkt.end === 'loop' ? 6 : 2.4) : e.msgs.length ? 2.1 + STAG * (to.length - 1) : 2, r = { ...e, to, a: t0, b: t0 + dt }; t0 += dt; return r; }), n = ev.length, T = t0;
      const lane = x => { const segs = []; ev.forEach((e, i) => { const b = e.state[x].best, text = b ? 'exit ' + b.exit : 'none', k = b ? 'done' : i === n - 1 || ev.slice(i).every(z => !z.state[x].best) && e.pkt ? 'gap' : 'wait', l = segs[segs.length - 1]; if (l && l.text === text && l.kind === k) l.b = e.b; else segs.push({ a: e.a, b: e.b, kind: k, text }); }); return { label: `${x} uses`, segs }; };
      const lanes = [lane('A'), lane('B'), { label: 'Packet', segs: ev.filter(e => e.pkt).map(e => ({ a: e.a, b: e.b, kind: { out: 'path', loop: 'loop', drop: 'gap' }[e.pkt.end], text: `${e.pkt.from}: ${{ out: 'out at ' + e.pkt.at, loop: 'loop', drop: 'dropped' }[e.pkt.end]}` })) }];
      const draw = (t, playing) => {
        let i = ev.findIndex(e => t < e.b - 1e-6); if (i < 0) i = n - 1; const e = ev[i], q = Math.max(0, t - e.a), v = { links: {}, nodes: {}, moving: [] };
        topo.links.forEach(l => (v.links[l.id] = { cut: s.down.includes(l.id), cost: l.a === 'ISP' ? '' : 10 }));
        IDS.forEach(x => (v.nodes[x] = { sel: s.look === x, badge: role(x), tone: e.state[x].best ? 'done' : '' })); v.nodes.ISP = { sel: s.look === 'ISP' };
        if (t < T) e.to.forEach((g, j) => { const u = (q - j * STAG) / 1.7, way = g.all[0].way || [g.all[0].from, g.to], k = way.length - 1; if (u < 0 || u >= 1) return; const z = Math.min(k - 1e-6, (0.12 + 0.76 * u) * k), h = Math.floor(z), ex = [...new Set(g.all.map(x => x.path?.exit).filter(Boolean))];
          v.moving.push({ kind: 'slip', key: g.all[0].ext ? 'x' + g.to : 'm' + g.all[0].i, from: way[h], to: way[h + 1], p: z - h, text: ex.length ? `Exit ${ex.join(', ')}, to ${g.to}` : 'UPDATE', short: ex.length ? `${ex.join()} to ${g.to}` : 'UPD' }); });
        if (e.pkt) { const h = e.pkt.hops, k = h.length - 1, u = Math.min(1, q / ((e.b - e.a) * 0.8)), out = e.pkt.end === 'out', loop = e.pkt.end === 'loop';
          if (out) for (let j = 0; j < k; j++) v.links[topo.links.find(l => (l.a === h[j] && l.b === h[j + 1]) || (l.b === h[j] && l.a === h[j + 1])).id].band = true;
          if (k && (out || u * k < k - 0.3)) { const j = Math.min(k - 1, Math.floor(u * k)); v.moving.push({ kind: 'dot', key: `d${e.pkt.n}.${j}`, from: h[j], to: h[j + 1], p: out && u >= 1 ? 0.6 : u * k - j }); }
          else v.moving.push(k ? { kind: 'dot', lost: true, from: h[k - 1], to: h[k], p: loop ? 0.5 : 0.75 } : { kind: 'dot', lost: true, from: h[0], to: h[0] === 'A' ? 'W' : 'E', p: 0.28 }); }
        topo.update(v); topo.links.forEach(l => topo.L && topo.L[l.id].g.setAttribute('aria-label', `${v.links[l.id].cut ? 'Restore' : 'Cut'} the link between ${l.a} and ${l.b}`)); fig.say(e.note, playing);

        const cost = (x, w) => m.net.igp[x].d[w], knows = x => [...new Set(e.state[x].paths.map(p => p.exit))], prev = ev[Math.max(0, i - 1)], ways = m.net.exits.filter(z => !z.cut).map(z => z.at);
        fig.table(Kit.table(['Router', 'Paths it has', 'Uses', 'Nearest exit'], IDS.map(x => { const b = e.state[x].best, near = m.near(x); return { sel: s.look === x, hot: JSON.stringify(e.state[x].paths) !== JSON.stringify(prev.state[x].paths), cells: [x, !m.net.R[x].bgp ? 'no BGP' : knows(x).map(w => `${w} (${cost(x, w)})`).join(', ') || 'none', b ? (near && b.exit !== near ? `${b.exit}, too far` : b.exit) : 'nothing', near ? `${near} (${cost(x, near)})` : 'none'] }; }))
          + `<p class="none">In brackets: the OSPF cost from that router to the exit. ${ways.length === 2 ? 'Both exits are up.' : ways.length ? `Only ${ways[0]} is up.` : 'No exit is up.'}</p>`);
        const L = s.look, told = ev.slice(0, i + 1).some(z => z.msgs.some(y => y.from === L)), show = L === 'ISP' ? Kit.cli('ISP', 'show ip bgp summary', [{ text: 'Neighbor        V           AS  Up/Down  State/PfxRcd' }, ...['ISP-W', 'ISP-E'].map((l, k) => ({ text: `${m.net.exits[k].me.padEnd(16)}4        65000  ${s.down.includes(l) ? '00:00:04 Idle' : '02:14:07        0'}` }))])
          : Kit.cli(L, `show ip bgp ${I.PREFIX.split('/')[0]}`, m.net.show(L, e.state, told).map(text => ({ text, hot: /, best$|not in table|not active/.test(text) })));
        let trace = ''; if (e.pkt) { const far = { 'A>B': '10.0.2.2', 'B>A': '10.0.2.1', 'A>W': '10.0.1.1', 'B>E': '10.0.3.2', 'W>ISP': '192.0.2.1', 'E>ISP': '192.0.2.5' }, h = e.pkt.hops, hops = h.slice(1).map((y, k) => far[h[k] + '>' + y]);
          trace = '\n\n' + Kit.cli(e.pkt.from, `traceroute ${I.TARGET}`, h.length === 1 ? [{ text: '  1  *  *  *' }] : [...hops.map((a, k) => ({ text: `${String(k + 1).padStart(3)} ${a}`, hot: e.pkt.end === 'loop' && k > 1 })), { text: e.pkt.end === 'loop' ? '    … and so on, to hop 30' : `${String(hops.length + 1).padStart(3)} ${I.TARGET}` }]); }
        fig.cli(show + trace);
        if (!playing) {
          const list = []; ev.slice(0, i + 1).forEach(x => { x.msgs.forEach(y => list.unshift({ key: y.ext ? 'x' + y.to : 'm' + y.i, text: y.ext ? 'UPDATE' : `UPDATE, exit ${y.path?.exit}`, sub: `${y.from} to ${y.to}` })); if (x.pkt) for (let j = 0; j < Math.min(6, x.pkt.hops.length - 1); j++) list.unshift({ key: `d${x.pkt.n}.${j}`, text: `Ping from ${x.pkt.from}’s host`, sub: `${x.pkt.hops[j]} to ${x.pkt.hops[j + 1]}` }); });
          fig.packets(list, k => { if (k[0] === 'x') return IbgpPackets.update(m.net, { ext: true, from: 'ISP', to: k.slice(1) }, scope); if (k[0] === 'm') return IbgpPackets.update(m.net, m.net.log[+k.slice(1)], scope); const [a, j] = k.slice(1).split('.').map(Number); return IbgpPackets.data(ev.find(x => x.pkt?.n === a).pkt, j); }, scope);
        }
      };
      const first = ev.find(e => e.pkt);
      player.load({ duration: T, stops: ev.map(e => e.a).concat(T), lanes, axis: ev.map((e, i) => ({ t: e.a, text: String(i + 1) })), draw }, at === 'packet' && first ? first.a + 2.2 : 0);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('packet');
  }
}
