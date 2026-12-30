/* Work a ticket: choose tests, watch the list of causes shrink, then fix one */
{
  const { CAUSES, ALL, TICKETS, TESTS, B, at, replay, suggest, note } = Trouble, fig = Kit.mount('trouble-ticket', { read: true });
  if (fig) {
    const { $, player } = fig, s = { cause: TICKETS[0], look: 'A', log: [{ test: 'page' }] }, MIN = 2.6;
    const WAY = { A: ['A', 'S1', 'R1', 'R2', 'R3', 'B'], C: ['C', 'S1', 'R1', 'R2', 'R3', 'B'] }, HOSTS = ['A', 'C'];
    const links = [['A', 'S1'], ['C', 'S1'], ['S1', 'R1'], ['R1', 'R2'], ['R2', 'R3'], ['R3', 'B'], ['R2', 'N']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const pick = x => { s.look = x; const e = $('set').querySelector(`input[name="trouble-ticket-look"][value="${x}"]`); if (e) e.checked = true; tests(); };
    const topo = new Kit.Topology($('stage'), { nodes: { S1: { x: 0.25, y: 0.5, sw: 1 }, R1: { x: 0.43, y: 0.5 }, R2: { x: 0.61, y: 0.5 }, R3: { x: 0.79, y: 0.5 } }, hosts: [{ id: 'A', x: 0.07, y: 0.24 }, { id: 'C', x: 0.07, y: 0.76 }, { id: 'B', x: 0.94, y: 0.5 }, { id: 'N', x: 0.61, y: 0.14 }], links, onNode: x => { pick(x); player.show(); }, onPacket: fig.choose });
    const tests = () => { $('tests').textContent = `Test on ${s.look}`; $('list').innerHTML = at(s.look).map(k => `<button type="button" data-k="${k}">${Kit.esc(TESTS[k].label)}, ${TESTS[k].cost} min</button>`).join(''); };
    const load = t => {
      const m = replay(s.cause, s.log), S = m.steps, T = m.minutes * MIN, nr = i => S.slice(0, i + 1).filter(x => x.test).length;
      const lanes = [{ label: 'You', segs: S.map((x, i) => ({ a: x.a * MIN, b: x.b * MIN, kind: x.fix ? 'work' : 'done', text: x.fix ? 'fix' : x.b - x.a > 1 || m.minutes < 9 ? `test ${nr(i)}` : String(nr(i)) })) },
        { label: 'Causes', segs: [{ a: 0, b: S[0].b * MIN, kind: 'wait', text: '8 left' }, ...S.map((x, i) => ({ a: x.b * MIN, b: (S[i + 1]?.b ?? x.b) * MIN, kind: 'wait', text: x.done ? '' : `${x.left.length}` })).filter(x => x.b > x.a)] },
        { label: 'Page', segs: [{ a: 0, b: (S.find(x => x.done)?.b ?? m.minutes) * MIN, kind: 'gap', text: 'down' }, ...(m.solved ? S.filter(x => x.done).slice(1, 2).map(x => ({ a: x.a * MIN, b: T, kind: 'path', text: 'works' })) : [])] }];
      const draw = (q, playing) => {
        const u = q / MIN; let i = S.findIndex(x => u < x.b - 1e-6); if (i < 0) i = S.length - 1;
        const x = S[i], z = Math.min(1, Math.max(0, u - x.a) / (x.b - x.a)), half = z >= 0.55, from = x.test ? TESTS[x.test].at : 'A', v = { links: Object.fromEntries(links.map(l => [l.id, {}])), nodes: {}, moving: [] };
        /* The diagram knows no more than the reader. A dot that gets no answer just stops being drawn. */
        const seen = S.slice(0, half ? i + 1 : i);
        for (const n of ['S1', 'R1', 'R2', 'R3']) { const r = [...seen].reverse().find(y => y.test && TESTS[y.test].at === n); v.nodes[n] = { sel: s.look === n, badge: r ? `${TESTS[r.test].badge}: ${r.cls === 'bad' ? 'wrong' : 'ok'}` : '', tone: x.test && from === n ? 'told' : '' }; }
        const live = !x.test || (HOSTS.includes(from) && x.test !== 'conf');
        if (live) {
          const way = WAY[from], far = x.far === 'N' ? ['A', 'S1', 'R1', 'R2', 'N'] : x.far ? way.slice(0, way.indexOf(x.far) + 1) : null;
          if (half && far) far.slice(1).forEach((n, k) => (v.links[topo.linkId(far[k], n)].band = true));
          if (!half) { const p = z / 0.55, trip = far ? [...far, ...far.slice(0, -1).reverse()] : null; if (trip) { const g = Math.min(trip.length - 1 - 1e-6, p * (trip.length - 1)), k = Math.floor(g); v.moving.push({ kind: 'dot', key: 'p', from: trip[k], to: trip[k + 1], p: g - k }); } else if (p < 0.45) v.moving.push({ kind: 'dot', key: 'p', from, to: 'S1', p: 0.15 + p }); }
        }
        if (s.look === from && HOSTS.includes(from)) v.links[from + '-S1'].sel = true;
        topo.update(v); fig.say(note(S, i, half), playing);
        const left = half ? x.left : x.before, gone = c => S.findIndex(y => y.before.includes(c) && !y.left.includes(c)), solved = half && x.done;
        fig.table(Kit.table(['Possible cause', solved ? 'Result' : `${left.length} left`], ALL.map(c => { const g = gone(c), on = left.includes(c); return { hot: half && x.before.includes(c) && !on, sel: on && left.length === 1, cells: [CAUSES[c].text, solved ? (c === s.cause ? 'fixed' : 'no') : on ? 'possible' : S[g].fix ? 'no, fix didn’t help' : `no, test ${nr(g)}`] }; })));
        fig.cli(Kit.cli(from, x.test ? TESTS[x.test].cmd : TESTS.page.cmd, half ? x.out.map(text => ({ text, hot: x.cls === 'bad' })) : [{ text: '...' }]));
        if (!playing) { const items = half ? TroublePackets.seen(x, s.cause) : []; fig.packets(items, k => items.find(y => y.key === k).make(), JSON.stringify([s.cause, s.log, i])); }
      };
      const stops = S.flatMap(x => [x.a * MIN, (x.a + 0.55 * (x.b - x.a)) * MIN]), step = m.minutes > 24 ? 10 : m.minutes > 10 ? 5 : m.minutes > 4 ? 2 : 1, axis = []; for (let k = 0; k <= m.minutes; k += step) axis.push({ t: k * MIN, text: k ? `${k} min` : '0' });
      player.load({ duration: T, stops: [...stops, T], lanes, axis, draw }, t ?? T);
      return S;
    };
    const add = e => { if (s.log.length > 24) return; const last = s.log.length; s.log.push(e); const S = load(0); player.seek(S[last].a * MIN + 0.01); player.play(); };
    $('list').addEventListener('click', e => { const b = e.target.closest('button'); if (b) add({ test: b.dataset.k }); });
    $('fixes').addEventListener('click', e => { const b = e.target.closest('button'); if (b) add({ fix: b.dataset.c }); });
    $('hint').onclick = () => { const m = replay(s.cause, s.log); if (m.solved) return; const x = suggest(m.left, s.log.map(e => e.test)); if (!x) { player.seek(player.m.duration); return; } pick(TESTS[x.test].at); add({ test: x.test }); };
    fig.set((k, v) => { if (k === 'look') { pick(v); player.show(); } else if (k === 'nr') { s.cause = TICKETS[+v - 1]; s.log = [{ test: 'page' }]; pick('A'); load(0); player.play(); } });
    tests(); load();
  }
}
