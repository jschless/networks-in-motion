/* One broadcast, one answer and one ping in a LAN made of pseudowires */
{
  const M = L2vpn, fig = Kit.mount('l2vpn-lan', { read: true });
  if (fig) {
    const { $, player } = fig, s = { what: 'none', from: 'A', look: 'PE1' }, ST = 1.7, LABEL = { ask: 'question', answer: 'answer', ping: 'ping' };
    const base = [['A', 'PE1'], ['B', 'PE2'], ['C', 'PE3'], ['PE1', 'PE2'], ['PE1', 'PE3'], ['PE2', 'PE3']], X = { A: 0.07, PE1: 0.29, PE2: 0.69, B: 0.93, PE3: 0.69, C: 0.93 }, Y = { A: 0.5, PE1: 0.5, PE2: 0.24, B: 0.24, PE3: 0.74, C: 0.74 };
    /* Two drawings, with and without the private cable. Only one is visible. */
    const draws = [false, true].map(cable => { const host = document.createElement('div'); $('stage').append(host); const links = (cable ? [...base, ['B', 'C']] : base).map(([a, b]) => ({ id: a + '-' + b, a, b }));
      return { host, links, topo: new Kit.Topology(host, { nodes: Object.fromEntries(M.PES.map(id => [id, { x: X[id], y: Y[id], up: id === 'PE2' ? 1 : 0 }])), hosts: ['A', 'B', 'C'].map(id => ({ id, x: X[id], y: Y[id] })), links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose }) }; });
    const load = at => {
      const m = M.lan(s), n = m.steps.length, T = n * ST, { topo, links } = draws[+m.cable], id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id; draws.forEach((d, i) => (d.host.hidden = i !== +m.cable));
      const seg = []; m.steps.forEach((o, i) => { const g = { start: null, end: m.storm ? { kind: 'loop', text: 'and on' } : m.ok ? { kind: 'path', text: 'works' } : { kind: 'gap', text: 'no answer' }, ask: { kind: m.storm && o.n > 3 ? 'loop' : 'done', text: m.storm && o.n > 3 ? 'circling' : 'question' }, answer: { kind: 'done', text: 'answer' }, ping: { kind: 'done', text: 'ping' } }[o.kind]; if (!g) return; const l = seg[seg.length - 1]; if (l && l.text === g.text) l.b += ST; else seg.push({ a: i * ST, b: (i + 1) * ST, ...g }); });
      const after = i => (m.steps[i + 1] || m.steps[i]).got, copies = []; m.steps.forEach((o, i) => { const t = String(['A', 'B', 'C'].reduce((x, h) => x + after(i)[h], 0)), l = copies[copies.length - 1]; if (l && l.text === t) l.b += ST; else copies.push({ a: i * ST, b: (i + 1) * ST, kind: 'done', text: t }); });
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), o = m.steps[i], w = m.steps[i - 1] || o, q = p >= T - 1e-6 ? 1 : Math.max(0, Math.min(1, (p / ST - i) / 0.8)), v = { links: {}, nodes: {}, moving: [] };
        links.forEach(l => (v.links[l.id] = {})); if (s.what === 'pw') v.links['PE2-PE3'].cut = true; if (m.cable) { v.links['B-C'].cost = 'cable'; if (m.blocked) v.links['B-C'].block = [m.blocked]; }
        if (m.ok && (o.kind === 'ping' || o.kind === 'end')) [[s.from, M.AT[s.from]], [M.AT[s.from], 'PE3'], ['PE3', 'C']].forEach(([a, b]) => (v.links[id(a, b)].band = true));
        M.PES.forEach(x => { const k = Object.keys(o.mac[x]).length; v.nodes[x] = { sel: s.look === x, badge: s.what === 'tree' ? (x === 'PE1' ? 'root site' : 'leaf site') : `${k} address${k === 1 ? '' : 'es'}` }; });
        const seen = new Set(); if (o.wave.length && (q < 1 || p >= T - 1e-6 || o.kind !== 'end')) o.wave.forEach((x, j) => { const k = x.from + x.to; if (seen.has(k)) return; seen.add(k); v.moving.push({ kind: 'dot', key: `${i}.${j}`, from: x.from, to: x.to, p: 0.22 + 0.56 * q }); });
        o.held.forEach(h => { if (h.why === 'leaf' && q > 0.6) v.moving.push({ kind: 'dot', lost: true, from: h.at, to: h.to, p: 0.3 }); });
        topo.update(v); fig.say(o.note, playing);

        const where = (pe, h, x) => (x === undefined ? 'unknown' : x === M.SITE[pe] ? 'own port' : `via ${x}`), g = after(i), g0 = i ? after(i - 1) : m.steps[0].got;
        fig.table('<h4>Where each PE thinks the sites are</h4>' + Kit.table(['', ...M.PES], ['A', 'B', 'C'].map(h => ({ hot: M.PES.some(pe => o.mac[pe][h] !== w.mac[pe][h]), cells: [h, ...M.PES.map(pe => where(pe, h, o.mac[pe][h]))] }))) + '<h4>Frames delivered so far</h4>' + Kit.table(['To A', 'To B', 'To C'], [{ hot: ['A', 'B', 'C'].some(h => g[h] !== g0[h]), cells: [g.A, g.B, g.C] }]) + (m.storm ? `<p class="none">Addresses that moved in a table: ${o.moved}</p>` : ''));
        const pe = s.look, line = text => ({ text }), peers = m.ports[pe].filter(x => M.PES.includes(x)), LOOP = { PE1: '10.255.0.1', PE2: '10.255.0.2', PE3: '10.255.0.3' };
        const rows = Object.entries(o.mac[pe]).sort().map(([h, x]) => ({ hot: w.mac[pe][h] !== x, text: `   0   0200.0000.0${h}0${h} forward dynamic   ${x === M.SITE[pe] ? 'GigabitEthernet0/0/0.EFP10' : `CUST-A, neighbor ${LOOP[x]}`}` }));
        fig.cli(Kit.cli(pe, 'show bridge-domain 10', [line(`Bridge-domain 10 (${peers.length + 1} ports in all)`), line('State: UP                    Mac learning: Enabled'), line('Aging-Timer: 300 second(s)'), line('    GigabitEthernet0/0/0 service instance 10'), ...peers.map(x => line(`    vfi CUST-A neighbor ${LOOP[x]} 10`)), line('   AED MAC address    Policy  Tag       Pseudoport'), ...(rows.length ? rows : [line('   (nothing learned yet)')])]));
        if (!playing) { const list = m.steps.slice(0, i + 1).flatMap((x, a) => (x.kind === 'end' ? [] : x.wave.map((y, j) => ({ key: `${a}.${j}`, text: `The ${LABEL[x.kind]}`, sub: `${y.from} to ${y.to}`, a })))).slice(-14).reverse(), now = list.filter(x => x.a === i), nice = now.find(x => { const [a, j] = x.key.split('.'), y = m.steps[a].wave[j]; return M.SITE[y.from] && M.SITE[y.to]; }); fig.packets(list, k => { const [a, j] = k.split('.').map(Number); return L2vpnPackets.copy(m.steps[a].wave[j], m.steps[a].kind); }, JSON.stringify([s.what, s.from]), (nice || now[0] || list[0])?.key); }
      };
      player.load({ duration: T, stops: m.steps.map((x, i) => i * ST).concat(T), lanes: [{ label: 'Frame', segs: seg }, { label: 'Copies', segs: copies }], axis: m.steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, Math.min(at, T));
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(ST * 3.4);
  }
}
