/* TTL of a neighbor's packets and of a forged one, hop by hop */
{
  const S = BgpSess, fig = Kit.mount('bgpsess-ttl', { read: true });
  if (fig) {
    const { $, player } = fig, s = { dist: 1, me: 'def', peer: 'def', look: 'R1' }, HOP = 0.9, LAB = { out: 'Out', back: 'Back', forged: 'Forged' };
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.08, y: 0.5 }, R2: { x: 0.31, y: 0.5 }, R3: { x: 0.54, y: 0.5 }, R4: { x: 0.77, y: 0.5 } }, hosts: [{ id: 'M', x: 0.95, y: 0.5 }], links: [['R1', 'R2'], ['R2', 'R3'], ['R3', 'R4'], ['R4', 'M']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { if (x === 'R1' || x === S.ROW[s.dist]) { s.look = x; player.show(); } }, onPacket: fig.choose });
    const load = at => {
      const m = S.ttl(s), { P } = m, hops = [], notes = []; let t = 0; if (s.look !== 'R1' && s.look !== P) s.look = 'R1';
      const part = m.legs.map(l => { const a = t; notes.push({ t, text: l.note, leg: l }); if (l.hops.length) { t += 0.5; l.hops.forEach((h, i) => { hops.push({ ...h, a: t, b: t + HOP, leg: l, i }); t += HOP; }); notes.push({ t, text: l.end, leg: l, done: true }); } const mid = t; t += 1; return { l, a, mid, b: t }; });
      const T = t, lanes = part.map(({ l, a, mid, b }) => ({ label: LAB[l.key], segs: !l.hops.length ? [{ a, b, kind: 'gap', text: 'none' }] : [...hops.filter(h => h.leg === l).map(h => ({ a: h.a, b: h.b, kind: 'work', text: String(h.ttl) })), l.ok ? { a: mid, b, kind: 'done', text: 'accepted' } : { a: mid, b, kind: 'gap', text: 'dropped' }] }));
      const draw = (p, playing) => {
        const last = p >= T - 1e-6, now = [...notes].reverse().find(n => n.t <= p + 1e-6), v = { links: {}, nodes: {}, moving: [] }, over = l => p >= part.find(x => x.l === l).mid - 1e-6;
        const up = m.up && over(m.back), EST = $('stage').clientWidth < 480 ? 'Estab' : 'Established'; if (up) for (let i = 0; i < m.dist; i++) v.links[`${S.ROW[i]}-${S.ROW[i + 1]}`] = { band: true };
        v.nodes.R1 = { badge: up ? EST : m.R.R1.near && m.dist > 1 ? 'Idle' : 'Active', tone: up ? 'done' : 'told', sel: s.look === 'R1' }; v.nodes[P] = { badge: up ? EST : m.R[P].near && m.dist > 1 ? 'Idle' : 'Active', tone: up ? 'done' : 'told', sel: s.look === P };
        const h = hops.find(h => p >= h.a && p < h.b), done = now.done && !last && now.leg;
        if (h && !last) v.moving.push({ kind: 'slip', key: `${h.leg.key}${h.i}`, hollow: h.leg.key === 'forged', from: h.from, to: h.to, p: 0.34 + 0.32 * ((p - h.a) / HOP), text: `TTL ${h.ttl}`, short: String(h.ttl) });
        else if (done && !done.ok) { const e = done.hops[done.hops.length - 1]; v.moving.push({ kind: 'dot', lost: true, from: e.from, to: e.to, p: 0.6 }); }
        topo.update(v); fig.say(now.text, playing);
        const res = l => (!over(l) ? '' : !l.hops.length ? 'nothing sent' : l.dead ? `dies at ${l.dead}` : `${l.arrives}, ${l.ok ? 'accepted' : 'dropped'}`);
        fig.table(Kit.table(['', 'R1', P], [['Setting', x => m.R[x].text], ['Sends with TTL', x => m.R[x].send], ['Accepts a TTL of', x => (m.R[x].min ? `${m.R[x].min} or more` : 'any')]].map(([n, f]) => ({ cells: [n, f('R1'), f(P)] })))
          + '<h4>What arrives</h4>' + Kit.table(['Packet', 'TTL on arrival'], [[`R1 to ${P}`, m.out], [`${P} to R1`, m.back], [`M to R1, forged as ${P}`, m.forged]].map(([n, l]) => ({ hot: now.leg === l && !!now.done, cells: [n, res(l)] }))));
        const x = s.look, o = x === 'R1' ? P : 'R1', r = m.R[x], blocked = r.near && m.dist > 1, peerIp = S.ADDR[o];
        fig.cli(Kit.cli(x, `show ip bgp neighbors ${peerIp}`, [{ text: `BGP neighbor is ${peerIp},  remote AS ${S.AS[o]}, external link` }, { text: `  BGP state = ${up ? 'Established' : blocked ? 'Idle' : 'Active'}`, hot: up }, ...(blocked ? [{ text: '  External BGP neighbor not directly connected.', hot: true }] : r.near ? [] : [{ text: `  External BGP neighbor may be up to ${{ mh2: 2, mh255: 255 }[x === 'R1' ? s.me : s.peer] || m.dist} hops away.` }]), ...(up ? [{ text: `Connection is ECN Disabled, Mininum incoming TTL ${r.min}, Outgoing TTL ${r.send}`, hot: true }] : [{ text: '  No active TCP connection' }])]));
        if (!playing) fig.packets(hops.filter(h => h.a <= p + 1e-6).reverse().map(h => ({ key: `${h.leg.key}${h.i}`, text: `${h.leg.key === 'forged' ? 'Forged SYN' : h.leg.kind === 'synack' ? 'SYN, ACK' : 'SYN'}, TTL ${h.ttl}`, sub: `${h.from} to ${h.to}` })), k => { const h = hops.find(h => `${h.leg.key}${h.i}` === k); return BgpSessPackets.hop(m, h.leg, h.i); }, JSON.stringify([s.dist, s.me, s.peer]));
      };
      player.load({ duration: T, stops: [...notes.map(n => n.t), T], lanes, axis: part.map(x => ({ t: x.a, text: { Out: 'R1 sends', Back: `${P} sends`, Forged: 'M sends' }[LAB[x.l.key]] })), draw }, at === 'forged' ? part[2].mid + 0.2 : at);
    };
    fig.set((k, v) => { s[k] = k === 'dist' ? +v : v; load(0); player.play(); });
    load('forged');
  }
}
