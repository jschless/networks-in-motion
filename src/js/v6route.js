/* Routing IPv6. No drawing code.
   change(): what one change does to an OSPFv2 or OSPFv3 database. bgp(): IPv6 routes over two kinds of session.
   gap(): two families in one network, with IPv6 missing on one link. */
(function (root) {
  const no = r => +r[1], rid = r => `10.255.0.${no(r)}`, ll = r => `fe80::${no(r)}`;

  /* ---- Dijkstra over { node: { neighbor: cost } }. Returns distance and the first routers on the way. ---- */
  function tree(g, from) {
    const d = { [from]: 0 }, first = { [from]: [] }, done = new Set();
    for (;;) {
      const u = Object.keys(d).filter(x => !done.has(x)).sort((a, b) => d[a] - d[b] || (a < b ? -1 : 1))[0]; if (!u) return { d, first };
      done.add(u);
      for (const [v, c] of Object.entries(g[u] || {})) { const n = d[u] + c, via = first[u].length ? first[u] : v[0] === 'R' ? [v] : []; if (!(v in d) || n < d[v]) { d[v] = n; first[v] = [...via]; } else if (n === d[v]) first[v] = [...new Set([...first[v], ...via])]; }
    }
  }

  /* ---- Figure 1: the OSPF database. R1, R2 and R3 share a segment, R3 is the DR, and R4 is behind R3. ---- */
  const RS = ['R1', 'R2', 'R3', 'R4'], SEG = ['R1', 'R2', 'R3'], DR = 'R3', BDR = 'R2';
  /* Interface numbers, as each router counts them. */
  const IF = { R1: { seg: 3, lan: 4 }, R2: { seg: 3 }, R3: { seg: 3, p2p: 4 }, R4: { p2p: 3 } }, NAME = { 3: 'Gi0/1', 4: 'Gi0/2' };
  const P = { 2: { lan: ['10.0.10.0/24', '10.0.11.0/24'], seg: ['10.0.123.0/24', '10.0.124.0/24'], p2p: '10.0.34.0/24', lo: r => rid(r) + '/32' },
    3: { lan: ['2001:db8:10::/64', '2001:db8:11::/64'], seg: ['2001:db8:123::/64', '2001:db8:124::/64'], p2p: '2001:db8:34::/64', lo: r => `2001:db8:ffff::${no(r)}/128` } };
  const LSA3 = { router: [0x2001, 'Router'], network: [0x2002, 'Network'], link: [0x0008, 'Link'], intra: [0x2009, 'Intra-area prefix'] }, LSA2 = { router: [1, 'Router'], network: [2, 'Network'] };
  const keyOf = L => [L.kind, L.adv, L.kind === 'intra' && L.ref === 'network' ? 'net' : L.on || ''].join('.');
  const NEW = { lan: s => (s.lan = 2), seg: s => (s.seg = 2), cost: s => (s.cost = 50) };
  const state = ev => { const s = { lan: 1, seg: 1, cost: 10 }; if (ev) NEW[ev](s); return s; };
  /* Everything the four routers write, for one state of the network. */
  function originate(ver, s) {
    const p = P[ver], out = [], add = L => out.push({ ...L, key: keyOf(L) }), cost = (r, i) => (r === 'R1' && i === 'seg' ? s.cost : 10);
    for (const r of RS) {
      const links = [];
      if (SEG.includes(r)) links.push({ t: 2, metric: cost(r, 'seg'), on: 'seg', nbr: DR });
      if (IF[r].p2p) links.push({ t: 1, metric: 10, on: 'p2p', nbr: r === 'R3' ? 'R4' : 'R3' });
      if (ver === 2) {
        if (r === 'R1') { for (let i = 1; i < s.seg; i++) links.push({ t: 3, prefix: p.seg[i], metric: s.cost }); p.lan.slice(0, s.lan).forEach(x => links.push({ t: 3, prefix: x, metric: 10 })); }
        if (IF[r].p2p) links.push({ t: 3, prefix: p.p2p, metric: 10 });
        links.push({ t: 3, prefix: p.lo(r), metric: 1 });
      }
      add({ kind: 'router', adv: r, scope: 'area', links });
      if (ver === 3) {
        for (const on of Object.keys(IF[r])) add({ kind: 'link', adv: r, on, scope: 'link', prefixes: on === 'seg' ? p.seg.slice(0, r === 'R1' ? s.seg : 1) : on === 'lan' ? p.lan.slice(0, s.lan) : [p.p2p] });
        const own = r === 'R1' ? p.lan.slice(0, s.lan).map(x => ({ prefix: x, metric: 10 })) : []; if (IF[r].p2p) own.push({ prefix: p.p2p, metric: 10 });
        add({ kind: 'intra', adv: r, ref: 'router', scope: 'area', prefixes: [...own, { prefix: p.lo(r), metric: 0, host: true }] });
      }
    }
    add({ kind: 'network', adv: DR, scope: 'area', routers: [DR, 'R1', 'R2'], ...(ver === 2 ? { prefix: p.seg[0] } : {}) });
    /* The DR gathers the prefixes from the link LSAs on the segment and hangs them on the network LSA. */
    if (ver === 3) add({ kind: 'intra', adv: DR, ref: 'network', scope: 'area', prefixes: [...new Set(out.filter(L => L.kind === 'link' && L.on === 'seg').flatMap(L => L.prefixes))].map(x => ({ prefix: x, metric: 0 })) });
    return out;
  }
  /* The routes of one router, from nothing but the LSAs. */
  function routes(ver, lsdb, me) {
    const g = { net: {} }, res = {};
    for (const L of lsdb) { if (L.kind === 'router') { g[L.adv] = {}; L.links.forEach(k => { if (k.t === 1) g[L.adv][k.nbr] = k.metric; if (k.t === 2) g[L.adv].net = k.metric; }); } if (L.kind === 'network') L.routers.forEach(r => (g.net[r] = 0)); }
    const { d, first } = tree(g, me), put = (prefix, at, m) => { if (d[at] === undefined) return; const c = d[at] + m; if (!res[prefix] || c < res[prefix].cost) res[prefix] = { cost: c, via: first[at] }; };
    for (const L of lsdb) {
      if (L.kind === 'router') L.links.filter(k => k.t === 3).forEach(k => put(k.prefix, L.adv, k.metric));
      if (L.kind === 'network' && L.prefix) put(L.prefix, 'net', 0);
      if (L.kind === 'intra') L.prefixes.forEach(x => put(x.prefix, L.ref === 'network' ? 'net' : L.adv, x.metric));
    }
    return res;
  }
  const sees = (me, L) => L.scope === 'area' || L.adv === me || (L.on === 'seg' && SEG.includes(me)) || (L.on === 'p2p' && IF[me].p2p !== undefined);
  const hop = (ver, me, to) => (ver === 3 ? ll(to) : SEG.includes(me) && SEG.includes(to) ? `10.0.123.${no(to)}` : `10.0.34.${no(to)}`);
  function change(o) {
    const ver = o.ver, before = originate(ver, state()), after = originate(ver, state(o.ev)), was = Object.fromEntries(before.map(L => [L.key, JSON.stringify(L)]));
    const changed = after.filter(L => JSON.stringify(L) !== was[L.key]), seq = L => (changed.some(x => x.key === L.key) ? 2 : 1), sent = changed.filter(L => L.on !== 'lan');
    const own = sent.filter(L => L.adv === 'R1'), dr = sent.filter(L => L.adv === DR), topo = changed.some(L => L.kind === 'router' || L.kind === 'network');
    const full = topo, W = Object.fromEntries(RS.map(r => [r, full ? 'full SPF' : 'prefixes only'])), np = o.ev === 'cost' ? null : P[ver][o.ev][1], T = ver === 3 ? LSA3 : LSA2, ospf = `OSPFv${ver}`;
    const typed = { lan: `R1 gets a second prefix on LAN A, ${P[ver].lan[1]}.`, seg: `R1 gets a second prefix on the shared segment, ${P[ver].seg[1]}.`, cost: 'R1’s cost on the shared segment goes from 10 to 50.' }[o.ev];
    const why = ver === 2 ? { lan: 'In OSPFv2 a prefix is one of the links in the router LSA, so R1 writes its router LSA again.', seg: 'In OSPFv2 the second address becomes one more stub link in R1’s router LSA, so R1 writes that again.', cost: 'The cost is in the router LSA, so R1 writes that again.' }[o.ev]
      : { lan: 'Its router LSA doesn’t mention prefixes and stays as it is. R1 writes a new intra-area prefix LSA.', seg: 'R1 announces it in its link LSA, which is meant for this one link.', cost: 'The cost is part of the map, so R1 writes its router LSA again, just as in OSPFv2.' }[o.ev];
    const ev = [];
    const say = (note, moves = [], x = {}) => ev.push({ note, moves, work: {}, got: [], ...x });
    say(`${ospf} is quiet. R1, R2 and R3 share a segment, and R3 is its DR. ${ver === 3 ? 'The map is in the router and network LSAs, and the prefixes are in LSAs of their own.' : 'The map and the prefixes are in the same LSAs.'}`);
    say(`${typed} ${why}`, [], { got: ['R1'] });
    const toSeg = (from, L) => ({ from, via: 'S1', to: SEG.filter(x => x !== from), L });
    say(o.ev === 'seg' && ver === 3 ? 'R1 floods the link LSA. R2 and R3 store it. R3 doesn’t pass it to R4, because a link LSA never leaves its link.' : `R1 floods the new ${T[own[0].kind][1].toLowerCase()} LSA. It goes to the DR’s group, so R2 and R3 both get it.`, own.map(L => toSeg('R1', L)), { got: ['R2', 'R3'] });
    if (dr.length) say('R3 is the DR, so it speaks for the segment. It adds the prefix to its intra-area prefix LSA for the segment and floods that to everyone, R4 included.', dr.flatMap(L => [toSeg('R3', L), { from: 'R3', to: ['R4'], L }]), { got: RS });
    else say('R3 passes it on to R4. Now every router in the area has the new version.', own.map(L => ({ from: 'R3', to: ['R4'], L })), { got: ['R4'] });
    say(full ? `The map in the database has changed${ver === 2 && np ? ', as far as anyone can tell. A new prefix and a new link look the same from outside' : ''}. All four routers run a full SPF.` : 'No router or network LSA has changed, so the tree of shortest paths still holds. Each router only adds the new prefix to it.', [], { work: W, got: [] });
    const cnt = new Set(sent.map(L => L.key)).size, one = cnt === 1 ? 'One LSA' : `${['', '', 'Two'][cnt]} LSAs`;
    say(o.ev === 'cost' ? `Done. ${one} and four SPF runs${ver === 3 ? ', the same as in OSPFv2. A change to the map costs the same in both versions' : ''}. Only R1’s own routes became more expensive, because the cost counts in the direction out of R1.`
      : ver === 3 ? `Done. ${one}, and no SPF run anywhere. Everyone has the new route, and its next hop is still a link-local address.` : `Done. Everyone has the new route, and four routers recomputed the whole tree for it. The tree came out the same. Compare this with OSPFv3.`, [], { work: W, end: true });
    return { o, ver, before, after, changed, seq, ev, work: W, prefix: np, full, sent, db: i => (i >= 1 ? after : before) };
  }

  /* ---- Figure 2: BGP. R1 (AS 65001) - R2 (AS 65002) - R3 (AS 65002). ---- */
  const N4 = '10.9.0.0/16', N6 = '2001:db8:9::/48';
  function bgp(o) {
    /* Both sessions carry one family each when BGP runs over IPv6, so a forgotten family only makes sense on the IPv4 one. */
    if (o.miss === 'act') o = { ...o, over: 'v4' };
    const v4 = o.over === 'v4', act = o.miss !== 'act', nhs = o.miss !== 'nhs', map = o.nh === 'map', mapped = v4 && !map;
    /* What R1 puts into the UPDATE: one address, or a global one and a link-local one if the session itself runs over IPv6 on this link. */
    const nh = mapped ? ['::ffff:10.0.12.1'] : v4 ? ['2001:db8:12::1'] : ['2001:db8:12::1', 'fe80::1'], usable = !mapped, nh3 = nhs ? '2001:db8:ffff::2' : '2001:db8:12::1';
    const r2 = act && usable, r3 = r2 && nhs, ev = [], peer = v4 ? '10.0.12' : '2001:db8:12:', who = r => (v4 ? `${peer}.${no(r)}` : `${peer}:${no(r)}`);
    const st = { R1: '', R2: '', R3: '' }, say = (note, x = {}) => { Object.assign(st, x.st); ev.push({ note, label: '', ...x, state: { ...st } }); };
    say(v4 ? 'R1 and R2 have one BGP session, between their IPv4 addresses. It is meant to carry IPv4 and IPv6 routes. R3 is in the same AS as R2.' : 'R1 and R2 have two BGP sessions, one for each family. This one runs between their IPv6 addresses. R3 is in the same AS as R2.');
    say(`R1’s OPEN lists ${v4 ? 'both families, IPv4 unicast and IPv6 unicast' : 'IPv6 unicast'}.`, { kind: 'open', from: 'R1', to: 'R2', label: v4 ? 'OPEN: IPv4, IPv6' : 'OPEN: IPv6', short: v4 ? 'OPEN 4+6' : 'OPEN 6' });
    say(act ? `R2’s OPEN lists the same${v4 ? ' two' : ''}. A family is used only if both sides name it.` : 'R2’s OPEN lists IPv4 only, because nobody typed activate for this neighbor in the IPv6 family. That isn’t an error, so nobody complains.', { kind: 'open', from: 'R2', to: 'R1', label: !act ? 'OPEN: IPv4' : v4 ? 'OPEN: IPv4, IPv6' : 'OPEN: IPv6', short: !act ? 'OPEN 4' : v4 ? 'OPEN 4+6' : 'OPEN 6', st: { R1: 'up', R2: 'up' } });
    if (v4) say(`The session is Established. R1 sends its IPv4 route, ${N4}, with next hop 10.0.12.1. R2 can reach that address and uses the route.`, { kind: 'u4', from: 'R1', to: 'R2', label: 'UPDATE IPv4', short: 'IPv4', st: { R2: 'v4 ok' } });
    if (!act) say(`R1 has an IPv6 route, too, and doesn’t send it. The session is up, the IPv4 routes are there, and ${N6} is simply missing on R2. No log line mentions it.`, { st: { R2: 'no v6' } });
    else {
      say(`R1 sends ${N6}. ${mapped ? 'The next hop must be an IPv6 address, and the session has none. IOS writes the IPv4 address in IPv6 form: ::ffff:10.0.12.1.' : v4 ? 'The route map puts R1’s real IPv6 address into the next hop: 2001:db8:12::1.' : 'The next hop is R1’s global address, and its link-local address is added, because R2 is on the same link.'}`, { kind: 'u6', from: 'R1', to: 'R2', label: 'UPDATE IPv6', short: 'IPv6' });
      say(r2 ? `R2 looks up 2001:db8:12::1. It is on a connected network, so the route is good.${v4 ? '' : ' The routing table gets the link-local address as its next hop.'}` : 'R2 looks up ::ffff:10.0.12.1 in its IPv6 table and finds nothing. The route stays in the BGP table, marked inaccessible. It isn’t used, and it isn’t passed on to R3.', { st: { R2: r2 ? 'v6 ok' : 'v6 bad' } });
    }
    say(`${v4 ? '' : 'R2 has learned the IPv4 route over the other session. '}R2 sends ${v4 ? 'the IPv4 route' : 'it'} to R3 with itself as the next hop, 10.255.0.2.${r2 ? '' : ' R3 gets nothing about IPv6.'}`, { kind: 'i4', from: 'R2', to: 'R3', label: 'UPDATE IPv4', short: 'IPv4', st: { R3: 'v4 ok' } });
    if (r2) {
      say(nhs ? 'R2 sends the IPv6 route to R3, again with itself as the next hop: 2001:db8:ffff::2.' : 'R2 sends the IPv6 route to R3 and leaves the next hop alone: 2001:db8:12::1. The line next-hop-self was typed for IPv4 only.', { kind: 'i6', from: 'R2', to: 'R3', label: 'UPDATE IPv6', short: 'IPv6' });
      say(r3 ? 'R3 knows R2’s loopback from OSPFv3, so the route is good.' : 'R3 looks up 2001:db8:12::1. The link between R1 and R2 isn’t in its OSPFv3, so the next hop is inaccessible and the route isn’t used. R2 sees nothing wrong.', { st: { R3: r3 ? 'v6 ok' : 'v6 bad' } });
    }
    const last = ev.length;
    say('R3 pings 10.9.0.1 in AS 65001. IPv4 works, whatever you set in this figure.', { kind: 'p4', data: true, from: 'R3', to: 'R1', label: 'ping, IPv4', short: 'ping 4' });
    if (r3) say('R3 pings 2001:db8:9::1, and that works, too.', { kind: 'p6', data: true, from: 'R3', to: 'R1', label: 'ping, IPv6', short: 'ping 6' });
    else say(`R3 has no route to 2001:db8:9::1, so its ping fails before a packet leaves. ${!act ? 'The cause is one missing line on R2.' : !r2 ? 'The cause is the next hop that R1 sent, two routers away.' : 'The cause is on R2, and R2’s own ping works.'}`, { st: { R3: 'no route' } });
    return { o, ev, act, nhs, mapped, nh, nh3, r2, r3, last, who, v4 };
  }

  /* ---- Figure 3: two families in one network. ---- */
  const LK = { 'R1-R2': 10, 'R2-R4': 10, 'R1-R3': 20, 'R3-R4': 20 }, PROTO = { ospf: 'OSPF', eigrp: 'EIGRP', st: 'IS-IS', mt: 'IS-IS' };
  const lk = (a, b) => (LK[a + '-' + b] ? a + '-' + b : b + '-' + a);
  function gap(o) {
    const { proto, fault } = o, isis = proto === 'st' || proto === 'mt';
    /* Who is a neighbor on R2-R4, by family. "map": IS-IS with one topology uses the link for IPv6 paths although IPv6 isn’t there. */
    const both = fault === 'none', n4 = fault !== 'cut' && !(proto === 'st' && fault === 'one'), n6 = both, map = proto === 'st' && fault === 'both';
    const graph = (f, dead) => { const g = {}; for (const [k, c] of Object.entries(LK)) { const [a, b] = k.split('-'); if (dead && k.includes('R3')) continue; if (k === 'R2-R4' && !(f === 4 ? n4 : n6 || map)) continue; (g[a] ||= {})[b] = c; (g[b] ||= {})[a] = c; } return g; };
    /* A route needs a path and an address to send to. */
    const next = (f, dead, r) => { const t = tree(graph(f, dead), r), v = (t.first.R4 || [])[0]; if (!v) return { why: 'no path', d: t.d.R4 }; if (f === 6 && lk(r, v) === 'R2-R4' && !n6) return { why: 'no IPv6 next hop', wants: v, d: t.d.R4 }; return { via: v, d: t.d.R4 }; };
    const walk = (f, dead) => { const path = ['A', 'R1']; let r = 'R1'; while (r !== 'R4') { const n = next(f, dead, r); if (!n.via) return { f, path, ok: false, at: r, why: n.why }; path.push(r = n.via); } return { f, path: [...path, 'S'], ok: true }; };
    const spare = f => ['R2', 'R3'].filter(x => { if (x === 'R3') return !map || f === 4; return f === 4 ? n4 : n6; }).length;
    const res = { 4: [walk(4, false), walk(4, true)], 6: [walk(6, false), walk(6, true)] }, ev = [], P = PROTO[proto], via = w => (w.ok ? w.path.slice(1, -1).join(', ') : '');
    const say = (note, x = {}) => ev.push({ note, dur: 1, dead: false, know: 0, ...x });
    const runs = { ospf: 'OSPFv2 carries IPv4 and OSPFv3 carries IPv6. They are two separate protocols on the same links.', eigrp: 'One named EIGRP process has an IPv4 and an IPv6 family, and each has neighbors of its own.', st: 'One IS-IS process carries both families over one shared map of the network.', mt: 'One IS-IS process carries both families, and IPv6 has a map of its own.' }[proto];
    say(`${runs} ${{ none: 'Both families are set up on every link.', both: 'On the link between R2 and R4, IPv6 was forgotten at both ends.', one: 'On the link between R2 and R4, IPv6 was forgotten at R4’s end.', cut: 'The link between R2 and R4 is cut.' }[fault]}`);
    if (fault === 'cut') say('Nothing crosses the cut link, and both families lose the neighbor. An alarm goes off, because every monitoring system watches for this.', { know: 1 });
    else if (isis) {
      const bad = proto === 'st' && fault === 'one';
      say(both ? 'IS-IS sends one Hello for both families. R4’s Hello lists IPv4 and IPv6, and R2 accepts it.' : bad ? 'R4’s Hello lists IPv4 only, and R2 runs both. With one shared map that would be a contradiction, so IOS refuses the neighbor. The link is gone for IPv4 as well.' : proto === 'st' ? 'R4’s Hello lists IPv4 only, and so does R2’s. They agree, so the adjacency is up. Nothing in it says that IPv6 is missing.' : 'R4’s Hello lists IPv4 only. With two maps that is fine: the link goes into the IPv4 map and stays out of the IPv6 map.', { kind: 'iih', from: 'R4', to: 'R2', drop: bad, know: 1 });
    } else {
      say(`R4’s ${proto === 'ospf' ? 'OSPFv2' : 'IPv4'} Hello reaches R2. The IPv4 neighbor is up.`, { kind: 'h4', from: 'R4', to: 'R2', know: 1 });
      const h6 = proto === 'ospf' ? 'OSPFv3' : 'IPv6';
      if (both) say(`R4’s ${h6} Hello comes from its link-local address, fe80::4. The IPv6 neighbor is up, too.`, { kind: 'h6', from: 'R4', to: 'R2', know: 1 });
      else if (fault === 'one') say(`R2 sends its ${h6} Hello, and R4 has no IPv6 on this port. It never answers, so R2 has no IPv6 neighbor here. A neighbor that was never there causes no log line.`, { kind: 'h6', from: 'R2', to: 'R4', drop: true, know: 1 });
      else say(`No ${h6} Hello crosses this link from either side. Neither router knows that one was expected.`, { know: 1 });
    }
    const w4 = res[4][0], w6 = res[6][0];
    say(w6.ok && via(w6) === via(w4) ? `Both families have a path through ${w4.path[2]}, and R1 installs both routes.` : w6.ok ? `R1 sends IPv4 through ${w4.path[2]} and IPv6 through R3. Both work. A traceroute in each family shows the difference, and so does counting the neighbors.` : 'The shared map says that R1 reaches R4 through R2, so R1 installs that for IPv6, too. R2 has no IPv6 address of R4 to send to and installs nothing.', { know: 2 });
    const ping = (w, dead) => { const F = `IPv${w.f}`; return w.ok ? `A pings S over ${F}. It goes through ${w.path[2]} and arrives.` : `A pings S over ${F}. ${w.at === 'R1' ? 'R1 has no route and drops it' : `R1 sends it to ${w.at}, and ${w.at} has no route and drops it`}.${w.f === 6 && !dead && map ? ' R1’s table looks perfect. R3’s path works, and nobody uses it.' : ''}`; };
    const pings = dead => [4, 6].forEach(f => { const w = res[f][dead ? 1 : 0]; say(ping(w, dead), { kind: 'ping', w, dur: 1.6, dead, know: 2 }); });
    pings(false);
    say(`Weeks later, R3 loses power. ${fault === 'none' ? 'Neither family was using it.' : w4.ok && w4.path[2] === 'R2' ? w6.ok ? 'IPv4 wasn’t using it. IPv6 had no other way.' : 'IPv4 wasn’t using it.' : 'Both families were using it, and there is no other way.'}`, { dead: true, know: 2 });
    pings(true);
    const e4 = res[4][1].ok, e6 = res[6][1].ok;
    say(e4 && e6 ? 'Both families survived. This is what the second path was for.' : e4 && w6.ok ? 'One router failed, and the network was built to survive that. IPv4 did. IPv6 lost its only path, weeks after the mistake, and the failed router gets the blame.' : e4 ? 'IPv4 never noticed anything. IPv6 has been broken since the first day, and users with both families may have fallen back to IPv4 without knowing.' : fault === 'cut' ? 'Both families are down. It took two failures, and the first one was visible.' : 'Both families are down. A missing IPv6 line had already taken the IPv4 path away.', { dead: true, know: 2, end: true });
    return { o, ev, n4, n6, map, res, next, spare, isis, walk };
  }

  /* EIGRP’s wide metric as the routing table shows it: 1 Gb/s everywhere, delay in tens of microseconds, divided by 128. */
  const wide = d => (655360 + 65536 * 10 * d) / 128;
  const api = { RS, SEG, DR, BDR, IF, NAME, P, LSA2, LSA3, no, rid, ll, tree, state, originate, routes, sees, hop, change, N4, N6, bgp, LK, lk, PROTO, gap, wide };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V6route = api;
})(typeof self !== 'undefined' ? self : this);
