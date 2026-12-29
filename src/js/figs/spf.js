/* ---- SPF ---- */
{
  const { ROUTERS, LINKS, spf, cutLink, adjacency, RID, nodes, hosts, names, dur, routeLines } = OspfFig;
  const { Topology, Ladder, Player, Inspector, setHTML, table, cli, choices } = Kit;
  const $ = id => document.getElementById(id);
  const fig = Kit.mount('spf', { wire: false });
  if (fig) {
    const links = LINKS.map(l => ({ ...l })), s = { root: 'R1', sel: 'R1-R2' }, STEP = 1.6;
    const player = fig.player, box = $('spf-cost'), sel = () => links.find(l => l.id === s.sel);
    const topo = new Topology($('spf-stage'), { nodes, links: LINKS, linkVerb: 'Edit', onNode: id => { s.root = id; load(0); player.play(); }, onLink: id => { s.sel = id; label(); player.show(); } });
    const label = () => { $('spf-link').textContent = `Cost of ${s.sel.replace('-', '–')}`; box.value = sel().cost; };
    const load = at => {
      const run = spf(links, s.root), n = run.steps.length, T = n * STEP;
      const lanes = ROUTERS.map(r => { const c = run.steps.findIndex(x => x.confirm === r), d = run.steps.findIndex(x => x.relax.some(q => q.to === r));
        return { label: r, segs: [...(r === s.root ? [] : [{ a: (d + 0.4) * STEP, b: c * STEP, kind: 'wait', text: 'candidate' }]), { a: c * STEP, b: T, kind: 'path', text: 'in tree, cost ' + run.steps[c].state[r].cost }] }; });
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / STEP)), st = run.steps[i], S = st.state, v = { links: {}, nodes: {}, moving: [] };
        const tree = new Set(ROUTERS.filter(r => S[r].status === 'tree').flatMap(r => S[r].via.map(u => (LINKS.some(l => l.id === u + '-' + r) ? u + '-' + r : r + '-' + u))));
        links.forEach(l => (v.links[l.id] = { cost: l.cost, band: tree.has(l.id), sel: l.id === s.sel }));
        ROUTERS.forEach(r => (v.nodes[r] = { sel: r === s.root, tone: { tree: 'done', candidate: 'told', unseen: '' }[S[r].status], badge: S[r].status === 'unseen' ? '' : r === s.root ? 'root' : S[r].status === 'tree' ? 'cost ' + S[r].cost : S[r].cost + '?' }));
        topo.update(v);
        const good = st.relax.filter(q => q.result !== 'worse'), bad = st.relax.filter(q => q.result === 'worse');
        const how = { new: q => `${q.to} becomes a candidate at ${q.cost}`, better: q => `${q.to} drops to ${q.cost}`, equal: q => `${q.to} gains a second path at the same cost, ${q.cost}` };
        const text = (i === 0 ? `${s.root} puts itself in the tree at cost 0.` : `${st.confirm} is the cheapest candidate, so its cost of ${S[st.confirm].cost} is final.`)
          + (good.length ? ' ' + good.map(q => how[q.result](q)).join('. ') + '.' : '') + (bad.length ? ' ' + bad.map(q => `Reaching ${q.to} this way would cost ${q.cost}, no better than ${q.best}`).join('. ') + '.' : '')
          + (i === n - 1 ? ' Every router is in the tree.' : '');
        $('spf-say').setAttribute('aria-live', playing ? 'off' : 'polite');
        setHTML($('spf-say'), Kit.esc(text));
        setHTML($('spf-table'), table(['Router', 'Status', 'Cost', 'Reached from'], ROUTERS.map(r => ({ sel: r === s.root, hot: r === st.confirm, cells: [r, { tree: 'in tree', candidate: 'candidate', unseen: 'not seen' }[S[r].status], S[r].cost ?? '–', S[r].via.join(', ') || '–'] }))));
        const done = ROUTERS.filter(r => r !== s.root && S[r].status === 'tree');
        setHTML($('spf-cli'), cli(s.root, 'show ip route ospf', done.length ? done.flatMap(r => routeLines(r, S[r].cost, S[r].hops, s.root, '00:00:12', r === st.confirm)) : [{ text: '(no routes yet)' }]));
      };
      player.load({ duration: T, stops: run.steps.map((x, i) => i * STEP).concat(T), lanes, axis: run.steps.map((x, i) => ({ t: i * STEP, text: x.confirm })), draw }, at === 'end' ? T : at);
    };
    const setCost = c => { sel().cost = Math.max(1, Math.min(999, Math.round(c) || 1)); label(); load('end'); };
    box.onchange = () => setCost(+box.value);
    $('spf-less').onclick = () => setCost(sel().cost - 10);
    $('spf-more').onclick = () => setCost(sel().cost === 1 ? 10 : sel().cost + 10);
    $('spf-reset').onclick = () => { links.forEach((l, i) => (l.cost = LINKS[i].cost)); label(); load('end'); };
    label(); load(STEP * 2);
  }
}
