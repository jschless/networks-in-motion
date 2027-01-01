/* One loopback spreads through a fabric, under four AS number plans */
{
  const F = Fabric, fig = Kit.mount('fabric-plan', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { plan: 'own', multi: 'relax', event: 'leaf', look: 'L2' }, LEN = { up: 2.6, late: 2.6, use: 3, shock: 2.2, end: 3 }, NET = '10.255.0.3/32';
    const links = ['S1', 'S2'].flatMap(a => ['L1', 'L2', 'L3'].map(b => ({ id: `${b}-${a}`, a: b, b: a }))), lid = (a, b) => (a[0] === 'L' ? `${a}-${b}` : `${b}-${a}`);
    const topo = new Kit.Topology($('stage'), { nodes: { S1: { x: 0.3, y: 0.18, sw: 1, up: 1 }, S2: { x: 0.7, y: 0.18, sw: 1, up: 1 }, L1: { x: 0.13, y: 0.76, sw: 1 }, L2: { x: 0.5, y: 0.76, sw: 1 }, L3: { x: 0.87, y: 0.76, sw: 1 } }, links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const load = at => {
      const m = F.story(s), scope = JSON.stringify([s.plan, s.event]); let T = 0; m.steps.forEach(x => { x.t = T; x.d = LEN[x.kind]; T += x.d; });
      const all = m.steps.flatMap((x, i) => x.msgs.map((y, j) => ({ ...y, i, key: `${i}.${j}` }))), list = all.map(({ from, to, path, refused }) => ({ from, to, path, refused })), ROWS = ['L1', 'L2', 'S1', 'S2'];
      const lanes = ROWS.map(n => { const out = []; let seen = false; m.steps.forEach(x => { const u = m.inUse(x.held, n), any = x.held[n].length; seen = seen || any; if (!seen) return; const len = u.length && x.held[n].find(r => r.from === u[0]).path.length, far = n[0] === 'L' ? len > 2 : len > 1, text = u.length ? `${u.join(', ')}${far ? `, ${len} ASs` : ''}` : any ? 'refused' : 'gone', l = out[out.length - 1]; if (l && l.text === text) l.b = x.t + x.d; else out.push({ a: x.t, b: x.t + x.d, kind: !u.length ? 'gap' : far ? 'loop' : 'path', text }); }); return { label: n, segs: out }; });
      lanes.push({ label: 'BGP', segs: m.steps.filter(x => x.msgs.length).map(x => ({ a: x.t, b: x.t + x.d, kind: 'work', text: `${x.msgs.length} sent` })) });
      const draw = (p, playing) => {
        let i = m.steps.findIndex(x => p < x.t + x.d - 1e-6); const fin = i < 0; if (fin) i = m.steps.length - 1;
        const x = m.steps[i], was = m.steps[i - 1], q = fin ? 1 : Math.max(0, (p - x.t) / x.d), v = { links: {}, nodes: {}, moving: [] }, dead = n => x.down === 'leaf' && n === 'L3', cut = id => (x.down === 'link' && id === 'L3-S2') || (x.down === 'leaf' && id.startsWith('L3'));
        links.forEach(l => (v.links[l.id] = { cut: cut(l.id) }));
        for (const w of x.flow || []) w.slice(1).forEach((b, k) => (v.links[lid(w[k], b)].band = true));
        for (const n of F.FIVE) { const u = n === 'L3' ? ['self'] : m.inUse(x.held, n); v.nodes[n] = { sel: s.look === n, badge: dead(n) ? 'no power' : `AS ${m.as(n)}`, tone: dead(n) ? '' : u.length ? 'done' : '' }; }
        x.msgs.forEach((y, j) => { if (q < 0.93) v.moving.push({ kind: 'slip', key: `${i}.${j}`, from: y.from, to: y.to, p: (lid(y.from, y.to) === 'L1-S2' ? 0.06 : 0.22) + 0.5 * Math.min(1, q / 0.85), hollow: !!y.refused && q > 0.8, ...(y.path ? { text: y.path.length < 3 ? y.path.join(' ') : `${y.path.length} ASs`, short: `${y.path.length} AS` } : { text: 'withdraw', short: 'gone' }) }); });
        if (!fin) for (const w of x.flow || []) { if (w.length === 1) { v.moving.push({ kind: 'dot', lost: true, from: w[0], to: 'S1', p: 0.25 }); continue; } for (const d of [0, 0.3]) { const u = (q / 0.95 - d) * 1.5 * (w.length - 1); if (u < 0 || u >= w.length - 1) continue; const k = Math.floor(u); v.moving.push({ kind: 'dot', key: 'd', from: w[k], to: w[k + 1], p: 0.18 + (u - k) * 0.64 }); } }
        topo.update(v); fig.say(x.note, playing);

        const rows = ROWS.flatMap(n => { const u = m.inUse(x.held, n), old = was ? was.held[n] : []; return x.held[n].map(r => ({ hot: !old.some(y => y.from === r.from && y.path.join() === r.path.join()), sel: s.look === n, cells: [n, r.from, r.path.join(' '), r.refused ? 'refused' : u.includes(r.from) ? 'in use' : 'spare'] })); });
        fig.table(`<h4>Paths to L3’s loopback</h4>` + Kit.table(['Held by', 'From', 'AS path', 'Use'], rows.length ? rows : [{ hot: !!was, cells: ['nobody', '', '', ''] }]) + `<p class="none">BGP messages about it so far: ${m.steps.slice(0, i + 1).reduce((a, y) => a + y.msgs.length, 0)}.</p>`);

        const L = s.look, have = L === 'L3' ? [] : x.held[L].filter(r => !r.refused), u = L === 'L3' ? [] : m.inUse(x.held, L), out = [];
        if (dead(L)) out.push({ text: '(no answer)' });
        else if (L === 'L3') out.push({ text: '     Network          Next Hop         Metric LocPrf Weight Path' }, { text: ` *>   ${NET}    0.0.0.0               0         32768 i` });
        else if (!have.length) out.push({ hot: !!x.held[L].length, text: '% Network not in table' });
        else { out.push({ text: '     Network          Next Hop         Metric LocPrf Weight Path' }); have.sort((a, b) => a.path.length - b.path.length).forEach((r, j) => out.push({ hot: !(was ? was.held[L] : []).some(y => y.from === r.from && y.path.join() === r.path.join()), text: ` *${r.from === u[0] ? '>' : u.includes(r.from) ? 'm' : ' '}   ${(j ? '' : NET).padEnd(17)}${F.IP(r.from, L).padEnd(34)}0 ${r.path.join(' ')} i` })); }
        fig.cli(Kit.cli(L, `show bgp ipv4 unicast | begin Network`, out));

        if (!playing) { const now = all.filter(y => y.i <= i).reverse(), pick = now.find(y => y.i === i && y.refused) || now.find(y => y.i === i && y.path) || now[0];
          fig.packets(now.map(y => ({ key: y.key, text: y.path ? `Path ${y.path.join(' ')}` : 'Withdrawal', sub: `${y.from} to ${y.to}${y.refused ? ', refused' : ''}` })), k => FabricPackets.plan(list, all.findIndex(y => y.key === k), scope), scope, pick?.key); }
      };
      player.load({ duration: T, stops: m.steps.map(x => x.t).concat(T), lanes, axis: m.steps.map((x, i) => ({ t: x.t, text: { use: 'traffic', shock: s.event === 'leaf' ? 'L3 dies' : 'cut', end: 'end' }[x.kind] || String(m.steps.slice(0, i + 1).filter(y => y.msgs.length).length) })), draw }, at === 'hunt' ? m.steps.find(x => x.kind === 'late').t + 2.6 + 1.3 : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('hunt');
  }
}
