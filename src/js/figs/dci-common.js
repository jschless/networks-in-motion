/* What the three figures of this chapter share: a list of steps, each with moves along links, drawn on a topology. */
const DciFig = (name, o) => {
  const fig = Kit.mount(name, { read: true }); if (!fig) return;
  const { $, player } = fig, { s } = o, HOP = Dci.HOP, links = o.links.map(([a, b]) => ({ id: `${a}-${b}`, a, b })), lid = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a))?.id;
  const topo = new Kit.Topology($('stage'), { nodes: o.nodes, hosts: o.hosts, zones: o.zones || [], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
  const load = at => {
    const m = o.run(s), scope = JSON.stringify(o.keys.map(k => s[k]));
    const lane = fn => { const out = []; m.steps.forEach(x => { const r = fn(x), l = out[out.length - 1]; if (!r) return; if (l && l.text === r[1] && l.kind === r[0] && Math.abs(l.b - x.t) < 1e-6) l.b = x.t + x.d; else out.push({ a: x.t, b: x.t + x.d, kind: r[0], text: r[1] }); }); return out; };
    const draw = (p, playing) => {
      let i = m.steps.findIndex(x => p < x.t + x.d - 1e-6); const fin = i < 0; if (fin) i = m.steps.length - 1;
      const x = m.steps[i], was = m.steps[i - 1], pos = fin ? 99 : Math.max(0, p - x.t) / HOP, v = { links: {}, nodes: {}, moving: [], zones: [] }, used = new Set();
      x.legs.forEach((l, j) => {
        if (pos < l.k) return; if (l.kind === 'dot' && !l.lost) used.add(lid(l.from, l.to));
        if (!l.lost && (fin || pos >= l.k + 1)) return; const u = Math.min(1, (pos - l.k) / 0.9);
        if (l.lost) v.moving.push({ kind: 'dot', lost: true, from: l.from, to: l.to, p: l.at || 0.4 }); else v.moving.push({ kind: l.kind, key: `${i}.${j}`, from: l.from, to: l.to, p: 0.22 + 0.54 * u, text: l.text, short: l.short });
      });
      links.forEach(l => (v.links[l.id] = { band: used.has(l.id) })); Object.keys(o.nodes).forEach(n => (v.nodes[n] = { sel: s.look === n }));
      const c = { m, x, i, was: was || x, first: !was, v, s, pos, chg: f => !!was && JSON.stringify(f(x)) !== JSON.stringify(f(was)) };
      o.view(c); topo.update(v); fig.say(x.note, playing); fig.table(o.table(c)); fig.cli(o.cli(c));
      if (!playing) { const list = m.steps.slice(0, i + 1).flatMap((y, a) => y.legs.map((l, j) => ({ l, a, j })).filter(z => (a < i || pos >= z.l.k) && Object.keys(z.l.pk).length).sort((c, d) => c.l.k - d.l.k)).reverse().slice(0, 30);
        fig.packets(list.map(({ l, a, j }) => ({ key: `${a}.${j}`, text: o.title(l), sub: `${l.from} to ${l.to}${l.lost ? ', dropped' : ''}` })), k => { const [a, j] = k.split('.').map(Number); return o.packet(m.steps[a].legs[j], k, m, scope); }, scope); }
    };
    player.load({ duration: m.T, stops: m.steps.map(x => x.t).concat(m.T), lanes: o.lanes(m, lane), axis: m.steps.map((x, i) => ({ t: x.t, text: String(i + 1) })), draw }, at ? m.steps[at[0]].t + at[1] : 0);
  };
  fig.set((k, val) => {
    s[k] = val; o.fix(s, k); for (const key of o.keys) { const e = $('set').querySelector(`input[name="${name}-${key}"][value="${s[key]}"]`); if (e) e.checked = true; }
    load(); player.play();
  });
  load(o.open);
};
