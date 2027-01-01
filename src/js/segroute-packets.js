/* What segment routing puts on the wire: IS-IS link-state packets with indexes and label blocks, pings under a stack of labels, and a BGP route with a color. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, L = node ? require('./labels.js') : root.Labels, B = node ? require('./bgp-wire.js') : root.BgpWire, M = node ? require('./segroute.js') : root.Segroute;
  const { u16, u24, u32, ip, hex } = W, { N, RS, LO, ENDS, HOST, BASE } = M;
  const macOf = (x, y) => (HOST[x] ? `02:00:00:00:0${x.toLowerCase()}:10` : HOST[y] ? `02:00:00:00:0${y.toLowerCase()}:01` : `02:00:00:00:${M.seg(x, y)}:0${N[x]}`);
  const sys = r => [1, 2, 0x55, 0, 0, N[r]], sid = r => `0102.5500.000${N[r]}`;
  /* Two bytes that make the checksum of the LSP come out even. off is where they sit. */
  const fletcher = (b, off) => { let c0 = 0, c1 = 0; for (const x of b) { c0 = (c0 + x) % 255; c1 = (c1 + c0) % 255; } let x = ((b.length - off - 1) * c0 - c1) % 255; if (x <= 0) x += 255; let y = 510 - c0 - x; if (y > 255) y -= 255; return [x, y]; };

  function tlvs(p, net, r) {
    const tlv = (t, name, sum, note, body, open) => { p.layer(`TLV ${t}, ${name}`, sum, open); const f = p.f(`TLV ${t} type and length`, '', [t, 0], note), at = p.bytes.length; body(); const n = p.bytes.length - at; p.patch(f, `${t}, ${n} bytes`, [t, n]); };
    const base = net.base[r], mine = net.sids.filter(s => s.node === r);
    tlv(1, 'area addresses', '49.0001', 'The area of the sender.', () => p.f('Area', '49.0001', [3, 0x49, 0, 1], 'One byte of length, then the area.'));
    tlv(129, 'protocols supported', 'IPv4', 'What the sender routes.', () => p.f('Protocol', '0xcc, IPv4', [0xcc], 'IPv6 would add 0x8e.'));
    tlv(137, 'dynamic hostname', r, 'Lets every router show names.', () => p.f('Hostname', r, [...r].map(c => c.charCodeAt(0)), 'The router’s name in plain letters.'));
    if (base !== undefined) tlv(242, 'router capability', `labels from ${base}`, 'What the whole router can do, as opposed to one link or one prefix.', () => {
      p.f('Router ID', LO[r], ip(LO[r]), 'Who this describes.'); p.f('Flooding flags', '0', [0], 'Not passed on to another level.');
      p.f('SR capabilities, type and length', '2, 9 bytes', [2, 9], 'A router without this sub-TLV has said nothing about segment routing, and its neighbors can’t send it these labels.');
      p.f('SR flags', '0x80, IPv4', [0x80], 'The router handles labeled IPv4 packets.');
      p.f('SRGB size', net.size, u24(net.size), 'How many labels the global block holds. An index at or above this number has no label on this router.');
      p.f('SID/label sub-TLV', '1, 3 bytes', [1, 3], 'A label follows.');
      p.f('SRGB first label', base, u24(base), 'Add the index to this number. The result is the label that this router expects.');
      const algos = [...new Set(mine.map(s => s.algo))]; p.f('SR algorithms', algos.map(a => (a ? `${a}, flexible` : '0, shortest path')).join(' and '), [19, algos.length, ...algos], 'Which ways of computing a path the router takes part in. 0 is the normal one. 128 to 255 are free for your own definitions.');
    }, true);
    const nbrs = Object.entries(ENDS).filter(([id, e]) => e.includes(r) && net.links[id]?.up).map(([id, e]) => [e.find(x => x !== r), net.links[id].cost]);
    tlv(22, 'extended IS reachability', nbrs.map(x => x[0]).join(', '), 'One entry for each neighbor.', () => nbrs.forEach(([x, cost]) => {
      p.f('Neighbor', `${sid(x)}.00 (${x})`, [...sys(x), 0], 'The router at the other end of the link.'); p.f('Metric', cost, u24(cost), 'The cost in this direction.');
      if (base === undefined) return p.f('Sub-TLV length', 0, [0], 'Nothing more about this link.');
      p.f('Sub-TLV length', 7, [7], 'More about this link follows.'); p.f('Adjacency SID, type and length', '31, 5 bytes', [31, 5], 'A label for this one link.');
      p.f('Adjacency SID flags and weight', '0x30, value, local', [0x30, 0], 'Value: what follows is a label and not an index. Local: it means something only on the router that sent it.');
      p.f(`Adjacency label to ${x}`, M.adj(r, x), u24(M.adj(r, x)), `Put this label on top when the packet is at ${r}, and ${r} sends it out of this link, whatever the link costs.`);
    }));
    tlv(135, 'extended IP reachability', `${LO[r]}/32`, 'The prefixes behind this router. Only the loopback is shown here.', () => {
      const n = 8 * mine.length; p.f('Prefix metric', 0, u32(0), 'The loopback is on the router itself.'); p.f('Flags and length', `up, ${n ? 'sub-TLVs follow, ' : ''}/32`, [(n ? 0x40 : 0) + 32], 'The top bit would mark a prefix that leaked down from level 2. The next one says whether sub-TLVs follow.'); p.f('Prefix', LO[r], ip(LO[r]), 'The loopback, which BGP uses as next hop.');
      if (n) p.f('Prefix sub-TLV length', n, [n], 'More about this prefix follows.');
      mine.forEach(s => { p.f('Prefix SID, type and length', '3, 6 bytes', [3, 6], 'The number that replaces a label protocol.'); p.f('Prefix SID flags', '0x40, node', [0x40], 'Node: the prefix stands for one router. With the P flag set, the router before this one would not pop the label.'); p.f('Prefix SID algorithm', s.algo ? `${s.algo}, flexible` : '0, shortest path', [s.algo], 'Which set of paths this index belongs to.'); p.f(s.algo ? `Index for algorithm ${s.algo}` : 'Index', s.idx, u32(s.idx), 'Must be unique in the whole domain for each prefix. Each router adds it to its own first label.'); });
    }, true);
  }
  /* The link-state packet of r, as it crosses one link. */
  function lsp(net, r, from, to, seq = 7) {
    const p = new W.Packet(), q = new W.Packet(), id = [...sys(r), 0, 0], smac = macOf(from, to), dmac = '09:00:2b:00:00:05'; q.layer(''); tlvs(q, net, r);
    p.layer('IEEE 802.3', `${smac} → ${dmac}`); p.f('Destination', dmac, W.mac(dmac), 'All intermediate systems. Used on point-to-point links.'); p.f('Source', smac, W.mac(smac), `${from}’s interface. Flooding passes the packet on unchanged, so only this header tells who sent it on this link.`); const n = 3 + 27 + q.bytes.length; p.f('Length', n, u16(n), 'A length, not an EtherType.');
    p.layer('LLC', 'ISO network layer'); p.f('DSAP, SSAP and control', 'fe fe 03', [0xfe, 0xfe, 3], 'Identifies an ISO protocol.');
    p.layer('IS-IS header', 'LSP, level 2'); p.f('Fixed header', 'LSP, level 2', [0x83, 27, 1, 0, 20, 1, 0, 0], 'Protocol number, header length, version, and type 20 for a level 2 link-state packet.');
    p.layer('LSP', `${r}.00-00, sequence ${hex(seq, 8)}`, true); p.f('PDU length', n - 3, u16(n - 3), 'The whole IS-IS message.'); p.f('Remaining lifetime', '1199 s', u16(1199), 'Counts down.'); p.f('LSP ID', `${sid(r)}.00-00 (${r})`, id, 'Who wrote this, however many routers passed it on.');
    p.f('Sequence number', hex(seq, 8), u32(seq), 'A higher number replaces the older version.'); const ck = fletcher([...id, ...u32(seq), 0, 0, 3, ...q.bytes], 12); p.f('Checksum', hex(ck[0] * 256 + ck[1], 4), ck, 'Covers everything from the LSP ID on.'); p.f('Flags and type', '0x03, level 2', [3], 'Not overloaded, not attached to another area.');
    tlvs(p, net, r); return p;
  }

  /* What a label on top means to the router that receives it. */
  function meaning(net, to, l) {
    const e = net.base[to] === undefined ? null : M.entry(net, to, l); if (!e) return `${to} has no entry for ${l}. It will drop the packet.`;
    return e.adj ? `${to}’s own label for its link to ${e.adj}.` : `${to}’s first label ${net.base[to]} plus index ${e.sid.idx}, which is ${e.sid.node}’s loopback${e.sid.algo ? `, on the paths of algorithm ${e.sid.algo}` : ''}.`;
  }
  /* One hop of the model: a ping of 84 bytes, with or without labels. */
  function hop(net, h) {
    const k = h.pkt, e = { smac: macOf(h.from, h.to), dmac: macOf(h.to, h.from) };
    const body = p => W.ip4(p, { src: k.src, dst: k.dst, ttl: k.ttl, proto: 1, id: 0x5100 + (k.seq || 1) * 16 + k.flow }, () => {
      p.layer('ICMP', `echo request, sequence ${k.seq}`, !k.labels.length); const at = p.bytes.length;
      p.f('Type and code', '8, echo request', [8, 0], 'A ping.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.'); p.f('Identifier', 7 + k.flow, u16(7 + k.flow), 'Tells one ping from another.'); p.f('Sequence number', k.seq, u16(k.seq), 'Goes up by one per ping.');
      p.f('Data', '56 bytes', Array.from({ length: 56 }, (_, i) => (i + 8) & 255), 'Filler.'); const c = W.sum16(p.bytes.slice(at)); p.patch(ck, hex(c, 4), u16(c));
    });
    if (k.labels.length) return L.frame(e, k.labels.map((l, i) => ({ ...l, note: i ? `Not read yet. The router that finds ${l.label} on top decides what it means.` : meaning(net, h.to, l.label) })), body).look('Label, class, bottom bit');
    const p = new W.Packet(); W.ether(p, e, 0x800, 'IPv4'); return body(p).look('Destination');
  }

  const color = c => Object.assign(p => { p.f('EXTENDED COMMUNITIES', 'optional, passed on, 8 bytes', [0xc0, 16, 8], 'Attribute type 16. Eight bytes each: a type and a value.'); p.f('Color', c, [3, 0x0b, 0, 0, ...u32(c)], 'What the traffic needs, as a number that you define. The router that sends the traffic looks for a policy with this color and this route’s next hop.'); }, { type: 16 });
  const route = c => B.send({ smac: macOf('P1', 'PE1'), dmac: macOf('PE1', 'P1'), src: LO.PE2, dst: LO.PE1, ttl: 253 }, { sport: 179, dport: 40100 + c, seq: 2000, ack: 3000 }, p => B.update(p, { attrs: [B.A.origin(), B.A.asPath([]), B.A.nextHop(LO.PE2), B.A.localPref(100), color(c)], routes: ['198.51.100.0/24'] })).look('Color');

  const api = { lsp, hop, route, macOf, sid, meaning };
  if (node) module.exports = api; else root.SegroutePackets = api;
})(typeof self !== 'undefined' ? self : this);
