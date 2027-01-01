/* Failover: cut or repair a link and watch RSTP or 802.1D react. */
{
  const { SW, LINKS, run, portNo, show } = Stp, { Topology } = Kit, fig = Kit.mount('stp-fail', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2, s = { mode: 'rstp', event: 'cut', id: 'S1-S3', look: 'S3' };
    const names = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]), uniq = l => [...new Set(l)], es = (l, one, many) => (l.length > 1 ? many : one);
    const topo = new Topology($('stage'), { nodes: { S1: { x: 0.28, y: 0.22, sw: 1, up: 1 }, S2: { x: 0.72, y: 0.22, sw: 1, up: 1 }, S3: { x: 0.28, y: 0.76, sw: 1 }, S4: { x: 0.72, y: 0.76, sw: 1 } }, hosts: [{ id: 'A', at: 'S3', x: 0.07, y: 0.76 }, { id: 'B', at: 'S2', x: 0.93, y: 0.22 }], links: LINKS, linkVerb: 'Cut',
      onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose,
      onLink: id => { s.event = s.event === 'cut' && s.id === id ? 'restore' : 'cut'; s.id = id; load(ST); player.play(); } });

    /* What happened, in words, from the facts the model reports. */
    function tell(r, x) {
      const F = k => x.facts.filter(f => f.kind === k), who = k => uniq(F(k).map(f => f.sw)), has = k => F(k).length > 0, out = [], [a, b] = r.id.split('-'), rapid = r.mode === 'rstp', S = t => out.push(t);
      if (has('normal')) return r.event === 'cut' ? `S1 is the root, and every 2 seconds a hello leaves each designated port. ${rapid ? 'S3 and S4 each hold a second port, toward S2, in reserve. That is their alternate port.' : 'S3 and S4 each block the port toward S2. In 802.1D that is only a blocked port, not a prepared backup.'}`
        : `The link between ${a} and ${b} is still down, and the tree has settled without it. Now it is repaired.`;
      if (has('done')) { const sec = r.outage.map(([p, q]) => q - p)[0], p = names(x.path);
        if (!r.lost) return `Settled. Frames between A and B kept using ${p} the whole time${r.mode === 'stp' ? ', though every switch now ages out MAC addresses early and floods more until it learns them again' : ''}.`;
        return rapid ? `Settled. A reaches B through ${p}. It took a few messages and no timer, so once the switches notice that the link changed, this takes well under a second.` : `Settled. A reaches B through ${p}, after ${sec} seconds with no connection.`; }
      if (has('down')) S(`The link between ${a} and ${b} fails.`);
      if (has('up')) S(`The link between ${a} and ${b} comes back. Both new ports are designated for now, and neither forwards yet.${rapid ? ' Each sends a proposal: let me forward, unless you know better.' : ' In 802.1D they start with 15 seconds of listening.'}`);
      if (has('hello')) return r.event === 'cut' ? 'At the next hello, S3 and S4 are designated on their links to S2, so for the first time they tell S2 that S1 is still alive.' : `At the next hello, BPDUs cross the repaired link for the first time.`;
      if (rapid) {
        if (has('down') && x.facts.length === 1) S(`${b}’s end was only the alternate port. No port starts forwarding, so RSTP announces nothing and nobody loses a MAC address.`);
        for (const f of F('alt-root')) S(`${f.sw} just lost its root port. Its alternate port to ${f.to} takes over and forwards at once, with no handshake and no timer.`);
        for (const f of F('claims')) S(`${f.sw} loses its root port and has no alternate, because it was the designated bridge on its other links. All it can do is claim to be the root.`);
        if (has('accepts')) S(`${names(who('accepts'))} hear worse news than before, but from the designated bridge on that link, so RSTP believes it at once. Both know a better root, S1. Each makes its port designated and sends a proposal.`);
        if (has('root')) S(`${names(who('root'))} drops its claim. S3 and S4 offer equal paths, and S3 has the lower bridge ID, so the port to S3 becomes the root port.`);
        for (const w of who('new-root')) S(`${w} hears a shorter path to the root. It first makes sure no loop can form: ${names(uniq([...F('blocks'), ...F('sync')].filter(f => f.sw === w).map(f => `its port to ${f.to}`))) || 'every other port'} stops forwarding. Then its new root port opens and it sends an agreement.`);
        const w = who('agrees').filter(z => !who('new-root').includes(z));
        if (w.length) {
          if (has('root')) S('The port to S4 becomes an alternate and blocks. S2 answers both proposals with an agreement.');
          else if (has('blocks')) S(`${names(w)} hear${es(w, 's', '')} a better BPDU on the link to S2, block${es(w, 's', '')} that port and agree${es(w, 's', '')}. Now S2 can open its end safely.`);
          else S(`${names(w)} already ha${es(w, 's', 've')} a better path to the root, so the new port becomes an alternate. ${names(w)} agree${es(w, 's', '')}, which tells ${uniq(F('agrees').map(f => f.to))[0]} that forwarding is safe.`); }
        for (const w of uniq([names(who('agreed'))].filter(Boolean))) S(`The agreement arrives, and ${w} open${es(who('agreed'), 's', '')} the port to ${names(uniq(F('agreed').map(f => f.to)))} without waiting.`);
        if (has('tc')) S(`A port that starts forwarding is a topology change, so ${names(who('tc'))} send${es(who('tc'), 's', '')} BPDUs with the TC flag.`);
        if (has('flush')) S(`${names(who('flush'))} receive${es(who('flush'), 's', '')} the TC and flush${es(who('flush'), 'es', '')} the MAC addresses learned on every other port${x.msgs.length ? `, then pass${es(who('flush'), 'es', '')} it on` : ''}.${x.msgs.length ? '' : ' Unknown addresses are flooded and learned again.'}`);
        if (!out.length) S('The last TC reaches an alternate port, which ignores it.');
        return out.join(' ');
      }
      if (has('claims')) S('S2 loses its root port and claims to be the root. S3 and S4 ignore that, because the BPDU they already hold from S2 is better. They will believe it until it expires.');
      if (has('expired')) S(`S2’s last good BPDU arrived with a message age of 1 second. It has now reached the max age of 20, so ${names(who('expired'))} discard it. Their ports to S2 become designated and start listening.`);
      if (has('listening') && has('down')) for (const f of F('listening')) S(`${f.sw} makes its port to ${f.to} the root port, but the port must spend 15 seconds listening and 15 learning first.`);
      if (has('root')) S('S2 gives up its claim. The port to S3 becomes its root port, and the port to S4 blocks.');
      else if (has('blocks')) { const w = who('blocks'), t = F('blocks')[0].to; if (r.event === 'restore' && (r.id === 'S1-' + w[0] || r.id === 'S1-S2')) S(r.id === 'S1-S2' ? `S2 has a better offer now, so ${names(w)} block their ports to it at once. S2’s new root port is still listening, so S2 is cut off until that port forwards.` : `${names(w)} now has a shorter path, so its port to ${t} blocks at once. The new root port is still listening, so ${names(w)} is cut off until that port forwards.`); else S(`${names(w)} already ha${es(w, 's', 've')} a better path to the root, so the new port blocks.`); }
      if (has('listening') && !has('down') && !has('up') && !has('expired')) for (const f of F('listening')) S(`${f.sw} hears a shorter path across the repaired link. That makes it the designated bridge on its other links, so its port to ${f.to} starts listening.`);
      if (has('down') && x.facts.length < 4 && !has('listening')) S(`${b}’s end was blocked, but ${a}’s end was forwarding. In 802.1D, losing a forwarding port counts as a topology change.`);
      if (has('learning')) { const l = F('learning'); S(`Listening is over. ${names(uniq(l.map(f => `${f.sw}’s port to ${f.to}`)))} move${es(l, 's', '')} to learning, which fills the MAC table and still forwards nothing.`); }
      if (has('forwards')) { const l = F('forwards'); S(`${names(l.map(f => `${f.sw}’s port to ${f.to}`))} finally forward${es(l, 's', '')}, ${x.t} seconds after the ${r.event === 'cut' ? 'failure' : 'repair'}.`); }
      const start = who('tcn').filter(w => !who('acks').includes(w)), relay = who('acks').filter(w => w !== 'S1');
      if (start.length) S(`${names(start)} report${es(start, 's', '')} a topology change by sending a TCN out of ${es(start, 'its root port', 'their root ports')}.`);
      if (relay.length) S(`${names(relay)} acknowledges the TCN${who('tcn').includes(relay[0]) ? ' and sends one of its own toward the root' : ''}.`);
      if (who('acks').includes('S1')) S('The TCN reaches the root. S1 acknowledges it and will set the topology change flag in its hellos for 35 seconds.');
      else if (who('root-tc').includes('S1')) S('S1 is the root and lost a forwarding port, so it will set the topology change flag for 35 seconds.');
      if (has('ages')) S(`${names(who('ages'))} see${es(who('ages'), 's', '')} the topology change flag and age${es(who('ages'), 's', '')} MAC addresses out after 15 seconds instead of 300.`);
      return out.join(' ');
    }

    const span = r => { if (!r.lost) return 'none'; if (r.mode === 'rstp') return 'under 1 s'; const [p, q] = r.outage[0]; return q - p + ' s'; };
    const load = at => {
      const r = run(s.mode, s.event, s.id), other = run(s.mode === 'rstp' ? 'stp' : 'rstp', s.event, s.id), pair = s.mode === 'rstp' ? [r, other] : [other, r], steps = r.steps, T = steps.length * ST, [ea, eb] = s.id.split('-');
      const notes = steps.map(x => tell(r, x)), quick = s.mode === 'rstp';
      const lane = (label, pick) => { const segs = []; steps.forEach((x, i) => { const v = pick(x, i); if (!v) return; const l = segs[segs.length - 1]; if (l && l.text === v.text && l.b === i * ST) l.b += ST; else segs.push({ a: i * ST, b: (i + 1) * ST, ...v }); }); return { label, segs, ticks: [] }; };
      const kinds = { forwarding: 'done', down: 'gap' }, moved = SW.flatMap(w => Object.keys(steps[0].nodes[w].ports).filter(t => uniq(steps.map(x => x.nodes[w].ports[t].state)).length > 1).map(t => [w, t])).filter(([w, t]) => ![ea, eb].every(z => z === w || z === t) || s.event === 'restore');
      const lanes = [lane('A to B', x => (x.path ? { kind: 'path', text: x.path.join(' ') } : { kind: 'gap', text: 'cut off' })), ...moved.map(([w, t]) => lane(`${w}-${t}`, x => { const v = x.nodes[w].ports[t].state; return { kind: kinds[v] || 'wait', text: v }; }))];
      const draw = (p, playing) => {
        const i = Math.min(steps.length - 1, Math.floor(p / ST)), x = steps[i], q = (p - i * ST) / ST, v = { links: {}, nodes: {}, moving: [] };
        LINKS.forEach(l => { const pa = x.nodes[l.a].ports[l.b], pb = x.nodes[l.b].ports[l.a], down = pa.state === 'down', on = x.path && x.path.some((z, k) => k && [x.path[k - 1] + '-' + z, z + '-' + x.path[k - 1]].includes(l.id));
          v.links[l.id] = { cost: 4, cut: down, band: !!on, block: down ? [] : [pa.state !== 'forwarding' && l.a, pb.state !== 'forwarding' && l.b].filter(Boolean) }; });
        const did = k => x.facts.some(f => k.includes(f.kind) && f.sw), flushed = w => x.facts.some(f => f.sw === w && ['tc', 'flush'].includes(f.kind)), aged = w => x.facts.some(f => f.sw === w && f.kind === 'ages');
        SW.forEach(w => { const n = x.nodes[w]; v.nodes[w] = { sel: w === s.look, tone: n.rp === null ? 'told' : '', badge: flushed(w) ? 'flushes MACs' : aged(w) ? 'aging 15 s' : n.rp === null ? (w === 'S1' ? 'root' : 'claims root') : 'cost ' + n.cost }; });
        if (q < 0.92 && p < T) x.msgs.forEach((m, k) => { const nth = x.msgs.slice(0, k).filter(o => o.from === m.from).length, p0 = 0.24 + 0.17 * nth, [text, short] = StpPackets.label(m); v.moving.push({ kind: 'slip', key: i + '.' + k, from: m.from, to: m.to, p: p0 + (q / 0.92) * (0.76 - p0), text, short }); });
        topo.update(v); fig.say(notes[i], playing);
        const L = s.look, n = x.nodes[L], prev = i ? steps[i - 1].nodes[L] : n;
        fig.table(`<h4>${L}’s ports. MAC aging: ${n.aging} s</h4>` + Kit.table(['Port', 'To', 'Role', 'State'], Object.entries(n.ports).map(([t, o]) => ({ hot: o.state !== prev.ports[t].state || o.role !== prev.ports[t].role, cells: ['Gi0/' + portNo(L, t), t, o.role === 'alternate' && !quick ? 'blocked' : o.role, o.state] })))
          + `<h4 style="margin-top:14px">A and B are cut off for</h4>` + Kit.table(['', 'RSTP', '802.1D'], [{ cells: [`${ea}–${eb} ${s.event === 'cut' ? 'fails' : 'returns'}`, ...pair.map(span)] }]));
        fig.cli(Kit.cli(L, 'show spanning-tree vlan 1', show({ proto: r.mode, rootBid: r.bid[n.root], cost: n.cost, rp: n.rp && portNo(L, n.rp), bid: r.bid[L], aging: n.aging, ports: Object.entries(n.ports).filter(([, o]) => o.state !== 'down').map(([t, o]) => ({ n: portNo(L, t), role: o.role, state: o.state, hot: o.state !== 'forwarding' })) })));
        if (!playing) { const list = []; for (let k = i; k >= 0; k--) steps[k].msgs.forEach((m, j) => list.push({ key: k + '.' + j, text: { rst: 'RSTP BPDU', config: 'Config BPDU', tcn: 'TCN BPDU' }[m.type], sub: `${m.from} to ${m.to}, ${StpPackets.label(m)[0]}` }));
          fig.packets(list, k => { const [a, b] = k.split('.'); return StpPackets.bpdu(steps[a].msgs[b]); }, s.mode + s.event + s.id); }
      };
      player.load({ duration: T, stops: steps.map((x, i) => i * ST).concat(T), lanes, axis: steps.map((x, i) => ({ t: i * ST, text: quick ? (x.t === null ? 'before' : String(i)) : x.t === null ? 'before' : x.t + ' s' })).filter((x, i, l) => !i || l[i - 1].text !== x.text), draw }, at);
    };
    fig.set((k, v) => { s.mode = v; load(ST); player.play(); });
    load(ST);
  }
}
