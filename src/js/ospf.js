/* OSPF model: pure functions, no DOM. Every figure draws from what these return. */
(function (root) {
  const ROUTERS = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'];
  const LINKS = [
    ['R1', 'R2', 10], ['R1', 'R3', 10], ['R2', 'R3', 10], ['R2', 'R4', 10],
    ['R3', 'R5', 20], ['R4', 'R5', 50], ['R4', 'R6', 10], ['R5', 'R6', 20],
  ].map(([a, b, cost]) => ({ id: a + '-' + b, a, b, cost }));

  const neighbours = (links, r) => links
    .filter(l => l.a === r || l.b === r)
    .map(l => ({ id: l.id, to: l.a === r ? l.b : l.a, cost: l.cost }));

  /* Dijkstra, one confirmed router per step, with a snapshot for each step.
     hops[x] is the set of equal-cost first hops from the root to x. */
  function spf(links, rootId, routers = ROUTERS) {
    const s = {};
    routers.forEach(r => (s[r] = { status: 'unseen', cost: Infinity, via: [], hops: [] }));
    s[rootId] = { status: 'candidate', cost: 0, via: [], hops: [] };
    const steps = [];
    for (;;) {
      const next = routers.filter(r => s[r].status === 'candidate')
        .sort((a, b) => s[a].cost - s[b].cost || routers.indexOf(a) - routers.indexOf(b))[0];
      if (!next) break;
      s[next].status = 'tree';
      const relax = [];
      for (const n of neighbours(links, next)) {
        const t = s[n.to];
        if (t.status === 'tree') continue;
        const cost = s[next].cost + n.cost;
        const hops = next === rootId ? [n.to] : s[next].hops;
        let result = 'worse';
        if (cost < t.cost) {
          result = t.cost === Infinity ? 'new' : 'better';
          Object.assign(t, { status: 'candidate', cost, via: [next], hops: [...hops] });
        } else if (cost === t.cost) {
          result = 'equal';
          t.via.push(next);
          t.hops = [...new Set([...t.hops, ...hops])];
        }
        relax.push({ to: n.to, linkCost: n.cost, cost, result, best: t.cost });
      }
      steps.push({ confirm: next, relax, state: JSON.parse(JSON.stringify(s, (k, v) => (v === Infinity ? null : v))) });
    }
    return { root: rootId, steps, final: s };
  }

  /* Follow each router's own forwarding entry. Returns the walk and how it ends. */
  function walk(fib, cutId, src, dst) {
    const path = [src];
    let at = src;
    while (at !== dst) {
      const nh = fib[at] && fib[at].hops[0];
      if (!nh) return { path, end: 'hole', at };
      if ([at + '-' + nh, nh + '-' + at].includes(cutId)) return { path: [...path, nh], end: 'hole', at };
      if (path.includes(nh)) return { path: [...path, nh], end: 'loop', at: nh, with: at };
      path.push(nh);
      at = nh;
    }
    return { path, end: 'ok' };
  }

  const FIB_MS = { R1: 12, R2: 30, R3: 12, R4: 10, R5: 12, R6: 10 }; // R2 is the slow box
  const HOP_MS = 5, ORIGINATE_MS = 5, SPF_MS = 2;

  /* One link fails at t=0. Everything after that is an event with a time in ms. */
  function cutLink(cutId, { detect = 10, spfDelay = 50, links = LINKS, src = 'R1', dst = 'R6' } = {}) {
    const cut = links.find(l => l.id === cutId);
    const left = links.filter(l => l.id !== cutId);
    const route = (ls, r) => { const f = spf(ls, r).final[dst]; return { cost: f.cost, hops: f.hops }; };
    const before = {}, after = {};
    ROUTERS.forEach(r => { before[r] = route(links, r); after[r] = route(left, r); });

    const msgs = [], has = {}, first = {}, queue = [];
    ROUTERS.forEach(r => (has[r] = new Set()));
    const learn = (r, origin, t, from, hop) => {
      has[r].add(origin);
      if (first[r] === undefined) first[r] = t;
      for (const n of neighbours(left, r)) if (n.to !== from) queue.push({ from: r, to: n.to, origin, hop: hop + 1, t0: t, t1: t + HOP_MS });
    };
    const born = detect + ORIGINATE_MS;
    learn(cut.a, cut.a, born, null, 0);
    learn(cut.b, cut.b, born, null, 0);
    while (queue.length) {
      queue.sort((x, y) => x.t1 - y.t1 || (x.from + x.to < y.from + y.to ? -1 : 1));
      const m = queue.shift();
      m.dup = has[m.to].has(m.origin);
      msgs.push(m);
      if (!m.dup) learn(m.to, m.origin, m.t1, m.from, m.hop);
    }
    const node = {};
    ROUTERS.forEach(r => {
      const spfAt = first[r] + spfDelay;
      node[r] = { map: first[r], spf: spfAt, fib: spfAt + SPF_MS + FIB_MS[r], before: before[r], after: after[r],
        changed: JSON.stringify(before[r]) !== JSON.stringify(after[r]) };
    });
    const fibAt = t => Object.fromEntries(ROUTERS.map(r => [r, t >= node[r].fib ? after[r] : before[r]]));
    const edges = [...new Set([0, ...ROUTERS.map(r => node[r].fib)])].sort((a, b) => a - b);
    const flow = [];
    edges.forEach((t, i) => {
      const w = walk(fibAt(t), cutId, src, dst), end = edges[i + 1] ?? Infinity;
      const last = flow[flow.length - 1];
      if (last && last.end === w.end && last.path.join() === w.path.join()) last.t1 = end;
      else flow.push({ t0: t, t1: end, ...w });
    });
    const sum = k => flow.filter(f => f.end === k).reduce((a, f) => a + f.t1 - f.t0, 0);
    return { cut, detect, born, msgs, node, flow, fibAt, src, dst, hole: sum('hole'), loop: sum('loop'),
      lastMsg: Math.max(...msgs.map(m => m.t1)) };
  }

  /* Adjacency on a point-to-point link. Each event: a message, or a local change when from is absent. */
  function adjacency(fault = 'none') {
    const cfg = {
      R1: { rid: '1.1.1.1', area: '0', timers: '10 / 40 s', mtu: '1500', net: 'point-to-point' },
      R2: { rid: '2.2.2.2', area: '0', timers: '10 / 40 s', mtu: '1500', net: 'point-to-point' },
    };
    if (fault === 'timers') cfg.R2.timers = '5 / 20 s';
    if (fault === 'area') cfg.R2.area = '1';
    if (fault === 'mtu') cfg.R2.mtu = '1400';
    if (fault === 'net') cfg.R2.net = 'broadcast';
    const st = { R1: 'Down', R2: 'Down' }, ev = [];
    const add = (from, what, note, change = {}, drop = false) => {
      const [label, pkt] = [].concat(what);
      Object.assign(st, change);
      ev.push({ from, to: from && (from === 'R1' ? 'R2' : 'R1'), label, pkt, note, drop, state: { ...st } });
    };
    if (fault === 'timers' || fault === 'area') {
      const why = fault === 'timers'
        ? ['hello and dead intervals', 'R2 expects 5 and 20 seconds. The Hello says 10 and 40.', 'R1 finds 5 and 20 where it expects 10 and 40.']
        : ['area ID', 'The packet header says area 0. R2’s interface is in area 1.', 'The header says area 1. R1’s interface is in area 0.'];
      add('R1', ['Hello', { hello: [] }], `${why[1]} R2 drops the packet without creating a neighbor.`, {}, true);
      add('R2', ['Hello', { hello: [] }], `${why[2]} R1 drops it too.`, {}, true);
      add('R1', ['Hello', { hello: [] }], 'Both sides keep sending Hellos and dropping each other’s, for as long as the mismatch lasts.', {}, true);
      add(null, '', `Neither router lists a neighbor. An empty table with the interface up is the clue: compare the ${why[0]} on both ends.`);
      return { cfg, ev, fault, diff: [fault], full: false };
    }
    add('R1', ['Hello, seen: none', { hello: [] }], 'R2 hears R1 for the first time. R1 doesn’t list R2 yet, so R2 only knows traffic works in one direction. That is Init.', { R2: 'Init' });
    if (fault === 'net') {
      add('R2', ['Hello, seen: 1.1.1.1', { hello: ['1.1.1.1'] }], 'R1 finds its own router ID in the Hello, so traffic works both ways. R1 thinks the link is point-to-point and goes straight to ExStart.', { R1: 'ExStart' });
      add('R1', ['Hello, seen: 2.2.2.2', { hello: ['2.2.2.2'] }], 'R2 reaches 2-Way and stops there. It thinks this is a broadcast segment, so it waits up to 40 seconds to elect a designated router first.', { R2: '2-Way' });
      add(null, '', 'R2’s wait timer runs out. It elects itself designated router and moves on to ExStart.', { R2: 'ExStart' });
    } else {
      add('R2', ['Hello, seen: 1.1.1.1', { hello: ['1.1.1.1'] }], 'R1 finds its own router ID in the Hello, so traffic works both ways. That is 2-Way. A point-to-point link needs no designated router, so R1 moves on to ExStart at once.', { R1: 'ExStart' });
      add('R1', ['Hello, seen: 2.2.2.2', { hello: ['2.2.2.2'] }], 'Now R2 sees itself listed and does the same.', { R2: 'ExStart' });
    }
    if (fault === 'mtu') {
      add('R1', ['DBD 1001, MTU 1500', { dbd: 1001, init: true }], 'R1 offers to lead the exchange. The packet also carries R1’s interface MTU. 1500 is more than R2 can accept, so R2 rejects it.', {}, true);
      add('R2', ['DBD 2001, MTU 1400', { dbd: 2001, init: true }], 'R1 can accept 1400. R2 has the higher router ID, so R1 agrees to follow and moves to Exchange.', { R1: 'Exchange' });
      add('R1', ['DBD 2001, MTU 1500', { dbd: 2001 }], 'R1 answers with its database summary. R2 rejects this one for the same reason.', {}, true);
      add('R2', ['DBD 2001 again', { dbd: 2001, init: true }], 'R2 never got an answer it could accept, so it repeats itself every 5 seconds.');
      add('R1', ['DBD 2001, MTU 1500', { dbd: 2001 }], 'R1 repeats its answer, and R2 rejects it again.', {}, true);
      add(null, '', 'R1 is stuck in Exchange and R2 in ExStart. Hellos still work, so the neighbor is listed but never reaches Full.');
      return { cfg, ev, fault, diff: ['mtu'], full: false };
    }
    add('R1', ['DBD 1001, I lead', { dbd: 1001, init: true }], 'Both routers claim to lead the exchange, each with its own sequence number.');
    add('R2', ['DBD 2001, I lead', { dbd: 2001, init: true }], 'The higher router ID wins, so R1 agrees to follow R2’s sequence numbers.', { R1: 'Exchange' });
    add('R1', ['DBD 2001, headers', { dbd: 2001 }], 'Using R2’s number shows R1 agrees. The packet lists the headers of every LSA R1 holds, without the contents.', { R2: 'Exchange' });
    add('R2', ['DBD 2002, headers', { dbd: 2002, master: true }], 'R2 lists its headers and says it has no more. R1 spots an LSA it doesn’t have.', { R1: 'Loading' });
    add('R1', ['DBD 2002, done', { dbd: 2002, empty: true }], 'R1 acknowledges with nothing to add. R2 now has its own list of missing LSAs.', { R2: 'Loading' });
    add('R1', ['LS Request', { lsr: true }], 'R1 asks for exactly the LSAs it is missing.');
    add('R2', ['LS Update', { lsu: true }], 'R2 sends the full LSAs. R1’s request list is empty, so R1 is Full.', { R1: 'Full' });
    add('R1', ['LS Ack', { ack: true }], 'R1 confirms what it received. Every LSA must be acknowledged, or the sender repeats it.');
    add('R2', ['LS Request', { lsr: true }], 'R2 asks for what it is missing.');
    add('R1', ['LS Update', { lsu: true }], 'Both routers now hold the same database.', { R2: 'Full' });
    add('R2', ['LS Ack', { ack: true }], 'R2 confirms too. The exchange is finished.');
    if (fault === 'net') add(null, '', 'Both say Full, but no routes appear. In the LSAs they write next, R1 describes a point-to-point link and R2 a broadcast network. The two don’t match, so SPF ignores the link.');
    else add(null, '', 'From here the link carries a Hello every 10 seconds, plus any LSA that changes. Each LSA is also refreshed every 30 minutes.');
    return { cfg, ev, fault, diff: fault === 'net' ? ['net'] : [], full: true };
  }

  const api = { ROUTERS, LINKS, FIB_MS, neighbours, spf, walk, cutLink, adjacency };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.OSPF = api;
})(typeof self !== 'undefined' ? self : this);
