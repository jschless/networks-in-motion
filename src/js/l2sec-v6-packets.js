/* Turns the messages of the IPv6 first-hop model into packets. Neighbor discovery comes from the IPv6 chapter's encoder. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, M = node ? require('./l2sec-v6.js') : root.L2secV6, V6 = node ? require('./ipv6-packets.js') : root.Ipv6Packets, V = node ? require('./ipv6.js') : root.Ipv6;
  const { u16, u32, ip6bytes, mac } = W, find = (p, n) => p.layers.flatMap(l => l.fields).find(f => f.n === n), layer = (p, l, n) => p.layers.find(x => x.name === l).fields.find(x => x.n === n);
  function nd(m) {
    const p = V6.packet({ kind: 'nd', ...m }), src = layer(p, 'IPv6', 'Source');
    if (m.type === 'ra') { const t = layer(p, 'ICMPv6', 'Type'); t.n = 'ICMPv6 type'; t.note = 'RA Guard looks for this number, 134, and for the port it came in on. Only a router sends it.'; src.note = m.who === 'X' ? 'The link-local address of X. This becomes the default router of everyone who believes the message.' : 'The link-local address of R1. Hosts use it as their default router.'; if (m.who === 'X') find(p, 'Prefix').note = 'A prefix that doesn’t belong to this network. On a host, it is the quickest sign of a rogue router.'; return p.look('ICMPv6 type'); }
    if (m.type === 'na') { find(p, 'Target address').note = 'R1’s address, sent by X. ND inspection looks this up in the binding table and finds it on another port.'; return p.look('Target address'); }
    return p;
  }
  /* DHCPv6 with rapid commit: a Solicit and a Reply do the work of four messages. */
  function dhcp(m) {
    const reply = m.type === 'Reply', dst = reply ? { dmac: M.MAC.A } : { dmac: V.groupMac(V.DHCPS), dstNote: 'All DHCPv6 servers and relay agents on this link.' };
    const p = W.udp({ smac: m.smac, src: m.src, dst: m.dst, ...dst }, { sport: reply ? 547 : 546, dport: reply ? 546 : 547, name: reply ? 'DHCPv6 client' : 'DHCPv6 server' }, p => {
      p.layer('DHCPv6', m.type, true); p.f('Message type', reply ? '7, Reply' : '1, Solicit', [reply ? 7 : 1], reply ? 'Only a server sends this type. DHCPv6 Guard drops it on a client port.' : 'A client looks for a server. Every port may send this.'); p.f('Transaction ID', '0x10a001', [0x10, 0xa0, 1], 'Picked by the client. A reply must carry the same number.');
      const duid = (code, who, x) => { p.layer(`Option: ${who} identifier`, x); p.f('Option code', `${code}, ${who} ID`, u16(code), 'Which option this is.'); p.f('Option length', 10, u16(10), 'Bytes after this field.'); p.f('DUID type and hardware', '3, link-layer; Ethernet', [0, 3, 0, 1], 'A DUID identifies the machine, not the interface.'); p.f(`DUID, ${who}`, x, mac(x), who === 'client' ? 'Who is asking.' : 'Which server this is. On a client, compare it with the server you expect.'); };
      duid(1, 'client', M.MAC.A); if (reply) duid(2, 'server', m.smac);
      p.layer('Option: rapid commit', 'two messages, not four'); p.f('Option code', '14, rapid commit', u16(14), 'The client accepts a Reply at once and skips Advertise and Request. Both ends must allow it.'); p.f('Option length', 0, u16(0), 'The option has no content.');
      if (!reply) { p.layer('Option: elapsed time', '0'); p.f('Option code', '8, elapsed time', u16(8), 'How long the client has been trying.'); p.f('Option length', 2, u16(2), 'Bytes after this field.'); p.f('Elapsed time', 0, u16(0), 'In hundredths of a second.'); }
      const n = reply ? 40 : 12; p.layer('Option: identity association', reply ? m.ip : 'any address', true); p.f('Option code', '3, IA_NA', u16(3), 'A container for ordinary addresses.'); p.f('Option length', n, u16(n), 'Bytes after this field.'); p.f('IAID', 1, u32(1), 'Tells the client’s interfaces apart.');
      const t = reply ? [302400, 483840] : [0, 0]; p.f('T1', `${t[0]} s`, u32(t[0]), 'When to renew with the same server.'); p.f('T2', `${t[1]} s`, u32(t[1]), 'When to try any server.');
      if (reply) { p.f('Address option', '5, 24 bytes', [...u16(5), ...u16(24)], 'An option inside an option.'); p.f('Address', m.ip, ip6bytes(m.ip), 'The switch copies this into its binding table, with the client’s MAC address and port.'); p.f('Preferred lifetime', '604800 s', u32(604800), 'After this, new connections avoid the address.'); p.f('Valid lifetime', '2592000 s', u32(2592000), 'After this, the lease is over, and so is the binding.');
        p.layer('Option: DNS servers', m.dns, true); p.f('Option code', '23, DNS servers', u16(23), 'One or more addresses.'); p.f('Option length', 16, u16(16), 'Bytes after this field.'); p.f('DNS server', m.dns, ip6bytes(m.dns), m.who === 'X' ? 'X itself. This is where the harm is done, because DHCPv6 has no field for a router.' : 'The company’s DNS server. DHCPv6 has no field for a router.'); }
      else { p.layer('Option: option request', 'DNS servers'); p.f('Option code', '6, option request', u16(6), 'What else the client would like to know.'); p.f('Option length', 2, u16(2), 'Bytes after this field.'); p.f('Requested option', '23, DNS servers', u16(23), 'There is no option for a default router to ask for.'); }
    });
    if (!reply) layer(p, 'Ethernet II', 'Destination').note = 'An IPv6 multicast MAC address: 33:33, then the last 32 bits of the group.';
    return p.look(m.who === 'X' ? 'DNS server' : 'Message type');
  }
  function ping(m) {
    const p = W.icmp6({ smac: m.smac, dmac: m.dmac, src: m.src, dst: m.dst, hop: 64 }, { type: 128, name: 'Echo request' }, p => {
      p.f('Identifier', m.who === 'X' ? 2 : 1, u16(m.who === 'X' ? 2 : 1), 'Tells one ping process from another.'); p.f('Sequence number', 1, u16(1), 'Goes up by one per ping.'); p.f('Data', '32 bytes', Array.from({ length: 32 }, (_, i) => 97 + i % 23), 'Filler.');
    });
    const s = layer(p, 'IPv6', 'Source'); s.n = 'Source IP'; s.note = m.who === 'X' ? 'A’s address, although the frame comes from X. Source guard compares this with the entries for the port.' : 'Source guard compares this with the entries for the port.';
    return p.look(m.who === 'A' && m.dmac === M.MAC.X ? 'Destination' : 'Source IP');
  }
  const dns = m => W.udp({ smac: m.smac, dmac: m.dmac, src: m.src, dst: m.dst }, { sport: 50053, dport: 53, name: 'DNS' }, p => {
    p.layer('DNS', 'query for files.example.com', true); p.f('Transaction ID', '0x2a01', u16(0x2a01), 'Matches the answer with the question.'); p.f('Flags', 'standard query, recursion desired', u16(0x100), 'A question from a client.'); p.f('Counts', '1 question', [0, 1, 0, 0, 0, 0, 0, 0], 'Questions, answers, authority records and additional records.');
    p.f('Name', 'files.example.com', ['files', 'example', 'com'].flatMap(s => [s.length, ...[...s].map(c => c.charCodeAt(0))]).concat(0), 'X can answer this with any address it likes.'); p.f('Type', 'A, an IPv4 address', u16(1), 'IPv6 carries the question, and the answer is about IPv4. So a rogue IPv6 DNS server also redirects IPv4 traffic.'); p.f('Class', 'IN', u16(1), 'Internet.');
  }).look('Name');
  const build = m => (m.type === 'ping' ? ping(m) : m.type === 'dns' ? dns(m) : ['Solicit', 'Reply'].includes(m.type) ? dhcp(m) : nd(m));
  const api = { build };
  if (node) module.exports = api; else root.L2secV6Packets = api;
})(typeof self !== 'undefined' ? self : this);
