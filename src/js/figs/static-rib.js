/* Several sources offer one prefix. One gets into the table. */
{
  const { PREFIX, ORDER, SRC, VENDOR, rib } = Statics, { Topology, esc } = Kit, fig = Kit.mount('static-rib', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, ST = 2, s = { vendor: 'ios', on: new Set(['static', 'ospf', 'eigrp', 'ebgp']), dist: { ios: {}, junos: {}, eos: {} }, tune: 'static' };
    const NODE = { R2: 'static', R3: 'ospf', R4: 'eigrp', R5: 'ebgp' }, SHOW = ['connected', 'static', 'ospf', 'eigrp', 'ebgp'], MSG = { ospf: ['OSPF Update', 'LSU'], eigrp: ['EIGRP Update', 'EIGRP'], ebgp: ['BGP Update', 'BGP'] };
    const topo = new Topology($('stage'), { nodes: { R1: { x: 0.12, y: 0.5 }, R2: { x: 0.52, y: 0.17, up: 1 }, R3: { x: 0.52, y: 0.41, up: 1 }, R4: { x: 0.52, y: 0.6 }, R5: { x: 0.52, y: 0.84 } }, hosts: [{ id: 'N', x: 0.92, y: 0.5 }],
      links: [...['R2', 'R3', 'R4', 'R5'].flatMap(r => [{ id: 'R1-' + r, a: 'R1', b: r }, { id: r + '-N', a: r, b: 'N' }]), { id: 'R1-N', a: 'R1', b: 'N' }], onNode: x => { if (NODE[x]) { s.tune = NODE[x]; label(); player.show(); } } });
    const has = k => VENDOR[s.vendor].dist[k] !== undefined, dist = k => s.dist[s.vendor][k] ?? VENDOR[s.vendor].dist[k];
    const label = () => { $('who').textContent = `${SRC[s.tune].name} ${VENDOR[s.vendor].word}`; $('val').value = has(s.tune) ? dist(s.tune) : ''; for (const k of ['val', 'less', 'more']) $(k).disabled = !has(s.tune);
      for (const k of SHOW) { const b = $('on-' + k); b.setAttribute('aria-pressed', has(k) && s.on.has(k)); b.disabled = !has(k); } };
    const port = (k, v) => { const n = k === 'connected' ? 6 : SRC[k].n; return v === 'ios' ? 'GigabitEthernet0/' + n : v === 'eos' ? 'Ethernet' + n : `ge-0/0/${n}.0`; };
    /* What each platform prints for the prefix. IOS and EOS keep only the winner. Junos keeps every candidate. */
    const cli = (m, e, hot) => {
      const v = s.vendor, b = e.best, d = m.dist;
      if (v === 'junos') {
        const list = [...e.offered].sort((x, y) => (y === b) - (x === b) || d[x] - d[y]), JN = { connected: 'Direct', static: 'Static', ospf: 'OSPF', ebgp: 'BGP' };
        const out = list.flatMap((k, i) => [{ hot: hot && k === b, text: `${(i ? '' : PREFIX).padEnd(19)}${k === b ? '*' : ' '}[${JN[k]}/${d[k]}] 00:00:12${k === 'ospf' ? ', metric 20' : k === 'ebgp' ? ', localpref 100' : ''}` }, ...(k === 'ebgp' ? [{ text: ' '.repeat(22) + 'AS path: 65005 I' }] : []), { text: ' '.repeat(20) + (k === 'connected' ? `>  via ${port(k, v)}` : `>  to ${SRC[k].via} via ${port(k, v)}`) }]);
        return Kit.cli('R1', `run show route ${PREFIX}`, e.tie.length && !b ? [{ text: '(this tie isn’t modeled)' }] : out.length ? out : [{ text: '(no output)' }]);
      }
      const line = k => (v === 'ios' ? (k === 'connected' ? `C        ${PREFIX} is directly connected, ${port(k, v)}` : `${SRC[k].code}        ${PREFIX} [${d[k]}/${SRC[k].metric}] via ${SRC[k].via}${k === 'static' ? '' : ', 00:00:12'}${k === 'ospf' || k === 'eigrp' ? ', ' + port(k, v) : ''}`)
        : k === 'connected' ? ` C        ${PREFIX}\n           directly connected, ${port(k, v)}` : ` ${k === 'ebgp' ? 'B E' : SRC[k].code.padEnd(3)}      ${PREFIX} [${d[k]}/${SRC[k].metric}]\n           via ${SRC[k].via}, ${port(k, v)}`);
      let out = Kit.cli('R1', v === 'ios' ? `show ip route | include ${PREFIX}` : `show ip route ${PREFIX}`, e.tie.length && !b ? [{ text: '(this tie isn’t modeled)' }] : b ? [{ hot, text: line(b) }] : [{ text: '(no output)' }]);
      if (v === 'ios' && e.offered.includes('ebgp')) out += '\n\n' + Kit.cli('R1', 'show ip bgp | begin Network', [{ text: '     Network          Next Hop            Metric LocPrf Weight Path' }, { text: ` ${b === 'ebgp' ? '*>' : 'r>'}  ${PREFIX}     10.0.15.5                0             0 65005 i` }, ...(b === 'ebgp' ? [] : [{ text: '     (r means RIB-failure: BGP offered the route and the table refused it)' }])]);
      return out;
    };
    const load = at => {
      const m = rib({ vendor: s.vendor, on: [...s.on], dist: s.dist[s.vendor] }), n = m.ev.length, T = n * ST, w = m.V.word, end = m.ev[n - 1].kind === 'lost' ? (n - 1) * ST - 0.01 : T;
      const lanes = SHOW.filter(k => has(k)).map(k => { const segs = []; m.ev.forEach((e, i) => { const x = e.best === k ? 'path' : e.offered.includes(k) ? 'wait' : e.kind === 'lost' && e.src === k ? 'gap' : null, l = segs[segs.length - 1]; if (!x) return; if (l && l.kind === x && l.b === i * ST) l.b += ST; else segs.push({ a: i * ST, b: (i + 1) * ST, kind: x, text: { path: 'in use', wait: 'waits', gap: 'gone' }[x] }); }); return { label: { connected: 'Conn.' }[k] || SRC[k].name, segs }; });
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST)), q = playing ? Math.min(1, (p - i * ST) / ST / 0.55) : 1, e = m.ev[i], was = i ? m.ev[i - 1] : { best: null, tie: [], offered: [], kind: '', src: null }, now = q < 1 && e.kind === 'offer' ? was : e, v = { links: {}, nodes: {}, moving: [] };
        for (const r of Object.keys(NODE)) { const k = NODE[r], on = has(k) && s.on.has(k), gone = e.kind === 'lost' && e.src === k; v.links[`R1-${r}`] = { cost: on ? `${w === 'preference' ? 'pref' : 'AD'} ${m.dist[k]}` : '', short: on ? String(m.dist[k]) : '', band: now.best === k, cut: gone && k === 'static' }; v.links[`${r}-N`] = { band: now.best === k };
          v.nodes[r] = { sel: s.tune === k, tone: now.best === k ? 'done' : '', badge: !has(k) ? `no ${SRC[k].name}` : { 'in use': `${SRC[k].name}, in use`, waits: `${SRC[k].name}, waits`, tie: `${SRC[k].name}, tie`, gone: 'gone', off: 'off', 'not yet': SRC[k].name }[m.state(k, now)] }; }
        v.links['R1-N'] = { cost: s.on.has('connected') ? 'connected, 0' : '', short: s.on.has('connected') ? '0' : '', band: now.best === 'connected', cut: e.kind === 'lost' && e.src === 'connected' };
        if (e.kind === 'offer' && q < 1 && MSG[e.src]) v.moving.push({ kind: 'slip', from: SRC[e.src].node, to: 'R1', p: 0.1 + q * 0.75, text: MSG[e.src][0], short: MSG[e.src][1] });
        topo.update(v); fig.say(e.note, playing);
        fig.table(`<h4>Who offers ${PREFIX}</h4>` + Kit.table(['Source', w === 'preference' ? 'Preference' : 'Distance', 'Metric', 'Route'], SHOW.map(k => ({ sel: s.tune === k, hot: now === e && e.src === k && now.kind !== 'none', cells: [SRC[k].name, has(k) ? m.dist[k] : '–', has(k) && k !== 'connected' && k !== 'static' ? (s.vendor === 'junos' && k === 'ebgp' ? '–' : SRC[k].metric) : '–', m.state(k, now)] }))));
        fig.cli(cli(m, now, now === e && e.best !== e.was));
      };
      player.load({ duration: T, stops: m.ev.map((x, i) => i * ST).concat(T), lanes, axis: m.ev.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? Math.max(0, end - ST / 2) : 0);
    };
    const again = () => { label(); load('end'); };
    fig.set((k, v) => { if (k === 'vendor') { s.vendor = v; if (!has(s.tune)) s.tune = 'static'; label(); load(0); player.play(); } });
    for (const k of SHOW) $('on-' + k).onclick = () => { s.on.has(k) ? s.on.delete(k) : s.on.add(k); if (k !== 'connected') s.tune = k; again(); };
    const put = n => { s.dist[s.vendor][s.tune] = Math.max(1, Math.min(254, Math.round(n) || 1)); again(); };
    $('val').onchange = () => put(+$('val').value); $('less').onclick = () => put(dist(s.tune) - 10); $('more').onclick = () => put(dist(s.tune) + 10);
    $('reset').onclick = () => { s.dist[s.vendor] = {}; again(); };
    again();
  }
}
