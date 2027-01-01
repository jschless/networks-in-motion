/* One bundle to two switches, and what each failure does */
{
  const { mlag, talks, usable } = Lag, { Topology } = Kit, fig = Kit.mount('lag-mlag', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { fail: 'peerlink', look: 'N2' }, KEEP = 'mgmt';
    const topo = new Topology($('stage'), { nodes: { [KEEP]: { x: 0.5, y: 0.08, sw: 1 }, N1: { x: 0.2, y: 0.42, sw: 1, up: 1 }, N2: { x: 0.8, y: 0.42, sw: 1, up: 1 }, A: { x: 0.5, y: 0.83, sw: 1 } }, hosts: [{ id: 'P', at: 'N1', x: 0.05, y: 0.42 }, { id: 'Q', at: 'N2', x: 0.95, y: 0.42 }, { id: 'H', at: 'A', x: 0.2, y: 0.83 }],
      links: [{ id: 'k1', a: 'N1', b: KEEP }, { id: 'k2', a: KEEP, b: 'N2' }, { id: 'pl', a: 'N1', b: 'N2' }, { id: 'N1-A', a: 'N1', b: 'A' }, { id: 'N2-A', a: 'N2', b: 'A' }], onNode: n => { if (n !== KEEP) { s.look = n; player.show(); } }, onPacket: fig.choose });
    const NOTES = {
      member: ['The cable from A to N1 fails. A moves its flows to N2 and keeps the bundle. Frames for A that reach N1 now cross the peer link and N2 delivers them. While both ports are up, N2 never sends a frame from the peer link out of a vPC port.'],
      keepalive: ['The keepalive path fails. The peer link still works, so both switches keep their roles and ports. Nothing is lost, but the pair can no longer tell a dead peer from a dead peer link.'],
      peerlink: ['The peer link fails. The two can’t share MAC and ARP tables any more, but N2 still hears N1’s keepalives.', 'N2 concludes that N1 is alive. N2 is the secondary, so it shuts its vPC ports, and A sends everything to N1.'],
      primary: ['N1 loses power. N2 sees the peer link and the keepalive stop together.', 'N2 concludes that N1 is dead. It takes over as operational primary and leaves its vPC ports up.'],
      split: ['The keepalive path fails first. Nothing visible happens. An alarm should go off here.', 'Later the peer link fails too. N2 now sees exactly what it would see if N1 had died.', 'N2 takes over while N1 is still working. Both are primary, both keep their ports up, and both still send the same LACP system ID, so A can’t tell.'] };
    const AFTER = { none: 'A hashes flows to either peer. A frame for a server on the other peer crosses the peer link.', member: 'Every conversation works through N2. The peer link now carries the traffic that used to go straight to N1.', keepalive: 'Traffic is the same as before. This is why the keepalive needs its own alarm.',
      peerlink: 'H still reaches P through N1. Q is connected only to N2, so it is cut off. That is the price of avoiding split brain, and the reason to connect every server to both peers.', primary: 'H still reaches Q through N2. P was connected only to N1 and is gone with it.', split: 'Whether a conversation works now depends on the hash. Flows to Q that A sends to N1 die there, and so do flows to P that land on N2. Here that is half of them.' };
    const load = at => {
      const st = mlag(s.fail), steps = [{ kind: 'lacp', s: st[0], d: 2, note: 'N1 and N2 both send LACPDUs with the system ID 00:23:04:ee:be:0a, which belongs to the pair. A sees one partner on two cables and bundles them.' }, { kind: 'data', s: st[0], d: 5, note: AFTER.none }];
      st.slice(1).forEach((x, i) => steps.push({ kind: 'event', s: x, was: st[i], d: 2.4, note: NOTES[s.fail][i] })); if (st.length > 1) steps.push({ kind: 'data', s: st[st.length - 1], d: 5, note: AFTER[s.fail] });
      let T = 0; steps.forEach(x => { x.t = T; T += x.d; });
      const row = (label, fn) => { const segs = []; steps.forEach(x => { const [kind, text] = fn(x.s), l = segs[segs.length - 1]; if (l && l.text === text) l.b = x.t + x.d; else segs.push({ a: x.t, b: x.t + x.d, kind, text }); }); return { label, segs }; };
      const conv = to => x => { const k = talks(x).filter(c => c.to === to && c.ok).length; return k === 2 ? ['done', 'works'] : k ? ['gap', 'half lost'] : ['gap', 'lost']; };
      const lanes = [...['N1', 'N2'].map(n => row(n, x => (!x.up[n] ? ['gap', 'down'] : [x.role[n] === 'primary' ? 'work' : 'wait', x.role[n]]))), row('Peer lk', x => (x.peerlink ? ['done', 'up'] : ['gap', 'down'])), row('Keepal.', x => (x.keepalive ? ['done', 'heard'] : ['gap', 'silent'])), row('H and P', conv('P')), row('H and Q', conv('Q'))];
      const draw = (p, playing) => {
        let i = steps.length - 1; while (i && p < steps[i].t) i--;
        const x = steps[i], z = x.s, q = p >= T ? 1 : (p - x.t) / x.d, tk = talks(z), v = { links: {}, nodes: {}, moving: [] };
        v.links.pl = { cut: !z.peerlink, cost: 'peer link', short: 'peer' }; v.links.k1 = { cut: !z.keepalive && z.up.N1, cost: x.kind === 'data' ? 'keepalive' : '', short: x.kind === 'data' ? 'keep' : '' }; v.links.k2 = { cost: '' }; if (!z.up.N1) v.links.k1 = { cut: true };
        for (const n of ['N1', 'N2']) { v.links[n + '-A'] = { cut: !z.member[n] || !z.up[n], block: z.member[n] && z.up[n] && !z.port[n] ? [n] : [], band: usable(z, n), cost: '' };
          v.nodes[n] = { badge: z.up[n] ? z.role[n] : 'down', tone: !z.up[n] ? '' : z.role[n] === 'primary' ? 'told' : 'done', sel: s.look === n }; }
        v.nodes.A = { sel: s.look === 'A', badge: `${['N1', 'N2'].filter(n => usable(z, n)).length} of 2 members` };
        if (q < 0.95) {
          if (x.kind !== 'data') { if (z.keepalive) for (const n of ['N1', 'N2']) v.moving.push({ kind: 'slip', from: n, to: KEEP, p: 0.35 + q * 0.3, text: 'keepalive', short: 'KA' }); if (x.kind === 'lacp' || s.fail === 'split' && i === steps.length - 2) for (const n of ['N1', 'N2']) if (usable(z, n)) v.moving.push({ kind: 'slip', key: 'l' + n, from: n, to: 'A', p: 0.3 + q * 0.4, text: 'LACPDU', short: 'LACP' }); }
          else { const back = q > 0.5, e = ((q % 0.5) / 0.5) * 4.4; tk.forEach((c, k) => { if (back && !c.out.ok) return; const w = back ? c.back : c.out, key = `d${k}.${back ? 1 : 0}`, u = e - k * 0.12; if (u < 0) return; const h = Math.floor(u), H = w.hops;
            if (h < H.length - 1) v.moving.push({ kind: 'dot', key, from: H[h], to: H[h + 1], p: 0.12 + (u - h) * 0.76 });
            else if (!w.ok) { const end = H[H.length - 1], nx = end === 'N1' ? 'N2' : end === 'N2' ? (back ? 'A' : 'N1') : 'N1'; v.moving.push({ kind: 'dot', key, from: end, to: nx, p: 0.3 + k * 0.03, lost: true }); } }); }
        }
        topo.update(v); fig.say(x.note, playing);
        const o = x.was || z, chg = f => JSON.stringify(f(z)) !== JSON.stringify(f(o)), cell = (n, a) => (z.up[n] ? a : '–');
        fig.table(`<h4>The pair</h4>` + Kit.table(['', 'N1', 'N2'], [['Role', n => z.role[n], a => a.role], ['Peer link', () => (z.peerlink ? 'up' : 'down'), a => a.peerlink], ['Keepalive', () => (z.keepalive ? 'heard' : 'silent'), a => a.keepalive], ['Port to A', n => (usable(z, n) ? 'up' : z.member[n] ? 'shut by vPC' : 'down'), a => [a.port, a.member]]].map(([k, f, g]) => ({ hot: chg(g), cells: [k, cell('N1', f('N1')), cell('N2', f('N2'))] })))
          + `<h4>Conversations</h4>` + Kit.table(['Between', 'A sends to', 'Result'], tk.map(c => ({ hot: !c.ok, cells: [`H and ${c.to}, ${c.h ? 'second' : 'first'}`, c.via || 'nobody', c.ok ? 'works' : 'lost: ' + (c.out.ok ? c.back : c.out).why] }))));
        const L = s.look, pad = (a, b) => a.padEnd(34) + ': ' + b;
        fig.cli(L === 'A' ? Kit.cli('A', 'show etherchannel summary', [{ text: 'Group  Port-channel    Protocol    Ports' }, { text: '------+---------------+-----------+-------------------------------' }, { hot: ['N1', 'N2'].some(n => usable(z, n) !== usable(o, n)), text: `10     Po10(SU)        LACP        ${['N1', 'N2'].map((n, k) => `Gi1/0/${k + 1}(${usable(z, n) ? 'P' : 'D'})`).join('  ')}` }])
          : !z.up[L] ? Kit.cli(L, '', [{ text: '(no answer, the switch is down)' }]) : Kit.cli(L, 'show vpc', [{ text: pad('vPC domain id', '10') }, { hot: chg(a => a.peerlink), text: pad('Peer status', z.peerlink ? 'peer adjacency formed ok' : 'peer link is down') }, { hot: chg(a => a.keepalive), text: pad('vPC keep-alive status', z.keepalive ? 'peer is alive' : 'peer is not reachable through peer-keepalive') },
            { hot: chg(a => a.role[L]), text: pad('vPC role', L === 'N1' ? 'primary' : z.role.N2 === 'primary' ? 'secondary, operational primary' : 'secondary') }, { text: '' }, { text: 'vPC Peer-link status' }, { text: 'id    Port   Status' }, { text: '--    ----   ------' }, { hot: chg(a => a.peerlink), text: `1     Po1    ${z.peerlink ? 'up' : 'down'}` }, { text: '' }, { text: 'vPC status' }, { text: 'Id    Port          Status' }, { text: '--    ------------  ------' }, { hot: usable(z, L) !== usable(o, L), text: `10    Po10          ${usable(z, L) ? 'up' : z.peerlink ? 'down*' : 'down'}` }, ...(!usable(z, L) && z.peerlink ? [{ text: '(*) - local vPC is down, forwarding via vPC peer-link' }] : [])]));
        if (!playing) { const pk = [];
          if (x.kind === 'data') tk.forEach((c, k) => { pk.push({ key: `d${k}.0`, text: `Data, ${c.h ? 'second' : 'first'}`, sub: `H to ${c.to}, A sends it to ${c.via || 'nobody'}` }); if (c.out.ok) pk.push({ key: `d${k}.1`, text: `Reply, ${c.h ? 'second' : 'first'}`, sub: `${c.to} to H${c.back.ok ? '' : ', lost'}` }); });
          for (const n of ['N2', 'N1']) if (usable(z, n)) pk.push({ key: 'l' + n, text: 'LACPDU', sub: `${n} to A` }, { key: 'a' + n, text: 'LACPDU', sub: `A to ${n}` });
          fig.packets(pk, k => { if (k[0] !== 'd') return LagPackets.vpc(k.slice(1), k[0] === 'l'); const c = tk[k[1]]; return k[3] === '1' ? LagPackets.talk(c.to, 'H', c.h, true) : LagPackets.talk('H', c.to, c.h, true); }, 'vpc', pk.find(y => y.key[0] === 'l')?.key); }
      };
      player.load({ duration: T, stops: steps.map(x => x.t).concat(T), lanes, axis: steps.map((x, i) => ({ t: x.t, text: String(i + 1) })), draw }, at === 'react' ? steps[3].t + 0.6 : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('react');
  }
}
