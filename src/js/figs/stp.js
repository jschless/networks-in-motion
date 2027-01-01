/* Spanning tree and broadcast storms */
{
  const { SW, LINKS, stp, broadcast, portOf } = Switching, { Topology } = Kit, fig = Kit.mount('tree', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2, s = { on: true, look: 'S3', pri: Object.fromEntries(SW.map(x => [x, 32768])) };
    const names = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);
    const topo = new Topology($('stage'), { nodes: { S1: { x: 0.28, y: 0.24, sw: 1, up: 1 }, S2: { x: 0.72, y: 0.24, sw: 1, up: 1 }, S3: { x: 0.28, y: 0.76, sw: 1 }, S4: { x: 0.72, y: 0.76, sw: 1 } }, hosts: [{ id: 'A', at: 'S3', x: 0.07, y: 0.76 }], links: LINKS,
      onNode: x => { s.look = x; label(); player.show(); }, onPacket: fig.choose });
    const label = () => { $('who').textContent = `Priority of ${s.look}`; $('pri').textContent = s.pri[s.look]; };
    const load = at => {
      const r = stp(s.pri), steps = [];
      /* Once the tree has settled, only designated ports send. */
      const hellos = SW.flatMap(w => Object.keys(r.roles[w]).filter(t => r.roles[w][t] === 'designated').map(t => ({ from: w, to: t, root: r.root, cost: r.view[w].cost, bpdu: [...r.bid[r.root], r.view[w].cost, ...r.bid[w], portOf(w, t)] })));
      if (s.on) {
        r.rounds.forEach((x, i) => { const quiet = !x.changed.length, now = names(x.changed.map(c => c));
          steps.push({ kind: 'bpdu', msgs: x.msgs, view: x.before, note: i === 0 ? 'Every switch starts by claiming to be the root and tells its neighbors so.' : quiet ? 'These BPDUs change nothing. The election is over.' : `${names([...new Set(x.msgs.map(m => m.from))])} pass${new Set(x.msgs.map(m => m.from)).size > 1 ? '' : 'es'} on what ${new Set(x.msgs.map(m => m.from)).size > 1 ? 'they have' : 'it has'} just learned. ${now} update${x.changed.length > 1 ? '' : 's'}.` }); });
        const same = new Set(SW.map(x => s.pri[x])).size === 1;
        steps.push({ kind: 'tree', view: r.view, note: `${r.root} is the root, ${same || SW.some(x => x !== r.root && s.pri[x] === s.pri[r.root]) ? 'because it has the lowest MAC address among equal priorities' : 'because it has the lowest priority'}. ${names(r.blocked.map(([a, b]) => `${a}’s port to ${b}`))} block${r.blocked.length > 1 ? '' : 's'}, which leaves exactly one path between any two switches.` });
      }
      const bc = broadcast('S3', s.on ? r.roles : null), loops = !s.on && bc.length === 7;
      bc.forEach((b, i) => steps.push({ kind: 'data', hops: b.hops, seen: b.seen, view: r.view, note: i === 0 ? 'Host A sends one ARP request. S3 floods it out of every other port that is forwarding.' : loops ? (i === bc.length - 1 ? `${b.hops.length} copies are now in flight, from one frame. An Ethernet frame has no TTL, so nothing will ever stop this except a full link or an engineer.` : `Every switch floods every copy again. ${b.hops.length} copies are in flight, and hosts get duplicates.`) : 'The copies move outward. No port sends one back.' }));
      if (!loops) steps.push({ kind: 'end', seen: bc[bc.length - 1].seen, view: r.view, note: 'Each switch got the frame once, and it is gone.' });
      const T = steps.length * ST, tree = steps.findIndex(x => x.kind === 'tree');
      const lanes = SW.map(w => { const segs = []; steps.forEach((x, i) => { const root = s.on && x.kind === 'bpdu' ? x.view[w].root : null; if (!root) return; const l = segs[segs.length - 1], text = 'root is ' + root; if (l && l.text === text) l.b = (i + 1) * ST; else segs.push({ a: i * ST, b: (i + 1) * ST, kind: 'wait', text }); });
        if (tree >= 0) segs.push({ a: tree * ST, b: T, kind: 'path', text: 'tree settled' }); return { label: w, segs, ticks: steps.flatMap((x, i) => (x.kind === 'data' && x.hops.some(h => h.to === w) ? [(i + 0.9) * ST] : [])) }; });
      const mark = (a, b) => (LINKS.some(l => l.id === a + '-' + b) ? a + '-' + b : b + '-' + a);
      const draw = (p, playing) => {
        const i = Math.min(steps.length - 1, Math.floor(p / ST)), x = steps[i], q = (p - i * ST) / ST, v = { links: {}, nodes: {}, moving: [] }, settled = s.on && x.kind !== 'bpdu';
        const block = new Map(); if (settled) r.blocked.forEach(([a, b]) => block.set(mark(a, b), [a]));
        LINKS.forEach(l => (v.links[l.id] = { cost: 4, block: block.get(l.id), band: settled && !block.has(l.id) }));
        SW.forEach(w => (v.nodes[w] = { sel: w === s.look, tone: s.on && x.view[w].root === w ? 'told' : settled ? 'done' : '', badge: !s.on ? (x.seen ? `${x.seen[w]} cop${x.seen[w] === 1 ? 'y' : 'ies'}` : '') : x.view[w].root === w ? 'root' : settled ? 'cost ' + x.view[w].cost : 'root is ' + x.view[w].root }));
        if (q < 0.92 && p < T) { if (x.kind === 'bpdu') x.msgs.forEach((m, k) => v.moving.push({ kind: 'slip', key: i + '.' + k, from: m.from, to: m.to, p: 0.2 + (q / 0.92) * 0.6, text: 'Root ' + m.root, short: m.root }));
          if (x.kind === 'data') x.hops.forEach((h, k) => v.moving.push({ kind: 'dot', key: 'b', from: h.from, to: h.to, p: Math.min(0.9, 0.1 + (q / 0.92) * 0.8 + (k % 5) * 0.035) })); }
        topo.update(v); fig.say(x.note, playing);
        const L = s.look, nb = LINKS.filter(l => l.a === L || l.b === L).map(l => (l.a === L ? l.b : l.a)), roles = r.roles[L], cap = { root: 'root', designated: 'designated', alternate: 'alternate' };
        fig.table(s.on && !settled ? `<h4>What each switch believes</h4>` + Kit.table(['Switch', 'Root', 'Cost', 'Root port to'], SW.map(w => ({ sel: w === L, cells: [w, x.view[w].root, x.view[w].cost, x.view[w].via || '–'] })))
          : s.on ? `<h4>${L}’s ports</h4>` + Kit.table(['Port', 'To', 'Role', 'State'], nb.map(t => ({ hot: roles[t] === 'alternate', cells: ['Gi0/' + portOf(L, t), t, cap[roles[t]], roles[t] === 'alternate' ? 'discarding' : 'forwarding'] })))
          : `<h4>Copies of one frame received</h4>` + Kit.table(['Switch', 'Copies'], SW.map(w => ({ sel: w === L, cells: [w, x.seen ? x.seen[w] : 0] }))));
        const vid = w => [s.pri[w] + Stp.VLAN, Switching.MAC[w]];
        fig.cli(Kit.cli(L, 'show spanning-tree vlan 1', !s.on ? [{ text: 'Spanning tree instance(s) for vlan 1 does not exist.' }] : !settled ? [{ text: '(election in progress)' }]
          : Stp.show({ proto: 'rstp', rootBid: vid(r.root), cost: r.view[L].cost, rp: r.view[L].via && portOf(L, r.view[L].via), bid: vid(L), ports: nb.map(t => ({ n: portOf(L, t), role: roles[t], state: roles[t] === 'alternate' ? 'discarding' : 'forwarding', hot: roles[t] === 'alternate' })) })));
        if (!playing) { const a = steps.slice(0, i + 1).map((y, k) => ({ y, k })).filter(o => o.y.kind === 'bpdu').pop(), list = [];
          if (x.kind === 'data' || x.kind === 'end') list.push({ key: 'b', text: 'ARP request', sub: 'broadcast from host A' });
          if (settled) hellos.forEach((m, k) => list.push({ key: 'h.' + k, text: 'BPDU', sub: `${m.from} to ${m.to}, root ${m.root}, cost ${m.cost}` }));
          else if (a) a.y.msgs.forEach((m, k) => list.push({ key: a.k + '.' + k, text: 'BPDU', sub: `${m.from} to ${m.to}, root ${m.root}, cost ${m.cost}` }));
          fig.packets(list, k => { if (k === 'b') return StpPackets.arp(); const [n, m] = k.split('.'); return StpPackets.election(n === 'h' ? hellos[m] : steps[n].msgs[m], settled); }, JSON.stringify([s.pri, settled])); }
      };
      player.load({ duration: T, stops: steps.map((x, i) => i * ST).concat(T), lanes, axis: steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'tree' ? tree * ST : at);
    };
    fig.set((k, v) => { s.on = v === 'on'; load(0); player.play(); });
    const nudge = d => { s.pri[s.look] = Math.max(0, Math.min(61440, s.pri[s.look] + d)); label(); if (s.on) load('tree'); else load(0); };
    $('less').onclick = () => nudge(-4096); $('more').onclick = () => nudge(4096); $('reset').onclick = () => { SW.forEach(x => (s.pri[x] = 32768)); label(); load(s.on ? 'tree' : 0); };
    label(); load('tree');
  }
}
