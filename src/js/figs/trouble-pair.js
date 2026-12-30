/* Two faults at once: when do you keep a fix? */
{
  const { CAUSES, ALL, TESTS } = Trouble, { PAIRS, RULES, walk, note } = TroublePair, fig = Kit.mount('trouble-pair', { read: true });
  if (fig) {
    const { $, player } = fig, s = { nr: '10', rule: 'error' }, MIN = 2.6, HOSTS = ['A', 'C'];
    const WAY = { A: ['A', 'S1', 'R1', 'R2', 'R3', 'B'], C: ['C', 'S1', 'R1', 'R2', 'R3', 'B'] }, links = [['A', 'S1'], ['C', 'S1'], ['S1', 'R1'], ['R1', 'R2'], ['R2', 'R3'], ['R3', 'B'], ['R2', 'N']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { S1: { x: 0.25, y: 0.5, sw: 1 }, R1: { x: 0.43, y: 0.5 }, R2: { x: 0.61, y: 0.5 }, R3: { x: 0.79, y: 0.5 } }, hosts: [{ id: 'A', x: 0.07, y: 0.24 }, { id: 'C', x: 0.07, y: 0.76 }, { id: 'B', x: 0.94, y: 0.5 }, { id: 'N', x: 0.61, y: 0.14 }], links, onNode: n => visit(n), onPacket: fig.choose });
    let visit = () => {};
    const load = t => {
      const pair = PAIRS[+s.nr - 9], m = walk(pair, s.rule), S = m.steps, T = m.minutes * MIN, others = Object.keys(RULES).map(k => [k, walk(pair, k)]);
      const WORD = { test: 'test', fix: 'fix', proof: 'retest', undo: 'undo' }, open = S.at(-1).opens ? 0.45 * (S.at(-1).b - S.at(-1).a) : 0;
      const lanes = [{ label: 'You', segs: S.map(x => ({ a: x.a * MIN, b: x.b * MIN, kind: x.kind === 'fix' || x.kind === 'undo' ? 'work' : 'done', text: x.b - x.a > 1 ? WORD[x.kind] : '' })) },
        { label: 'Causes', segs: [{ a: 0, b: S[0].b * MIN, kind: 'wait', text: '8' }, ...S.map((x, i) => ({ a: x.b * MIN, b: (S[i + 1]?.b ?? x.b) * MIN, kind: 'wait', text: String(x.left.length) })).filter(x => x.b > x.a)] },
        { label: 'Page', segs: [{ a: 0, b: T - open * MIN, kind: 'gap', text: 'down' }, ...(open ? [{ a: T - open * MIN, b: T, kind: 'path', text: 'works' }] : [])] }];
      const draw = (q, playing) => {
        const u = q / MIN; let i = S.findIndex(x => u < x.b - 1e-6); if (i < 0) i = S.length - 1;
        const x = S[i], z = Math.min(1, Math.max(0, u - x.a) / (x.b - x.a)), half = z >= 0.55, from = x.test ? TESTS[x.test].at : 'A', v = { links: Object.fromEntries(links.map(l => [l.id, {}])), nodes: {}, moving: [] };
        S.slice(0, half ? i + 1 : i).filter(y => y.test && !HOSTS.includes(TESTS[y.test].at)).forEach(y => { v.nodes[TESTS[y.test].at] = { badge: `${TESTS[y.test].badge}: ${y.cls === 'bad' ? 'wrong' : 'ok'}` }; });
        for (const n of ['S1', 'R1', 'R2', 'R3']) v.nodes[n] = { ...v.nodes[n], sel: from === n, tone: x.test && from === n ? 'told' : '' };
        if (HOSTS.includes(from) && x.test !== 'conf') {
          const way = WAY[from], far = x.far === 'N' ? ['A', 'S1', 'R1', 'R2', 'N'] : x.far ? way.slice(0, way.indexOf(x.far) + 1) : null, go = x.kind === 'fix' || x.kind === 'undo' ? Math.max(0, z - 0.25) / 0.3 : z / 0.55;
          if (half && far) far.slice(1).forEach((n, k) => (v.links[topo.linkId(far[k], n)].band = true));
          if (!half && go > 0) { const trip = far ? [...far, ...far.slice(0, -1).reverse()] : null; if (trip) { const g = Math.min(trip.length - 1 - 1e-6, go * (trip.length - 1)), k = Math.floor(g); v.moving.push({ kind: 'dot', key: 'p', from: trip[k], to: trip[k + 1], p: g - k }); } else if (go < 0.45) v.moving.push({ kind: 'dot', key: 'p', from, to: 'S1', p: 0.15 + go }); }
          v.links[from + '-S1'].sel = true;
        }
        topo.update(v); fig.say(note(x, half, s.rule), playing);
        const left = half ? x.left : x.before, fixed = half ? x.fixed : S[i - 1]?.fixed || [], end = half && i === S.length - 1;
        const word = c => (fixed.includes(c) ? 'fixed' : half && x.kind === 'undo' && c === x.fix ? 'broken again' : half && x.kind === 'fix' && c === x.fix ? 'changed' : left.includes(c) ? (left.length === 1 ? 'must be it' : 'possible') : 'no');
        fig.table(Kit.table(['Possible cause', `${left.length} left`], ALL.map(c => ({ hot: half && ((x.kind !== 'test' && c === x.fix) || (x.fresh && c === x.fixed.at(-1))), sel: left.length === 1 && left[0] === c, cells: [CAUSES[c].text, word(c)] })))
          + '<h4>This ticket under each rule</h4>' + Kit.table(['Keep a fix if', 'Time', 'Result'], others.map(([k, w]) => ({ sel: k === s.rule, cells: [RULES[k], `${w.minutes} min`, w.solved ? 'page opens' : 'gives up'] })))
          + `<p class="none">${end ? `The two faults: ${pair.map(c => CAUSES[c].short).join(' and ')}.` : 'Both faults are shown at the end.'}</p>`);
        fig.cli(Kit.cli(from, x.test ? TESTS[x.test].cmd : TESTS.page.cmd, half ? x.out.map(text => ({ text, hot: x.cls === 'bad' })) : [{ text: '...' }]));
        if (!playing) { const items = half ? TroublePackets.seen({ test: x.test }, x.seen) : []; fig.packets(items, k => items.find(y => y.key === k).make(), JSON.stringify([s, i])); }
      };
      visit = n => { const x = S.filter(y => y.test && TESTS[y.test].at === n).pop(); if (x) { player.pause(); player.seek((x.a + 0.8 * (x.b - x.a)) * MIN); } };
      const stops = S.flatMap(x => [x.a * MIN, (x.a + 0.55 * (x.b - x.a)) * MIN]), axis = []; for (let k = 0; k <= m.minutes; k += 2) axis.push({ t: k * MIN, text: k ? `${k} min` : '0' });
      const fix = S.find(x => x.kind === 'fix'); player.load({ duration: T, stops: [...stops, T], lanes, axis, draw }, t ?? (fix.a + 0.6 * (fix.b - fix.a)) * MIN);
    };
    fig.set((k, v) => { s[k] = v; load(k === 'nr' ? 0 : undefined); if (k === 'nr') player.play(); });
    load();
  }
}
