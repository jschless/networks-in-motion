/* Two exits, two directions, two different deciders */
{
  const X = BgpPathExits, fig = Kit.mount('bgppath-exits', { read: true });
  if (fig) {
    const { $, player } = fig, s = { ...X.BASE, pre: '3' }; let look = 'P2';
    const links = [['H', 'R1'], ['R1', 'R2'], ['R1', 'P1'], ['R2', 'P2'], ['P1', 'P2'], ['P1', 'X'], ['P2', 'X'], ['X', 'S'], ['P2', 'T']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.27, y: 0.26 }, R2: { x: 0.27, y: 0.8 }, P1: { x: 0.58, y: 0.26, up: 1 }, P2: { x: 0.58, y: 0.8 }, X: { x: 0.83, y: 0.36, up: 1 } }, hosts: [{ id: 'H', x: 0.07, y: 0.26 }, { id: 'S', x: 0.95, y: 0.62 }, { id: 'T', x: 0.83, y: 0.8 }], links,
      zones: [{ id: 'us', x0: 0, x1: 0.41, label: 'We, AS 65000' }, { id: 'prov', x0: 0.41, x1: 0.7, label: 'Providers' }, { id: 'rest', x0: 0.7, x1: 1, label: 'Others' }], onNode: x => { look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id, OUT = ['R1', 'R2'], STEP = BgpPath.STEP;
    const load = at => {
      const m = X.story(s), T = m.end, two = s.to === 'two', when = k => m.ev.find(e => e.key === k), DIR = [['out', 'H to S'], ['inS', 'S to H'], ['inT', 'T to H']];
      const lanes = DIR.map(([k, label]) => ({ label, segs: [{ a: when(k).a, b: T, kind: 'path', text: `link ${m.links[k]}` }] }));
      lanes.push({ label: 'BGP', segs: m.ev.filter(e => e.send.length).map(e => ({ a: e.a + 0.1, b: e.b - 0.1, kind: 'work', text: e.send[0].pfx === X.OURS ? 'ours' : 'S' })) });
      const draw = (t, playing) => {
        const i = Math.max(0, m.ev.findLastIndex(e => e.a <= t + 1e-6)), e = m.ev[i], q = t >= T - 1e-6 ? 1 : Math.min(1, (t - e.a) / (e.b - e.a) / 0.92), v = { links: {}, nodes: {}, moving: [] };
        const band = new Set(e.move ? e.move.slice(1).map((x, j) => id(x, e.move[j])) : []); links.forEach(l => (v.links[l.id] = { band: band.has(l.id) }));
        v.links['R1-P1'].cost = 'link 1'; v.links['R2-P2'].cost = 'link 2'; v.links['P1-P2'].cost = two ? 'peers' : 'iBGP';
        for (const n of ['R1', 'R2', 'P1', 'P2', 'X']) v.nodes[n] = { sel: n === look, tone: e.at === n ? 'told' : '' };
        v.nodes.R2.badge = { none: '', lp: 'sets LP 200', weight: 'weight 200' }[s.pref]; v.nodes.P1.badge = 'AS 65010'; v.nodes.P2.badge = 'AS ' + m.P2; v.nodes.X.badge = '65030';
        e.send.forEach((x, j) => { if (q < 1) v.moving.push({ kind: 'slip', key: `${i}.${j}`, from: x.from, to: x.to, p: 0.25 + 0.45 * q, text: x.text, short: x.text.replace(/^65000 /, '').replace(' via ', ' ') }); });
        if (e.move) { const n = e.move.length - 1, z = Math.min(n - 1e-6, q * n), j = Math.floor(z); v.moving.push({ kind: 'dot', from: e.move[j], to: e.move[j + 1], p: q >= 1 ? 0.8 : z - j }); }
        topo.update(v); fig.say(e.note, playing);

        const known = (r, w) => i >= m.ev.findIndex(x => x.key === { R1: 'inside', R2: 'learn', P1: 'provider', P2: 'provider', X: 'x' }[r]), on = k => m.ev.findIndex(x => x.key === k) <= i;
        const who = { out: ['R1', m.r.R1], inS: ['X', m.r.X], inT: ['P2', m.r.P2] }, by = d => ({ type: 'eBGP over iBGP', as: 'AS path length', lp: 'local preference', med: 'MED', age: 'age', weight: 'weight', igp: 'metric' }[d.by] || STEP[d.by]?.name || 'only path');
        fig.table(Kit.table(['Traffic', 'Link', 'Who decided, and how'], DIR.map(([k, n]) => ({ hot: e.key === k, cells: [n, on(k) ? String(m.links[k]) : '…', on(k) ? `${who[k][0]}, ${by(who[k][1])}` : 'not yet'] })))
          + '<h4>What each setting moved</h4>' + (m.tried.length ? Kit.table(['Setting', 'Moved'], m.tried.map(x => ({ hot: e.key === 'end' && !x.moved.length && !x.shared, cells: [x.n, on('end') ? x.shared ? (x.k === 'pre' ? x.shared.map(z => m.NAME[z]).join(', ') : 'would do the same alone') : x.moved.map(z => m.NAME[z]).join(', ') || 'nothing' : '…'] }))) : '<p class="none">Nothing is set. Change something above.</p>'));
        const ours = !OUT.includes(look), r = m.r[look], pfx = ours ? X.OURS : X.WORLD, out = [];
        if (!known(look)) out.push({ text: '% Network not in table' });
        else { const l = r.list; out.push({ text: `BGP routing table entry for ${pfx}` }, { text: `Paths: (${l.length} available, best #${l.findIndex(p => p.id === r.best) + 1}, table default)` });
          l.forEach(p => out.push({ text: `  ${p.as.join(' ')}` }, { text: `    ${p.peer}${p.ext ? '' : ' (metric 10)'} from ${p.peer} (${p.rid})` }, { hot: p.id === r.best, text: `      Origin IGP${p.med !== null ? `, metric ${p.med}` : ''}, localpref ${p.lp}${p.weight ? `, weight ${p.weight}` : ''}, valid, ${p.ext ? 'external' : 'internal'}${p.id === r.best ? ', best' : ''}` })); }
        fig.cli(Kit.cli(look, `show bgp ipv4 unicast ${pfx}`, out));
        if (!playing) { const sent = m.ev.slice(0, i + 1).flatMap((x, a) => x.send.map((y, b) => ({ key: `${a}.${b}`, y }))).reverse(), here = sent.find(x => x.key.startsWith(i + '.')); fig.packets(sent.map(({ key, y }) => ({ key, text: `UPDATE, ${y.pfx === X.OURS ? 'our prefix' : 'S’s prefix'}`, sub: `${y.from} to ${y.to}` })), k => { const [a, b] = k.split('.'); return BgpPathPackets.hop(m.ev[a].send[b]); }, JSON.stringify(s), here?.key || sent.find(x => x.y.from === 'R2' && x.y.to === 'P2')?.key); }
      };
      player.load({ duration: T, stops: m.ev.map(e => e.a).concat(T), lanes, axis: m.ev.map(e => ({ t: e.a, text: { announce: 'announce', provider: 'P2', x: 'X', learn: 'learn', inside: 'iBGP', out: 'out', inS: 'S in', inT: 'T in', end: 'result' }[e.key] })), draw }, typeof at === 'string' ? when(at).a + 2 : at);
    };
    const NEXT = { pref: ['R1', 'learn'], pre: ['P2', 'announce'], med: ['P2', 'announce'], p2: ['P2', 'announce'], to: ['P2', 'announce'] };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; look = NEXT[k][0]; const from = X.story(s).ev.find(e => e.key === NEXT[k][1]).a; load(from); player.play(); });
    load('inT');
  }
}
