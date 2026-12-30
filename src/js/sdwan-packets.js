/* Packets of the SD-WAN chapter: DTLS to the controllers, and IPsec tunnels with a VPN label between edge routers. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, U = node ? require('./tunnel.js') : root.Tunnel, L = node ? require('./labels.js') : root.Labels, S = node ? require('./sdwan.js') : root.Sdwan;
  const { SITE, CTRL } = S, PORT = 12346;
  const MAC = { A: '02:00:00:00:00:0a', B: '02:00:00:00:00:0b', E1: '02:00:00:00:11:01', E2: '02:00:00:00:12:01', HUB: '02:00:00:00:13:01', CTL: '02:00:00:00:14:01', MGR: '02:00:00:00:15:01', VAL: '02:00:00:00:16:01', NET: '02:00:00:00:99:01' };
  /* E2 chose these and told the Controller. LABEL stands for VPN 10. */
  const KEY = { 'E2-mpls': 0x2a51c30e, 'E2-inet': 0x2a51c30f, 'HUB-mpls': 0x7be20914, 'HUB-inet': 0x7be20915, 'E1-inet': 0x15d3a807, 'E1-mpls': 0x15d3a806 }, LABEL = { E2: 1003, HUB: 1007 };
  const own = (x, c = 'inet') => (CTRL[x] ? CTRL[x].ip : SITE[x][c]), seen = (x, c = 'inet') => (x === 'E1' && c === 'inet' ? SITE.E1.pub : own(x, c)), port = (x, c = 'inet') => (x === 'E1' && c === 'inet' ? SITE.E1.pubPort : PORT);
  const retitle = (p, n, v) => { const f = p.layers.flatMap(l => l.fields).find(f => f.n === n); if (f) f.v = v; return p; };

  /* ---- DTLS 1.2, RFC 6347 ---- */
  function record(p, type, name, epoch, seq, body) {
    p.layer('DTLS record', `${name}, epoch ${epoch}`, true);
    p.f('Content type', `${type}, ${name}`, [type], type === 23 ? 'Encrypted from here on. A device on the way can’t tell a configuration from a route.' : 'The opening messages are readable, because no key exists yet.');
    p.f('Version', 'DTLS 1.2', [0xfe, 0xfd], 'DTLS counts downward, so 1.2 is written fe fd.');
    p.f('Epoch', epoch, W.u16(epoch), 'Goes up when the keys change. Epoch 0 is unencrypted.'); p.f('Sequence number', seq, [0, 0, ...W.u32(seq)], 'UDP may lose or reorder packets, so DTLS counts for itself. TLS leaves this to TCP.');
    const len = p.f('Length', '', [0, 0], 'The rest of the record.'), at = p.bytes.length; body(p); const n = p.bytes.length - at; p.patch(len, n, W.u16(n));
  }
  function shake(p, type, name, seq, body) {
    p.layer('Handshake', name, true); p.f('Message type', `${type}, ${name}`, [type], 'Which step of the handshake this is.');
    const len = p.f('Length', '', [0, 0, 0], 'The whole message.'); p.f('Message number', seq, W.u16(seq), 'Lets the receiver put the steps in order.'); p.f('Fragment offset', 0, [0, 0, 0], 'A long message, such as a chain of certificates, is sent in pieces.');
    const frag = p.f('Fragment length', '', [0, 0, 0], 'The same as the length, so this message is in one piece.'), at = p.bytes.length; body(p); const n = p.bytes.length - at; [len, frag].forEach(f => p.patch(f, n, W.u24(n)));
  }
  const ext = (p, id, name, b, note) => p.f(`Extension: ${name}`, `${b.length} bytes`, [...W.u16(id), ...W.u16(b.length), ...b], note);
  const send = (from, to, sport, dport, src, dst, body, look) => retitle(W.udp({ smac: MAC[from], dmac: MAC.NET, src, dst, ttl: 64, tos: 0xc0, tosName: 'CS6' }, { sport, dport, open: true }, body), 'Destination port', dport === PORT ? `${dport}, SD-WAN control` : dport).look(look);
  /* nat: the same packet after E1's NAT router. */
  const hello = (sport, nat) => send('E1', 'VAL', nat ? SITE.E1.pubPort : sport, PORT, nat ? SITE.E1.pub : SITE.E1.inet, CTRL.VAL.ip, p => record(p, 22, 'handshake', 0, (sport - PORT) / 20, p => shake(p, 1, 'Client Hello', 0, p => {
    p.f('Version', 'DTLS 1.2', [0xfe, 0xfd], 'The newest version that the client offers.'); p.f('Random', '32 bytes', U.noise(0x51d + sport, 32), 'Goes into the keys, so that no two sessions get the same ones.');
    p.f('Session ID', 'empty', [0], 'A new session.'); p.f('Cookie', 'empty', [0], 'A server may answer with a cookie first, to be sure that the source address is real. That step isn’t shown.');
    p.f('Cipher suites', 'ECDHE-RSA with AES-256-GCM, or with AES-128-GCM', [...W.u16(4), 0xc0, 0x30, 0xc0, 0x2f], 'An offer. The server picks one.'); p.f('Compression', 'none', [1, 0], 'Not used any more.');
    const e = p.f('Length of extensions', '', [0, 0], 'All extensions together.'), at = p.bytes.length;
    ext(p, 10, 'supported groups', [0, 2, 0, 24], 'The elliptic curve for the key exchange, here secp384r1.'); ext(p, 11, 'point formats', [1, 0], 'How points on the curve are written.'); ext(p, 13, 'signature algorithms', [0, 2, 4, 1], 'RSA with SHA-256.');
    p.patch(e, p.bytes.length - at, W.u16(p.bytes.length - at)); })), 'Source port');
  const server = () => send('VAL', 'E1', PORT, SITE.E1.pubPort, CTRL.VAL.ip, SITE.E1.pub, p => record(p, 22, 'handshake', 0, 1, p => shake(p, 2, 'Server Hello', 1, p => {
    p.f('Version', 'DTLS 1.2', [0xfe, 0xfd], 'The version both will use.'); p.f('Random', '32 bytes', U.noise(0x7a1, 32), 'The server’s part.'); p.f('Session ID', 'empty', [0], 'The server doesn’t offer to resume this session.');
    p.f('Cipher suite', 'ECDHE-RSA with AES-256-GCM', [0xc0, 0x30], 'The choice. The server’s certificate follows in the next messages, and a request for the client’s.'); p.f('Compression', 'none', [0], 'Not used.'); })), 'Cipher suite');
  /* n is the size of what is inside. It is invented. */
  const sealed = (from, to, seq, n, what) => send(from, to, PORT, port(to), own(from), seen(to), p => record(p, 23, 'application data', 1, seq, p => { p.f('Nonce', '8 bytes', [0, 1, 0, 0, ...W.u32(seq)], 'Never repeats with the same key.'); p.f('Encrypted data', `${n} bytes`, U.noise(0x9e1 + seq * 7919 + n, n), `Inside is ${what}. The size is invented.`); p.f('Integrity check value', '16 bytes', U.noise(0x33 + seq + n, 16), 'Proves that nobody changed the packet.'); }), 'Encrypted data');

  /* ---- The tunnel: IP, UDP, ESP, a label for the VPN, then the packet. RFC 4023 describes MPLS in IP and in IPsec. ---- */
  const TOS = { ping: [0, 'default'], voice: [0xb8, 'EF'], bfd: [0xc0, 'CS6'] };
  function tunnel(kind, x, y, color, seq, opened, inner) {
    const p = new W.Packet(), [tos, tosName] = TOS[kind]; W.ether(p, { smac: MAC[x], dmac: MAC.NET }, 0x800, 'IPv4');
    U.esp(p, { src: own(x, color), dst: seen(y, color), ttl: 64, tos, tosName }, { spi: KEY[`${y}-${color}`], seq, next: kind === 'bfd' ? 17 : 137, opened, natt: { sport: PORT, dport: port(y, color) } }, inner);
    retitle(p, 'Destination port', `${port(y, color)}, SD-WAN tunnel`); if (opened) { retitle(p, 'Next header', '137, MPLS in IP'); p.layers.find(l => l.name === 'ESP trailer').sum = 'MPLS in IP'; }
    p.layers.flatMap(l => l.fields).forEach(f => { if (f.n === 'Security parameters index') f.note = `Picks the key. ${y} chose both and handed them to the Controller, which gave them to ${x}. No IKE took place.`; if (f.n === 'DSCP and ECN') f.note = kind === 'bfd' ? 'BFD is marked CS6 by default, so it travels in the provider’s class for control traffic. It measures that class, not the one that voice is in.' : kind === 'voice' ? 'Copied from the packet inside. It is all that the provider’s QoS can see.' : 'Copied from the packet inside.'; });
    return p.look(opened ? 'Label, class, bottom bit' : kind === 'bfd' ? 'DSCP and ECN' : 'Security parameters index');
  }
  const A = '10.10.1.10', B = '10.10.2.20', letters = n => Array.from({ length: n }, (_, i) => 97 + (i % 23));
  function payload(p, kind, seq, ttl) {
    const h = { src: A, dst: B, ttl, tos: TOS[kind][0], tosName: TOS[kind][1] };
    if (kind === 'voice') return W.udpOn(p, h, { sport: 20000, dport: 20002, open: true }, p => { p.layer('RTP', `voice, sequence ${seq}`); p.f('Version and flags', 'version 2', [0x80], 'The Real-time Transport Protocol.'); p.f('Payload type', '0, G.711', [0], 'The codec.'); p.f('Sequence number', seq, W.u16(seq), 'The phone hears a gap here as a lost packet.'); p.f('Timestamp', seq * 160, W.u32(seq * 160), 'Lets the phone play the sound at an even pace.'); p.f('Source identifier', '0x00000a0a', W.u32(0xa0a), 'Names the stream.'); p.f('Sound', '160 bytes', U.noise(seq + 77, 160), '20 ms of speech.'); });
    return W.ip4(p, { ...h, proto: 1 }, p => { p.layer('ICMP', `echo request, sequence ${seq}`, true); const at = p.bytes.length; p.f('Type', '8, echo request', [8], 'A ping.'); p.f('Code', 0, [0], 'Not used for echo.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.'); p.f('Identifier', 1, W.u16(1), 'Tells one ping process from another.'); p.f('Sequence number', seq, W.u16(seq), 'Goes up by one per ping.'); p.f('Data', '32 bytes', letters(32), 'Filler.'); const c = W.sum16(p.bytes.slice(at)); p.patch(ck, W.hex(c, 4), W.u16(c)); });
  }
  /* from and to may be a host. In the tunnel, hop counts the routers so far. */
  const data = (kind, x, y, color, seq, hop, opened) => tunnel(kind, x, y, color, 1000 + seq, opened, p => L.stack(p, [{ label: LABEL[y], ttl: 63 - hop, note: `Stands for VPN 10. ${y} chose the number and announced it with the route. After decryption, ${y} uses it to pick the VRF. A wrong or missing label would put the packet into another segment.` }], p => payload(p, kind, seq, 63 - hop)));
  const lan = (kind, from, to, seq, ttl) => { const p = new W.Packet(); W.ether(p, { smac: MAC[from], dmac: MAC[to] }, 0x800, 'IPv4'); payload(p, kind, seq, ttl); return W.pad(p).look('Destination'); };
  /* The format inside isn't published, so there is no opened view. */
  const bfd = (x, y, color, seq) => { const p = tunnel('bfd', x, y, color, seq, false, p => { p.layer('x'); p.f('x', '', Array(48).fill(0)); }), f = p.layers.flatMap(l => l.fields).find(f => f.n === 'Encrypted data'); f.note = 'A BFD Hello, encrypted like any data. An answer therefore proves the path, the NAT entry and the key at once. The size is invented.'; return p; };
  const api = { hello, server, sealed, data, lan, bfd, MAC, KEY, LABEL };
  if (node) module.exports = api; else root.SdwanPackets = api;
})(typeof self !== 'undefined' ? self : this);
