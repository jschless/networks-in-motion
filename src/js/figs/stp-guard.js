/* Protection: three things that go wrong at the edge, five ways to be prepared. */
{
  const { GSW, GPORT, guard, show } = Stp, { Topology } = Kit, fig = Kit.mount('stp-guard', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2, s = { event: 'rogue', guard: 'none', look: 'S3' };
    const NAME = { none: 'No protection', root: 'Root guard', bpdu: 'BPDU guard', loop: 'Loop guard', filter: 'BPDU filter' };
    let topo;
    const stage = r => { $('stage').innerHTML = ''; const loop = s.event === 'loop', nodes = { S1: { x: 0.28, y: 0.2, sw: 1, up: 1 }, S2: { x: 0.72, y: 0.2, sw: 1, up: 1 }, S3: { x: 0.5, y: s.event === 'silent' ? 0.72 : 0.55, sw: 1 } };
      if (s.event !== 'silent') nodes.X = { x: loop ? 0.26 : 0.2, y: 0.84, sw: 1 }; if (loop) nodes.Y = { x: 0.74, y: 0.84, sw: 1 };
      topo = new Topology($('stage'), { nodes, hosts: [{ id: 'A', at: 'S3', x: 0.9, y: s.event === 'silent' ? 0.72 : 0.55 }], links: r.links, onNode: x => { if (GSW.includes(x)) { s.look = x; player.show(); } }, onPacket: fig.choose }); };

    function tell(r, x, i) {
      const g = s.guard, idle = { root: 'Root guard sits on S3’s access ports, and nothing arrives there.', bpdu: 'BPDU guard sits on S3’s access ports, and nothing arrives there.', filter: 'BPDU filter sits on S3’s access ports, so it plays no part.' }[g];
      switch (x.kind) {
        case 'start': return s.event === 'rogue' ? 'S1 is the root, as planned. X is a spare switch with priority 0 left over from a lab, and someone is about to plug it into Gi0/3 on S3.' : s.event === 'silent' ? 'S3’s port to S2 is blocked. It stays blocked only because S2’s BPDUs keep arriving and saying that there is a better path.' : 'X and Y are unmanaged desk switches on two access ports of S3. Both ports are edge ports, so they forward. Someone is about to join X and Y with a spare cable.';
        case 'claims': return 'X comes up and says what every new switch says: I am the root. Its priority is 0, which beats S1’s 4096.';
        case 'rootguard': return 'Root guard sees a better root on a port where the root must never be. S3 ignores the claim and blocks the port as root-inconsistent. It opens again by itself once X stops sending better BPDUs.';
        case 'bpduguard': return 'BPDU guard doesn’t compare anything. A BPDU arrived on a host port, so S3 shuts the port down. It stays down until someone resets it, or until error recovery does if that is configured.';
        case 'filtered': return 'With BPDU filter on the interface, S3 discards X’s BPDU and sends none of its own. The tree is safe, but only because S3 is blind here. A second cable between X and this network would make a loop that nobody sees.';
        case 'accepts': return `${g === 'loop' ? 'Loop guard watches for missing BPDUs, and X sends plenty. ' : ''}S3 believes the better BPDU. X is its root now, and it passes the news up to S1 and S2.`;
        case 'moved': return 'Every switch now follows X. S1 and S2 both reach it through S3 at a cost of 8. S1 has the lower bridge ID, so S2 blocks the direct link between them.';
        case 'trip': return r.outcome === 'moved' ? (x.i === 0 ? 'A frame from S1 to S2 used to cross one link. That link is blocked, so the frame goes down to the access switch.' : 'S3 sends it back up. An access switch now carries all traffic between the two distribution switches.') : 'A frame from S1 to S2 takes the direct link, as before. The tree hasn’t moved.';
        case 'silent': return `The fiber from S2 to S3 breaks. The other strand still works, and both interfaces stay up. S2 keeps sending BPDUs and S3 hears nothing.`;
        case 'loopguard': return 'After 19 seconds the last BPDU is too old. Loop guard knows that silence on this port is a fault, not good news. The port goes to loop-inconsistent and stays blocked until BPDUs return.';
        case 'listening': return `After 19 seconds S3 throws away S2’s last BPDU. With no better BPDU on the link, S3 concludes that it should be the designated bridge there, and the port starts listening. ${idle || ''}`.trim();
        case 'learning': return 'Fifteen seconds later the port is learning. S3 now sends BPDUs to S2, but they are worse than S2’s own, so S2 changes nothing. Its replies are lost.';
        case 'opens': return '49 seconds after the fault, the port forwards. No switch has a blocked port anymore, and all three links are up.';
        case 'patched': return 'The cable goes in between X and Y. Neither desk switch runs spanning tree. Both S3 ports already forward, so there is a loop from the first moment.';
        case 'nobpdu': return 'The next hello is due. With BPDU filter, S3 sends nothing on these ports and would ignore anything it heard. The one message that could reveal the loop is never sent.';
        case 'echo': return ['At the next hello, within 2 seconds, S3 sends a BPDU out of each port. X and Y flood them like any other multicast frame.', 'The BPDUs cross the new cable in both directions.', 'Each BPDU comes back into S3 through the other port. S3 is hearing itself.'][x.i];
        case 'bothdown': return 'BPDU guard shuts down both ports. The loop is broken, and the people behind X and Y are offline. Their call to the help desk is how you find the cable.';
        case 'backup': return `Gi0/4 hears a better BPDU from Gi0/3, because the lower port number wins. It becomes a backup port and stops forwarding.${{ root: ' Root guard isn’t needed for that. The second port can’t stay designated either way.', loop: ' Loop guard isn’t needed for that.' }[g] || ''}`;
        case 'data': return x.i === 0 ? 'A sends one broadcast. S3 floods it out of every other forwarding port.' : 'The copies move outward and die out. No switch gets one twice.';
        case 'storm': return x.i === 0 ? 'A sends one broadcast, and S3 floods it.' : s.event === 'silent' ? (x.i === 1 ? 'S1 and S2 each have a copy now, and they pass it to each other.' : x.i === 2 ? 'S2’s copy for S3 is lost on the dead strand. S1’s copy arrives, so S3 has its own frame back.' : 'One copy keeps circling from S3 to S2 to S1 and back, at wire speed. Each new broadcast adds another, until the links are full.') : x.i < 2 ? 'X and Y pass the copies to each other.' : 'Copies circle in both directions and leak a new copy to S1 on every lap. Nothing in the frame will ever stop them.';
        default: return { moved: 'Nothing is down and nothing is logged as an error. The site is only slower, and it depends on a switch in a closet.', safe: s.event === 'silent' ? 'Loop guard turned a storm into one blocked link that was a spare anyway. Fix the fiber and the port recovers by itself.' : g === 'root' ? 'The tree never moved. Only the port to X is blocked, and it recovers by itself when X behaves.' : 'The tree never moved. The port stays off until someone looks at it.', blind: 'It looks fine. This is why filter on an interface is dangerous: it removes the check without removing the risk.', storm: s.event === 'silent' ? g === 'none' ? 'Nothing here noticed the silence. Loop guard would have.' : `${NAME[g]} doesn’t help against silence. Loop guard does.` : 'BPDU filter turned a small mistake into an outage. On an interface it is the same as switching spanning tree off there.', healed: 'Spanning tree found the loop by itself, but the loop ran until the next hello. BPDU guard would also have told you where it was.' }[r.outcome];
      }
    }
    const load = at => {
      const r = guard(s.event, s.guard), steps = r.steps, T = steps.length * ST, notes = steps.map((x, i) => tell(r, x, i)), pvst = s.event === 'silent', word = v => (pvst || v !== 'blocking' ? v : 'discarding');
      stage(r);
      const lane = (label, pick) => { const segs = []; steps.forEach((x, i) => { const v = pick(x); if (!v) return; const l = segs[segs.length - 1]; if (l && l.text === v.text && l.b === i * ST) l.b += ST; else segs.push({ a: i * ST, b: (i + 1) * ST, ...v }); }); return { label, segs, ticks: [] }; };
      const port = t => lane('Gi0/' + GPORT.S3[t], x => { const p = x.now.ports.S3[t]; return p && { kind: p.state === 'forwarding' ? 'done' : p.state === 'err-disabled' ? 'gap' : 'wait', text: word(p.state) }; });
      const lanes = [...(s.event === 'rogue' ? [lane('Root', x => ({ kind: x.now.root === 'S1' ? 'done' : 'wait', text: x.now.root })), port('X')] : pvst ? [port('S2')] : [port('X'), port('Y')]), lane('Frames', x => (x.kind === 'storm' ? { kind: 'loop', text: 'looping' } : x.kind === 'data' ? { kind: 'done', text: 'normal' } : x.kind === 'trip' ? { kind: 'path', text: x.trip.length > 1 ? 'via S3' : 'direct' } : null))];
      const draw = (p, playing) => {
        const i = Math.min(steps.length - 1, Math.floor(p / ST)), x = steps[i], q = (p - i * ST) / ST, now = x.now, v = { links: {}, nodes: {}, moving: [] };
        const off = (a, b) => { const o = now.ports[a]?.[b]; return o && !['forwarding', 'err-disabled'].includes(o.state); };
        r.links.forEach(l => { const gone = now.dead.includes(l.id), err = now.ports.S3[l.b]?.state === 'err-disabled', trip = x.trip && x.trip.some(h => [h.from + '-' + h.to, h.to + '-' + h.from].includes(l.id));
          v.links[l.id] = { cost: 4, cut: gone && err, band: !!trip, block: gone ? [] : [off(l.a, l.b) && l.a, off(l.b, l.a) && l.b].filter(Boolean) }; });
        const rootOf = w => (now.heard ? now.heard[w] : now.root);
        GSW.forEach(w => (v.nodes[w] = { sel: w === s.look, tone: rootOf(w) === w ? 'told' : '', badge: rootOf(w) === w ? 'root' : now.heard ? 'root is ' + rootOf(w) : 'cost ' + now.costs[w] }));
        if (s.event === 'rogue') v.nodes.X = { tone: i ? 'told' : '', badge: i ? (now.root === 'X' ? 'root' : 'claims root') : 'priority 0' }; if (s.event === 'loop') v.nodes.X = v.nodes.Y = { badge: 'unmanaged' };
        if (q < 0.92 && p < T) { 
          x.msgs.forEach((m, k) => { const nth = x.msgs.slice(0, k).filter(o => o.from === m.from).length, p0 = (s.event === 'loop' && m.src ? 0.42 : 0.24) + 0.17 * nth, z = p0 + (q / 0.92) * (0.78 - p0), at = m.lost ? Math.min(z, 0.55) : z; v.moving.push({ kind: 'slip', key: i + '.' + k, from: m.from, to: m.to, p: at, hollow: m.lost, text: 'BPDU', short: 'BPDU' }); if (m.lost) v.moving.push({ kind: 'dot', lost: true, from: m.from, to: m.to, p: 0.72 }); });
          x.hops.forEach(h => v.moving.push({ kind: 'dot', ...(x.kind !== 'trip' && { key: 'b' }), from: h.from, to: h.to, p: Math.min(0.9, 0.12 + (q / 0.92) * 0.78) })); }
        topo.update(v);
        /* A cable that isn’t plugged in yet isn’t a failed link, so don’t draw it at all. */
        for (const l of r.links) if (topo.L) for (const e of [topo.L[l.id].g, topo.L[l.id].tag]) e.style.display = now.dead.includes(l.id) && !v.links[l.id].cut ? 'none' : '';
        fig.say(notes[i], playing);
        const L = s.look, set = Object.entries(now.ports[L]).sort((a, b) => GPORT[L][a[0]] - GPORT[L][b[0]]), prot = t => (s.guard === 'none' || L !== 'S3' ? '–' : (s.guard === 'loop') === ['S1', 'S2'].includes(t) ? NAME[s.guard] : '–');
        fig.table(`<h4>${L}’s ports</h4>` + Kit.table(['Port', 'To', 'Role', 'State', 'Protection'], set.map(([t, o]) => ({ hot: /inconsistent|err/.test(o.state) || (i > 0 && JSON.stringify(steps[i - 1].now.ports[L][t]) !== JSON.stringify(o)), cells: ['Gi0/' + GPORT[L][t], t, o.role === 'alternate' && pvst ? 'blocked' : o.role, word(o.state), prot(t)] }))));
        const logs = L === 'S3' ? steps.slice(0, i + 1).flatMap(y => y.log) : [], bad = L === 'S3' ? set.filter(([, o]) => /inconsistent|err/.test(o.state)) : [], rp = set.find(([, o]) => o.role === 'root'), echo = steps.findIndex(y => y.kind === 'echo'), edge = t => L === 'S3' && ['X', 'Y'].includes(t) && (s.guard === 'filter' || (s.event === 'loop' && (echo < 0 || i <= echo + 2 && x.kind !== 'backup')));
        const body = !bad.length ? Kit.cli(L, 'show spanning-tree vlan 1', show({ proto: pvst ? 'stp' : 'rstp', rootBid: r.bid[rootOf(L)], cost: now.costs[L], rp: rp && GPORT[L][rp[0]], bid: r.bid[L], ports: set.map(([t, o]) => ({ n: GPORT[L][t], role: o.role, state: o.state, edge: edge(t), hot: o.state !== 'forwarding' })) }))
          : bad[0][1].state === 'err-disabled' ? Kit.cli(L, 'show interfaces status err-disabled', [{ text: 'Port      Name               Status       Reason               Err-disabled Vlans' }, ...bad.map(([t]) => ({ hot: true, text: `${('Gi0/' + GPORT[L][t]).padEnd(29)}err-disabled bpduguard` }))])
          : Kit.cli(L, 'show spanning-tree inconsistentports', [{ text: 'Name                 Interface                Inconsistency' }, { text: '-------------------- ------------------------ ------------------' }, ...bad.map(([t, o]) => ({ hot: true, text: `${'VLAN0001'.padEnd(21)}${('GigabitEthernet0/' + GPORT[L][t]).padEnd(25)}${o.state === 'root-inconsistent' ? 'Root' : 'Loop'} Inconsistent` })), { text: '' }, { text: `Number of inconsistent ports (segments) in the system : ${bad.length}` }]);
        fig.cli((logs.length ? logs.map(Kit.esc).join('\n') + '\n\n' : '') + body);
        if (!playing) { const list = []; if (x.hops.length && x.kind !== 'trip') list.push({ key: 'b', text: 'ARP request', sub: 'broadcast from host A' });
          for (let k = i; k >= 0; k--) steps[k].msgs.forEach((m, j) => list.push({ key: k + '.' + j, text: m.type === 'config' ? 'Config BPDU' : 'RSTP BPDU', sub: `${m.src ? `${m.src}’s own, ` : ''}${m.from} to ${m.to}${m.lost ? ', lost' : ''}` }));
          fig.packets(list, k => { if (k === 'b') return StpPackets.arp(); const [a, b] = k.split('.'), m = steps[a].msgs[b]; return StpPackets.bpdu({ ...m, look: m.from === 'X' && !m.src ? 'Root priority' : m.src ? 'Bridge MAC' : 'Root path cost' }); }, s.event + s.guard); }
      };
      const start = at === 'act' ? steps.findIndex(x => ['accepts', 'rootguard', 'bpduguard', 'filtered', 'moved'].includes(x.kind)) + (s.guard === 'none' ? 1 : 0) : 0;
      player.load({ duration: T, stops: steps.map((x, i) => i * ST).concat(T), lanes, axis: steps.map((x, i) => ({ t: i * ST, text: pvst ? (x.t === null ? (i ? '' : 'before') : x.t + ' s') : String(i + 1) })).filter((x, i, l) => x.text && (!i || l[i - 1].text !== x.text)), draw }, start * ST);
    };
    fig.set((k, v) => { if (k === 'event') { s.event = v; s.look = 'S3'; } else s.guard = v; load(0); player.play(); });
    load('act');
  }
}
