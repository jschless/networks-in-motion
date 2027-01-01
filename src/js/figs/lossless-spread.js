/* Pause frames walk through a small fabric */
{
  const M = Lossless, { SW, AT } = M, fig = Kit.mount('lossless-spread', { read: true });
  if (fig) {
    const { $, player } = fig, s = { what: 'slow', fix: 'none', look: 'S1' }, SL = 0.45, T = M.SLOTS * SL;
    const pairs = [['L1', 'S1'], ['L2', 'S1'], ['L3', 'S1'], ['L4', 'S1'], ['L1', 'S2'], ['L2', 'S2'], ['L3', 'S2'], ['L4', 'S2'], ['A', 'L1'], ['E', 'L1'], ['B', 'L2'], ['C', 'L3'], ['D', 'L4']], links = pairs.map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { S1: { x: 0.36, y: 0.13, sw: 1, up: 1 }, S2: { x: 0.74, y: 0.13, sw: 1, up: 1 }, L1: { x: 0.14, y: 0.58, sw: 1 }, L2: { x: 0.39, y: 0.58, sw: 1 }, L3: { x: 0.64, y: 0.58, sw: 1 }, L4: { x: 0.88, y: 0.58, sw: 1 } }, hosts: [{ id: 'A', x: 0.06, y: 0.9 }, { id: 'E', x: 0.24, y: 0.9 }, { id: 'B', x: 0.39, y: 0.9 }, { id: 'C', x: 0.64, y: 0.9 }, { id: 'D', x: 0.88, y: 0.9 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    /* How many frames wait in each switch, beside it, where no link passes. */
    const count = held => { if (!topo.svg || !topo.w) return; let g = topo.svg.querySelector('.lossless-held'); if (!g) { g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.setAttribute('class', 'lossless-held'); topo.svg.append(g); }
      g.innerHTML = SW.map(x => { const p = topo.pos(x), n = held(x); return n ? `<text x="${p.x + topo.r + (x === s.look ? 14 : 9)}" y="${p.y + 5}" style="font-weight:700;text-anchor:start">${topo.w < 480 ? n : `holds ${n}`}</text>` : ''; }).join(''); };
    new ResizeObserver(() => requestAnimationFrame(() => now && count(now))).observe($('stage')); let now = null;
    const load = at => {
      const m = M.spread(s), runs = f => { const o = []; for (let t = 0; t < m.END; t++) { const ok = m.arrived(f, t + 1, 7) > 0 || t < 8, l = o[o.length - 1], kind = ok ? 'done' : 'gap'; if (l && l.kind === kind) l.b = (t + 1) * SL; else o.push({ a: t * SL, b: (t + 1) * SL, kind, text: ok ? 'arrives' : 'nothing arrives' }); } return o; };
      const pz = []; for (let t = 0; t < m.END; t++) { const on = Object.keys(m.snaps[t].blocked).length, l = pz[pz.length - 1]; if (on && l && l.b > t * SL - 0.01 && l.n === on) l.b = (t + 1) * SL; else if (on) pz.push({ a: t * SL, b: (t + 1) * SL, kind: 'wait', n: on, text: `${on}` }); }
      const lanes = [{ label: 'A to C', segs: runs('A') }, { label: 'B to C', segs: runs('B') }, { label: 'E to D', segs: runs('E') }, { label: 'Pauses', segs: pz }];
      const draw = (q, playing) => {
        const u = Math.min(m.END, q / SL), t = Math.min(m.END, Math.floor(u + 1e-6)), f = Math.max(0, Math.min(1, u - t)), S = m.snaps[t], v = { links: {}, nodes: {}, moving: [] };
        links.forEach(l => (v.links[l.id] = {})); if (m.loop && t >= m.FAIL) v.links['L3-S1'].cut = true;
        for (const key of Object.keys(S.blocked)) { const [a, b] = key.split('>'), e = v.links[id(a, b)]; (e.block ||= []).includes(a) || e.block.push(a); }
        const held = x => Object.entries(S.held).reduce((n, [k, h]) => n + (k.split('>')[1] === x ? h : 0), 0), hot = x => m.ev.some(e => e.from === x && e.kind === 'pause' && e.t <= t && Object.keys(S.told).some(k => S.told[k] && k.split('>')[1] === x));
        SW.forEach(x => (v.nodes[x] = { sel: s.look === x, tone: hot(x) ? 'told' : '' }));
        if (t < m.END) S.moves.forEach(x => v.moving.push({ kind: 'dot', key: `d${x.flow}`, from: x.a, to: x.b, p: 0.18 + 0.64 * f }));
        /* A pause frame is drawn for three slots so that it can be read. It acts one slot after it is sent. */
        m.ev.forEach((e, i) => { const k = (u - e.t) / 3; if ((e.kind === 'pause' || e.kind === 'go') && k >= 0 && k < 1) v.moving.push({ kind: 'slip', key: 'e' + i, from: e.from, to: e.to, p: 0.3 + 0.4 * k, text: e.kind === 'pause' ? 'Pause' : 'Go', short: e.kind === 'pause' ? 'P' : 'Go', hollow: e.kind === 'go' }); });
        topo.update(v); now = held; count(held); fig.say(M.noteAt(m.notes, t), playing);
        const late = x => m.arrived(x, t, 7) === 0 && t > 8;
        fig.table(Kit.table(['Traffic', 'Arrived', 'Now'], m.flows.map(x => ({ hot: late(x.id), cells: [`${x.id} to ${x.to}`, m.arrived(x.id, t), late(x.id) ? 'nothing arrives' : 'flows'] })))
          + '<h4>Who pauses whom</h4>' + (Object.keys(S.blocked).length ? Kit.table(['Full', 'Has paused'], ['C', 'L3', 'L4', 'S1', 'S2', 'L1', 'L2'].map(b => [b, [...new Set(Object.keys(S.blocked).filter(k => k.split('>')[1] === b).map(k => k.split('>')[0]))]]).filter(x => x[1].length).map(([b, who]) => ({ hot: m.ev.some(e => e.kind === 'pause' && e.from === b && e.t <= t && t - e.t < 5), cells: [b, who.join(', ')] }))) : '<p class="none">Nobody is paused.</p>')
          + `<p class="none">Frames dropped: ${m.lost.filter(x => x.t <= t).length}</p>`);
        const x = s.look, near = links.filter(l => l.a === x || l.b === x).map(l => (l.a === x ? l.b : l.a)), cnt = (from, to) => m.ev.filter(e => (e.kind === 'pause' || e.kind === 'go') && e.from === from && e.to === to && e.t <= t).length, L = '============================================================';
        const acts = m.ev.filter(e => e.kind === 'dog' && e.at === x && e.t <= t), port = b => near.indexOf(b) + 1;
        fig.cli(Kit.cli(x, 'show interface priority-flow-control', [{ text: L }, { text: 'Port               Mode Oper(VL bmap)  RxPPP      TxPPP' }, { text: L }, ...near.map((b, i) => ({ hot: !!(S.blocked[`${x}>${b}>0`] || S.blocked[`${x}>${b}>1`]), text: `Ethernet1/${i + 1}        On   On  (${s.fix === 'class' ? '18' : '8'})${s.fix === 'class' ? '      ' : '       '} ${String(cnt(b, x)).padEnd(10)} ${String(cnt(x, b)).padEnd(6)} to ${b}` }))])
          + (s.fix === 'dog' ? `\n\n<b>Watchdog on ${x}</b>\n${acts.length ? acts.map(e => `<mark>Ethernet1/${port(e.to)}, priority 3: queue stuck, ${e.n} frames flushed${S.dog.includes(`${e.at}>${e.to}>0`) ? ', still dropping' : ', restored'}</mark>`).join('\n') : 'no queue stuck'}` : ''));
        if (!playing) {
          const seen = m.ev.map((e, i) => ({ e, i })).filter(z => (z.e.kind === 'pause' || z.e.kind === 'go') && z.e.t <= t).slice(-8).reverse();
          const data = m.flows.map(x => ({ key: 'd' + x.id, text: 'Data', sub: `${x.id} to ${x.to}` }));
          fig.packets([...seen.map(z => ({ key: 'e' + z.i, text: z.e.kind === 'pause' ? 'PFC pause' : 'PFC resume', sub: `${z.e.from} to ${z.e.to}` })), ...data], k => (k[0] === 'e' ? LosslessPackets.pause(m.ev[+k.slice(1)]) : LosslessPackets.cut(LosslessPackets.flow(k[1], m.flows.find(x => x.id === k[1]).to, s.fix === 'class' && k[1] === 'E'))), s.what + s.fix);
        }
      };
      player.load({ duration: T, stops: [...new Set(m.notes.map(n => n.t * SL))].concat(T), lanes, axis: [0, 20, 40, 60, 80, 100, 120].map(v => ({ t: v * SL, text: String(v) })), draw }, at * SL);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(44.5);
  }
}
