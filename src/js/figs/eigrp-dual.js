/* DUAL on five routers. Every change is played from the state the last one left behind. */
{
  const { BASE, PRESET, dual, path, used, verdict, topology, num } = Eigrp, fig = Kit.mount('eigrp-dual', { read: true });
  if (fig) {
    const { $, player } = fig, IDS = ['R1', 'R2', 'R3', 'R4', 'R5'], ST = 2, s = { log: PRESET.ask, look: 'R1', link: 'R1-R2' }; let end;
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.16, y: 0.5 }, R2: { x: 0.48, y: 0.14, up: 1 }, R3: { x: 0.48, y: 0.5, up: 1 }, R4: { x: 0.8, y: 0.5 }, R5: { x: 0.48, y: 0.84 } }, hosts: [{ id: 'N', x: 0.96, y: 0.5 }], links: BASE, onNode: x => { s.look = x; player.show(); }, onLink: id => { s.link = id; controls(); player.show(); }, onPacket: fig.choose });
    const controls = () => { const l = end.links[s.link]; $('who').textContent = `Delay of ${s.link.replace('-', '–')}`; $('delay').value = l.cost; $('cut').textContent = l.down ? 'Restore' : 'Cut'; };
    const load = at => {
      const m = dual(s.log), n = m.steps.length, T = n * ST; end = m.steps[n - 1].snap;
      const lanes = IDS.map(id => { const segs = []; m.steps.forEach((x, i) => { const r = x.snap.R[id], [kind, text] = r.o !== null ? ['work', 'active'] : r.s ? ['done', r.s === 'N' ? 'direct' : 'via ' + r.s] : ['gap', 'none'], l = segs[segs.length - 1]; if (l && l.text === text) l.b = (i + 1) * ST; else segs.push({ a: i * ST, b: (i + 1) * ST, kind, text }); }); return { label: id, segs }; });
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), step = m.steps[i], snap = step.snap, was = m.steps[Math.max(0, i - 1)].snap, r = snap.R[s.look], q = p >= T - 1e-6 ? 1 : Math.min(1, (p / ST - i) / 0.8), way = path(snap, s.look), v = { links: {}, nodes: {}, moving: [] };
        BASE.forEach(l => { const x = snap.links[l.id]; v.links[l.id] = { cost: x.cost, cut: x.down, sel: l.id === s.link, band: false }; }); way?.slice(1).forEach((x, k) => (v.links[topo.linkId(way[k], x)].band = true));
        IDS.forEach(id => { const x = snap.R[id]; v.nodes[id] = { sel: id === s.look, tone: x.o !== null ? 'told' : '', badge: x.o !== null ? 'active' : x.D === Infinity ? 'no route' : 'distance ' + x.D }; });
        step.msgs.forEach(x => v.moving.push({ kind: 'slip', key: 'm' + x.n, from: x.from, to: x.to, p: 0.24 + 0.5 * q, text: EigrpPackets.label(x), short: EigrpPackets.label(x).replace(/^(.)\w+( .*)?$/, '$1$2') }));
        topo.update(v); fig.say(step.note, playing);
        const old = was.R[s.look], moved = f => i > 0 && f(r) !== f(old);
        fig.table(Kit.table([s.look, 'Now'], [{ hot: moved(x => x.o === null), cells: ['State', r.o !== null ? 'active' : 'passive'] }, { hot: moved(x => x.D), cells: ['Distance to N', num(r.D)] }, { hot: moved(x => x.FD), cells: ['Feasible distance', num(r.FD)] }])
          + `<h4>What ${s.look} knows</h4>` + Kit.table(['Neighbor', 'Reports', 'Total', 'Verdict'], Object.keys(r.n).map(k => { const x = r.n[k], w = verdict(r, k); return { hot: i > 0 && w !== verdict(old, k), cells: [k === 'N' ? 'N, direct' : k, x.rd === Infinity ? '∞' : x.rd, x.total === Infinity ? '∞' : x.total, k === 'N' && w === 'successor' ? 'connected' : w] }; })));
        fig.cli(Kit.cli(s.look, 'show ip eigrp topology all-links', topology(r)));
        if (!playing) {
          const list = m.steps.slice(0, i + 1).flatMap(x => x.msgs).reverse().flatMap(x => [{ key: 'm' + x.n, x, text: EigrpPackets.label(x), sub: `${x.from} to ${x.to}` }, ...(step.msgs.includes(x) ? [] : [{ key: 'a' + x.n, x, text: 'Ack', sub: `${x.to} to ${x.from}` }])]).slice(0, 14), all = m.steps.flatMap(x => x.msgs);
          const hellos = Object.keys(r.n).filter(k => k !== 'N' && r.n[k].up).map(k => ({ key: 'h' + k, text: 'Hello', sub: `${k} to ${s.look}` }));
          fig.packets([...list, ...hellos], k => (k[0] === 'h' ? EigrpPackets.hello(k.slice(1), s.look) : EigrpPackets[k[0] === 'm' ? 'msg' : 'ack'](all.find(x => x.n === +k.slice(1)))), JSON.stringify(s.log) + s.look, list.find(z => z.x.from === s.look && z.key[0] === 'm')?.key);
        }
      };
      player.load({ duration: T, stops: m.steps.map((x, i) => i * ST).concat(T), lanes, axis: m.steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at); controls();
    };
    const change = c => { s.log = [...s.log, c].slice(-40); $('set').querySelectorAll('input[type=radio]').forEach(e => (e.checked = false)); load(0); player.play(); };
    fig.set((k, v) => { if (k !== 'try') return; s.log = PRESET[v]; s.link = s.log[s.log.length - 1].id; load(0); player.play(); });
    const price = d => { const c = Math.max(1, Math.min(200, Math.round(d) || 1)); if (c !== end.links[s.link].cost) change({ id: s.link, cost: c }); else controls(); };
    $('delay').onchange = () => price(+$('delay').value); $('less').onclick = () => price(end.links[s.link].cost - 10); $('more').onclick = () => price(end.links[s.link].cost + 10);
    $('cut').onclick = () => change(end.links[s.link].down ? { id: s.link, up: true } : { id: s.link, cut: true });
    $('reset').onclick = () => { s.log = []; s.link = 'R1-R2'; $('set').querySelectorAll('input[type=radio]').forEach(e => (e.checked = false)); load(0); };
    load(ST * 1.5);
  }
}
