/* Two data centers. No drawing code.
   storm(): what a loop in one site does to the other, for four ways of joining them.
   gate():  one address and one broadcast on their way through border gateways. Rules: RFC 7432, RFC 9014, and the shared
            tunnel address and per-VNI forwarder of Cisco's Multi-Site design.
   split(): one subnet in two sites, seen from a router outside.
   Each returns { steps, T }. A step is { note, legs, t, d, … }. A leg is one move: { k, kind, from, to, text, short, lost, pk }, and k orders the legs of a step. */
(function (root) {
  const H = { ip: '10.1.10.11', mac: '02:00:00:00:0a:0a' }, R = { ip: '10.1.10.12', mac: '02:00:00:00:0b:0b' }, R2 = { ip: '10.2.10.12', mac: '02:00:00:00:0b:0b' }, GWMAC = '02:00:00:00:99:99';
  const HOP = 1.05, slip = (k, from, to, pk, text, short, o = {}) => ({ k, kind: 'slip', from, to, pk, text, short: short || text, ...o }), dot = (k, from, to, pk, o = {}) => ({ k, kind: 'dot', from, to, pk, ...o });
  /* A chain of dots along a path, starting at k. */
  const walk = (k, path, pk, lastO) => path.slice(1).map((to, i) => dot(k + i, path[i], to, typeof pk === 'function' ? pk(path[i], to, i) : pk, i === path.length - 2 ? lastO : {}));
  function finish(steps) { let T = 0; for (const x of steps) { x.n = x.legs.length ? Math.max(...x.legs.map(l => l.k)) + 1 : 0; x.d = Math.max(2.8, x.n * HOP + 0.5); x.t = T; T += x.d; } return { steps, T }; }

  /* ---- Distance ---- Light in glass covers a kilometer in about 5 microseconds. */
  const rtt = km => km * 2 * 5 / 1000, windowFor = (gbps, ms) => gbps * 1e9 * ms / 1000 / 8;

  /* ---- 1. A loop in site A ---- */
  const LINK = 10, APPS = 4, LOOP = 10, CAP = 0.01, MINFRAME = 84 * 8; /* Gb/s, and bits on the wire for the smallest frame with its gaps */
  const JOIN = { trunk: 'VLAN trunk', limit: 'Trunk, 1% limit', evpn: 'EVPN, 1% limit', routed: 'Layer 3 only' };
  function load(join, loop) {
    const flood = loop ? LOOP : 0, across = join === 'routed' ? 0 : join === 'trunk' ? flood : Math.min(flood, LINK * CAP), want = APPS + across, share = Math.min(1, LINK / want);
    const into = across * share; return { flood, across, want, share, apps: APPS * share, lost: 1 - share, into, pps: into * 1e9 / MINFRAME, good: join === 'routed' ? 0 : join === 'trunk' ? share : flood ? Math.min(1, LINK * CAP / flood) : 1 };
  }
  const gb = x => `${+x.toFixed(1)} Gb/s`, pc = x => `${Math.round(x * 100)}%`, pps = x => (x >= 1e6 ? `${(x / 1e6).toFixed(1)} million` : x >= 1000 ? `${Math.round(x / 1000)},000` : 'a few');
  function storm(s) {
    const steps = [], l2 = s.join !== 'routed', vx = s.join === 'evpn', before = load(s.join, false), after = load(s.join, true), cap = s.join === 'limit' || s.join === 'evpn';
    const add = (note, legs, o) => steps.push({ note, legs, loop: false, load: before, ...o }), q = { arp: 1 }, a = { arp: 2 }, on = (f, t) => ({ ...q, vx: vx && f === 'DA' && t === 'DB', tag: !vx && f === 'DA' });
    const ask = [dot(0, 'H', 'SA', q), dot(1, 'SA', 'DA', { ...q, tag: 1 }), dot(1, 'SA', 'SC', { ...q, tag: 1 }, { lost: true })];
    if (l2) {
      add(`H looks for R and sends an ARP broadcast. VLAN 10 exists in both sites, so ${vx ? 'DA puts a copy into VXLAN and sends it to site B' : 'DA sends a copy over the trunk to site B'}. SC doesn’t pass the copy from SA, because spanning tree blocks that port.`, [...ask, dot(2, 'DA', 'DB', { ...q, vx, tag: !vx }), dot(3, 'DB', 'SB', { ...q, tag: 1 }), dot(4, 'SB', 'R', q)]);
      add('R answers, and only H gets the answer. This is what people want from a stretched VLAN: two servers in two cities behave as if they shared a switch.', walk(0, ['R', 'SB', 'DB', 'DA', 'SA', 'H'], (f, t) => ({ ...a, vx: vx && f === 'DB', tag: f !== 'R' && t !== 'H' && !(vx && f === 'DB') })));
    } else add('H and R are in different subnets now. H asks only for its gateway, which is DA. The broadcast ends at the edge of site A, because a router doesn’t pass it on.', [dot(0, 'H', 'SA', { arp: 1, gw: 1 }), dot(1, 'SA', 'DA', { arp: 1, gw: 1, tag: 1 }), dot(1, 'SA', 'SC', { arp: 1, gw: 1, tag: 1 }, { lost: true })]);
    if (s.event === 'loop') {
      const gw = l2 ? {} : { gw: 1 }, lap = k => [dot(k, 'SA', 'SC', { ...q, ...gw, tag: 1 }), dot(k + 1, 'SC', 'DA', { ...q, ...gw, tag: 1 }), dot(k + 2, 'DA', 'SA', { ...q, ...gw, tag: 1 })];
      add(`Somebody turns off spanning tree on the cable between SA and SC. Nothing is blocked now, so H’s next broadcast runs around the triangle and is copied on every lap. Frames have no TTL. Within moments, ${gb(LOOP)} of broadcasts circle in site A.`, [dot(0, 'H', 'SA', { ...q, ...gw }), ...lap(1), ...lap(4)], { loop: true });
      const cross = k => [dot(k, 'DA', 'DB', { ...q, vx, tag: !vx })], on = k => [dot(k, 'DB', 'SB', { ...q, tag: 1 }), dot(k + 1, 'SB', 'R', q)];
      add({ trunk: `DA copies the flood onto the trunk like any broadcast. The trunk also carries ${gb(APPS)} of routed traffic for other applications. Together they want ${gb(after.want)} from a ${LINK} Gb/s link, so ${pc(after.lost)} of everything is dropped.`,
        limit: `The flood reaches the trunk, and DA’s storm control cuts broadcasts to ${pc(CAP)} of the link, ${gb(after.across)}. The other applications keep their ${gb(APPS)}. The link is safe.`,
        evpn: `DA is the border gateway. It limits broadcasts toward other sites to ${pc(CAP)} of the link, ${gb(after.across)}, and the other applications keep their ${gb(APPS)}. The link is safe.`,
        routed: `DA hears the flood too, and its CPU may suffer from it. But it has nowhere to pass it on. The link keeps carrying ${gb(APPS)} of routed traffic.` }[s.join], [...lap(0), ...(l2 ? [...cross(1), dot(2, 'DA', 'DB', { ...q, vx, tag: !vx }, cap ? { lost: true } : {})] : []), ...lap(3)], { loop: true, load: after, filled: true });
      add({ trunk: `Site B has no loop and still goes down. R and every other machine in VLAN 10 get about ${pps(after.pps)} broadcasts each second. SB hears R’s own frames come back from site A, so R’s address jumps between two ports. One patch cable has taken out both sites.`,
        limit: `Site B stays up, but it isn’t well. ${pc(CAP)} of a flood is still about ${pps(after.pps)} broadcasts a second for each machine in VLAN 10. And storm control can’t tell good broadcasts from bad: most ARP requests between the sites are dropped with the rest.`,
        evpn: `Site B stays up, but VLAN 10 isn’t well. About ${pps(after.pps)} broadcasts a second still arrive, and most real ARP requests between the sites are dropped with the rest. What site B doesn’t share is spanning tree. Nothing in site A can block a port here.`,
        routed: 'Site B notices nothing. Its VLANs, its broadcasts and its spanning tree end at DB. Site A has an outage, and site B can take over its work. That is what the second site was built for.' }[s.join], [...lap(0), ...(l2 ? [...cross(0), ...on(1), ...cross(2), ...on(3)] : []), ...lap(3)], { loop: true, load: after, filled: true, last: true });
    }
    return { s, before, after, ...finish(steps) };
  }

  /* ---- 2. Border gateways ---- */
  const AS = { A: 65001, B: 65002 }, VNI = 10010, L3VNI = 50001, LEAVES = 40, GATES = 2, SITE = x => (/^(L1|A)/.test(x) ? 'A' : 'B');
  const VTEP = { L1: '10.11.1.1', A1: '10.11.1.11', A2: '10.11.1.12', B1: '10.12.1.11', B2: '10.12.1.12', L2: '10.12.1.1' }, ID = { L1: '10.11.0.1', A1: '10.11.0.11', A2: '10.11.0.12', B1: '10.12.0.11', B2: '10.12.0.12', L2: '10.12.0.1' }, VIP = { A: '10.11.1.100', B: '10.12.1.100' };
  const RMAC = { L1: '02:00:00:0f:01:01', A1: '02:00:00:0f:01:aa', A2: '02:00:00:0f:01:aa', B1: '02:00:00:0f:02:aa', B2: '02:00:00:0f:02:aa', L2: '02:00:00:0f:02:01' };
  /* The modulo rule. Gateways that share a site ID compete, so a gateway with an ID of its own always wins. */
  const forwarder = (ids, g, vni = VNI) => { const all = Object.keys(ids).filter(x => SITE(x) === SITE(g) && ids[x] === ids[g]).sort(); return all[vni % all.length] === g; };
  /* What one leaf of site B has to know and to copy, with LEAVES leaves and GATES gateways in each site. cross counts copies of one broadcast between the sites. */
  function scale(design, split = false) {
    if (design === 'one') return { peers: 2 * LEAVES - 1, copies: 2 * LEAVES - 1, cross: LEAVES };
    if (design === 'l3') return { peers: LEAVES, copies: LEAVES - 1, cross: 0 };
    return { peers: LEAVES, copies: LEAVES - 1 + GATES, cross: GATES * (split ? 2 : 1) };
  }
  const DESIGN = { one: 'One big fabric', multi: 'Border gateways', l3: 'Layer 3 only' };
  function gate(s) {
    const steps = [], multi = s.design === 'multi', one = s.design === 'one', l3 = s.design === 'l3', vni = l3 ? L3VNI : VNI, t = l3 ? 5 : 2, T = `type ${t}`, S = `T${t}`, rt = as => `${as}:${vni}`, far = l3 ? R2 : R;
    const ids = { A1: 1, A2: 1, B1: 2, B2: s.fault === 'site' ? 3 : 2 }, DCI = rt(65000); let known = {};
    const add = (note, legs, o = {}) => steps.push({ note, legs, known: { ...known }, ...o });
    /* The three versions of the route for H, and what each receiver does with it. */
    const first = { nh: VTEP.L1, rt: one ? DCI : rt(AS.A), path: [], rd: `${ID.L1}:10` }, mid = g => (one ? { ...first, path: [AS.A] } : { nh: VIP.A, rt: DCI, path: [AS.A], rd: `${ID[g]}:1010` });
    const last = g => (one ? { ...first, path: [AS.A] } : { nh: s.fault === 'nh' ? VIP.A : VIP.B, rt: rt(AS.B), path: [AS.A], rd: `${ID[g]}:10` });
    const say = (k, from, to, r, o) => slip(k, from, to, { bgp: { type: t, ...r, by: from } }, T, S, o);
    if (s.watch === 'ping') {
      known = { L1: first }; const what = l3 ? 'H’s subnet, 10.1.10.0/24,' : 'H';
      add(`L1 announces ${what} with a ${T} route: “send it to my tunnel address, ${VTEP.L1}.” ${one ? 'All switches of both sites use the same target.' : `The target ${first.rt} is used only in site A.`}`, ['A1', 'A2'].map(g => say(0, 'L1', g, first)));
      known.A1 = known.A2 = mid('A1');
      add(one ? 'The border switches pass the route on and change nothing that matters. The next hop is still L1, so every leaf in site B will build a tunnel to every leaf in site A.'
        : `A1 and A2 don’t pass the route on. They make a new one: the next hop is ${VIP.A}, an address that both share, and the target is ${DCI}, which both sites agreed on. Site B will never hear of L1.`, [say(0, 'A1', 'B1', mid('A1')), say(0, 'A2', 'B2', mid('A2'))]);
      if (s.fault === 'rt') {
        known.B1 = known.B2 = { ...mid('A1'), refused: true };
        add(`B1 and B2 should import target ${DCI}, but somebody typed 65000:${vni + 1}. They receive the route and have no use for it, so they make nothing for site B. Every BGP session is up. The route is on B1, and L2 has never heard of ${l3 ? 'the subnet' : 'H'}.`, []);
        add(l3 ? 'R pings H. L2 looks up 10.1.10.11 in the VRF and finds no route, so the packet dies at the first switch.' : 'R wants to ping H and asks for its MAC address. L2 copies the broadcast to its gateways. But the routes that list site A for broadcasts carry the same target, so B1 and B2 don’t know that site A exists. The question dies there.',
          l3 ? [dot(0, 'R', 'L2', { ping: 1 }), dot(1, 'L2', 'B1', {}, { lost: true })] : [dot(0, 'R', 'L2', { ask: 'R' }), ...['B1', 'B2'].map(g => dot(1, 'L2', g, { ask: 'R', out: [VTEP.L2, VTEP[g]] })), ...['B1', 'B2'].map(g => dot(2, g, g === 'B1' ? 'A1' : 'A2', {}, { lost: true }))], { end: 'lost' });
        return { s, ids, ...finish(steps) };
      }
      known.B1 = known.B2 = mid('A1'); known.L2 = last('B1'); if (s.fault === 'nh') known.L2.stuck = true;
      const legs3 = ['B1', 'B2'].map(g => say(0, g, 'L2', last(g)));
      if (s.fault === 'nh') {
        add(`B1 and B2 import the route, but they hand it to L2 as BGP does by default: inside an AS, the next hop isn’t changed. L2 now has ${l3 ? 'a route to the subnet' : 'a route for H'} that points to ${VIP.A}. No router in site B knows that address.`, legs3);
        add(l3 ? 'R pings H. The VRF route is in BGP with an unreachable next hop, so L2 never installed it. The packet dies at L2, although show bgp evpn lists the route.' : 'R pings H. ARP still worked, because broadcasts use other routes. But L2 can’t use its route for H, so H is an unknown address. L2 floods the ping to its gateways, and they don’t pass unknown addresses between sites.',
          l3 ? [dot(0, 'R', 'L2', { ping: 1 }), dot(1, 'L2', 'B1', {}, { lost: true })] : [dot(0, 'R', 'L2', { ping: 1 }), dot(1, 'L2', 'B1', { ping: 1, out: [VTEP.L2, VTEP.B1] }), dot(2, 'B1', 'A1', {}, { lost: true })], { end: 'lost' });
        return { s, ids, ...finish(steps) };
      }
      add(one ? 'L2 imports the route. It now has a direct tunnel to L1, in another city. That works, and it means that each leaf depends on the underlay of both sites.'
        : `B1 and B2 import the route and make a third one for their own site, with next hop ${VIP.B} and target ${rt(AS.B)}. L2 believes that ${l3 ? 'the subnet' : 'H'} lives on its border gateways. That is all it needs to know.`, legs3);
      const hops = ['L2', 'B1', 'A1', 'L1'], ends = one ? () => [VTEP.L2, VTEP.L1] : i => [[VTEP.L2, VIP.B], [VIP.B, VIP.A], [VIP.A, VTEP.L1]][i], back = one ? () => [VTEP.L1, VTEP.L2] : i => [[VTEP.L1, VIP.A], [VIP.A, VIP.B], [VIP.B, VTEP.L2]][i];
      const trip = (path, h, o, reply) => [dot(0, h, path[0], { ping: 1, reply }), ...walk(1, path, (f, to, i) => ({ ping: 1, reply, out: o(i), ttl: l3 ? 63 - i : 64, rmac: l3 ? RMAC[to] : undefined, first: !one || i === 0 })), dot(4, path[3], h === 'R' ? 'H' : 'R', { ping: 1, reply, ttl: l3 ? 60 : 64, done: 1 })];
      const tun = one ? 'One tunnel runs all the way from L2 to L1, and the border switches only route the outer packet.' : 'It travels through three tunnels: L2 to the gateways of site B, those to the gateways of site A, and those to L1. At each border the outer header is removed and a new one is written.';
      add(`R pings H. ${tun} ${l3 ? 'Each of these switches routes the packet again, so the inner TTL drops from 64 to 60.' : 'The frame inside stays the same.'}`, trip(hops, 'R', ends, 0));
      add(one ? `The reply comes back the same way. With ${LEAVES} leaves in each site, L2 would need ${scale('one').peers} such tunnels, and a change in one site’s underlay is felt in the other.`
        : `The reply comes back the same way, because R’s ${l3 ? 'subnet was' : 'address was'} announced in the other direction. With ${LEAVES} leaves in each site, L2 needs ${scale(s.design).peers} tunnels: ${LEAVES - 1} to its own neighbors and one to the gateways.`, trip([...hops].reverse(), 'H', back, 1), { end: 'ok' });
    } else if (multi) {
      add(`Two gateways per site, and only one may pass broadcasts. They find each other with type 4 routes that carry the site ID. ${s.fault === 'site' ? 'B2 was given ID 3 instead of 2. Neither B1 nor B2 finds a partner, so each of them takes the job.' : `Both use the same rule, VNI ${VNI} modulo 2 is 0, so the first one, A1 and B1, becomes the designated forwarder.`}`,
        [['A1', 'L1', 'A2'], ['A2', 'L1', 'A1'], ['B1', 'L2', 'B2'], ['B2', 'L2', 'B1']].flatMap(([a, m, b]) => [0, 1].map(k => slip(k, k ? m : a, k ? b : m, { bgp: { type: 4, by: a, id: ids[a] } }, 'type 4', 'T4'))), { elect: true });
      const fw = ['B1', 'B2'].filter(g => forwarder(ids, g)), q = { ask: 'R' }, copies = fw.length;
      add(`R sends a broadcast. L2 makes a copy for each switch in its site that has this VNI, so both gateways get one. ${copies > 1 ? 'Both believe they are the forwarder, and both send it to site A.' : 'B2 isn’t the forwarder and drops its copy. B1 sends it on, one copy for each gateway of site A.'}`,
        [dot(0, 'R', 'L2', q), ...['B1', 'B2'].map(g => dot(1, 'L2', g, { ...q, out: [VTEP.L2, VTEP[g]] })), ...['B1', 'B2'].flatMap(g => (fw.includes(g) ? ['A1', 'A2'].map(a => dot(2, g, a, { ...q, out: [VTEP[g], VTEP[a]] })) : [dot(2, g, g === 'B1' ? 'A1' : 'A2', {}, { lost: true })]))], { elect: true, cross: copies * 2 });
      add(copies > 1 ? 'A1 is the forwarder of site A and passes on everything it gets. So H hears each broadcast twice. ARP survives that. Multicast streams arrive at double the rate, and each new site makes it worse. No session is down, and no log says a word.'
        : `A2 drops its copy, and A1 passes its own to the leaves of site A. H hears the broadcast once. Only ${scale('multi').cross} copies crossed between the sites, however many leaves there are.`, [...Array.from({ length: copies }, (_, i) => [dot(i, 'A1', 'L1', { ...q, out: [VTEP.A1, VTEP.L1], n: i }), dot(i + 1, 'L1', 'H', { ...q, n: i })]).flat(), dot(0, 'A2', 'L1', {}, { lost: true })], { elect: true, cross: copies * 2, got: copies, end: copies > 1 ? 'twice' : 'once' });
    } else if (one) {
      add(`Every leaf of both sites has sent a type 3 route for VNI ${VNI}, so each is on L2’s flood list. With ${LEAVES} leaves in each site, that list has ${scale('one').copies} entries.`, [slip(0, 'L1', 'A1', { bgp: { type: 3, by: 'L1', nh: VTEP.L1, rt: DCI, path: [], rd: `${ID.L1}:10` } }, 'type 3', 'T3'), slip(1, 'A1', 'B1', { bgp: { type: 3, by: 'A1', nh: VTEP.L1, rt: DCI, path: [AS.A], rd: `${ID.L1}:10` } }, 'type 3', 'T3'), slip(2, 'B1', 'L2', { bgp: { type: 3, by: 'B1', nh: VTEP.L1, rt: DCI, path: [AS.A], rd: `${ID.L1}:10` } }, 'type 3', 'T3')]);
      add(`R sends one broadcast. L2 makes a copy for every leaf, and ${scale('one').cross} of them cross the link between the sites. The border switches see ordinary routed UDP packets, so they have no place to put a limit.`, [dot(0, 'R', 'L2', { ask: 'R' }), ...walk(1, ['L2', 'B1', 'A1', 'L1'], { ask: 'R', out: [VTEP.L2, VTEP.L1] }), dot(4, 'L1', 'H', { ask: 'R' })], { cross: scale('one').cross, got: 1, end: 'once' });
    } else {
      add('The gateways exchange only type 5 routes, for whole subnets. Each site has its own VLANs, and the gateways don’t extend any of them.', ['A1', 'B1'].map(g => slip(0, g, g === 'A1' ? 'B1' : 'A1', { bgp: { type: 5, nh: g === 'A1' ? VIP.A : VIP.B, rt: DCI, path: [AS[SITE(g)]], rd: `${ID[g]}:1010`, by: g, net: g === 'A1' ? '10.1.10.0/24' : '10.2.10.0/24' } }, 'type 5', 'T5')));
      add('R sends a broadcast. L2 copies it to other leaves of site B, if they have this VLAN. Nothing crosses. H doesn’t hear it, and doesn’t need to: whoever wants R is routed there.', [dot(0, 'R', 'L2', { ask: 'R' })], { cross: 0, got: 0, end: 'none' });
    }
    return { s, ids, far, ...finish(steps) };
  }

  /* ---- 3. One subnet, two sites ---- */
  const NET = '10.1.10.0/24', V = '10.1.10.50', C = '10.1.10.60', ANNOUNCE = { both: 'Both sites', prefer: 'Site A preferred', host: 'Subnet and hosts' };
  /* W's routes. up: gateways alive. act: sites where V's address answers. */
  function routes(announce, up, act) {
    const both = ['GA', 'GB'].filter(g => up[g]), out = [{ net: NET, via: announce === 'prefer' ? both.slice(0, 1) : both }];
    if (announce === 'host') { const v = act.map(x => 'G' + x).filter(g => up[g]); if (v.length) out.push({ net: V + '/32', via: v }); if (up.GB) out.push({ net: C + '/32', via: ['GB'] }); }
    return out;
  }
  const pick = (rs, dst) => rs.find(r => r.net === dst + '/32') || rs[0];
  /* Flow n (0 or 1) to dst. Two flows take two next hops when there are two. */
  function reach(rs, dst, n, st) {
    const via = pick(rs, dst).via, g = via[n % via.length], here = g[1], at = dst === C ? ['B'] : st.act, other = here === 'A' ? 'B' : 'A', box = x => (dst === C ? 'C' : x === 'A' ? 'V' : 'S');
    if (!st.up[g]) return { ok: false, path: ['U', 'W', g], at: null };
    if (at.includes(here)) return { ok: true, path: ['U', 'W', g, box(here)], at: here };
    if (st.dci && st.up['G' + other] && at.includes(other)) return { ok: true, tromb: true, path: ['U', 'W', g, 'G' + other, box(other)], at: other };
    return { ok: false, path: ['U', 'W', g, here === 'A' ? 'V' : 'S'], at: null, noarp: true };
  }
  function split(s) {
    const steps = [], st = { up: { GA: true, GB: true }, dci: true, act: ['A'] }, an = s.announce; let rib = [], copies = 1, old = null;
    const flows = (dst, n = 2) => Array.from({ length: n }, (_, i) => reach(rib, dst, i, st));
    const add = (note, legs, o = {}) => steps.push({ note, legs, st: { up: { ...st.up }, dci: st.dci, act: [...st.act] }, rib: rib.map(r => ({ ...r, via: [...r.via] })), copies, v: rib.length ? flows(V) : [], c: rib.length ? flows(C) : [], ...o });
    /* Draws two flows one after the other, out and back. The answer leaves through the site where the server is. */
    const draw = (dst, back = true) => { let k = 0; return flows(dst).flatMap((f, i) => { const legs = walk(k, f.path, (a, b) => ({ flow: i, dst, vx: a[0] === 'G' && b[0] === 'G' }), f.ok ? {} : { lost: true, at: 0.24 }); k += f.path.length - 1;
      if (f.ok && back) { const home = [f.path.at(-1), 'G' + f.at, 'W', 'U']; legs.push(...walk(k, home, () => ({ flow: i, dst, reply: 1 }))); k += 3; } return legs; }); };
    const ann = g => { const own = g === 'GA' ? [NET, ...(an === 'host' ? [V + '/32'] : [])] : [NET, ...(an === 'host' ? [C + '/32'] : [])]; return slip(0, g, 'W', { bgp: { by: g, nets: own, long: an === 'prefer' && g === 'GB' } }, an === 'prefer' && g === 'GB' ? '/24, long path' : an === 'host' ? '/24 and /32' : '/24', an === 'host' ? '/24 /32' : '/24'); };
    rib = routes(an, st.up, st.act);
    add({ both: 'The same subnet exists in both sites, and both gateways announce it. W has two equal routes to 10.1.10.0/24. Nothing in them says which machine is where.',
      prefer: 'Both gateways announce the subnet. GB adds its own AS number three more times, so W uses the path to GA and keeps GB in reserve.',
      host: 'Both gateways announce the subnet, and each adds a /32 for every machine that it has found in its own site. W follows the longest match, so it goes to the right site.' }[an], ['GA', 'GB'].map(ann));
    const word = n => (n === 2 ? 'both of' : n === 1 ? 'only one of' : 'neither of');
    add({ both: 'U opens two connections to V, 10.1.10.50, and W spreads them. The second one enters site B, crosses to site A, and is answered from there. That detour is called a trombone. A firewall at the edge of site B would see only the question, and one at the edge of site A only the answer.',
      prefer: 'U opens two connections to V, and both go straight to site A. That’s right for V. Connections to C, which lives in site B, now all take the detour through site A.',
      host: 'U opens two connections to V. The /32 from GA is the longest match, so both go straight to site A, and the answers return the same way. No detour, and a firewall sees both directions.' }[an], draw(V));
    if (s.event === 'steady') add({ both: 'C, 10.1.10.60, lives in site B. Here it’s the first connection that takes the detour. Each one uses the link between the sites, adds a round trip between them, and depends on both sites at once.',
      prefer: 'Connections to C enter site A, cross to site B, and are answered from there. Each one depends on both sites. Nobody notices, until the link between the sites is full or gone.',
      host: 'C has its own /32 from GB, so both connections enter site B. The price: W now holds a route for each machine, and the routes change whenever one moves. Providers don’t accept a /32 on the internet, so this works only in your own network.' }[an], draw(C), { end: true });
    if (s.event === 'cut') {
      const before = rib; st.dci = false; if (s.vote === 'none') { st.act = ['A', 'B']; copies = 2; rib = routes(an, st.up, st.act); } old = before;
      add(s.vote === 'none' ? `The link between the sites fails. Nobody else does. S in site B, the standby for V, hears nothing from V and decides that V is dead. It takes the address 10.1.10.50. V is still alive in site A and does the same work.${an === 'host' ? ' GB announces a second /32 for it.' : ''}`
        : 'The link between the sites fails. S hears nothing from V. But it may start only with two of three votes, and the third vote belongs to a witness in a third place. The witness still hears V and has given it the vote. S stays quiet.', s.vote === 'none' && an === 'host' ? [slip(0, 'GB', 'W', { bgp: { by: 'GB', nets: [V + '/32'] } }, '.50/32', '/32')] : [], { broke: true });
      const fv = flows(V), ok = fv.filter(f => f.ok).length, two = new Set(fv.filter(f => f.ok).map(f => f.at)).size > 1;
      add(two ? 'Both connections to 10.1.10.50 work, which looks like good news. One user writes to V and the other to S. Two databases now accept different data under one name. This is called split brain, and monitoring shows green.'
        : ok === 2 && s.vote === 'none' ? 'U’s connections still reach V, because W prefers site A. But S is active too, and every machine in site B that uses 10.1.10.50 writes to S. Two databases now accept different data. This is called split brain.'
        : ok === 2 ? 'Both connections to V enter site A and work. There is one V and one copy of the data. Machines in site B can’t reach V, and that is the price of the safe choice.'
        : 'W still has two equal routes, because both gateways are up and both have the subnet. The second connection enters site B. GB believes that 10.1.10.50 is on its own LAN, asks for it with ARP, and gets no answer. Half of the connections fail.', draw(V));
      const fc = flows(C), okc = fc.filter(f => f.ok).length;
      add(`C in site B: ${word(okc)} U’s two connections ${okc === 2 ? 'arrive' : 'arrives'}. ${okc === 2 ? 'The /32 from GB leads to the right half of the subnet.' : okc === 1 ? 'GA also owns the whole subnet, as far as it knows, and drops what is meant for the other half. A router can’t see that a subnet has been cut in two.' : 'W sends everything to site A, where nobody answers ARP for C. C is healthy, GB is healthy, and W never tries that way, because GA still announces the whole subnet.'}`, draw(C));
      st.dci = true; if (copies === 2) { st.act = ['A']; rib = routes(an, st.up, st.act); }
      add(copies === 2 ? 'The link is repaired, and now it hurts. 10.1.10.50 answers in two places, so one of the two must stop. The data written in the meantime exists twice, and somebody has to decide which half to throw away.' : 'The link is repaired. S was never active, so there is nothing to merge. S fetches the changes that it missed, and the subnet is whole again.', [], { end: true });
    }
    if (s.event === 'dead') {
      st.up.GA = false; st.act = []; rib = routes(an, { GA: false, GB: true }, []);
      add(`Site A loses power. W loses its session with GA, drops the routes from there, and sends everything to GB. S hears nothing from V. ${s.vote === 'none' ? 'It sees exactly what it would see if only the link had failed, and it can’t know which it is.' : 'It asks the witness, which doesn’t hear V either. Together they have two of three votes.'} Until S runs, users get no answer.`, draw(V, false), { broke: true });
      st.act = ['B']; rib = routes(an, st.up, st.act);
      add(`S takes over 10.1.10.50, and both connections arrive. ${s.vote === 'none' ? 'This time the guess was right. Choose “Link between sites” to see it go wrong.' : 'The same rule that kept S quiet when the link failed lets it start now.'} ${an === 'prefer' ? 'GB’s longer path is the only one left, so W uses it.' : an === 'host' ? 'GB announces a /32 for S.' : 'W needs nothing new.'} How long this took is the recovery time.`, [...(an === 'host' ? [slip(0, 'GB', 'W', { bgp: { by: 'GB', nets: [V + '/32'] } }, '.50/32', '/32')] : []), ...draw(V).map(l => ({ ...l, k: l.k + (an === 'host' ? 1 : 0) }))]);
      add('C never moved and is reachable through GB. If storage was copied in step with every write, S has all of V’s data. If it was copied later, the last seconds or minutes are missing. That gap is the recovery point.', draw(C), { end: true });
    }
    return { s, ...finish(steps) };
  }
  const api = { H, R, R2, GWMAC, HOP, LINK, APPS, CAP, JOIN, load, gb, pc, pps, storm, AS, VNI, L3VNI, LEAVES, GATES, SITE, VTEP, ID, VIP, RMAC, DESIGN, forwarder, scale, gate, NET, V, C, ANNOUNCE, routes, pick, reach, split, rtt, windowFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Dci = api;
})(typeof self !== 'undefined' ? self : this);
