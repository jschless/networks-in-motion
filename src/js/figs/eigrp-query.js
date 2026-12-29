/* How far a query travels, and what one silent router costs */
{
  const { HUB, reach, path, topology, clock, num } = Eigrp, fig = Kit.mount('eigrp-query', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2.2, s = { shield: 'none', silent: 'X' }, LANES = ['HQ1', 'HQ2', 'S1', 'S2', 'X']; let look = 'HQ1';
    const topo = new Kit.Topology($('stage'), { nodes: { DC: { x: 0.22, y: 0.5 }, HQ1: { x: 0.46, y: 0.3, up: 1 }, HQ2: { x: 0.46, y: 0.8 }, S1: { x: 0.73, y: 0.14 }, S2: { x: 0.68, y: 0.56 }, X: { x: 0.92, y: 0.56 } }, hosts: [{ id: 'N', x: 0.05, y: 0.5 }], links: HUB.links, onNode: x => { look = x; player.show(); }, onPacket: fig.choose });
    const load = at => {
      const m = reach(s), n = m.steps.length, T = n * ST, stub = s.shield === 'stub';
      const lanes = LANES.map(id => { const segs = []; m.steps.forEach((x, i) => { const r = x.snap.R[id], [kind, text] = r.o !== null ? ['work', 'active'] : r.s ? ['done', 'via ' + r.s] : ['gap', 'none'], l = segs[segs.length - 1]; if (l && l.text === text) l.b = (i + 1) * ST; else segs.push({ a: i * ST, b: (i + 1) * ST, kind, text }); }); if (s.shield === 'summary' && id !== 'HQ1' && id !== 'HQ2') segs.forEach(x => Object.assign(x, { kind: 'done', text: 'summary only' })); return { label: id, segs }; });
      const since = m.steps.findIndex(x => x.snap.R.HQ1.o !== null);
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), step = m.steps[i], snap = step.snap, was = m.steps[Math.max(0, i - 1)].snap, r = snap.R[look], q = p >= T - 1e-6 ? 1 : Math.min(1, (p / ST - i) / 0.8), way = path(snap, 'HQ1'), v = { links: {}, nodes: {}, moving: [] }, past = m.steps.slice(0, i + 1), sent = past.flatMap(x => x.msgs), acts = past.flatMap(x => x.acts);
        HUB.links.forEach(l => { const x = snap.links[l.id]; v.links[l.id] = { cost: x.reset ? 'reset' : x.cost, cut: x.down, band: false }; }); way?.slice(1).forEach((x, k) => (v.links[topo.linkId(way[k], x)].band = true));
        HUB.nodes.forEach(id => { const x = snap.R[id]; v.nodes[id] = { sel: id === look, tone: x.o !== null ? 'told' : '', badge: id === s.silent ? 'silent' : x.o !== null ? 'active' : stub && ['S1', 'S2', 'X'].includes(id) ? 'stub' : id === 'HQ1' && !x.s ? 'no route' : '' }; });
        step.msgs.forEach(x => v.moving.push({ kind: 'slip', key: 'm' + x.n, from: x.from, to: x.to, p: 0.24 + 0.52 * q, text: EigrpPackets.label(x), short: EigrpPackets.label(x).replace('SIA-Query', 'SIA-Q').replace('SIA-Reply', 'SIA-R').replace(/^(Update|Reply|Query)/, x2 => x2[0]) }));
        topo.update(v); fig.say(step.note, playing);

        const state = (R, k) => { const x = R.R[look].n[k], a = R.R[look].o !== null, asked = sent.some(z => z.type === 'query' && z.from === look && z.to === k), ans = sent.some(z => z.type === 'reply' && z.from === k && z.to === look && z.at - m.steps[0].t <= 1e9) && !x.wait;
          if (!x.up) return R.links[x.link].reset ? 'reset, stuck in active' : 'down'; if (x.wait) return x.pend ? 'SIA-Query sent' : x.sia ? 'alive, still waiting' : 'asked, waiting'; if (asked && ans) return `replied ${x.rd === Infinity ? '∞' : x.rd}`; if (stub && ['S1', 'S2', 'X'].includes(k) && ['HQ1', 'S2'].includes(look) && i > 0) return a || look === 'HQ1' ? 'stub, never asked' : 'stub'; return x.rd === Infinity ? 'no route' : `reports ${x.rd}`; };
        const HQ = snap.R.HQ1, h0 = was.R.HQ1, waited = step.t < 1 ? clock(step.t) : `${Math.round(step.t)} s`;
        fig.table(Kit.table([`${look}’s neighbor`, 'State'], Object.keys(r.n).filter(k => k !== 'N').map(k => ({ hot: i > 0 && state(snap, k) !== state(was, k), cells: [k, state(snap, k)] })))
          + '<h4>What it costs</h4>' + Kit.table(['', 'So far'], [{ hot: (HQ.o === null) !== (h0.o === null), cells: ['HQ1’s route to N', HQ.o !== null ? 'none, active' : `via ${HQ.s}, distance ${HQ.D}`] }, { cells: ['Time without it', i < since ? '0' : i >= m.back ? (m.out < 1 ? clock(m.out) : `${Math.round(m.out)} s`) : waited] }, { cells: ['Routers queried', String(new Set(sent.filter(x => x.type === 'query').map(x => x.to)).size)] }, { hot: step.acts.some(a => a.what === 'stuck'), cells: ['Neighbors lost', acts.filter(a => a.what === 'stuck').map(a => a.with).join(', ') || 'none'] }]));

        const logs = acts.filter(a => a.what === 'stuck' && a.node === look).flatMap(a => [`%DUAL-3-SIA: Route ${Eigrp.N} stuck-in-active state in EIGRP-IPv4 100. Cleaning up`, `%DUAL-5-NBRCHANGE: EIGRP-IPv4 100: Neighbor ${Eigrp.addr(a.with, look)} (${Eigrp.port(r, a.with)}) is down: stuck in active`]);
        const out = topology(r, step.t); if (s.shield === 'summary' && ['S1', 'S2'].includes(look)) out.splice(1, 9, { text: 'P 10.0.0.0/8, 1 successors, FD is 7680' }, { text: `        via ${Eigrp.addr('HQ1', look)} (7680/5120), GigabitEthernet0/1` });
        if (s.shield === 'summary' && look === 'X') out.splice(1, 9, { text: 'P 10.0.0.0/8, 1 successors, FD is 10240' }, { text: `        via ${Eigrp.addr('S2', 'X')} (10240/7680), GigabitEthernet0/1` });
        fig.cli(Kit.cli(look, 'show ip eigrp topology all-links', out) + (logs.length ? `\n\n<b>Log of ${look}</b>\n` + logs.map((t, k) => (k ? Kit.esc(t) : `<mark>${Kit.esc(t)}</mark>`)).join('\n') : ''));
        if (!playing) {
          const list = [...sent].reverse().flatMap(x => [{ key: 'm' + x.n, x, text: EigrpPackets.label(x), sub: `${x.from} to ${x.to}` }, ...(step.msgs.includes(x) ? [] : [{ key: 'a' + x.n, x, text: 'Ack', sub: `${x.to} to ${x.from}` }])]).slice(0, 14);
          const hellos = Object.keys(r.n).filter(k => k !== 'N' && r.n[k].up).map(k => ({ key: 'h' + k, text: 'Hello', sub: `${k} to ${look}${stub && ['S1', 'S2', 'X'].includes(k) ? ', stub' : ''}` }));
          fig.packets([...list, ...hellos], k => (k[0] === 'h' ? EigrpPackets.hello(k.slice(1), look, { stub: stub && ['S1', 'S2', 'X'].includes(k.slice(1)) }) : EigrpPackets[k[0] === 'm' ? 'msg' : 'ack'](sent.find(x => x.n === +k.slice(1)))), s.shield + s.silent + look, i ? undefined : hellos.find(h => h.sub.includes('stub'))?.key);
        }
      };
      let last = ''; const axis = m.steps.map((x, i) => { const text = i ? clock(x.t) : 'before', same = text === last || x.end; last = text; return { t: i * ST, text, same }; }).filter(x => !x.same);
      player.load({ duration: T, stops: m.steps.map((x, i) => i * ST).concat(T), lanes, axis, draw }, Math.min(at, T));
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(ST * 3.5);
  }
}
