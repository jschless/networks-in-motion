/* Turns DMVPN events into packets: NHRP (RFC 2332) and pings, both in GRE, as they leave the router on its internet side. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, G = node ? require('./tunnel.js') : root.Tunnel, D = node ? require('./dmvpn.js') : root.Dmvpn;
  const MAC = { HUB: '02:00:00:00:01:01', H1: '02:00:00:00:01:01', H2: '02:00:00:00:01:02', S1: '02:00:00:00:01:11', S2: '02:00:00:00:01:12', S3: '02:00:00:00:01:13' }, ISP = r => MAC[r].replace(/:01:(..)$/, ':02:$1');
  const { ip, u16, u32, hex } = W;

  const outer = (m, body, type, name) => {
    const src = m.from === 'S2' && m.nbma ? m.nbma : D.PUB[m.from], dst = m.to === 'S2' && m.nbma ? m.nbma : D.PUB[m.to], p = new W.Packet();
    W.ether(p, { smac: MAC[m.from], dmac: ISP(m.from) }, 0x800, 'IPv4');
    G.gre(p, { src, dst, ttl: 255, df: false, dstNote: 'A public address, the one NHRP calls the NBMA address. The internet routes on this and never looks inside.' }, { key: m.key ?? D.KEY, type, name }, body);
    p.layers[1].fields.find(x => x.n === 'Destination').n = 'Public destination';
    return p;
  };
  const icmp = (p, m) => W.ip4(p, { src: m.src, dst: m.dst, ttl: m.ttl, proto: 1, df: false, dstNote: 'The real destination. It stays the same whichever way the packet goes.' }, p => {
    p.layer('ICMP', `echo request, sequence ${m.seq}`); const at = p.bytes.length;
    p.f('Type and code', '8, echo request', [8, 0], 'A ping.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.');
    p.f('Identifier', m.ident ?? 1, u16(m.ident ?? 1), 'Tells one ping process from another.'); p.f('Sequence number', m.seq, u16(m.seq), 'Goes up by one per ping.');
    p.f('Data', '32 bytes', Array.from({ length: 32 }, (_, i) => 97 + (i % 23)), 'Filler.');
    const c = W.sum16(p.bytes.slice(at)); p.patch(ck, hex(c, 4), u16(c));
  });

  const OP = { req: [1, 'resolution request'], rep: [2, 'resolution reply'], regreq: [3, 'registration request'], regrep: [4, 'registration reply'], redirect: [8, 'traffic indication (redirect)'] };
  function nhrp(p, m) {
    const at = p.bytes.length, [op, name] = OP[m.kind], src = m.kind === 'redirect' ? 'HUB' : m.src || 'S2', nbma = src === 'S2' && m.nbma ? m.nbma : D.PUB[src], dst = m.kind === 'redirect' ? m.about.src : m.want || D.TUN.HUB;
    p.layer('NHRP header', name, true);
    p.f('Address family', '1, IPv4', u16(1), 'The kind of public address being mapped. NHRP was written for networks such as ATM, so this is open.');
    p.f('Protocol type', '0x0800, IPv4', u16(0x800), 'The kind of address inside the tunnel.'); p.f('Protocol SNAP', 0, [0, 0, 0, 0, 0], 'Only used when the protocol type can’t say it.');
    p.f('Hop count', m.hop, [m.hop], 'Each next hop server that forwards the message lowers it by one, so a message can’t circle forever.');
    const size = p.f('Packet size', '', [0, 0], 'Header and body, without GRE and IP.'), ck = p.f('Checksum', '', [0, 0], 'Covers the whole NHRP message.'), ext = p.f('Extension offset', '', [0, 0], 'Where the extensions begin.');
    p.f('Version', 1, [1], 'NHRP as in RFC 2332.');
    p.f('Message type', `${op}, ${name}`, [op], op === 8 ? 'Cisco’s addition for phase 3. RFC 2332 defines only types 1 to 7.' : '1 and 2 resolve, 3 and 4 register, 5 and 6 take a mapping back, 7 reports an error.');
    p.f('Source address length', 4, [4], 'The public address has 4 bytes.'); p.f('Source subaddress length', 0, [0], 'Left over from ATM.');
    p.layer(op === 8 ? 'Redirect' : 'NHRP addresses', '', true);
    p.f('Source protocol length', 4, [4], 'Tunnel addresses have 4 bytes.'); p.f('Destination protocol length', 4, [4], 'The same for the other address.');
    if (op === 8) { p.f('Unused', 0, [0, 0], 'Zero.'); p.f('Traffic code', '0, redirect', [0, 0], 'Why the message was sent.'); p.f('Unused', 0, [0, 0], 'Zero.'); }
    else {
      const reg = op > 2, fl = reg ? (m.unique ? 0x8000 : 0) : op === 1 ? 0xc800 : 0xf800;
      p.f('Flags', hex(fl, 4) + (reg ? (m.unique ? ', unique' : ', not unique') : op === 1 ? ', from a router, authoritative answer wanted' : ', authoritative and unique'), u16(fl), reg ? 'Unique asks the hub to refuse the same tunnel address from any other public address. The command “ip nhrp registration no-unique” clears it.' : 'Router: the sender is a router and not a host. Authoritative: the answer must come from the source, not from somebody’s cache.');
      p.f('Request ID', m.id, u32(m.id), 'The answer repeats this number.');
    }
    p.f('Source public address', nbma, ip(nbma), op === 1 ? 'The one who asks. S2 uses it to answer without going through the hub.' : op === 2 ? 'Still the one who asked. The answer itself is further down.' : op === 8 ? 'The hub that sends this redirect.' : 'What the hub has to store. If it differs from the outer IP source, there is a NAT device in between.');
    p.f('Source tunnel address', D.TUN[src], ip(D.TUN[src]), op > 2 && op < 8 ? 'Whose mapping this is.' : 'The same router, seen inside the tunnel.');
    p.f('Destination protocol address', dst, ip(dst), op === 8 ? 'The host whose packet took the detour.' : op > 2 ? 'The hub, as next hop server.' : /^10\.0\.0\./.test(dst) ? 'The question. In phase 2 it is the next hop from the routing table.' : 'The question. In phase 3 it is the final destination.');
    if (op === 8) { p.layer('Packet that took the detour', `${m.about.src} → ${m.about.dst}`, true); icmp(p, m.about); }
    else {
      const len = op === 2 ? m.len : m.unique ? 255 : 32, code = m.code || 0, own = op === 2;
      p.layer('Client information', own ? `${D.TUN.S2} is at ${D.PUB.S2}` : code ? `code ${code}` : `hold time ${D.HOLD} s`, true);
      p.f('Code', code ? '14, unique address already registered' : '0, success', [code], 'In a reply, whether it worked. Requests carry 0.');
      p.f('Prefix length', len, [len], own ? (len === 24 ? 'The answer covers the whole LAN behind S2, so one shortcut serves all its hosts.' : 'The answer covers one tunnel address.') : m.unique ? '255 stands for exactly this one address. A unique registration requires it.' : 'How many bits of the address count.');
      p.f('Unused', 0, [0, 0], 'Zero.'); p.f('MTU', 1400, u16(1400), 'The largest packet that this router wants to get through the tunnel.');
      p.f('Hold time', `${D.HOLD} s`, u16(D.HOLD), 'How long the mapping may be used. Spokes register again after a third of it.');
      p.f('Client address length', own ? 4 : 0, [own ? 4 : 0], own ? 'A public address follows.' : 'Zero: the addresses above are the ones meant.'); p.f('Client subaddress length', 0, [0], 'Not used.'); p.f('Client protocol length', own ? 4 : 0, [own ? 4 : 0], own ? 'A tunnel address follows.' : 'Zero, for the same reason.'); p.f('Preference', 0, [0], 'Orders several answers.');
      if (own) { p.f('Client public address', D.PUB.S2, ip(D.PUB.S2), 'The answer. S1 puts this in the outer IP header from now on.'); p.f('Client tunnel address', D.TUN.S2, ip(D.TUN.S2), 'The next hop that belongs to it.'); }
    }
    const e = p.bytes.length - at, word = m.word || D.WORD;
    p.layer('Authentication extension', `“${word}”`);
    p.f('Extension type', '7, authentication, must be understood', [0x80, 7], 'The top bit says that a receiver that doesn’t know this extension must refuse the message.'); p.f('Extension length', 4 + word.length, u16(4 + word.length), 'Bytes after this field.');
    p.f('Reserved', 0, [0, 0], 'Zero.'); p.f('Security parameter index', '1, clear text', u16(1), 'Cisco’s value for a plain password.'); p.f('Password', word, [...word].map(c => c.charCodeAt(0)), 'At most 8 characters, readable to anyone on the path. It stops accidents. IPsec stops attackers.');
    p.layer('End of extensions'); p.f('Extension type', '0, end', [0x80, 0], 'Nothing follows.'); p.f('Extension length', 0, [0, 0], 'Always 0.');
    const n = p.bytes.length - at; p.patch(size, n, u16(n)); p.patch(ext, e, u16(e)); const c = W.sum16(p.bytes.slice(at)); p.patch(ck, hex(c, 4), u16(c));
  }
  const LOOK = { data: 'Public destination', req: 'Destination protocol address', rep: 'Client public address', regreq: 'Flags', regrep: 'Code', redirect: 'Message type' };
  const make = m => (m.kind === 'data' ? outer(m, p => icmp(p, m), 0x800, 'IPv4') : outer(m, p => nhrp(p, m), 0x2001, 'NHRP')).look(LOOK[m.kind]);
  const title = m => ({ data: `Ping ${m.seq} in GRE`, req: `Resolution request, ${m.want}`, rep: `Resolution reply, ${m.want}`, regreq: 'Registration request', regrep: m.code ? 'Registration reply, refused' : 'Registration reply', redirect: 'Redirect' })[m.kind];
  const api = { make, title };
  if (node) module.exports = api; else root.DmvpnPackets = api;
})(typeof self !== 'undefined' ? self : this);
