/* BGP inside one AS, for one outside prefix: who hears it, who can use it, where the packets go.
   Net is a small BGP engine. Messages are delivered one at a time, first in, first out.
   Rules: RFC 4271 (an iBGP route isn't passed to iBGP peers, an unreachable next hop makes a path unusable), RFC 4456 (reflection). */
(function (root) {
  const PREFIX = '198.51.100.0/24', TARGET = '198.51.100.10', AS = 65000, ISP_AS = 64500, ISP_ID = '203.0.113.1';
  const num = ip => ip.split('.').reduce((n, x) => n * 256 + +x, 0), and = xs => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);

  /* cfg: routers { id: { rid, cluster, nhs, bgp: false, addpath, extIgp } }, links [{ a, b, cost, cut }],
          exits [{ at, nh, me, cut, cost }], sessions [{ a, b, clients: [id], cut }], where a client's peer is its reflector. */
  class Net {
    constructor(cfg) {
      Object.assign(this, cfg); this.log = []; this.queue = []; this.R = {};
      for (const id in cfg.routers) this.R[id] = { id, bgp: true, cluster: cfg.routers[id].rid, ...cfg.routers[id], in: new Map(), out: {} };
      this.igp = {}; for (const id in this.R) this.igp[id] = this.dijkstra(id);
    }
    dijkstra(src) {
      const d = { [src]: 0 }, first = {}, done = new Set();
      for (;;) {
        const x = Object.keys(d).filter(k => !done.has(k)).sort((a, b) => d[a] - d[b])[0]; if (!x) return { d, first }; done.add(x);
        for (const l of this.links) { if (l.cut || (l.a !== x && l.b !== x)) continue; const y = l.a === x ? l.b : l.a, c = d[x] + l.cost; if (d[y] === undefined || c < d[y]) { d[y] = c; first[y] = x === src ? y : first[x]; } }
      }
    }
    /* A session between loopbacks needs a route between them, not a direct link. */
    up(s) { return !s.cut && this.R[s.a].bgp && this.R[s.b].bgp && this.igp[s.a].d[s.b] !== undefined; }
    peers(id) { return this.sessions.filter(s => (s.a === id || s.b === id) && this.up(s)).map(s => (s.a === id ? s.b : s.a)); }
    isClient(of, id) { const s = this.sessions.find(s => (s.a === of && s.b === id) || (s.b === of && s.a === id)); return !!s && (s.clients || []).includes(id); }
    reflects(id) { return this.sessions.some(s => (s.clients || []).some(c => c !== id && (s.a === id || s.b === id))); }

    /* The router that a next hop leads to and what the IGP charges for it, or null if there is no route. */
    reach(id, nh) {
      const owner = Object.values(this.R).find(r => r.rid === nh), exit = this.exits.find(e => e.nh === nh);
      if (owner) { const d = this.igp[id].d[owner.id]; return d === undefined ? null : { via: owner.id, metric: d + 1 }; }
      if (exit.cut) return null; if (exit.at === id) return { via: 'ISP', metric: 0 };
      const d = this.igp[id].d[exit.at]; return !this.R[exit.at].extIgp || d === undefined ? null : { via: exit.at, metric: d + 10 };
    }
    paths(id) { return [...this.R[id].in.values()].map(p => ({ ...p, reach: this.reach(id, p.nh) })); }
    /* These paths tie on everything before the iBGP steps: weight, preference, length, origin and MED. */
    best(id) {
      const own = p => (p.ebgp ? ISP_ID : p.orig || this.R[p.from].rid), steps = [p => (p.ebgp ? 0 : 1), p => p.reach.metric, p => num(own(p)), p => p.list.length, p => (p.ebgp ? 0 : num(this.R[p.from].rid))];
      return this.paths(id).filter(p => p.reach).sort((a, b) => { for (const f of steps) if (f(a) !== f(b)) return f(a) - f(b); return 0; })[0] || null;
    }
    /* What router id wants to tell a peer. The reflector also sends a client its own route back, as IOS does. */
    offer(id, to) {
      const r = this.R[id], b = this.best(id), all = r.addpath ? this.paths(id).filter(p => p.reach) : b ? [b] : [];
      return all.filter(p => p.ebgp || (this.reflects(id) && (this.isClient(id, p.from) || this.isClient(id, to)) && !(p.from === to && !this.isClient(id, to)))).map(p => (p.ebgp
        ? { exit: p.exit, nh: r.nhs ? r.rid : p.nh, orig: null, list: [] } : { exit: p.exit, nh: p.nh, orig: p.orig || this.R[p.from].rid, list: [r.cluster, ...p.list] }));
    }
    advertise(id, wave) {
      const r = this.R[id];
      for (const to of this.peers(id)) {
        const was = r.out[to] || {}, now = {}; this.offer(id, to).forEach(p => (now[r.addpath ? p.exit : 0] = p)); r.out[to] = now;
        for (const k in now) if (JSON.stringify(now[k]) !== JSON.stringify(was[k])) this.queue.push({ from: id, to, k, path: now[k], wave, add: !!r.addpath });
        for (const k in was) if (!now[k]) this.queue.push({ from: id, to, k, path: null, wave, add: !!r.addpath });
      }
    }
    /* Delivers everything that is waiting. Each entry of the log is one message and what came of it. */
    run() {
      while (this.queue.length) {
        const m = this.queue.shift(), r = this.R[m.to]; if (!this.peers(m.from).includes(m.to)) continue;
        const why = !m.path ? null : m.path.orig === r.rid ? 'originator' : m.path.list.includes(r.cluster) && this.reflects(m.to) ? 'cluster' : null, had = r.in.has(m.from + m.k);
        if (m.path && !why) r.in.set(m.from + m.k, { ...m.path, from: m.from }); else r.in.delete(m.from + m.k);
        const e = { ...m, refused: why, had }; this.log.push(e); this.advertise(m.to, m.wave + 1); e.state = this.snap();
      }
      return this;
    }
    start() { for (const e of this.exits) if (!e.cut) this.learn(e); return this.run(); }
    learn(e) { this.R[e.at].in.set('ISP', { ebgp: true, from: 'ISP', nh: e.nh, exit: e.at, list: [], orig: null }); this.advertise(e.at, 1); }
    /* A session or a whole router fails while the network runs. */
    drop(a, b) {
      this.sessions.forEach(s => { if ((s.a === a && (!b || s.b === b)) || (s.b === a && (!b || s.a === b))) { s.cut = true; for (const [x, y] of [[s.a, s.b], [s.b, s.a]]) { for (const k of [...this.R[x].in.keys()]) if (this.R[x].in.get(k).from === y) this.R[x].in.delete(k); delete this.R[x].out[y]; } } });
      const n = this.log.length; Object.keys(this.R).forEach(id => this.advertise(id, 1)); const at = this.snap(); this.run(); return { from: n, state: at };
    }
    snap() { return Object.fromEntries(Object.keys(this.R).map(id => [id, { paths: this.paths(id), best: this.best(id) }])); }

    /* Hop by hop, as routers do it: each one looks up the prefix in its own table. */
    forward(from, max = 8) {
      const hops = [from]; let x = from;
      for (;;) {
        const b = this.R[x].bgp && this.best(x);
        if (!b) return { hops, end: 'drop', at: x };
        const via = b.reach.via === 'ISP' ? 'ISP' : this.igp[x].first[b.reach.via];
        hops.push(via); if (via === 'ISP') return { hops, end: 'out', at: hops[hops.length - 2] };
        if (hops.length > max) return { hops, end: 'loop', at: via }; x = via;
      }
    }
    /* show ip bgp 198.51.100.0, as IOS prints it. Now, or at the moment of a snapshot. */
    show(id, at, told) {
      const r = this.R[id]; if (!r.bgp) return ['% BGP not active'];
      const ps = at ? at[id].paths : this.paths(id), b = at ? at[id].best : this.best(id), i = b ? ps.findIndex(p => p.from === b.from && p.exit === b.exit) : -1; if (!ps.length) return ['% Network not in table'];
      const sent = told ?? Object.values(r.out).some(o => Object.keys(o).length);
      return [`BGP routing table entry for ${PREFIX}, version 2`, `Paths: (${ps.length} available, ${b ? `best #${i + 1}, table default` : 'no best path'})`, ...(sent ? ['  Advertised to update-groups:', '     1'] : ['  Not advertised to any peer']),
        ...ps.flatMap((p, k) => [`  ${ISP_AS}${!p.ebgp && this.isClient(id, p.from) ? ', (Received from a RR-client)' : ''}`,
          p.ebgp ? `    ${p.nh} from ${p.nh} (${ISP_ID})` : `    ${p.nh} (${p.reach ? `metric ${p.reach.metric}` : 'inaccessible'}) from ${this.R[p.from].rid} (${p.orig || this.R[p.from].rid})`,
          `      Origin IGP, metric 0, localpref 100, valid, ${p.ebgp ? 'external' : 'internal'}${k === i ? ', best' : ''}`, ...(p.orig ? [`      Originator: ${p.orig}, Cluster list: ${p.list.join(', ')}`] : [])])];
    }
  }
  const lo = n => '10.255.0.' + n, pairs = ids => ids.flatMap((a, i) => ids.slice(i + 1).map(b => ({ a, b })));

  /* ---- Figure 1: one route spreads. ---- */
  const FIVE = ['R1', 'R2', 'R3', 'R4', 'R5'], WIRES = [['R1', 'R2', 10], ['R1', 'R3', 10], ['R2', 'R4', 10], ['R3', 'R4', 20], ['R4', 'R5', 10]];
  const MESH = { partial: WIRES.map(([a, b]) => ({ a, b })), full: pairs(FIVE), rr: FIVE.filter(x => x !== 'R3').map(x => ({ a: x < 'R3' ? x : 'R3', b: x < 'R3' ? 'R3' : x })) };
  const NOT = { all: [], one: ['R5'], two: ['R1', 'R5'] };
  const sid = l => l.a + '-' + l.b;
  /* s: { mesh, nh: 'keep' | 'self' | 'igp', clients: 'all' | 'one' | 'two', core: 'bgp' | 'none', cut: [session], down: [link] } */
  function spread(s) {
    const isp = !s.down.includes('ISP-R1');
    const net = new Net({ routers: Object.fromEntries(FIVE.map((id, i) => [id, { rid: lo(i + 1), nhs: id === 'R1' && s.nh === 'self', extIgp: id === 'R1' && s.nh === 'igp', bgp: !(id === 'R4' && s.core === 'none') }])),
      links: WIRES.map(([a, b, cost]) => ({ a, b, cost, cut: s.down.includes(a + '-' + b) })), exits: [{ at: 'R1', nh: '192.0.2.1', me: '192.0.2.2', cut: !isp }],
      sessions: MESH[s.mesh].map(x => ({ ...x, cut: s.cut.includes(sid(x)), clients: s.mesh === 'rr' ? [x.a === 'R3' ? x.b : x.a].filter(c => !NOT[s.clients].includes(c)) : [] })) }).start();
    const empty = Object.fromEntries(FIVE.map(id => [id, { paths: [], best: null }])), ev = [], add = (note, msgs, state, o = {}) => ev.push({ note, msgs, state, view: 'sessions', ...o });
    /* The figure leaves out the copy that a reflector sends back to where it came from. Figure 2 has it. */
    const sent = net.log.filter(m => m.refused !== 'originator'), w1 = sent.filter(m => m.wave === 1), w2 = sent.filter(m => m.wave > 1), final = net.snap(), first = { ...empty, R1: final.R1 }, NH = s.nh === 'self' ? lo(1) : '192.0.2.1';
    if (!isp) { add('The link to the ISP is down, so no route comes in. There is nothing to spread. Click the link again to restore it.', [], empty); return { net, ev, s }; }
    add(`The ISP announces ${PREFIX} to R1 over eBGP. The next hop is the ISP’s end of the link, 192.0.2.1.`, [{ from: 'ISP', to: 'R1', ext: true }], first);
    const after = { ...first }; w1.forEach(m => (after[m.to] = { paths: final[m.to].paths.filter(p => p.from === 'R1'), best: final[m.to].best && final[m.to].best.from === 'R1' ? final[m.to].best : null }));
    add(w1.length ? `R1 learned the route outside the AS, so it tells ${w1.length > 1 ? `every iBGP peer: ${and(w1.map(m => m.to))}` : `its only iBGP peer, ${w1[0].to}`}. ${s.nh === 'self' ? `It puts its own loopback, ${NH}, in as the next hop.` : `It leaves the next hop at ${NH}, which is the default inside an AS.`}` : 'R1 has no iBGP peer that is up, so the route stays on R1.', w1, after);
    const none = FIVE.filter(x => !final[x].paths.length && net.R[x].bgp), non = s.mesh === 'rr' ? NOT[s.clients].filter(x => net.peers('R3').includes(x)) : [];
    const deaf = none.filter(x => !non.includes(x)), lost = s.mesh === 'rr' && deaf.length ? ` ${and(deaf)} ${deaf.length === 1 ? 'has' : 'have'} no working session to R3 and ${deaf.length === 1 ? 'hears' : 'hear'} nothing.` : '';
    if (s.mesh === 'rr' && final.R3.best) add(w2.length ? `R3 is a route reflector, so it may pass an iBGP route on. ${net.isClient('R3', 'R1') ? `R1 is its client, and a client’s route goes to every iBGP peer: ${and(w2.map(m => m.to))}.${non.length ? ` Even ${and(non)}, which isn’t a client, gets it.` : ''}` : `R1 isn’t its client, so the route goes to clients only: ${and(w2.map(m => m.to))}. ${none.includes('R5') && non.includes('R5') ? 'R5 isn’t one either and gets nothing.' : ''}`}${lost}` : 'R3 is a route reflector, but it has nobody to pass the route to.', w2, final);
    else if (s.mesh === 'rr' && final.R3.paths.length) add(`R3 is the reflector, but it has no route to the next hop ${NH}. A path with an unreachable next hop can’t be the best path, and BGP passes on only its best path. So ${and(none)} ${none.length === 1 ? 'hears' : 'hear'} nothing.`, [], final);
    else if (s.mesh === 'rr') add('R3, the reflector, never got the route, so nobody else does.', [], final);
    else add(none.length ? `${and(w1.map(m => m.to)) || 'Nobody'} learned the route from an iBGP peer, so the rule says: don’t pass it to another iBGP peer. ${and(none)} ${none.length === 1 ? 'hears' : 'hear'} nothing${s.mesh === 'full' ? `, because ${none.length === 1 ? 'its session' : 'their sessions'} to R1 ${none.length === 1 ? 'is' : 'are'} down` : ''}.` : 'A route from an iBGP peer isn’t passed to other iBGP peers. In a full mesh nobody has to, because R1 told everyone itself.', [], final);
    const held = FIVE.slice(1).filter(x => final[x].paths.length), good = held.filter(x => final[x].best), bad = held.filter(x => !final[x].best);
    add(!held.length ? 'No other router has the route.' : bad.length ? `Now each router looks up the next hop. ${NH} is on the link to the ISP, and OSPF doesn’t carry that network. ${and(bad)} ${bad.length === 1 ? 'has' : 'have'} the route and can’t use it.` : `Now each router looks up the next hop, ${NH}. OSPF has a route to it${s.nh === 'igp' ? ', because R1 now announces the outside link' : ''}, so ${and(good)} can use the route.`, [], final);
    const cutLinks = s.down.filter(x => x !== 'ISP-R1');
    FIVE.slice(1).forEach((x, i) => {
      const f = net.forward(x), way = f.hops.join(' → '), lead = i ? '' : `Now the packets, on the real links.${cutLinks.length ? ` ${and(cutLinks.map(l => l.replace('-', '–')))} ${cutLinks.length > 1 ? 'are' : 'is'} down. An iBGP session lives on as long as OSPF finds another way.` : ''} `;
      const own = !net.R[x].bgp ? `${x} doesn’t run BGP and has no route to ${TARGET}. It drops the packet of its own host.` : final[x].paths.length ? `${x} has the route but no way to its next hop. It drops the packet.` : `${x} never heard of the route and drops the packet.`;
      add(lead + (f.end === 'out' ? `A host behind ${x} sends a packet to ${TARGET}. It gets out: ${way}.` : f.at === x ? own : `${x} has a perfect route and sends the packet toward R1. ${f.at} is on the way and ${net.R[f.at].bgp ? 'has no usable route' : 'doesn’t run BGP'}, so ${f.at} drops it: ${way}, lost.`), [], final, { view: 'links', pkt: { from: x, ...f, n: i + 1 } });
    });
    return { net, ev, s };
  }

  /* ---- Figure 2: two reflectors, two clients, and what they refuse. ---- */
  const NAME = { [lo(1)]: 'RR1', [lo(2)]: 'RR2', [lo(11)]: 'C1', [lo(12)]: 'C2', [lo(100)]: 'the shared ID' };
  /* s: { id: 'same' | 'own', fault: 'none' | 'one' | 'two' | 'dead' } */
  function redundant(s) {
    const id = n => (s.id === 'same' ? lo(100) : lo(n)), rr = (a, b) => ({ a, b, clients: [a, b].filter(x => x[0] === 'C') });
    const net = new Net({ routers: { C1: { rid: lo(11), nhs: true }, RR1: { rid: lo(1), cluster: id(1) }, RR2: { rid: lo(2), cluster: id(2) }, C2: { rid: lo(12) } },
      links: [{ a: 'C1', b: 'RR1', cost: 10 }, { a: 'C1', b: 'RR2', cost: 10 }, { a: 'RR1', b: 'RR2', cost: 10 }, { a: 'RR1', b: 'C2', cost: 10 }, { a: 'RR2', b: 'C2', cost: 10 }],
      exits: [{ at: 'C1', nh: '192.0.2.1', me: '192.0.2.2' }], sessions: [rr('C1', 'RR1'), rr('C1', 'RR2'), rr('RR1', 'RR2'), rr('RR1', 'C2'), rr('RR2', 'C2')] });
    const ev = [], list = p => p.list.map(x => NAME[x]).join(', '), refused = [];
    const word = b => (!b ? 'none' : b.ebgp ? 'via ISP' : 'via ' + b.from);
    const push = (o, state) => ev.push({ ...o, snap: state, show: Object.fromEntries(Object.keys(net.R).map(x => [x, dead === x ? ['(powered off)'] : net.show(x)])), refused: refused.slice(), state: Object.fromEntries(Object.keys(net.R).map(x => [x, dead === x ? 'off' : word(state[x].best)])) });
    let dead = null, seen = {};
    const tell = m => {
      const p = m.path, to = m.to, from = m.from, L = p && list(p), n = net.R[to], b = m.state[to].best; let note;
      if (!p) note = `${from} withdraws the route from ${to}. ${m.had ? `${to} ${b ? `goes on with the path from ${b.from}` : 'has no other path, so the route is gone'}.` : `${to} had refused that copy, so nothing changes.`}`;
      else if (from === 'C1') note = seen.c1 ? `C1 sends the same route to its second reflector, ${to}.` : `C1 has an outside route to ${PREFIX}. It tells its first reflector, ${to}. No reflector has touched the route, so it has no originator and no cluster list yet.`;
      else if (m.refused === 'originator') note = seen.orig ? `${from} also sends C1 its own route. C1 refuses it by the same rule.` : `${from} sends a copy back to C1 as well, because C1 is one of its clients. C1 finds its own router ID as the originator and refuses it. That is the first loop rule.`;
      else if (m.refused === 'cluster') note = seen.clus ? `${from}’s copy to ${to} is refused in the same way.` : `${from} tells the other reflector, ${to}. ${to} finds its own cluster ID, ${n.cluster}, in the cluster list and refuses the copy. That is the second loop rule. ${to} keeps nothing of it.`;
      else if (to === 'C2' && p.list.length > 1) note = `${from} reflects its new path to C2, now with two IDs in the cluster list: ${L}. ${b.from === from ? 'C2 has only this one.' : `C2 prefers ${b.from}’s copy, because its list is shorter.`}`;
      else if (to === 'C2') note = seen.c2 ? `${from} reflects its copy to C2. C2 now has the route twice. All else is equal, so the lower peer address wins, and that is ${b.from}.` : `${from} reflects the route to C2. It adds C1 as the originator and ${s.id === 'same' ? `the shared cluster ID, ${n.cluster === lo(100) ? n.cluster : lo(100)},` : 'its own cluster ID'} to the cluster list. The next hop stays C1.`;
      else note = seen.rr ? `${from} tells ${to} in the same way, and ${to} keeps that copy as a spare.` : `${from} tells the other reflector, ${to}. ${to}’s own cluster ID isn’t in the list, so it accepts the copy. It prefers the path straight from C1, with an empty list, and keeps this one as a spare.`;
      seen[from === 'C1' ? 'c1' : m.refused === 'originator' ? 'orig' : m.refused === 'cluster' ? 'clus' : to === 'C2' ? 'c2' : 'rr'] = true;
      if (m.refused) refused.unshift({ from, to, rule: m.refused });
      push({ from, to, pkt: m, drop: !!m.refused, label: !p ? 'Withdraw' : p.list.length ? `Route [${p.list.map(x => (x === lo(100) ? '.100' : NAME[x])).join(', ')}]` : 'Route', short: !p ? 'Withdraw' : p.list.length ? `[${p.list.map(x => (x === lo(100) ? '.100' : NAME[x])).join(' ')}]` : 'Route', note }, m.state);
    };
    /* Every message is printed with the tables at its own moment, so run them one at a time. */
    const pump = () => { while (net.queue.length) { const rest = net.queue.splice(1), n = net.log.length; const had = net.queue[0]; net.queue = [had]; const m = one(net, rest); if (net.log.length > n) tell(m); } };
    net.learn(net.exits[0]); pump(); const steady = ev.length;
    const lose = (a, b, note) => { const q = net.advertise; net.advertise = () => {}; net.drop(a, b); net.advertise = q; push({ cut: true, note: note(net.snap()) }, net.snap()); Object.keys(net.R).forEach(x => net.advertise(x, 1)); pump(); };
    if (s.fault === 'one' || s.fault === 'two') lose('C1', 'RR2', st => `The session between C1 and RR2 fails. Think of a filter or a wrong password, not a broken link. RR2 loses its path from C1${st.RR2.best ? ', but it has the spare from RR1 and uses it at once.' : '. It refused RR1’s copy, so it has no route at all.'}`);
    if (s.fault === 'two') lose('RR1', 'C2', st => `The session between RR1 and C2 fails, too. ${st.C2.best ? 'C2 still has the path that went through both reflectors, and uses it.' : 'RR1 has the route and C2 has a working session to RR2, but the two reflectors don’t accept each other’s routes. C2 has lost the network.'}`);
    if (s.fault === 'dead') { dead = 'RR1'; lose('RR1', null, st => `RR1 loses power. C2 drops RR1’s copy and uses the one from ${st.C2.best.from}. This is what the second reflector is for, and it works with either choice of cluster ID.`); }
    const c = net.best('C2'), r = net.best('RR2');
    push({ note: s.fault === 'none' ? `Done. ${s.id === 'same' ? 'Each reflector has one path, straight from C1. The shared ID saves memory, and it makes the reflectors deaf to each other.' : 'Each reflector has two paths, one from C1 and one from the other reflector. That costs memory and is worth it. Now break something.'}`
      : s.fault === 'one' ? (r ? 'C2 has the route from both reflectors, and RR2 still has a route for its own traffic. The traffic never felt the fault.' : 'C2 lives on RR1’s copy alone, and RR2 can’t forward traffic to this network. One more fault takes C2 down.')
      : s.fault === 'two' ? (c ? 'Each client still has one reflector, and the reflectors pass the route between them. Everything works.' : 'Every router is up and connected, and each client has a reflector. Still, C2 can’t reach the network. Two different faults and a shared cluster ID did that.') : 'One reflector is enough for every client, as long as each client has a session to both.' }, net.snap());
    return { net, ev, steady, s };
  }
  /* Delivers just the first waiting message and leaves the rest in line. */
  function one(net, rest) { const m = net.queue.shift(); net.queue = [m]; const adv = net.advertise.bind(net), later = []; net.advertise = id => later.push(id); net.run(); net.advertise = Net.prototype.advertise; const e = net.log[net.log.length - 1]; net.queue = rest; later.forEach(id => net.advertise(id, m.wave + 1)); return e; }

  /* ---- Figure 3: whose nearest exit? ---- */
  const CHAIN = [['W', 'A', 10], ['A', 'B', 10], ['B', 'E', 10], ['W', 'RR', 10]], USED = { full: ['W', 'E', 'A', 'B'], one: ['W', 'E', 'A', 'B', 'RR'], add: ['W', 'E', 'A', 'B', 'RR'], cross: ['W', 'E', 'A', 'B'], near: ['W', 'E', 'A', 'B'] };
  const c = (a, b, ...clients) => ({ a, b, clients });
  const DESIGN = { full: pairs(['W', 'E', 'A', 'B']), one: ['W', 'E', 'A', 'B'].map(x => c('RR', x, x)), add: ['W', 'E', 'A', 'B'].map(x => c('RR', x, x)), cross: [c('W', 'E'), c('W', 'B', 'B'), c('E', 'A', 'A')], near: [c('W', 'E'), c('W', 'A', 'A'), c('E', 'B', 'B')] };
  const RID = { W: lo(1), E: lo(2), A: lo(3), B: lo(4), RR: lo(9) };
  /* s: { design, down: [link] } */
  function exits(s) {
    const net = new Net({ routers: Object.fromEntries(Object.keys(RID).map(id => [id, { rid: RID[id], nhs: id === 'W' || id === 'E', bgp: USED[s.design].includes(id), addpath: id === 'RR' && s.design === 'add' }])),
      links: CHAIN.map(([a, b, cost]) => ({ a, b, cost, cut: s.down.includes(a + '-' + b) })), exits: [{ at: 'W', nh: '192.0.2.1', me: '192.0.2.2', cut: s.down.includes('ISP-W') }, { at: 'E', nh: '192.0.2.5', me: '192.0.2.6', cut: s.down.includes('ISP-E') }],
      sessions: DESIGN[s.design].map(x => ({ ...x })) }).start();
    const final = net.snap(), ev = [], empty = Object.fromEntries(Object.keys(RID).map(id => [id, { paths: [], best: null }])), ways = net.exits.filter(e => !e.cut).map(e => e.at);
    const near = x => ways.filter(w => net.igp[x].d[w] !== undefined).sort((a, b) => net.igp[x].d[a] - net.igp[x].d[b])[0];
    let st = { ...empty }; ways.forEach(x => (st[x] = { paths: final[x].paths.filter(p => p.ebgp), best: final[x].best }));
    const add = (note, msgs, state, o = {}) => ev.push({ note, msgs, state, ...o });
    if (!ways.length) { add('Both links to the ISP are down, so there is no route to spread.', [], empty); return { net, ev, s, near, ways }; }
    add(ways.length === 2 ? 'W in the west and E in the east each learn 198.51.100.0/24 from the ISP. The two paths are equally good, so every router should use the exit that is nearest to it.' : `Only ${ways[0]} still learns 198.51.100.0/24 from the ISP. Everyone has to go there.`, ways.map(x => ({ from: 'ISP', to: x, ext: true })), st);
    const route = (a, b) => { const out = [a]; while (out[out.length - 1] !== b) out.push(net.igp[out[out.length - 1]].first[b]); return out; };
    const groups = []; net.log.filter(m => m.refused !== 'originator').forEach(m => { const g = groups.find(g => g.from === m.from && g.wave === m.wave); g ? g.msgs.push(m) : groups.push({ from: m.from, wave: m.wave, msgs: [m] }); });
    const dead = net.sessions.filter(x => !net.up(x));
    if (dead.length && s.down.some(x => !x.startsWith('ISP'))) add(`${and(s.down.filter(x => !x.startsWith('ISP')).map(x => x.replace('-', '–')))} is cut, and there is no way around it. So these iBGP sessions are down, too: ${and(dead.map(x => x.a + '–' + x.b))}.`, [], st);
    for (const g of groups) {
      const to = [...new Set(g.msgs.map(m => m.to))], own = g.msgs.every(m => m.path && !m.path.list.length), out = [...new Set(g.msgs.map(m => m.path?.exit))].filter(Boolean); st = { ...g.msgs[g.msgs.length - 1].state }; const cl = to.filter(x => net.isClient(g.from, x)), pl = to.filter(x => !cl.includes(x));
      add(own ? `${g.from} announces its own exit to ${and(to)}${g.from !== 'RR' && cl.length ? `. ${and(cl)} is its client${pl.length ? `, and ${and(pl)} is the other reflector` : ''}` : ''}.`
        : out.length > 1 ? `RR sends every path it has, not just the best one. Each client gets both exits and can choose for itself.`
        : g.from === 'RR' ? (ways.length === 2 && g.msgs.length && final.RR.paths.length === 2 ? `RR is next to W, so W is the nearest exit for RR. It reflects only that best path, to ${and(to)}. The path through ${out[0] === 'W' ? 'E' : 'W'} stays inside RR.` : `RR reflects its best path, out through ${out[0]}, to ${and(to)}.`)
        : `${g.from} has no exit of its own, so it reflects the path through ${out[0]} to ${and(to)}.`, g.msgs.map(m => ({ ...m, i: net.log.indexOf(m), way: route(m.from, m.to) })), st);
    }
    const use = x => final[x].best && final[x].best.exit, say = x => (!use(x) ? `${x} has no route${near(x) ? `, although it can reach ${near(x)}` : ''}.` : use(x) === near(x) ? `${x} uses ${use(x)}, ${ways.length > 1 ? 'its nearest' : 'the only'} exit.` : `${x} uses ${use(x)}, although ${near(x)} is nearer. ${final[x].paths.length === 1 ? `Nobody told ${x} about ${near(x)}.` : ''}`);
    add(`${say('A')} ${say('B')}`.trim(), [], final);
    for (const x of ['A', 'B']) {
      const f = net.forward(x), way = f.hops.join(' → '), last = f.at;
      add(f.end === 'loop' ? (x === 'A' ? `A sends a packet toward ${use('A')}, and the way there is through B. But B sends everything to ${use('B')}, through A. The packet goes back and forth until its TTL runs out.` : 'B’s packet meets the same fate from the other side. Nothing will repair this, because every router is doing exactly what it was told.')
        : f.end === 'drop' ? `${last} has no route, so ${x}’s packet is dropped${last === x ? ' at once' : ` at ${last}`}.` : use(x) === near(x) ? `${x}’s packet leaves by the ${ways.length > 1 ? 'nearest' : 'only'} exit: ${way}.` : `${x}’s packet crosses the whole network: ${way}. It arrives, so nobody complains, but it is slower and fills links that it never needed.`, [], final, { pkt: { from: x, ...f, n: x === 'A' ? 1 : 2 } });
    }
    return { net, ev, s, near, use, ways };
  }

  const api = { PREFIX, TARGET, AS, ISP_AS, ISP_ID, Net, FIVE, WIRES, MESH, NOT, spread, redundant, NAME, exits, CHAIN, DESIGN, USED, RID, sid, num, and, lo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Ibgp = api;
})(typeof self !== 'undefined' ? self : this);
