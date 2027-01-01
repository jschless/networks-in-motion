/* The figure for a set of tickets: choose tests, watch the list of causes shrink, then fix one. It builds its own controls.
   TicketFigure.mount(id, model, { nodes, hosts, links, zones, devices, packets }) is described in AUTHORING.md. */
(function (root) {
  const esc = s => root.Kit.esc(s);
  function mount(id, M, { nodes = {}, hosts = [], links, zones, devices, packets = () => [] }) {
    const fig = root.Kit.mount(id, { read: true }); if (!fig) return null;
    const { $, player } = fig, { causes, ALL, tests } = M, MIN = 2.6, start = tests[M.first].at, s = { nr: 0, look: start, hide: false, log: [{ test: M.first }] }, cause = () => M.tickets[s.nr], isHost = x => hosts.some(h => h.id === x);
    const radios = (key, legend, items, on) => `<fieldset><legend>${legend}</legend><div class="seg-ctl">${items.map(([v, t]) => `<label><input type="radio" name="${id}-${key}" id="${id}-${key}-${v}" value="${v}"${v === on ? ' checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div></fieldset>`;
    $('set').insertAdjacentHTML('beforeend', radios('nr', 'Ticket', M.tickets.map((_, i) => [String(i), String(i + 1)]), '0') + radios('look', 'Go to', devices.map(d => [d, d]), start)
      + `<fieldset><legend id="${id}-tests"></legend><div class="seg-ctl" id="${id}-list"></div></fieldset><button type="button" id="${id}-hint">Suggest a test</button>`
      + `<fieldset><legend>Fix it, ${M.fixMin} min</legend><div class="seg-ctl" id="${id}-fixes">${ALL.map(c => `<button type="button" data-c="${c}">${esc(causes[c].short)}</button>`).join('')}</div></fieldset>`
      + radios('hide', 'List of causes', [['no', 'Shown'], ['yes', 'Hidden']], 'no'));
    const menu = () => { $('tests').textContent = `Test on ${s.look}`; $('list').innerHTML = M.at(s.look).map(k => `<button type="button" data-k="${k}">${esc(tests[k].label)}, ${tests[k].cost} min</button>`).join(''); };
    const pick = x => { if (!devices.includes(x)) return; s.look = x; const e = document.getElementById(`${id}-look-${x}`); if (e) e.checked = true; menu(); };
    const topo = new root.Kit.Topology($('stage'), { nodes, hosts, links, zones, onNode: x => { pick(x); player.show(); }, onPacket: fig.choose });
    const load = t => {
      const m = M.replay(cause(), s.log), S = m.steps, nr = i => S.slice(0, i + 1).filter(x => x.test).length, end = S.find(x => x.solved);
      const lanes = [{ label: 'You', segs: S.map((x, i) => ({ a: x.a * MIN, b: x.b * MIN, kind: x.fix ? 'work' : 'done', text: x.fix ? 'fix' : String(nr(i)) })) },
        ...(s.hide ? [] : [{ label: 'Causes', segs: [{ a: 0, b: S[0].b * MIN, kind: 'wait', text: `${ALL.length} left` }, ...S.slice(0, -1).map((x, i) => ({ a: x.b * MIN, b: S[i + 1].b * MIN, kind: 'wait', text: x.done ? '' : String(x.left.length) }))] }]),
        { label: 'User', segs: [{ a: 0, b: (end ? end.b : m.minutes) * MIN, kind: 'gap', text: 'waiting' }, ...(end && m.minutes > end.b ? [{ a: end.b * MIN, b: m.minutes * MIN, kind: 'path', text: 'works' }] : [])] }];
      const draw = (q, playing) => {
        const u = q / MIN; let i = S.findIndex(x => u < x.b - 1e-6); if (i < 0) i = S.length - 1;
        const x = S[i], z = Math.min(1, Math.max(0, u - x.a) / (x.b - x.a)), half = z >= 0.55, t0 = tests[x.test || M.first], v = { links: Object.fromEntries(links.map(l => [l.id, {}])), nodes: {}, moving: [], zones };
        /* The diagram knows no more than the reader. A dot that gets no answer just stops being drawn. */
        const seen = S.slice(0, half ? i + 1 : i);
        for (const n of Object.keys(nodes)) { const r = [...seen].reverse().find(y => y.test && tests[y.test].at === n); v.nodes[n] = { sel: s.look === n, badge: r ? r.res : '', tone: x.test && t0.at === n ? 'told' : '' }; }
        if (half && x.path) x.path.slice(1).forEach((n, k) => (v.links[topo.linkId(x.path[k], n)].band = true));
        if (!half && (x.path || t0.send)) {
          const p = z / 0.55, way = x.path || t0.send, trip = x.path ? [...way, ...way.slice(0, -1).reverse()] : way, g = Math.min(trip.length - 1 - 1e-6, x.path ? p * (trip.length - 1) : (p / 0.45) * 0.6), k = Math.max(0, Math.floor(g));
          if (x.path || p < 0.45) v.moving.push({ kind: 'dot', key: 'p', from: trip[k], to: trip[k + 1], p: g - k });
        }
        if (isHost(s.look)) { const l = links.find(l => l.a === s.look || l.b === s.look); if (l) v.links[l.id].sel = true; }
        topo.update(v); fig.say(M.note(S, i, half, s.hide), playing);
        const solved = half && x.done, left = half ? x.left : x.before, gone = c => S.findIndex(y => y.before.includes(c) && !y.left.includes(c));
        const list = () => root.Kit.table(['Possible cause', solved ? 'Result' : `${left.length} left`], ALL.map(c => { const g = gone(c), on = left.includes(c); return { hot: half && x.before.includes(c) && !on, sel: on && left.length === 1, cells: [causes[c].text, solved ? (c === cause() ? 'fixed' : 'no') : on ? 'possible' : S[g].fix ? 'no, fix didn’t help' : `no, test ${nr(g)}`] }; }));
        const tried = () => root.Kit.table(['Your tests', 'On', 'Result'], seen.map((y, k) => ({ hot: half && k === i, cells: y.test ? [`${nr(k)}. ${tests[y.test].label}`, tests[y.test].at, y.res] : [`Fix: ${causes[y.fix].short}`, '', y.solved ? 'helped' : 'didn’t help'] })));
        fig.table(s.hide ? tried() + (solved ? list() : '') : list());
        fig.cli(root.Kit.cli(t0.at, t0.cmd, half ? x.out.map(text => ({ text, hot: x.bad })) : [{ text: '...' }]));
        if (!playing) { const items = half ? packets(x, x.done ? undefined : cause()) : []; fig.packets(items, k => items.find(y => y.key === k).make(), JSON.stringify([s.nr, s.log, i])); }
      };
      const stops = S.flatMap(x => [x.a * MIN, (x.a + 0.55 * (x.b - x.a)) * MIN]), step = [1, 2, 5, 10, 20].find(k => m.minutes / k <= 8) || 40, axis = []; for (let k = 0; k <= m.minutes; k += step) axis.push({ t: k * MIN, text: k ? `${k} min` : '0' });
      player.load({ duration: m.minutes * MIN, stops: [...stops, m.minutes * MIN], lanes, axis, draw }, t ?? m.minutes * MIN); return S;
    };
    const add = e => { if (s.log.length > 24) return; const last = s.log.length; s.log.push(e); const S = load(0); player.seek(S[last].a * MIN + 0.01); player.play(); };
    $('list').addEventListener('click', e => { const b = e.target.closest('button'); if (b) add({ test: b.dataset.k }); });
    $('fixes').addEventListener('click', e => { const b = e.target.closest('button'); if (b) add({ fix: b.dataset.c }); });
    $('hint').onclick = () => { const m = M.replay(cause(), s.log), x = m.solved ? null : M.suggest(m.left, s.log.map(e => e.test)); if (!x) return player.seek(player.m.duration); pick(tests[x.test].at); add({ test: x.test }); };
    fig.set((k, v) => { if (k === 'look') { pick(v); player.show(); } else if (k === 'hide') { s.hide = v === 'yes'; load(); } else if (k === 'nr') { s.nr = +v; s.log = [{ test: M.first }]; pick(start); load(0); player.play(); } });
    menu(); load(); return fig;
  }
  root.TicketFigure = { mount };
})(self);
