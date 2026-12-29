/* Turns the packets of both firewall models into frames. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, F = node ? require('./firewall.js') : root.Firewall;

  /* NTP version 4, 48 bytes. Fixed times: the figure is about the ports. */
  const ERA = 3976214400, stamp = (s, frac) => [...W.u32(ERA + s), ...W.u32(frac)];
  function ntp(p, req) {
    p.layer('NTP version 4', req ? 'client' : 'server, stratum 2', !req);
    p.f('Leap, version and mode', req ? '0, 4, 3 client' : '0, 4, 4 server', [req ? 0x23 : 0x24], 'Mode 3 is a question, 4 an answer. The firewall here doesn’t look this deep. It knows an answer by its addresses and ports.');
    p.f('Stratum', req ? 3 : 2, [req ? 3 : 2], 'The distance from a reference clock.'); p.f('Poll', '6, 64 s', [6], 'The client asks again after this time. That is longer than the 30 second timeout, so every question makes a new session.');
    p.f('Precision', '−20, about 1 µs', [0xec], 'How finely the sender can read its clock.'); p.f('Root delay', '15 ms', W.u32(983), 'The round trip to the reference clock.'); p.f('Root dispersion', '10 ms', W.u32(655), 'How far the clock may have drifted.');
    p.f('Reference ID', '192.0.2.123', W.ip('192.0.2.123'), 'The source that the sender follows.'); p.f('Reference timestamp', '20 s ago', stamp(0, 0), 'When the sender’s clock was last set.');
    p.f('Origin timestamp', req ? 'empty' : 'copied from the request', req ? Array(8).fill(0) : stamp(20, 0), req ? 'The server fills this in.' : 'A copy of the time in the request. The client drops a reply that doesn’t repeat it, which is a small session check of its own.');
    p.f('Receive timestamp', req ? 'empty' : 'server’s clock', req ? Array(8).fill(0) : stamp(20, 0x10000000), 'When the server got the request.'); p.f('Transmit timestamp', 'sender’s clock', stamp(20, req ? 0 : 0x10100000), 'When this packet left.');
  }

  /* Two layers have fields called Source and Destination. Name the IP ones apart so that focus finds them. */
  function rename(p, notes = {}) {
    p.layers.forEach(l => l.fields.forEach(f => { if (l.name === 'IPv4' && f.n === 'Source') f.n = 'Source address'; if (l.name === 'IPv4' && f.n === 'Destination') f.n = 'Destination address'; if (notes[f.n]) f.note = notes[f.n]; }));
    return p;
  }
  const KEYS = { 'Source address': 'One of the five values that name a session: two addresses, two ports and the protocol. In the answer, source and destination are swapped.', 'Destination address': 'Part of the session’s name. Its route decides the interface the packet leaves by, and so the second zone.', 'Source port': 'Part of the session’s name. The client picks a new one for every connection. The sender sets it freely, so a rule that trusts a source port trusts everyone.', 'Destination port': 'Part of the session’s name, and usually what the policy tests.' };
  const flags = w => ({ SYN: ['SYN'], 'SYN-ACK': ['SYN', 'ACK'], ACK: ['ACK'], FIN: ['FIN', 'ACK'], data: ['PSH', 'ACK'] }[w] || ['ACK']);

  /* ---- One firewall ---- */
  const MAC = { A: '02:00:00:00:00:0a', B: '02:00:00:00:00:0b', W: '02:00:00:00:00:80', S: '02:00:00:00:00:53', X: '02:00:00:00:00:66' };
  const PORT = { A: '02:00:00:00:10:01', B: '02:00:00:00:10:02', W: '02:00:00:00:10:03', ISP: '02:00:00:00:10:00' }, ISP = { FW: '02:00:00:00:20:01', S: '02:00:00:00:20:02', X: '02:00:00:00:20:02' };
  const macOf = (x, peer) => (x === 'FW' ? PORT[peer] : x === 'ISP' ? ISP[peer] : MAC[x]);
  /* The devices that a packet passes, in order. */
  const path = p => [p.from, ...(F.VIA[p.from] === 'ISP' ? ['ISP'] : []), ...(p.from === 'FW' || p.to === 'FW' ? [] : ['FW']), ...(F.VIA[p.to] === 'ISP' ? ['ISP'] : []), p.to];
  function zoned(p, leg) {
    const way = path(p), h = { smac: macOf(way[leg], way[leg + 1]), dmac: macOf(way[leg + 1], way[leg]), src: F.IP[p.from], dst: F.IP[p.to], ttl: 64 - leg };
    if (p.proto === 'udp') return rename(W.udp(h, { sport: p.sport, dport: p.dport, name: p.dport === 123 ? 'NTP' : '', open: true }, w => ntp(w, p.what === 'NTP request')), KEYS).look(p.dport === 123 ? 'Destination port' : 'Source port');
    return W.pad(rename(W.tcp(h, { sport: p.sport, dport: p.dport, name: F.SERVICE[p.dport] || '', seq: p.seq, ack: p.ack, flags: flags(p.what), ...(/SYN/.test(p.what) ? { mss: 1460 } : {}), open: true }), { ...KEYS, Flags: 'The firewall reads these to follow the connection. Only a SYN alone may start a session. FIN and RST end it.' })).look(p.stray && p.sport === 443 ? 'Source port' : 'Flags');
  }

  /* ---- Two firewalls ---- */
  const N = { A: 1, R1: 2, FW1: 3, FW2: 4, R2: 5, S: 6 }, mac2 = (a, b) => `02:00:00:01:0${N[a]}:0${N[b]}`;
  const LEN = 36, body = Array.from({ length: LEN }, (_, i) => (i * 73 + 141) & 255);
  /* Legs that can be opened: not the hand-over inside the cluster, whose format is the vendor's own. */
  const legs = e => e.way.slice(1).map((to, i) => ({ i, from: e.way[i], to })).filter(l => l.i < Math.max(1, e.cut) && !(l.from[0] === 'F' && l.to[0] === 'F'));
  function pathed(e, i) {
    const { p, way } = e, over = e.over && i > way.indexOf(e.owner) - 1 ? 1 : 0, h = { smac: mac2(way[i], way[i + 1]), dmac: mac2(way[i + 1], way[i]), src: F.T2[p.from], dst: F.T2[p.to], ttl: 64 - i + over };
    const a = p.from === 'A', num = { SYN: [1000, 0], 'SYN-ACK': [5000, 1001], ACK: [1001, 5001], data: [1001, 5001], keepalive: [1000, 5001], 'keepalive ACK': [5001, 1001], 'data ACK': [5001, 1001 + LEN] }[p.what];
    const w = W.tcp(h, { sport: p.sport, dport: p.dport, name: a ? 'SSH' : '', seq: num[0], ack: num[1], flags: flags(p.what), ...(/SYN/.test(p.what) ? { mss: 1460 } : {}), open: true }, q => { if (p.what === 'data') { q.layer('SSH', 'encrypted', true); q.f('Encrypted data', `${LEN} bytes`, body, 'The firewall can count these bytes but can’t read them.'); } });
    rename(w, { ...KEYS, Flags: 'A firewall that has no session for this packet looks here first. Anything but a SYN alone is refused, however good the policy is.', 'Sequence number': p.what === 'keepalive' ? '1000, one less than the next new byte. S already has that byte and must say so. That is the whole trick of a keepalive.' : 'The number of the first byte in this segment. Many firewalls also check that it fits the window.' });
    return W.pad(w).look(p.what === 'keepalive' ? 'Sequence number' : 'Flags');
  }
  const api = { zoned, path, pathed, legs };
  if (node) module.exports = api; else root.FirewallPackets = api;
})(typeof self !== 'undefined' ? self : this);
