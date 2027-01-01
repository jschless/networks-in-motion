/* Three areas: the attached bit, leaking, and the overload bit */
{
  const M = IsisAreas, P = IsisPackets, { RS, LINKS, ROLE, GOAL } = M, fig = Kit.mount('isis-exit', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { leak: false, ol: 'none', cut: [], look: 'R1' }, cfg = () => ({ leak: s.leak, ol: s.ol, cut: [...s.cut] }), HOP = 0.9;
    const topo = new Kit.Topology($('stage'), { linkVerb: 'Cut', nodes: { R1: { x: 0.08, y: 0.52, up: 1 }, R2: { x: 0.28, y: 0.27, up: 1 }, R3: { x: 0.28, y: 0.77 }, R4: { x: 0.54, y: 0.27, up: 1 }, R5: { x: 0.7, y: 0.6 }, R6: { x: 0.93, y: 0.6 } },
      zones: [{ id: 'a', label: '49.0001', x0: 0, x1: 0.4 }, { id: 'b', label: '49.0002', x0: 0.4, x1: 0.6 }, { id: 'c', label: '49.0003', x0: 0.6, x1: 1 }], links: LINKS, onNode: r => { s.look = r; player.show(); },
      onLink: id => { const was = cfg(), k = LINKS.find(l => l.id === id), on = s.cut.includes(id); s.cut = on ? s.cut.filter(x => x !== id) : [...s.cut, id]; run(was, `The link from ${k.a} to ${k.b} ${on ? 'comes back' : 'fails'}.`); }, onPacket: fig.choose });
    const lid = (a, b) => [a, b].sort().join('-'), TYPE = { L1: 'i L1', L2: 'i L2', ia: 'i ia', 'L1*': 'i*L1' };
    const way = (db, r) => { const x = r === 'R6' ? null : M.find(db, r, GOAL); return r === 'R6' ? 'itself' : x ? `${x.type === 'L1*' ? 'default to' : 'via'} ${x.hop}, ${x.cost}` : 'none'; };
    let runs = 0, now;
    const run = (was, what, quiet) => { runs++; now = M.change(was || cfg(), cfg(), what, quiet); load(what ? 0 : 'ping'); if (what) player.play(); };
    const load = at => {
      const steps = now.steps; let T = 0;
      steps.forEach(x => { x.t = T; x.len = x.kind === 'flood' ? (Math.max(0, ...x.hops.map(h => h.n + 1)) * HOP + 0.5) : x.kind === 'ping' ? Math.max(1, x.v.go.path.length - 1) * 0.6 + 0.5 : x.kind === 'reply' ? Math.max(1, x.v.back.path.length - 1) * 0.6 + 0.5 : 1.2; T += x.len; });
      const segs = f => { const out = []; steps.forEach(x => { const [kind, text] = f(x), l = out[out.length - 1]; if (l && l.text === text) l.b = x.t + x.len; else out.push({ a: x.t, b: x.t + x.len, kind, text }); }); return out; };
      const lanes = [{ label: 'LSPs', segs: steps.filter(x => x.kind === 'flood').map(x => ({ a: x.t, b: x.t + x.len, kind: 'work', text: `level ${[...new Set(x.keys.map(k => k.split('/')[1]))].sort().join(' and ')}` })) },
        { label: 'R1 uses', segs: segs(x => { const f = M.find(x.was || x.db, 'R1', GOAL); return f ? ['path', `${f.type === 'ia' ? '' : 'default '}${f.hop}`] : ['gap', 'no route']; }) },
        { label: 'Ping', segs: steps.filter(x => x.kind === 'ping' || x.kind === 'reply').map(x => { const ok = x.kind === 'ping' ? x.v.go.ok : x.v.back.ok; return { a: x.t, b: x.t + x.len, kind: ok ? 'done' : 'gap', text: ok ? (x.kind === 'ping' ? 'arrives' : 'reply') : 'lost' }; }) }];
      const draw = (t, playing) => {
        const x = steps.filter(y => y.t <= t + 1e-6).pop(), q = Math.max(0, t - x.t), end = t >= T - 1e-6, db = x.was && q < x.len - 0.5 ? x.was : x.db, c = x.cfg, v = { links: {}, nodes: {}, moving: [] };
        const w = x.kind === 'reply' ? x.v.back : M.walk(db, c, 'R1', 'R6'), band = new Set(w.path.slice(1).map((r, i) => lid(r, w.path[i])));
        LINKS.forEach(l => (v.links[l.id] = { cost: `L${l.level}, ${l.cost}`, short: `L${l.level} ${l.cost}`, cut: c.cut.includes(l.id), band: x.kind !== 'flood' && band.has(l.id) }));
        RS.forEach(r => { const a = db[M.key(r, 1)]?.att, o = (db[M.key(r, 1)] || db[M.key(r, 2)]).ol; v.nodes[r] = { sel: r === s.look, tone: o || (x.kind === 'flood' && x.keys.some(k => k.startsWith(r))) ? 'told' : 'done', badge: o ? 'overload' : a ? 'attached' : ROLE[r].l.length > 1 ? 'not attached' : `L${ROLE[r].l[0]}` }; });
        if (x.kind === 'flood') x.hops.forEach((h, i) => { const u = q / HOP - h.n; if (u >= 0 && u < 1) v.moving.push({ kind: 'slip', key: 'f' + i, from: h.from, to: h.to, p: 0.2 + u * 0.6, text: `${h.key.split('/')[0]}’s LSP`, short: h.key.split('/')[0] }); });
        if ((x.kind === 'ping' || x.kind === 'reply') && !end) { const y = x.kind === 'ping' ? x.v.go : x.v.back, u = q / 0.6, i = Math.floor(u), n = y.path.length - 1; if (i < n) v.moving.push({ kind: 'dot', key: (x.kind === 'ping' ? 'p' : 'r') + i, from: y.path[i], to: y.path[i + 1], p: u - i }); else if (!y.ok) { const L = y.path[n], nx = LINKS.find(l => (l.a === L || l.b === L) && !y.path.includes(l.a === L ? l.b : l.a)); if (nx) v.moving.push({ kind: 'dot', lost: true, from: L, to: nx.a === L ? nx.b : nx.a, p: 0.42 }); } }
        topo.update(v); fig.say(x.text, playing);
        const old = steps[0].db;
        fig.table(Kit.table(['Router', 'Way to R6, cost', 'Way to R1, cost'], RS.map(r => { const b = r === 'R1' ? null : M.find(db, r, M.lo('R1')), bt = r === 'R1' ? 'itself' : b ? `${b.type === 'L1*' ? 'default to' : 'via'} ${b.hop}, ${b.cost}` : 'none'; return { sel: r === s.look, hot: db !== old && way(db, r) !== way(old, r), cells: [r, way(db, r), bt] }; })));
        const r = s.look, rt = M.routes(db, r), rows = Object.entries(rt).filter(([, y]) => y.type !== 'local').sort(([a], [b]) => (a === 'default' ? -1 : b === 'default' ? 1 : a < b ? -1 : 1)), ifn = (a, b) => 'GigabitEthernet0/' + (LINKS.filter(l => l.a === a || l.b === a).map(l => (l.a === a ? l.b : l.a)).sort().indexOf(b) + 1);
        const line = ([p, y]) => ({ hot: p === GOAL || p === 'default', text: `${TYPE[y.type].padEnd(9)}${p === 'default' ? '0.0.0.0/0' : p + '/32'} [115/${y.cost}] via 10.0.${[r[1], y.hop[1]].sort().join('')}.${y.hop[1]}, ${ifn(r, y.hop)}` });
        const dbOut = l => { const d = new Set([r, ...M.spread(c, M.key(r, l)).map(h => h.to)]); return [{ text: `IS-IS Level-${l} Link State Database:` }, { text: 'LSPID                 LSP Seq Num  LSP Checksum  LSP Holdtime/Rcvd      ATT/P/OL' }, ...RS.filter(z => db[M.key(z, l)] && d.has(z)).map(z => { const L = db[M.key(z, l)]; return { hot: x.kind === 'flood' && x.keys.includes(M.key(z, l)) && db === x.db, text: `${(z + '.00-00').padEnd(20)}${z === r ? '*' : ' '} 0x${L.seq.toString(16).padStart(8, '0').toUpperCase()}   0x${P.checksum(L).toString(16).padStart(4, '0').toUpperCase()}                1180/${z === r ? '*   ' : '1199'}         ${+L.att}/0/${+L.ol}` }; })]; };
        fig.cli(Kit.cli(r, 'show ip route isis', rows.length ? rows.map(line) : [{ text: '(no IS-IS routes)' }]) + '\n\n' + Kit.cli(r, 'show isis database', ROLE[r].l.flatMap(dbOut)));
        if (!playing) {
          const list = []; let first;
          steps.filter(y => y.t <= t + 1e-6).forEach((y, i) => {
            if (y.kind === 'flood') y.hops.filter(h => y !== x || q >= h.n * HOP - 1e-6).forEach(h => { const k = `f${y.hops.indexOf(h)}`; list.push({ key: y === x ? k : `${i}${k}`, h, y, text: `${h.key.split('/')[0]}’s level ${h.key.split('/')[1]} LSP`, sub: `${h.from} to ${h.to}` }); });
            if (y.kind === 'ping' || y.kind === 'reply') { const g = y.kind === 'ping' ? y.v.go : y.v.back; g.path.slice(1).forEach((z, n) => { if (y === x && q < n * 0.6 - 1e-6) return; const k = (y.kind === 'ping' ? 'p' : 'r') + n; list.push({ key: k, g, n, reply: y.kind === 'reply', text: y.kind === 'ping' ? 'Ping' : 'Ping reply', sub: `${g.path[n]} to ${z}` }); }); } });
          /* Nothing was flooded yet, so offer what R1 decides from: the LSPs of its area. */
          if (!list.some(z => z.h)) ['R3', 'R2'].forEach(z => { if (M.spf(x.db, 1, 'R1')[z]) list.push({ key: 'o' + z, own: x.db[M.key(z, 1)], text: `${z}’s level 1 LSP`, sub: 'in R1’s database' }); });
          const focus = L => (L.prefixes.some(z => z.down) ? 'Down bit and length' : 'Attached, overload and type'); first = (list.filter(z => z.own).pop() || [...list].reverse().find(z => z.h))?.key;
          const show = [...list].reverse().slice(0, 12); if (!show.some(z => z.key === first)) first = show[0]?.key;
          fig.packets(show, k => { const z = list.find(o => o.key === k); return z.own ? P.areaLsp(z.own, z.own.id, 'R1', focus(z.own)) : z.h ? P.areaLsp(z.y.db[z.h.key], z.h.from, z.h.to, z.y.db[z.h.key].nbrs.length !== z.y.was[z.h.key].nbrs.length ? 'LSP ID' : focus(z.y.db[z.h.key])) : P.leg(z.g.path, z.n, z.reply); }, `${runs}|${steps.indexOf(x)}`, first);
        }
      };
      player.load({ duration: T, stops: [...steps.map(x => x.t), T], lanes, axis: steps.map((x, i) => ({ t: x.t, text: String(i + 1) })), draw }, at === 'ping' ? steps.find(x => x.kind === 'ping').t + 1.33 : at);
    };
    fig.set((k, v) => { const was = cfg(); if (k === 'leak') { s.leak = v === 'on'; run(was, s.leak ? 'You configure leaking on R2 and R3.' : 'You remove the leaking from R2 and R3.'); }
      if (k === 'ol') { s.ol = v; run(was, 'Overload', true); } });
    $('fix').onclick = () => { if (!s.cut.length) return; const was = cfg(), many = s.cut.length > 1; s.cut = []; run(was, many ? 'All links come back.' : 'The link comes back.'); };
    run(null, null);
  }
}
