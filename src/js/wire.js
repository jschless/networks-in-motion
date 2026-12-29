/* Byte-accurate packets. Every field records where its bytes are, so the page can link the two.
   packet = { bytes:[...], layers:[{name, sum, open, fields:[{n, v, o, l, note}]}], focus:[layer, field] } */
(function (root) {
  const ip = s => s.split('.').map(Number);
  const u16 = n => [(n >> 8) & 255, n & 255], u24 = n => [(n >> 16) & 255, ...u16(n)], u32 = n => [...u16(n >>> 16), ...u16(n & 65535)];
  const hex = (n, w) => '0x' + (n >>> 0).toString(16).padStart(w, '0');
  const mac = s => s.split(':').map(x => parseInt(x, 16));
  const TYPES = { 1: 'Router LSA', 2: 'Network LSA', 3: 'Summary LSA', 4: 'ASBR summary LSA', 5: 'AS external LSA', 7: 'NSSA external LSA' };

  const sum16 = b => { let s = 0; for (let i = 0; i < b.length; i += 2) s += (b[i] << 8) + (b[i + 1] || 0); while (s >> 16) s = (s & 65535) + (s >> 16); return ~s & 65535; };
  /* RFC 2328 12.1.7: Fletcher checksum over the LSA without its age. The checksum sits at offset 14 of that range. */
  const fletcher = lsa => { const b = lsa.slice(2); b[14] = b[15] = 0; let c0 = 0, c1 = 0;
    for (const x of b) { c0 = (c0 + x) % 255; c1 = (c1 + c0) % 255; }
    let x = ((b.length - 15) * c0 - c1) % 255; if (x <= 0) x += 255;
    let y = 510 - c0 - x; if (y > 255) y -= 255;
    return (x << 8) | y; };

  class Packet {
    constructor() { this.bytes = []; this.layers = []; }
    layer(name, sum = '', open = false) { this.layers.push({ name, sum, open, fields: [] }); return this; }
    f(n, v, bytes, note = '') { const x = { n, v: String(v), o: this.bytes.length, l: bytes.length, note }; this.layers[this.layers.length - 1].fields.push(x); this.bytes.push(...bytes); return x; }
    patch(field, value, bytes) { field.v = String(value); bytes.forEach((b, i) => (this.bytes[field.o + i] = b)); }
    look(name) { this.focus = name; return this; }
  }

  /* Ethernet II, with an 802.1Q tag when the frame is on a trunk. */
  function ether(p, { smac, dmac, tag, pcp = 0 }, type, name) {    p.layer('Ethernet II', `${smac} → ${dmac}`);
    p.f('Destination', dmac, mac(dmac), dmac === 'ff:ff:ff:ff:ff:ff' ? 'Broadcast. Every switch floods this through the whole VLAN.' : dmac.startsWith('01:00:5e') ? dmac.startsWith('01:00:5e:00:00:') ? 'A multicast MAC built from the IP group address. Switches send groups in 224.0.0.x to every port in the VLAN, even with IGMP snooping.' : 'A multicast MAC built from the IP group address. A switch with IGMP snooping sends it only to ports that asked, and any other switch to every port in the VLAN.' : 'The next hop’s MAC address, not the final destination’s. It is rewritten at every router.');
    p.f('Source', smac, mac(smac), 'The interface that sent this frame on this link.');
    if (tag) {
      p.layer('802.1Q tag', `VLAN ${tag}`, true);
      p.f('Tag type', '0x8100', u16(0x8100), 'Sits where the EtherType would be and says that a VLAN tag follows. Only frames on trunks carry this.');
      p.f('Priority and VLAN ID', `priority ${pcp}, VLAN ${tag}`, u16(pcp * 8192 + tag), 'Three bits of priority, one drop-eligible bit, then twelve bits of VLAN ID. The receiving switch uses the VLAN ID and removes the tag before an access port.');
    }
    p.f('Type', `${hex(type, 4)}, ${name}`, u16(type), `Tells the receiver to hand the payload to ${name}.`);
  }
  const PROTO = { 1: 'ICMP', 2: 'IGMP', 4: 'IPv4', 6: 'TCP', 17: 'UDP', 47: 'GRE', 50: 'ESP', 58: 'ICMPv6', 88: 'EIGRP', 89: 'OSPF', 103: 'PIM', 112: 'VRRP' };
  const DST = { '224.0.0.5': 'AllSPFRouters: every OSPF router on this link.', '224.0.0.6': 'AllDRouters: only the DR and BDR listen here.' };
  /* An IPv4 header around body(p). Appends to p, so it also serves for a packet inside a tunnel. */
  function ip4(p, { src, dst, ttl = 64, proto, tos = 0, tosName = 'default', id = 0, df = proto !== 89, protoNote, dstNote }, body) {
    p.layer('IPv4', `${src} → ${dst}, TTL ${ttl}`);
    const at = p.bytes.length;
    p.f('Version and header length', '4, 20 bytes', [0x45], 'Version in the top four bits, then the header length in 32-bit words.');
    p.f('DSCP and ECN', tosName, [tos], tos === 0xc0 ? 'CS6 marks network control traffic, so QoS policy can protect it when a link is full.' : tos ? 'The top six bits mark the class of traffic for QoS.' : 'Default forwarding. No special treatment.');
    const len = p.f('Total length', '', [0, 0], 'IP header plus everything after it. The Ethernet header isn’t counted.');
    p.f('Identification', hex(id, 4), u16(id), 'Groups the fragments of one packet.' + (id ? '' : ' Unused here.'));
    p.f('Flags and fragment offset', df ? 'don’t fragment' : 'none', df ? [0x40, 0] : [0, 0], 'Whether routers may fragment the packet, and where a fragment belongs.');
    p.f('Time to live', ttl, [ttl], ttl === 1 ? 'A TTL of 1 keeps this packet on the link. No router will forward it.' : 'Each router lowers this by one and drops the packet at zero. In a loop, this is what ends it.');
    p.f('Protocol', `${proto}, ${PROTO[proto]}`, [proto], protoNote || (proto === 89 ? 'OSPF runs directly on IP. There is no TCP or UDP port, so an ACL must permit protocol 89.' : 'What the payload is.'));
    const ck = p.f('Header checksum', '', [0, 0], 'Covers the IP header only. It changes at every hop because the TTL does.');
    p.f('Source', src, ip(src), 'Who sent the packet.');
    p.f('Destination', dst, ip(dst), dstNote || DST[dst] || 'Where the packet is going. This stays the same end to end.');
    body(p);
    const n = p.bytes.length - at;
    p.patch(len, n, u16(n));
    const c = sum16(p.bytes.slice(at, at + 20));
    p.patch(ck, hex(c, 4), u16(c));
    return p;
  }
  const ip6bytes = s => { const [a, b] = s.split('::'), g = x => (x ? x.split(':') : []), l = g(a), r = g(b), all = b === undefined ? l : [...l, ...Array(8 - l.length - r.length).fill('0'), ...r]; return all.flatMap(x => u16(parseInt(x, 16))); };
  function ip6(p, { src, dst, hop = 64, next, tc = 0, tcName = 'default', dstNote }, body) {
    p.layer('IPv6', `${src} → ${dst}, hop limit ${hop}`);
    p.f('Version, traffic class, flow label', `6, ${tcName}, 0`, u32(0x60000000 + tc * 0x100000), 'Four bits of version, eight of traffic class for QoS, and twenty of flow label.');
    const len = p.f('Payload length', '', [0, 0], 'Everything after this 40-byte header. IPv4 counts its header, IPv6 doesn’t.');
    p.f('Next header', `${next}, ${PROTO[next]}`, [next], 'What follows. The same numbers as the IPv4 protocol field.');
    p.f('Hop limit', hop, [hop], hop === 255 ? 'Neighbor discovery requires 255. A router would lower it, so 255 proves the packet came from this link.' : 'Each router lowers this by one. There is no header checksum to redo.');
    p.f('Source', src, ip6bytes(src), src === '::' ? 'Unspecified: the sender has no address yet.' : 'Who sent the packet.');
    p.f('Destination', dst, ip6bytes(dst), dstNote || (dst.startsWith('ff') ? 'A multicast group. IPv6 has no broadcast.' : 'Where the packet is going.'));
    const at = p.bytes.length; body(p); const n = p.bytes.length - at; p.patch(len, n, u16(n));
    return p;
  }
  const v6 = h => h.src.includes(':');
  const pseudo = (h, proto, n) => (v6(h) ? [...ip6bytes(h.src), ...ip6bytes(h.dst), ...u32(n), 0, 0, 0, proto] : [...ip(h.src), ...ip(h.dst), 0, proto, ...u16(n)]);
  /* Either version of IP, chosen by the address, for a protocol carried on it. */
  const inet = (p, h, proto, body) => (v6(h) ? ip6(p, { ...h, next: proto }, body) : ip4(p, { ...h, proto }, body));
  /* Whole frames. h = { smac, dmac, tag, src, dst, ttl|hop, tos, tosName } */
  const frame = (h, body) => { const p = new Packet(); ether(p, h, v6(h) ? 0x86dd : 0x800, v6(h) ? 'IPv6' : 'IPv4'); return inet(p, h, h.proto, body); };
  /* seg = { sport, dport, name } where name says what the well-known port is. body(p) adds the payload layers. */
  const udpOn = (p, h, { sport, dport, name = '', open }, body = () => {}) => inet(p, h, 17, () => {
    p.layer('UDP', `port ${sport} → ${dport}`, open); const at = p.bytes.length;
    p.f('Source port', sport, u16(sport), 'The sending program.'); p.f('Destination port', name ? `${dport}, ${name}` : dport, u16(dport), 'The program that should receive this.');
    const len = p.f('Length', '', [0, 0], 'UDP header plus data.'), ck = p.f('Checksum', '', [0, 0], 'Covers the UDP packet and the IP addresses, so NAT has to update it.');
    body(p); const n = p.bytes.length - at; p.patch(len, n, u16(n));
    const c = sum16([...pseudo(h, 17, n), ...p.bytes.slice(at)]) || 0xffff; p.patch(ck, hex(c, 4), u16(c));
  });
  const FLAG = { FIN: 1, SYN: 2, RST: 4, PSH: 8, ACK: 16 };
  const tcpOn = (p, h, { sport, dport, name = '', seq = 1, ack = 0, flags = ['ACK'], win = 16384, mss, open }, body = () => {}) => inet(p, h, 6, () => {
    p.layer('TCP', `port ${sport} → ${dport}, ${flags.join(', ')}`, open); const at = p.bytes.length, bits = flags.reduce((x, f) => x | FLAG[f], 0);
    p.f('Source port', sport, u16(sport), 'The sending program.'); p.f('Destination port', name ? `${dport}, ${name}` : dport, u16(dport), 'The program that should receive this.');
    p.f('Sequence number', seq, u32(seq), 'The number of the first byte in this segment.'); p.f('Acknowledgment number', ack, u32(ack), 'The next byte the sender expects. Valid when ACK is set.');
    p.f('Header length', mss ? '24 bytes' : '20 bytes', [mss ? 0x60 : 0x50], 'In 32-bit words, in the top four bits.'); p.f('Flags', flags.join(', '), [bits], 'SYN opens a connection, ACK confirms, FIN closes, RST refuses or aborts.');
    p.f('Window', win, u16(win), 'How many more bytes the sender can accept.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the segment and the IP addresses, so NAT has to update it.');
    p.f('Urgent pointer', 0, [0, 0], 'Not used.'); if (mss) p.f('Option: maximum segment size', mss, [2, 4, ...u16(mss)], 'The largest segment this side will accept. Sent only with SYN.');
    body(p); const n = p.bytes.length - at, c = sum16([...pseudo(h, 6, n), ...p.bytes.slice(at)]); p.patch(ck, hex(c, 4), u16(c));
  });
  const start = h => { const p = new Packet(); ether(p, h, v6(h) ? 0x86dd : 0x800, v6(h) ? 'IPv6' : 'IPv4'); return p; };
  const udp = (h, seg, body) => udpOn(start(h), h, seg, body), tcp = (h, seg, body) => tcpOn(start(h), h, seg, body);
  /* ICMPv6 with its checksum. body(p) adds the fields after type, code and checksum. */
  const icmp6 = (h, { type, code = 0, name }, body) => inet(start(h), { hop: 255, ...h }, 58, p => {
    p.layer('ICMPv6', name, true); const at = p.bytes.length;
    p.f('Type', `${type}, ${name}`, [type], 'What this message is.'); p.f('Code', code, [code], 'A finer division of the type.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the message and the IPv6 addresses.');
    body(p); const n = p.bytes.length - at, c = sum16([...pseudo(h, 58, n), ...p.bytes.slice(at)]); p.patch(ck, hex(c, 4), u16(c));
  });

  const NAMES = { 1: 'Hello', 2: 'Database Description', 3: 'Link State Request', 4: 'Link State Update', 5: 'Link State Acknowledgment' };
  function ospf({ smac, src, dst = '224.0.0.5', dmac, rid, area, type }, body) {
    dmac = dmac || (dst === '224.0.0.5' ? '01:00:5e:00:00:05' : '01:00:5e:00:00:06');
    return frame({ smac, dmac, src, dst, ttl: 1, proto: 89, tos: 0xc0, tosName: 'CS6' }, p => {
      const at = p.bytes.length;
      p.layer('OSPF header', `type ${type}, ${NAMES[type]}`, type === 1);
      p.f('Version', 2, [2], 'OSPFv2, for IPv4. OSPFv3 is version 3.');
      p.f('Type', `${type}, ${NAMES[type]}`, [type], 'One of five: Hello, Database Description, Request, Update, Acknowledgment.');
      const len = p.f('Packet length', '', [0, 0], 'OSPF header plus body.');
      p.f('Router ID', rid, ip(rid), 'The sender’s identity. It must be unique in the whole OSPF domain.');
      p.f('Area ID', area, ip(area), 'The area of the sending interface. If the receiver’s interface is in another area, it drops the packet here.');
      const ck = p.f('Checksum', '', [0, 0], 'Covers the OSPF packet except the authentication field.');
      p.f('Authentication type', '0, none', [0, 0], '0 none, 1 plain text, 2 cryptographic. Both ends must match.');
      const auth = p.f('Authentication data', 'empty', Array(8).fill(0), 'The password, or a key ID and sequence number. The digest itself follows the packet.');
      body(p);
      const n = p.bytes.length - at;
      p.patch(len, n, u16(n));
      const c = sum16([...p.bytes.slice(at, auth.o), ...p.bytes.slice(auth.o + 8)]);
      p.patch(ck, hex(c, 4), u16(c));
    });
  }
  const optText = o => hex(o, 2) + (o & 2 ? ', E' : '') + (o & 8 ? ', N/P' : '');

  const hello = h => ospf({ ...h, type: 1 }, p => {
    p.layer('Hello', h.seen.length ? 'lists ' + h.seen.join(', ') : 'lists no neighbors', true);
    p.f('Network mask', '255.255.255.0', ip('255.255.255.0'), 'Must match on broadcast networks. Point-to-point links ignore it.');
    p.f('Hello interval', h.hello + ' s', u16(h.hello), 'Must match, or the Hello is dropped.');
    p.f('Options', optText(2), [2], 'E: this interface is in an area that accepts external routes. Stub and NSSA areas clear it, and both ends must agree.');
    p.f('Router priority', h.pri, [h.pri], 'Used to elect the DR. 0 means never.');
    p.f('Dead interval', h.dead + ' s', u32(h.dead), 'Must match, or the Hello is dropped. No Hello for this long means the neighbor is gone.');
    p.f('Designated router', h.dr || '0.0.0.0', ip(h.dr || '0.0.0.0'), 'The DR’s interface address on this segment. All zeros means none.');
    p.f('Backup designated router', h.bdr || '0.0.0.0', ip(h.bdr || '0.0.0.0'), 'The BDR’s interface address. All zeros means none.');
    h.seen.forEach(s => p.f('Neighbor', s, ip(s), 'A router ID the sender has heard. When you find your own here, traffic works both ways.'));
  });

  /* ---- LSAs ---- */
  const LSID = { 1: 'For a router LSA, the originator’s own router ID.', 2: 'For a network LSA, the DR’s interface address on the segment.', 3: 'For a summary LSA, the network being advertised.',
    4: 'For an ASBR summary, the router ID of the ASBR being advertised.', 5: 'For an external LSA, the outside network being advertised.', 7: 'For an NSSA external LSA, the outside network being advertised.' };
  const SCOPE = { 1: 'Floods within one area.', 2: 'Floods within one area.', 3: 'Written by an ABR, floods within one area.', 4: 'Written by an ABR, floods within one area.', 5: 'Written by an ASBR, floods through the whole domain except stub areas and NSSAs.', 7: 'Written by an ASBR inside an NSSA, floods within that area.' };
  const LINK = { 1: ['point-to-point', 'The neighbor’s router ID.', 'The originator’s own interface address.'], 2: ['transit', 'The DR’s interface address, which is the name of the network LSA to look up next.', 'The originator’s own interface address.'], 3: ['stub', 'The network address. Nothing is beyond it, so SPF adds it as a leaf.', 'The network mask.'] };

  function lsaHeader(p, L, first = true) {
    const len = lsaBytes(L).length, ck = fletcher(lsaBytes(L));
    if (first) p.layer('LSA header', `type ${L.type}, ${TYPES[L.type]}`, true);
    p.f('LS age', (L.age ?? 1) + ' s', u16(L.age ?? 1), 'Seconds since it was written. Refreshed at 1800, thrown away at 3600. Every hop adds at least 1.');
    p.f('Options', optText(L.opts ?? 2), [L.opts ?? 2], L.type === 7 ? 'P: asks the ABR to translate this into a type 5 for the rest of the domain.' : 'Capabilities of the originator. E is cleared in stub areas and NSSAs.');
    p.f('LS type', `${L.type}, ${TYPES[L.type]}`, [L.type], SCOPE[L.type]);
    p.f('Link state ID', L.id, ip(L.id), 'Its meaning depends on the type. ' + LSID[L.type]);
    p.f('Advertising router', L.adv, ip(L.adv), 'Who wrote this LSA. Only this router may change it. Type, link state ID and advertising router together identify an LSA.');
    p.f('Sequence number', hex(L.seq ?? 0x80000001, 8), u32(L.seq ?? 0x80000001), 'Goes up by one with each new version. The higher number wins, and a copy already held is not flooded again.');
    p.f('Checksum', hex(ck, 4), u16(ck), 'Covers the LSA except its age, so the age can change without breaking it.');
    p.f('Length', len, u16(len), 'LSA header plus body.');
  }
  function lsaBody(p, L) {
    p.layer(TYPES[L.type], '', true);
    if (L.type === 1) {
      const fl = (L.abr ? 1 : 0) | (L.asbr ? 2 : 0);
      p.f('Flags', hex(fl, 2) + (fl & 1 ? ', B: is an ABR' : '') + (fl & 2 ? ', E: is an ASBR' : ''), [fl, 0], 'B marks an area border router, E an AS boundary router.');
      p.f('Number of links', L.links.length, u16(L.links.length), 'A point-to-point interface produces two entries: one for the neighbor and one for the subnet.');
      L.links.forEach((k, i) => {
        const [name, a, b] = LINK[k.t];
        p.layer(`Link ${i + 1}, ${name}`, k.t === 3 ? `${k.id}, cost ${k.m}` : `to ${k.id}, cost ${k.m}`, true);
        p.f('Link ID', k.id, ip(k.id), a); p.f('Link data', k.data, ip(k.data), b);
        p.f('Link type', `${k.t}, ${name}`, [k.t], '1 point-to-point, 2 transit network, 3 stub network, 4 virtual link.');
        p.f('Number of TOS', 0, [0], 'Left over from an unused feature. Always 0.');
        p.f('Metric', k.m, u16(k.m), 'The cost of sending out of this interface.');
      });
    } else if (L.type === 2) {
      p.f('Network mask', L.mask, ip(L.mask), 'With the link state ID, this gives the subnet.');
      L.routers.forEach(r => p.f('Attached router', r, ip(r), 'A router fully adjacent to the DR on this segment. SPF treats the segment as a node with these neighbors, at cost 0.'));
    } else if (L.type < 5) {
      p.f('Network mask', L.mask, ip(L.mask), L.type === 4 ? 'Unused in type 4, so zero.' : 'With the link state ID, this gives the prefix.');
      p.f('Reserved', 0, [0], 'Always zero.');
      p.f('Metric', L.metric, u24(L.metric), 'The ABR’s own cost to get there. Other routers add their cost to the ABR. No topology is included.');
    } else {
      p.f('Network mask', L.mask, ip(L.mask), 'With the link state ID, this gives the prefix.');
      p.f('Metric type', 'E2', [0x80], 'E2 keeps the same metric everywhere. E1 adds the internal cost to reach the ASBR.');
      p.f('Metric', L.metric, u24(L.metric), 'Set at redistribution. IOS uses 20 by default, or 1 for routes from BGP.');
      p.f('Forwarding address', L.fwd, ip(L.fwd), L.fwd === '0.0.0.0' ? 'All zeros: send traffic to the ASBR that wrote this.' : 'Send traffic to this address, not to the advertising router. A translated type 5 keeps it.');
      p.f('External route tag', 0, u32(0), 'Carried along untouched. Route maps use it to stop redistribution loops.');
    }
  }
  /* The checksum covers the finished bytes, so encode the LSA once with a zero checksum to compute it. */
  function lsaBytes(L) {
    const q = new Packet(), body = new Packet(); lsaBody(body, L); q.layer('');
    [u16(L.age ?? 1), [L.opts ?? 2], [L.type], ip(L.id), ip(L.adv), u32(L.seq ?? 0x80000001), [0, 0], u16(20 + body.bytes.length)].forEach(b => q.f('', '', b));
    return [...q.bytes, ...body.bytes];
  }
  const checksum = L => fletcher(lsaBytes(L));

  const lsu = (h, lsas) => ospf({ ...h, type: 4 }, p => {
    p.layer('Link State Update', `${lsas.length} LSA${lsas.length > 1 ? 's' : ''}`);
    p.f('Number of LSAs', lsas.length, u32(lsas.length), 'One update can carry several LSAs, each complete with its own header.');
    lsas.forEach(L => { lsaHeader(p, L); lsaBody(p, L); });
  });
  const dbd = (h, { seq, init, more, master, lsas = [] }) => ospf({ ...h, type: 2 }, p => {
    const fl = (init ? 4 : 0) | (more ? 2 : 0) | (master ? 1 : 0);
    p.layer('Database Description', `sequence ${seq}`, true);
    p.f('Interface MTU', h.mtu, u16(h.mtu), 'The largest IP packet the sender’s interface can send. A receiver with a smaller MTU rejects this packet.');
    p.f('Options', optText(2), [2], 'The same capability bits as in the Hello.');
    p.f('Flags', hex(fl, 2) + (fl ? ', ' + [init && 'Init', more && 'More', master && 'Master'].filter(Boolean).join(', ') : ''), [fl], 'Init: first packet. More: others follow. Master: the sender sets the sequence numbers.');
    p.f('DD sequence number', seq, u32(seq), 'The master raises it each time. The follower repeats it to acknowledge.');
    lsas.forEach(L => lsaHeader(p, L));
  });
  const lsr = (h, lsas) => ospf({ ...h, type: 3 }, p => lsas.forEach(L => {
    p.layer('Request', TYPES[L.type], true);
    p.f('LS type', `${L.type}, ${TYPES[L.type]}`, u32(L.type), 'These three fields name exactly one LSA. No version is given: the sender wants the newest.');
    p.f('Link state ID', L.id, ip(L.id), LSID[L.type]); p.f('Advertising router', L.adv, ip(L.adv), 'Who wrote the LSA being requested.');
  }));
  const lsack = (h, lsas) => ospf({ ...h, type: 5 }, p => lsas.forEach(L => lsaHeader(p, L)));

  const ping = ({ ttl, seq, smac, dmac, src = '10.0.100.10', dst = '10.0.200.10', tag, reply }) => frame({ smac, dmac, src, dst, tag, ttl, proto: 1, tos: 0, tosName: 'default' }, p => {
    p.layer('ICMP', `echo ${reply ? 'reply' : 'request'}, sequence ${seq}`, true);
    const at = p.bytes.length;
    p.f('Type', reply ? '0, echo reply' : '8, echo request', [reply ? 0 : 8], 'A ping is type 8. The reply is type 0.'); p.f('Code', 0, [0], 'Not used for echo.');
    const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.');
    p.f('Identifier', 1, u16(1), 'Tells one ping process from another.'); p.f('Sequence number', seq, u16(seq), 'Goes up by one per ping. A gap in the replies is a lost packet.');
    p.f('Data', '32 bytes', Array.from({ length: 32 }, (_, i) => 97 + (i % 23)), 'Filler, sent back unchanged in the reply.');
    const c = sum16(p.bytes.slice(at)); p.patch(ck, hex(c, 4), u16(c));
  }).look('Time to live');

  const pad = p => { const n = 60 - p.bytes.length; if (n > 0) { p.layer('Padding', `${n} bytes`); p.f('Padding', `${n} zero bytes`, Array(n).fill(0), 'Ethernet frames must be at least 64 bytes, including the 4-byte checksum that the hardware adds.'); } return p; };
  function arp({ smac, dmac, tag, op, sip, tmac, tip }) {
    const p = new Packet(); ether(p, { smac, dmac, tag }, 0x806, 'ARP');
    p.layer('ARP', op === 1 ? `who has ${tip}?` : `${sip} is at ${smac}`, true);
    p.f('Hardware type', '1, Ethernet', u16(1), 'The kind of address being looked up.'); p.f('Protocol type', '0x0800, IPv4', u16(0x800), 'The kind of address already known.');
    p.f('Address lengths', '6 and 4 bytes', [6, 4], 'A MAC address is 6 bytes, an IPv4 address 4.');
    p.f('Operation', op === 1 ? '1, request' : '2, reply', u16(op), 'A request is broadcast. A reply goes to one host.');
    p.f('Sender MAC', smac, mac(smac), 'Nothing proves this is true. ARP spoofing abuses it, and dynamic ARP inspection checks it.'); p.f('Sender IP', sip, ip(sip), 'The receiver may add this pair to its own ARP cache.');
    p.f('Target MAC', tmac || 'unknown', mac(tmac || '00:00:00:00:00:00'), op === 1 ? 'Zero, because this is the question.' : 'The host that asked.'); p.f('Target IP', tip, ip(tip), 'The address being asked about.');
    return pad(p).look(tag ? 'Priority and VLAN ID' : op === 1 ? 'Destination' : 'Sender MAC');
  }
  /* bpdu = [root priority, root MAC, cost, bridge priority, bridge MAC, port] */
  function bpdu({ smac, b, age, settled }) {
    const p = new Packet(), t = n => u16(n * 256), body = 39;
    p.layer('IEEE 802.3', `${smac} → 01:80:c2:00:00:00`);
    p.f('Destination', '01:80:c2:00:00:00', mac('01:80:c2:00:00:00'), 'The bridge group address. Switches never forward frames sent to it, so a BPDU lives for one link.');
    p.f('Source', smac, mac(smac), 'The sending port.'); p.f('Length', body, u16(body), 'Values below 1536 are a length, not an EtherType.');
    p.layer('LLC', 'spanning tree'); p.f('DSAP, SSAP and control', '42 42 03', [0x42, 0x42, 3], 'Identifies the payload as spanning tree.');
    p.layer('RSTP BPDU', `root ${b[1]}, cost ${b[2]}`, true);
    p.f('Protocol', '0, spanning tree', [0, 0], 'Always 0.'); p.f('Version', '2, rapid', [2], '0 is 802.1D, 2 is rapid spanning tree, 3 is MST.'); p.f('BPDU type', '0x02', [2], 'Rapid and MST BPDUs both use type 2.');
    const fl = settled ? 0x3c : 0x0e; p.f('Flags', hex(fl, 2) + (settled ? ', designated, learning, forwarding' : ', designated, proposal'), [fl], 'The sender’s port role and state, plus the proposal and agreement bits that let RSTP skip the timers.');
    p.f('Root priority', b[0], u16(b[0]), 'Compared first. Lower wins. It moves in steps of 4096, because the low 12 bits carry the VLAN or instance.'); p.f('Root MAC', b[1], mac(b[1]), 'Breaks ties on priority. Lower wins, which often means the oldest switch.');
    p.f('Root path cost', b[2], u32(b[2]), 'The sender’s cost to the root. The receiver adds the cost of its own port.');
    p.f('Bridge priority', b[3], u16(b[3]), 'The sender’s own priority.'); p.f('Bridge MAC', b[4], mac(b[4]), 'With the priority, this is the sender’s bridge ID. It breaks ties between paths of equal cost.');
    p.f('Port ID', `128.${b[5]}`, [128, b[5]], 'Port priority and number. The last tie-breaker, for two links to the same switch.');
    p.f('Message age', age + ' s', t(age), 'One more for each switch between the sender and the root.'); p.f('Max age', '20 s', t(20), 'Information older than this is discarded. It also limits the diameter of the network.');
    p.f('Hello time', '2 s', t(2), 'How often BPDUs are sent. RSTP gives up on a neighbor after three misses.'); p.f('Forward delay', '15 s', t(15), 'How long a port spends in each waiting state when no quick handshake is possible.');
    p.f('Version 1 length', 0, [0], 'Always 0.');
    return pad(p).look(b[1] === b[4] ? 'Root MAC' : 'Root path cost');
  }

  /* Offsets plus hex: Wireshark reads this through File, Import from Hex Dump. */
  const dump = (b, per = 16) => { const out = []; for (let i = 0; i < b.length; i += per) out.push(i.toString(16).padStart(4, '0') + '  ' + b.slice(i, i + per).map(x => x.toString(16).padStart(2, '0')).join(' ')); return out.join('\n'); };

  const api = { hello, dbd, lsr, lsu, lsack, ping, arp, bpdu, checksum, dump, hex, TYPES,
    Packet, ether, ip4, ip6, inet, frame, udp, tcp, udpOn, tcpOn, icmp6, pad, sum16, u16, u24, u32, ip, ip6bytes, mac };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Wire = api;
})(typeof self !== 'undefined' ? self : this);
