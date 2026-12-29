/* Forwarding models: one ping across two routers, longest prefix match, and traceroute. No drawing code. */
(function (root) {
  const num = s => s.split('.').reduce((n, x) => n * 256 + +x, 0);
  const bits = s => num(s).toString(2).padStart(32, '0');
  /* How many leading bits of the address and the prefix agree, up to the prefix length. */
  const agree = (dst, prefix, len) => { const a = bits(dst), b = bits(prefix); let n = 0; while (n < len && a[n] === b[n]) n++; return n; };
  const matches = (dst, r) => agree(dst, r.prefix, r.len) === r.len;
  const lpm = (table, dst) => table.filter(r => matches(dst, r)).reduce((best, r) => (!best || r.len > best.len ? r : best), null);

  /* ---- The network ---- */
  const MAC = { A: '02:00:00:00:00:0a', B: '02:00:00:00:00:0b', R1: { L: '02:00:00:00:01:01', W: '02:00:00:00:01:02' }, R2: { Q: '02:00:00:00:02:01', W: '02:00:00:00:02:02' } };
  const IP = { A: '10.0.1.10', B: '10.0.2.10', R1: { L: '10.0.1.1', W: '10.0.12.1' }, R2: { Q: '10.0.2.1', W: '10.0.12.2' } };
  const PORT = { R1: { L: 'Gi0/1', W: 'Gi0/2' }, R2: { Q: 'Gi0/1', W: 'Gi0/2' } }, SW = { S1: { A: 'Gi0/1', R1: 'Gi0/24' }, S2: { B: 'Gi0/1', R2: 'Gi0/24' } };
  const SEG = { L: { ends: ['A', 'R1'], sw: 'S1', net: '10.0.1.0' }, W: { ends: ['R1', 'R2'], net: '10.0.12.0' }, Q: { ends: ['R2', 'B'], sw: 'S2', net: '10.0.2.0' } };
  const NAME = { A: 'A', B: 'B', S1: 'S1', S2: 'S2', R1: 'R1', R2: 'R2' }, DEVICES = Object.keys(NAME), router = d => d[0] === 'R';
  const at = (x, d, s) => (router(d) ? x[d][s] : x[d]);
  const macOf = (d, s) => at(MAC, d, s), ipOf = (d, s) => at(IP, d, s);
  const owner = mac => { for (const d of ['A', 'B', 'R1', 'R2']) { if (MAC[d] === mac) return d; if (router(d)) for (const s in MAC[d]) if (MAC[d][s] === mac) return `${d} ${PORT[d][s]}`; } return ''; };
  const FAULTS = ['none', 'proxy', 'mask', 'gateway', 'return'], M = (prefix, len, seg, via) => ({ prefix, len, seg, via });
  const gatewayOf = fault => (fault === 'gateway' ? '10.0.1.254' : '10.0.1.1');
  function routes(d, fault = 'none') {
    const wide = fault === 'proxy' || fault === 'mask';
    if (d === 'A') return [wide ? M('10.0.0.0', 16, 'L') : M('10.0.1.0', 24, 'L'), M('0.0.0.0', 0, 'L', gatewayOf(fault))];
    if (d === 'B') return [M('10.0.2.0', 24, 'Q'), M('0.0.0.0', 0, 'Q', '10.0.2.1')];
    if (d === 'R1') return [M('10.0.1.0', 24, 'L'), M('10.0.2.0', 24, 'W', '10.0.12.2'), M('10.0.12.0', 24, 'W')];
    return [...(fault === 'return' ? [] : [M('10.0.1.0', 24, 'W', '10.0.12.1')]), M('10.0.2.0', 24, 'Q'), M('10.0.12.0', 24, 'W')];
  }

  /* Every frame of a short ping. A step holds one frame and what every device knew when that frame left. */
  function trip({ cache = 'empty', fault = 'none' } = {}) {
    const arp = { A: {}, B: {}, R1: {}, R2: {} }, mac = { S1: {}, S2: {} }, steps = [], ping = {}, out = [], full = cache === 'full', stuck = fault === 'mask' || fault === 'gateway';
    const total = full || stuck ? 1 : 3, copy = x => JSON.parse(JSON.stringify(x));
    if (full) {
      arp.A[fault === 'proxy' ? IP.B : IP.R1.L] = MAC.R1.L; arp.R1[IP.A] = MAC.A; arp.R1[IP.R2.W] = MAC.R2.W;
      arp.R2[IP.R1.W] = MAC.R1.W; arp.R2[IP.B] = MAC.B; arp.B[IP.R2.Q] = MAC.R2.Q;
      for (const [s, seg] of [['S1', 'L'], ['S2', 'Q']]) for (const d of SEG[seg].ends) mac[s][macOf(d, seg)] = { who: d, port: SW[s][d] };
    }
    const step = (note, o = {}) => steps.push({ note, frame: null, act: {}, lost: null, ...o, arp: copy(arp), mac: copy(mac), ping: copy(ping), out: [...out] });
    /* Put one frame on a segment. The switch on it learns from the source address. */
    const wire = (kind, seg, from, to, x, note, o = {}) => {
      const frame = { kind, seg, from, to, smac: macOf(from, seg), dmac: 'ff:ff:ff:ff:ff:ff', path: SEG[seg].sw ? [from, SEG[seg].sw, to] : [from, to], ...x };
      step(note, { frame, ...o });
      const s = SEG[seg].sw; if (s) mac[s][frame.smac] = { who: from, port: SW[s][from] };
    };
    const peer = (d, seg) => SEG[seg].ends.find(e => e !== d);
    /* ARP. Hosts try three times, a second apart. The router across the segment may answer for others (proxy ARP). */
    function resolve(d, seg, ip, intro, o) {
      const p = peer(d, seg), own = ipOf(p, seg) === ip, r = router(p) && lpm(routes(p, fault), ip), proxy = !own && fault === 'proxy' && r && r.seg !== seg, tries = own || proxy ? 1 : 3;
      arp[d][ip] = null;
      for (let i = 0; i < tries; i++) wire('request', seg, d, p, { sip: ipOf(d, seg), tip: ip }, i === 0 ? intro : i === 1 ? `A second passes with no answer, so ${d} asks again.` : `${d} asks a third time.`, { act: { [d]: 'asks' }, ...o });
      if (!own && !proxy) return false;
      arp[p][ipOf(d, seg)] = macOf(d, seg);
      wire('reply', seg, p, d, { sip: ip, tip: ipOf(d, seg), dmac: macOf(d, seg), tmac: macOf(d, seg) },
        proxy ? `R1 has a route to ${ip} through another interface, and proxy ARP is on. So it answers for B and gives its own MAC address. A can’t tell the difference.`
          : `${p} owns ${ip} and replies to ${d} alone. ${router(p) || d[0] !== 'R' ? `It has already noted ${d}’s MAC address from the request.` : `It also keeps ${d}’s MAC address from the request, which it will need for the reply.`}`, { act: { [p]: 'answers' } });
      arp[d][ip] = macOf(p, seg);
      return true;
    }
    /* One device sends or forwards an IP packet. Returns what became of it. */
    function send(d, pkt, came) {
      const n = pkt.seq, r = lpm(routes(d, fault), pkt.dst), back = pkt.kind === 'pong', what = back ? `reply ${n}` : `ping ${n}`;
      if (!r) {
        ping[n] = 'lost';
        wire('unreach', 'Q', 'R2', 'B', { dmac: MAC.B, src: IP.R2.Q, dst: IP.B, ttl: 255, quote: pkt }, `R2 looks up ${pkt.dst}. It has routes to its own two subnets and no default, so nothing matches. It drops the reply and tells B with an ICMP destination unreachable message.`, { act: { R2: 'drops ' + n }, lost: { from: 'S2', at: 'R2' } });
        return 'lost';
      }
      const nh = r.via || pkt.dst, p = peer(d, r.seg);
      if (!arp[d][nh]) {
        if (router(d)) {
          ping[n] = 'lost';
          resolve(d, r.seg, nh, r.via ? `R1 has a route: ${pkt.dst} is behind ${nh}. But it doesn’t have that router’s MAC address, so it can’t build the frame. It drops ping ${n} and sends an ARP request instead.`
            : `${d} is connected to B’s subnet but has never spoken to B. It drops ping ${n} and sends an ARP request for ${nh}.`, { act: { [d]: 'drops ' + n }, lost: { from: came, at: d } });
          return 'lost';
        }
        ping[n] = 'held';
        const why = fault === 'proxy' || fault === 'mask' ? `A thinks B is a neighbor, so it asks the local wire for ${nh}. S1 floods the request, but B is two routers away and never hears it.${fault === 'mask' ? ' R1 hears it and ignores it, because proxy ARP is off.' : ''}`
          : fault === 'gateway' ? `A needs the MAC address of ${nh} and broadcasts an ARP request. No device on this subnet has that address.`
            : `A knows ${nh} but not its MAC address, so it broadcasts an ARP request. S1 floods it, and R1 sees its own address in it. Ping 1 waits.`;
        if (!resolve(d, r.seg, nh, why)) { ping[n] = 'dead'; return 'dead'; }
      }
      ping[n] = 'moving';
      const where = r.via ? `the next hop is ${nh}` : `${pkt.dst} is on a connected subnet, so the next hop is ${p} itself`;
      const note = d === 'A' ? `A sends ping ${n}. The IP packet is addressed to B, ${IP.B}. The frame is addressed to R1’s MAC address.`
        : d === 'B' ? `B answers. A is on another subnet, so B sends the reply to its own gateway, R2. The IP addresses have changed places and the TTL starts again at 64.`
          : `${d} strips the frame and lowers the TTL from ${pkt.ttl + 1} to ${pkt.ttl}. In its table, ${where}. It builds a new frame for ${what}, from ${PORT[d][r.seg]} to ${p}’s MAC address.`;
      wire(pkt.kind, r.seg, d, p, { ...pkt, dmac: arp[d][nh] }, note, { act: { [d]: 'TTL ' + pkt.ttl } });
      if (p === 'B') return send('B', { kind: 'pong', seq: n, src: IP.B, dst: IP.A, ttl: 64 });
      if (p === 'A') return 'ok';
      return send(p, { ...pkt, ttl: pkt.ttl - 1 }, SEG[r.seg].sw || d);
    }
    const knows = arp.A[lpm(routes('A', fault), IP.B).via || IP.B], g = gatewayOf(fault);
    step((fault === 'proxy' || fault === 'mask' ? `A’s mask is wrong: /16 instead of /24. A compares only the first 16 bits of ${IP.B} with its own address, finds them equal, and decides that B is on its own subnet.`
      : `A compares ${IP.B} with its own address, ${IP.A}/24. The first 24 bits differ, so B is on another subnet and the packet must go to the gateway, ${g}.`)
      + (knows ? ` The MAC address for ${fault === 'proxy' ? IP.B : g} is already in A’s ARP cache.` : full && fault === 'mask' ? ' R1’s MAC address is in A’s cache, but A sees no reason to use it.' : full && fault === 'gateway' ? ' The real gateway is in A’s cache, but A isn’t told to use it.' : ''), { act: { A: 'decides' } });
    let ok = 'lost';
    for (let n = 1; n <= total; n++) {
      ok = send('A', { kind: 'ping', seq: n, src: IP.A, dst: IP.B, ttl: 64 });
      if (ok === 'ok') { ping[n] = 'ok'; out.push(`64 bytes from ${IP.B}: icmp_seq=${n} ttl=62 time=0.9 ms`); }
      if (ok === 'dead') out.push(`From ${IP.A} icmp_seq=${n} Destination Host Unreachable`);
    }
    step({
      none: full ? 'Done. The ping and its reply took six frames. Each had its own pair of MAC addresses, while the two IP addresses only changed places. The reply arrived with a TTL of 62, so it crossed two routers.'
        : 'Ping 3 is answered. Pings 1 and 2 were lost only because each router had to learn a MAC address first. From now on every ping gets through, until an ARP entry expires.',
      proxy: 'It works, and nobody notices the wrong mask. A will need a separate ARP entry for every remote host in 10.0.0.0/16, each with R1’s MAC address. The day someone turns off proxy ARP, A loses them all.',
      mask: 'A gives up and reports the failure itself. No router was involved. Hosts outside 10.0.0.0/16 still answer, because A sends those packets to its gateway.',
      gateway: 'A gives up. It can still reach its own subnet and nothing beyond it. The message comes from A’s own address, so the packet never left A.',
      return: `A sees only a timeout, but B did receive ping ${total}. R2 has no route back to 10.0.1.0/24. A ping to B from R1 itself would work, because it comes from 10.0.12.1, a subnet that R2 is connected to.` }[fault], { end: true });
    return { steps, ok: ok === 'ok', total };
  }

  /* ---- Longest prefix match ---- */
  const OFFERS = [
    { prefix: '0.0.0.0', len: 0, from: 'static', code: 'S*', ad: 1, metric: 0, via: '192.0.2.1', port: 'GigabitEthernet0/1' },
    { prefix: '10.0.0.0', len: 8, from: 'static', code: 'S', ad: 1, metric: 0, via: null, port: 'Null0' },
    { prefix: '10.1.0.0', len: 16, from: 'OSPF', code: 'O', ad: 110, metric: 20, via: '10.0.13.3', port: 'GigabitEthernet0/3' },
    { prefix: '10.1.5.0', len: 24, from: 'OSPF', code: 'O', ad: 110, metric: 30, via: '10.0.14.4', port: 'GigabitEthernet0/4' },
    { prefix: '10.1.5.0', len: 24, from: 'iBGP', code: 'B', ad: 200, metric: 0, via: '10.0.16.6', port: 'GigabitEthernet0/6' },
    { prefix: '10.1.5.9', len: 32, from: 'static', code: 'S', ad: 1, metric: 0, via: '10.0.15.5', port: 'GigabitEthernet0/5' }];
  const DSTS = ['10.1.5.9', '10.1.5.77', '10.1.9.9', '10.7.7.7', '203.0.113.80'];
  const pfx = r => `${r.prefix}/${r.len}`;
  /* `who` says which protocols offer 10.1.5.0/24: both, bgp or none. */
  function build(who = 'both') {
    const offers = OFFERS.filter(o => o.len !== 24 || who === 'both' || (who === 'bgp' && o.from === 'iBGP')), rib = [];
    for (const o of offers) { const i = rib.findIndex(r => pfx(r) === pfx(o)), r = rib[i]; if (i < 0) rib.push(o); else if (o.ad < r.ad || (o.ad === r.ad && o.metric < r.metric)) rib[i] = o; }
    return { offers, rib: rib.sort((a, b) => a.len - b.len) };
  }
  function lookup(dst, who) {
    const { offers, rib } = build(who), tests = [], out = r => (r.via ? `to ${r.via}` : 'to Null0');
    let best = null;
    for (const r of rib) {
      const n = agree(dst, r.prefix, r.len), ok = n === r.len, s = r.len === 0 ? 'The default route has length 0. There are no bits to compare, so it matches every address.'
        : !ok ? `${pfx(r)} compares ${r.len === 32 ? 'all 32 bits' : `the first ${r.len} bits`}. Bit ${n + 1} is different, so this route is out.`
          : `${pfx(r)} compares ${r.len === 32 ? 'all 32 bits' : `the first ${r.len} bits`}, and they are the same. ${r.len} is longer than ${best.len}, so this is now the best match.`;
      tests.push({ r, n, ok, note: s }); if (ok) best = r;
    }
    const better = rib.filter(r => r !== best && matches(dst, r) && r.ad < best.ad);
    const end = (best.via ? `${pfx(best)} is the longest match, so the packet goes ${out(best)}.` : `${pfx(best)} is the longest match, and it points to Null0. R1 drops the packet. It doesn’t fall back to the default route, because a lookup has only one winner.`)
      + (better.length ? ` The route came from ${best.from} with distance ${best.ad}. ${pfx(better[better.length - 1])} has a better distance, 1, and that made no difference.` : '');
    const first = who === 'both' || !who ? 'Before any packet arrives, R1 builds its table. OSPF and iBGP both offer 10.1.5.0/24, and administrative distance decides between them: 110 beats 200, so the OSPF route goes in and the iBGP route waits.'
      : who === 'bgp' ? 'OSPF has withdrawn 10.1.5.0/24, so the iBGP route takes its place in the table. Every prefix now has a single source, and distance has nothing left to decide.' : 'Nobody offers 10.1.5.0/24 now. The table has one route fewer, and nothing warns you that packets for it will follow a shorter match.';
    return { offers, rib, tests, best, notes: [first, ...tests.map(t => t.note), end] };
  }

  /* ---- Traceroute: UDP probes, as Linux and IOS send them. R2 has a default route to R1. ---- */
  const TROUTES = kind => ({ R1: routes('R1'), R2: [...(kind === 'loop' ? [] : [M('10.0.2.0', 24, 'Q')]), M('10.0.12.0', 24, 'W'), M('0.0.0.0', 0, 'W', '10.0.12.1')] });
  function trace(kind = 'ok') {
    const T = TROUTES(kind), ev = [], out = [], ms = [0.4, 0.8, 1.2];
    const add = (e, note) => ev.push({ ...e, note, out: [...out] });
    const nextOf = (d, dst) => { if (d === 'A') return { p: 'R1', seg: 'L' }; if (d === 'B') return { p: 'R2', seg: 'Q' }; const r = lpm(T[d], dst); return { p: SEG[r.seg].ends.find(e => e !== d), seg: r.seg, r }; };
    const answer = (from, x, probe, note) => {
      let d = from, ttl = x.ttl, first = true;
      while (d !== 'A') {
        const { p, seg } = nextOf(d, IP.A);
        add({ ...x, from: d, to: p, seg, ttl, probe, dst: IP.A }, first ? note : `${d} forwards the answer like any other packet. A is its destination.`);
        d = p; ttl--; first = false;
      }
      out.push(` ${probe}  ${x.src}  ${ms[probe - 1]} ms`);
    };
    for (let probe = 1; probe <= 3; probe++) {
      let d = 'A', ttl = probe, came = null;
      const pkt = t => ({ kind: 'probe', src: IP.A, dst: IP.B, ttl: t, sport: 40000 + probe, dport: 33433 + probe, probe });
      for (;;) {
        if (d === 'B') { answer('B', { kind: 'port', src: IP.B, ttl: 64, quote: pkt(ttl) }, probe, 'The probe reached B. No program listens on that UDP port, so B answers port unreachable. That is how A knows it has arrived.'); break; }
        if (d !== 'A' && ttl === 1) {
          if (kind === 'hide' && d === 'R2') { out.push(` ${probe}  *`); add({ wait: true, probe }, 'R2 dropped the probe, but it is set not to report that. A waits and prints a star. The path is fine, and only the answer is missing.'); }
          else answer(d, { kind: 'exceeded', src: IP[d][came], ttl: 255, quote: pkt(1) }, probe, `${d} lowers the TTL from 1 to 0, so it must drop the probe. It tells A with an ICMP time exceeded message, and the source address, ${IP[d][came]}, gives ${d} away.`);
          break;
        }
        if (d !== 'A') ttl--;
        const { p, seg, r } = nextOf(d, IP.B), dies = p !== 'B' && ttl === 1;
        add({ ...pkt(ttl), from: d, to: p, seg, drop: dies }, d === 'A' ? `A sends probe ${probe} to B with a TTL of ${probe}${probe === 1 ? ', so the first router has to drop it' : ''}. It uses UDP port ${33433 + probe}, where nothing should be listening.`
          : `${d} lowers the TTL to ${ttl} and forwards the probe to ${p}${r.len ? '' : ' on its default route, straight back where it came from'}.`);
        came = seg; d = p;
      }
    }
    add({ end: true }, { ok: 'Three probes, three answers: the two routers in order, then B. Each router showed the interface that the probe came in on.',
      hide: 'Line 2 is a star and line 3 answers. A later hop that answers proves that the silent one is forwarding. Look for trouble only where the stars start and never stop.',
      loop: 'R1 answers twice, as hop 1 and hop 3. Addresses that repeat mean a routing loop. A real traceroute would go on to hop 30, and a normal ping in this loop dies when its TTL runs out.' }[kind]);
    return ev;
  }

  const api = { num, bits, agree, matches, lpm, MAC, IP, PORT, SW, SEG, DEVICES, FAULTS, owner, macOf, ipOf, gatewayOf, routes, trip, OFFERS, DSTS, pfx, build, lookup, trace, TROUTES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Forwarding = api;
})(typeof self !== 'undefined' ? self : this);
