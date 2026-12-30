/* Two figures of this chapter walk through steps on the same map. This turns a model's steps into a timeline, moving marks, links in use and a packet list.
   o: { model(), topo, links, lanes(steps, T), side(step, before, i, done), cli(step, before), label(pkt), scope() } */
(function (root) {
  const id = (links, a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
  function load(fig, o, at) {
    const m = o.model(), n = m.steps.length, T0 = []; let T = 0;
    m.steps.forEach(x => { x.legs = Math.max(1, ...x.tracks.map(t => t.legs.length + (t.die ? 0.6 : 0))); x.d = Math.max(2, 0.8 * x.legs); x.a = T; T0.push(T); T += x.d; });
    const flat = m.steps.flatMap((x, i) => x.tracks.flatMap((t, j) => t.legs.map((l, k) => ({ l, t, i, j, k })).filter(p => p.l && t.pkt)));
    const draw = (t, playing) => {
      let i = m.steps.findIndex(x => t < x.a + x.d - 1e-6); const end = i < 0; if (end) i = n - 1;
      const x = m.steps[i], q = end ? 1 : Math.max(0, (t - x.a) / x.d), pos = Math.min(x.legs, (q / 0.9) * x.legs), v = { links: {}, nodes: {}, moving: [], zones: o.zones || [] }, used = new Set(), done = pos >= x.legs - 0.3 || !x.tracks.length, was = i ? m.steps[i - 1] : null;
      x.tracks.forEach((r, j) => {
        r.legs.forEach((l, k) => {
          if (l && r.kind === 'dot' && pos >= k) used.add(id(o.links, l.from, l.to));
          if (!l || pos < k || (pos >= k + 1 && !(k === r.legs.length - 1 && !r.die && done && k + 1 >= x.legs))) return;
          v.moving.push({ kind: r.kind, key: `${i}.${j}.${k}`, from: l.from, to: l.to, p: 0.2 + 0.56 * Math.min(1, (pos - k) / 0.9), text: r.text, short: r.short });
        });
        if (r.die && pos >= r.legs.length) v.moving.push({ kind: 'dot', lost: true, from: r.die.at, to: r.die.to, p: 0.34 });
      });
      o.links.forEach(l => (v.links[l.id] = { band: used.has(l.id) }));
      o.paint(v, x, was, done); o.topo.update(v); fig.say(x.note, playing);
      fig.table(o.side(x, was, done, i)); fig.cli(o.cli(x, was, done));
      if (!playing) fig.packets(flat.filter(p => p.i < i || (p.i === i && pos >= p.k)).reverse().map(p => ({ key: `${p.i}.${p.j}.${p.k}`, text: o.label(p.t.pkt, p.l), sub: `${p.l.from} to ${p.l.to}` })), key => { const [a, b, c] = key.split('.').map(Number), p = flat.find(p => p.i === a && p.j === b && p.k === c); return root.SdaccessPackets.make(p.t.pkt, p.l); }, o.scope());
    };
    fig.player.load({ duration: T, stops: T0.concat(T), lanes: o.lanes(m, T), axis: T0.map((t, i) => ({ t, text: String(i + 1) })), draw }, at ? T0[Math.min(at.step, n - 1)] + m.steps[Math.min(at.step, n - 1)].d * at.part : 0);
  }
  /* Joins neighboring steps with the same value into one bar. pick(step) returns [text, kind] or nothing. */
  const bars = (steps, pick) => { const out = []; steps.forEach(x => { const v = pick(x); if (!v) return; const l = out[out.length - 1]; if (l && l.text === v[0] && l.b === x.a) l.b = x.a + x.d; else out.push({ a: x.a, b: x.a + x.d, text: v[0], kind: v[1] }); }); return out; };
  root.SdaccessWalk = { load, bars };
})(self);
