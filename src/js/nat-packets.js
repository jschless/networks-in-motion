/* Turns the packets of the NAT model into frames, and compares two of them. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire;
  const MAC = { A: '02:00:00:00:00:0a', B: '02:00:00:00:00:0b', W: '02:00:00:00:00:80', S: '02:00:00:00:00:05' };
  const R1 = { in: '02:00:00:00:10:01', out: '02:00:00:00:10:02' }, ISP = { R1: '02:00:00:00:20:01', S: '02:00:00:00:20:02' };
  const macOf = (x, peer) => (x === 'R1' ? (peer === 'ISP' ? R1.out : R1.in) : x === 'ISP' ? ISP[peer] : MAC[x]);
  const DATA = Array.from({ length: 32 }, (_, i) => 97 + (i % 23));
  /* The IP packet of p, added to w. */
  function ipOn(w, p) {
    const h = { src: p.src, dst: p.dst, ttl: p.ttl, id: p.id };
    if (p.proto === 'tcp') return W.tcpOn(w, h, { sport: p.sport, dport: p.dport, name: { 80: 'HTTP', 443: 'HTTPS' }[p.dport], seq: p.seq, ack: p.ack || 0, open: true, ...(p.what === 'SYN' ? { flags: ['SYN'], mss: 1460 } : p.what === 'SYN-ACK' ? { flags: ['SYN', 'ACK'], mss: 1460 } : { flags: p.ack ? ['RST', 'ACK'] : ['RST'], win: 0 }) });
    if (p.proto === 'udp') return W.udpOn(w, h, { sport: p.sport, dport: p.dport, open: true }, () => w.f('Data', '32 bytes', DATA, 'Filler. Nothing listens on this port.'));
    return W.ip4(w, { ...h, proto: 1 }, () => {
      const q = p.quote, name = q ? 'port unreachable' : p.reply ? 'echo reply' : 'echo request', type = q ? 3 : p.reply ? 0 : 8;
      w.layer('ICMP', name, true); const at = w.bytes.length;
      w.f('Type', `${type}, ${q ? 'destination unreachable' : name}`, [type], q ? 'An error report. It must quote the packet that caused it.' : 'A ping is type 8. The reply is type 0.');
      w.f('Code', q ? '3, port unreachable' : 0, [q ? 3 : 0], q ? 'The packet reached the host, but no program has that port open.' : 'Not used for echo.');
      const ck = w.f('Checksum', '', [0, 0], q ? 'Covers the ICMP message, and so the quoted headers too. NAT changes those, so it has to update this as well.' : 'Covers the ICMP message but not the IP addresses. It changes when NAT changes the identifier.');
      if (q) {
        w.f('Unused', 0, [0, 0, 0, 0], 'Zero for this code.');
        const x = new W.Packet(); ipOn(x, q); const base = w.bytes.length, note = { Source: 'The address that NAT changed on the way out. It has to change back here, or the host won’t recognize its own packet.', 'Source port': 'With PAT, this may be a port that the host never used. NAT restores it.', 'Header checksum': 'The quoted header has its own checksum. It changes together with the quoted address.', Checksum: 'The UDP checksum covers the addresses, so NAT restores this too.' };
        x.layers.slice(0, 2).forEach(l => { w.layer('Quoted ' + l.name, l.sum, true); l.fields.forEach(f => { if (f.o + f.l <= 28) w.f(f.n, f.v, x.bytes.slice(f.o, f.o + f.l), note[f.n] || 'Copied from the packet that caused the error.'); }); });
        if (w.bytes.length - base !== 28) throw new Error('quote length');
      } else {
        const id = p.reply ? p.dport : p.sport;
        w.f('Identifier', id, W.u16(id), 'Ping has no ports, so PAT uses this field in their place.'); w.f('Sequence number', 1, W.u16(1), 'Goes up by one per ping.'); w.f('Data', '32 bytes', DATA, 'Filler, sent back unchanged.');
      }
      const c = W.sum16(w.bytes.slice(at)); w.patch(ck, W.hex(c, 4), W.u16(c));
    });
  }
  const NOTE = { Source: 'Who sent the packet, as far as the receiver can tell. NAT replaces the address of an inside host here.', Destination: 'Where the packet is going. In an answer from outside, NAT puts the inside host’s address back here.' };
  function frame(hop) {
    const w = new W.Packet(), { from, to, p } = hop;
    W.ether(w, { smac: macOf(from, to), dmac: macOf(to, from) }, 0x800, 'IPv4'); ipOn(w, p);
    w.layers.filter(l => l.name === 'IPv4').forEach(l => l.fields.forEach(f => { if (NOTE[f.n]) f.note = NOTE[f.n]; }));
    /* Two fields are called Source and Destination, and the Ethernet ones come first. Name the IP ones apart so that focus finds them. */
    w.layers.find(l => l.name === 'IPv4').fields.forEach(f => { if (f.n === 'Source') f.n = 'Source address'; if (f.n === 'Destination') f.n = 'Destination address'; });
    return W.pad(w).look(p.reply || p.quote || [from, to].includes('S') && from === 'S' ? 'Destination address' : 'Source address');
  }
  /* The headers of a packet as 32-bit words: [{ name, bytes }]. */
  const IPW = ['length', 'ID, flags', 'TTL, sum', 'source', 'dest.'], L4 = { tcp: ['ports', 'sequence', 'ack', 'flags', 'checksum', 'MSS'], udp: ['ports', 'checksum'], icmp: ['checksum', 'identifier'] };
  function words(p) {
    const w = new W.Packet(); ipOn(w, p);
    const names = [...IPW, ...(p.quote ? ['checksum', 'unused', ...[...IPW, ...L4.udp].map(x => '» ' + x)] : L4[p.proto])];
    return names.filter((_, i) => i * 4 < w.bytes.length).map((name, i) => ({ name, bytes: w.bytes.slice(i * 4, i * 4 + 4) }));
  }
  const compare = (a, b) => { const y = words(b); return words(a).map((x, i) => ({ name: x.name, a: x.bytes, b: y[i].bytes, diff: x.bytes.map((v, k) => v !== y[i].bytes[k]) })); };
  const api = { frame, words, compare, macOf };
  if (node) module.exports = api; else root.NatPackets = api;
})(typeof self !== 'undefined' ? self : this);
