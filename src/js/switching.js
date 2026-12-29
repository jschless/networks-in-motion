/* Layer 2 models: MAC learning with VLANs, and rapid spanning tree. */
(function (root) {
  /* ---- Learning ---- */
  const HOSTS = {
    A: { sw: 'S1', port: 'Gi0/1', vlan: 10, ip: '10.0.10.1' }, C: { sw: 'S1', port: 'Gi0/2', vlan: 20, ip: '10.0.20.3' },
    B: { sw: 'S2', port: 'Gi0/1', vlan: 10, ip: '10.0.10.2' }, E: { sw: 'S2', port: 'Gi0/2', vlan: 10, ip: '10.0.10.5' }, D: { sw: 'S2', port: 'Gi0/3', vlan: 20, ip: '10.0.20.4' } };
  for (const h in HOSTS) HOSTS[h].mac = '02:00:00:00:00:0' + h.toLowerCase();
  const TRUNK = 'Gi0/24', other = { S1: 'S2', S2: 'S1' };
  const ports = sw => ({ ...Object.fromEntries(Object.entries(HOSTS).filter(([, h]) => h.sw === sw).map(([n, h]) => [h.port, n])), [TRUNK]: other[sw] });

  /* A conversation as steps. Each step holds the frames crossing a link, what each switch did, and the tables afterward. */
  function talk(from, to, { learned = false, allowed = [10, 20] } = {}) {
    const T = { S1: {}, S2: {} }, steps = [], a = HOSTS[from], b = HOSTS[to], same = a.vlan === b.vlan;
    const learn = (sw, vlan, mac, port, who) => { const k = vlan + mac, isNew = T[sw][k]?.port !== port; T[sw][k] = { vlan, mac, port, who }; return isNew; };
    if (learned) for (const n in HOSTS) { const h = HOSTS[n]; learn(h.sw, h.vlan, h.mac, h.port, n); learn(other[h.sw], h.vlan, h.mac, TRUNK, n); }
    const snap = () => JSON.parse(JSON.stringify(T));
    const send = (src, dst, kind, intro) => {
      const vlan = HOSTS[src].vlan, dmac = dst ? HOSTS[dst].mac : 'ff:ff:ff:ff:ff:ff', smac = HOSTS[src].mac, frame = { kind, src, dst, vlan, smac, dmac };
      let live = [{ from: src, to: HOSTS[src].sw, tag: null, port: HOSTS[src].port }], got = [];
      const ask = kind === 'request' ? b.ip : null;
      steps.push({ hops: live.map(h => ({ ...h, frame, ask })), note: intro, did: {}, tables: snap() });
      while (live.length) {
        const next = [], did = {}, words = [];
        for (const h of live) {
          if (HOSTS[h.to]) { got.push(h.to); continue; }
          const sw = h.to, fresh = learn(sw, vlan, smac, h.port, src), hit = T[sw][vlan + dmac];
          const can = Object.entries(ports(sw)).filter(([p, n]) => p !== h.port && (p === TRUNK ? allowed.includes(vlan) : HOSTS[n].vlan === vlan));
          const out = hit ? can.filter(([p]) => p === hit.port) : can;
          const cut = !allowed.includes(vlan) && h.port !== TRUNK && (!hit || hit.port === TRUNK);
          words.push((fresh ? `${sw} learns that ${src} is behind ${h.port} in VLAN ${vlan}. ` : '') + (hit
            ? out.length ? `${dst} is in ${sw}’s table, so the frame leaves on ${hit.port} only.` : `${sw} knows ${dst} is across the trunk, but VLAN ${vlan} isn’t allowed there, so it drops the frame.`
            : out.length ? `${dst ? `${dst}’s MAC isn’t in the table` : 'The destination is broadcast'}, so ${sw} floods it out of every other port in VLAN ${vlan}.${cut ? ` The trunk doesn’t carry VLAN ${vlan}, so S2 gets nothing.` : ''}` : `No other port in VLAN ${vlan} can take it, so the frame goes no further.${cut ? ` The trunk doesn’t carry VLAN ${vlan}.` : ''}`));
          did[sw] = out.length ? (hit ? 'forwards' : 'floods') : 'drops';
          for (const [p, n] of out) next.push({ from: sw, to: n, port: p === TRUNK ? TRUNK : p, tag: p === TRUNK ? vlan : null });
        }
        if (next.length || words.length) steps.push({ hops: next.map(h => ({ ...h, frame, ask })), note: words.join(' '), did, tables: snap() });
        live = next;
      }
      return got;
    };
    if (!same) {
      send(from, null, 'gateway', `${to} is in another subnet, so ${from} needs its gateway, 10.0.${a.vlan}.254. It asks for that MAC address first.`);
      steps.push({ hops: [], did: {}, tables: snap(), end: true, note: `Nobody answers. No switch moves a frame from VLAN ${a.vlan} to VLAN ${b.vlan} by itself. That takes a router or a layer 3 switch in both VLANs.` });
      return { steps, ok: false };
    }
    if (!learned) {
      const got = send(from, null, 'request', `${from} knows ${to}’s IP address but not its MAC address, so it sends an ARP request to everyone.`);
      if (!got.includes(to)) { steps.push({ hops: [], did: {}, tables: snap(), end: true, note: `${to} never hears the question. Both ends are configured correctly. Only the trunk is wrong, and both switches still show every interface as up.` }); return { steps, ok: false }; }
      send(to, from, 'reply', `Every VLAN ${a.vlan} host gets the request, but only ${to} owns that address. It replies straight to ${from}.`);
    }
    const got = send(from, to, 'ping', `${from} ${learned ? 'already has' : 'now has'} ${to}’s MAC address and sends the ping.`);
    if (!got.includes(to)) { steps.push({ hops: [], did: {}, tables: snap(), end: true, note: 'The ping times out.' }); return { steps, ok: false }; }
    send(to, from, 'pong', `${to} answers.`);
    steps.push({ hops: [], did: {}, tables: snap(), end: true, note: `Done. Both switches know both hosts, so nothing floods until an entry ages out, after 300 seconds of silence.` });
    return { steps, ok: true };
  }

  /* ---- Spanning tree ---- */
  const SW = ['S1', 'S2', 'S3', 'S4'], MAC = { S1: '02:00:00:00:00:0c', S2: '02:00:00:00:00:0b', S3: '02:00:00:00:00:01', S4: '02:00:00:00:00:0d' };
  const LINKS = [['S1', 'S2'], ['S1', 'S3'], ['S1', 'S4'], ['S2', 'S3'], ['S2', 'S4']].map(([a, b]) => ({ id: a + '-' + b, a, b, cost: 4 }));
  const portOf = (sw, to) => LINKS.filter(l => l.a === sw || l.b === sw).findIndex(l => l.a === to || l.b === to) + 1;
  const cmp = (x, y) => { for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; };
  function stp(pri, cut = null) {
    const links = LINKS.filter(l => l.id !== cut), nb = s => links.filter(l => l.a === s || l.b === s).map(l => ({ to: l.a === s ? l.b : l.a, cost: l.cost }));
    const bid = Object.fromEntries(SW.map(s => [s, [pri[s], MAC[s]]])), who = b => SW.find(s => MAC[s] === b[1]);
    const heard = Object.fromEntries(SW.map(s => [s, {}])), view = Object.fromEntries(SW.map(s => [s, { root: bid[s], cost: 0, via: null }]));
    const offer = (s, to) => [...view[s].root, view[s].cost, ...bid[s], portOf(s, to)];
    const designated = (s, to) => !heard[s][to] || cmp(offer(s, to), heard[s][to]) < 0;
    const think = s => {
      let best = { root: bid[s], cost: 0, via: null }, key = [...bid[s], 0, ...bid[s], 0, 0];
      for (const n of nb(s)) { const h = heard[s][n.to]; if (!h) continue;
        const k = [h[0], h[1], h[2] + n.cost, h[3], h[4], h[5], portOf(s, n.to)];
        if (cmp(k, key) < 0) { key = k; best = { root: [h[0], h[1]], cost: k[2], via: n.to }; } }
      const old = view[s]; view[s] = best;
      return old.root[1] !== best.root[1] || old.cost !== best.cost || old.via !== best.via;
    };
    const copy = () => Object.fromEntries(SW.map(s => [s, { root: who(view[s].root), cost: view[s].cost, via: view[s].via }]));
    const rounds = []; let talkers = SW;
    while (talkers.length) {
      const msgs = talkers.flatMap(s => nb(s).filter(n => designated(s, n.to)).map(n => ({ from: s, to: n.to, bpdu: offer(s, n.to), root: who(view[s].root), cost: view[s].cost })));
      if (!msgs.length) break;
      const before = copy();
      msgs.forEach(m => (heard[m.to][m.from] = m.bpdu));
      talkers = SW.filter(think);
      rounds.push({ msgs, before, after: copy(), changed: talkers });
    }
    const roles = {};
    SW.forEach(s => { roles[s] = {}; nb(s).forEach(n => (roles[s][n.to] = view[s].via === n.to ? 'root' : designated(s, n.to) ? 'designated' : 'alternate')); });
    return { rounds, view: copy(), roles, root: who(view.S1.root), blocked: SW.flatMap(s => Object.keys(roles[s]).filter(t => roles[s][t] === 'alternate').map(t => [s, t])), bid };
  }
  /* One broadcast enters at `at`. Without a tree, every switch repeats every copy out of every other port. */
  function broadcast(at, roles, cut = null, max = 7) {
    const links = LINKS.filter(l => l.id !== cut), open = (s, t) => !roles || (roles[s][t] !== 'alternate' && roles[t][s] !== 'alternate');
    const steps = [], seen = Object.fromEntries(SW.map(s => [s, 0])); seen[at] = 1;
    let live = [{ at, from: null }];
    while (live.length && steps.length < max) {
      const hops = live.flatMap(f => links.filter(l => l.a === f.at || l.b === f.at).map(l => (l.a === f.at ? l.b : l.a)).filter(t => t !== f.from && open(f.at, t)).map(t => ({ from: f.at, to: t })));
      if (!hops.length) break;
      hops.forEach(h => seen[h.to]++);
      steps.push({ hops, seen: { ...seen } });
      live = hops.map(h => ({ at: h.to, from: h.from }));
    }
    return steps;
  }
  const api = { HOSTS, TRUNK, talk, SW, MAC, LINKS, portOf, stp, broadcast };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Switching = api;
})(typeof self !== 'undefined' ? self : this);
