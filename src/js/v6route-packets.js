/* Turns the events of v6route.js into packets: OSPFv3, OSPFv2, BGP, EIGRP and IS-IS Hellos, and pings. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, B = node ? require('./bgp-wire.js') : root.BgpWire, V = node ? require('./v6route.js') : root.V6route;
  const { u16, u24, u32, ip, ip6bytes, hex, sum16 } = W, { no, rid, ll } = V, A = B.A;
  const cut = s => { const [a, n] = s.split('/'); return [a, +n]; }, mask = n => [24, 16, 8, 0].map(k => ((n === 0 ? 0 : (0xffffffff << (32 - n)) >>> 0) >>> k) & 255).join('.');
  const MULTI = { 'ff02::5': 'All OSPF routers on this link. The IPv6 version of 224.0.0.5.', 'ff02::6': 'The DR and the BDR on this link. The IPv6 version of 224.0.0.6.', 'ff02::a': 'All EIGRP routers on this link. The IPv6 version of 224.0.0.10.' };
  const gmac = a => '33:33:' + ip6bytes(a).slice(12).map(x => x.toString(16).padStart(2, '0')).join(':');
  /* The shared notes for unicast frames and forwarded packets don’t fit link-local multicast. */
  function v6mc(h, proto, hop, hopNote, body) {
    const p = W.frame({ ...h, dmac: gmac(h.dst), hop, tc: 0xc0, tcName: 'CS6', proto, dstNote: MULTI[h.dst] }, body), v6 = p.layers[1].fields;
    p.layers[0].fields[0].note = 'An IPv6 multicast MAC address: 33:33, then the last 32 bits of the group.';
    v6.find(f => f.n === 'Hop limit').note = hopNote; v6.find(f => f.n === 'Source').note = 'The sender’s link-local address. The receiver uses it as the next hop, whatever global addresses the link has.'; return p;
  }

  /* ---- OSPFv3 ---- */
  const TYPES = { 1: 'Hello', 4: 'Link State Update' }, OPT = 0x13, optText = '0x000013: V6, E, R';
  const pseudo = (h, n) => [...ip6bytes(h.src), ...ip6bytes(h.dst), ...u32(n), 0, 0, 0, 89];
  const ospf3 = (h, type, body) => v6mc(h, 89, 1, 'One link and no farther.', p => {
    const at = p.bytes.length; p.layer('OSPFv3 header', `type ${type}, ${TYPES[type]}`, true);
    p.f('Version', 3, [3], 'OSPFv3. Version 2 ignores this packet, so both can share a link.'); p.f('Type', `${type}, ${TYPES[type]}`, [type], 'The same five types as in OSPFv2.');
    const len = p.f('Packet length', '', [0, 0], 'OSPF header plus body.'); p.f('Router ID', rid(h.from), ip(rid(h.from)), 'Still 32 bits, written like an IPv4 address. It is only a number, and nobody sends anything to it.');
    p.f('Area ID', '0.0.0.0', [0, 0, 0, 0], 'Must match, as in OSPFv2.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the OSPF packet and the IPv6 addresses.');
    p.f('Instance ID', '0', [0], 'Lets several OSPFv3 instances share one link. A router ignores a number that it doesn’t use. 0 to 31 are for IPv6 unicast, 64 to 95 for IPv4 unicast.'); p.f('Reserved', 0, [0], 'Always zero. The authentication fields of OSPFv2 are gone.');
    body(p); const n = p.bytes.length - at; p.patch(len, n, u16(n)); const c = sum16([...pseudo(h, n), ...p.bytes.slice(at)]); p.patch(ck, hex(c, 4), u16(c));
  });
  /* Prefixes are padded to whole 32-bit words. */
  const words = s => { const [a, n] = cut(s); return ip6bytes(a).slice(0, 4 * Math.ceil(n / 32)); };
  const prefix = (p, x, i, metric) => { const [, n] = cut(x.prefix), k = i ? ` ${i + 1}` : ''; p.f(`Prefix${k} length`, n, [n], 'In bits.'); p.f(`Prefix${k} options`, x.host ? '0x02, LA' : '0x00', [x.host ? 2 : 0], x.host ? 'LA: this is an address of the router itself.' : 'Nothing special about this prefix.');
    if (metric) p.f(`Prefix${k} metric`, x.metric, u16(x.metric), 'Added to the cost of reaching the router or network that this LSA refers to.'); else p.f(`Prefix${k} reserved`, 0, [0, 0], 'Always zero.'); p.f(`Prefix${k}`, x.prefix, words(x.prefix), 'An ordinary prefix, padded to whole 32-bit words.'); };
  const lsid = L => (L.kind === 'link' ? V.IF[L.adv][L.on] : L.kind === 'network' ? V.IF[V.DR].seg : L.ref === 'network' ? 3072 : 0);
  const ID = { router: 'Zero, unless a router needs several LSAs of this type. In OSPFv2 this was the router ID.', network: 'The DR’s number for its interface. In OSPFv2 this was an IP address.', link: 'The sender’s number for this interface.', intra: 'A number of the sender’s choice. It means nothing. In OSPFv3, no link state ID holds an address.' };
  const SCOPE = { router: 'The first bits give the scope: 0x2 is the area. The function code is 1, as in OSPFv2.', network: 'Area scope, function code 2, as in OSPFv2.', link: 'Function code 8 with link scope: this LSA never leaves the link. OSPFv2 has nothing like it.', intra: 'Function code 9 with area scope. It holds the prefixes that OSPFv2 kept in types 1 and 2.' };
  function body3(p, L) {
    const [, name] = V.LSA3[L.kind], opt = () => p.f('LSA options', optText, u24(OPT), 'V6: use me for IPv6. E: external routes are accepted. R: I forward traffic.');
    p.layer(`${name} LSA`, { router: `${L.links?.length} link${L.links?.length === 1 ? '' : 's'}, no prefixes`, network: 'routers, no prefixes', link: 'a next hop, and prefixes on this link', intra: `belongs to the ${L.ref} LSA` }[L.kind], true);
    if (L.kind === 'router') {
      p.f('Flags', '0x00', [0], 'B would mark an ABR, E an ASBR.'); opt();
      L.links.forEach((k, i) => { const t = k.t === 1 ? 'point-to-point' : 'transit', nif = V.IF[k.nbr][k.on]; p.layer(`Link ${i + 1}, ${t}`, `to ${k.nbr}, cost ${k.metric}`, true);
        p.f('Link type', `${k.t}, ${t}`, [k.t], '1 point-to-point, 2 transit, 4 virtual. Type 3, the stub network of OSPFv2, doesn’t exist here, because it was only a prefix.'); p.f('Link reserved', 0, [0], 'Always zero.'); p.f('Metric', k.metric, u16(k.metric), 'The cost of sending out of this interface.');
        p.f('Interface ID', V.IF[L.adv][k.on], u32(V.IF[L.adv][k.on]), 'The sender’s number for its own interface.'); p.f('Neighbor interface ID', nif, u32(nif), k.t === 2 ? 'The DR’s number for its interface on this segment.' : 'The neighbor’s number for its interface.');
        p.f('Neighbor router ID', rid(k.nbr), ip(rid(k.nbr)), k.t === 2 ? 'The DR. With the interface ID, it names the network LSA to look up next.' : 'Who is at the other end.'); });
    } else if (L.kind === 'network') { p.f('Network reserved', 0, [0], 'Always zero.'); opt(); L.routers.forEach(r => p.f('Attached router', rid(r), ip(rid(r)), 'A router on this segment. The subnet isn’t mentioned, as it was in OSPFv2.')); }
    else if (L.kind === 'link') {
      const pri = L.adv === V.DR ? 10 : L.adv === V.BDR ? 5 : 1; p.f('Router priority', pri, [pri], 'For the DR election.'); opt(); p.f('Link-local address', ll(L.adv), ip6bytes(ll(L.adv)), 'The next hop for traffic to this router. Neighbors on the segment take it from here.');
      p.f('Number of prefixes', L.prefixes.length, u32(L.prefixes.length), 'The DR collects these from everyone on the link.'); L.prefixes.forEach((x, i) => prefix(p, { prefix: x }, i, false));
    } else {
      p.f('Number of prefixes', L.prefixes.length, u16(L.prefixes.length), 'How many follow.'); const net = L.ref === 'network';
      p.f('Referenced type', net ? '0x2002, network LSA' : '0x2001, router LSA', u16(net ? 0x2002 : 0x2001), 'What these prefixes hang on. The tree of shortest paths gives the cost to that point.');
      p.f('Referenced link state ID', net ? V.IF[L.adv].seg : 0, u32(net ? V.IF[L.adv].seg : 0), 'Which LSA of that type.'); p.f('Referenced router', rid(L.adv), ip(rid(L.adv)), 'Who wrote it.'); L.prefixes.forEach((x, i) => prefix(p, x, i, true));
    }
  }
  const fletcher = b => { let c0 = 0, c1 = 0; b.forEach((x, i) => { c0 = (c0 + (i === 14 || i === 15 ? 0 : x)) % 255; c1 = (c1 + c0) % 255; }); let x = ((b.length - 15) * c0 - c1) % 255; if (x <= 0) x += 255; let y = 510 - c0 - x; if (y > 255) y -= 255; return (x << 8) | y; };
  function lsa3(p, L, seq) {
    const [type, name] = V.LSA3[L.kind], q = new W.Packet(); body3(q, L); const n = 20 + q.bytes.length, sq = 0x80000000 + seq, ck = fletcher([...u16(type), ...u32(lsid(L)), ...ip(rid(L.adv)), ...u32(sq), 0, 0, ...u16(n), ...q.bytes]);
    p.layer('LSA header', `type ${hex(type, 4)}, ${name}`, true); p.f('LS age', '1 s', u16(1), 'Seconds since it was written.'); p.f('LS type', `${hex(type, 4)}, ${name}`, u16(type), SCOPE[L.kind]);
    p.f('Link state ID', lsid(L), u32(lsid(L)), ID[L.kind]); p.f('Advertising router', rid(L.adv), ip(rid(L.adv)), 'Who wrote this LSA.'); p.f('Sequence number', hex(sq, 8), u32(sq), 'Goes up by one with each new version.'); p.f('LSA checksum', hex(ck, 4), u16(ck), 'Covers the LSA except its age.'); p.f('LSA length', n, u16(n), 'Header plus body.');
    body3(p, L);
  }
  const seg = (from, to) => `02:00:00:00:0${no(from)}:0${to}`;
  const LOOK = { router: 'Number of links', network: 'Attached router', link: 'Link-local address', intra: 'Referenced type' };
  /* One LS Update. to: 'seg' or 'p2p'. */
  function lsu(ver, from, L, on, seq) {
    const dr = from === V.DR || from === V.BDR || on === 'p2p';
    if (ver === 3) return ospf3({ from, smac: seg(from, on === 'seg' ? 0 : 1), src: ll(from), dst: dr ? 'ff02::5' : 'ff02::6' }, 4, p => { p.layer('Link State Update', '1 LSA'); p.f('Number of LSAs', 1, u32(1), 'One update can carry several.'); lsa3(p, L, seq); }).look(L.kind === 'router' ? 'Metric' : LOOK[L.kind]);
    const a = r => (on === 'seg' ? `10.0.123.${no(r)}` : `10.0.34.${no(r)}`), T = L.kind === 'router'
      ? { type: 1, id: rid(L.adv), adv: rid(L.adv), seq: 0x80000000 + seq, links: L.links.map(k => { if (k.t === 3) { const [n, m] = cut(k.prefix); return { t: 3, id: n, data: mask(m), m: k.metric }; } return k.t === 2 ? { t: 2, id: '10.0.123.3', data: `10.0.123.${no(L.adv)}`, m: k.metric } : { t: 1, id: rid(k.nbr), data: `10.0.34.${no(L.adv)}`, m: k.metric }; }) }
      : { type: 2, id: '10.0.123.3', adv: rid(L.adv), seq: 0x80000000 + seq, mask: '255.255.255.0', routers: L.routers.map(rid) };
    return W.lsu({ smac: seg(from, on === 'seg' ? 0 : 1), src: a(from), dst: dr ? '224.0.0.5' : '224.0.0.6', rid: rid(from), area: '0.0.0.0' }, [T]).look(L.kind === 'router' ? 'Number of links' : 'Attached router');
  }
  /* What was flooded before the figure starts: one LSA of each kind. */
  const EARLIER = { 3: [['router', 'R1'], ['network', 'R3'], ['link', 'R1', 'seg'], ['intra', 'R3', 'network']], 2: [['router', 'R1'], ['network', 'R3']] };
  const earlier = m => EARLIER[m.ver].map(([kind, adv, x]) => m.before.find(L => L.kind === kind && L.adv === adv && (kind !== 'link' || L.on === x) && (kind !== 'intra' || L.ref === x)));
  const hello3 = (from, to) => ospf3({ from, smac: seg(from, no(to)), src: ll(from), dst: 'ff02::5' }, 1, p => {
    p.layer('Hello', `lists ${rid(to)}`, true); p.f('Interface ID', no(to), u32(no(to)), 'The sender’s number for this interface. OSPFv2 had the network mask here. Nothing checks the subnet anymore, so two routers with different prefixes on one link still become neighbors.');
    p.f('Router priority', 1, [1], 'For the DR election. Not used on a point-to-point link.'); p.f('Options', optText, u24(OPT), 'E must match, as in OSPFv2.'); p.f('Hello interval', '10 s', u16(10), 'Must match.'); p.f('Dead interval', '40 s', u16(40), 'Must match. Two bytes here, four in OSPFv2.');
    p.f('Designated router', '0.0.0.0', [0, 0, 0, 0], 'A router ID in OSPFv3, not an address. None on this link.'); p.f('Backup designated router', '0.0.0.0', [0, 0, 0, 0], 'None.'); p.f('Neighbor', rid(to), ip(rid(to)), 'A router the sender has heard.');
  }).look('Interface ID');

  /* ---- EIGRP: the same Hello on both versions of IP ---- */
  const NOTE = 'EIGRP runs directly on IP, with protocol number 88 in both versions.';
  function eigrp(f, from, to) {
    const smac = seg(from, no(to)), body = p => {
      const at = p.bytes.length; p.layer('EIGRP header', 'Hello, AS 100', true); p.f('Version', 2, [2], 'The version of the packet header.'); p.f('Opcode', '5, Hello', [5], 'The same opcodes for both families.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the EIGRP packet only.');
      p.f('Flags', '0x00000000', u32(0), 'None.'); p.f('Sequence', 0, u32(0), 'A Hello isn’t acknowledged.'); p.f('Acknowledge', 0, u32(0), 'Nothing to acknowledge.'); p.f('Virtual router ID', 0, u16(0), 'The normal unicast family.');
      p.f('Autonomous system', 100, u16(100), 'Must match within a family. The IPv6 family may use another number than the IPv4 one, which is a good way to get lost.');
      p.layer('Parameters', 'hold time 15 s', true); p.f('Parameters TLV', '0x0001, 12 bytes', [0, 1, 0, 12], 'Type and length.'); p.f('K values', 'K1 = 1, K3 = 1', [1, 0, 1, 0, 0, 0], 'Must match. These are the defaults.'); p.f('Hold time', '15 s', u16(15), 'The sender’s setting. It needn’t match.');
      p.layer('Software version', 'TLV version 2.0'); p.f('Version TLV', '0x0004, 8 bytes', [0, 4, 0, 8], 'Type and length.'); p.f('Release', '17.0', [17, 0], 'The software release.'); p.f('TLV version', '2.0', [2, 0], 'Named mode with wide metrics.');
      const c = sum16(p.bytes.slice(at)); p.patch(ck, hex(c, 4), u16(c)); };
    if (f === 6) return v6mc({ smac, src: ll(from), dst: 'ff02::a' }, 88, 255, 'The link-local source keeps this packet on the link anyway, because no router forwards it.', body).look('Autonomous system');
    return W.frame({ smac, dmac: '01:00:5e:00:00:0a', src: `10.0.24.${no(from)}`, dst: '224.0.0.10', dstNote: 'All EIGRP routers on this link.', ttl: 2, tos: 0xc0, tosName: 'CS6', df: false, proto: 88, protoNote: NOTE }, body).look('Autonomous system');
  }

  /* ---- IS-IS: one Hello for both families. six: the interface has IPv6. mt: multi-topology is on. ---- */
  function iih(from, to, six, mt) {
    const p = new W.Packet(), smac = seg(from, no(to)), tlv = (t, name, sum, n) => { p.layer(`TLV ${t}, ${name}`, sum, true); p.f(`TLV ${t} type and length`, `${t}, ${n} bytes`, [t, n], 'Type, length, value. A router skips a type that it doesn’t know.'); };
    p.layer('IEEE 802.3', `${smac} → 09:00:2b:00:00:05`); p.f('Destination', '09:00:2b:00:00:05', W.mac('09:00:2b:00:00:05'), 'All IS-IS routers.'); p.f('Source', smac, W.mac(smac), 'The sending interface.'); const len = p.f('Length', '', [0, 0], 'A length, not an EtherType. Neither IPv4 nor IPv6 is involved in the transport.'), at = p.bytes.length;
    p.layer('LLC', 'ISO network layer'); p.f('DSAP, SSAP and control', 'fe fe 03', [0xfe, 0xfe, 3], 'Identifies an ISO protocol.'); const start = p.bytes.length;
    p.layer('IS-IS header', 'point-to-point Hello'); p.f('Protocol discriminator', '0x83, IS-IS', [0x83], 'Every IS-IS message starts with this byte.'); p.f('Header length', 20, [20], 'The fixed part.'); p.f('Version', 1, [1], 'Always 1.'); p.f('System ID length', '0, meaning 6 bytes', [0], 'Everyone uses 6.'); p.f('PDU type', '17, point-to-point Hello', [17], 'The same type, whichever families run.'); p.f('Version and reserved', '1, 0', [1, 0], 'Fixed.'); p.f('Maximum areas', '0, meaning 3', [0], 'The default.');
    p.layer('Hello', `${from}, level 2`, true); p.f('Circuit type', '2, level 2 only', [2], 'The level that this router offers here.'); p.f('Source ID', `0100.0000.000${no(from)}`, [1, 0, 0, 0, 0, no(from)], 'The sender’s system ID.'); p.f('Holding time', '30 s', u16(30), 'Written by the sender.'); const pdu = p.f('PDU length', '', [0, 0], 'The whole IS-IS message.'); p.f('Local circuit ID', 1, [1], 'The sender’s number for this interface.');
    tlv(240, 'three-way handshake', 'Up', 15); p.f('Adjacency state', '0, Up', [0], 'The sender hears the neighbor.'); p.f('Extended circuit ID', 1, u32(1), 'The sender’s interface.'); p.f('Neighbor system ID', `0100.0000.000${no(to)}`, [1, 0, 0, 0, 0, no(to)], 'Who it hears.'); p.f('Neighbor circuit ID', 1, u32(1), 'The neighbor’s interface.');
    tlv(1, 'area addresses', '49.0001', 4); p.f('Area address length', 3, [3], 'In bytes.'); p.f('Area address', '49.0001', [0x49, 0, 1], 'Level 2 ignores it.');
    tlv(129, 'protocols supported', six ? 'IPv4, IPv6' : 'IPv4', six ? 2 : 1); p.f('Protocols supported', six ? '0xcc, IPv4 and 0x8e, IPv6' : '0xcc, IPv4', six ? [0xcc, 0x8e] : [0xcc], 'What the sender routes on this interface. This is the one place where a missing family shows. With a shared map, IOS compares it with its own list.');
    tlv(132, 'IP interface address', `10.0.24.${no(from)}`, 4); p.f('IPv4 interface address', `10.0.24.${no(from)}`, ip(`10.0.24.${no(from)}`), 'The next hop for IPv4.');
    if (six) { tlv(232, 'IPv6 interface address', ll(from), 16); p.f('IPv6 interface address', ll(from), ip6bytes(ll(from)), 'The next hop for IPv6. A Hello carries the link-local address. Without this TLV, there is nothing to send to.'); }
    if (mt) { tlv(229, 'multi-topology', six ? 'maps 0 and 2' : 'map 0', six ? 4 : 2); p.f('Topology', '0, IPv4 unicast', u16(0), 'The normal map.'); if (six) p.f('Topology', '2, IPv6 unicast', u16(2), 'The link belongs to the IPv6 map, too. If this is missing, IPv6 paths are computed around the link.'); }
    p.patch(pdu, p.bytes.length - start, u16(p.bytes.length - start)); p.patch(len, p.bytes.length - at, u16(p.bytes.length - at)); return p.look('Protocols supported');
  }

  /* ---- Pings. hop 0 is the first link. ---- */
  const HOST = { A: '02:00:00:00:aa:01', S: '02:00:00:00:bb:01' }, m2 = (a, b) => HOST[a] || seg(a, b[0] === 'R' ? no(b) : 0);
  const echo6 = (h, seq) => { const p = W.icmp6(h, { type: 128, name: 'Echo request' }, p => { p.f('Identifier', 1, u16(1), 'Tells one ping process from another.'); p.f('Sequence number', seq, u16(seq), 'Goes up by one per ping.'); p.f('Data', '32 bytes', Array.from({ length: 32 }, (_, i) => 97 + (i % 23)), 'Filler.'); }); p.layers[1].fields.find(f => f.n === 'Hop limit').note = 'Each router lowers this by one. There is no header checksum to redo.'; return p.look('Hop limit'); };
  const ping = (w, i, seq) => { const [a, b] = [w.path[i], w.path[i + 1]], h = { smac: m2(a, b), dmac: m2(b, a) };
    return w.f === 4 ? W.ping({ ...h, ttl: 64 - i, seq, src: '10.0.10.10', dst: '10.0.40.10' }) : echo6({ ...h, src: '2001:db8:10::10', dst: '2001:db8:40::10', hop: 64 - i }, seq); };
  /* The router that has no route tells A. */
  function unreachable(w, seq) {
    const i = w.path.length - 1, at = w.at, back = w.path[i - 1], q = ping(w, i - 1, seq), inner = q.bytes.slice(14), src = at === 'R1' ? '2001:db8:10::1' : '2001:db8:12::2';
    const p = W.icmp6({ smac: m2(at, back), dmac: m2(back, at), src, dst: '2001:db8:10::10', hop: 64 }, { type: 1, code: 0, name: 'Destination unreachable' }, p => { p.f('Unused', 0, u32(0), 'Always zero.'); p.f('Original packet', `${inner.length} bytes`, inner, 'The packet that was dropped, so that the sender can tell which connection it belonged to.'); });
    const f = p.layers.at(-1).fields; f.find(x => x.n === 'Code').v = '0, no route'; f.find(x => x.n === 'Code').note = 'No route to the destination. The source address of this message names the router that has the gap.'; p.layers[1].fields.find(x => x.n === 'Hop limit').note = 'An ordinary packet, forwarded like any other.'; return p.look('Code');
  }

  /* ---- BGP ---- */
  const mapped = a => a.startsWith('::ffff:') && a.includes('.') ? '::ffff:' + ip(a.slice(7)).reduce((s, x, i) => s + (i === 2 ? ':' : '') + x.toString(16).padStart(2, '0'), '') : a;
  const NH = { '::ffff:10.0.12.1': 'An IPv4 address in IPv6 form: 80 zero bits, 16 ones, then 10.0.12.1. The field is filled in and useless, because no interface has such an address and no route leads to it.' };
  /* MP_REACH_NLRI with one or two next hops. The shared builder has room for one. */
  const reach = (nhs, route) => { const [a, n] = cut(route), bytes = nhs.map(x => ip6bytes(mapped(x))), r = [n, ...ip6bytes(a).slice(0, Math.ceil(n / 8))], size = 5 + 16 * nhs.length + r.length;
    return Object.assign(p => { p.f('MP_REACH_NLRI', `optional, ${size} bytes`, [0x80, 14, size], 'Attribute type 14. Routes of another family and their next hop travel in here, so the ordinary NEXT_HOP attribute isn’t used.'); p.f('Address family', 'IPv6 unicast', [0, 2, 1], 'Both routers must have listed this family in their OPEN.');
      p.f('Next hop length', bytes.length * 16, [bytes.length * 16], '16 for one address, 32 for a global and a link-local one.'); nhs.forEach((x, i) => p.f(i ? 'Link-local next hop' : 'Next hop', x, bytes[i], i ? 'Added only if the neighbor is on the same link. The routing table uses it.' : NH[x] || 'A global address. The receiver needs a route to it.')); p.f('Reserved', 0, [0], 'Always zero.'); p.f('Route', route, r, 'The prefix length in bits, then only as many bytes as it needs.'); }, { type: 14 }); };
  /* One packet for each event that has a message. Sequence numbers follow the sizes. */
  function bgp(m) {
    const seq = {}, out = {}, size = p => p.bytes.length;
    m.ev.forEach((e, i) => {
      if (!e.kind) return;
      if (e.data) { const w = { f: e.kind === 'p4' ? 4 : 6 }, h = { smac: seg('R3', 2), dmac: seg('R2', 3) }; out[i] = w.f === 4 ? W.ping({ ...h, ttl: 255, seq: 1, src: '10.255.0.3', dst: '10.9.0.1' }) : echo6({ ...h, src: '2001:db8:ffff::3', dst: '2001:db8:9::1', hop: 64 }, 1); return; }
      const inside = e.from === 'R2' && e.to === 'R3', six = inside ? e.kind === 'i6' : !m.v4, a = r => (inside ? (six ? `2001:db8:ffff::${no(r)}` : `10.255.0.${no(r)}`) : six ? `2001:db8:12::${no(r)}` : `10.0.12.${no(r)}`);
      const k = [e.from, e.to, inside && six].join(), rk = [e.to, e.from, inside && six].join(), port = inside ? (six ? 50003 : 50002) : 50001, cl = inside ? 'R2' : 'R1', mine = (seq[k] ??= 1), ack = (seq[rk] ??= 1);
      const h = { smac: seg(e.from, no(e.to)), dmac: seg(e.to, no(e.from)), src: a(e.from), dst: a(e.to), ttl: inside ? 255 : 1, hop: inside ? 255 : 1, tc: 0xc0, tcName: 'CS6' };
      const p = B.send(h, { sport: e.from === cl ? port : 179, dport: e.from === cl ? 179 : port, seq: mine, ack }, p => {
        if (e.kind === 'open') { const as = e.from === 'R1' ? 65001 : 65002, fam = !m.v4 ? ['ipv6'] : e.from === 'R2' && !m.act ? ['ipv4'] : ['ipv4', 'ipv6']; B.open(p, { as, id: rid(e.from), caps: [...fam, 'refresh', 'as4'] }); return; }
        const path = A.asPath([65001]), lp = inside ? [A.localPref(100)] : [];
        if (e.kind === 'u4' || e.kind === 'i4') B.update(p, { attrs: [A.origin(), path, A.nextHop(inside ? '10.255.0.2' : '10.0.12.1'), ...lp], routes: [V.N4] });
        else B.update(p, { attrs: [A.origin(), path, reach(inside ? [m.nh3] : m.nh, V.N6), ...lp], summary: `announces ${V.N6}` });
      });
      if (six) { const f = p.layers[1].fields.find(x => x.n === 'Hop limit'); f.note = inside ? 'iBGP starts at 255 on IOS.' : 'One link. eBGP neighbors are expected to be next to each other.'; }
      seq[k] = mine + size(p) - (six ? 74 : 54); out[i] = p.look(e.kind === 'open' ? (e.from === 'R2' && !m.act ? 'Capability: IPv4 unicast' : 'Capability: IPv6 unicast') : 'Next hop');
    });
    return out;
  }
  const hello = (o, e) => (e.kind === 'iih' ? iih(e.from, e.to, o.fault === 'none', o.proto === 'mt') : o.proto === 'eigrp' ? eigrp(e.kind === 'h6' ? 6 : 4, e.from, e.to) : e.kind === 'h6' ? hello3(e.from, e.to) : W.hello({ smac: seg(e.from, no(e.to)), src: `10.0.24.${no(e.from)}`, rid: rid(e.from), area: '0.0.0.0', hello: 10, dead: 40, pri: 1, seen: [rid(e.to)] }).look('Network mask'));
  const api = { lsu, earlier, hello3, hello, eigrp, iih, ping, unreachable, bgp, lsid, mapped };
  if (node) module.exports = api; else root.V6routePackets = api;
})(typeof self !== 'undefined' ? self : this);
