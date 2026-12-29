/* LDP follows OSPF on a link that comes back, and what happens to traffic in between */
{
  const { recover, lib, entry, next, addr, LO, PORT, N, MAXCOST, ENDS } = Mpls, fig = Kit.mount('mpls-ldp', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'none', sync: 'off', detour: 'up', follow: 'out', look: 'P1' }, ST = 3.2, RS = ['PE1', 'P1', 'P2', 'PE2', 'P3'];
    const links = [['A', 'PE1'], ['PE1', 'P1'], ['P1', 'P2'], ['P2', 'PE2'], ['PE2', 'B'], ['P1', 'P3'], ['P3', 'P2']].map(([a, b]) => ({ id: a + '-' + b, a, b })), id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const topo = new Kit.Topology($('stage'), { nodes: { PE1: { x: 0.21, y: 0.7 }, P1: { x: 0.36, y: 0.32, up: 1 }, P2: { x: 0.64, y: 0.32, up: 1 }, PE2: { x: 0.79, y: 0.7 }, P3: { x: 0.5, y: 0.8 } }, hosts: [{ id: 'A', x: 0.05, y: 0.7 }, { id: 'B', x: 0.95, y: 0.7 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const NAME = { hello: ['Hello', 'Hello'], syn: ['TCP SYN', 'SYN'], synack: ['SYN, ACK', 'S/A'], ack: ['ACK', 'ACK'], init: ['Initialization', 'Init'], initka: ['Init, KeepAlive', 'Init'], ka: ['KeepAlive', 'KA'], map: ['Labels', 'Labels'] }, tag = p => (p.labels.length ? 'label ' + p.labels[0].label : 'plain IP');
    const ok = f => f.end === 'delivered', fate = f => (ok(f) ? 'arrives' : f.end === 'noroute' && f.at[1] === 'E' ? `no route at ${f.at}` : `lost at ${f.at}`);
    const load = at => {
      const m = recover(s), n = m.steps.length, T = n * ST, L = 'P1-P2', way = x => (s.follow === 'lo' ? x.lo : x.out), direct = f => f.hops.some(h => h.from === 'P1' && h.to === 'P2');
      const merge = f => { const out = []; m.steps.forEach((x, i) => { const g = f(x, i), l = out[out.length - 1]; if (l && l.text === g.text && l.kind === g.kind) l.b += ST; else out.push({ a: i * ST, b: (i + 1) * ST, ...g }); }); return out; };
      const up = x => x.net.links[L].up, ldp = x => (!up(x) ? 'down' : x.tcp === 'up' ? (x.net.maps['P1<P2'] ? 'labels' : 'session') : x.tcp === 'TCP' ? 'TCP' : x.hello.length === 2 ? 'found' : x.hello.length ? 'alone' : 'none');
      const traffic = f => x => { const r = f(x); return ok(r) ? { kind: 'path', text: direct(r) ? 'direct' : 'detour' } : { kind: 'gap', text: 'lost' }; };
      const lanes = [{ label: 'OSPF', segs: merge(x => (!up(x) ? { kind: 'gap', text: 'down' } : x.max ? { kind: 'wait', text: 'max cost' } : { kind: 'done', text: 'Full' })) }, { label: 'LDP', segs: merge(x => { const k = ldp(x); return { kind: { down: 'gap', none: 'gap', alone: 'gap', labels: 'done' }[k] || 'wait', text: k }; }) }, { label: 'A to B', segs: merge(traffic(x => x.out)) }, { label: 'Ping', segs: merge(traffic(x => x.lo)) }];
      const all = m.steps.flatMap((x, i) => x.msgs.map((g, j) => ({ g, i, j, key: `m${i}.${j}` })));
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), x = m.steps[i], w = m.steps[i - 1] || x, q = p >= T - 1e-6 ? 1 : Math.max(0, Math.min(1, p / ST - i)), f = way(x), v = { links: {}, nodes: {}, moving: [] };
        for (const l of links) { const e = x.net.links[l.id]; v.links[l.id] = e ? { cost: e.up ? e.cost : '', short: e.cost === MAXCOST ? 'max' : undefined, cut: !e.up } : {}; }
        if (ok(f)) f.hops.forEach(h => (v.links[id(h.from, h.to)].band = true));
        for (const r of RS) v.nodes[r] = { sel: s.look === r };
        for (const r of ['P1', 'P2']) { const has = x.net.maps[`${r}<${r === 'P1' ? 'P2' : 'P1'}`]; v.nodes[r].badge = !up(x) ? '' : has ? 'has labels' : 'no labels'; v.nodes[r].tone = has ? 'done' : ''; }
        /* Data runs through the whole step. Messages take turns. */
        if (q < 1) {
          const H = f.hops.length, a = Math.min(H + 0.6, q * (H + 0.7)), b = Math.floor(a);
          if (b < H) v.moving.push({ kind: 'dot', key: `d${i}.${b}`, from: f.hops[b].from, to: f.hops[b].to, p: 0.2 + 0.6 * (a - b) });
          const M = x.msgs.length, c = Math.min(M - 1e-9, q * M), g = x.msgs[Math.floor(c)];
          if (g) { const k = g.hops.length, z = Math.min(k - 1e-9, Math.min(1, (c % 1) / 0.88) * k), y = g.hops[Math.floor(z)], dead = g.lost && z > k - 0.35; if (!(dead && !ok(f) && q > 0.8)) v.moving.push(dead ? { kind: 'dot', lost: true, from: y.from, to: y.to, p: 0.72 } : { kind: 'slip', key: `m${i}.${Math.floor(c)}`, text: NAME[g.type][0], short: NAME[g.type][1], from: y.from, to: y.to, p: 0.28 + 0.44 * (z % 1) }); }
        }
        if (!ok(f) && (q > 0.8 || q >= 1)) { const e = f.hops[f.hops.length - 1]; v.nodes[f.at] = { ...v.nodes[f.at], badge: 'no route', tone: '' }; if (e) v.moving.push({ kind: 'dot', lost: true, from: e.from, to: e.to, p: 0.76 }); }
        topo.update(v); fig.say(x.note, playing);

        const nh = next(x.net, 'P1', 'PE2')?.nh, l = Object.fromEntries(lib(x.net, 'P1', 'PE2').map(e => [e.from, e.label])), chg = (a, b) => a !== b, was = lib(w.net, 'P1', 'PE2').length;
        const oldnh = next(w.net, 'P1', 'PE2')?.nh, row = r => ({ hot: (r === 'P2' && l.P2 !== undefined && was !== Object.keys(l).length) || (nh === r && oldnh !== nh), cells: [r, l[r] === undefined ? 'none yet' : l[r], r === nh ? 'yes' : 'no'] });
        fig.table('<h4>P1’s choices for PE2</h4>' + Kit.table(['Neighbor', 'Its label', 'OSPF uses it'], [row('P2'), ...(m.det ? [row('P3')] : []), row('PE1')]) + '<h4>Who gets through</h4>' + Kit.table(['Traffic', 'Now'], [['A to B', 'out'], ['B to A', 'back'], ['PE1 pings PE2’s loopback', 'lo']].map(([t, k]) => ({ hot: chg(fate(x[k]), fate(w[k])), cells: [t, fate(x[k])] }))));

        const R = s.look, far = R === 'PE2' ? 'PE1' : 'PE2', e = entry(x.net, R, far), oe = entry(w.net, R, far), line = text => ({ text }), int = y => PORT[R][y].replace('Gi', 'GigabitEthernet');
        const core = Object.keys(PORT[R]).filter(y => N[y]), sees = y => { const k = [R, y].sort().join(); if (k !== 'P1,P2') return x.net.links[ENDS[R + '-' + y] ? R + '-' + y : y + '-' + R].up; return up(x) && x.hello.includes(y); };
        const out = [line('Local      Outgoing   Prefix           Outgoing   Next Hop'), line('Label      Label      or Tunnel Id     interface'), ...(e ? [{ hot: !oe || oe.out !== e.out || oe.nh !== e.nh, text: `${String(e.local).padEnd(11)}${(e.out === 'pop' ? 'Pop Label' : e.out === 'none' ? 'No Label' : String(e.out)).padEnd(11)}${(LO[far] + '/32').padEnd(17)}${PORT[R][e.nh].padEnd(11)}${addr(e.nh, R)}` }] : [line(`(no route to ${LO[far]})`)]), line(''), line(`${R}# show mpls ldp discovery | begin Interfaces`), line('    Interfaces:')];
        for (const y of core) { if (R === 'P2' && y === 'P1' && s.fault === 'off') continue; const on = sees(y); out.push({ hot: y !== undefined && [R, y].sort().join() === 'P1,P2' && x.hello.length !== w.hello.length, text: `        ${int(y)} (ldp): xmit${on ? '/recv' : ''}` }); if (on) out.push(line(`            LDP Id: ${LO[y]}:0`)); }
        out.push(line(''), line(`${R}# show mpls ldp neighbor | include Peer`));
        const peers = core.filter(y => ([R, y].sort().join() === 'P1,P2' ? x.tcp === 'up' : sees(y))); peers.forEach(y => out.push({ hot: x.tcp !== w.tcp && [R, y].sort().join() === 'P1,P2', text: `    Peer LDP Ident: ${LO[y]}:0; Local LDP Ident ${LO[R]}:0` }));
        fig.cli(Kit.cli(R, `show mpls forwarding-table ${LO[far]}`, out));

        if (!playing) {
          const msgs = all.filter(o => o.i <= i).reverse().map(o => ({ key: o.key, text: NAME[o.g.type][0], sub: `${o.g.from} to ${o.g.to}${o.g.lost ? (o.g.type === 'hello' ? ', ignored' : ', dropped') : o.g.hops.length > 1 ? ' via P3' : ''}` }));
          const data = f.hops.map((h, j) => ({ key: `d${i}.${j}`, text: `Ping, ${tag(h.pkt)}`, sub: `${h.from} to ${h.to}${!ok(f) && j === f.hops.length - 1 ? ', then lost' : ''}` })).reverse();
          fig.packets([...msgs, ...data], k => { const [a, b] = k.slice(1).split('.').map(Number); if (k[0] === 'd') return MplsPackets.hop(way(m.steps[a]).hops[b]); const c = all.findIndex(o => o.key === k); return MplsPackets.ldp(all[c].g, all.slice(0, c).map(o => o.g).filter(g => !g.lost)); }, JSON.stringify([s.fault, s.sync, s.detour, s.follow]), x.msgs.length ? `m${i}.${x.msgs.length - 1}` : data[0]?.key);
        }
      };
      player.load({ duration: T, stops: m.steps.map((x, i) => i * ST).concat(T), lanes, axis: m.steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, Math.min(at, T));
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(ST * 1.6);
  }
}
