/* L3VPN: two customers over one core, a set of VRFs with route targets at a reflector, and one AS at two sites. No drawing code.
   Rules: RFC 4364 (import by route target, best path per route distinguisher and prefix, the label chosen by the PE), RFC 4271 (own AS in the path). */
(function (root) {
  /* ---- Figure 1: PE1 and PE2 with VRFs CUST-A and CUST-B ---- */
  const N = { PE1: 1, P1: 2, P2: 3, PE2: 4 }, RS = Object.keys(N), LO = Object.fromEntries(RS.map(r => [r, '10.255.0.' + N[r]])), AS = 65000;
  const RT = { A: '65000:10', B: '65000:20' }, CEAS = { A1: 65011, A2: 65012, B1: 65021, B2: 65022 }, SITE = { PE1: 1, PE2: 2 }, NEXT = { PE1: ['PE1', 'P1', 'P2', 'PE2'], PE2: ['PE2', 'P2', 'P1', 'PE1'] };
  const net = site => `10.${site}.0.0/16`, host = site => `10.${site}.0.10`, vpnLabel = (pe, c) => 100 * N[pe] + (c === 'A' ? 10 : 20), far = pe => (pe === 'PE1' ? 'PE2' : 'PE1');
  function state(fault) {
    const vrf = () => ({ A: { rd: RT.A, imp: [RT.A], exp: [RT.A] }, B: { rd: RT.B, imp: [RT.B], exp: [RT.B] } }), n = { vrf: { PE1: vrf(), PE2: vrf() }, comm: { PE1: true, PE2: fault !== 'community' }, ldp: fault !== 'ldp' };
    if (fault === 'typo') n.vrf.PE1.A.imp = ['65000:100']; if (fault === 'leak') n.vrf.PE1.A.imp = [RT.B];
    return n;
  }
  const sent = (n, pe) => ['A', 'B'].map(c => ({ pe, cust: c, rd: n.vrf[pe][c].rd, prefix: net(SITE[pe]), rts: n.comm[pe] ? n.vrf[pe][c].exp : [], label: vpnLabel(pe, c), nh: LO[pe], as: CEAS[c + SITE[pe]] }));
  /* The route that VRF c on pe takes from the other PE, or null. */
  const install = (n, pe, c) => sent(n, far(pe)).find(r => r.rts.some(t => n.vrf[pe][c].imp.includes(t))) || null;
  const transport = (n, r, dest) => { const way = NEXT[far(dest)], i = way.indexOf(r), nh = way[i + 1]; if (!n.ldp && [r, nh].sort().join() === 'P1,P2') return { nh, out: 'none' }; return { nh, out: nh === dest ? 'pop' : 100 * N[nh] + N[dest] }; };
  /* A host behind the CE sends to the other site's network. */
  function walk(n, c, site, kind, seq = 1) {
    const ce = c + site, pe = site === 1 ? 'PE1' : 'PE2', hops = [], base = { kind, seq, src: host(site), dst: host(3 - site) }, r = install(n, pe, c), end = (at, why, to) => ({ hops, at, why, to, ok: why === 'arrives' && at === c + (3 - site), cust: c, site });
    if (!r) return end(ce, 'no route');
    hops.push({ from: ce, to: pe, op: 'ce', pkt: { ...base, ttl: 63, labels: [] } });
    let e = transport(n, pe, r.pe), at = pe, ttl = 62, stack = [e.out, r.label]; 
    hops.push({ from: pe, to: e.nh, op: 'push', pkt: { ...base, ttl, labels: stack.map(label => ({ label, ttl })) } }); at = e.nh; let lt = ttl;
    while (at !== r.pe) { e = transport(n, at, r.pe); if (e.out === 'none') return end(at, 'no label', e.nh); lt--; stack = e.out === 'pop' ? [r.label] : [e.out, r.label]; hops.push({ from: at, to: e.nh, op: e.out === 'pop' ? 'pop' : 'swap', pkt: { ...base, ttl, labels: stack.map((label, i) => ({ label, ttl: i === stack.length - 1 && stack.length > 1 ? ttl : lt })) } }); at = e.nh; }
    const out = r.cust + SITE[r.pe]; hops.push({ from: r.pe, to: out, op: 'vrf', pkt: { ...base, ttl: lt - 1, labels: [] } });
    return end(out, 'arrives');
  }
  function path({ fault }) {
    const n = state(fault), steps = [], add = (note, x = {}) => steps.push({ note, msgs: [], hops: [], ...x }), got = { A: install(n, 'PE1', 'A'), B: install(n, 'PE1', 'B') }, both = got.A && got.B;
    const word = { typo: 'a target nobody sends, 65000:100', leak: 'customer B’s target, 65000:20, by mistake' }[fault];
    add('Both customers use the same network at site 2. A2 and B2 each announce 10.2.0.0/16 to PE2 with ordinary BGP. PE2 keeps each route in the VRF of the port it came from.', { msgs: ['A', 'B'].map(c => ({ kind: 'ce', cust: c, way: [c + 2, 'PE2'] })), stage: 0 });
    add(`PE2 sends both routes to PE1 as VPNv4 routes. Each has its own route distinguisher in front and its own label, 410 for A and 420 for B.${n.comm.PE2 ? ' The route target goes along as an extended community.' : ' But this session doesn’t send extended communities, so the route targets are missing.'}`, { msgs: ['A', 'B'].map(c => ({ kind: 'vpn', cust: c, way: NEXT.PE2 })), stage: 1 });
    add({ none: 'PE1 compares targets. CUST-A imports 65000:10 and CUST-B imports 65000:20, so each VRF takes one route. PE1 announces it to A1 and to B1 as plain IPv4.',
      ldp: 'PE1 compares targets, and each VRF takes one route. The BGP session needs no labels, so A1 and B1 get their routes and everything looks healthy.',
      typo: `On PE1, CUST-A imports ${word}. A’s route matches no VRF, and PE1 throws it away without a log message. Only B1 gets a route.`,
      leak: `On PE1, CUST-A imports ${word}. So both VRFs take B’s route, and A’s own route is thrown away. A1 gets 10.2.0.0/16, and nothing looks wrong.`,
      community: 'Neither route carries a target, so no VRF on PE1 wants them. PE1 throws both away. The session is up and the counter of received prefixes stays at zero.' }[fault], { msgs: ['A', 'B'].filter(c => got[c]).map(c => ({ kind: 'pe', cust: c, way: ['PE1', c + 1] })), stage: 2 });
    const f = walk(n, 'A', 1, 'ping'), whole = f.why === 'arrives';
    if (!f.hops.length) add('A host behind A1 pings 10.2.0.10. A1 has no route, so the packet never reaches the provider.', { walks: [f] });
    else {
      const text = { ce: () => `A host behind A1 pings ${f.hops[0].pkt.dst}. The packet reaches PE1 on a port that belongs to CUST-A, so PE1 looks only in that table.`,
        push: h => `PE1 finds next hop 10.255.0.4 and pushes two labels. The inner one, ${h.pkt.labels[1].label}, is PE2’s number for this ${fault === 'leak' ? 'route, and it is B’s' : 'VPN route'}. The outer one, ${h.pkt.labels[0].label}, is P1’s label for reaching PE2.`,
        swap: h => `P1 swaps the outer label for ${h.pkt.labels[0].label}. It doesn’t look at the inner one, and it has no route to 10.2.0.0/16.`,
        pop: h => `P2 is the last router before PE2, so it pops the outer label. ${h.pkt.labels[0].label} is now on top.`,
        vrf: h => (fault === 'leak' ? 'PE2 sees 420 and does as it was told: remove it and send the packet to B2. Customer A’s packet is now inside customer B’s network.' : 'PE2 chose 410 itself, so it knows what it means: customer A, out to A2. It removes the label and sends plain IP. The address alone couldn’t have told it which customer.') };
      f.hops.forEach(h => add(text[h.op](h), { hops: [h], walks: [f] }));
    }
    if (f.why === 'no label') add('LDP isn’t running between P1 and P2, so P1 has no label to swap to. P1 can’t route the packet either, because the address means nothing outside the VRF. The packet is lost.', { dead: { at: f.at, to: f.to }, walks: [f] });
    if (fault === 'typo') { const g = walk(n, 'A', 2, 'ping', 2); add('In the other direction the import is right, so a ping from A2 does arrive at A1. The answer dies there, because A1 still has no route. One wrong import breaks both directions.', { hops: g.hops, walks: [g] }); }
    if (whole) { const b = walk(n, fault === 'leak' ? 'B' : 'A', 2, 'reply'); add(fault === 'leak' ? 'B’s host answers 10.1.0.10. In CUST-B that address is behind B1, so the reply goes to B1. A’s user sees a timeout, and B’s host gets traffic from a stranger.' : 'The reply uses PE1’s own label for customer A, 110, under the transport labels for PE1. It is a separate path and can fail alone.', { hops: b.hops, walks: [b] }); }
    const b = walk(n, 'B', 1, 'ping', 3);
    add(b.ok ? `A host behind B1 pings with ${fault === 'none' ? 'exactly the same addresses. Only the inner label differs, 420 instead of 410, and the packet ends at B2' : 'the same addresses, and it arrives at B2. Customer B has nothing to report'}.` : fault === 'ldp' ? 'Customer B is cut off too. The PEs can still ping each other’s loopbacks, because that needs no label. Check the label path, not the ping.' : 'B1 has no route either. Every VPN between these two PEs is gone in one direction, and that points to the session, not to a VRF.', { hops: b.hops, dead: b.why === 'no label' ? { at: b.at, to: b.to } : null, walks: [b] });
    steps.forEach(x => { x.stage ??= 3; });
    return { n, steps, got, both };
  }

  /* ---- Figure 2: four VRFs, one reflector ---- */
  const PES = ['PE1', 'PE2', 'PE3', 'PE4'], RTS = ['100', '200', '300'], ID = { PE1: '10.255.0.11', PE2: '10.255.0.12', PE3: '10.255.0.13', PE4: '10.255.0.14', RR: '10.255.0.100' };
  const V = (cust, site, rd, imp, exp, role = '') => ({ cust, site, rd, imp, exp, role });
  const PRESET = {
    any: () => ({ PE1: V('A', 1, 1, ['100'], ['100']), PE2: V('A', 2, 1, ['100'], ['100']), PE3: V('A', 3, 1, ['100'], ['100']), PE4: V('A', 4, 1, ['100'], ['100']) }),
    hub: () => ({ PE1: V('A', 1, 1, ['200'], ['100'], 'hub'), PE2: V('A', 2, 1, ['100'], ['200']), PE3: V('A', 3, 1, ['100'], ['200']), PE4: V('A', 4, 1, ['100'], ['200']) }),
    shared: () => ({ PE1: V('S', 9, 9, ['100', '200'], ['300'], 'services'), PE2: V('A', 1, 1, ['100', '300'], ['100']), PE3: V('A', 2, 1, ['100', '300'], ['100']), PE4: V('B', 3, 2, ['200', '300'], ['200']) }),
    two: () => ({ PE1: V('A', 1, 1, ['100'], ['100']), PE2: V('A', 2, 1, ['100'], ['100']), PE3: V('B', 1, 2, ['200'], ['200']), PE4: V('B', 2, 2, ['200'], ['200']) }),
    dual: () => ({ PE1: V('A', 1, 1, ['100'], ['100']), PE2: V('A', 1, 1, ['100'], ['100']), PE3: V('A', 2, 1, ['100'], ['100']), PE4: V('A', 3, 1, ['100'], ['100']) }) };
  const rdOf = v => `65000:${v.rd}`, same = (a, b) => a.cust === b.cust && a.site === b.site;
  function vpn(vrfs) {
    const all = PES.map((pe, i) => ({ pe, rd: rdOf(vrfs[pe]), prefix: net(vrfs[pe].site), rts: vrfs[pe].exp, label: 100 * (i + 1) + 10, nh: ID[pe], cust: vrfs[pe].cust })), kept = [], hidden = [];
    /* Everything else ties, so the lowest router ID wins. The reflector passes on only that route. */
    for (const r of all) { const w = kept.find(k => k.rd === r.rd && k.prefix === r.prefix); if (w) hidden.push({ ...r, by: w.pe }); else kept.push(r); }
    const table = {}, reach = {};
    for (const pe of PES) table[pe] = kept.filter(r => r.pe !== pe && r.rts.some(t => vrfs[pe].imp.includes(t)));
    const look = (pe, site) => (vrfs[pe].site === site ? pe : table[pe].find(r => r.prefix === net(site))?.pe || null);
    for (const x of PES) { reach[x] = {}; for (const y of PES) {
      if (x === y) continue; if (vrfs[x].site === vrfs[y].site) { reach[x][y] = { how: 'same' }; continue; }
      const t = look(x, vrfs[y].site); if (!t) { reach[x][y] = { how: 'no' }; continue; }
      /* The address leads to another place. If that is the sender's own customer, the two customers are simply apart. */
      if (!same(vrfs[t], vrfs[y])) { reach[x][y] = vrfs[t].cust === vrfs[x].cust ? { how: 'no' } : { how: 'wrong', to: t }; continue; }
      const u = look(t, vrfs[x].site); reach[x][y] = { how: !u ? 'one way' : same(vrfs[u], vrfs[x]) ? 'yes' : 'lost reply', to: t, back: u };
    } }
    return { all, kept, hidden, table, reach, vrfs };
  }
  const list = a => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  function targets(vrfs, look) {
    const m = vpn(vrfs), v = vrfs[look], at = m.table[look], r = m.reach[look], by = h => PES.filter(y => y !== look && r[y].how === h), notes = [];
    notes.push(`Each PE puts its route distinguisher in front of its network and attaches its export targets. ${look} sends ${rdOf(v)}:${net(v.site)} ${v.exp.length ? `with target${v.exp.length > 1 ? 's' : ''} ${list(v.exp)}` : 'with no target, so nobody can import it'}.`);
    const own = m.hidden.map(h => ({ h, w: m.all.find(k => k.pe === h.by) })), clash = own.find(o => o.h.cust !== o.w.cust), dual = own.find(o => o.h.cust === o.w.cust);
    notes.push(clash ? `${clash.w.pe} and ${clash.h.pe} sent the same distinguisher and the same network, so the reflector takes them for two paths of one route. It passes on ${clash.w.pe}’s and hides ${clash.h.pe}’s, although they belong to different customers.`
      : dual ? `${dual.w.pe} and ${dual.h.pe} serve the same site and sent the same route. The reflector passes on only its best, ${dual.w.pe}’s. The other PEs don’t know that ${dual.h.pe} is a second way in.`
        : 'All four routes look different to the reflector, so it passes on all of them. It ignores the targets and needs no VRF itself.');
    const twice = at.filter((x, i) => at.some((y, j) => j !== i && y.prefix === x.prefix));
    notes.push(!v.imp.length ? `${look} imports nothing. Its VRF knows only its own site.` : !at.length ? `${look} imports ${list(v.imp)}. No route from the reflector carries that, so the VRF knows only its own site.`
      : `${look} imports ${list(v.imp)}, so it takes the route${at.length > 1 ? 's' : ''} from ${list(at.map(x => x.pe))}.${twice.length ? (twice.every(x => x.cust === twice[0].cust) ? ' It has two paths to one site, and can use the second at once if the first fails.' : ' Two customers’ networks are the same here, so the VRF can use only one of them.') : ''}`);
    const parts = [by('yes').length && `${look}’s site reaches ${list(by('yes'))}`, by('no').length && `${look} can’t reach ${list(by('no')).replace(' and ', ' or ')}`, by('one way').length && `pings to ${list(by('one way'))} arrive, but no route leads back`, by('wrong').length && `pings meant for ${list(by('wrong'))} go to ${r[by('wrong')[0]].to}, another customer`, by('lost reply').length && `replies from ${list(by('lost reply'))} go to another customer`].filter(Boolean);
    notes.push(parts.map(x => x[0].toUpperCase() + x.slice(1)).join('. ') + '.' + (by('same').length ? ` ${list(by('same'))} ${by('same').length > 1 ? 'have' : 'has'} the same network as ${look}.` : ''));
    return { ...m, notes };
  }

  /* ---- Figure 3: both CEs in AS 65010 ---- */
  function pece({ fix, soo, site }) {
    const one = site === 'one', on = soo === 'on', mark = { A1: '65000:1', A2: one ? '65000:1' : '65000:2' }, ev = [], add = e => ev.push(e);
    add({ from: 'A2', to: 'PE2', label: 'path 65010', short: '65010', pkt: 'ce', path: [65010], state: { PE2: '65010' }, note: `A2 announces 10.2.0.0/16. Its AS, 65010, is the whole path. ${one ? 'A1 is a second router of the same site, with its own link to PE1.' : 'A1 is another site of this customer and uses the same AS number.'}` });
    add({ from: 'PE2', to: 'PE1', label: on ? `path 65010, origin ${mark.A2}` : 'path 65010', short: on ? `site ${mark.A2.split(':')[1]}` : '65010', pkt: 'vpn', path: [65010], soo: on ? mark.A2 : null, state: { PE1: '65010' }, note: `PE2 passes it to PE1 as a VPN route. Inside the provider the path doesn’t change.${on ? ` PE2 also adds the site of origin that belongs to A2’s port, ${mark.A2}.` : ''}` });
    const stop = on && one, path = fix === 'override' ? [65000, 65000] : [65000, 65010], ok = !stop && fix !== 'none';
    if (stop) add({ state: { PE1: 'not sent' }, note: 'The port to A1 has the same site of origin, 65000:1. PE1 sees that the route came from this very site and doesn’t send it back. This works whatever the AS path says.' });
    else add({ from: 'PE1', to: 'A1', label: `path ${path.join(' ')}`, short: path.map(x => String(x).slice(-2)).join(' '), drop: fix === 'none', pkt: 'pe', path, state: { A1: fix === 'none' ? 'refused' : 'accepted' }, note: fix === 'none' ? `PE1 adds 65000 and sends the route on. A1 finds its own number, 65010, in the path. It takes that for a loop and drops the route.${one ? ' Here that is right: the network is in its own site.' : ''}`
      : fix === 'override' ? 'PE1 replaces every 65010 in the path with 65000 before adding its own number. A1 finds nothing of its own and accepts the route.' : 'PE1 sends the path unchanged. A1 has been told to accept its own number once, so it takes the route. The change was made on the customer’s router, not on the provider’s.' });
    if (!ok && !one) add({ state: { A1: 'no route' }, note: 'A host behind A1 pings 10.2.0.10, and A1 has no route. All sessions are up. PE1 even lists the route as sent to A1, so the provider sees no fault.' });
    else if (!ok) { add({ from: 'A1', to: 'A2', data: true, label: 'ping, inside the site', short: 'inside', pkt: 'in', note: `A1 already knows 10.2.0.0/16 by OSPF from A2, so traffic stays inside the site. ${stop ? 'The mark did its job.' : 'The AS check protected the site from its own route.'}` }); }
    else {
      const hop = (from, to, label, note) => add({ from, to, data: true, label, short: from === 'A1' ? ' ' : label, pkt: 'data', note });
      if (one) { hop('A1', 'PE1', 'ping', 'A1 now has two routes to 10.2.0.0/16. The one from PE1 is eBGP with distance 20, and it beats OSPF with 110. So A1 sends traffic for its own site to the provider.'); hop('PE1', 'PE2', 'ping', 'The packet crosses the whole provider core.'); hop('PE2', 'A2', 'ping', 'It comes back into the site it started from. The user notices only that it is slow. If A2 loses the network, the old route can also circle for a while. Turn on site of origin.'); }
      else { hop('A1', 'PE1', 'ping', 'A1 has a route, so a ping to 10.2.0.10 goes to PE1.'); hop('PE1', 'PE2', 'ping', 'It crosses the core under two labels, as in the figure before.'); hop('PE2', 'A2', 'ping', `It arrives. The reply needs the same fix in the other direction, ${fix === 'override' ? 'on PE2’s session to A2' : 'on A2'}.${on ? ' The two sites have different marks, so site of origin changes nothing here.' : ''}`); }
    }
    return { ev, ok, stop, path, mark, one, on };
  }
  const api = { N, RS, LO, AS, RT, CEAS, SITE, NEXT, net, host, vpnLabel, far, state, sent, install, transport, walk, path, PES, RTS, ID, PRESET, rdOf, vpn, targets, pece };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.L3vpn = api;
})(typeof self !== 'undefined' ? self : this);
