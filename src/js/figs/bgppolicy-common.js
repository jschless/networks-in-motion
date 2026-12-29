/* Shared by this chapter’s three figures: steps that last as long as their sentence takes to read, a stream of data dots, and show bgp. */
(function (root) {
  const D = 0.55, HOP = 0.85;
  /* notes: [text]. Returns the start of every step and where t is. */
  function steps(notes) {
    const at = [0]; notes.forEach(n => at.push(at[at.length - 1] + Math.max(2.6, 0.7 + n.split(' ').length * 0.18))); const T = at[notes.length];
    return { at, T, where: t => { let i = 0; while (i < notes.length - 1 && t >= at[i + 1] - 1e-6) i++; return { i, q: Math.min(1, (t - at[i]) / Math.min(3, (at[i + 1] - at[i]) * 0.8)) }; },
      /* One bar for as long as pick(i) says the same. */
      segs: pick => { const out = []; notes.forEach((_, i) => { const s = pick(i), l = out[out.length - 1]; if (!s) return; if (l && l.text === s.text && l.kind === s.kind && Math.abs(l.b - at[i]) < 1e-6) l.b = at[i + 1]; else out.push({ a: at[i], b: at[i + 1], ...s }); }); return out; },
      stops: at.slice(), axis: notes.map((_, i) => ({ t: at[i], text: String(i + 1) })) };
  }
  /* A packet leaves every D seconds and follows the path that was in use when it left. path(t) returns { hops, lose: { from, keep }, end }.
     keep: one in so many survives the link that leaves `from`. */
  function stream(t, path, key, off = 0) {
    const out = [];
    for (let k = Math.floor((t - off) / D); k > (t - off) / D - 12; k--) {
      const born = k * D + off, u = (t - born) / HOP, leg = Math.floor(u), p = u - leg, w = path(Math.max(0, born)), n = w.hops.length - 1, drop = w.lose && ((k % w.lose.keep) + w.lose.keep) % w.lose.keep ? w.hops.indexOf(w.lose.from) : -1, dead = w.end === 'dropped' ? n - 1 : -1;
      if (u < 0 || leg >= n) continue; const bad = drop >= 0 ? drop : dead; if (bad >= 0 && leg > bad) continue;
      const edge = 0.7; if (leg === bad && p > edge) { out.push({ kind: 'dot', lost: true, from: w.hops[leg], to: w.hops[leg + 1], p: edge }); continue; }
      out.push({ kind: 'dot', key, from: w.hops[leg], to: w.hops[leg + 1], p });
    }
    return out;
  }
  /* rows: the model’s routes for one prefix, best first. peer(r) gives [address, router ID]. */
  function show(router, prefix, routes, peer, hot, extra = () => '') {
    if (!routes || !routes.length) return Kit.cli(router, `show bgp ipv4 unicast ${prefix}`, [{ hot, text: '% Network not in table' }]);
    return Kit.cli(router, `show bgp ipv4 unicast ${prefix}`, [{ text: `BGP routing table entry for ${prefix}` }, { text: `Paths: (${routes.length} available, best #1, table default)` }, ...routes.flatMap((r, i) => { const [a, id, nh] = peer(r);
      return [{ hot: hot && !i, text: `  ${r.path.length ? r.path.join(' ') : 'Local'}` }, { text: `    ${nh || a} from ${a} (${id})` }, { hot: hot && !i, text: `      Origin IGP, localpref ${r.lp}, valid, ${r.from ? (r.ibgp ? 'internal' : 'external') : 'sourced, local'}${i ? '' : ', best'}` }, ...(r.comm.length ? [{ hot: hot && !i, text: `      Community: ${r.comm.join(' ')}` }] : []), ...(extra(r) ? [{ text: '      ' + extra(r) }] : [])]; })]);
  }
  root.BgppolicyFig = { steps, stream, show };
})(self);
