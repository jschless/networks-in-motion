/* The client changes to an AP of another controller. Two small networks: the campus, and the guest anchor. */
{
  const M = Roam, fig = Kit.mount('roam-move', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, s = { kind: 'other', tunnel: 'up' }, ST = 2.6, MOVE = 0.62; let pick = null;
    const box = () => { const d = document.createElement('div'); $('stage').append(d); return d; }, one = box(), two = box(), onNode = id => { pick = pick === id ? null : id; player.pause(); player.show(); };
    const low = { WLC1: { x: 0.2, y: 0.42, sw: 1, up: 1 }, WLC2: { x: 0.8, y: 0.42, sw: 1, up: 1 }, AP1: { x: 0.2, y: 0.74, ap: 1 }, AP2: { x: 0.8, y: 0.74, ap: 1 } }, links = [['AP1', 'WLC1'], ['AP2', 'WLC2'], ['P', 'AP1'], ['P', 'AP2']], L = l => l.map(([a, b]) => ({ id: `${a}-${b}`, a, b })), hosts = [{ id: 'P', x: 0.5, y: 0.88 }];
    const campus = new Kit.Topology(one, { nodes: { S1: { x: 0.5, y: 0.14, sw: 1 }, ...low }, hosts, links: L([...links, ['WLC1', 'S1'], ['WLC2', 'S1'], ['WLC1', 'WLC2']]), onNode });
    const guest = new Kit.Topology(two, { nodes: { GA: { x: 0.5, y: 0.14, sw: 1 }, ...low }, hosts, links: L([...links, ['WLC1', 'GA'], ['WLC2', 'GA']]), onNode });
    const VLAN = k => (k === 'guest' ? {} : { WLC1: 20, WLC2: k === 'same' ? 20 : 30 });
    const load = at => {
      const m = M.move(s), g = s.kind === 'guest', topo = g ? guest : campus, n = m.ev.length, T = n * ST; one.hidden = g; two.hidden = !g; one.style.display = g ? 'none' : ''; two.style.display = g ? '' : 'none'; if (pick && !topo.nodes[pick]) pick = null;
      const runs = (get, kind) => { const out = []; m.ev.forEach((e, i) => { const v = get(e.s), a = (i ? i + MOVE : 0) * ST, l = out[out.length - 1]; if (l && l.text === v) return; if (l) l.b = a; out.push({ a, b: T, text: v, kind: kind(v) }); }); return out; };
      const entry = e => (!e.works ? 'nowhere' : g ? 'GA' : e.path.at(-2)), lanes = [{ label: 'AP', segs: runs(e => e.ap, () => 'done') }, { label: 'Exit', segs: runs(entry, v => (v === 'nowhere' ? 'gap' : 'path')) }, { label: 'IP', segs: runs(e => (e.works || !m.ev.at(-1) || e !== m.ev.at(-1).s ? e.ip : g ? 'none' : 'doesn’t fit'), v => (/^\d/.test(v) ? 'done' : 'gap')) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], q = p >= T ? 1 : p / ST - i, done = !i || q >= MOVE || !e.slip && q >= 0.1, st = done ? e.s : m.ev[i - 1].s, was = i ? m.ev[i - 1].s : st, on = {}, path = st.path || [];
        path.slice(1).forEach((b, k) => (on[topo.links.find(l => (l.a === b && l.b === path[k]) || (l.b === b && l.a === path[k])).id] = true));
        const V = VLAN(s.kind), view = { links: {}, nodes: {}, moving: [] };
        for (const l of topo.links) view.links[l.id] = { band: on[l.id], cost: l.id === 'WLC1-WLC2' || l.id.includes('GA') ? 'tunnel' : l.id.endsWith('-S1') ? `VLAN ${V[l.a]}` : '', cut: s.tunnel === 'down' && (l.id === 'WLC1-WLC2' || l.id === 'WLC2-GA') };
        for (const id in topo.nodes) { const r = st.role[id]; view.nodes[id] = { sel: pick === id, badge: id.startsWith('WLC') || id === 'GA' ? (r ? { 'Export Anchor': 'anchor', 'Export Foreign': 'foreign', Local: 'local' }[r] : 'no entry') : '', tone: r && r !== was.role[id] ? 'told' : r ? 'done' : '' }; }
        if (e.slip && q < MOVE) view.moving.push({ kind: 'slip', ...e.slip, p: Math.min(e.slip.lost ? 0.45 : 0.94, 0.06 + (q / MOVE) * 0.9), hollow: e.slip.lost });
        if (st.works && path.length && !(e.slip && q < MOVE)) { const k = path.length - 1, f = ((p * 0.42) % 1) * k, a = Math.min(k - 1, Math.floor(f)); view.moving.push({ kind: 'dot', from: path[a], to: path[a + 1], p: f - a }); }
        topo.update(view); fig.say(e.note, playing);
        const names = g ? ['WLC1', 'WLC2', 'GA'] : ['WLC1', 'WLC2'];
        fig.table(Kit.table(['Controller', 'Role for this client', g ? 'Guest VLAN' : 'Client VLAN'], names.map(id => ({ sel: pick === id, hot: st.role[id] !== was.role[id], cells: [id, st.role[id] || 'doesn’t know it', g ? (id === 'GA' ? '200, in the DMZ' : 'none, tunnel only') : V[id]] }))) + `<p class="none">${pick === 'S1' ? `S1 has the phone’s MAC address on the port to ${st.works ? entry(st) : 'WLC1, from before'}.` : pick && /^AP/.test(pick) ? `${pick} belongs to ${pick === 'AP1' ? 'WLC1' : 'WLC2'}. The phone is ${st.ap === pick ? '' : 'not '}on it.` : `The phone’s address is ${st.ip}. ${st.works ? `It enters the wired network at ${entry(st)}.` : 'No traffic passes at the moment.'}`}</p>`);
        const show = id => Kit.cli(id, 'show wireless client summary', st.role[id] ? [{ text: 'MAC Address     AP Name      Type  State  Role' }, { hot: st.role[id] !== was.role[id], text: `0200.0000.0b0b  ${(st.role[id] === 'Export Anchor' ? (id === 'GA' ? (st.ap === 'AP1' || !st.role.WLC2 ? '10.0.99.11' : '10.0.99.12') : '10.0.99.12') : id === 'WLC1' ? 'AP1' : 'AP2').padEnd(13)}WLAN  ${(st.works || id === 'WLC1' ? 'Run' : 'IP Learn').padEnd(7)}${st.role[id]}` }] : [{ text: 'Number of Clients: 0' }]);
        fig.cli((pick && st.role[pick] !== undefined ? [pick] : names).map(show).join('\n\n'));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T - 0.7 : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
