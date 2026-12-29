/* DMVPN: three phases, NHRP registration and hub failure. No drawing code.
   first() follows two pings from A to B, reg() is a ladder between a spoke and its hub, hub() is what survives a dead hub. */
(function (root) {
  const TUN = { HUB: '10.0.0.1', H1: '10.0.0.1', H2: '10.0.0.2', S1: '10.0.0.11', S2: '10.0.0.12', S3: '10.0.0.13' };
  const PUB = { HUB: '192.0.2.1', H1: '192.0.2.1', H2: '192.0.2.129', S1: '198.51.100.11', S2: '203.0.113.12', S3: '203.0.113.33' };
  const LAN = { HUB: '10.10.0.0/24', S1: '10.10.1.0/24', S2: '10.10.2.0/24', S3: '10.10.3.0/24' }, HOST = { A: '10.10.1.10', B: '10.10.2.20', C: '10.10.3.30' };
  const SUM = '10.10.0.0/16', HOLD = 300, NEW2 = '203.0.113.77', KEY = 100, WORD = 'wan-demo';
  /* EIGRP classic metric from the slowest bandwidth in kbit/s and the summed delay in tens of microseconds. IOS tunnel defaults: 100 kbit/s, 50 ms. */
  const metric = (kbit, delay) => 256 * (Math.floor(1e7 / kbit) + delay), VIA_HUB = metric(100, 5000 + 5000 + 1), SUMMARY = metric(100, 5000 + 1);

  /* What S1 knows about B's network. routes: 'sum' (summary from the hub), 'hub' (each LAN, hub as next hop), 'keep' (each LAN, original next hop). */
  const ribOf = routes => (routes === 'sum' ? [{ code: 'D', net: SUM, via: TUN.HUB, metric: SUMMARY }] : ['S2', 'S3'].map(s => ({ code: 'D', net: LAN[s], via: routes === 'keep' ? TUN[s] : TUN.HUB, metric: VIA_HUB })));
  const best = rib => rib.filter(r => [LAN.S2, SUM].includes(r.net)).sort((a, b) => b.net.split('/')[1] - a.net.split('/')[1])[0];

  /* phase 1..3. miss: 'none', 'redirect' (not on the hub) or 'shortcut' (not on S1). Only phase 3 uses either. */
  function first({ phase, routes, miss = 'none' }) {
    const ev = [], base = ribOf(routes), mgre = phase > 1; let rib = base, cache = [{ ip: TUN.HUB, len: 32, nbma: PUB.HUB, type: 'static' }];
    const cef = () => { const r = best(rib), hop = r.over || r.via, m = mgre ? cache.find(c => c.ip === hop) || cache.find(c => c.next === hop) : null; return { route: r.net, via: hop, nbma: mgre ? (m ? m.nbma : null) : PUB.HUB }; };
    const add = (note, o = {}) => ev.push({ note, rib, cache, cef: cef(), ...o });
    const data = (from, to, seq, ttl) => ({ kind: 'data', from, to, src: HOST.A, dst: HOST.B, seq, ttl }), nh = best(base).via;
    const how = { sum: `S1 has one route for all sites, ${SUM} through HUB.`, hub: `S1 has a route for every site, all with HUB as the next hop.`, keep: `S1 has a route for every site, each with that site’s own router as the next hop.` }[routes];
    add(`${how} ${mgre ? 'It has one NHRP mapping, for HUB.' : 'Its tunnel is point to point, so every packet goes to HUB’s public address.'} A pings B.${phase < 3 && miss !== 'none' ? ' Redirect and shortcut belong to phase 3, so leaving one out changes nothing here.' : ''}`);
    const viaHub = (seq, one, two) => { add(one, { path: ['A', 'S1', 'NET', 'HUB'], pkt: data('S1', 'HUB', seq, 63) }); add(two, { path: ['HUB', 'NET', 'S2', 'B'], pkt: data('HUB', 'S2', seq, 62) }); };
    const direct = note => add(note, { path: ['A', 'S1', 'NET', 'S2', 'B'], pkt: data('S1', 'S2', 2, 63), direct: true });
    if (!mgre) {
      viaHub(1, routes === 'keep' ? `The route names S2, ${TUN.S2}, but that doesn’t matter. A point-to-point tunnel has one far end, and it is HUB.` : `S1 puts the ping in GRE and addresses it to HUB.`, `HUB takes the ping out of the tunnel, looks up B’s network and sends it back out of the same tunnel interface to S2. It knows S2’s public address from S2’s registration.`);
      viaHub(2, 'Ping 2 takes the same way. S1 never asks for S2’s public address, because it couldn’t use the answer.', 'All traffic between sites crosses HUB’s internet link twice. That is phase 1 working as designed.');
    } else if (nh === TUN.S2) {
      viaHub(1, `The next hop is ${TUN.S2}, and S1 has no public address for it. It doesn’t hold the ping. It sends it by way of HUB.`, 'HUB forwards the ping to S2. The first packets always make this detour.');
      const q = { kind: 'req', src: 'S1', want: TUN.S2, id: 21 };
      add(`S1 also asks HUB: what is the public address of ${TUN.S2}? This is an NHRP resolution request.${phase === 3 ? ' With the original next hop in the route, phase 3 starts like phase 2.' : ''}`, { path: ['S1', 'NET', 'HUB'], pkt: { ...q, from: 'S1', to: 'HUB', hop: 255 } });
      add('HUB passes the question on to S2. The question carries S1’s own public address.', { path: ['HUB', 'NET', 'S2'], pkt: { ...q, from: 'HUB', to: 'S2', hop: 254 } });
      cache = [...cache, { ip: TUN.S2, len: 32, nbma: PUB.S2, type: 'dynamic' }];
      add(`S2 answers S1 directly: ${TUN.S2} is at ${PUB.S2}. The route already had the right next hop, so the mapping was all that was missing.`, { path: ['S2', 'NET', 'S1'], pkt: { kind: 'rep', from: 'S2', to: 'S1', src: 'S1', want: TUN.S2, len: 32, id: 21, hop: 255 } });
      direct('Ping 2 goes straight to S2. The route is the same as before. Only the mapping is new.');
    } else if (phase === 2) {
      viaHub(1, `The next hop is ${TUN.HUB}. S1 has a mapping for that, so nothing is missing and it has nothing to ask.`, 'HUB forwards the ping to S2 through the same tunnel interface.');
      viaHub(2, 'Ping 2 takes the same way, and so will every ping after it. S1 could send to S2, but its route never mentions S2.', 'Everything works and no log complains. The only signs are HUB’s full internet link and the extra delay.');
    } else {
      viaHub(1, `The next hop is ${TUN.HUB}, and S1 has a mapping for it. The ping goes to HUB.`, `HUB sends the ping on to S2 through the interface it came in on. ${miss === 'redirect' ? 'Without redirect, HUB doesn’t tell anyone.' : 'That is the sign that S1 could have sent it directly.'}`);
      if (miss !== 'redirect') {
        const no = miss === 'shortcut';
        add(`HUB tells S1 with an NHRP redirect. It includes the ping, so that S1 knows which destination it is about.${no ? ' S1 has shortcuts turned off, so it changes nothing.' : ''}`, { path: ['HUB', 'NET', 'S1'], pkt: { kind: 'redirect', from: 'HUB', to: 'S1', about: data('S1', 'HUB', 1, 63), hop: 255 } });
        if (!no) {
          const q = { kind: 'req', src: 'S1', want: HOST.B, id: 31 };
          add(`S1 asks who can reach ${HOST.B}. In phase 3 the question is about the destination itself, not about a next hop.`, { path: ['S1', 'NET', 'HUB'], pkt: { ...q, from: 'S1', to: 'HUB', hop: 255 } });
          add('HUB forwards the question along its own route to B, so it arrives at S2.', { path: ['HUB', 'NET', 'S2'], pkt: { ...q, from: 'HUB', to: 'S2', hop: 254 } });
          cache = [...cache, { ip: '10.10.2.0', len: 24, next: TUN.S2, nbma: PUB.S2, type: 'dynamic' }];
          rib = routes === 'sum' ? [...base, { code: 'H', net: LAN.S2, via: TUN.S2 }] : base.map(r => (r.net === LAN.S2 ? { ...r, over: TUN.S2 } : r));
          add(`S2 answers S1 directly: all of ${LAN.S2} is behind ${TUN.S2} at ${PUB.S2}. ${routes === 'sum' ? 'S1 adds a route of its own, marked H for NHRP. It is longer than the summary, so it wins.' : 'S1 already has this route, so it overrides the next hop and marks the route with %.'}`, { path: ['S2', 'NET', 'S1'], pkt: { kind: 'rep', from: 'S2', to: 'S1', src: 'S1', want: HOST.B, len: 24, id: 31, hop: 255 } });
          direct('Ping 2 goes straight to S2. EIGRP still says HUB. NHRP corrected it for this one site.');
        }
      }
      if (miss !== 'none') viaHub(2, `Ping 2 goes through HUB again. ${routes === 'sum' ? 'The summary is still S1’s only answer.' : 'The route still names HUB.'}`, 'B gets every ping, so users report nothing worse than a slow network.');
    }
    return { ev, works: ev[ev.length - 1].direct ? 'direct' : 'hub' };
  }

  /* S2 registers. HUB's mapping for S2 and S2's own state after every message. */
  const FAULTS = ['ok', 'key', 'auth', 'unique', 'move'];
  function reg(fault) {
    const ev = [], st = { HUB: '', S2: '' }; let map = null, addr = PUB.S2, id = 1, log = null;
    const add = (t, note, o = {}, HUB = st.HUB, S2 = st.S2) => { st.HUB = HUB; st.S2 = S2; ev.push({ t, note, ...o, state: { ...st }, map, addr, log }); };
    const ask = (t, note, o = {}, H, S) => { id++; add(t, note, { from: 'S2', to: 'HUB', label: 'Registration request', short: 'Register', pkt: { kind: 'regreq', from: 'S2', to: 'HUB', id, nbma: addr, key: fault === 'key' ? 200 : KEY, word: fault === 'auth' ? 'wan-dem0' : WORD, unique: fault !== 'move', hop: 255 }, ...o }, H, S); };
    const answer = (t, note, code, H, S) => add(t, note, { from: 'HUB', to: 'S2', label: code ? 'Registration reply, code 14' : 'Registration reply, success', short: code ? 'Refused, 14' : 'Accepted', pkt: { kind: 'regrep', from: 'HUB', to: 'S2', id, nbma: addr, key: KEY, word: WORD, unique: fault !== 'move', code, hop: 255 } }, H, S);
    let seq = 0;
    const ping = (t, one, two, o = {}) => { seq++; const pkt = { kind: 'data', src: HOST.A, dst: HOST.B, seq }; add(t, one, { from: 'S1', to: 'HUB', label: `Ping ${seq} for B`, short: `Ping ${seq}`, data: true, pkt: { ...pkt, from: 'S1', to: 'HUB', ttl: 63 }, drop: !two }); if (two) add(t, two, { from: 'HUB', to: 'S2', label: `Ping ${seq} for B`, short: `Ping ${seq}`, data: true, pkt: { ...pkt, from: 'HUB', to: 'S2', ttl: 62, nbma: o.nbma }, drop: o.drop }); };
    const good = () => { map = { nbma: addr, since: 0 }; };
    if (fault === 'unique' || fault === 'move') {
      good(); add(0, `S2 registered ${PUB.S2} a moment ago, and HUB keeps that for ${HOLD} seconds.`, {}, `.${PUB.S2.split('.')[3]}`, 'registered');
      addr = NEW2; add(20, `S2’s provider gives it a new public address, ${NEW2}. HUB still has the old one, and nothing on HUB looks wrong.`, {}, undefined, 'new address');
      ping(21, 'S1 sends a ping for B to HUB, as it always does.', `HUB sends it to S2’s old address, ${PUB.S2}. Nobody is there, or somebody else is.`, { nbma: PUB.S2, drop: true });
      if (fault === 'unique') {
        ask(25, `S2 registers from its new address. The request carries the unique flag, which IOS sets by default. It says: refuse anyone else who claims ${TUN.S2}.`);
        log = '%NHRP-3-PAKREPLY: Receive Registration Reply packet with error - unique address registered already(14)';
        answer(25, 'HUB can’t tell that this is the same S2, so it refuses with code 14, and S2 logs it. The flag that protects S2 from an impostor now locks S2 out.', 14, undefined, 'refused');
        map = null; log = null; add(HOLD, `After ${HOLD} seconds the old mapping expires. Until then S2 was cut off. With a hold time of 7200 seconds this takes two hours.`, {}, 'none');
        ask(HOLD + 5, 'S2 tries again.'); good();
        answer(HOLD + 5, 'Now nothing stands in the way, and HUB accepts the new address.', 0, `.${NEW2.split('.')[3]}`, 'registered');
      } else {
        ask(25, 'S2 registers from its new address. This time the unique flag is off.'); good();
        answer(25, 'HUB overwrites the old mapping at once. The price is that any router with the right password can now take over S2’s tunnel address.', 0, `.${NEW2.split('.')[3]}`, 'registered');
      }
      ping(fault === 'unique' ? HOLD + 10 : 30, 'S1 sends another ping for B.', `HUB sends it to ${NEW2}, and it arrives.`, { nbma: NEW2 });
    } else {
      add(0, 'S2 has just started. Its configuration gives HUB’s tunnel address and public address. HUB’s configuration says nothing about S2.', {}, 'none', 'starting');
      if (fault === 'ok') {
        ask(1, `S2 introduces itself: my tunnel address is ${TUN.S2}, and my public address is ${PUB.S2}.`, {}); good();
        answer(1, `HUB stores the mapping for ${HOLD} seconds and confirms. It also adds S2 to the list of routers that get a copy of each multicast.`, 0, `.${PUB.S2.split('.')[3]}`, 'registered');
        ping(20, 'Now EIGRP Hellos reach S2, a neighbor comes up and S1 learns B’s network from HUB. S1 sends a ping for B.', 'HUB finds S2’s public address in the mapping and forwards the ping.', { nbma: PUB.S2 });
        ask(101, `After ${HOLD / 3} seconds, a third of the hold time, S2 registers again. The hold time allows for two lost refreshes.`);
        answer(101, 'HUB starts the hold time from the beginning.', 0);
      } else if (fault === 'key') {
        const x = { drop: true };
        ask(1, 'S2 sends its registration with tunnel key 200. HUB’s tunnel has key 100. No tunnel on HUB matches, so GRE drops the packet before NHRP sees it.', x);
        ask(5, 'S2 hears nothing and tries again. HUB logs nothing, and its NHRP debugging stays empty. That silence is the clue.', x);
        ping(20, 'S1 can’t reach B. S2 never became an EIGRP neighbor, so HUB has no route to B and drops the ping.');
      } else {
        ask(1, 'S2 sends its registration with the wrong NHRP password. The tunnel key is right, so GRE accepts the packet and hands it to NHRP.', {}, 'reads it');
        add(1, 'HUB compares the passwords and drops the request. NHRP debugging on HUB shows a request that arrives and gets no answer. With a wrong tunnel key you wouldn’t see it at all.', {}, 'none');
        ask(5, 'S2 tries again, with the same result.');
        ping(20, 'S1 can’t reach B. Without a mapping, nothing HUB sends can reach S2, so EIGRP never comes up and HUB has no route to B.');
      }
    }
    return { fault, ev };
  }

  /* H1 dies. S1 already talks to S2 directly and wants to reach S3 for the first time. mode: 2 or 3. */
  function hub({ phase, hubs }) {
    const ev = [], two = hubs === 2, P3 = phase === 3; let route = 'H1', s2 = true, s3 = false, up = true, short = true;
    const data = (from, to, dst, seq, ttl) => ({ kind: 'data', from, to, src: HOST.A, dst, seq, ttl, id: seq });
    const add = (t, note, o = {}) => ev.push({ t, note, up, route, s2, s3, short, ...o });
    const toS2 = (t, note, seq, ok = true) => add(t, note, ok ? { path: ['A', 'S1', 'NET', 'S2', 'B'], pkt: data('S1', 'S2', HOST.B, seq, 63), flow: 'S2' } : { path: ['A', 'S1'], fail: true, flow: 'S2' });
    add(0, `S1 and S2 have a direct tunnel. S1’s ${P3 ? `summary comes from H1${two ? ', its preferred hub' : ''}, and NHRP has added a route for B’s network${two ? '. H2 is in reserve' : ''}` : `route to B’s network has S2 as its next hop, but S1 learned it from H1${two ? ' and H2' : ''}`}.`);
    up = false;
    toS2(1, 'H1 loses power. Pings from A to B carry on as if nothing had happened. They never touched H1.', 1);
    add(2, `A pings C behind S3 for the first time. S1 has no public address for S3, so it uses H1, and the ping is lost.${two ? ' H2 could help, but S1 hasn’t noticed yet.' : ''}`, { path: ['A', 'S1', 'NET', 'H1'], pkt: data('S1', 'H1', HOST.C, 2, 63), lost: true, flow: 'S3' });
    route = two ? 'H2' : null;
    if (two) add(15, `EIGRP’s hold time of 15 seconds runs out. S1 drops H1 and uses what H2 has told it.`);
    else { if (!P3) { s2 = false; } add(15, `EIGRP’s hold time of 15 seconds runs out. S1 drops H1 and every route it learned from it.${P3 ? ' The route from NHRP is a separate one, and it stays.' : ' That includes the route to B’s network.'}`); }
    if (two || P3) toS2(16, two ? 'A to B still works, on the same direct tunnel.' : 'A to B still works. Its route didn’t come from EIGRP.', 3);
    else toS2(16, 'A to B fails now. The mapping for S2 is still valid and S2 is still there, but S1 has no route that leads to it.', 3, false);
    if (two) {
      add(120, `A tries C again. ${P3 ? 'The summary now points to H2, so the ping gets there.' : 'By now NHRP has given up on H1 as well, so S1 turns to H2.'}`, { path: ['A', 'S1', 'NET', 'H2'], pkt: data('S1', 'H2', HOST.C, 4, 63), flow: 'S3' });
      s3 = true; add(120, `H2 forwards it to S3, and S1 ${P3 ? 'gets a redirect from H2' : 'asks H2 for S3’s public address'}. After that, A and C talk directly as well.`, { path: ['H2', 'NET', 'S3', 'C'], pkt: data('H2', 'S3', HOST.C, 4, 62), flow: 'S3' });
      add(HOLD, `The mapping for S2 is due to expire. S1 can renew it, because H2 answers. The failure cost A and B nothing, and it cost new connections some seconds${P3 ? '' : ' to minutes'}.`);
    } else {
      add(120, 'A tries C again. S1 has no route to C and nobody to ask, so it drops the ping itself.', { path: ['A', 'S1'], fail: true, flow: 'S3' });
      short = false; s2 = false; add(HOLD, `The mapping for S2 expires, and there is no hub to renew it. ${P3 ? 'NHRP’s route goes with it, and A loses B as well.' : 'Nothing changes for A, which lost B long ago.'}`);
    }
    return { ev };
  }
  const api = { TUN, PUB, LAN, HOST, SUM, HOLD, NEW2, KEY, WORD, FAULTS, metric, VIA_HUB, SUMMARY, first, reg, hub, best };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Dmvpn = api;
})(typeof self !== 'undefined' ? self : this);
