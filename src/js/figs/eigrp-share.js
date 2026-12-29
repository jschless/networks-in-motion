/* Metric, feasibility and variance for three paths to one network */
{
  const { LINKS, PATHS, share, N } = Eigrp, fig = Kit.mount('eigrp-share', { wire: false, read: true });
  if (fig) {
    const { $, player } = fig, ST = 3, FLOW = 7, speed = b => (b === 1000 ? '1G' : b + 'M'), copy = () => JSON.parse(JSON.stringify(LINKS)), s = { links: copy(), variance: 2, link: 'R4-R5' };
    const links = [...PATHS.flatMap(k => [['R1', k], [k, 'R5']]), ['R5', 'N']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.12, y: 0.5 }, R2: { x: 0.46, y: 0.13, up: 1 }, R3: { x: 0.46, y: 0.5 }, R4: { x: 0.46, y: 0.85 }, R5: { x: 0.8, y: 0.5 } }, hosts: [{ id: 'N', x: 0.95, y: 0.5 }], links, onNode: x => { const id = links.find(l => l.id === 'R1-' + x)?.id; if (id) { s.link = id; controls(); player.show(); } }, onLink: id => { if (s.links[id]) { s.link = id; controls(); player.show(); } } });
    const controls = () => { const l = s.links[s.link], t = s.link.replace('-', '–'); $('who').textContent = `${t}, bandwidth in Mb/s`; $('dwho').textContent = `${t}, delay in tens of µs`; $('bw').value = l.bw; $('delay').value = l.delay; };
    const load = at => {
      const m = share(s.links, s.variance), T = 4 * ST + FLOW, by = k => m.rows.find(r => r.k === k);
      /* The next flow goes to the path that is furthest behind its share. */
      const sent = Object.fromEntries(PATHS.map(k => [k, 0])), flows = [...Array(20)].map((_, i) => { const k = [...m.on].sort((a, b) => sent[a] / by(a).part - sent[b] / by(b).part)[0]; sent[k]++; return { t: 4 * ST + i * 0.25, k }; });
      const NAMES = ['metric', 'nearest', 'feasible?', 'variance', 'traffic'], lanes = [{ label: 'Step', segs: NAMES.map((text, i) => ({ a: i * ST, b: i < 4 ? (i + 1) * ST : T, kind: 'wait', text })) }, ...PATHS.map(k => { const r = by(k), bad = !r.safe ? 2 : !r.near ? 3 : 5; return { label: 'via ' + k, segs: r.on ? [{ a: 0, b: (r.best ? 1 : 3) * ST, kind: 'done', text: 'known' }, { a: (r.best ? 1 : 3) * ST, b: T, kind: 'path', text: 'in use' }] : [{ a: 0, b: bad * ST, kind: 'done', text: 'known' }, { a: bad * ST, b: T, kind: r.safe ? 'done' : 'gap', text: r.safe ? 'backup' : 'refused' }] }; })];
      const draw = (p, playing) => {
        const i = Math.min(4, Math.floor(p / ST + 1e-6)), v = { links: {}, nodes: { R1: {}, R5: {} }, moving: [] }, live = r => (i >= 3 ? r.on : i >= 1 && r.best);
        links.forEach(l => { const x = s.links[l.id], k = PATHS.find(z => l.id.includes(z)); v.links[l.id] = { cost: x ? `${speed(x.bw)}, ${x.delay}` : '', short: x ? speed(x.bw) : '', sel: l.id === s.link, band: k ? live(by(k)) : i >= 1 }; });
        m.rows.forEach(r => (v.nodes[r.k] = { badge: i === 0 ? '' : i < 4 ? (r.best ? 'successor' : i >= 2 ? (r.safe ? 'feasible' : 'not feasible') : '') : r.on ? `${Math.round(r.part * 100)}%` : 'unused', tone: i >= 2 && r.safe ? 'done' : '' }));
        if (i === 4 && p < T - 1e-6) flows.forEach(f => { const q = (p - f.t) / 0.7, way = ['R1', f.k, 'R5', 'N'], h = Math.floor(q); if (q >= 0 && h < 3) v.moving.push({ kind: 'dot', from: way[h], to: way[h + 1], p: q - h }); });
        topo.update(v); fig.say(m.notes[i], playing);
        fig.table(Kit.table(['Path', 'Slowest', 'Delay', 'Metric'], m.rows.map(r => ({ hot: i === 0, cells: ['via ' + r.k, `${r.bw} Mb/s`, `${r.delay * 10} µs`, r.back ? 'none' : r.metric] })))
          + '<h4>Who may carry traffic</h4>' + Kit.table(['Path', 'Reports', 'Feasible', 'Share'], m.rows.map(r => ({ hot: (i === 2 && !r.safe) || (i === 3 && r.on) || (i === 4 && r.on), cells: ['via ' + r.k, r.back ? '∞' : r.rd, i < 2 ? '' : r.safe ? 'yes' : 'no', i < 3 ? '' : `${Math.round(r.part * 100)}%`] }))) + `<p class="none">Feasible distance ${m.fd}. Limit with variance ${m.variance}: ${m.limit}.</p>`);
        const show = m.rows.filter(live).sort((a, b) => a.metric - b.metric), gi = k => 'GigabitEthernet0/' + (PATHS.indexOf(k) + 1), nh = k => `10.0.1${k[1]}.${k[1]}`, know = m.rows.filter(r => !r.back).sort((a, b) => a.metric - b.metric);
        fig.cli(Kit.cli('R1', 'show ip eigrp topology all-links', [{ text: `P ${N}, ${m.rows.filter(r => r.safe && r.metric === m.fd).length} successors, FD is ${m.fd}` }, ...know.map(r => ({ text: `        via ${nh(r.k)} (${r.metric}/${r.rd}), ${gi(r.k)}` }))]) + '\n\n' + Kit.cli('R1', 'show ip route eigrp | begin 10.9.0.0', (show.length ? show : [by(m.best)]).map((r, k) => ({ hot: i === 3 && k > 0, text: `${k ? ' '.repeat(22) : 'D        10.9.0.0/24 '.padEnd(22)}[90/${r.metric}] via ${nh(r.k)}, 00:04:12, ${gi(r.k)}` }))));
      };
      player.load({ duration: T, stops: [0, 1, 2, 3, 4].map(i => i * ST).concat(T), lanes, axis: [0, 1, 2, 3, 4].map(i => ({ t: i * ST, text: String(i + 1) })), draw }, Math.min(at, T));
    };
    const edit = (k, v, lo, hi) => { const x = Math.max(lo, Math.min(hi, Math.round(v) || lo)); s.links[s.link][k] = x; controls(); load(0); player.play(); };
    fig.set((k, v) => { if (k === 'variance') { s.variance = +v; load(ST); player.play(); } });
    $('bw').onchange = () => edit('bw', +$('bw').value, 1, 1000); $('delay').onchange = () => edit('delay', +$('delay').value, 1, 1000);
    $('reset').onclick = () => { s.links = copy(); s.link = 'R4-R5'; controls(); load(0); player.play(); };
    controls(); load(ST * 4 + 2.6);
  }
}
