/* Segment routing in one small core: labels from indexes, backup paths and policies. No drawing code.
   A net is { links: { id: { up, cost, delay } }, base: { router: first label }, size, sids: [{ node, idx, algo }], view: { router: links as that router still believes them }, over: { router: { nh, segs } } } */
(function (root) {
  const N = { PE1: 1, P1: 2, P2: 3, PE2: 4, P3: 5, P4: 6 }, RS = Object.keys(N), LO = Object.fromEntries(RS.map(r => [r, '10.255.0.' + N[r]]));
  const ENDS = { 'PE1-P1': ['PE1', 'P1'], 'P1-P2': ['P1', 'P2'], 'P2-PE2': ['P2', 'PE2'], 'P1-P3': ['P1', 'P3'], 'P3-P4': ['P3', 'P4'], 'P2-P4': ['P2', 'P4'] };
  const PORT = { PE1: { A: 'Gi0/0', P1: 'Gi0/1' }, P1: { PE1: 'Gi0/0', P2: 'Gi0/1', P3: 'Gi0/2' }, P2: { PE2: 'Gi0/0', P1: 'Gi0/1', P4: 'Gi0/2' }, PE2: { B: 'Gi0/0', P2: 'Gi0/1' }, P3: { P1: 'Gi0/1', P4: 'Gi0/2' }, P4: { P2: 'Gi0/1', P3: 'Gi0/2' } };
  const HOST = { A: '192.0.2.10', B: '198.51.100.10' }, SITE = { A: 'PE1', B: 'PE2' }, BASE = 16000, SIZE = 8000;
  const linkOf = (a, b) => (ENDS[a + '-' + b] ? a + '-' + b : b + '-' + a), seg = (a, b) => [N[a], N[b]].sort().join('');
  const addr = (x, y) => (HOST[x] || (HOST[y] ? (y === 'A' ? '192.0.2.1' : '198.51.100.1') : `10.0.${seg(x, y)}.${N[x]}`));
  /* A readable stand-in for the number a router picks: 24056 is P3 (5) to P4 (6). */
  const adj = (a, b) => 24000 + 10 * N[a] + N[b];

  const near = (links, r, m) => Object.keys(ENDS).filter(id => ENDS[id].includes(r) && links[id] && links[id].up).map(id => ({ to: ENDS[id].find(x => x !== r), c: links[id][m] }));
  function dist(links, from, m = 'cost') {
    const d = Object.fromEntries(RS.map(r => [r, Infinity])), todo = new Set(RS); d[from] = 0;
    while (todo.size) { const r = [...todo].sort((a, b) => d[a] - d[b])[0]; todo.delete(r); if (d[r] < Infinity) for (const { to, c } of near(links, r, m)) d[to] = Math.min(d[to], d[r] + c); }
    return d;
  }
  /* Every next hop on a shortest path, lowest router number first. */
  const nexts = (links, r, dest, m = 'cost') => { const d = dist(links, dest, m); return r === dest || d[r] === Infinity ? [] : near(links, r, m).filter(({ to, c }) => c + d[to] === d[r]).map(x => x.to).sort((a, b) => N[a] - N[b]); };
  const seen = (net, r) => (net.view && net.view[r]) || net.links, METRIC = { 0: 'cost', 128: 'delay' };

  /* If two prefixes claim one index, the lower prefix keeps it. */
  const owner = (net, idx) => net.sids.filter(s => s.idx === idx).sort((a, b) => N[a.node] - N[b.node])[0];
  const sidOf = (net, node, algo = 0) => net.sids.find(s => s.node === node && s.algo === algo && owner(net, s.idx) === s);
  const label = (net, r, sid) => (net.base[r] === undefined || sid.idx >= net.size ? null : net.base[r] + sid.idx);
  /* What r does with a label on top: { nh: [..], out: number | 'pop' | 'none' }, or null if it isn't in the table. */
  function entry(net, r, l) {
    const to = RS.find(x => ENDS[linkOf(r, x)] && adj(r, x) === l); if (to) return net.base[r] === undefined || !net.links[linkOf(r, to)]?.up ? null : { adj: to, nh: [to], out: 'pop' };
    const idx = l - net.base[r], sid = idx >= 0 && idx < net.size && owner(net, idx); if (!sid) return null;
    if (sid.node === r) return { sid, own: true };
    const nh = nexts(seen(net, r), r, sid.node, METRIC[sid.algo]); return nh.length ? { sid, nh, outs: nh.map(x => (x === sid.node ? 'pop' : label(net, x, sid) ?? 'none')) } : null;
  }
  /* Labels for a list of segments. Each label is read by the router where the segment before it ends, so that router's block counts. */
  function encode(net, r, segs, nh0) {
    const out = []; let at = r, nh = nh0;
    for (const s of segs) {
      if (s.adj) { if (at !== s.adj[0] && out.length === 0 && nh !== s.adj[0]) return null; out.push(adj(...s.adj)); at = s.adj[1]; continue; }
      const sid = sidOf(net, s.node, s.algo); if (!sid) return null;
      if (!out.length) { const h = nh || nexts(seen(net, r), r, s.node, METRIC[sid.algo])[0]; if (!h) return null; nh = h; if (h !== s.node) { const l = label(net, h, sid); if (l === null) return null; out.push(l); } }
      else { const l = label(net, at, sid); if (l === null) return null; out.push(l); }
      at = s.node;
    }
    return { labels: out, nh };
  }
  const copy = p => ({ ...p, labels: p.labels.map(l => ({ ...l })) });
  /* p = { src, dst, ttl, flow, labels }. net.push is what PE1 does for B: { segs } or { labels, nh } typed by hand, or null for no label.
     Returns { hops: [{ from, to, pkt, op, was }], at, end } with end delivered, noroute, nolabel, cut or loop. */
  function forward(net, start) {
    const hops = [], been = new Set(); let r = 'A', p = copy(start), extra = 0;
    const pick = l => l[start.flow % l.length];
    for (let i = 0; i < 64; i++) {
      const stop = end => ({ hops, at: r, end, got: p });
      if (r === 'B') return stop('delivered');
      const q = copy(p), send = (to, op, x = {}) => { hops.push({ from: r, to, pkt: q, op, was: p.labels.map(l => l.label), ...x }); };
      if (r === 'A') { send('PE1', 'send'); p = q; r = 'PE1'; continue; }
      const key = r + p.labels.map(l => l.label); if (been.has(key) && !extra++) { /* once more round, so the loop can be seen */ } else if (extra > 3) return stop('loop'); been.add(key);
      let to, op; q.ttl--;
      const put = ls => ls.map(l => ({ label: l, ttl: q.ttl }));
      if (!p.labels.length) {
        if (r === 'PE2') { to = 'B'; op = 'ip'; }
        else if (r === 'PE1') { const e = net.push && (net.push.labels ? net.push : encode(net, 'PE1', net.push.segs)); to = e ? e.nh : nexts(seen(net, r), r, 'PE2')[0]; if (!to) return stop('noroute'); if (e && e.labels.length) { q.labels = put(e.labels); op = 'push'; } else op = 'bare'; }
        else return stop('noroute');
      } else {
        const top = p.labels[0].label, e = entry(net, r, top), o = net.over && net.over[r]; if (!e) return stop('nolabel');
        q.labels.shift();
        if (e.own) { op = 'own'; if (!q.labels.length) return stop('noroute'); hops.length && (hops[hops.length - 1].end = true); p = q; p.ttl++; continue; }
        if (o && e.sid && e.sid.node === 'PE2') { const x = encode(net, r, [...o.segs, { node: 'PE2' }], o.nh); q.labels = put(x.labels); to = x.nh; op = o.segs.length ? 'repair' : 'swap'; }
        else {
          to = pick(e.nh); const out = e.adj ? 'pop' : e.outs[e.nh.indexOf(to)];
          if (typeof out === 'number') { q.labels.unshift({ label: out, ttl: q.ttl }); op = 'swap'; } else { op = e.adj ? 'adj' : out; if (out === 'none') { if (q.labels.length) return stop('nolabel'); op = 'bare'; } q.labels.forEach((l, k) => { if (!k) l.ttl = q.ttl; }); }
        }
      }
      if (to !== 'B' && !net.links[linkOf(r, to)].up) { hops.push({ from: r, to, pkt: q, op, was: p.labels.map(l => l.label), lost: true }); return stop('cut'); }
      send(to, op); p = q; r = to;
    }
    return { hops, at: r, end: 'loop', got: p };
  }
  const full = (o = {}) => ({ links: Object.fromEntries(Object.keys(ENDS).map(id => [id, { up: true, cost: 10, delay: { 'PE1-P1': 2, 'P1-P2': 30, 'P2-PE2': 2 }[id] || 5 }])), base: Object.fromEntries(RS.map(r => [r, BASE])), size: SIZE, sids: RS.map(r => ({ node: r, idx: N[r], algo: 0 })), push: { segs: [{ node: 'PE2' }] }, ...o });
  const ping = (seq = 1, flow = 0) => ({ src: HOST.A, dst: HOST.B, ttl: 64, seq, flow, labels: [] });
  const without = (links, id) => ({ ...links, [id]: { ...links[id], up: false } });
  const stack = p => (p.labels.length ? p.labels.map(l => l.label).join(' ') : 'no label');

  /* ---- Figure 1: an index, a block and a label ---- */
  /* s = { fault: none | base | off | dup, send: one | index | typed }. Steps are { note, flood: [[from, to], …] per wave, lsp } or { note, hop }. */
  function index(s) {
    const net = full(); for (const id of ['P1-P3', 'P3-P4', 'P2-P4']) delete net.links[id]; net.sids = net.sids.filter(x => !['P3', 'P4'].includes(x.node)); delete net.base.P3; delete net.base.P4;
    if (s.fault === 'base') net.base.P2 = 18000;
    if (s.fault === 'off') { delete net.base.P2; net.sids = net.sids.filter(x => x.node !== 'P2'); }
    if (s.fault === 'dup') net.sids.find(x => x.node === 'P2').idx = 4;
    const want = s.send === 'one' ? { segs: [{ node: 'PE2' }] } : s.send === 'typed' ? { labels: [16003, 16004], nh: 'P1' } : { segs: [{ node: 'P2' }, { node: 'PE2' }] };
    const fell = s.send === 'index' && !encode(net, 'PE1', want.segs); net.push = fell ? { segs: [{ node: 'PE2' }] } : want;
    const has = !!sidOf(net, 'PE2'), steps = [], f = forward(net, ping());
    steps.push({ lsp: 'PE2', flood: [[['PE2', 'P2']], [['P2', 'P1']], [['P1', 'PE1']]], note: `PE2 floods its IS-IS link-state packet, as always. Two things in it are new: “my loopback ${LO.PE2} has index 4” and “my labels start at ${BASE}”. No label protocol runs beside it.` });
    steps.push({ lsp: 'P2', flood: [[['P2', 'P1'], ['P2', 'PE2']], [['P1', 'PE1']]], note: { none: 'P2 floods its own. Index 3, and its labels also start at 16000. Every router adds the two numbers and gets the same label for the same destination.', base: 'P2 floods its own. Index 3, but its labels start at 18000. So P2 will only understand 18004 for PE2. Every neighbor can work that out from this packet.', off: 'P2 floods its own. It holds no index and no label block, because segment routing isn’t configured on P2. IS-IS itself is perfectly happy.', dup: `P2 floods its own. Someone copied a configuration, so P2 claims index 4 for ${LO.P2}. Now two loopbacks want one label. The lower address keeps it, so PE2’s loopback has none.` }[s.fault] });
    const nm = h => h.pkt.labels.map(l => l.label), P2b = net.base.P2;
    for (const h of f.hops) steps.push({ hop: h, note: {
      send: () => `A sends a ping to B at ${HOST.B}, a plain IP packet.`,
      push: () => { const l = nm(h); return fell ? `PE1 was told to go by way of P2, but it has no usable label for that list. The policy is down. PE1 falls back to the shortest path and pushes ${l[0]}.` : l.length === 1 ? `PE1’s BGP route to B points at PE2’s loopback, index 4. PE1 adds it to P1’s first label, ${BASE} + 4, and pushes ${l[0]}. It never asked anyone for that label.` : s.send === 'typed' ? 'PE1 pushes the two numbers from its configuration, 16003 on top of 16004. The first should reach P2, the second PE2. To PE1 they are only numbers.' : `PE1 was given two places to visit, P2 and then PE2. It works out a label for each: 16003 as P1 understands it, and ${l[1]} for PE2 as P2 understands it.`; },
      bare: () => (h.from === 'PE1' ? `PE1 has no label for PE2’s loopback${s.send === 'index' ? ', and its policy can’t be used either' : ''}. It sends B’s packet to P1 as plain IP.` : `P2 has told nobody where its labels start, so P1 can’t work out a label to send. P1 takes ${h.was[0]} off, and the packet leaves as plain IP.`),
      swap: () => (nm(h)[0] === h.was[0] ? `P1 looks up ${h.was[0]}: index 4, toward P2. P2’s labels start at ${P2b} too, so it swaps ${h.was[0]} for ${nm(h)[0]}. This is still a swap, only to the same number.` : `P1 looks up ${h.was[0]}: index 4, toward P2. P2’s labels start at ${P2b}, so P1 swaps it for ${nm(h)[0]}. Different blocks work, because every hop does this sum.`),
      pop: () => (h.from === 'P1' ? `16003 is P2’s own index and P2 is the next router, so P1 pops it. P2 will see the label below, ${nm(h)[0]}.` : `P2 looks up ${h.was[0]}: index 4, and PE2 is the next router. So it pops the label, just as with LDP.`),
      ip: () => 'PE2 gets a plain IP packet and sends it on to B.' }[h.op]() });
    if (f.end !== 'delivered') {
      const top = f.got.labels[0]?.label;
      steps.push({ dead: f.at, last: f.hops[f.hops.length - 1], note: f.end === 'nolabel' ? (f.at === 'P2' ? `P2 looks for ${top}. Its labels start at 18000, so ${top} means nothing here, and P2 drops the packet. The number was right for P1’s block and wrong for the router that reads it.` : `P1 looks for ${top}, which is ${BASE} + 3. ${s.fault === 'off' ? 'P2 advertises no index' : 'Nobody advertises index 3 anymore'}, so the label isn’t in the table, and P1 drops the packet.`)
        : `${f.at} has to look up B and has no route, because there is no BGP in the core. It drops the packet. A plain ping from PE1 to PE2’s loopback still works, since IS-IS knows that address.` });
    }
    return { net, steps, f, fell, has };
  }

  /* ---- Figure 2: the backup path ---- */
  const on = (links, a, b, [u, v]) => { const d = dist(links, a), e = dist(links, b), w = links[linkOf(u, v)].cost; return d[b] < Infinity && (d[u] + w + e[v] === d[b] || d[v] + w + e[u] === d[b]); };
  /* What `at` prepares for losing its link `id` on the way to dest, as RFC 9855 describes it: follow the path that will be the shortest afterward, with as few segments as possible. */
  function backup(links, at, id, dest) {
    const ends = ENDS[id], after = without(links, id), path = [at];
    while (path[path.length - 1] !== dest) { const n = nexts(after, path[path.length - 1], dest)[0]; if (!n) return null; path.push(n); }
    const nh = path[1], P = RS.filter(x => x !== at && (x === nh || !on(links, nh, x, ends))), Q = RS.filter(x => x === dest || !on(links, x, dest, ends)), rest = path.slice(1);
    const base = { path, nh, P, Q };
    if (Q.includes(nh)) return { ...base, kind: 'lfa', segs: [] };
    const pq = rest.find(x => P.includes(x) && Q.includes(x) && x !== dest); if (pq) return { ...base, kind: 'node', pq, segs: [{ node: pq }] };
    let i = 0; while (P.includes(rest[i + 1])) i++;
    const segs = i ? [{ node: rest[i] }] : []; for (; !Q.includes(rest[i]); i++) segs.push({ adj: [rest[i], rest[i + 1]] });
    return { ...base, kind: 'adj', p: rest.filter(x => P.includes(x)).pop(), q: rest[i], segs };
  }
  const TIME = { fail: 0, detect: 10, flood: 15, p1: 70, p3: 170, timer: 5070 };
  /* s = { far: 5 | 10 | 100, tilfa: off | on, avoid: off | on } */
  function repair(s) {
    const old = full().links, far = +s.far; old['P3-P4'].cost = far; const now = without(old, 'P1-P2'), b = backup(old, 'P1', 'P1-P2', 'PE2'), T = s.tilfa === 'on', V = s.avoid === 'on', steps = [], loops = nexts(old, 'P3', 'PE2').includes('P1');
    const list = encode(full({ links: old }), 'P1', [...b.segs, { node: 'PE2' }], b.nh).labels, words = list.join(', then ');
    const add = (t, note, { view = {}, over = {}, up = false, ...x } = {}) => { const net = full({ links: up ? old : now, view: { ...Object.fromEntries(RS.map(r => [r, old])), ...view }, over }); steps.push({ t, note, net, f: forward(net, ping()), ...x }); };
    const safe = { P1: { nh: b.nh, segs: b.segs } }, plain = {};
    add(-20, `All is well. Packets for PE2 carry 16004 and go straight from P1 to P2. ${T ? `P1 has already worked out what to do if that link fails, and its answer is in the forwarding table: ${{ lfa: 'send the packet to P3 unchanged', node: 'put 16006 on top and send it to P3', adj: 'put 24056 on top and send it to P3' }[b.kind]}.` : 'P1 has prepared nothing for the day that link fails.'}`, { up: true, p1: 'direct', p3: 'old' });
    add(0, 'The link between P1 and P2 fails. P1 hasn’t noticed yet, and every packet it sends there is lost. No backup path helps until somebody notices.', { p1: 'direct', p3: 'old' });
    if (T) add(TIME.detect, { lfa: 'P1 notices after 10 ms and switches at once. P3 is closer to PE2 by way of P4 than by way of P1, so P3 won’t send the packet back. It needs no extra label. This is a plain loop-free alternate.',
      node: 'P1 notices after 10 ms and switches at once. It puts 16006, P4’s index, on top of 16004. P3 sends the packet to P4 and pops the label. From P4, the old shortest path to PE2 doesn’t use the broken link.',
      adj: 'P1 notices after 10 ms and switches at once. P3 would send traffic for P4 or PE2 straight back, because its own link to P4 costs 100. So P1 puts 24056 on top. That is P3’s label for “out of my link to P4, whatever it costs”.' }[b.kind], { over: safe, p1: 'repair', p3: 'old' });
    else add(TIME.detect, 'P1 notices after 10 ms, but it has nothing prepared. It has to tell the others, compute new paths and install them first. Packets keep dying.', { p1: 'direct', p3: 'old' });
    add(TIME.flood, `P1 and P2 flood new link-state packets without the broken link. Every router will compute new paths now, each at its own speed. ${T ? 'Traffic isn’t waiting for them.' : 'Traffic waits for them.'}`, { over: T ? safe : {}, p1: T ? 'repair' : 'direct', p3: 'old', flood: [[['P1', 'PE1'], ['P1', 'P3'], ['P2', 'PE2'], ['P2', 'P4']], [['P3', 'P4'], ['P4', 'P3']]] });
    const mid = { P1: now, PE1: now }, all = Object.fromEntries(RS.map(r => [r, now]));
    if (V) add(TIME.p1, `P1 has its new paths, but it doesn’t trust the others to have theirs. ${b.segs.length ? `For a few seconds it spells the path out: ${words}. That list is safe whether a router uses the old map or the new one.` : 'Its next hop is P3, which reaches PE2 through P4 on the old map and on the new one. So there is nothing to spell out, and avoidance costs nothing here.'}`, { view: mid, over: safe, p1: b.segs.length ? 'explicit' : 'new', p3: 'old' });
    else add(TIME.p1, `P1 installs its new path and sends 16004 to P3. ${!loops ? 'P3 hasn’t updated yet, but its old path to PE2 already goes through P4. No harm done.' : far === 100 ? 'P3 is slower. On its old map the best way to PE2 is back through P1. The packet bounces between them until its TTL runs out. This is a microloop.' : 'P3 is slower, and on its old map PE2 is equally far through P1 and through P4. Half of the flows go back to P1, and ours is one of them. This is a microloop.'}${loops && T ? ' Fast reroute had already saved this traffic, and convergence broke it again.' : ''}`, { view: mid, p1: 'new', p3: 'old' });
    add(TIME.p3, `P3 installs its new path, ${loops ? 'straight to P4' : 'the same one it already had'}. ${V && b.segs.length ? 'By now a plain 16004 would be safe as well, but P1 can’t know that. It waits for its timer.' : loops ? 'The loop ends. It lasted 100 ms in this example, and nothing in a log tells you that it happened.' : 'Nothing changes for our packets.'}`, { view: all, over: V ? safe : plain, p1: V && b.segs.length ? 'explicit' : 'new', p3: 'new' });
    if (V) add(TIME.timer, `The timer ends after 5 seconds, the default on IOS XE and Junos. ${b.segs.length ? 'P1 sends a plain 16004 again and lets everyone forward by their own tables.' : 'Nothing was spelled out, so nothing changes.'} ${T ? 'The outage was 10 ms, the time it took to notice.' : 'The outage was 70 ms. Avoidance only prevents loops. It can’t replace a prepared backup.'}`, { view: all, p1: 'new', p3: 'new' });
    const end = x => x.f.end === 'delivered'; let lost = 0, loop = 0; steps.forEach((x, i) => { const n = (steps[i + 1]?.t ?? x.t) - x.t; if (x.f.end === 'cut') lost += n; if (x.f.end === 'loop') loop += n; });
    return { steps, b, list, loops, lost, loop, ok: end(steps[steps.length - 1]) };
  }

  /* ---- Figure 3: a policy ---- */
  const LISTS = { none: null, node: [{ node: 'P4' }, { node: 'PE2' }], pin: [{ node: 'P3' }, { adj: ['P3', 'P4'] }, { node: 'PE2' }], flex: [{ node: 'PE2', algo: 128 }] };
  const delayOf = (net, f) => f.hops.reduce((n, h) => n + (net.links[linkOf(h.from, h.to)]?.delay || 0), 0);
  /* s = { list: none | node | pin | flex, color: 100 | 200, event: none | cut } */
  function policy(s) {
    const steps = [], L = LISTS[s.list], use = L && s.color === '100', make = (cut, segs) => { const n = full({ push: { segs: segs || [{ node: 'PE2' }] } }); n.sids.push(...RS.map(r => ({ node: r, idx: 100 + N[r], algo: 128 }))); if (cut) n.links['P3-P4'].up = false; return n; };
    let net = make(false, use && L); const rows = [];
    const trip = (why, x = {}) => {
      const fs = [1, 0].map(flow => forward(net, ping(1, flow))), way = f => f.hops.slice(1, -1).map(h => h.to), same = way(fs[0]).join() === way(fs[1]).join(), ls = same ? [fs[0]] : fs;
      ls.forEach((f, i) => { const ok = f.end === 'delivered', w = ['PE1', ...way(f)], back = w.indexOf('P2') !== w.lastIndexOf('P2'), d = delayOf(net, f);
        const row = rows.push({ flow: same ? 'All flows' : `Flow ${i + 1}`, way: ok ? w.join(' ') : `lost at ${f.at}`, d: ok ? d : null, n: f.hops[1].pkt.labels.length, cut: !net.links['P3-P4'].up }) - 1;
        steps.push({ f, net, row, note: why(f, { same, i, d, back, ok }), ...x }); });
    };
    steps.push({ net, bgp: true, note: `PE2 announces B’s network in BGP with its loopback as the next hop. It attaches a color, ${s.color}. The color says what the traffic needs, and leaves the how to PE1.` });
    steps.push({ net, think: true, note: !L ? 'PE1 has no policy at all. So it uses the next hop’s label, 16004, and the shortest path by IS-IS cost. Cost knows nothing about delay.' : s.color !== '100' ? `PE1 has a policy for color 100 to ${LO.PE2}. This route has color 200, and both the color and the endpoint must match. So PE1 uses the plain label 16004, and no alarm goes off.`
      : { node: `Color 100 and endpoint ${LO.PE2} match a policy on PE1. Its list has two places: P4’s index, then PE2’s. PE1 puts both labels on the packet, and no other router holds any state for this path.`, pin: `Color 100 and endpoint ${LO.PE2} match a policy on PE1. Its list names P3, then P3’s own label for its link to P4, then PE2. That leaves no router a choice.`, flex: 'Color 100 maps to algorithm 128, which every router here computes by delay instead of cost. PE2’s loopback has a second index for it, 104. One label is enough: 16104.' }[s.list] });
    const first = (f, { same, i, d }) => !use ? `Every packet goes PE1, P1, P2, PE2 and needs ${d} ms, because the direct link between P1 and P2 is slow.` : s.list === 'flex' ? `The path is P3, P4, P2 and takes ${d} ms, the lowest possible. Each router forwards by its table for algorithm 128, and the packet carries one label.` : s.list === 'pin' ? `All flows take P3, P4, P2 and need ${d} ms. The price is three labels, 12 bytes, in every packet.`
      : i ? `Flow 2 is unlucky. P2 is an equally short way to P4, so this flow goes over the slow link, on to P4, and back to P2. That takes ${d} ms, worse than with no policy.` : `“Go to P4” means every shortest path to P4, and there are two. Flow 1 goes through P3 and takes ${d} ms.`;
    trip(first);
    if (s.event === 'cut') {
      net = make(true, use && L);
      steps.push({ net, cut: true, note: 'The link between P3 and P4 fails. Move on to the moment when IS-IS has converged everywhere.' });
      trip((f, { d, ok }) => !use ? `This traffic never used that link. Still ${d} ms.` : s.list === 'flex' ? `Algorithm 128 converged like any IS-IS route. The best path by delay is now the direct one, ${d} ms. Nobody had to touch PE1.` : s.list === 'node' ? `“Go to P4” still has an answer: P1, P2, P4. So the policy stays up, and every packet makes a detour to P4 and back, ${d} ms in all. The policy isn’t down, so it raises no alarm.`
        : 'P3 finds 24056 on top, its label for the link to P4, and that link is gone. It drops the packet. PE1 can see the failure in IS-IS, but until it acts, or P3 has a backup for that label, this traffic is lost.');
      if (use && s.list === 'pin') { net = make(true); trip((f, { d }) => `PE1 finds that its list names a link that no longer exists. It takes the policy down and falls back to the shortest path, ${d} ms. With a second candidate path in the policy, PE1 would use that instead.`, { down: true }); }
    }
    return { steps, rows, use, L };
  }
  /* Bytes that each data plane adds for n places to visit, the far end included. Reduced: the first address isn't repeated in the routing header. */
  const bytes = n => ({ mpls: 4 * n, full: 40 + 8 + 16 * n, reduced: 40 + (n > 1 ? 8 + 16 * (n - 1) : 0), micro: n <= 6 ? 40 : 40 + 8 + 16 * Math.ceil((n - 6) / 6) });

  const api = { N, RS, LO, ENDS, PORT, HOST, BASE, SIZE, TIME, METRIC, LISTS, linkOf, seg, addr, adj, dist, nexts, owner, sidOf, label, entry, encode, forward, full, ping, without, stack, on, backup, index, repair, policy, delayOf, bytes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Segroute = api;
})(typeof self !== 'undefined' ? self : this);
