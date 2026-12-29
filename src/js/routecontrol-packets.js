/* Turns the events of this chapter into packets: tagged OSPF LSAs, EIGRP updates, queries and replies, and pings. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, R = node ? require('./routecontrol.js') : root.Routecontrol, P = node ? require('./routecontrol-pbr.js') : root.RoutecontrolPbr;
  const RID = { R1: '1.1.1.1', B1: '11.11.11.11', B2: '12.12.12.12', R2: '2.2.2.2', R3: '3.3.3.3' }, hex = (n, w) => '0x' + (n >>> 0).toString(16).padStart(w, '0');
  const NET = { 'B1-R1': ['10.1.1', 11, 1], 'B2-R1': ['10.1.2', 12, 1], 'B1-R2': ['10.2.1', 11, 2], 'B2-R2': ['10.2.2', 12, 2], 'R2-R3': ['10.2.3', 2, 3], 'B2-H': ['10.1.20', 1, 10], 'R3-X': ['10.2.50', 1, 10] };
  const addr = (a, b) => { const k = [a, b].sort().join('-'), [n, x, y] = NET[k]; return `${n}.${k.startsWith(a + '-') ? x : y}`; };
  const ID = { R1: 1, R2: 2, R3: 3, B1: 11, B2: 12, H: 16, X: 80 }, two = n => n.toString(16).padStart(2, '0'), mac = (a, b) => `02:00:00:01:${two(ID[a])}:${two(ID[b])}`;

  /* The shared encoder writes tag 0, so set the tag here and compute both checksums again. */
  function tagged(p, tag) {
    const all = p.layers.flatMap(l => l.fields), f = n => all.find(x => x.n === n), t = f('External route tag'), age = f('LS age'), ospf = f('Packet length').o - 2;
    p.patch(t, tag, W.u32(tag)); t.note = tag ? `Written by the border that redistributed the route. ${tag} is this network’s own code for “came from EIGRP”. OSPF carries it and doesn’t look at it.` : 'Zero: the border wrote no tag. The next border has no way to tell that this route came from EIGRP.';
    const body = p.bytes.slice(age.o), ck = p.layers.find(l => l.name === 'LSA header').fields.find(x => x.n === 'Checksum');
    /* RFC 2328, 12.1.7: Fletcher checksum over the LSA without its age. */
    const b = body.slice(2); b[14] = b[15] = 0; let c0 = 0, c1 = 0; for (const x of b) { c0 = (c0 + x) % 255; c1 = (c1 + c0) % 255; }
    let x = ((b.length - 15) * c0 - c1) % 255; if (x <= 0) x += 255; let y = 510 - c0 - x; if (y > 255) y -= 255; p.patch(ck, hex(x * 256 + y, 4), [x, y]);
    const o = p.layers.find(l => l.name === 'OSPF header').fields.find(f2 => f2.n === 'Checksum'); p.patch(o, '', [0, 0]); const c = W.sum16([...p.bytes.slice(ospf, ospf + 16), ...p.bytes.slice(ospf + 24)]); p.patch(o, hex(c, 4), W.u16(c));
    return p;
  }
  const lsa = m => {
    const L = { type: 5, id: '10.2.50.0', adv: RID[m.lsa.adv], mask: '255.255.255.0', metric: 20, fwd: '0.0.0.0', seq: 0x80000000 + m.lsa.seq, age: m.kind === 'flush' ? 3600 : m.from === 'R1' ? 2 : 1 };
    const p = tagged(W.lsu({ smac: mac(m.from, m.to), src: addr(m.from, m.to), rid: RID[m.from], area: '0.0.0.0' }, [L]), m.lsa.tag);
    if (m.kind === 'flush') p.layers.flatMap(l => l.fields).find(f => f.n === 'LS age').note = '3600 is the maximum age. The border floods its LSA one last time with this value, and everybody deletes it.';
    return p.look(m.kind === 'flush' ? 'LS age' : 'External route tag');
  };

  const OP = { update: 1, query: 3, reply: 4 }, SAY = { update: 'Update', query: 'Query', reply: 'Reply' };
  function eigrp(m) {
    const at = m.info || m.last, gone = !m.info, one = m.kind === 'reply', to = one ? addr(m.to, m.from) : '224.0.0.10', bw = 256 * Math.floor(1e7 / at.v.bw), dly = 256 * at.v.dly, ext = at.ext;
    return W.frame({ smac: mac(m.from, m.to), dmac: one ? mac(m.to, m.from) : '01:00:5e:00:00:0a', src: addr(m.from, m.to), dst: to, dstNote: one ? 'A reply goes to the one router that asked.' : 'The EIGRP group. Every EIGRP router on this link receives it.', ttl: 2, proto: 88, protoNote: 'EIGRP runs directly on IP. An ACL must permit protocol 88.', tos: 0xc0, tosName: 'CS6' }, p => {
      const s = p.bytes.length; p.layer('EIGRP header', `${SAY[m.kind]}, autonomous system 100`);
      p.f('Version', 2, [2], 'The EIGRP packet format.'); p.f('Opcode', `${OP[m.kind]}, ${SAY[m.kind]}`, [OP[m.kind]], '1 Update, 3 Query, 4 Reply, 5 Hello. A query must be answered by every router that gets it.');
      const ck = p.f('Checksum', '', [0, 0], 'Covers the whole EIGRP packet.'); p.f('Flags', 'none', W.u32(0), 'Used when two neighbors start up.');
      p.f('Sequence number', m.n || 1, W.u32(m.n || 1), 'Updates, queries and replies must be acknowledged with this number.'); p.f('Acknowledgment number', 0, W.u32(0), 'Zero: this packet acknowledges nothing.');
      p.f('Virtual router ID', 0, [0, 0], '0 is normal unicast routing.'); p.f('Autonomous system', 100, W.u16(100), 'Both neighbors must use the same number.');
      p.layer(ext ? 'External route' : 'Internal route', gone ? `${R.X}, unreachable` : `${R.X}, metric ${R.n0(R.metric(at.v))}`, true);
      p.f('Type', ext ? '0x0103, external' : '0x0102, internal', [1, ext ? 3 : 2], ext ? 'External: this route came from another protocol. IOS gives it distance 170, while internal routes get 90.' : 'Internal: this subnet was born in EIGRP. IOS gives it distance 90.');
      p.f('Length', ext ? 48 : 28, W.u16(ext ? 48 : 28), 'Bytes in this block, with type and length.'); p.f('Next hop', '0.0.0.0', [0, 0, 0, 0], 'All zeros: use the router that sent this.');
      if (ext) {
        p.f('Originating router', RID[at.orig], W.ip(RID[at.orig]), `The router that brought the route into EIGRP. ${at.orig === 'R3' ? 'R3 really has X.' : `${at.orig} only has it from OSPF. This field gives the trick away.`} A router ignores an external route that carries its own ID.`);
        const own = at.orig === 'R3'; p.f('Originating AS', own ? 0 : 1, W.u32(own ? 0 : 1), 'The number of the process it came from.');
        p.f('Tag', at.tag, W.u32(at.tag), at.tag ? 'Written at the border. 110 is this network’s own code for “came from OSPF”.' : 'Zero: nobody wrote a tag.');
        p.f('External metric', own ? 0 : 20, W.u32(own ? 0 : 20), 'The metric in the other protocol. For information only. EIGRP can’t compare it with anything.');
        p.f('Reserved', 0, [0, 0], 'Not used.'); p.f('External protocol', own ? '3, static' : '6, OSPF', [own ? 3 : 6], 'Where the route came from. It is the first field to check when a route looks wrong.'); p.f('Flags', 'none', [0], 'Marks a candidate default route.');
      }
      p.f('Scaled delay', gone ? 'infinite' : dly, W.u32(gone ? 0xffffffff : dly), gone ? 'All ones: I can’t reach this prefix.' : 'The sum of delays in tens of microseconds, times 256.');
      p.f('Scaled bandwidth', bw, W.u32(bw), '10,000,000 divided by the slowest link in kbit/s, times 256. The metric is this plus the delay.');
      p.f('MTU', 1500, W.u24(1500), 'Carried, but not used in the metric.'); p.f('Hop count', at.v.hops || 0, [at.v.hops || 0], 'Limits how far a route can travel. The default maximum is 100.');
      p.f('Reliability', 255, [255], '255 is perfect. Not used by default.'); p.f('Load', 1, [1], 'Not used by default.'); p.f('Internal tag', 0, [0], 'Not used here.'); p.f('Route flags', 0, [0], 'Not used here.');
      p.f('Prefix length', 24, [24], 'Decides how many bytes of the address follow.'); p.f('Destination', '10.2.50.0', [10, 2, 50], 'Only the bytes that the prefix length needs.');
      const c = W.sum16(p.bytes.slice(s)); p.patch(ck, hex(c, 4), W.u16(c));
    }).look(gone ? 'Scaled delay' : m.kind === 'reply' ? 'Scaled delay' : at.tag ? 'Tag' : ext ? 'Originating router' : 'Type');
  }
  const message = m => (m.kind === 'lsa' || m.kind === 'flush' ? lsa(m) : eigrp(m));
  /* The nth link of H's packet. Every router it has passed has lowered the TTL. */
  const hop = (hops, n) => W.ping({ smac: mac(hops[n], hops[n + 1]), dmac: mac(hops[n + 1], hops[n]), src: '10.1.20.10', dst: '10.2.50.10', ttl: R.TTL - n, seq: 1 }).look('Time to live');

  /* Figure 3. SW doesn't change the frame, so its two links show the same packet. */
  const pid = { A: 0xaa, B: 0xbb, R1: 1, R2: 2, R3: 3, R4: 4, S: 0x5a, D: 0xda }, pm = (a, b) => `02:00:00:02:${two(pid[a])}:${two(pid[b])}`;
  function policy(pkt, n) {
    const i = pkt.path[n] === 'SW' ? n - 1 : n, from = pkt.path[i], to = pkt.path[i + 1] === 'SW' ? 'R3' : pkt.path[i + 1], ttl = 64 - pkt.path.slice(0, i + 1).filter(x => x[0] === 'R').length;
    const p = W.ping({ smac: pm(from, to), dmac: pm(to, from), src: P.IP[pkt.from], dst: P.IP[pkt.to], ttl, seq: pkt.n || 1 }), f = p.layers[0].fields[0];
    if (from === 'R1') f.note = pkt.by === 'policy' ? `R3’s MAC address. This is all that the policy changed. The IP destination is still ${P.IP[pkt.to]}, and nothing in the packet says that a policy touched it.` : `${to}’s MAC address, chosen by the routing table.`;
    return p.look(from === 'R1' ? 'Destination' : 'Time to live');
  }
  const probe = () => W.ping({ smac: pm('R1', 'R3'), dmac: pm('R3', 'R1'), src: '198.51.100.2', dst: P.NH.R3, ttl: 255, seq: 7 }).look('Time to live');
  const api = { RID, addr, message, hop, policy, probe };
  if (node) module.exports = api; else root.RoutecontrolPackets = api;
})(typeof self !== 'undefined' ? self : this);
