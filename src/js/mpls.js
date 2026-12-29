/* Label switching in a small provider core, hop by hop, and LDP coming up on one link. No drawing code.
   A net is { links: { id: { up, cost } }, maps: { 'P1<P2': true } (P1 holds P2's labels), exp (explicit null), prop (TTL copied), mtu }. */
(function (root) {
  const N = { PE1: 1, P1: 2, P2: 3, PE2: 4, P3: 5 }, RS = Object.keys(N), LO = Object.fromEntries(RS.map(r => [r, '10.255.0.' + N[r]]));
  const ENDS = { 'PE1-P1': ['PE1', 'P1'], 'P1-P2': ['P1', 'P2'], 'P2-PE2': ['P2', 'PE2'], 'P1-P3': ['P1', 'P3'], 'P3-P2': ['P3', 'P2'] };
  const PORT = { PE1: { A: 'Gi0/0', P1: 'Gi0/1' }, P1: { PE1: 'Gi0/0', P2: 'Gi0/1', P3: 'Gi0/2' }, P2: { PE2: 'Gi0/0', P1: 'Gi0/1', P3: 'Gi0/2' }, PE2: { B: 'Gi0/0', P2: 'Gi0/1' }, P3: { P1: 'Gi0/1', P2: 'Gi0/2' } };
  const HOST = { A: '192.0.2.10', B: '198.51.100.10' }, SITE = { A: 'PE1', B: 'PE2' }, MAXCOST = 65535;
  const linkOf = (a, b) => (ENDS[a + '-' + b] ? a + '-' + b : b + '-' + a);
  const seg = (a, b) => [N[a], N[b]].sort().join('');
  /* The address of x on its link to y. */
  const addr = (x, y) => (HOST[y] ? (y === 'A' ? '192.0.2.1' : '198.51.100.1') : HOST[x] ? HOST[x] : `10.0.${seg(x, y)}.${N[x]}`);
  const near = (net, r) => Object.entries(ENDS).filter(([id, e]) => e.includes(r) && net.links[id]?.up).map(([id, e]) => ({ to: e[0] === r ? e[1] : e[0], cost: net.links[id].cost }));

  function next(net, from, dest) {
    if (from === dest) return null;
    const best = { [from]: { c: 0, via: null } }, done = new Set();
    for (;;) {
      const r = Object.keys(best).filter(x => !done.has(x)).sort((a, b) => best[a].c - best[b].c)[0]; if (!r) return null;
      if (r === dest) return { nh: best[r].via, cost: best[r].c + 1 };
      done.add(r); for (const { to, cost } of near(net, r)) { const c = best[r].c + cost; if (!best[to] || c < best[to].c) best[to] = { c, via: best[r].via || to }; }
    }
  }
  /* Each router numbers from its own hundred: 304 is P2's label for PE2. A router asks for its own loopback with a null label. */
  const label = (net, owner, dest) => (owner === dest ? (net.exp ? 0 : 3) : 100 * N[owner] + N[dest]);
  const lib = (net, r, dest) => RS.filter(x => net.maps[`${r}<${x}`]).map(x => ({ from: x, label: label(net, x, dest) }));
  /* What r does with traffic for dest: out is a number, 'pop', or 'none' when the next hop sent no label. */
  function entry(net, r, dest) {
    const n = next(net, r, dest); if (!n) return null;
    const l = net.maps[`${r}<${n.nh}`] ? label(net, n.nh, dest) : null;
    return { local: label(net, r, dest), nh: n.nh, cost: n.cost, out: l === null ? 'none' : l === 3 ? 'pop' : l };
  }
  /* The core knows loopbacks only. The PEs also know the customers, with the far PE's loopback as BGP next hop. */
  function lookup(r, dst) {
    const lo = RS.find(x => LO[x] === dst); if (lo) return { dest: lo };
    const h = Object.keys(HOST).find(x => HOST[x] === dst); if (!h || !['PE1', 'PE2'].includes(r)) return null;
    return SITE[h] === r ? { host: h } : { dest: SITE[h], bgp: true };
  }
  const copy = p => ({ ...p, labels: p.labels.map(l => ({ ...l })) });
  /* pkt = { kind, src, dst, ttl, size, labels: [{ label, ttl }] }. Returns { hops: [{ from, to, pkt, op }], at, end } where end is delivered, ttl, noroute or toobig. */
  function forward(net, start, at, from = null) {
    const hops = []; let r = at, p = copy(start), came = from;
    for (let guard = 0; guard < 40; guard++) {
      const stop = (end, x = {}) => ({ hops, at: r, end, got: copy(p), came, ...x });
      if (HOST[r]) { if (came) return stop('delivered'); hops.push({ from: r, to: SITE[r], pkt: copy(p), op: 'send' }); came = r; r = SITE[r]; continue; }
      const own = !came, top = p.labels[0], q = copy(p); let op = 'ip', out;
      if (top && top.label) {
        if (top.ttl <= 1) return stop('ttl');
        const dest = RS.find(x => N[x] === top.label % 100), e = entry(net, r, dest); if (!e) return stop('noroute');
        out = e.nh;
        if (typeof e.out === 'number') { q.labels = [{ label: e.out, ttl: top.ttl - 1 }]; op = 'swap'; }
        else { q.labels = []; q.ttl = Math.min(p.ttl, top.ttl - 1); op = e.out === 'pop' ? 'pop' : 'bare'; }
      } else {
        if (top) { q.labels = []; q.ttl = Math.min(p.ttl, top.ttl); op = 'null'; }
        if (Object.values(LO).includes(p.dst) && LO[r] === p.dst) return stop('delivered');
        if (!own) { if (q.ttl <= 1) return stop('ttl'); q.ttl--; }
        const f = lookup(r, p.dst); if (!f) return stop('noroute');
        if (f.host) out = f.host;
        else {
          const e = entry(net, r, f.dest); if (!e) return stop('noroute'); out = e.nh;
          if (typeof e.out === 'number') { q.labels = [{ label: e.out, ttl: net.prop ? q.ttl : 255 }]; op = 'push'; }
          if (q.size + 4 * q.labels.length > net.mtu) return stop('toobig', { fits: net.mtu - 4 * q.labels.length });
        }
      }
      hops.push({ from: r, to: out, pkt: q, op }); p = copy(q); came = r; r = out;
    }
    return { hops, at: r, end: 'loop', got: p, came };
  }
  /* The ICMP error for a packet that died. An expired packet's error leaves along the label path it was on, because the core has no route back. */
  function error(net, f) {
    const g = f.got, top = g.labels[0], e = { kind: { ttl: 'exceeded', toobig: 'frag', noroute: 'noroute', delivered: 'port' }[f.end], src: HOST[f.at] || addr(f.at, f.came), dst: g.src, ttl: HOST[f.at] ? 64 : 255, labels: [], size: f.end === 'ttl' && top ? 168 : 56 + (f.end === 'delivered' ? 32 : 0), quote: g, fits: f.fits };
    if (f.end === 'ttl' && top && top.label) {
      const w = entry(net, f.at, RS.find(x => N[x] === top.label % 100)); if (!w) return null;
      e.labels = typeof w.out === 'number' ? [{ label: w.out, ttl: 255 }] : [];
      const rest = forward(net, e, w.nh, f.at); return { ...rest, hops: [{ from: f.at, to: w.nh, pkt: copy(e), op: 'error' }, ...rest.hops] };
    }
    const r = forward(net, e, f.at); return r.hops.length ? r : null;
  }

  const full = (o = {}) => { const net = { links: {}, maps: {}, exp: false, prop: true, mtu: 1500, ...o }; for (const id in ENDS) { net.links[id] = { up: true, cost: 10 }; const [a, b] = ENDS[id]; net.maps[`${a}<${b}`] = net.maps[`${b}<${a}`] = true; } return net; };
  const ping = (seq, size = 84, back) => ({ kind: back ? 'reply' : 'ping', seq, src: back ? HOST.B : HOST.A, dst: back ? HOST.A : HOST.B, ttl: 64, size, labels: [] });

  /* ---- Figure 1: one packet, or a traceroute ---- */
  /* s = { send: ping | big | trace, last: imp | exp, ttl: copy | hide, mtu: 1500 | 1512 }. Returns steps of { hops, note, at }. */
  function trip(s) {
    const net = full({ exp: s.last === 'exp', prop: s.ttl === 'copy', mtu: +s.mtu }); delete net.links['P1-P3']; delete net.links['P3-P2'];
    for (const k in net.maps) if (k.includes('P3')) delete net.maps[k];
    const steps = [], rows = [], add = (hops, note, x = {}) => steps.push({ hops, note, rows: rows.length, ...x });
    const walk = (p, brief) => {
      const f = forward(net, p, 'A');
      if (brief) { add(f.hops, brief); return f; }
      for (const h of f.hops) {
        const l = h.pkt.labels[0], big = p.size > 1000, was = steps.length && steps[steps.length - 1].hops[0].pkt.labels[0];
        add([h], {
          send: () => `A sends ${big ? 'a 1500-byte ping that may not be fragmented' : 'a ping'} to B at ${HOST.B}. It is an ordinary packet with a TTL of 64.`,
          push: () => `PE1 looks up B once. The route comes from BGP and its next hop is PE2’s loopback, ${LO.PE2}. P1 asked for label ${l.label} for that address, so PE1 pushes ${l.label}. ${net.prop ? `The label’s TTL is a copy of the packet’s, ${l.ttl}.` : 'The label’s TTL starts at 255 and says nothing about the packet’s own.'}${big ? ` With the label it is ${h.pkt.size + 4} bytes, which fits.` : ''}`,
          swap: () => (l.label ? `P1 reads only the label. ${was.label} is P1’s own number for “to PE2”. It swaps it for ${l.label}, the number P2 asked for. P1 has no route to B and doesn’t need one.` : `PE2 advertised explicit null, so P2 swaps ${was.label} for label 0. The label header stays on for the last hop, and with it the packet’s QoS class.`),
          pop: () => `PE2 advertised implicit null, which means “send it to me without a label”. So P2 pops ${was.label}, one hop early. ${net.prop ? `The label’s TTL, now ${h.pkt.ttl}, goes back into the packet.` : `The packet’s own TTL is still ${h.pkt.ttl}, as if the core had no routers.`}`,
          ip: () => 'PE2 receives a plain IP packet. It looks up B, finds the interface and sends the packet on. One lookup is enough, because P2 has already removed the label.',
          null: () => 'Label 0 means “remove me and look below”. PE2 can still read the class in the label, then removes it, looks up B and sends the packet on.' }[h.op]());
      }
      return f;
    };
    const names = f => f.hops.map(h => h.pkt.labels[0]?.label).filter(x => x !== undefined);
    if (s.send === 'trace') {
      for (let n = 1; n <= 8; n++) {
        const f = forward(net, { kind: 'probe', seq: n, src: HOST.A, dst: HOST.B, ttl: n, size: 60, labels: [] }, 'A'), e = error(net, f), l = f.got.labels[0], hid = !net.prop, turned = e.hops.some(h => h.to === 'PE2') && f.at !== 'PE2' && f.at !== 'B';
        const seen = rows.length, first = turned && !rows.some(r => r.turned);
        add(f.hops, f.at === 'B' ? `Probe ${n} reaches B. Nothing listens on its port.` : f.at === 'PE1' ? 'Traceroute sends packets that are meant to die. Probe 1 has a TTL of 1, so PE1 drops it.'
          : f.at === 'PE2' ? (hid ? `Probe ${n} has one TTL left when PE1 puts it under a label with a TTL of 255. No router in the core touches the packet’s own TTL, so it dies at PE2.` : `Probe ${n} gets to PE2 and dies there.`)
            : first ? `Probe ${n} has one TTL left at PE1, and PE1 copies it into the label. So the label expires at ${f.at}, although ${f.at} never looks at the packet.` : `Probe ${n} dies one router later, at ${f.at}.`);
        rows.push({ n, who: f.at, src: e.hops[0].pkt.src, label: l && l.label !== undefined ? l.label : null, links: f.hops.length + e.hops.length, turned });
        add(e.hops, f.at === 'B' ? `B answers “port unreachable”, and the trace is complete${hid ? '. A sees three hops. P1 and P2 are missing' : ''}.` : f.at === 'PE1' ? 'PE1 answers “time exceeded”. A now knows the first router.'
          : first ? `${f.at} can’t answer A directly, because it has no route to A. It sends the error on along the label path. PE2 turns it around.` : turned ? `${f.at}’s error also goes on to PE2 first, and then all the way back.` : hid ? 'PE2 knows A’s network and answers.' : 'PE2 knows A’s network, so it can answer directly.', { row: seen });
        if (f.at === 'B') break;
      }
    } else {
      let size = s.send === 'big' ? 1500 : 84, f = forward(net, ping(1, size), 'A');
      if (f.end === 'toobig') {
        add(f.hops, `A sends a 1500-byte ping to B that may not be fragmented. A label makes it 1504 bytes, and PE1’s core link takes 1500. PE1 drops it.`, { dead: { at: 'PE1', to: 'P1' } });
        add(error(net, f).hops, `PE1 tells A what would fit: ${f.fits} bytes. If a firewall drops this message, A never finds out, and large transfers hang while small pings work.`);
        size = f.fits; f = walk(ping(2, size), `A tries again with ${size} bytes. With its label the packet is exactly 1500 bytes long, and it gets through.`);
      } else f = walk(ping(1, size));
      const back = forward(net, ping(f.got.seq, size, true), 'B'), ls = names(back);
      add(back.hops, `B answers. The reply takes a separate label switched path, built for PE1’s loopback, with labels ${ls[0]} and ${ls[1]}${ls[2] === 0 ? ', then 0' : ''}. Each direction can fail alone.`);
    }
    return { net, steps, rows };
  }

  /* ---- Figure 2: the link between P1 and P2 comes back ---- */
  /* s = { fault: none | off | pw, sync: off | on, detour: up | down }. follow is only for the drawing. */
  function recover(s) {
    const L = 'P1-P2', steps = [], sync = s.sync === 'on', det = s.detour === 'up';
    const make = (up, max, a, b) => { const net = full(); net.links[L] = { up, cost: max ? MAXCOST : 10 }; net.maps['P1<P2'] = a; net.maps['P2<P1'] = b; if (!det) { net.links['P1-P3'].up = net.links['P3-P2'].up = false; for (const k in net.maps) if (k.includes('P3')) net.maps[k] = false; } return net; };
    const probe = (net, who) => (who === 'lo' ? forward(net, { kind: 'ping', src: LO.PE1, dst: LO.PE2, ttl: 255, size: 100, labels: [] }, 'PE1') : forward(net, ping(1, 84, who === 'back'), who === 'back' ? 'B' : 'A'));
    const way = (net, from, to) => forward(net, { kind: 'tcp', src: LO[from], dst: LO[to], ttl: 255, size: 40, labels: [] }, from).hops;
    let net = make(false, false, false, false), hello = [], tcp = 'none';
    const add = (note, msgs = [], x = {}) => {
      const st = { note, net, hello: [...hello], tcp, msgs: msgs.map(m => ({ ...m, hops: m.type === 'hello' ? [{ from: m.from, to: m.to }] : way(net, m.from, m.to) })), out: probe(net, 'out'), back: probe(net, 'back'), lo: probe(net, 'lo'), max: net.links[L].cost === MAXCOST, ...x };
      steps.push(st); return st;
    };
    const m = (type, from, x = {}) => ({ type, from, to: from === 'P1' ? 'P2' : 'P1', ...x });
    add(det ? 'The link between P1 and P2 is down. Traffic takes the detour through P3. Every router on it has a label for PE2’s loopback, so all is well.' : 'The link between P1 and P2 is down, and there is no detour. PE1 has no route to PE2’s loopback, so the BGP route to B can’t be used.');
    net = make(true, sync, false, false);
    const lost = !sync || !det;
    add(sync ? `The link returns and OSPF is Full on it. LDP isn’t ready, so P1 and P2 give the link the highest cost, ${MAXCOST}. ${det ? 'Traffic stays on the detour, where the labels are.' : 'But without a detour, OSPF uses even this link. P1 has no label from P2, sends plain IP, and P2 drops it.'}`
      : `The link returns. OSPF is Full in moments, and P1 ${det ? 'moves traffic to it because it is cheaper' : 'uses it at once'}. But P2 hasn’t sent P1 a label yet. P1 removes the old label, finds no new one, and sends plain IP. P2 has no route to B and drops it.`);
    const via = det && sync ? ' Their packets take the detour too, because OSPF still prefers it.' : '';
    if (s.fault === 'off') {
      hello = ['P1'];
      add('P1 multicasts an LDP Hello on the link. LDP was never turned on for P2’s interface, so nobody answers. The physical link and OSPF look perfect.', [m('hello', 'P1', { lost: true })]);
      add(lost ? 'This doesn’t mend itself. A and B stay cut off, while a ping between the PE loopbacks works, because every router has an OSPF route to them.' : `This doesn’t mend itself, but no customer notices. The link stays at cost ${MAXCOST}, unused, until someone sees why.`, [m('hello', 'P1', { lost: true, again: 1 })]);
    } else {
      hello = ['P1', 'P2'];
      add('P1 and P2 multicast LDP Hellos on the link. Each Hello names the address to use for the session, the router’s loopback.', [m('hello', 'P1'), m('hello', 'P2')]);
      if (s.fault === 'pw') {
        add(`P2 has the higher address, so P2 opens the TCP session. P1 requires a password for this neighbor and P2 has none. P1 drops the SYN and logs an authentication error.${via}`, [m('syn', 'P2', { lost: true })]);
        add(lost ? 'P2 keeps trying. The Hellos are fine, OSPF is Full and the PE loopbacks answer pings. Still, A and B stay cut off.' : 'P2 keeps trying, and no customer notices. Discovery lists the neighbor, but there is no session, so OSPF keeps the link at its highest cost.', [m('syn', 'P2', { lost: true, again: 1 })]);
      } else {
        tcp = 'TCP'; add(`P2 has the higher address, so P2 opens the TCP session to port 646 on P1.${via}`, [m('syn', 'P2'), m('synack', 'P1'), m('ack', 'P2')]);
        tcp = 'up'; add('Both send an Initialization message to agree on timers and label mode, then a KeepAlive to accept. The session is up, but it hasn’t carried any labels yet.', [m('init', 'P2'), m('initka', 'P1'), m('ka', 'P2')]);
        net = make(true, sync, true, false);
        add(`P2 sends its addresses and a label for every loopback it knows, without being asked. P1 learns that P2 wants 304 for PE2.${lost ? ' Traffic from A gets through again.' : ''}`, [m('map', 'P2')]);
        net = make(true, sync, true, true);
        add(`P1 does the same, and P2 learns 201 for PE1.${lost ? ' Only now do B’s replies get back to A.' : ''}`, [m('map', 'P1')]);
        if (sync) { net = make(true, false, true, true); add(`LDP is ready, so P1 and P2 set the OSPF cost back to 10. ${det ? 'Traffic moves to the direct link, and the labels are already there. Nothing was lost.' : 'Synchronization couldn’t help here. It can only keep traffic on another path, and there was none.'}`); }
        else add(det ? 'All is well again, but for as long as OSPF was ahead of LDP, customers were cut off. IGP synchronization closes that gap. Turn it on and play this again.' : 'All is well again. Customers were cut off until the labels arrived.');
      }
    }
    return { steps, sync, det };
  }
  const api = { N, RS, LO, ENDS, PORT, HOST, MAXCOST, linkOf, seg, addr, next, label, lib, entry, lookup, forward, error, full, ping, trip, recover };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Mpls = api;
})(typeof self !== 'undefined' ? self : this);
