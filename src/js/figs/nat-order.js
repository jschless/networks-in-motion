/* The order of operations, with an ACL that names one of the two addresses */
{
  const { order, at } = NatModel, fig = Kit.mount('nat-order', { read: true });
  if (fig) {
    const { $, player } = fig, s = { dir: 'in', iface: 'out', addr: 'private' }, ST = 1.4, X = [0.05, 0.24, 0.42, 0.6, 0.78, 0.95];
    const make = dir => { const ids = order({ ...s, dir }).seq, [l, r] = dir === 'out' ? ['A', 'S'] : ['S', 'W'], all = [l, ...ids, r], box = document.createElement('div'); $('stage').append(box);
      const topo = new Kit.Topology(box, { nodes: Object.fromEntries(ids.map((id, i) => [id, { x: X[i + 1], y: 0.5, sw: 1, up: i % 2 }])), hosts: [{ id: l, x: X[0], y: 0.5 }, { id: r, x: X[5], y: 0.5 }], links: all.slice(1).map((b, i) => ({ id: all[i] + '-' + b, a: all[i], b })), onNode: id => { player.pause(); const k = ids.indexOf(id); player.seek(Math.min((k + 0.9) * ST, player.m.duration)); }, onPacket: fig.choose });
      return { box, topo, all }; };
    const D = { out: make('out'), in: make('in') };
    const load = t0 => {
      const m = order(s), { topo, all } = D[s.dir], n = m.steps.length, T = (n + (m.ok ? 1 : 0)) * ST;
      for (const d in D) D[d].box.style.display = d === s.dir ? '' : 'none';
      const cut = m.steps.findIndex(x => x.id === 'NAT'), key = m.key, before = m.p0[key], after = m.p1[key];
      const lanes = [{ label: 'Step', segs: m.steps.map((x, i) => ({ a: i * ST, b: (i + 1) * ST, kind: x.hit === false ? 'gap' : 'done', text: x.hit === false ? 'dropped' : x.id.trim() + (x.face ? ' ' + x.face : '') })) },
        { label: key === 'src' ? 'Source' : 'Dest', segs: [{ a: 0, b: cut < 0 ? T : (cut + 0.5) * ST, kind: 'path', text: before }, ...(cut < 0 ? [] : [{ a: (cut + 0.5) * ST, b: T, kind: 'done', text: after }])] }];
      const draw = (t, playing) => {
        const i = Math.min(n - 1, Math.floor(t / ST)), leaving = m.ok && t >= n * ST - 1e-6, u = leaving ? (t - n * ST) / ST : t / ST - i, x = m.steps[i], inBox = u >= 0.5, p = leaving || inBox ? x.p : x.was;
        const v = { links: {}, nodes: {}, moving: [] };
        all.slice(1).forEach((b, k) => (v.links[all[k] + '-' + b] = { band: k <= (leaving ? n : i) }));
        m.seq.forEach((id, k) => (v.nodes[id] = { badge: m.face[id] ? `${m.face[id]} ${id === 'ACL' ? 'in' : 'out'}` : '', tone: k < i || (k === i && inBox) || leaving ? (m.steps[k].hit === false ? '' : 'done') : '', sel: k === i && !leaving }));
        const k = leaving ? n : i; if (!(u >= 0.5 && x.hit !== false) || leaving) v.moving.push({ kind: 'dot', key: k > cut && cut >= 0 && p === m.steps[n - 1].p ? 'b' : 'a', from: all[k], to: all[k + 1], p: leaving ? 0.35 + 0.4 * Math.min(1, u) : 0.3 + Math.min(u, 0.5) * 0.5, lost: x.hit === false && inBox && !leaving });
        topo.update(v);
        const ownNet = s.dir === 'out' ? 'S' : 'W';
        fig.say(leaving ? `The packet leaves for ${ownNet} as ${at(p.src, p.sport)} to ${at(p.dst, p.dport)}. The ACL named the address that was on the wire at its own interface, so it matched.` : x.note, playing);
        const now = leaving || inBox;
        fig.table(Kit.table(['', 'Now', 'On arrival'], [['From', 'src', 'sport'], ['To', 'dst', 'dport']].map(([w, a, b]) => ({ hot: now && x.id === 'NAT' && a === key && !leaving, cells: [w, at(p[a], p[b]), at(m.p0[a], m.p0[b])] })))
          + '<h4 style="margin-top:16px">The ACL</h4>' + Kit.table(['Where', 'It permits'], [{ hot: now && x.hit !== null && !leaving, cells: [`${m.acl[0]} ${m.acl[1]}`, m.rule] }]));
        const seen = i > m.steps.findIndex(y => y.hit !== null) || leaving || (x.hit !== null && inBox), pass = m.steps.some(y => y.hit);
        fig.cli(Kit.cli('R1', 'show ip access-lists FILTER', [{ text: 'Extended IP access list FILTER' }, { text: `    10 ${m.rule.replace('eq 80', 'eq www')}${seen && pass ? ' (1 match)' : ''}`, hot: seen && pass }, { text: `    20 deny ip any any${seen && !pass ? ' (1 match)' : ''}`, hot: seen && !pass }]));
        const list = [{ key: 'a', text: 'Before R1', sub: at(m.p0.src, m.p0.sport) + ' to ' + at(m.p0.dst, m.p0.dport) }]; if (leaving) list.unshift({ key: 'b', text: 'After R1', sub: at(m.p1.src, m.p1.sport) + ' to ' + at(m.p1.dst, m.p1.dport) });
        if (!playing) fig.packets(list, k => NatPackets.frame(k === 'a' ? (s.dir === 'out' ? { from: 'A', to: 'R1', p: m.p0 } : { from: 'ISP', to: 'R1', p: m.p0 }) : s.dir === 'out' ? { from: 'R1', to: 'ISP', p: m.p1 } : { from: 'R1', to: 'W', p: m.p1 }).look(s.dir === 'out' ? 'Source address' : 'Destination address'), s.dir);
      };
      player.load({ duration: T, stops: m.steps.map((_, i) => (i + 0.9) * ST).concat(T), lanes, axis: m.steps.map((_, i) => ({ t: i * ST, text: String(i + 1) })), draw }, t0 === 'end' ? T : t0);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
