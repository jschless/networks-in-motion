/* A community on its way from the customer to the router that acts on it */
{
  const { G, tag } = Bgppolicy, PK = BgppolicyPackets, K = BgppolicyFig, fig = Kit.mount('bgppolicy-tag', { read: true });
  if (fig) {
    const { $, player } = fig, s = { ask: 'low', send: 'all', look: 'PE1' }, RS = ['PE1', 'PE2', 'T'], DIRECT = ['PE1', 'C'];
    const links = [['H', 'PE2'], ['PE2', 'PE1'], ['PE2', 'T'], ['G', 'T'], ['T', 'C'], ['PE1', 'C'], ['C', 'S']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { PE2: { x: 0.3, y: 0.28, up: 1 }, PE1: { x: 0.3, y: 0.76 }, T: { x: 0.7, y: 0.28, up: 1 }, C: { x: 0.7, y: 0.76 } }, hosts: [{ id: 'H', x: 0.07, y: 0.28 }, { id: 'G', x: 0.93, y: 0.28 }, { id: 'S', x: 0.93, y: 0.76 }], links,
      zones: [{ id: 'p', x0: 0, x1: 0.46, label: 'Provider, AS 64510' }], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id, has = (w, a, b) => w.hops.some((x, k) => (x === a && w.hops[k + 1] === b));
    const BEFORE = {
      low: 'C has two lines: one to PE1 at its provider and one to T, another provider. H’s packets reach C over the direct line from PE1. C wants that line to be a backup only.',
      prepend: 'The same goal as before: H’s packets should reach C through T, and the direct line from PE1 should be a backup. This time C tries it without a community.',
      half: 'C has tagged its /24 with 64510:80, so H reaches C through T. For 192.0.2.0/25, C now wants the provider’s own customers to use the direct line. Nobody else should hear of that route.',
      hole: 'Somebody floods 192.0.2.10 with 4 Gbit/s, and the direct line from PE1 to C carries 1. Good traffic for 192.0.2.20 shares that line, so three of four packets are lost for both.' };
    const say = (m, e) => {
      const { ask, send } = s, k = e.m && `${e.m.from}>${e.m.to}`, gone = e.m && !e.m.route, noC = send === 'noC', noIn = send === 'noIn';
      if (e.kind === 'before') return ask === 'half' && noC ? 'C’s /24 should carry 64510:80, but the tag was never sent, so H already uses the direct line. C now adds a route for 192.0.2.0/25 that only the provider’s own customers should use.' : BEFORE[ask];
      if (ask === 'low') {
        if (noC) return e.kind === 'message' ? 'C’s route map sets 64510:80, but the session has no send-community, so IOS leaves the tag out without a word. PE1 sees an ordinary customer route and gives it local preference 200, as before.' : 'Nothing changed, and no router reports an error. C’s route map is correct and so is the provider’s policy. To find this, look at the route on PE1: the community isn’t there.';
        if (e.kind === 'after') return 'The direct line is now a true backup, and nobody at the provider had to do anything. C can’t change local preference in another AS. It can only ask, with a tag that the provider has agreed to read.';
        return { 'C>PE1': 'C sends its route to PE1 with the community 64510:80. The provider has published what that means: use this route last. PE1’s inbound policy reads the tag and sets local preference 80 instead of 200.',
          'PE1>PE2': gone ? 'PE1 doesn’t use C’s direct route any more, so it withdraws it from PE2. It keeps the route for itself. If T fails, the direct line takes over.' : `PE1 passes the route to PE2 with local preference 80. PE2’s route through its peer T has 100, so H’s packets move to T.${noIn ? ' The tag itself was lost on this iBGP session. That does no harm here, because the local preference already carries the message.' : ''}`,
          'PE2>PE1': 'PE2 tells PE1 about the path through T. PE1 prefers it as well, although C is directly connected to it.', 'PE2>T': 'PE2 no longer uses the direct line, so it takes back what it had told T about it.' }[k];
      }
      if (ask === 'prepend') {
        if (e.kind === 'after') return 'Four times the same AS number, and H’s packets still use the direct line. Prepending works where both routes have the same local preference. Between a customer route and a peer route, that is almost never so.';
        return { 'C>PE1': 'C prepends: it lists its own AS four times instead of once. PE1 sees a longer path, but it is still a customer route, so it gets local preference 200.', 'PE1>PE2': 'PE2 gets the long path with local preference 200. Its route through T has 100. Local preference is compared first, so nobody counts the path.', 'PE2>T': 'T hears the long path as well. It is directly connected to C and doesn’t need it.' }[k];
      }
      if (ask === 'half') {
        const bad = noC || noIn;
        if (e.kind === 'after') return bad ? `G’s packets pass T, PE2 and PE1 to reach a network that T is connected to. C wanted the opposite. ${noC ? 'The missing line is on C.' : 'C did everything right. The missing line is on PE1, inside the provider.'}` : 'H uses the direct line, and G still goes from T straight to C. T never heard of the /25. PE2 needed no policy for that, because no-export is built into BGP.';
        return { 'C>PE1': noC ? 'C’s route map sets no-export, but without send-community the route arrives bare. To PE1 it looks like a route for everybody.' : 'C announces the /25 to PE1 with the well-known community no-export. It means: use this, but don’t tell another AS.',
          'PE1>PE2': noC ? 'PE1 passes the /25 to PE2 as an ordinary route.' : noIn ? 'PE1 passes the /25 to PE2, but their iBGP session has no send-community either, and no-export is lost. H’s packets move to the direct line, as intended. So the provider sees nothing wrong.' : 'PE2 gets the /25 with no-export still on it. An iBGP neighbor isn’t another AS, so this is allowed. The longest match wins, and H’s packets for 192.0.2.10 move to the direct line.',
          'PE2>T': 'Nothing tells PE2 to stop, so it announces the /25 to T. T has its own line to C, but a /25 beats a /24 before any attribute is compared. G’s packets turn around and leave through PE2.' }[k];
      }
      if (e.kind === 'after') return noC ? 'The flood goes on. The middle of an attack is a bad moment to learn that a community was never sent. Test it on a quiet day, with an address that nobody uses.' : '192.0.2.20 works again. 192.0.2.10 is now unreachable through this provider, so for that one host the attacker has won. Packets that come through T aren’t affected until C sends the tagged route to T, too.';
      return { 'C>PE1': noC ? 'C’s route map sets the blackhole community, but it isn’t sent. PE1 sees a plain /32. That is longer than the /25 it allows, so it refuses the route.' : 'C announces 192.0.2.10/32 with the blackhole community, 65535:666. PE1 accepts a /32 only with this tag, and only inside C’s own block. It gives the route a next hop that leads to Null0, and adds no-export.',
        'PE1>PE2': `PE2 gets the /32 with the same next hop, 10.66.66.66, and it has a static route from there to Null0. The flood now dies at PE2, where it enters, instead of crossing the network.${noIn ? ' The tags were lost on this session, but here the next hop does the work.' : ''}` }[k];
    };
    const flood = w => s.ask === 'hole' && w.end === 'there', roundabout = w => w.src === 'G' && w.hops.includes('PE2');
    const load = at => {
      const m = tag(s), notes = m.steps.map(e => say(m, e)), tl = K.steps(notes), n = notes.length, attack = e => s.ask === 'hole' && e.ways[0].end === 'there';
      const name = w => (s.ask === 'hole' ? w.ip.slice(7) : w.src === 'H' ? 'From H' : 'From G'), via = w => (w.end === 'dropped' ? `dropped at ${w.hops[w.hops.length - 1]}` : roundabout(w) ? 'T, PE2, PE1, C' : has(w, ...DIRECT) ? 'direct line' : w.src === 'G' ? 'T, C' : 'via T');
      const R = (e, r) => e.view[r][m.prefix], tone = r => r && { kind: 'done', text: `${r.nh === 'discard' ? 'Null0' : 'to ' + r.from}, ${r.lp}` };
      const lanes = [...RS.map(r => ({ label: r, segs: tl.segs(i => tone(R(m.steps[i], r)) || { kind: 'loop', text: `no ${m.prefix.slice(-3)}` }) })), ...m.flows.map((_, k) => ({ label: name(m.steps[0].ways[k]), segs: tl.segs(i => { const w = m.steps[i].ways[k]; return w.end === 'dropped' ? { kind: 'gap', text: via(w) } : attack(m.steps[i]) ? { kind: 'gap', text: '3 of 4 lost' } : { kind: 'path', text: via(w) }; }) }))];
      const label = x => { if (!x.route) return 'Withdraw'; const c = x.route.comm; return c.length ? c.map(v => (v === 'blackhole' ? '65535:666' : v)).slice(0, 1)[0] : s.ask === 'prepend' && x.from === 'C' ? '64500 × 4' : 'no community'; }, small = x => (!x.route ? 'Gone' : x.route.comm.length ? { blackhole: ':666', 'no-export': 'no-exp', [G.LOW]: ':80' }[x.route.comm[0]] : s.ask === 'prepend' ? '× 4' : 'no tag');
      const draw = (t, playing) => {
        const { i, q } = tl.where(t), e = m.steps[i], prev = m.steps[Math.max(0, i - 1)], v = { links: {}, nodes: {}, moving: [], zones: [] }, used = new Set(e.ways.flatMap(w => w.hops.slice(1).map((x, k) => id(w.hops[k], x))));
        links.forEach(l => (v.links[l.id] = { band: used.has(l.id) })); v.links['PE2-PE1'].cost = 'iBGP'; v.links['PE2-T'].cost = 'peers'; v.links['PE1-C'].cost = s.ask === 'hole' ? '1 Gbit/s' : 'direct'; v.links['PE1-C'].short = s.ask === 'hole' ? '1 G' : 'direct';
        for (const r of RS) { const b = R(e, r); v.nodes[r] = { sel: s.look === r, badge: b ? (b.nh === 'discard' ? 'to Null0' : `LP ${b.lp}, to ${b.from}`) : `no ${m.prefix.slice(-3)}`, tone: JSON.stringify(b) !== JSON.stringify(R(prev, r)) ? 'told' : '' }; } v.nodes.C = { sel: s.look === 'C', badge: 'AS 64500' };
        m.flows.forEach((_, k) => v.moving.push(...K.stream(t, x => { const w = m.steps[tl.where(x).i].ways[k]; return { hops: w.hops, end: w.end, lose: attack(m.steps[tl.where(x).i]) ? { from: 'PE1', keep: 4 } : null }; }, 'd' + k, k * 0.27)));
        if (e.m) v.moving.push({ kind: 'slip', key: 'm' + i, from: e.m.from, to: e.m.to, p: 0.32 + 0.36 * q, text: label(e.m), short: small(e.m), hollow: !e.m.verdict.ok && q >= 1 });
        topo.update(v); fig.say(notes[i], playing);

        fig.table(`<h4>Best route to ${m.prefix}</h4>` + Kit.table(['Router', 'Next', 'Local pref', 'Communities'], RS.map(r => { const b = R(e, r); return { sel: s.look === r, hot: JSON.stringify(b) !== JSON.stringify(R(prev, r)), cells: b ? [r, b.nh === 'discard' ? 'Null0' : b.from, b.lp, b.comm.join(', ') || 'none'] : [r, 'no route', '–', '–'] }; }))
          + '<h4 style="margin-top:12px">Packets</h4>' + Kit.table(['', 'Path'], e.ways.map((w, k) => ({ hot: JSON.stringify(w) !== JSON.stringify(prev.ways[k]), cells: [`${w.src} to ${w.ip}`, w.end === 'dropped' ? `dropped at ${w.hops[w.hops.length - 1]}` : w.hops.slice(1, -1).join(', ') + (attack(e) ? ', 3 of 4 lost' : '')] }))));

        const r = s.look, RID = { PE1: '10.255.0.1', PE2: '10.255.0.2', T: '10.255.0.11', C: '10.255.0.12' }, peer = x => (x.from ? [PK.addr(x.from, r), RID[x.from], x.nh === 'discard' ? PK.DISCARD : x.ibgp ? PK.addr(x.nh, x.from) : null] : ['0.0.0.0', RID[r]]), sees = e.view[r][m.prefix], full = x => x && { ...x, comm: x.comm.map(c => (c === 'blackhole' ? '65535:666' : c)) };
        let out = r === 'C' ? Kit.cli('C', `show running-config | include neighbor ${PK.addr('PE1', 'C')}`, [{ text: ` neighbor ${PK.addr('PE1', 'C')} remote-as ${G.AS.PE1}` }, ...(s.send === 'noC' ? [] : [{ text: ` neighbor ${PK.addr('PE1', 'C')} send-community` }]), { text: ` neighbor ${PK.addr('PE1', 'C')} route-map TO-PE1 out` }]) + '\n\n' + Kit.cli('C', 'show route-map TO-PE1 | include set|as-path|community', [{ text: { low: `    community ${G.LOW}`, prepend: '    as-path prepend 64500 64500 64500', half: '    community no-export', hole: '    community 65535:666' }[s.ask] }])
          : K.show(r, m.prefix, sees?.all.map(full), peer, JSON.stringify(sees) !== JSON.stringify(prev.view[r][m.prefix]));
        if (r !== 'C' && m.prefix !== G.NET) out += '\n\n' + K.show(r, G.NET, e.view[r][G.NET]?.all.map(full), peer, false);
        fig.cli(out);

        if (!playing) {
          const w0 = e.ways, spot = w => (w.src === 'G' ? [w.hops[1], w.hops[2]] : has(w, 'PE1', 'C') ? ['PE1', 'C'] : has(w, 'PE2', 'T') ? ['PE2', 'T'] : null), src = w => (w.src === 'H' ? '198.51.100.10' : '203.0.113.10');
          const list = m.steps.map((x, k) => ({ x, k })).filter(o => o.x.m && o.k <= i).reverse().map(({ x, k }) => ({ key: 'm' + k, text: x.m.route ? `UPDATE ${x.m.prefix}` : 'UPDATE, withdraw', sub: `${x.m.from} to ${x.m.to}${x.m.verdict.ok ? '' : ', refused'}` })), dots = w0.map((w, k) => ({ w, k, at: spot(w) })).filter(o => o.at);
          fig.packets([...list, ...dots.map(o => ({ key: 'd' + o.k, text: `Packet for ${o.w.ip}`, sub: `${o.at[0]} to ${o.at[1]}` }))], k => { if (k[0] === 'm') return PK.update(m.steps[+k.slice(1)].m, +k.slice(1)); const o = dots.find(x => x.k === +k.slice(1)); return PK.data(...o.at, src(o.w), o.w.ip, 64 - o.w.hops.indexOf(o.at[0]), o.k); }, JSON.stringify([s.ask, s.send, dots.map(o => o.at)]), e.m ? 'm' + i : undefined);
        }
      };
      player.load({ duration: tl.T, stops: tl.stops, lanes, axis: tl.axis, draw }, at === 'mid' ? tl.at[2] + 2.2 : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load('mid');
  }
}
