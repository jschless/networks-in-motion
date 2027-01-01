/* Shared by this chapter’s figures: a story told in steps, where each step moves one packet over several links. */
(function (root) {
  const ST = 1.8;
  /* m.ev: [{ path, pkt, lostAt, note }]. draws(i, v) fills in the view and the panels for step i. */
  function story(fig, topo, links, m, { lanes, axis, draws, views, scope }, at) {
    const n = m.ev.length, T = n * ST, id = (a, b) => { const l = links.find(l => (l[0] === a && l[1] === b) || (l[0] === b && l[1] === a)); return l[0] + '-' + l[1]; };
    const draw = (t, playing) => {
      const i = Math.min(n - 1, Math.floor(Math.max(0, t) / ST + 1e-6)), e = m.ev[i], q = t >= T - 1e-6 ? 1 : Math.max(0, Math.min(1, (t / ST - i) / 0.85)), v = { links: {}, nodes: {}, moving: [], zones: [] };
      links.forEach(([a, b]) => (v.links[a + '-' + b] = {}));
      draws(i, v, e, id);
      if (e.path) {
        const legs = e.path.length - 1, end = e.lostAt ?? legs - 1, u = q * (end + 1), leg = Math.min(end, Math.floor(u)), p = Math.min(1, u - leg), last = leg === end, lost = last && e.lostAt !== undefined && p > 0.55;
        const gone = last && e.drop && p > 0.9, mark = { from: e.path[leg], to: e.path[leg + 1] };
        v.moving.push(lost || gone ? { ...mark, kind: 'dot', lost: true, p: 0.6 } : e.slip ? { ...mark, kind: 'slip', key: `${i}.0`, text: e.slip, p: 0.2 + 0.58 * p } : { ...mark, kind: 'dot', key: `${i}.0`, p: 0.2 + 0.58 * p });
      }
      topo.update(v); fig.say(e.note, playing);
      if (!playing) {
        const all = m.ev.slice(0, i + 1).flatMap((x, j) => (x.pkt ? views(x, j).map(w => ({ ...w, key: `${j}.${w.id}`, j })) : [])).reverse(), now = all.filter(x => x.j === i), first = now[now.length - 1];
        /* A press on the moving mark opens the first view of that step. */
        const make = k => all.find(x => x.key === k).make();
        fig.packets(all, make, scope, first?.key);
      }
    };
    fig.player.load({ duration: T, stops: m.ev.map((_, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: axis ? axis(e) : String(i + 1) })).filter((x, i, all) => !i || all[i - 1].text !== x.text), draw }, Math.min(at, T));
  }
  /* One bar for as long as pick(event) says the same. */
  const bars = (ev, pick) => { const out = []; ev.forEach((e, i) => { const s = pick(e, i), l = out[out.length - 1]; if (!s) return; if (l && l.text === s.text && l.kind === s.kind && Math.abs(l.b - i * ST) < 1e-6) l.b = (i + 1) * ST; else out.push({ a: i * ST, b: (i + 1) * ST, ...s }); }); return out; };
  root.RemoteFig = { ST, story, bars, link: ([a, b]) => ({ id: a + '-' + b, a, b }) };
})(self);
