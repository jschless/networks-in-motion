/* One packet along a label switched path, hop by hop, and what traceroute sees of it */
{
  const { trip, entry, lib, addr, LO, HOST, PORT, N } = Mpls, fig = Kit.mount('mpls-path', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { send: 'ping', last: 'imp', ttl: 'copy', mtu: '1500', look: 'P1' };
    const links = [['A', 'PE1'], ['PE1', 'P1'], ['P1', 'P2'], ['P2', 'PE2'], ['PE2', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b })), id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const topo = new Kit.Topology($('stage'), { nodes: { PE1: { x: 0.24, y: 0.7 }, P1: { x: 0.37, y: 0.36, up: 1 }, P2: { x: 0.63, y: 0.36, up: 1 }, PE2: { x: 0.76, y: 0.7 } }, hosts: [{ id: 'A', x: 0.05, y: 0.7 }, { id: 'B', x: 0.95, y: 0.7 }], links, zones: [{ id: 'core', x0: 0.29, x1: 0.71, label: 'No BGP in the core' }], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const tag = p => (p.labels.length ? String(p.labels[0].label) : 'IP'), KIND = { ping: 'Ping', reply: 'Reply', probe: 'Probe', exceeded: 'Time exceeded', port: 'Port unreachable', frag: 'Fragmentation needed' };
    const load = at => {
      const m = trip(s), trace = s.send === 'trace', last = m.steps.length - 1; let T = 0;
      for (const x of m.steps) { x.a = T; x.d = Math.max(1.7, 0.7 * x.hops.length); T += x.d; }
      const begins = x => ['A', 'B'].includes(x.hops[0].from) || x.hops[0].op === 'error' || ['exceeded', 'frag'].includes(x.hops[0].pkt.kind);
      const lane = [], way = []; m.steps.forEach(x => { x.hops.forEach((h, j) => { const a = x.a + (x.d * j) / x.hops.length, b = x.a + (x.d * (j + 1)) / x.hops.length, l = h.pkt.labels.length; lane.push({ a, b, kind: l ? 'path' : 'done', text: tag(h.pkt) }); }); const back = x.hops[0].from === 'B' || !['ping', 'probe'].includes(x.hops[0].pkt.kind), text = { ping: 'out', probe: 'probe', reply: 'reply' }[x.hops[0].pkt.kind] || 'answer', w = way[way.length - 1]; if (w && w.text === text && !begins(x)) w.b = x.a + x.d; else way.push({ a: x.a, b: x.a + x.d, kind: 'done', text }); });
      const draw = (t, playing) => {
        let i = m.steps.findIndex(x => t < x.a + x.d - 1e-6); const end = i < 0; if (end) i = last;
        const x = m.steps[i], q = end ? 1 : Math.max(0, Math.min(1, (t - x.a) / x.d)), n = x.hops.length, j = Math.min(n - 1, Math.floor(q * n + 1e-6)), u = end ? 1 : Math.max(0, Math.min(1, (q * n - j) / 0.85)), h = x.hops[j];
        let k = i; while (k > 0 && !begins(m.steps[k])) k--;
        const gone = [...m.steps.slice(k, i).flatMap(y => y.hops), ...x.hops.slice(0, j + 1)], v = { links: {}, nodes: {}, moving: [], zones: [] };
        for (const l of links) v.links[l.id] = {};
        const ACT = { push: g => 'push ' + tag(g.pkt), swap: g => 'swap to ' + tag(g.pkt), pop: () => 'pop', null: () => 'remove 0', ip: () => 'IP lookup', error: () => 'TTL expired' };
        for (const r of Object.keys(PORT)) if (r !== 'P3') v.nodes[r] = { sel: s.look === r };
        for (const g of gone) { v.links[id(g.from, g.to)] = { band: true, cost: tag(g.pkt) }; if (N[g.from] && ACT[g.op]) v.nodes[g.from] = { ...v.nodes[g.from], badge: g.from === x.hops[0].from && g.pkt.kind === 'exceeded' ? 'TTL expired' : ACT[g.op](g), tone: 'done' }; }
        const dead = x.dead, dies = trace && h.pkt.kind === 'probe' && u >= 1 && j === n - 1 && N[h.to];
        if (dead && u >= 1) { v.nodes[dead.at] = { ...v.nodes[dead.at], badge: 'too big' }; v.moving.push({ kind: 'dot', lost: true, from: dead.at, to: dead.to, p: 0.32 }); }
        if (dies) v.nodes[h.to] = { ...v.nodes[h.to], badge: 'TTL expired', tone: '' };
        if (!(dead && u >= 1)) v.moving.push({ kind: 'dot', key: `${i}.${j}`, from: h.from, to: h.to, p: 0.2 + 0.58 * u });
        topo.update(v); fig.say(x.note, playing);

        const flat = m.steps.flatMap((y, a) => y.hops.map((g, b) => ({ g, a, b }))), here = flat.findIndex(o => o.a === i && o.b === j), prev = !begins(x) || j > 0 ? flat[here - 1]?.g : null, L = h.pkt.labels[0], P = prev?.pkt.labels[0], ch = (a, b) => !!prev && a !== b;
        const shown = m.rows.filter((r, a) => m.steps.some((y, b) => y.row === a && (b < i || (b === i && u >= 1 && j === n - 1))));
        const lb = l => (l === 3 ? '3, implicit null' : l === 0 ? '0, explicit null' : String(l)), R = s.look;
        const own = to => (R === to ? lb(s.last === 'exp' ? 0 : 3) : `${100 * N[R] + N[to]}`), from = to => lib(m.net, R, to);
        fig.table(Kit.table([KIND[h.pkt.kind], `${h.from} to ${h.to}`], [{ hot: ch(L?.label, P?.label), cells: ['Label', L ? lb(L.label) : 'none'] }, { hot: !!prev && L?.ttl !== P?.ttl, cells: ['Label’s TTL', L ? L.ttl : 'none'] }, { hot: !!prev && h.pkt.ttl !== prev.pkt.ttl, cells: ['Packet’s TTL', h.pkt.ttl] }, { cells: ['Size', `${h.pkt.size + 4 * h.pkt.labels.length} bytes`] }])
          + (trace ? '<h4>What traceroute shows</h4>' + Kit.table(['Hop', 'Address', 'Label', 'Round trip'], shown.map((r, a) => ({ hot: a === shown.length - 1, cells: [`${r.n} ${r.who}`, r.src, r.label === null ? 'none' : r.label, `${r.links} links`] }))) : '')
          + `<h4>Labels that ${R} knows</h4>` + Kit.table(['Chosen by', 'For PE1', 'For PE2'], [{ cells: [`${R} itself`, own('PE1'), own('PE2')] }, ...from('PE1').map((e, a) => { const nh = to => entry(m.net, R, to)?.nh === e.from; return { sel: nh('PE1') || nh('PE2'), cells: [e.from, lb(e.label) + (nh('PE1') ? ' (used)' : ''), lb(from('PE2')[a].label) + (nh('PE2') ? ' (used)' : '')] }; })]));

        /* Bytes that arrived with a label, counted from the start of the timeline. */
        const count = d => flat.slice(0, here + 1).reduce((sum, { g }, a) => { const w = a && flat[a - 1].g; return g.from === R && w && w.to === R && w.pkt.labels[0]?.label && w.pkt.labels[0].label % 100 === N[d] ? sum + w.pkt.size + 4 : sum; }, 0);
        const using = gone.filter(g => g.from === R).map(g => (g.to === entry(m.net, R, 'PE2')?.nh ? 'PE2' : 'PE1')).pop(), out = [{ text: 'Local      Outgoing   Prefix           Bytes Label  Outgoing   Next Hop' }, { text: 'Label      Label      or Tunnel Id     Switched     interface' }];
        for (const d of ['PE1', 'P1', 'P2', 'PE2']) { const e = d !== R && entry(m.net, R, d); if (e) out.push({ hot: d === using && u < 1, text: `${String(e.local).padEnd(11)}${(e.out === 'pop' ? 'Pop Label' : e.out === 0 ? 'explicit-n' : String(e.out)).padEnd(11)}${(LO[d] + '/32').padEnd(17)}${String(count(d)).padEnd(13)}${PORT[R][e.nh].padEnd(11)}${addr(e.nh, R)}` }); }
        if (R[1] === 'E') { const far = R === 'PE1' ? 'PE2' : 'PE1', net = R === 'PE1' ? '198.51.100.0' : '192.0.2.0', e = entry(m.net, R, far); out.push({ text: '' }, { text: `${R}# show ip cef ${net}` }, { text: `${net}/24` }, { text: `  nexthop ${addr(e.nh, R)} ${PORT[R][e.nh].replace('Gi', 'GigabitEthernet')} label ${e.out}` }); }
        else out.push({ text: '' }, { text: `${R}# show ip route ${HOST.B}` }, { text: '% Network not in table' });
        fig.cli(Kit.cli(R, 'show mpls forwarding-table', out));

        if (!playing) fig.packets(flat.slice(0, here + 1).reverse().slice(0, 12).map(({ g, a, b }) => ({ key: `${a}.${b}`, text: `${KIND[g.pkt.kind]}${g.pkt.kind === 'probe' ? ' ' + g.pkt.seq : ''}, ${g.pkt.labels.length ? 'label ' + tag(g.pkt) : 'no label'}`, sub: `${g.from} to ${g.to}` })), key => { const [a, b] = key.split('.').map(Number); return MplsPackets.hop(m.steps[a].hops[b]); }, JSON.stringify([s.send, s.last, s.ttl, s.mtu]));
      };
      player.load({ duration: T, stops: m.steps.map(x => x.a).concat(T), lanes: [{ label: 'Label', segs: lane }, { label: 'Trip', segs: way }], axis: m.steps.map((x, i) => ({ t: x.a, text: String(i + 1) })), draw }, at === undefined ? 0 : m.steps[at].a + m.steps[at].d * 0.22);
    };
    const check = (k, v) => { $('set').querySelector(`input[name="mpls-path-${k}"][value="${v}"]`).checked = true; s[k] = v; };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; if (k === 'ttl') check('send', 'trace'); if (k === 'mtu') check('send', 'big'); if (k === 'last' && s.send === 'trace') check('send', 'ping'); load(); player.play(); });
    load(2);
  }
}
