/* One outside route spreads over iBGP. First the sessions, then the same routers on their real links. */
{
  const I = Ibgp, fig = Kit.mount('ibgp-spread', { read: true });
  if (fig) {
    const { $, player } = fig, s = { mesh: 'partial', nh: 'self', clients: 'all', core: 'bgp', cut: [], down: [], look: 'R4' }, ST = 2.2;
    const nodes = () => ({ ISP: { x: 0.07, y: 0.5 }, R1: { x: 0.27, y: 0.5 }, R2: { x: 0.47, y: 0.26, up: 1 }, R3: { x: 0.5, y: 0.82 }, R4: { x: 0.72, y: 0.32, up: 1 }, R5: { x: 0.9, y: 0.62 } });
    const topo = {}, make = (key, links, label, onLink) => { const box = document.createElement('div'); $('stage').append(box); topo[key] = { box, t: new Kit.Topology(box, { nodes: nodes(), links: [{ a: 'ISP', b: 'R1' }, ...links].map(l => ({ id: I.sid(l), a: l.a, b: l.b })), zones: [{ id: 'as', x0: 0.17, x1: 1, label }], onNode: x => { s.look = x; player.show(); }, onLink, onPacket: fig.choose, linkVerb: 'Cut' }) }; };
    const line = (t, a, b) => t.links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const flip = (list, id) => (list.includes(id) ? list.filter(x => x !== id) : [...list, id]);
    const wire = id => { s.down = flip(s.down, id); load(id === 'ISP-R1' ? 0 : 4 * ST); player.play(); };
    for (const k in I.MESH) make(k, I.MESH[k], 'AS 65000: iBGP sessions', id => { if (id === 'ISP-R1') return wire(id); s.cut = flip(s.cut, id); load(ST); player.play(); });
    make('links', I.WIRES.map(([a, b]) => ({ a, b })), 'AS 65000: real links', wire);
    const load = at => {
      const m = I.spread(s), n = m.ev.length, T = n * ST, scope = JSON.stringify([s.mesh, s.nh, s.clients, s.core, s.cut, s.down]), NB = x => !m.net.R[x].bgp;
      const kind = (i, x) => (NB(x) ? ['gap', 'no BGP'] : m.ev[i].state[x].best ? ['done', 'usable'] : m.ev[i].state[x].paths.length ? ['loop', 'unusable'] : i < 2 && n > 1 ? ['wait', ''] : ['gap', 'no route']);
      const lanes = I.FIVE.map(x => { const segs = []; m.ev.forEach((e, i) => { const [k, text] = kind(i, x), l = segs[segs.length - 1]; if (l && l.text === text && l.kind === k) l.b = (i + 1) * ST; else segs.push({ a: i * ST, b: (i + 1) * ST, kind: k, text }); }); return { label: x, segs }; });
      lanes.push({ label: 'Pings', segs: m.ev.map((e, i) => ({ e, i })).filter(o => o.e.pkt).map(({ e, i }) => ({ a: i * ST, b: (i + 1) * ST, kind: e.pkt.end === 'out' ? 'path' : 'gap', text: `${e.pkt.from} ${e.pkt.end === 'out' ? 'out' : 'lost'}` })) });
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], q = p >= T - 1e-6 ? 1 : Math.max(0, Math.min(1, (p / ST - i) / 0.72)), key = e.view === 'links' ? 'links' : s.mesh, v = { links: {}, nodes: {}, moving: [], zones: [] }, prev = m.ev[Math.max(0, i - 1)];
        for (const k in topo) topo[k].box.hidden = k !== key;
        const t = topo[key].t;
        t.links.forEach(l => { const o = (v.links[l.id] = {}); if (l.id === 'ISP-R1') o.cut = s.down.includes(l.id); else if (key === 'links') Object.assign(o, { cost: I.WIRES.find(w => w[0] + '-' + w[1] === l.id)[2], cut: s.down.includes(l.id) });
          else { const x = m.net.sessions.find(z => I.sid(z) === l.id); o.cut = !m.net.up(x); if (s.mesh === 'rr') Object.assign(o, x.clients.length ? { cost: 'client' } : { cost: 'non-client', short: 'non' }); } });
        I.FIVE.forEach(x => { const st = e.state[x]; v.nodes[x] = { sel: s.look === x, tone: st.best ? 'done' : '', badge: NB(x) ? 'no BGP' : st.best ? 'usable' : st.paths.length ? 'unusable' : i >= 2 ? 'no route' : '' }; }); v.nodes.ISP = { sel: s.look === 'ISP' };
        if (q < 1) e.msgs.forEach(x => v.moving.push({ kind: 'slip', key: 'm' + (x.ext ? 'x' : m.net.log.indexOf(x)), from: x.from, to: x.to, p: 0.2 + 0.6 * q, text: `via ${x.ext ? '192.0.2.1' : x.path.nh}`, short: x.ext || x.path.nh.startsWith('192') ? 'via ISP' : 'via R1' }));
        if (e.pkt) { const h = e.pkt.hops, k = h.length - 1, out = e.pkt.end === 'out';
          if (out) for (let j = 0; j < k; j++) v.links[line(t, h[j], h[j + 1])].band = true;
          if (out || q * k < k - 0.25) { const j = Math.min(k - 1, Math.floor(q * k)); if (k) v.moving.push({ kind: 'dot', key: `d${e.pkt.n}.${j}`, from: h[j], to: h[j + 1], p: out && q >= 1 ? 0.7 : q * k - j }); }
          else { const a = h[k - 1] || h[0], b = h[k - 1] ? h[k] : m.net.igp[h[0]].first.R1 || I.WIRES.map(w => (w[0] === h[0] ? w[1] : w[1] === h[0] ? w[0] : null)).find(Boolean); v.moving.push({ kind: 'dot', lost: true, from: a, to: b, p: h[k - 1] ? 0.75 : 0.25 }); } }
        t.update(v); t.links.forEach(l => t.L && t.L[l.id].g.setAttribute('aria-label', `${v.links[l.id].cut ? 'Restore' : 'Cut'} the ${key === 'links' || l.id === 'ISP-R1' ? 'link' : 'session'} between ${l.a} and ${l.b}`)); fig.say(e.note, playing);

        const pings = m.ev.slice(0, i + 1).filter(x => x.pkt).map(x => x.pkt), ping = x => { const f = pings.find(y => y.from === x); return f ? (f.end === 'out' ? 'out' : f.at === x ? 'dropped' : `lost at ${f.at}`) : ''; };
        fig.table(Kit.table(['Router', 'From', 'Next hop', 'Usable', 'Ping'], I.FIVE.map(x => { const st = e.state[x], o = st.best || st.paths[0], was = prev.state[x]; return { sel: s.look === x, hot: i > 0 && (st.paths.length !== was.paths.length || !!st.best !== !!was.best) || (e.pkt && e.pkt.from === x), cells: [x, NB(x) ? 'no BGP' : o ? o.from : 'nobody', o ? o.nh : '', o ? (st.best ? 'yes' : 'no') : '', ping(x)] }; }))
          + `<p class="none">${m.net.sessions.length} iBGP sessions here. A full mesh of 5 routers has 10, and one of 100 has 4,950.</p>`);
        const L = s.look, told = m.ev.slice(0, i + 1).some(x => x.msgs.some(y => y.from === L));
        fig.cli(L === 'ISP' ? Kit.cli('ISP', 'show ip bgp summary', [{ text: 'Neighbor        V           AS  Up/Down  State/PfxRcd' }, { text: `192.0.2.2       4        65000  ${s.down.includes('ISP-R1') ? '00:00:04 Idle' : '02:14:07        0'}` }])
          : Kit.cli(L, `show ip bgp ${I.PREFIX.split('/')[0]}`, m.net.show(L, e.state, told).map(text => ({ text, hot: /inaccessible|Originator|not in table|not active/.test(text) }))));
        if (!playing) {
          const list = []; m.ev.slice(0, i + 1).forEach(x => { x.msgs.forEach(y => list.unshift({ key: y.ext ? 'mx' : 'm' + m.net.log.indexOf(y), text: 'UPDATE', sub: `${y.from} to ${y.to}` })); if (x.pkt) for (let j = 0; j < x.pkt.hops.length - 1; j++) list.unshift({ key: `d${x.pkt.n}.${j}`, text: `Ping from ${x.pkt.from}’s host`, sub: `${x.pkt.hops[j]} to ${x.pkt.hops[j + 1]}` }); });
          fig.packets(list, k => { if (k === 'mx') return IbgpPackets.update(m.net, m.ev[0].msgs[0], scope); if (k[0] === 'm') return IbgpPackets.update(m.net, m.net.log[+k.slice(1)], scope); const [a, j] = k.slice(1).split('.').map(Number); return IbgpPackets.data(m.ev.find(x => x.pkt?.n === a).pkt, j); }, scope);
        }
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, Math.min(at, T));
    };
    fig.set((k, v) => { s[k] = v; if (k === 'mesh') s.cut = []; if (k === 'clients' && s.mesh !== 'rr') { s.mesh = 'rr'; s.cut = []; $('set').querySelector('input[name="ibgp-spread-mesh"][value="rr"]').checked = true; } load(0); player.play(); });
    load(2.9 * ST);
  }
}
