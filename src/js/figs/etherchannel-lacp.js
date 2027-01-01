/* LACP brings up a bundle */
{
  const { bundle, tree, LINK } = Lag, { Topology } = Kit, fig = Kit.mount('lag-lacp', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2, s = { mode1: 'active', mode2: 'active', fault: 'cable', alone: 'no', look: 'S1' };
    /* One node per port, so that parallel cables stay apart. The miswired version is a second drawing. */
    const Y = { 1: 0.15, 2: 0.48, 3: 0.81 }, build = miswired => {
      const box = document.createElement('div'); $('stage').append(box);
      const nodes = { S1: { x: 0.09, y: 0.48, sw: 1 }, S2: { x: 0.91, y: miswired ? 0.31 : 0.48, sw: 1 } }, links = [];
      if (miswired) nodes.S3 = { x: 0.91, y: Y[3], sw: 1 };
      for (const i of LINK) { const b = i === 3 && miswired ? 'Gi21' : 'Gi1' + i; nodes['Gi' + i] = { x: 0.325, y: Y[i], sw: 1, up: i === 1 }; nodes[b] = { x: 0.675, y: Y[i], sw: 1, up: i === 1 };
        links.push({ id: `S1-Gi${i}`, a: 'S1', b: 'Gi' + i }, { id: 'c' + i, a: 'Gi' + i, b }, { id: b + '-up', a: b, b: b === 'Gi21' ? 'S3' : 'S2' }); }
      const topo = new Topology(box, { nodes, links, hosts: [{ id: 'A', at: 'S1', x: 0.09, y: 0.81 }, ...(miswired ? [{ id: 'B', at: 'S2', x: 0.91, y: 0.06 }] : [{ id: 'B', at: 'S2', x: 0.91, y: 0.81 }])], onPacket: fig.choose,
        onNode: n => { s.look = n[0] === 'S' ? n : n.length === 3 ? 'S1' : n === 'Gi21' ? 'S3' : 'S2'; player.show(); } });
      return { box, topo };
    };
    const views = [build(false), build(true)], NAME = { looking: 'listening', waiting: 'settling', synced: 'in sync', bundled: 'bundled', suspended: 'suspended', alone: 'standalone', static: 'mode on' };
    const KIND = { looking: 'wait', waiting: 'wait', synced: 'work', bundled: 'path', static: 'path', suspended: 'gap', alone: 'done' }, FLAG = { looking: 'w', waiting: 'w', synced: 'w', bundled: 'P', static: 'P', suspended: 's', alone: 'I' };
    const load = at => {
      const r = bundle({ ...s, alone: s.alone === 'yes' }), n = r.steps.length, T = n * ST, bad = s.fault === 'cable';
      if (s.look === 'S3' && !bad) s.look = 'S2';
      views.forEach((v, i) => (v.box.style.display = !!i === bad ? '' : 'none'));
      const { topo } = views[+bad], turn = r.steps.map((x, i) => (i + (x.kind === 'pdu' ? 0.9 : 0)) * ST);
      const lanes = ['a', 'b'].flatMap(e => LINK.map(i => { const k = e + i, segs = [{ a: 0, kind: KIND[r.steps[0].before[k].st], text: NAME[r.steps[0].before[k].st] }];
        r.steps.forEach((x, j) => { const st = x.ports[k].st, l = segs[segs.length - 1]; if (NAME[st] !== l.text) { l.b = turn[j]; segs.push({ a: turn[j], kind: KIND[st], text: NAME[st] }); } }); segs[segs.length - 1].b = T;
        return { label: r.ports[k].name, segs: segs.filter(x => x.b > x.a) }; }));
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST)), x = r.steps[i], q = p >= T ? 1 : (p - i * ST) / ST, P = p >= turn[i] ? x.ports : x.before, was = i ? r.steps[i - 1].ports : x.before, v = { links: {}, nodes: {}, moving: [] }, data = x.kind === 'frames' || x.kind === 'copies', role = tree(P);
        const live = k => role.get(P[k]) === 'forwarding';
        for (const l of LINK) { const a = P['a' + l], b = P['b' + l], use = live('a' + l) && live('b' + l);
          v.links['c' + l] = { band: use && (a.st !== 'alone' || data), block: [a, b].filter(z => z.st === 'suspended' || role.get(z) === 'discarding').map(z => z.name), cost: l === 3 && s.fault === 'speed' ? '100 Mb/s' : '', short: l === 3 && s.fault === 'speed' ? '100M' : '' };
          for (const z of [a, b]) v.nodes[z.name] = { badge: role.get(z) === 'discarding' ? 'STP blocks' : NAME[z.st], tone: z.st === 'bundled' || z.st === 'static' ? 'done' : z.st === 'synced' ? 'told' : '', sel: false }; }
        for (const w of ['S1', 'S2', 'S3']) v.nodes[w] = { sel: w === s.look };
        if (q < 0.92) {
          if (x.kind === 'pdu') x.msgs.forEach((m, k) => v.moving.push({ kind: 'slip', key: 'm' + i + '.' + k, from: m.from, to: m.to, p: 0.28 + (q / 0.92) * 0.44, text: 'LACPDU', short: 'LACP', hollow: !m.heard }));
          if (x.kind === 'frames') x.flows.forEach((f, k) => { const e = Math.min(0.85, 0.15 + (q / 0.92) * 0.75); v.moving.push({ kind: 'dot', key: 'f' + k, from: f.from, to: f.to, p: e, lost: f.lost && e > 0.7 }); });
          if (x.kind === 'copies') { const N = Math.max(...x.hops.map(h => h.round)) + 1, w = Math.min(N - 1, Math.floor((q / 0.92) * N)), e = (q / 0.92) * N - w; x.hops.filter(h => h.round === w).forEach(h => v.moving.push({ kind: 'dot', key: 'b', from: h.from, to: h.to, p: 0.15 + e * 0.7, lost: h.lost && e > 0.75 })); }
        }
        topo.update(v); fig.say((x.kind === 'pdu' || x.kind === 'wait' || x.kind === 'timeout' ? `${x.at} s. ` : '') + x.note, playing);
        const mine = Object.entries(P).filter(([, z]) => z.sw === s.look), sys = q => Object.keys(Lag.SYS).find(k => Lag.SYS[k] === q);
        fig.table(`<h4>${s.look}’s ports</h4>` + Kit.table(['Port', 'Status', 'Partner', 'Why'], mine.map(([k, z]) => ({ hot: z.st !== was[k].st && p >= turn[i], cells: [z.name, role.get(z) === 'discarding' ? 'blocked by STP' : NAME[z.st], z.partner ? `${sys(z.partner.sys)}, key ${z.partner.key}` : z.lacp ? 'none yet' : 'not asked', z.why] }))));
        const groups = [...new Set(mine.map(([, z]) => z.key))], row = g => { const m = mine.filter(([, z]) => z.key === g), up = m.some(([, z]) => 'bundled static'.includes(z.st)), on = (s.look === 'S1' ? s.mode1 : s.mode2) === 'on';
          return { hot: m.some(([k, z]) => z.st !== was[k].st) && p >= turn[i], text: `${String(g).padEnd(7)}${`Po${g}(S${up ? 'U' : 'D'})`.padEnd(16)}${(on ? '-' : 'LACP').padEnd(12)}${m.map(([, z]) => `${z.name.replace('Gi', 'Gi1/0/')}(${FLAG[z.st]})`).join('  ')}` }; };
        fig.cli(Kit.cli(s.look, 'show etherchannel summary', [{ text: 'Flags:  D - down        P - bundled in port-channel' }, { text: '        I - stand-alone s - suspended' }, { text: '        S - Layer2      U - in use' }, { text: '        w - waiting to be aggregated' }, { text: '' }, { text: 'Group  Port-channel    Protocol    Ports' }, { text: '------+---------------+-----------+-------------------------------' }, ...groups.map(row)]));
        if (!playing) {
          const list = []; let first;
          if (x.kind === 'copies') { list.push({ key: 'b', text: 'ARP request', sub: `broadcast from ${r.traffic.spread.find(z => z.hops === x.hops)?.from === 'S2' ? 'B' : 'A'}` }); }
          if (data) r.traffic.flows.forEach((f, k) => list.push({ key: 'f' + k, text: `Flow ${f.dir === 'S1' ? 'A to B' : 'B to A'}, ${f.n + 1}`, sub: `${f.from} to ${f.to}${f.lost ? ', lost' : ''}` }));
          r.steps.slice(0, i + 1).map((y, j) => ({ y, j })).reverse().forEach(({ y, j }) => y.msgs.forEach((m, k) => { const key = `m${j}.${k}`; list.push({ key, text: 'LACPDU', sub: `${m.from} to ${m.to}, state 0x${m.pdu.bits.toString(16).padStart(2, '0')}` }); if (first === undefined && (!['key', 'cable'].includes(s.fault) || m.link === 3 && m.from !== 'Gi3')) first = key; }));
          fig.packets(list, k => { if (k === 'b') return LagPackets.cast(r.traffic.spread.find(z => z.hops === x.hops)?.from || 'S1'); if (k[0] === 'f') return LagPackets.flow(r.traffic.flows[k.slice(1)]); const [j, m] = k.slice(1).split('.'), g = r.steps[j].msgs[m]; return LagPackets.fromBundle(g, g.link === 3 && g.from !== 'Gi3' ? { key: 'Actor key', cable: 'Actor system ID' }[s.fault] : undefined); }, JSON.stringify([s.mode1, s.mode2, s.fault, s.alone, x.kind === 'copies']), x.kind === 'copies' ? 'b' : first);
        }
      };
      player.load({ duration: T, stops: r.steps.map((x, i) => i * ST).concat(T), lanes, axis: r.steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'third' ? 2.5 * ST : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('third');
  }
}
