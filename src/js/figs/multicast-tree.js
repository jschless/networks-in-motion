/* PIM sparse mode: the shared tree, the Register tunnel and the move to the source tree */
{
  const M = Multicast, fig = Kit.mount('multicast-tree', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { rp: 'R2', who: 'AB', mode: 'switch', fault: 'none', look: 'R3' }, HOP = 0.9;
    const links = [['S', 'R1'], ...M.LINKS, ['R4', 'A'], ['R5', 'B']].map(([a, b]) => ({ id: `${a}-${b}`, a, b })), id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.2, y: 0.5 }, R2: { x: 0.4, y: 0.17, up: 1 }, R3: { x: 0.4, y: 0.82 }, R4: { x: 0.76, y: 0.17, up: 1 }, R5: { x: 0.76, y: 0.82 }, R6: { x: 0.64, y: 0.5 } }, hosts: [{ id: 'S', x: 0.05, y: 0.5 }, { id: 'A', x: 0.95, y: 0.17 }, { id: 'B', x: 0.95, y: 0.82 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const NAME = { hello: 'hello', igmp: 'join', join: 'join', stuck: 'stuck', register: 'register', native: 'native', switch: 'switch', prune: 'prune', data: 'data', end: '' }, KIND = { stuck: 'gap', data: 'done', register: 'done', end: 'done' }, long = i => i.replace('Gi', 'GigabitEthernet');
    const load = at => {
      const m = M.tree(s), T = m.end, n = m.ev.length, blank = Object.fromEntries(M.ROUTERS.map(r => [r, { star: null, sg: null, rpt: [] }]));
      const phase = []; m.ev.forEach(e => { const text = NAME[e.phase], l = phase[phase.length - 1], kind = KIND[e.phase] || 'work'; if (l && l.text === text && l.kind === kind) l.b = e.b; else phase.push({ a: e.a, b: e.b, kind, text }); });
      const life = w => { if (!m.who.includes(w)) return []; const out = [], put = (a, kind, text) => { const l = out[out.length - 1]; if (l && l.text === text) return; if (l) l.b = a; out.push({ a, b: T, kind, text }); }; m.ev.forEach(e => { if (e.kind === 'igmp' && e.from === w) put(e.a, 'wait', 'waiting'); if (e.kind === 'data') put(e.a + (e.data.got[w] ? e.data.hops.find(h => h.to === w).b * HOP : 1), e.data.got[w] ? 'done' : 'gap', { shared: 'shared tree', source: 'source tree', none: 'nothing' }[e.data.on[w]]); }); return out; };
      const lanes = [{ label: 'Step', segs: phase }, { label: 'A gets', segs: life('A') }, { label: 'B gets', segs: life('B') }];
      const draw = (t, playing) => {
        let i = m.ev.findIndex(e => t < e.b - 1e-6); if (i < 0) i = n - 1;
        const e = m.ev[i], prev = i ? m.ev[i - 1].after : blank, u = Math.max(0, t - e.a) / (e.kind === 'data' ? HOP : 1), q = Math.min(1, Math.max(0, t - e.a) / 2.1), here = e.kind === 'data' ? u >= e.data.end : e.kind === 'stuck' || q >= 1, now = here ? e.after : prev;
        const v = { links: {}, nodes: {}, moving: [] }, on = new Set(), lastData = m.ev.slice(0, i + 1).filter(x => x.kind === 'data').pop();
        const useful = (h, D) => h.end !== 'rpf' && h.end !== 'refused' && h.end !== 'spare' && (h.to in M.LAST || h.from === 'S' || D.hops.some(x => x.from === h.to && x !== h));
        if (lastData) lastData.data.hops.forEach(h => { if ((lastData !== e || h.a <= u) && useful(h, lastData.data)) (h.path || [h.from, h.to]).forEach((x, k, l) => k && on.add(id(l[k - 1], x))); });
        links.forEach(l => (v.links[l.id] = { band: on.has(l.id) }));
        Object.assign(v.links['R1-R5'], s.fault === 'move' ? { cost: 'cost 1, no PIM', short: 'cost 1' } : { cost: 'backup, no PIM', short: 'no PIM' }); if (s.fault === 'pim') Object.assign(v.links['R1-R3'], { cost: 'no PIM', short: 'no PIM' });
        M.ROUTERS.forEach(r => { const x = now[r]; v.nodes[r] = { sel: s.look === r, badge: r === m.RP && !m.ssm ? 'RP' : r === 'R1' ? 'first hop' : Object.entries(M.LAST).some(([w, l]) => l === r && m.who.includes(w)) ? 'last hop' : '', tone: x.sg && !x.sg.rptOnly && (x.sg.oil.length || x.sg.reg) ? 'done' : x.star ? 'told' : '' }; });
        const pkts = MulticastPackets.step(m, e);
        if (e.kind === 'hello') e.slips.forEach(([a, b]) => q < 1 && v.moving.push({ kind: 'slip', key: `${i}.${a}${b}`, from: a, to: b, p: 0.3 + 0.4 * q, text: 'Hello', short: 'Hi' }));
        else if (e.kind === 'stuck') { const via = e.what === 'star' ? m.rpfRP(e.at) : m.rpfS(e.at); if (via) v.moving.push({ kind: 'dot', lost: true, from: e.at, to: via, p: 0.27 }); }
        else if (e.kind === 'data') e.data.hops.forEach((h, k) => {
          if (u < h.a) return; const f = (u - h.a) / (h.b - h.a);
          if (h.reg) { if (f < 1) { const x = f * (h.path.length - 1), j = Math.min(h.path.length - 2, Math.floor(x)); v.moving.push({ kind: 'slip', key: `${i}.h${k}`, from: h.path[j], to: h.path[j + 1], p: 0.2 + 0.6 * (x - j), text: 'Register', short: 'Reg' }); } else if (h.end === 'refused') v.moving.push({ kind: 'dot', lost: true, from: h.path[h.path.length - 2], to: h.to, p: 0.7 }); return; }
          if (f < 1) v.moving.push({ kind: 'dot', key: `${i}.h${k}`, from: h.from, to: h.to, p: f }); else if (h.end === 'rpf') v.moving.push({ kind: 'dot', lost: true, from: h.from, to: h.to, p: 0.55 }); });
        else if (e.from) { const path = e.path || [e.from, e.to], x = q * (path.length - 1), j = Math.min(path.length - 2, Math.floor(x)); v.moving.push({ kind: 'slip', key: `${i}.m`, from: path[j], to: path[j + 1], p: 0.37 + 0.24 * (x - j), text: { igmp: 'IGMP report', join: e.what === 'star' ? 'Join (*,G)' : 'Join (S,G)', prune: e.what === 'rpt' ? 'Prune (S,G,rpt)' : 'Prune (S,G)', stop: 'Register-Stop' }[e.kind], short: { igmp: 'IGMP', join: 'Join', prune: 'Prune', stop: 'Stop' }[e.kind] }); }
        topo.update(v); fig.say(e.note, playing);

        const from = (x, r) => (!x.iif ? (r === m.RP ? 'the RP is here' : 'no route to the RP') : x.iif === 'S' ? 'S' : x.up === null && x.iif ? `${x.iif}, but no PIM` : x.iif), to = l => l.join(', ') || 'nobody', rows = [], same = (a, b) => JSON.stringify(a) === JSON.stringify(b), seen = x => x && [x.iif, x.up, x.oil, x.reg, x.rptOnly], drops = r => e.kind === 'data' && e.data.hops.some(h => h.end === 'rpf' && h.to === r && u >= h.b);
        M.ROUTERS.forEach(r => { const x = now[r], o = prev[r]; if (x.star) rows.push({ sel: r === s.look, hot: !same(seen(x.star), seen(o.star)), cells: [`${r} (*,G)`, from(x.star, r), to(x.star.oil)] });
          if (x.sg) rows.push({ sel: r === s.look, hot: drops(r) || !same(seen(x.sg), seen(o.sg)), cells: [`${r} (S,G)`, x.sg.rptOnly ? 'pruned' : from(x.sg, r), [...x.sg.oil, ...(x.sg.reg ? ['Register tunnel'] : [])].join(', ') || 'nobody'] }); });
        const done = m.ev.slice(0, i + (here ? 1 : 0)).filter(x => x.kind === 'data').pop(), final = done && done.data === m.final;
        fig.table((rows.length ? Kit.table(['Entry', 'Comes from', 'Goes to'], rows) : '<p class="none">No router has an entry yet.</p>') + '<h4>The last packet</h4>' + (done && m.who.length ? Kit.table(['Receiver', 'Copies', 'Tree'], m.who.map(w => ({ hot: e === done, cells: [w, done.data.got[w], { shared: 'shared', source: 'source', none: 'none' }[done.data.on[w]] + (final && m.links[w] ? `, ${m.links[w]} links (best ${m.best[w]})` : '')] }))) : `<p class="none">${m.who.length ? 'S hasn’t sent anything yet.' : 'No receivers.'}</p>`));

        const L = s.look, x = now[L], hot = !same(x, prev[L]), out = [], line = (text, h) => out.push({ text, hot: h }), ifs = (l, h) => { if (!l.length) return line('  Outgoing interface list: Null', h); line('  Outgoing interface list:'); l.forEach(y => line(`    ${long(M.PORT[L][y])}, Forward/Sparse, 00:01:04/00:02:58`, h)); };
        const iif = (x, up) => `  Incoming interface: ${x && x !== 'S' ? long(M.PORT[L][x]) : x === 'S' ? long(M.PORT.R1.S) : 'Null'}, RPF nbr ${up ? M.addr(up, L) : '0.0.0.0'}`;
        const local = m.who.filter(w => M.LAST[w] === L).length > 0;
        if (!x.star && !x.sg) line(`Group ${m.G} not found`);
        else {
          if (!m.ssm) { const h = !same(x.star, prev[L].star), y = x.star || { iif: m.rpfRP(L), up: m.nbr(L, m.rpfRP(L)), oil: [] };
            line(`(*, ${m.G}), 00:01:04/stopped, RP ${M.loop(m.rpOf(L))}, flags: S${s.mode === 'switch' && local ? 'J' : ''}${y.oil.length ? '' : 'P'}${local ? 'C' : ''}${L === 'R1' ? 'F' : ''}`, h); line(iif(y.iif, y.up), h); ifs(y.oil, h); }
          if (x.sg) { const y = x.sg, h = !same(y, prev[L].sg), rp = y.rptOnly, spt = rp || y.spt; line(''); line(`(${M.S}, ${m.G}), 00:01:04/00:02:26, flags: ${m.ssm ? 's' : ''}${y.oil.length ? '' : 'P'}${L === 'R1' && !m.ssm ? 'F' : ''}${local && !m.ssm && s.mode === 'switch' ? 'J' : ''}${spt ? 'T' : ''}${m.ssm && local ? 'I' : ''}`, h); line(iif(m.rpfS(L), m.nbr(L, m.rpfS(L))) + (y.reg ? ', Registering' : ''), h); ifs(y.oil, h); }
        }
        fig.cli(Kit.cli(L, `show ip mroute ${m.G}`, out.map(o => ({ ...o, hot: o.hot && hot }))));

        if (!playing) {
          const cur = pkts.filter(p => p.a === undefined || p.a <= u).reverse().map(p => ({ ...p, key: `${i}.${p.key}` })), old = m.ev.slice(1, i).map((x, k) => ({ x, k: k + 1 })).filter(o => o.x.kind !== 'end' && o.x.kind !== 'stuck').reverse().map(o => { const l = MulticastPackets.step(m, o.x), p = l.find(y => y.text === 'Register') || l[0]; return { ...p, key: `${o.k}.${p.key}` }; });
          const list = [...cur, ...old].slice(0, 12), star = cur.find(p => /dropped/.test(p.sub)) || cur.find(p => p.text === 'Register') || cur[0];
          fig.packets(list, k => { const [j, key] = k.split('.'); return MulticastPackets.step(m, m.ev[+j]).find(p => p.key === key).make(); }, JSON.stringify([s.rp, s.who, s.mode, s.fault]), star?.key);
        }
      };
      const drop = m.ev.find(e => e.kind === 'data' && e.data.hops.some(h => h.end === 'rpf'));
      player.load({ duration: T, stops: [...m.ev.map(e => e.b - 0.02).slice(0, -1), T], lanes, axis: m.ev.map((e, i) => ({ t: e.a, text: String(i + 1) })), draw }, at === 'drop' && drop ? drop.b - 0.05 : at === 'drop' ? 0 : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load('drop');
  }
}
