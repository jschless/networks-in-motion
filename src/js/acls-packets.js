/* Turns access-list events into packets. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, X = node ? require('./acls.js') : root.Acls;
  /* Each cable has two MAC addresses. */
  const MAC = { 'A-R1': '02:00:00:00:00:0a', 'R1-A': '02:00:00:00:10:01', 'S-R1': '02:00:00:00:00:14', 'R1-S': '02:00:00:00:10:02', 'R1-R2': '02:00:00:00:10:03', 'R2-R1': '02:00:00:00:20:01', 'R2-D': '02:00:00:00:20:02', 'D-R2': '02:00:00:00:00:1e' };
  const PORT = { 22: 'SSH', 443: 'HTTPS', 53: 'DNS', 67: 'DHCP server', 68: 'DHCP client', 3389: 'remote desktop' };
  const field = (p, n) => p.layers.flatMap(l => l.fields).find(f => f.n === n), last = (p, n) => p.layers.flatMap(l => l.fields).filter(f => f.n === n).pop();
  const fill = n => Array.from({ length: n }, (_, i) => 97 + (i % 23));

  function dns(p, answer) {
    const name = ['updates', 'example', 'com'], q = [...name.flatMap(x => [x.length, ...[...x].map(c => c.charCodeAt(0))]), 0];
    p.layer('DNS', answer ? 'answer: 203.0.113.80' : 'query for updates.example.com', true);
    p.f('Transaction ID', '0x1a2b', [0x1a, 0x2b], 'Matches an answer to its query.'); p.f('Flags', answer ? '0x8180, response' : '0x0100, query', answer ? [0x81, 0x80] : [1, 0], 'The top bit says query or response. An access list can’t see this. It sees only the ports.');
    p.f('Counts', answer ? '1 question, 1 answer' : '1 question', [0, 1, 0, answer ? 1 : 0, 0, 0, 0, 0], 'Questions, answers, authority and additional records.');
    p.f('Question', 'updates.example.com, A', [...q, 0, 1, 0, 1], 'The name being looked up.');
    if (answer) p.f('Answer', '203.0.113.80', [0xc0, 12, 0, 1, 0, 1, 0, 0, 1, 44, 0, 4, 203, 0, 113, 80], 'The address, valid for 300 seconds.');
  }
  function dhcp(p, { offer, relayed }) {
    const chaddr = W.mac(MAC['A-R1']), z = n => Array(n).fill(0);
    p.layer('DHCP', offer ? 'Offer, 10.0.10.10' : 'Discover', true);
    p.f('Operation', offer ? '2, reply' : '1, request', [offer ? 2 : 1], 'Requests go to the server, replies to the client.'); p.f('Hardware type, length', '1, 6', [1, 6], 'Ethernet, with 6-byte addresses.');
    p.f('Hops', relayed && !offer ? 1 : 0, [relayed && !offer ? 1 : 0], 'A relay adds one.'); p.f('Transaction ID', '0x00003d1d', [0, 0, 0x3d, 0x1d], 'Ties the messages of one exchange together.');
    p.f('Seconds and flags', 'broadcast', [0, 0, 0x80, 0], 'The client asks for the reply as a broadcast, because it has no address yet.'); p.f('Client IP', '0.0.0.0', z(4), 'Empty until the client has a lease.');
    p.f('Your IP', offer ? X.A : '0.0.0.0', offer ? W.ip(X.A) : z(4), 'The address being offered.'); p.f('Next server IP', '0.0.0.0', z(4), 'Used for network boot.');
    p.f('Relay IP', relayed ? '10.0.10.1' : '0.0.0.0', relayed ? W.ip('10.0.10.1') : z(4), 'The relay’s address on the client’s subnet. The server sends its reply here, to R1 itself.');
    p.f('Client MAC', MAC['A-R1'], [...chaddr, ...z(10)], 'Who is asking.'); p.f('Server name and boot file', 'empty', z(192), 'Left over from BOOTP.'); p.f('Magic cookie', '63 82 53 63', [0x63, 0x82, 0x53, 0x63], 'Says that DHCP options follow.');
    p.f('Option 53, message type', offer ? '2, Offer' : '1, Discover', [53, 1, offer ? 2 : 1], 'Discover, Offer, Request, Acknowledge are 1, 2, 3 and 5.');
    if (offer) { p.f('Option 54, server', X.D, [54, 4, ...W.ip(X.D)], 'Which server made this offer.'); p.f('Option 51, lease', '86400 s', [51, 4, ...W.u32(86400)], 'One day. A client that loses its server keeps the address until this runs out.'); p.f('Option 1, mask', '255.255.255.0', [1, 4, 255, 255, 255, 0], 'The subnet mask.'); p.f('Option 3, router', '10.0.10.1', [3, 4, ...W.ip('10.0.10.1')], 'The default gateway.'); }
    p.f('End', '255', [255], 'No more options.');
  }

  /* One packet on the cable from a to b. */
  function on(q, a, b, ttl) {
    const h = { smac: MAC[`${a}-${b}`], dmac: MAC[`${b}-${a}`], src: q.src, dst: q.dst, ttl };
    if (q.proto === 'ospf') return W.hello({ smac: h.smac, src: q.src, rid: a === 'R1' ? '10.0.255.1' : '10.0.255.2', area: '0.0.0.0', hello: 10, dead: 40, pri: 1, dr: '10.0.12.2', bdr: '10.0.12.1', seen: [a === 'R1' ? '10.0.255.2' : '10.0.255.1'] }).look('Protocol');
    if (q.dst === '255.255.255.255') h.dmac = 'ff:ff:ff:ff:ff:ff', h.dstNote = 'Every host on this subnet. The client doesn’t know a server yet.';
    if (q.proto === 'icmp') return W.ping({ ...h, seq: 1 }).look('Source');
    if (q.frag) {
      const p = W.frame({ ...h, proto: 6, df: false, id: 0x4a21 }, x => { x.layer('Data', '64 bytes, no TCP header', true); x.f('Data', '64 bytes', fill(64), 'The rest of a segment. The TCP header, with the ports, is in the first fragment only. A list that wants a port has nothing to look at.'); });
      const f = field(p, 'Flags and fragment offset'), c = field(p, 'Header checksum'), at = field(p, 'Version and header length').o;
      p.patch(f, 'last fragment, offset 1480', W.u16(1480 / 8)); f.note = 'The offset isn’t zero, so this is a later fragment. The receiver joins the pieces by the identification above.';
      p.patch(c, '', [0, 0]); const s = W.sum16(p.bytes.slice(at, at + 20)); p.patch(c, W.hex(s, 4), W.u16(s)); return p.look('Flags and fragment offset');
    }
    const seg = { sport: q.sport, dport: q.dport, name: PORT[q.dport] || '', open: true };
    if (q.proto === 'udp') return W.udp(h, seg, p => (q.sport === 53 || q.dport === 53 ? dns(p, q.sport === 53) : dhcp(p, { offer: q.src === X.D || q.dport === 68, relayed: q.src !== '0.0.0.0' }))).look(q.src === '0.0.0.0' ? 'Source' : 'Destination port');
    const syn = q.flags.includes('SYN'), ack = q.flags.includes('ACK');
    const p = W.tcp(h, { ...seg, seq: syn ? 1000 + q.sport : 777, ack: ack ? 1001 + (syn ? q.dport : 0) : 0, flags: q.flags, mss: syn ? 1460 : undefined });
    last(p, 'Flags').note = ack ? 'ACK is set, and that is all “established” looks for. It doesn’t check that a connection exists.' : 'SYN without ACK is the first packet of a connection. “established” never matches it.';
    return p.look(ack ? 'Flags' : 'Destination port');
  }

  /* R1's answer to a denied packet. bad is the packet as it arrived, and a the first hop back. */
  function unreachable(bad, from, to, a, b, ttl = 255) {
    const at = field(bad, 'Version and header length').o, old = bad.bytes.slice(at), h = { smac: MAC[`${a}-${b}`], dmac: MAC[`${b}-${a}`], src: from, dst: to, ttl, proto: 1, df: false };
    return W.frame(h, p => {
      p.layer('ICMP', 'administratively prohibited', true); const s = p.bytes.length;
      p.f('Type', '3, destination unreachable', [3], 'The packet couldn’t be delivered.'); p.f('Code', '13, administratively prohibited', [13], 'A filter dropped it. A host that sees this knows that a router said no, and which router.');
      const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.'); p.f('Unused', 0, [0, 0, 0, 0], 'Code 4, fragmentation needed, carries the next hop’s MTU in here.');
      p.layer('The packet that was dropped', 'IP header and 8 bytes', true);
      p.f('Its IP header', `${old.slice(12, 16).join('.')} → ${old.slice(16, 20).join('.')}`, old.slice(0, 20), 'Copied back, so that the sender knows which packet this is about.');
      p.f('Its next 8 bytes', old[9] === 1 ? 'ICMP type, code, ID and sequence' : `ports ${old[20] * 256 + old[21]} → ${old[22] * 256 + old[23]}`, old.slice(20, 28), 'Enough to find the program that sent it.');
      const c = W.sum16(p.bytes.slice(s)); p.patch(ck, W.hex(c, 4), W.u16(c));
    }).look('Code');
  }

  /* First figure: the packet as R1 received it, and the ICMP message if it was denied. */
  const entry = q => (q.src === X.A ? ['A', 'R1', '10.0.10.1'] : ['R2', 'R1', '10.0.12.1']);
  const asked = q => { const [a, b] = entry(q); return on(q, a, b, a === 'A' ? 64 : 62); };
  const refused = q => { const [a, , ip] = entry(q); return unreachable(asked(q), ip, q.src, 'R1', a); };
  /* Second figure: hop k of one logged packet. */
  const FACE = { A: '10.0.10.1', S: '10.0.20.1', R2: '10.0.12.1', D: '10.0.12.1' };
  function logged(m, k) {
    const g = X.flow(m.f).legs[m.n], born = g.path[0] === 'R1' ? 255 : 64;
    if (!m.icmp) return on(g.pkt, m.path[k], m.path[k + 1], born - k);
    const n = m.path.length, bad = on(g.pkt, m.path[1], 'R1', born - (n - 2));
    return unreachable(bad, FACE[m.path[1]], g.pkt.src, m.path[k], m.path[k + 1], 255 - k);
  }
  const api = { asked, refused, logged };
  if (node) module.exports = api; else root.AclsPackets = api;
})(typeof self !== 'undefined' ? self : this);
