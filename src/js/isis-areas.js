/* Levels, the attached bit, route leaking and the overload bit in a network of three areas. No drawing code. */
(function (root) {
  const RS = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'];
  const ROLE = { R1: { l: [1], area: '49.0001' }, R2: { l: [1, 2], area: '49.0001' }, R3: { l: [1, 2], area: '49.0001' }, R4: { l: [2], area: '49.0002' }, R5: { l: [1, 2], area: '49.0003' }, R6: { l: [1], area: '49.0003' } };
  const LINKS = [['R1', 'R2', 10, 1], ['R1', 'R3', 20, 1], ['R2', 'R4', 10, 2], ['R3', 'R5', 10, 2], ['R4', 'R5', 40, 2], ['R5', 'R6', 10, 1]].map(([a, b, cost, level]) => ({ id: a + '-' + b, a, b, cost, level }));
  const lo = r => `10.0.0.${r[1]}`, GOAL = lo('R6'), key = (r, l) => `${r}/${l}`, live = cfg => LINKS.filter(l => !cfg.cut.includes(l.id));
  const list = a => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0]);

  /* Dijkstra over the LSPs of one level. A link counts only if both ends report it. Nothing passes through an overloaded router. */
  function spf(db, level, from) {
    const d = { [from]: { cost: 0, hop: null } }, done = new Set();
    for (;;) {
      const x = Object.keys(d).filter(r => !done.has(r)).sort((a, b) => d[a].cost - d[b].cost || (a < b ? -1 : 1))[0]; if (!x) return d;
      done.add(x); const L = db[key(x, level)]; if (!L || (L.ol && x !== from)) continue;
      L.nbrs.forEach(n => { const o = db[key(n.id, level)]; if (!o || !o.nbrs.some(z => z.id === x)) return; const c = d[x].cost + n.metric; if (!d[n.id] || c < d[n.id].cost) d[n.id] = { cost: c, hop: x === from ? n.id : d[x].hop }; });
    }
  }
  /* RFC 5302: level 1 first, then level 2, then prefixes that were leaked down from level 2. */
  const RANK = { L1: 0, L2: 1, ia: 2, 'L1*': 3 };
  function routes(db, r) {
    const out = { [lo(r)]: { type: 'local', cost: 0, hop: null } }, better = (a, b) => !b || (b.type !== 'local' && (RANK[a.type] < RANK[b.type] || (a.type === b.type && a.cost < b.cost)));
    ROLE[r].l.forEach(level => { const d = spf(db, level, r);
      for (const x in d) if (x !== r) { const L = db[key(x, level)];
        L.prefixes.forEach(p => { const c = { type: p.down ? 'ia' : 'L' + level, cost: d[x].cost + p.metric, hop: d[x].hop, by: x }; if (better(c, out[p.p])) out[p.p] = c; });
        /* The default route: the nearest router in the area that sets the attached bit. Only level 1 routers follow it. */
        if (level === 1 && L.att && !L.ol && ROLE[r].l.length === 1) { const c = { type: 'L1*', cost: d[x].cost, hop: d[x].hop, by: x }; if (!out.default || c.cost < out.default.cost) out.default = c; } } });
    return out;
  }
  const find = (db, r, dst) => { const t = routes(db, r); return t[dst] || t.default || null; };

  /* What a router writes about itself, given what the others wrote. */
  function write(cfg, db, r, level) {
    const R = ROLE[r], ol = cfg.ol === r, both = R.l.length > 1, t = routes(db, r), prefixes = [{ p: lo(r), len: 32, metric: 0 }];
    const nbrs = live(cfg).filter(l => l.level === level && (l.a === r || l.b === r)).map(l => ({ id: l.a === r ? l.b : l.a, metric: l.cost }));
    if (both && !ol) {
      if (level === 2) Object.entries(t).forEach(([p, x]) => { if (x.type === 'L1') prefixes.push({ p, len: 32, metric: x.cost }); });
      if (level === 1 && cfg.leak && ROLE[r].area === '49.0001' && t[GOAL]?.type === 'L2') prefixes.push({ p: GOAL, len: 32, metric: t[GOAL].cost, down: true });
    }
    prefixes.sort((a, b) => (a.p < b.p ? -1 : 1));
    /* Attached means that level 2 reaches a router in another area. It doesn't mean that it reaches all of them. */
    const att = level === 1 && both && !ol && Object.keys(spf(db, 2, r)).some(x => ROLE[x].area !== R.area);
    return { id: r, level, both, area: R.area, addr: lo(r), nbrs, prefixes, att, ol };
  }
  const same = (a, b) => JSON.stringify([a.nbrs, a.prefixes, a.att, a.ol]) === JSON.stringify([b.nbrs, b.prefixes, b.att, b.ol]);
  const KEYS = RS.flatMap(r => ROLE[r].l.map(l => [r, l]));
  /* Waves of new LSPs until nothing changes. The first wave holds what a router sees on its own links and in its own configuration. */
  function converge(cfg, old) {
    const waves = []; let db = old || Object.fromEntries(KEYS.map(([r, l]) => [key(r, l), { id: r, level: l, nbrs: [], prefixes: [], att: false, ol: false, seq: 1 }]));
    const commit = next => { const keys = Object.keys(next).filter(k => !same(next[k], db[k])); if (!keys.length) return false; const was = db; db = { ...db }; keys.forEach(k => (db[k] = { ...next[k], seq: was[k].seq + 1 })); waves.push({ keys, was, db }); return true; };
    const all = f => Object.fromEntries(KEYS.map(([r, l]) => [key(r, l), f(r, l)]));
    if (old) commit(all((r, l) => { const n = write(cfg, db, r, l), o = db[key(r, l)]; return n.ol !== o.ol ? n : { ...o, nbrs: n.nbrs }; }));
    let n = 0; while (commit(all((r, l) => write(cfg, db, r, l)))) if (n++ > 12) throw new Error('no end');
    return { db, waves };
  }
  function walk(db, cfg, from, to) {
    const path = [from], dst = lo(to), used = []; let at = from;
    while (at !== to) { const x = find(db, at, dst); if (!x || !x.hop) return { ok: false, path, used, at, why: 'none' }; used.push({ at, ...x });
      if (!live(cfg).some(l => l.id === [at, x.hop].sort().join('-'))) return { ok: false, path, used, at, why: 'cut' };
      if (path.includes(x.hop)) return { ok: false, path: [...path, x.hop], used, at, why: 'loop' }; at = x.hop; path.push(at); }
    return { ok: true, path, used, cost: path.slice(1).reduce((n, x, i) => n + LINKS.find(l => l.id === [x, path[i]].sort().join('-')).cost, 0) };
  }
  /* The cheapest path over the working links, which no router in area 49.0001 can compute. Overloaded routers aren't crossed. */
  function best(cfg) { const d = { R1: 0 }, via = {}, done = new Set(); for (;;) { const x = Object.keys(d).filter(r => !done.has(r)).sort((a, b) => d[a] - d[b])[0]; if (!x) break; done.add(x); if (cfg.ol === x && x !== 'R1') continue;
    live(cfg).forEach(l => { const y = l.a === x ? l.b : l.b === x ? l.a : null; if (y && (d[y] === undefined || d[x] + l.cost < d[y])) { d[y] = d[x] + l.cost; via[y] = x; } }); }
    if (d.R6 === undefined) return null; const path = ['R6']; while (path[0] !== 'R1') path.unshift(via[path[0]]); return { cost: d.R6, path }; }
  /* How an LSP spreads: over the links of its level, one hop at a time. */
  function spread(cfg, k) { const [from, l] = k.split('/'), seen = new Set([from]), hops = []; let edge = [from], n = 0;
    while (edge.length) { const next = []; edge.forEach(x => live(cfg).forEach(e => { if (e.level !== +l || (e.a !== x && e.b !== x)) return; const y = e.a === x ? e.b : e.a; if (seen.has(y)) return; seen.add(y); next.push(y); hops.push({ from: x, to: y, n, key: k }); })); edge = next; n++; } return hops; }

  const arrow = p => p.join(', ');
  function verdict(cfg, db) {
    const go = walk(db, cfg, 'R1', 'R6'), back = walk(db, cfg, 'R6', 'R1'), top = best(cfg), f = go.used[0], how = f && (f.type === 'ia' ? `R1 has its own route to ${GOAL}, leaked by ${f.by}.` : `R1 has only a default route, toward ${f.by}, the nearest attached router.`);
    let text;
    if (!f) text = `R1 has no route to ${GOAL} and no default, because no router in its area can take it out.`;
    else if (!go.ok) text = `${how} ${go.at} has no route to ${GOAL} and drops the ping.${top ? ` The path through ${top.path.slice(1, -1).join(' and ')} works, but R1 has no reason to use it.` : ''}`;
    else text = `${how} The ping takes ${arrow(go.path)} at cost ${go.cost}.${top && top.cost < go.cost ? ` Through ${top.path[1]} it would cost ${top.cost}, and R1 can’t see that.` : f.type === 'ia' ? ' That is the best path.' : ''}`;
    const reply = !go.ok ? '' : !back.ok ? (back.used.length ? `The reply is lost at ${back.at}, which has no way back to R1.` : 'R6 has no route for the reply, because R5 no longer says that it is attached.')
      : back.path.slice().reverse().join() === go.path.join() ? 'The reply comes back the same way.' : `The reply takes ${arrow(back.path)}. Each direction is decided on its own.`;
    return { go, back, top, text, reply };
  }
  function tell(cfg, w, i) {
    const out = [], who = p => p.replace('10.0.0.', 'R');
    const lost = [], got = []; w.keys.forEach(k => { const a = w.was[k], b = w.db[k], l = b.level;
      if (a.nbrs.length > b.nbrs.length) lost.push([b.id, l]); if (a.nbrs.length < b.nbrs.length) got.push([b.id, l]); });
    if (lost.length) out.push(`${list(lost.map(x => x[0]))} each write a new level ${lost[0][1]} LSP without the other. It goes to every level ${lost[0][1]} router they can reach, and no further.`);
    if (got.length > 2) out.push('The routers at both ends of each link list each other again, in new LSPs.');
    else if (got.length) out.push(`${list(got.map(x => x[0]))} each write a new level ${got[0][1]} LSP that lists the other.`);
    const ol = w.keys.filter(k => w.was[k].ol !== w.db[k].ol); [...new Set(ol.map(k => w.db[k].id))].sort((a, b) => cfg.ol === b ? -1 : cfg.ol === a ? 1 : 0).forEach(r => { const mine = ol.filter(k => w.db[k].id === r), b = w.db[mine[0]]; out.push(b.ol ? `${r} sets the overload bit in ${mine.length > 1 ? 'both of its LSPs' : 'its LSP'}: no transit traffic, please.${b.both ? ' It also stops saying that it is attached.' : ''} Its adjacencies stay up.` : `${r} clears the overload bit and carries transit traffic again.`); });
    const att = w.keys.filter(k => w.was[k].att !== w.db[k].att && w.was[k].ol === w.db[k].ol);
    [true, false].forEach(on => { const rs = att.filter(k => w.db[k].att === on).map(k => w.db[k].id); if (rs.length) out.push(rs.length > 1 ? (on ? `${list(rs)} reach another area through level 2 again, so they set the attached bit in their level 1 LSPs.` : `${list(rs)} no longer reach any other area through level 2, so they clear the attached bit in their level 1 LSPs.`)
      : on ? `${rs[0]} reaches another area through level 2 again, so it sets the attached bit in its level 1 LSP.` : `${rs[0]} no longer reaches any other area through level 2, so it clears the attached bit in its level 1 LSP.`); });
    const pre = (l, down) => { const add = [], del = [], chg = []; w.keys.forEach(k => { const a = w.was[k], b = w.db[k]; if (b.level !== l || a.ol !== b.ol) return; const A = Object.fromEntries(a.prefixes.map(p => [p.p, p])), B = Object.fromEntries(b.prefixes.map(p => [p.p, p])); for (const p in B) if (!!B[p].down === down) { if (!A[p]) add.push([b.id, p]); else if (A[p].metric !== B[p].metric) chg.push([b.id, p, B[p].metric]); } for (const p in A) if (!!A[p].down === down && !B[p]) del.push([b.id, p]); }); return { add, del, chg }; };
    const dn = pre(1, true), up = pre(2, false), who2 = a => list([...new Set(a.map(x => x[0]))]), what = a => list([...new Set(a.map(x => who(x[1])))]), s = a => (new Set(a.map(x => x[0])).size > 1 ? '' : 's');
    if (dn.add.length) out.push(dn.add.length > 1 ? `${who2(dn.add)} copy ${GOAL} from level 2 into their level 1 LSPs, with the cost and the down bit.` : `${who2(dn.add)} copies ${GOAL} from level 2 into its level 1 LSP, with the cost and the down bit.`);
    if (dn.del.length) out.push(`${who2(dn.del)} stop${s(dn.del)} leaking ${GOAL} into level 1.`);
    if (dn.chg.length) out.push(`${list(dn.chg.map(x => `${x[0]} leaks ${GOAL} with the new cost of ${x[2]}`))}.`);
    const few = a => new Set(a.map(x => x[0])).size === 1;
    if (up.add.length) out.push(few(up.add) ? `${who2(up.add)} advertises the loopback of ${what(up.add)} into level 2.` : `${who2(up.add)} each advertise the loopbacks they reach again into level 2.`);
    if (up.del.length) out.push(few(up.del) ? `${who2(up.del)} withdraws the loopback of ${what(up.del)} from level 2.` : `${who2(up.del)} each withdraw from level 2 the loopbacks they can’t reach any more.`);
    if (up.chg.length && !up.add.length && !up.del.length) out.push(`${who2(up.chg)} adjust${s(up.chg)} costs in level 2.`);
    return out.slice(0, 3).join(' ') || `Step ${i + 1}.`;
  }

  /* From the settled network of cfg0 to that of cfg1. */
  function change(cfg0, cfg1, what, quiet) {
    const a = converge(cfg0), steps = [], v0 = verdict(cfg0, a.db); let db = a.db;
    if (what) steps.push({ kind: 'rest', cfg: cfg0, db, v: v0, text: (v0.go.ok ? `Before the change, the ping takes ${arrow(v0.go.path)} at cost ${v0.go.cost}.` : 'Before the change, R1 can’t reach R6.') });
    const c = what ? converge(cfg1, a.db) : { waves: [], db };
    c.waves.forEach((w, i) => { steps.push({ kind: 'flood', cfg: cfg1, was: w.was, db: w.db, keys: w.keys, hops: w.keys.flatMap(k => spread(cfg1, k)), text: (i || quiet ? '' : what + ' ') + tell(cfg1, w, i) }); db = w.db; });
    const v = verdict(cfg1, db); if (what && !c.waves.length) steps.push({ kind: 'still', cfg: cfg1, db, text: `${what} No LSP changes.` });
    steps.push({ kind: 'ping', cfg: cfg1, db, v, text: v.text }); if (v.go.ok) steps.push({ kind: 'reply', cfg: cfg1, db, v, text: v.reply });
    return { steps, v, v0, db };
  }
  const api = { RS, ROLE, LINKS, GOAL, lo, key, spf, routes, find, write, converge, walk, best, spread, change, verdict };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.IsisAreas = api;
})(typeof self !== 'undefined' ? self : this);
