/* ---- cut a link ---- */
{
  const { ROUTERS, LINKS, spf, cutLink, adjacency, RID, nodes, hosts, names, dur, routeLines } = OspfFig;
  const { Topology, Ladder, Player, Inspector, setHTML, table, cli, choices } = Kit;
  const $ = id => document.getElementById(id);
  const fig = Kit.mount('cut');
  if (fig) {
    const say = $('cut-say'), tab = $('cut-table'), out = $('cut-cli');
    const s = { cut: 'R4-R6', detect: 10, spf: 50, look: 'R1' };
    const player = fig.player;
    let pick = null, pickAt = -1;
    const choose = k => { player.pause(); pick = k; pickAt = player.t; player.show(); };
    const wire = new Inspector($('cut-wire'), 'cut', choose);
    const topo = new Topology($('cut-stage'), { nodes, hosts, onPacket: choose, links: LINKS, linkVerb: 'Cut', onNode: id => { s.look = id; player.show(); },
      onLink: id => { if (id === s.cut) return; s.cut = id; start(CUT_AT - 0.6); player.play(); } });
    const CUT_AT = 2.6, PER_HOP = 0.75, EVERY = 0.62;
    let sim, toPlay;

    const start = at => {
      sim = cutLink(s.cut, { detect: s.detect, spfDelay: s.spf });
      const A = sim.cut.a, B = sim.cut.b, N = sim.node;
      /* Stretch the busy milliseconds and squeeze the quiet ones. */
      const times = [...new Set([0, sim.detect, sim.born, ...sim.msgs.map(m => m.t1), ...ROUTERS.flatMap(r => [N[r].spf, N[r].fib])])].sort((a, b) => a - b);
      const at2 = [CUT_AT];
      times.slice(1).forEach((t, i) => at2.push(at2[i] + Math.max(0.5, 0.5 * Math.log2(1 + t - times[i]))));
      toPlay = ms => { const i = times.findIndex(t => t >= ms); if (i < 0) return at2[at2.length - 1];
        return i === 0 ? CUT_AT : at2[i - 1] + ((ms - times[i - 1]) / (times[i] - times[i - 1])) * (at2[i] - at2[i - 1]); };
      const end = at2[at2.length - 1] + 4;
      const msAt = p => { if (p < CUT_AT) return -1; let i = 0; while (i < times.length && at2[i] <= p + 1e-6) i++; return times[i - 1]; };

      /* Walk each packet through whatever forwarding entry is live when it arrives. */
      const pk = [];
      for (let p = 0.05; p < end; p += EVERY) {
        let q = p, here = 'R1', from = 'A', segs = [{ from: 'A', to: 'R1', a: p, b: p + PER_HOP * 0.6 }];
        q += PER_HOP * 0.6;
        for (let hop = 0; hop < 14; hop++) {
          if (here === 'R6') { segs.push({ from: 'R6', to: 'B', a: q, b: q + PER_HOP * 0.6 }); break; }
          const nh = sim.fibAt(msAt(q))[here].hops[0], dead = topo.linkId ? [here + '-' + nh, nh + '-' + here].includes(s.cut) : false;
          const b = q + PER_HOP;
          if (dead && b > CUT_AT) { const stop = Math.max(0.3, (CUT_AT - q) / PER_HOP); segs.push({ from: here, to: nh, a: q, b: q + PER_HOP * stop, stop, lost: true }); break; }
          segs.push({ from: here, to: nh, a: q, b }); from = here; here = nh; q = b;
        }
        pk.push(segs);
      }

      const notes = [{ t: 0, text: `Traffic from A to B follows the yellow path, ${path(sim.fibAt(-1)).join(', ')}. Every router holds the same map.` },
        { t: CUT_AT, text: flowNow(0).end === 'hole' ? `The ${A}–${B} link is cut. ${flowNow(0).at} doesn’t know yet and keeps sending packets into it.` : `The ${A}–${B} link is cut. This traffic doesn’t use it, but every router still has to update its map.` },
        { t: toPlay(sim.detect), text: `After ${dur(sim.detect)}, ${A} and ${B} notice. They are the only two routers that know.` },
        { t: toPlay(sim.born), text: `${A} and ${B} each write a new router LSA without the dead link and send it to every other neighbor.` }];
      const seen = new Set([A, B]);
      for (const t of [...new Set(sim.msgs.map(m => m.t1))]) {
        const fresh = [...new Set(sim.msgs.filter(m => m.t1 === t && !m.dup && !seen.has(m.to)).map(m => m.to))].sort();
        fresh.forEach(r => seen.add(r));
        const dup = sim.msgs.some(m => m.t1 === t && m.dup);
        notes.push({ t: toPlay(t), text: fresh.length ? `${names(fresh)} ${fresh.length > 1 ? 'receive their first copy and pass it' : 'receives its first copy and passes it'} on before calculating anything. Flooding comes first.`
          : dup ? 'Extra copies arrive over other links. The sequence number shows they are already known, so they stop here.' : 'The second LSA of the pair arrives and is passed on.' });
      }
      const spfs = [...new Set(ROUTERS.map(r => N[r].spf))].sort((a, b) => a - b);
      notes.push({ t: toPlay(spfs[0]), text: `${names(ROUTERS.filter(r => N[r].spf === spfs[0]))} ${ROUTERS.filter(r => N[r].spf === spfs[0]).length > 1 ? 'have' : 'has'} waited ${dur(s.spf)} in case more LSAs arrive, and now runs SPF. The rest follow in the order they heard.`.replace(/have (.*) now runs/, 'have $1 now run') });
      for (const f of [...new Set(ROUTERS.map(r => N[r].fib))].sort((a, b) => a - b)) {
        const who = ROUTERS.filter(r => N[r].fib === f), w = flowNow(f), moved = who.filter(r => N[r].changed);
        const did = moved.length ? moved.map(r => `${r} now forwards to ${names(N[r].after.hops)}.`).join(' ') : `${names(who)} finish${who.length > 1 ? '' : 'es'} with no change to this route.`;
        const then = w.end === 'loop' ? ` But ${w.at} still has its old route and sends the packets straight back. This is a micro-loop.`
          : w.end === 'hole' ? ' New packets from A are still lost.'
          : flowNow(f - 1).end !== 'ok' ? ` New packets from A get through, ${dur(f)} after the cut.` : '';
        notes.push({ t: toPlay(f), text: did + then });
      }
      notes.push({ t: end - 1.5, text: sim.hole + sim.loop ? `Converged. A sender doing 1,000 packets a second had ${(sim.hole + sim.loop).toLocaleString('en-US')} fall in the bad window: ${sim.hole.toLocaleString('en-US')} into the black hole${sim.loop ? ` and ${sim.loop} into the loop` : ''}.` : 'Converged. This traffic never lost a packet.' });

      const lanes = [{ label: 'A to B', segs: [{ a: 0, b: CUT_AT, kind: 'path', text: 'delivered' }, ...sim.flow.map(f => ({ a: toPlay(f.t0), b: f.t1 === Infinity ? end : toPlay(f.t1),
        kind: { ok: 'path', hole: 'gap', loop: 'loop' }[f.end], text: f.end === 'ok' ? 'delivered' : f.end === 'hole' ? 'black hole, ' + dur(f.t1 - f.t0) : 'loop, ' + dur(f.t1 - f.t0) }))] }];
      for (const r of ROUTERS) lanes.push({ label: r, ticks: sim.msgs.filter(m => m.to === r).map(m => toPlay(m.t1)), segs: [
        { a: toPlay(N[r].map), b: toPlay(N[r].spf), kind: 'wait', text: 'waiting' }, { a: toPlay(N[r].spf), b: toPlay(N[r].fib), kind: 'work', text: 'SPF' }, { a: toPlay(N[r].fib), b: end, kind: 'done', text: 'new route' }] });
      const axis = [{ t: CUT_AT, text: 'cut' }, ...times.slice(1).map(t => ({ t: toPlay(t), text: dur(t) }))];

      const draw = (p, playing) => {
        const ms = msAt(p), fib = sim.fibAt(ms), down = p >= CUT_AT, wk = OSPF.walk(fib, down ? s.cut : '', 'R1', 'R6');
        const on = new Set(wk.path.slice(1).map((n, i) => topoId(wk.path[i], n)));
        const v = { links: {}, nodes: {}, moving: [] };
        LINKS.forEach(l => (v.links[l.id] = { cost: l.cost, cut: down && l.id === s.cut, band: on.has(l.id) }));
        ROUTERS.forEach(r => { const n = N[r], st = p >= toPlay(n.fib) ? 2 : p >= toPlay(n.map) ? 1 : 0;
          v.nodes[r] = { sel: r === s.look, tone: down ? ['', 'told', 'done'][st] : '', badge: down ? ['old map', 'new map', n.changed ? 'new route' : 'no change'][st] : '' }; });
        for (const segs of pk) for (const g of segs) {
          if (p >= g.a && p < g.b) v.moving.push({ kind: 'dot', key: `d.${pk.indexOf(segs)}.${segs.indexOf(g)}`, from: g.from, to: g.to, p: ((p - g.a) / (g.b - g.a)) * (g.stop || 1) });
          else if (g.lost && p >= g.b && p < g.b + 0.5) v.moving.push({ kind: 'dot', lost: true, from: g.from, to: g.to, p: g.stop });
        }
        for (const m of sim.msgs) { const a = toPlay(m.t0), b = toPlay(m.t1);
          if (p >= a && p < b) v.moving.push({ kind: 'slip', key: 'u.' + sim.msgs.indexOf(m), from: m.from, to: m.to, p: 0.2 + 0.6 * ((p - a) / (b - a)), text: 'LSA ' + m.origin, short: m.origin, hollow: m.dup }); }
        topo.update(v);
        if (!playing) {
          if (Math.abs(p - pickAt) > 1e-6) pick = null;
          const name = k => { const [t, i, j] = k.split('.'); if (t === 'd') { const g = pk[i][j]; return { key: k, text: `Ping ${+i + 1}`, sub: `${g.from} to ${g.to}, TTL ${64 - j}` }; }
            const m = sim.msgs[i]; return { key: k, text: 'LS Update', sub: `${m.from} to ${m.to}, LSA from ${m.origin}${m.dup ? ', duplicate' : ''}` }; };
          const live = v.moving.filter(m => m.key).sort((a, b) => (a.kind === 'slip' ? 0 : 1) - (b.kind === 'slip' ? 0 : 1)).map(m => m.key);
          const past = sim.msgs.map((m, i) => ({ i, t: m.t1 })).filter(m => p >= toPlay(m.t)).reverse().map(m => 'u.' + m.i);
          const keys = [...live, ...past], key = keys.includes(pick) ? pick : keys[0];
          wire.show(keys.map(name), key, () => { const [t, i, j] = key.split('.'); return t === 'd' ? Packets.data(pk[i][j], +j, +i + 1) : Packets.flooded(sim.msgs[i], s.cut, s.detect === 10); }, key && [key, s.cut, s.detect, s.spf].join());
        }
        say.setAttribute('aria-live', playing ? 'off' : 'polite');
        setHTML(say, Kit.esc([...notes].sort((a, b) => a.t - b.t).filter(n => n.t <= p + 0.01).pop().text));
        setHTML(tab, table(['Router', 'Map', 'Next hop to R6', 'Cost'], ROUTERS.map(r => ({ sel: r === s.look, hot: down && ms >= N[r].fib && N[r].changed,
          cells: [r, down && p >= toPlay(N[r].map) ? 'new' : 'old', r === 'R6' ? 'itself' : fib[r].hops.join(', '), fib[r].cost] }))));
        const L = s.look, fresh = down && ms >= N[L].fib && N[L].changed;
        setHTML(out, L === 'R6' ? cli('R6', 'show ip route 6.6.6.6', [{ text: 'C        6.6.6.6 is directly connected, Loopback0' }])
          : cli(L, 'show ip route ospf | include 6.6.6.6', routeLines('R6', fib[L].cost, fib[L].hops, L, fresh ? '00:00:00' : '01:12:40', fresh)));
      };
      player.load({ duration: end, stops: [...new Set(notes.map(n => n.t))].sort((a, b) => a - b), lanes, axis, draw }, at);
    };
    const topoId = (a, b) => (LINKS.some(l => l.id === a + '-' + b) ? a + '-' + b : b + '-' + a);
    const path = fib => OSPF.walk(fib, '', 'R1', 'R6').path;
    const flowNow = ms => sim.flow.find(f => ms >= f.t0 && ms < f.t1) || { end: 'ok' };
    choices($('cut-set'), (k, v) => { s[k === 'cut-detect' ? 'detect' : 'spf'] = +v; start(CUT_AT - 0.6); player.play(); });
    start(0);
    player.seek(toPlay(sim.born) + 0.7);
  }
}
