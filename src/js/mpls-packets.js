/* LDP messages, and the pings, probes and ICMP errors that cross the core with and without labels. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, L = node ? require('./labels.js') : root.Labels, M = node ? require('./mpls.js') : root.Mpls;
  const { u16, u32, ip } = W, { N, RS, LO, HOST } = M, KEEP = 64;
  const macOf = (x, y) => (HOST[x] ? `02:00:00:00:0${x.toLowerCase()}:10` : HOST[y] ? `02:00:00:00:0${y.toLowerCase()}:01` : `02:00:00:00:${M.seg(x, y)}:0${N[x]}`);
  const h2 = h => ({ smac: macOf(h.from, h.to), dmac: macOf(h.to, h.from) });
  const owner = l => RS.find(r => N[r] === Math.floor(l / 100)), dest = l => RS.find(r => N[r] === l % 100);
  const noteOf = l => (l === 0 ? 'Explicit null. The last router asked for it, so that the label header, and the class in it, survives the last hop.' : `${owner(l)} chose ${l} for ${LO[dest(l)]} and told its neighbors. The number means nothing to any other router.`);

  function icmp(p, h, { type, code = 0, name, codeText = '0', codeNote = 'Not used for echo.' }, body) {
    return W.ip4(p, { ...h, proto: 1 }, () => {
      p.layer('ICMP', name, true); const at = p.bytes.length;
      p.f('Type', `${type}, ${name.split(',')[0]}`, [type], 'What this message is. 8 is a ping, 0 its reply, 11 time exceeded, and 3 destination unreachable.'); p.f('Code', codeText, [code], codeNote);
      const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.');
      body(at); const c = W.sum16(p.bytes.slice(at)); p.patch(ck, W.hex(c, 4), u16(c));
    });
  }
  function carried(p, k) {
    if (k.kind === 'probe') return W.udpOn(p, { src: k.src, dst: k.dst, ttl: k.ttl, id: 0x3c00 + k.seq, df: false }, { sport: 40000, dport: 33433 + k.seq, name: 'traceroute', open: true }, () => p.f('Data', '32 bytes', Array.from({ length: 32 }, (_, i) => 64 + i), 'Filler. Nobody reads it.'));
    if (k.kind === 'ping' || k.kind === 'reply') {
      const back = k.kind === 'reply', n = k.size - 28;
      return icmp(p, { src: k.src, dst: k.dst, ttl: k.ttl, id: (back ? 0x2b00 : 0x1a00) + (k.seq || 1), df: !back || k.size > 1000 }, { type: back ? 0 : 8, name: `echo ${back ? 'reply' : 'request'}, sequence ${k.seq || 1}` }, () => {
        p.f('Identifier', 7, u16(7), 'Tells one ping process from another.'); p.f('Sequence number', k.seq || 1, u16(k.seq || 1), 'Goes up by one per ping.');
        p.f('Data', `${n} bytes`, Array.from({ length: n }, (_, i) => (i + 8) & 255), n > KEEP ? 'Filler. Only the first bytes are shown here.' : 'Filler, sent back unchanged in the reply.');
      });
    }
    const q = k.quote, T = { exceeded: { type: 11, name: 'time exceeded, TTL', codeText: '0, TTL exceeded in transit', codeNote: 'A router lowered a TTL to zero. It may have been the label’s TTL or the packet’s own.' }, port: { type: 3, code: 3, name: 'destination unreachable, port', codeText: '3, port unreachable', codeNote: 'The packet reached the host, but no program has that port open. Traceroute takes this as the end.' }, frag: { type: 3, code: 4, name: 'destination unreachable, too big', codeText: '4, fragmentation needed', codeNote: 'The packet doesn’t fit the next link, and its don’t-fragment bit is set.' } }[k.kind];
    return icmp(p, { src: k.src, dst: k.dst, ttl: k.ttl, tos: HOST.B === k.src ? 0 : 0xc0, tosName: HOST.B === k.src ? 'default' : 'CS6', id: 0x4d00 + q.seq, df: false }, T, () => {
      const ext = k.kind === 'exceeded' && q.labels.length;
      if (ext) { p.f('Unused', 0, [0], 'Always zero.'); p.f('Length', '32 words', [32], 'The quoted packet takes 32 words of 4 bytes. The label information starts after it.'); p.f('Unused', 0, [0, 0], 'Always zero.'); }
      else if (k.kind === 'frag') { p.f('Unused', 0, [0, 0], 'Always zero.'); p.f('MTU of the next link', k.fits, u16(k.fits), 'The largest packet that still fits once the label is added. The sender should use this size from now on.'); }
      else p.f('Unused', 0, [0, 0, 0, 0], 'Always zero.');
      const w = new W.Packet(); carried(w, q); const whole = ext || k.kind === 'port', part = w.bytes.slice(0, whole ? w.bytes.length : 28);
      p.layer('Quoted packet', `${q.src} → ${q.dst}, TTL ${q.ttl}`);
      p.f('IP header', `${q.src} → ${q.dst}, TTL ${q.ttl}`, part.slice(0, 20), 'The header of the lost packet as the router received it. The sender uses it to find out which packet this is about.');
      p.f('Start of its payload', `${part.length - 20} bytes`, part.slice(20), 'At least 8 bytes, which hold the UDP ports or the ping’s sequence number.');
      if (ext) {
        p.f('Padding', `${128 - part.length} zero bytes`, Array(128 - part.length).fill(0), 'Fills the quoted packet up to 128 bytes, so that older programs don’t trip over the extension.');
        const l = q.labels[0], o = [...u16(8), 1, 1, ...W.u24(l.label * 16 + 1), l.ttl], c = W.sum16([0x20, 0, 0, 0, ...o]);
        p.layer('MPLS extension', `label ${l.label}`, true);
        p.f('Extension version', 2, [0x20, 0], 'RFC 4884 lets a router add information to an ICMP error.'); p.f('Extension checksum', W.hex(c, 4), u16(c), 'Covers the extension only.');
        p.f('Object length', 8, u16(8), 'Object header plus one label.'); p.f('Class and type', 'MPLS label stack', [1, 1], 'RFC 4950. Traceroute prints this as [MPLS: Label … Exp 0].');
        p.f('Label on arrival', `${l.label}, last label`, W.u24(l.label * 16 + 1), 'The label the probe carried when it reached this router. This is how traceroute can show labels.'); p.f('Label TTL on arrival', l.ttl, [l.ttl], 'One. The router lowered it to zero, and that ended the probe.');
      }
    });
  }
  /* Large packets keep their true length on the wire, but only the first bytes are stored. */
  const cut = p => { const a = p.layers[p.layers.length - 1], f = a.fields[a.fields.length - 1]; if (f.n === 'Data' && f.l > KEEP) { p.wire = p.bytes.length; p.bytes.length -= f.l - KEEP; f.l = KEEP; } return p; };
  /* One hop of the model: { from, to, pkt }. */
  function hop(h) {
    const k = h.pkt, e = h2(h), labels = k.labels.map(l => ({ ...l, note: noteOf(l.label) })); let p;
    if (labels.length) p = L.frame(e, labels, q => carried(q, k)); else { p = new W.Packet(); W.ether(p, e, 0x800, 'IPv4'); carried(p, k); }
    if (k.kind === 'probe' && k.ttl === 1) p.layers.find(x => x.name === 'IPv4').fields.find(x => x.n === 'Time to live').note = labels.length ? 'One left. Nobody in the core looks at this field, only at the TTL in the label.' : h.to === 'B' ? 'One left, which is enough. B is the destination and doesn’t forward it.' : 'One left. The next router lowers it to zero, drops the packet and tells A.';
    return cut(p).look(labels.length ? 'Label, class, bottom bit' : { exceeded: k.kind === 'exceeded' && k.quote.labels.length ? 'Label on arrival' : 'Type', frag: 'MTU of the next link', port: 'Code' }[k.kind] || 'Time to live');
  }

  /* ---- LDP ---- */
  const TYPE = { 0x100: 'Hello', 0x200: 'Initialization', 0x201: 'KeepAlive', 0x300: 'Address', 0x400: 'Label Mapping' }; let id;
  function pdu(p, r, msgs) {
    p.layer('LDP', `from ${LO[r]}:0`, true);
    p.f('Version', 1, u16(1), 'Always 1.'); const len = p.f('PDU length', '', [0, 0], 'Everything after this field. One PDU can carry many messages.'), at = p.bytes.length;
    p.f('LSR ID', LO[r], ip(LO[r]), 'The sender’s LDP router ID. The loopback is the usual choice, and it has to be reachable.'); p.f('Label space', 0, u16(0), '0 means that the labels are valid on every interface of the router. The ID is written as 10.255.0.3:0.');
    msgs.forEach(m => m(p)); const n = p.bytes.length - at; p.patch(len, n, u16(n));
  }
  const msg = (type, sum, body = () => {}) => p => {
    p.layer(TYPE[type], sum, true); p.f('Message type', `${W.hex(type, 4)}, ${TYPE[type]}`, u16(type), 'Hellos use UDP. All other messages use the TCP session.');
    const len = p.f('Message length', '', [0, 0], 'Everything after this field.'), at = p.bytes.length; p.f('Message ID', id, u32(id++), 'A notification can point back to a message by this number.');
    body(p); const n = p.bytes.length - at; p.patch(len, n, u16(n));
  };
  const tlv = (p, type, name, n, note) => p.f('TLV', `${W.hex(type, 4)}, ${name}, ${n} bytes`, [...u16(type), ...u16(n)], note);
  const hello = r => msg(0x100, 'hold time 15 s', p => {
    tlv(p, 0x400, 'common Hello parameters', 4, 'Type and length, then the value. All LDP messages are built from such blocks.');
    p.f('Hold time', '15 s', u16(15), 'Without a Hello for this long, the neighbor is gone from this link. IOS sends one every 5 seconds.'); p.f('Flags', 'none', u16(0), 'The top bit marks a targeted Hello, sent to one address instead of the link.');
    tlv(p, 0x401, 'IPv4 transport address', 4, 'Optional, but nearly always there.'); p.f('Transport address', LO[r], ip(LO[r]), 'Where to open the TCP session. Each end needs a route to the other’s address. The router with the higher address opens it.');
  });
  const init = (r, to) => msg(0x200, 'KeepAlive time 180 s', p => {
    tlv(p, 0x500, 'common session parameters', 14, 'Both ends must accept these, or the session is refused.');
    p.f('Protocol version', 1, u16(1), 'Always 1.'); p.f('KeepAlive time', '180 s', u16(180), 'The lower value of the two is used. Without any message for this long, the session is closed.');
    p.f('Label advertisement', 'downstream unsolicited', [0], 'Labels are sent without being asked for. On demand would be 0x80.'); p.f('Path vector limit', 0, [0], 'For loop detection, which is off.');
    p.f('Maximum PDU length', '0, default', u16(0), 'Zero means the default of 4096 bytes.'); p.f('Receiver LSR ID', LO[to], ip(LO[to]), 'Who this session is for. A wrong ID is refused.'); p.f('Receiver label space', 0, u16(0), 'The label space of the receiver.');
  });
  const ka = () => msg(0x201, 'nothing to add');
  function addresses(r) {
    const list = [LO[r], ...Object.keys(M.PORT[r]).map(x => M.addr(r, x))];
    return msg(0x300, `${list.length} addresses`, p => {
      tlv(p, 0x101, 'address list', 2 + 4 * list.length, 'All of the sender’s addresses.'); p.f('Address family', '1, IPv4', u16(1), 'IPv6 would be 2.');
      list.forEach(a => p.f('Address', a, ip(a), 'An OSPF next hop is an interface address. This list tells the receiver which neighbor, and so which labels, belong to it.'));
    });
  }
  const mapping = (r, d) => { const l = M.label({}, r, d); return msg(0x400, `${LO[d]}/32, label ${l}${l === 3 ? ', implicit null' : ''}`, p => {
    tlv(p, 0x100, 'FEC', 8, 'Forwarding equivalence class: all the packets that this label stands for.'); p.f('Element type', '2, prefix', [2], 'The class is everything that goes to one prefix.'); p.f('Address family', '1, IPv4', u16(1), 'IPv6 would be 2.');
    p.f('Prefix', `${LO[d]}/32`, [32, ...ip(LO[d])], 'Length and address. The receiver uses the label only if its own route for exactly this prefix points to the sender.');
    tlv(p, 0x200, 'generic label', 4, 'The label itself.'); p.f('Label', l === 3 ? '3 (implicit null)' : l, u32(l), l === 3 ? 'The sender is the end of this path. Label 3 says “remove the label before you send it to me”. It never appears in a packet.' : `${r} says: if you have a packet for ${LO[d]}, send it to me with this label.`);
  }); };
  const MSGS = { init: (r, to) => [init(r, to)], initka: (r, to) => [init(r, to), ka()], ka: () => [ka()], map: r => [addresses(r), ...RS.map(d => mapping(r, d))] };
  const FLAGS = { syn: ['SYN'], synack: ['SYN', 'ACK'], ack: ['ACK'] };
  /* Message m of the model. earlier holds the messages before it, so that sequence numbers follow on. */
  function ldp(m, earlier = []) {
    const h = m.hops[m.hops.length - 1], tos = { tos: 0xc0, tosName: 'CS6' }; id = 1;
    if (m.type === 'hello') { id = 10 * N[m.from] + (m.again || 0); return W.udp({ smac: macOf(m.from, m.to), dmac: '01:00:5e:00:00:02', src: M.addr(m.from, m.to), dst: '224.0.0.2', dstNote: 'All routers on this link. No session is needed for a Hello, so it can work when the session can’t.', ttl: 1, ...tos }, { sport: 646, dport: 646, name: 'LDP' }, p => pdu(p, m.from, [hello(m.from)])).look('Transport address'); }
    const seq = { P1: 71000, P2: 52000 };
    const fill = (x, p) => { id = 100 * N[x.from] + 10 * Object.keys(MSGS).indexOf(x.type); if (MSGS[x.type]) pdu(p, x.from, MSGS[x.type](x.from, x.to)); };
    for (const x of earlier.filter(x => x.type !== 'hello')) { const q = new W.Packet(); fill(x, q); seq[x.from] += q.bytes.length + (FLAGS[x.type]?.includes('SYN') ? 1 : 0); }
    const [sport, dport] = m.from === 'P2' ? [41003, 646] : [646, 41003], syn = FLAGS[m.type]?.includes('SYN');
    return W.tcp({ ...h2(h), src: LO[m.from], dst: LO[m.to], ttl: h.pkt.ttl, id: 0x600 + seq[m.from] % 1000, ...tos }, { sport, dport, name: dport === 646 ? 'LDP' : 'the port P2 chose', seq: seq[m.from], ack: m.type === 'syn' ? 0 : seq[m.to], flags: FLAGS[m.type] || ['PSH', 'ACK'], mss: syn ? 1460 : undefined, open: !!FLAGS[m.type] }, p => fill(m, p)).look({ syn: 'Destination port', synack: 'Flags', ack: 'Flags', init: 'KeepAlive time', initka: 'KeepAlive time', ka: 'Message type', map: 'Label' }[m.type]);
  }
  const api = { hop, ldp, macOf };
  if (node) module.exports = api; else root.MplsPackets = api;
})(typeof self !== 'undefined' ? self : this);
