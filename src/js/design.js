/* One campus block in three designs. Fail parts of it and count the users who are cut off.
   Every moment at which something changes belongs to a named mechanism, and its time comes from MS. Times are in milliseconds. */
(function (root) {
  const CLOSETS = ['A1', 'A2'], USERS = 96, VLAN = { A1: 10, A2: 20 }, DIST = ['D1', 'D2'], PREF = { A1: ['D1', 'D2'], A2: ['D2', 'D1'] };
  const LINKS = [['C1', 'DC'], ['C2', 'DC'], ['C1', 'C2'], ['C1', 'D1'], ['C1', 'D2'], ['C2', 'D1'], ['C2', 'D2'], ['D1', 'D2'], ['A1', 'D1'], ['A1', 'D2'], ['A2', 'D1'], ['A2', 'D2']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
  const NODES = ['DC', 'C1', 'C2', 'D1', 'D2', 'A1', 'A2'], CAN = NODES.slice(1), DESIGNS = { l2: 'Spanning tree and HSRP', stack: 'Virtual pair', l3: 'Routed access' };
  /* src: std = in the standard, def = a vendor default, tune = a common setting, own = this figure's example. */
  const MS = {
    detect: { v: 10, src: 'own', what: 'a port goes dark' }, install: { v: 10, src: 'own', what: 'change the hardware tables' }, shake: { v: 50, src: 'own', what: 'RSTP proposal and agreement' },
    lsa: { v: 5, src: 'own', what: 'write an LSA' }, hop: { v: 5, src: 'own', what: 'flood it one hop' }, wait: { v: 50, src: 'def', what: 'wait before SPF' }, spf: { v: 2, src: 'own', what: 'run SPF' }, fib: { v: 20, src: 'own', what: 'install the routes' },
    bpdu: { v: 6000, src: 'std', what: 'three missed BPDUs' }, hsrp: { v: 10000, src: 'def', what: 'HSRP hold time' }, hsrpT: { v: 800, src: 'tune', what: 'HSRP hold time, tuned' }, dead: { v: 40000, src: 'def', what: 'OSPF dead interval' }, bfd: { v: 150, src: 'tune', what: 'BFD, 3 × 50 ms' },
    lacp: { v: 90000, src: 'std', what: 'LACP timeout, slow' }, lacpT: { v: 3000, src: 'std', what: 'LACP timeout, fast' }, sso: { v: 1000, src: 'own', what: 'the standby takes control' }, hello: { v: 10000, src: 'def', what: 'the neighbor’s next OSPF Hello' }, reload: { v: 300000, src: 'own', what: 'reload with new software' } };
  const V = Object.fromEntries(Object.entries(MS).map(([k, x]) => [k, x.v])), LOCAL = V.wait + V.spf + V.fib;
  const linkId = (a, b) => (LINKS.some(l => l.id === a + '-' + b) ? a + '-' + b : b + '-' + a);
  const up = (F, a, b) => !F.has(linkId(a, b)) && !F.has(a) && !F.has(b), near = (F, n) => LINKS.filter(l => (l.a === n || l.b === n) && up(F, l.a, l.b)).map(l => (l.a === n ? l.b : l.a));
  const isTop = l => l.a[0] !== 'A', and = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l.at(-1)), other = d => (d === 'D1' ? 'D2' : 'D1');
  /* A virtual pair that has lost its own link shuts one member down, so that is a failure of the member too. */
  const norm = (design, list) => { const F = new Set(list); if (design === 'stack' && F.has('D1-D2') && !F.has('D1') && !F.has('D2')) F.add('D1'); return F; };

  /* Rapid spanning tree in the VLAN of one closet: a triangle of the closet and the two distribution switches. */
  function tree(F, A) {
    const pri = [...PREF[A], A].filter(n => !F.has(n)), par = {}, comp = {}, links = new Set();
    for (const r of pri) { if (comp[r]) continue; comp[r] = r; const q = [r]; while (q.length) { const s = q.shift(); for (const n of pri) if (!comp[n] && up(F, s, n)) { comp[n] = r; par[n] = s; links.add(linkId(s, n)); q.push(n); } } }
    const tri = [[A, 'D1'], [A, 'D2'], ['D1', 'D2']].filter(([a, b]) => up(F, a, b)).map(([a, b]) => linkId(a, b)), blocked = tri.filter(l => !links.has(l));
    const path = (x, y) => { const seen = { [x]: null }, q = [x]; while (q.length) { const s = q.shift(); for (const n of pri) if (seen[n] === undefined && links.has(linkId(s, n))) { seen[n] = s; q.push(n); } } if (seen[y] === undefined) return null; const out = [y]; while (out[0] !== x) out.unshift(seen[out[0]]); return out; };
    return { comp, par, links, blocked, path };
  }

  /* cfg = { design, old: [ids failed long ago], neu: id | 'up' | null, silent, tuned } */
  function run(cfg) {
    const { design, neu, silent, tuned } = cfg, L2 = design === 'l2', ST = design === 'stack', L3 = design === 'l3', upgrade = neu === 'up', quiet = silent && !upgrade;
    const old = norm(design, cfg.old), now = norm(design, [...cfg.old, ...(upgrade ? (ST ? DIST : ['D1']) : neu ? [neu] : [])]);
    const hsrp = tuned ? V.hsrpT : V.hsrp, lacp = tuned ? V.lacpT : V.lacp, dead = tuned ? V.bfd : V.dead;
    const act = F => DIST.find(d => !F.has(d)) || null, svl = ST && neu === 'D1-D2' && !old.has('D1') && !old.has('D2');
    const moves = ST && neu && act(old) === 'D1' && act(now) === 'D2', restart = moves && !tuned ? [V.sso, V.sso + V.hello + V.lsa + V.hop + LOCAL] : null;
    /* In a cut virtual pair, D1 shuts its ports only when D2 has taken over. */
    const t0 = svl ? V.sso : 0, real = t => (t < 0 || (upgrade && t >= V.reload) ? old : svl && t < t0 ? new Set([...old, 'D1-D2']) : now), hush = quiet && !svl;
    const lit = (F, a, b) => up(F, a, b) || (hush && F === now && neu === linkId(a, b) && !F.has(a) && !F.has(b));
    /* Does a switch have a working SVI for this closet? Autostate asks for one lit port in the VLAN. */
    const svi = (F, d, A) => !L3 && !F.has(d) && (lit(F, A, d) || (lit(F, 'D1', 'D2') && (L2 || lit(F, A, other(d)))));
    const routers = L3 ? NODES : NODES.filter(n => n[0] !== 'A'), target = (F, to) => (to === 'DC' ? ['DC'] : L3 ? (F.has(to) ? [] : [to]) : DIST.filter(d => svi(F, d, to)));
    const cost = (a, b) => (ST && a[0] === 'D' && b[0] === 'D' && a !== 'DC' && b !== 'DC' ? 0 : 1), rnear = (F, n) => near(F, n).filter(x => routers.includes(x));
    const dcache = new Map(), dist = (F, to) => { const k = [...F].sort() + '|' + to + (F === now); if (dcache.has(k)) return dcache.get(k); const T = target(F, to), d = Object.fromEntries(T.map(x => [x, 0]));
      for (let i = 0; i < 9; i++) for (const n of routers) if (d[n] !== undefined && (n[0] !== 'A' || T.includes(n))) for (const x of rnear(F, n)) if (!F.has(n) && d[n] + cost(n, x) < (d[x] ?? 99)) d[x] = d[n] + cost(n, x); dcache.set(k, d); return d; };
    const hops = (F, n, to) => { const d = dist(F, to); if (d[n] === undefined || !d[n]) return []; const h = rnear(F, n).filter(x => d[x] === d[n] - cost(n, x) && cost(n, x)).sort(); return h.length ? h : ST && DIST.includes(n) && up(F, 'D1', 'D2') ? [other(n)] : []; };

    /* When does each router know? The routers beside the failure first, then hop by hop. */
    const gone = LINKS.filter(l => routers.includes(l.a) && routers.includes(l.b) && up(old, l.a, l.b) && !up(now, l.a, l.b)), lost = DIST.filter(d => !L3 && !now.has(d) && CLOSETS.some(A => svi(old, d, A) !== svi(now, d, A)));
    const beside = [...new Set([...gone.filter(l => !(ST && l.id === 'D1-D2')).flatMap(l => [l.a, l.b]), ...lost])].filter(n => !now.has(n)), base = t0 + (hush && gone.length ? dead : V.detect);
    const far = Object.fromEntries(beside.map(n => [n, 0])), q = [...beside]; while (q.length) { const n = q.shift(); for (const x of rnear(now, n)) if (far[x] === undefined) { far[x] = far[n] + 1; q.push(x); } }
    const full = n => (far[n] === undefined ? Infinity : far[n] ? base + V.lsa + V.hop * far[n] + LOCAL : base + LOCAL), prune = n => (hush && gone.length ? full(n) : far[n] === 0 ? base + V.install : full(n));
    const fib = (n, to, t) => { if (t < 0 || (upgrade && t >= V.reload)) return hops(old, n, to);
      if (restart && t >= restart[0] && t < restart[1] && (to !== 'DC' || DIST.includes(n))) return [];
      return t >= full(n) ? hops(now, n, to) : hops(old, n, to).filter(x => up(now, n, x) || !(t >= prune(n) || (ST && n[0] === 'D' && x === other(n) && t >= V.detect + V.install))); };

    /* Layer 2: spanning tree and HSRP, or a bundle to both members. */
    const L = Object.fromEntries(CLOSETS.map(A => { const a = tree(old, A), b = tree(now, A), root0 = a.par[A] && linkId(A, a.par[A]), alt = root0 && !b.links.has(root0) && !now.has(A) && b.par[A], opens = a.blocked.some(l => b.links.has(l));
      const gate = (F, t) => PREF[A].find(d => svi(F, d, A) && t.comp[d] && t.comp[d] === t.comp[A]) || null, g0 = gate(old, a), g1 = gate(now, b), tStp = (hush ? V.bpdu : V.detect) + (alt && opens ? V.install : opens ? V.shake : 0);
      const both = g1 && a.comp[g1] !== a.comp[A], tGate = g0 === g1 ? null : both ? tStp : hsrp;
      return [A, { a, b, g0, g1, opens, alt: !!(alt && opens), tStp, tGate, tree: t => (t < 0 || (upgrade && t >= V.reload) || t < tStp ? a : b), gate: t => (t < 0 || tGate === null || (upgrade && t >= V.reload) || t < tGate ? g0 : g1) }]; }));
    const tMember = t0 + (hush ? lacp : V.detect + V.install), members = (n, t) => { const F = t < 0 || t < tMember || (upgrade && t >= V.reload) ? old : now; return n[0] === 'A' ? DIST.filter(d => up(F, n, d)) : null; };
    const has = (d, A, t) => up(t < 0 || t < tMember || (upgrade && t >= V.reload) ? old : now, A, d);
    const deliver = (d, A, t) => { if (L2) { const p = L[A].tree(t).path(d, A); return p ? [p[1]] : [A]; } return has(d, A, t) ? [A] : [other(d)]; };
    const isSvi = (d, A, t) => svi(t < t0 + V.detect || (upgrade && t >= V.reload) ? old : now, d, A);

    /* Every way a packet can take, each with its share of the users. */
    function ways(from, to, t) {
      const F = real(t), A = from[0] === 'A' ? from : to, out = [], g = L2 && from === A ? L[A].gate(t) : null;
      const step = (path, p, inside) => { const n = path.at(-1);
        if (F.has(n)) return out.push({ path, p, ok: false }); if (n === to) return out.push({ path, p, ok: true }); if (path.length > 8) return out.push({ path, p, ok: false });
        let next;
        if (from === A) { if (L2 && inside && n !== g) { const T = L[A].tree(t), w = g && T.path(n, g); next = w ? [w[1]] : n === A && T.par[A] ? [T.par[A]] : []; } else { inside = false; next = ST && n === A ? members(A, t) : fib(n, to, t); } }
        else { if (!L3 && DIST.includes(n) && (inside || isSvi(n, A, t))) { inside = true; next = deliver(n, A, t); } else next = fib(n, to, t); }
        if (!next.length) return out.push({ path, p, ok: false });
        for (const x of next) up(F, n, x) ? step([...path, x], p / next.length, inside) : out.push({ path: [...path, x], p: p / next.length, ok: false, cut: true }); };
      step([from], 1, from === A); return out;
    }
    const share = w => w.filter(x => x.ok).reduce((s, x) => s + x.p, 0);
    const look = t => Object.fromEntries(CLOSETS.map(A => { const u = ways(A, 'DC', t), d = ways('DC', A, t); return [A, { up: u, down: d, lost: Math.round(USERS * (1 - share(u) * share(d))) }]; }));
    const total = x => CLOSETS.reduce((s, A) => s + x[A].lost, 0), sig = x => JSON.stringify(CLOSETS.map(A => [x[A].up, x[A].down]));

    /* The mechanisms and the moments at which they act. */
    const mech = []; const add = (t, id, tag, text) => { if (Number.isFinite(t)) mech.push({ t, id, tag, text }); };
    if (neu) {
      const sec = ms => dur(ms), shut = svl ? 'Both members think they are active. Dual-active detection tells D1, which shuts all its ports. ' : '', bundle = CLOSETS.some(A => DIST.some(d => up(old, A, d) && !up(now, A, d) && !now.has(A)));
      if (ST && moves && tuned) add(V.sso, 'sso', 'NSF', `${shut}D2 has taken over control. Its Grace-LSA asks the neighbors to keep their routes while it restarts OSPF.`);
      if (restart) { add(restart[0], 'sso', 'switchover', `${shut}D2 takes over control without its OSPF neighbors. Its first Hello lists nobody, so C1 and C2 drop the adjacency and every route through the pair.`); add(restart[1], 'ospf', 'OSPF again', 'C1 and C2 have sent their next Hello, up to 10 seconds later, and OSPF is Full again. NSF would have avoided this.'); }
      if (L2) for (const A of CLOSETS) { const x = L[A], o = DIST.find(d => linkId(A, d) === a0(x));
        if (x.opens) add(x.tStp, 'stp' + A, 'spanning tree', `${hush ? `Three BPDUs have been missed. ` : ''}${x.alt ? `${A} loses its root port, so its blocked port to ${o} forwards at once.` : `${A} opens its blocked port to ${o} with one RSTP handshake.`}${x.tGate !== null && x.tGate < x.tStp ? ` ${x.g1} has been the gateway since ${sec(x.tGate)}, but nobody could reach it.` : ''}`);
        if (x.tGate !== null && x.g1) add(x.tGate, 'hsrp' + A, 'HSRP', `The HSRP hold time of ${sec(hsrp)} is over. ${x.g1} takes the gateway address of VLAN ${VLAN[A]}.`); }
      if (ST && bundle) add(tMember, 'lacp', hush ? 'LACP' : 'bundle', svl ? 'Every bundle continues on its cable to D2.' : hush ? `No LACP message for ${sec(lacp)}, so the dead cable leaves the bundle.` : 'The dark port leaves its bundle, and the traffic moves to the member that is left.');
      const by = f => { const m = new Map(); for (const n of routers) if (!now.has(n)) { const t = f(n); m.set(t, [...(m.get(t) || []), n]); } return m; }, s = l => (l.length > 1 ? '' : 's');
      if (!(hush && gone.length)) by(n => (far[n] === 0 ? prune(n) : Infinity)).forEach((l, t) => add(t, 'port', 'port down', `${and(l)} see${s(l)} a port go dark and stop${s(l)} using that next hop. No timer is involved.`));
      by(full).forEach((l, t) => add(t, 'ospf', hush && gone.length ? (tuned ? 'BFD' : 'dead timer') : 'OSPF', far[l[0]] === 0 ? `${hush && gone.length ? (tuned ? 'BFD has missed three packets. ' : 'The OSPF dead interval of 40 seconds is over. ') : ''}${and(l)} ha${l.length > 1 ? 've' : 's'} run SPF and use${s(l)} the new routes.` : `The news has reached ${and(l)}, who also use${s(l)} new routes now.`));
      if (upgrade) add(V.reload, 'reload', 'reload', `${ST ? 'D1 and D2 are' : 'D1 is'} back with the new software.`);
    }
    function a0(x) { return x.a.blocked[0] && x.b.links.has(x.a.blocked[0]) ? x.a.blocked[0] : null; }
    const times = [...new Set([0, ...(svl ? [t0] : []), ...mech.map(m => m.t)])].sort((a, b) => a - b), phases = [];
    if (neu) for (const t of times) { if (upgrade && t > V.reload) break; const x = look(t), l = phases.at(-1); if (l && total(l.x) === total(x) && CLOSETS.every(A => l.x[A].lost === x[A].lost)) { if (sig(l.x) !== sig(x)) l.late = x; continue; } phases.push({ t, x }); }
    const cut = phases.map((p, i) => ({ a: p.t, b: phases[i + 1]?.t ?? Infinity, lost: total(p.x), A1: p.x.A1.lost, A2: p.x.A2.lost })), end = cut.at(-1);
    const before = total(look(-1)), forever = neu ? end.lost : before, worst = Math.max(forever, ...cut.map(c => c.lost));
    /* User time lost: only the part that ends by itself. */
    const wait = cut.filter(c => Number.isFinite(c.b)).reduce((s, c) => s + c.lost * (c.b - c.a), 0) / 1000, back = neu ? [...cut].reverse().find(c => c.lost > forever)?.b ?? 0 : 0;

    /* Steps for the figure: every moment at which a user is lost or regained, and every takeover. */
    const steps = [{ t: -1, tag: 'before', note: opening() }];
    if (neu) {
      const L0 = total(look(0)), what = NAMEOF(neu, design, quiet, svl);
      steps.push({ t: 0, tag: 'failure', note: `${what} ${L0 > before ? `${L0} of ${2 * USERS} users are cut off${L0 < 2 * USERS && L0 % USERS ? '. Everyone else sends and receives another way' : ''}.` : before ? `Nobody new is cut off. ${before} users still are.` : 'Nobody is cut off.'}` });
      const ts = [...new Set(mech.map(m => m.t))].sort((a, b) => a - b);
      for (const t of ts) { if (upgrade && t > V.reload) continue; const prev = look(steps.at(-1).t), x = look(t), a = total(prev), b = total(x), m = mech.filter(z => z.t === t);
        const key = m.some(z => /^(stp|hsrp|sso|lacp|reload)/.test(z.id)); if (a === b && b === 2 * USERS && !m.some(z => /^sso/.test(z.id))) continue; if (a === b && !(key && sig(prev) !== sig(x)) && !m.some(z => z.id === 'sso')) continue;
        let say = m.filter(z => !(z.id === 'ospf' && m.length > 1 && m.some(y => /^(sso|reload)/.test(y.id)))), pick = say.slice(0, 2).map(z => z.text).join(' ');
        const same = a === b;
        steps.push({ t, tag: m[0].tag, note: `${pick} ${b === 0 ? (same ? 'Nobody notices.' : 'Everyone works again.') : b > a ? `Now ${b} users are cut off.` : `${b} users are still cut off.`}` }); }
      steps.push({ t: Math.max(steps.at(-1).t, end.a), tag: 'after', note: closing() });
    }
    function opening() {
      const k = cfg.old.length, list = k > 3 ? `${k} parts are broken` : k ? `${and(cfg.old.map(PLAIN))} ${k > 1 ? 'are' : 'is'} broken` : '', cap = x => x.replace(/^./, c => c.toUpperCase());
      if (before) return `${cap(list)}, so ${before} users have no way to the data center.`;
      if (list) return `${cap(list)}, and nobody has complained. ${{ l2: `The gateway is ${L.A1.g0} for VLAN 10 and ${L.A2.g0} for VLAN 20.`, stack: `${act(old)} is in charge of the virtual pair.`, l3: 'A1 and A2 are the gateways, as before.' }[design]}`;
      return { l2: 'Each closet has 96 users. VLAN 10 uses D1 as its root and gateway, VLAN 20 uses D2. Spanning tree blocks the other uplink of each closet.', stack: 'D1 and D2 act as one switch with one control plane, and D1 is in charge. Each closet has one bundle to both, so nothing blocks.', l3: 'Every link is routed, and A1 and A2 are the gateways themselves. Both uplinks carry traffic.' }[design]; }
    function closing() {
      const A = CLOSETS.filter(c => now.has(c));
      if (upgrade) return ST ? 'Both members run the same software, so a plain reload takes both. ISSU exists to upgrade them one at a time.' : 'Two switches with two control planes can be upgraded one at a time. Move the traffic away first, and this costs nothing.';
      if (forever) { if (A.length && forever === USERS * A.length) return `${forever} users wait until somebody replaces ${and(A)}. A closet switch has no second one behind it, whatever you build above.`;
        if (forever < 2 * USERS && hush && L2 && !CLOSETS.every(c => end[c] % USERS === 0)) return `${forever} users stay cut off. Their replies still go to a switch whose port toward them is lit and dead, and no protocol will ever notice.`;
        return `${forever} users are cut off until something is repaired. No protocol can use a path that isn’t there.`; }
      const n = CAN.filter(x => !now.has(x) && total(run0({ ...cfg, old: [...cfg.old, neu], neu: x })) >= USERS && x[0] !== 'A');
      return `${worst ? `The last user waited ${dur(back)}.` : 'Nobody was cut off.'} ${n.length ? `But the block now depends on ${and(n)}. Fail ${n.length > 1 ? 'one of them' : 'it'} next.` : 'There is still a spare for everything above the closets.'}`; }
    function run0(c) { const F = norm(design, [...c.old, c.neu]); return Object.fromEntries(CLOSETS.map(A => [A, { lost: F.has(A) || !reach(F, A) ? USERS : 0 }])); }
    return { cfg, old, now, steps, phases, cut, mech, look, real, L, fib, act, moves, restart, svl, svi, isSvi, members, has, hush, before, forever, worst, back, wait, total, tMember };
  }
  const reach = (F, A) => { const s = new Set([A]), q = [A]; while (q.length) for (const n of near(F, q.shift())) if (!s.has(n)) { s.add(n); q.push(n); } return s.has('DC'); };
  const PLAIN = id => (id.includes('-') ? `the ${id.split('-').join('–')} link` : id);
  const NAMEOF = (id, design, quiet, svl) => id === 'up' ? (design === 'stack' ? 'The pair reloads with new software, both members at once.' : 'D1 reloads with new software.')
    : id.includes('-') ? (svl ? 'The link inside the virtual pair is cut. Each member still forwards what it receives.' : quiet ? `The ${id.replace('-', '–')} link stops carrying frames, but the ports stay lit.` : `The ${id.replace('-', '–')} link is cut, and both ports go dark.`) : quiet ? `${id} hangs. It forwards nothing, but its ports stay lit.` : `${id} loses power.`;
  function dur(ms) { return ms < 1000 ? `${ms} ms` : ms < 120000 ? `${+(ms / 1000).toFixed(1)} s` : `${+(ms / 60000).toFixed(1)} minutes`; }
  const all = cfg => Object.fromEntries(Object.keys(DESIGNS).map(d => [d, run({ ...cfg, design: d })]));
  const api = { CLOSETS, USERS, VLAN, DIST, PREF, LINKS, NODES, CAN, DESIGNS, MS, V, linkId, up, near, tree, run, all, dur, reach, norm, and, PLAIN };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Design = api;
})(typeof self !== 'undefined' ? self : this);
