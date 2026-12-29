/* An EVPN fabric: three leaves, two spines that reflect, VXLAN between the leaves.
   learn(): how a leaf finds a host in its own segment. irb(): one ping between two segments. move(): a MAC address that changes leaves.
   Rules: RFC 7348 (VXLAN), RFC 7432 (EVPN, mobility), RFC 8365 (EVPN with VXLAN, ingress replication), RFC 9135 (IRB), RFC 9136 (type 5). */
(function (root) {
  const LEAVES = ['L1', 'L2', 'L3'], AS = 65000, L3VNI = 50001, OVER = 50;
  const LO = { L1: '10.255.0.1', L2: '10.255.0.2', L3: '10.255.0.3', S1: '10.255.0.101', S2: '10.255.0.102' }, VTEP = { L1: '10.255.1.1', L2: '10.255.1.2', L3: '10.255.1.3' };
  const HOST = { A: { ip: '10.1.10.11', mac: '02:00:00:00:0a:0a', at: 'L1' }, B: { ip: '10.1.10.12', mac: '02:00:00:00:0b:0b', at: 'L2' }, C: { ip: '10.1.10.13', mac: '02:00:00:00:0c:0c', at: 'L3' } };
  const GW = '02:00:00:00:99:99', RMAC = { L1: '02:00:00:0f:00:01', L2: '02:00:00:0f:00:02', L3: '02:00:00:0f:00:03' }, B20 = { ip: '10.1.20.12', mac: '02:00:00:00:0b:0b', at: 'L2' };
  const and = xs => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
  /* The leaf hashes the inner headers into the outer source port. It then hashes the outer headers, that port included, to pick a spine. */
  const hash = s => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  const flow = s => 49152 + (hash(s) >>> 9) % 16384;
  const spine = (port, l, o) => ((hash(`${VTEP[l]} ${VTEP[o]} ${port}`) >>> 13) % 2 ? 'S1' : 'S2');

  /* ---- Figure 1. s: { mode: 'flood' | 'evpn', sup: 'on' | 'off', b: 'known' | 'silent', fault: 'none' | 'vni' | 'rt' | 'list' | 'lo' } ---- */
  function learn(s) {
    const evpn = s.mode === 'evpn', sup = evpn && s.sup === 'on', steps = [];
    /* What each leaf is configured with. The route target is built from the VNI, except where an import line is wrong. */
    const cfg = Object.fromEntries(LEAVES.map(l => { const vni = l === 'L2' && s.fault === 'vni' ? 10020 : 10010; return [l, { vni, exp: vni, imp: l === 'L2' && s.fault === 'rt' ? 10020 : vni, t3: !(l === 'L2' && s.fault === 'list') }]; }));
    const reach = (from, to) => from !== to && !(to === 'L2' && s.fault === 'lo');
    /* leaf state: flood list, MAC table { host: { at, how } }, IP to MAC pairs it can answer with, and routes it holds but can't use. */
    const S = Object.fromEntries(LEAVES.map(l => [l, { flood: [], mac: {}, arp: {}, dead: [] }])), rib = [];
    let copies = 0, bgp = 0;
    const snap = () => JSON.parse(JSON.stringify({ leaf: S, copies, bgp, rib }));
    const add = (note, tracks = [], o = {}) => { steps.push({ note, tracks, state: snap(), ...o }); };
    const others = l => LEAVES.filter(x => x !== l);
    /* One route, from a leaf to the reflector and on to the rest. Returns who can use it. */
    function advertise(l, type, h) {
      const r = { type, from: l, host: h, vni: cfg[l].vni, rt: `${AS}:${cfg[l].exp}` }; rib.push(r); bgp += 1; const used = [];
      for (const o of others(l)) if (cfg[o].imp === cfg[l].exp) { if (!reach(o, l)) { S[o].dead.push({ type, from: l, host: h }); continue; } used.push(o); if (type === 3) S[o].flood.push(l); else { S[o].mac[h] = { at: l, how: 'bgp' }; S[o].arp[h] = l; } }
      return { used, tracks: [{ kind: 'slip', text: `type ${type}`, short: `T${type}`, legs: [{ from: l, to: 'S1' }], route: r }, ...others(l).map(o => ({ kind: 'slip', text: `type ${type}`, short: `T${type}`, legs: [null, { from: 'S1', to: o }], route: r }))] };
    }
    const local = (l, h) => { S[l].mac[h] = { at: 'port', how: 'port' }; S[l].arp[h] = l; };
    const tunnel = (l, to, inner) => { const port = flow(inner), sp = spine(port, l, to); return [{ from: l, to: sp, vx: true }, { from: sp, to, vx: true }].map(x => ({ ...x, port, sl: l, dl: to, vni: cfg[l].vni })); };
    /* A frame from host h enters its leaf. Returns the tracks and which hosts get it. */
    function send(h, to, pk) {
      const l = HOST[h].at, first = { from: h, to: l }, dst = to && S[l].mac[to], key = pk.kind + h + (to || 'all');
      const known = dst && dst.at !== 'port', list = known ? [dst.at] : S[l].flood, out = { tracks: [], got: [], list, known, dropped: [] };
      if (!list.length) { out.tracks.push({ kind: 'dot', legs: [first], pk, die: { at: l, to: 'S1' } }); return out; }
      for (const o of list) {
        copies += 1;
        if (!reach(l, o)) { out.dropped.push({ at: l, to: o, why: 'route' }); out.tracks.push({ kind: 'dot', legs: [first], pk, die: { at: l, to: 'S2' } }); continue; }
        const legs = [first, ...tunnel(l, o, key)];
        if (cfg[o].vni !== cfg[l].vni) { out.dropped.push({ at: o, why: 'vni' }); out.tracks.push({ kind: 'dot', legs, pk, die: { at: o, to: LEAVES.map(x => Object.keys(HOST).find(k => HOST[k].at === x))[LEAVES.indexOf(o)] } }); continue; }
        if (!evpn) { S[o].mac[h] = { at: l, how: 'tunnel' }; }
        const there = Object.keys(HOST).find(k => HOST[k].at === o); out.got.push(there); out.tracks.push({ kind: 'dot', legs: [...legs, { from: o, to: there }], pk });
      }
      return out;
    }
    const fail = (stuck, note, tracks, o) => { add(note, tracks, { ...o, stuck }); return { s, cfg, steps, ok: false, stuck }; };

    /* ---- The control plane, before anyone talks ---- */
    if (!evpn) {
      LEAVES.forEach(l => (S[l].flood = others(l).filter(o => !(o === 'L2' && s.fault === 'list'))));
      local('L1', 'A'); if (s.b === 'known') local('L2', 'B');
      const lead = { none: '', rt: ' Without BGP there are no route targets either, so that fault changes nothing here.', vni: ' On L2, someone typed VNI 10020 in place of 10010.', list: ' L2 was forgotten in the lists of L1 and L3.', lo: ' The tunnel address of L2 is missing from OSPF.' }[s.fault];
      add(`Without EVPN, an engineer types a flood list into every leaf: the addresses of the other leaves.${lead}`);
    } else {
      const t3 = LEAVES.filter(l => cfg[l].t3), sent = t3.map(l => advertise(l, 3));
      const up = sent.flatMap(x => x.tracks), tail = { none: 'Now each leaf knows where to send broadcasts for this segment.', rt: 'L2 imports the wrong route target, so its own flood list stays empty.', vni: 'L2 has VNI 10020, so its route target is different too. Nobody uses its route, and it uses nobody else’s.', list: 'L2 sends none, so the others don’t put it on their flood lists.', lo: 'L1 and L3 have no route to L2’s tunnel address, so they can’t use its announcement.' }[s.fault];
      add(`${s.fault === 'list' ? 'L1 and L3 send' : 'Every leaf sends'} a type 3 route: send me your broadcasts for this VNI. Spine S1 reflects them. ${tail}`, up, { ctl: true });
      local('L1', 'A'); const a = advertise('L1', 2, 'A');
      add(`A has used the network, so L1 has seen its MAC and IP address. L1 announces both in a type 2 route. ${a.used.length === 2 ? 'L2 and L3 now know A without having seen one frame from it.' : `Only ${a.used[0]} installs it. L2 ignores the route, because its target isn’t on L2’s import list.`}`, a.tracks, { ctl: true });
      if (s.b === 'known') { local('L2', 'B'); const b = advertise('L2', 2, 'B');
        add(`L2 announces B the same way. ${b.used.length ? `${and(b.used)} can now reach B directly.` : s.fault === 'lo' ? 'L1 and L3 receive the route, but its next hop, 10.255.1.2, is unreachable. They can’t use it.' : `It carries route target ${AS}:10020, and L1 and L3 import ${AS}:10010. They ignore it.`}`, b.tracks, { ctl: true }); }
      else add('B hasn’t sent a frame since it booted. L2 has never seen it, so there is no type 2 route for B.');
    }
    /* ---- A looks for B ---- */
    const ask = { kind: 'arp', op: 1, h: 'A', who: 'B' };
    const suppressed = sup && S.L1.arp.B;
    if (suppressed) add('A asks: who has 10.1.10.12? L1 knows the answer from the type 2 route and replies in B’s name. That is ARP suppression. The fabric carries nothing, and C isn’t disturbed.', [{ kind: 'dot', legs: [{ from: 'A', to: 'L1' }], pk: ask }, { kind: 'dot', legs: [null, { from: 'L1', to: 'A' }], pk: { kind: 'arp', op: 2, h: 'B', who: 'A', proxy: true } }], { arp: 'L1 answers' });
    else {
      const f = send('A', null, ask), why = !evpn ? 'L1 must ask everyone' : sup ? 'L1 has no usable route for B, so it can’t answer and must ask everyone' : 'L1 is told not to answer for others, so it asks everyone', hit = f.got.includes('B');
      const n = f.list.length, lead = `L1 makes ${n === 1 ? 'one copy, for ' + f.list[0] : `${n} copies, one for each leaf on its list`}.`, rest = f.tracks.map(t => ({ ...t, legs: t.legs.slice(1) }));
      add(`A asks with a broadcast: who has 10.1.10.12? ${why}.`, [{ kind: 'dot', legs: [f.tracks[0].legs[0]], pk: ask }], { arp: 'asked all', before: true });
      if (!hit) { const d = f.dropped[0], miss = d ? (d.why === 'vni' ? 'L2 gets a frame for VNI 10010, has no such segment and drops it.' : 'L1 has no route to 10.255.1.2, so that copy dies on L1.') : 'L2 isn’t on the list.'; return fail('arp', `${lead} ${miss} Only C hears the question.`, rest, { arp: 'asked all' }); }
      add(`${lead} C gets it for nothing. B recognizes its own address.${evpn ? '' : ' L2 and L3 learn from the outer source address that A is behind L1.'}`, rest, { arp: 'asked all' });
      const was = !!S.L2.mac.B; local('L2', 'B'); const back = send('B', 'A', { kind: 'arp', op: 2, h: 'B', who: 'A' });
      if (!back.known) return fail('reply', `B answers with a frame for A’s MAC address. L2 ignored L1’s route, so it doesn’t have that address, and its flood list is empty. The answer dies on L2.`, back.tracks, { arp: 'answer lost' });
      if (!evpn) add('B answers A directly. L2 has just learned where A is, so one copy is enough. L1 learns from the outer header that B is behind L2.', back.tracks, { arp: 'B answers' });
      else { add(`B answers A directly. L2 knows A from BGP, so it sends one copy to L1.${was ? '' : ' With this frame, L2 sees B for the first time.'}`, back.tracks, { arp: 'B answers' }); if (!was) { const b = advertise('L2', 2, 'B'); add('L2 announces B in a type 2 route at once. From now on, every leaf knows B, and nobody has to ask the whole fabric again.', b.tracks, { ctl: true }); } }
    }
    /* ---- The ping ---- */
    const go = send('A', 'B', { kind: 'ping', h: 'A', who: 'B' });
    add(`A pings B. L1 finds B’s MAC address behind 10.255.1.2 and wraps the whole frame in VXLAN with VNI 10010. ${go.tracks[0].legs[1].to} sees an ordinary UDP packet between two leaves.`, go.tracks, { ping: 'there' });
    if (suppressed) {
      const l2 = S.L2.arp.A;
      if (!l2) { const q = send('B', null, { kind: 'arp', op: 1, h: 'B', who: 'A' }); return fail('back', 'The ping arrived, so L1 is fine. B wants to reply and asks who has 10.1.10.11. L2 ignored L1’s routes, so it can’t answer, and its flood list is empty. The question dies on L2.', q.tracks, { arp: 'B asks', ping: 'no reply' }); }
      add('B wants to reply and has never heard from A, because L1 answered in its place. B asks who has 10.1.10.11, and L2 answers from its own table.', [{ kind: 'dot', legs: [{ from: 'B', to: 'L2' }], pk: { kind: 'arp', op: 1, h: 'B', who: 'A' } }, { kind: 'dot', legs: [null, { from: 'L2', to: 'B' }], pk: { kind: 'arp', op: 2, h: 'A', who: 'B', proxy: true } }], { arp: 'L2 answers' });
    }
    const rep = send('B', 'A', { kind: 'ping', reply: true, h: 'B', who: 'A' }), luck = evpn && s.fault === 'list', sp = go.tracks[0].legs[1].to, sp2 = rep.tracks[0].legs[1].to;
    add(luck ? 'The reply arrives. It works, although nobody floods to L2, because every question was answered from a type 2 route. Turn suppression off, or let B stay silent, and the hidden fault shows.'
      : `The reply arrives. ${sp2 === sp ? `It crossed ${sp2} too. The hash of its headers picks the spine` : `It crossed ${sp2}, not ${sp}, because each flow is hashed to a spine by itself`}. The fabric carried ${copies} tunneled ${copies === 1 ? 'frame' : 'frames'} for this ping${copies === 2 ? ' and no broadcast at all' : ', the ARP copies included'}.`, rep.tracks, { ping: 'back' });
    return { s, cfg, steps, ok: true };
  }

  /* ---- Figure 2. s: { how: 'sym' | 'asym', vlans: 'both' | 'own', fault: 'none' | 'silent' | 'l3vni' | 'mtu' } ----
     A is in VNI 10010 behind L1, B in VNI 10020 behind L2. Each leaf routes for the VNIs it has, in one VRF called RED. */
  const VNI = { A: 10010, B: 10020 }, NETS = { A: '10.1.10.0/24', B: '10.1.20.0/24' }, IRB = { A: HOST.A, B: B20 };
  function irb(s) {
    /* Without an L3 VNI on L2, only the symmetric case with separate VLANs is modeled. With both VLANs everywhere, platforms differ. */
    if (s.fault === 'l3vni') s = { ...s, how: 'sym', vlans: 'own' };
    const sym = s.how === 'sym', size = s.fault === 'mtu' ? 1500 : 60, limit = s.fault === 'mtu' ? 1500 : 9000, steps = [];
    const has = { L1: s.vlans === 'both' ? ['A', 'B'] : ['A'], L2: s.vlans === 'both' ? ['A', 'B'] : ['B'] };
    const l3 = { L1: sym, L2: sym && s.fault !== 'l3vni' }, known = { A: true, B: s.fault !== 'silent' };
    /* What a leaf would do with a routed packet for a host behind the other leaf. */
    const table = l => {
      const far = l === 'L1' ? 'B' : 'A', other = l === 'L1' ? 'L2' : 'L1', rows = [];
      for (const n of has[l]) rows.push({ code: 'C', net: NETS[n], text: `Vlan${n === 'A' ? 10 : 20}`, n });
      if (l3[l] && l3[other]) { rows.push({ code: 'B', net: `${IRB[far].ip}/32`, via: VTEP[other], vni: L3VNI, off: !known[far], n: far }); if (!has[l].includes(far)) rows.push({ code: 'B', net: NETS[far], via: VTEP[other], vni: L3VNI, n: far }); }
      return rows.filter(r => !r.off);
    };
    const snap = () => ({ known: { ...known }, rows: { L1: table('L1'), L2: table('L2') } });
    const add = (note, tracks = [], o = {}) => steps.push({ note, tracks, state: snap(), ...o });
    const pk = (kind, h, ttl, smac, dmac, o = {}) => ({ kind, h, ttl, smac, dmac, size, ...o });
    const wrap = (l, o, vni, inner) => { const port = flow(inner.kind + inner.h + inner.h.length + (inner.reply ? 'r' : '')), sp = spine(port, l, o); return [{ from: l, to: sp }, { from: sp, to: o }].map(x => ({ ...x, vx: true, port, sl: l, dl: o, vni })); };
    const res = (ok, stuck) => ({ s, steps, ok, stuck, has, l3, size, limit });

    function oneWay(h) {
      const to = h === 'A' ? 'B' : 'A', l = IRB[h].at, o = IRB[to].at, reply = h === 'B', S = IRB[h], D = IRB[to], name = reply ? 'reply' : 'ping', rows = table(l), host = rows.find(r => r.net === `${D.ip}/32`), net = rows.find(r => r.net === NETS[to]);
      const base = () => pk('ping', h, 64, S.mac, GW, { reply, to });
      add(reply ? `B replies the same way. A is in another subnet, so the frame goes to the gateway’s MAC address, and L2 is that gateway.` : `A pings ${D.ip}, which is in another subnet. So A sends the frame to its gateway, 10.1.10.1. Every leaf has that address and the same MAC address for it, so L1 takes the frame itself.`, [{ kind: 'dot', legs: [{ from: h, to: l }], pk: base() }], { way: reply ? 'back' : 'out' });
      const way = { way: reply ? 'back' : 'out' };
      /* 1. No route at all */
      if (!host && !net) { const why = sym ? `L2 has no L3 VNI, so it announces B without one, and L1 can’t put B into the VRF` : `${l} has no VLAN ${to === 'A' ? 10 : 20}, and asymmetric routing needs the destination’s VLAN on the first leaf`;
        add(`${l} finds no route to ${D.ip} in the VRF and drops the ${name}. ${why}.`, [{ kind: 'dot', legs: [], pk: base(), die: { at: l, to: 'S1' } }], way); return false; }
      /* 2. Symmetric, when the leaf doesn't have the VLAN or knows the host */
      if (host || net.code === 'B') {
        const inner = pk('ping', h, 63, RMAC[l], RMAC[o], { reply, to }), legs = wrap(l, o, L3VNI, inner);
        if (size + OVER > limit) { add(`${l} finds B’s route and wraps the ${size}-byte packet. That makes ${size + OVER}, which doesn’t fit through a link with an MTU of ${limit}. A leaf must not fragment VXLAN, so the packet is lost. A small ping would pass.`, [{ kind: 'dot', legs: [], pk: base(), die: { at: l, to: legs[0].to } }], way); return false; }
        add(`${l} finds ${host ? `the host route ${host.net}, which came with ${o}’s type 2 route` : `only the subnet ${net.net}, from ${o}’s type 5 route`}. It routes the ${name} once, into the VRF’s own VNI, ${L3VNI}. The inner destination MAC is ${o}’s router MAC, because the inner frame has to be addressed to somebody.`, [{ kind: 'dot', legs, pk: inner }], way);
        if (!known[to]) { known[to] = true; add(`${o} removes the wrapper and routes into VLAN 20, but it has never heard of B. It asks with ARP on its own ports. B answers, and ${o} announces B in a type 2 route.`, [{ kind: 'dot', legs: [{ from: o, to }], pk: { kind: 'arp', op: 1, h: 'GW', who: to } }, { kind: 'dot', legs: [null, { from: to, to: o }], pk: { kind: 'arp', op: 2, h: to, who: 'GW' } }, { kind: 'slip', text: 'type 2', short: 'T2', legs: [null, null, { from: o, to: 'S1' }], route: { type: 2, from: o, host: to } }, { kind: 'slip', text: 'type 2', short: 'T2', legs: [null, null, null, { from: 'S1', to: l }], route: { type: 2, from: o, host: to } }], way); }
        add(`${o} sees its own router MAC, removes the wrapper and routes a second time, from the VRF into VLAN ${to === 'A' ? 10 : 20}. Both leaves routed, so the TTL is 62.${reply ? ' The same VNI carried both directions.' : ''}`, [{ kind: 'dot', legs: [{ from: o, to }], pk: pk('ping', h, 62, GW, D.mac, { reply, to }) }], way);
        return true;
      }
      /* 3. The leaf has the destination's VLAN, so it routes and bridges there. In a symmetric fabric this happens only before the host route exists. */
      const vni = VNI[to];
      if (!known[to]) {
        const ask = { kind: 'arp', op: 1, h: 'GW', who: to }; known[to] = true;
        add(`${l} has VLAN 20 itself, but no route for B. So it asks with ARP, and a copy goes to L2 in VNI ${vni}. B answers the gateway’s MAC address. L2 has that address too, so it keeps the answer, and L1 never sees it.`, [{ kind: 'dot', legs: [...wrap(l, o, vni, { kind: 'arp', h: 'GW' }), { from: o, to }], pk: ask }, { kind: 'dot', legs: [null, null, null, { from: to, to: o }], pk: { kind: 'arp', op: 2, h: to, who: 'GW' } }], way);
        add(`What helps L1 is the type 2 route that L2 now sends for B. It carries both addresses. Without the IP address in it, L1 would keep asking.`, [{ kind: 'slip', text: 'type 2', short: 'T2', legs: [{ from: o, to: 'S1' }, { from: 'S1', to: l }], route: { type: 2, from: o, host: to } }], way);
        if (sym) return finish(h, l, o, to, name, reply, way);
      }
      const inner = pk('ping', h, 63, GW, D.mac, { reply, to }), legs = wrap(l, o, vni, inner);
      if (size + OVER > limit) { add(`${l} routes the packet and wraps it. ${size} bytes plus ${OVER} is ${size + OVER}, which doesn’t fit through a link with an MTU of ${limit}. A leaf must not fragment VXLAN, so the packet is lost. A small ping would pass.`, [{ kind: 'dot', legs: [], pk: base(), die: { at: l, to: legs[0].to } }], way); return false; }
      add(`${l} has VLAN ${to === 'A' ? 10 : 20} itself. It routes there, addresses the frame to ${to}’s own MAC address and bridges it through VNI ${vni}, the destination’s segment.`, [{ kind: 'dot', legs, pk: inner }], way);
      add(`${o} only bridges. It finds ${to}’s MAC address on its port and doesn’t look at the IP header, so the TTL stays at 63.${reply ? ` The ${name} used VNI 10010 and the ping used VNI 10020. That is why it is called asymmetric.` : ''}`, [{ kind: 'dot', legs: [{ from: o, to }], pk: inner }], way);
      return true;
    }
    function finish(h, l, o, to, name, reply, way) {
      const inner = pk('ping', h, 63, RMAC[l], RMAC[o], { reply, to }), D = IRB[to];
      add(`Now L1 has the host route ${D.ip}/32. It is more specific than L1’s own VLAN 20, so the ping takes the L3 VNI ${L3VNI}, with L2’s router MAC inside.`, [{ kind: 'dot', legs: wrap(l, o, L3VNI, inner), pk: inner }], way);
      add(`${o} sees its own router MAC, removes the wrapper and routes a second time, into VLAN 20. Both leaves routed, so the TTL is 62.`, [{ kind: 'dot', legs: [{ from: o, to }], pk: pk('ping', h, 62, GW, D.mac, { reply, to }) }], way); return true;
    }
    return !oneWay('A') ? res(false, 'out') : !oneWay('B') ? res(false, 'back') : res(true);
  }

  /* ---- Figure 3. A MAC address changes leaves. s: { what: 'move' | 'quiet' | 'twice', seq: 'on' | 'off' } ----
     L1 and L2 may have the host, L3 has a client that keeps sending to it. */
  const VM = { ip: '10.1.10.50', mac: '02:00:00:00:0d:0d' }, CLIENT = { ip: '10.1.10.13', mac: HOST.C.mac };
  function better(a, b, seq) { if (seq && a.seq !== b.seq) return a.seq > b.seq ? a : b; return a.from < b.from ? a : b; }
  function move(s) {
    const seq = s.seq === 'on', ev = [], routes = {}, local = { L1: true, L2: false }, seen = { L1: 'port', L2: 'none', L3: 'none' }; let n = 0, held = {};
    const best = () => { const rs = Object.values(routes); return rs.length ? rs.reduce((a, b) => better(a, b, seq)) : null; };
    const st = () => { const b = best(); return { L1: local.L1 ? 'port' : b && b.from !== 'L1' ? 'at ' + b.from : 'none', L2: local.L2 ? 'port' : b && b.from !== 'L2' ? 'at ' + b.from : 'none', L3: b ? 'at ' + b.from : 'none' }; };
    /* A leaf changes its mind only when a message reaches it. */
    const add = (note, o = {}) => { const s = st(); for (const l of o.from && !o.data ? [o.from, o.to] : o.data ? [] : local.L2 ? ['L2'] : []) seen[l] = s[l]; if ((o.to === 'L3' && !o.data) || o.frozen) held = JSON.parse(JSON.stringify(routes)); ev.push({ note, state: { ...seen }, held, best: best(), local: { ...local }, ...o }); };
    const say = (l, note, o = {}) => { const r = { from: l, seq: n, type: 2 }; routes[l] = r; const rest = l === 'L1' ? ['L2', 'L3'] : ['L1', 'L3'], lab = seq && n ? `type 2, sequence ${n}` : 'type 2', short = seq && n ? `T2 seq ${n}` : 'type 2';
      rest.forEach((to, i) => add(i ? o.second || note : note, { from: l, to, label: lab, short, pkt: { route: { ...r }, to } })); };
    const gone = (l, note) => { delete routes[l]; ['L1', 'L2', 'L3'].filter(x => x !== l).forEach(to => add(note, { from: l, to, label: 'withdraw', short: 'withdraw', pkt: { route: { from: l }, to, gone: true } })); };
    const ping = (ok, note) => { const b = best(); add(note, { from: 'L3', to: b.from, label: 'frame for M', short: 'frame', data: true, drop: !ok, pkt: { data: true, at: b.from } }); };
    say('L1', 'The virtual machine M runs behind L1. L1 announces it with a type 2 route. No sequence number is sent, and that counts as 0.');
    ping(true, 'A client behind L3 sends to M. L3 has one route, so the frame goes to L1 and arrives.');
    if (s.what === 'move') {
      local.L2 = true; add('M moves to a server behind L2 and says so with a gratuitous ARP. L2 sees on a port of its own a MAC address that BGP places behind L1.');
      local.L1 = false; n = 1;
      if (seq) { say('L2', 'L2 takes the highest sequence number it has seen, adds one and announces M with sequence 1. L1 learns that M has left.', { second: 'L3 now has two routes for the same MAC address. Sequence 1 is higher than 0, so it switches to L2.' });
        gone('L1', 'L1 withdraws its own route, because someone has a newer one. That tidies up. The traffic had already moved.'); ping(true, 'The next frame goes to L2 and arrives. The outage lasted from the move until L3 received the new route.'); return { s, ev, ok: true }; }
      local.L1 = true; n = 0; say('L2', 'Suppose there were no sequence number. L2 announces M, and the route looks just like L1’s.', { second: 'L3 has two equal routes for one MAC address. BGP falls back to a tiebreaker that knows nothing about time: the lower address, which is L1’s.' });
      ping(false, 'L3 keeps sending to L1. M isn’t there anymore, so the frame is lost. This lasts until L1 forgets M and withdraws its route.'); return { s, ev, ok: false };
    }
    if (s.what === 'quiet') {
      local.L1 = true; add('M moves to a server behind L2 and says nothing. L2 has seen no frame from it, so it has nothing to announce. BGP can only repeat what a leaf has noticed.', { quiet: true });
      ping(false, 'L3 still sends to L1, as its route says. M isn’t there, so the frame is lost. A sequence number can’t help, because there is no second route.');
      n = seq ? 1 : 0; local.L2 = true;
      if (seq) { local.L1 = false; say('L2', 'At last M sends a frame, and L2 notices it. L2 announces M with sequence 1.', { second: 'L3 switches to L2. The outage lasted as long as M was silent. That is why hypervisors send a frame in the name of a machine that has just moved.' }); gone('L1', 'L1 withdraws its old route.'); ping(true, 'The next frame arrives.'); return { s, ev, ok: true }; }
      say('L2', 'At last M sends a frame, and L2 notices it. L2 announces M, without a number.', { second: 'L3 now has two equal routes and keeps the one with the lower address, L1’s.' }); ping(false, 'So L3 keeps sending to L1, and the frame is lost. That lasts until L1 forgets M and withdraws its route.'); return { s, ev, ok: false };
    }
    /* The same MAC address on two machines that both talk. */
    add('Someone clones M and starts the copy behind L2, with the same MAC and IP address. Both machines send frames.'); local.L2 = true;
    if (!seq) { say('L2', 'L2 announces the MAC address too. Without a number, nobody can tell a move from a copy.', { second: 'L3 has two equal routes and keeps the one with the lower address, L1’s. The copy can’t be reached, and no leaf reports anything.' }); ping(true, 'Frames go to the machine behind L1, whichever one the client meant.'); return { s, ev, ok: true }; }
    for (const [l, a, b] of [['L2', 'L2 hears the MAC address on its port, takes it for a move and announces sequence 1.', 'L3 switches to L2.'], ['L1', 'But the first machine is still there and talks. L1 takes that for a move back and announces sequence 2.', 'L3 switches back to L1.'], ['L2', 'The copy talks again. Sequence 3.', 'L3 switches once more. Each machine gets part of the traffic, and connections break at random.']]) { n++; routes[l === 'L1' ? 'L2' : 'L1'] && delete routes[l === 'L1' ? 'L2' : 'L1']; say(l, a, { second: b }); }
    n = 9; delete routes.L1; routes.L2 = { from: 'L2', seq: 9, type: 2 }; add('It goes on like this. The standard’s defaults end it: a leaf that notices five moves within 180 seconds calls the address a duplicate, warns the operator and stops announcing it. The number is at 9 by then.', { frozen: true });
    return { s, ev, ok: false };
  }
  const api = { LEAVES, AS, L3VNI, OVER, LO, VTEP, HOST, GW, RMAC, B20, IRB, VNI, NETS, VM, CLIENT, flow, spine, learn, irb, move, better };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Evpn = api;
})(typeof self !== 'undefined' ? self : this);
