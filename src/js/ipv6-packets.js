/* Turns IPv6 model messages into packets. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, V = node ? require('./ipv6.js') : root.Ipv6;
  const { u16, u32, ip6bytes, mac } = W;
  const GROUPS = { [V.ALLN]: 'All nodes on this link. The closest thing IPv6 has to a broadcast.', [V.ALLR]: 'All routers on this link. A device joins this group when it starts to route IPv6.', [V.DHCPS]: 'All DHCPv6 servers and relay agents on this link.' };
  const head = m => { const multi = m.dst.startsWith('ff'); return { smac: m.smac, dmac: m.dmac || V.groupMac(m.dst), src: m.src, dst: m.dst, ...(m.hop ? { hop: m.hop } : {}), dstNote: GROUPS[m.dst] || (multi ? 'The solicited-node group: ff02::1:ff, then the last 24 bits of the address in question. Usually one host has joined it.' : undefined) }; };
  /* The shared Ethernet note is about unicast. A 33:33 address needs its own. */
  const fix = (p, m) => { if (m.dst.startsWith('ff')) p.layers[0].fields[0].note = 'An IPv6 multicast MAC address: 33:33, then the last 32 bits of the group. Cards that haven’t joined the group can ignore it.'; return p; };
  const lla = (p, type, m) => { p.layer(`Option: ${type === 1 ? 'source' : 'target'} link-layer address`, m, true); p.f('Option type', `${type}, ${type === 1 ? 'source' : 'target'} address`, [type], 'Options carry what the fixed part has no room for.'); p.f('Option length', '1 (8 bytes)', [1], 'In units of 8 bytes. A length of 0 would make parsers loop, so such a packet is dropped.'); p.f(type === 1 ? 'Sender’s MAC' : 'Target’s MAC', m, mac(m), type === 1 ? 'Lets the receiver answer without a solicitation of its own.' : 'The answer to the question. As with ARP, nothing proves it.'); };
  const life = s => (s === 1800 ? '1800 s' : `${s} s (${s / 86400} days)`);

  const ND = {
    ns(m) { return W.icmp6(head(m), { type: 135, name: 'Neighbor solicitation' }, p => {
      p.f('Reserved', 0, u32(0), 'Always zero.'); p.f('Target address', m.target, ip6bytes(m.target), m.dad ? 'The address the sender would like to use. Asking about it is how it finds out whether it is taken.' : 'The address whose MAC address is wanted, or whose owner is being checked.');
      if (!m.dad) lla(p, 1, m.smac);
    }).look(m.dad ? 'Source' : 'Target address'); },
    na(m) { const fl = (m.R ? 128 : 0) | (m.S ? 64 : 0) | (m.O ? 32 : 0); return W.icmp6(head(m), { type: 136, name: 'Neighbor advertisement' }, p => {
      p.f('Flags', [m.R && 'router', m.S && 'solicited', m.O && 'override'].filter(Boolean).join(', '), [fl, 0, 0, 0], `Router: the sender routes. Solicited: this answers a question, so it proves that both directions work. Override: replace the MAC address you have.${m.S ? '' : ' Solicited is clear here, so this proves nothing about reachability.'}`);
      p.f('Target address', m.target, ip6bytes(m.target), 'The address this message is about.'); lla(p, 2, m.smac);
    }).look('Flags'); },
    rs(m) { return W.icmp6(head(m), { type: 133, name: 'Router solicitation' }, p => { p.f('Reserved', 0, u32(0), 'Always zero.'); lla(p, 1, m.smac); }).look('Destination'); },
    ra(m) {
      const fl = (m.M ? 128 : 0) | (m.O ? 64 : 0) | (m.pref === 'high' ? 8 : 0);
      return W.icmp6(head(m), { type: 134, name: 'Router advertisement' }, p => {
        p.f('Hop limit for hosts', 64, [64], 'The value hosts should put in their own packets.');
        p.f('Flags', `M ${m.M ? 1 : 0}, O ${m.O ? 1 : 0}, preference ${m.pref}`, [fl], 'M: addresses are available from DHCPv6. O: other settings are. The preference decides between routers when a host hears several.');
        p.f('Router lifetime', '1800 s', u16(1800), 'How long the sender may be used as a default router. 0 means don’t use me as one, and the prefixes still count.');
        p.f('Reachable time', '0, unspecified', u32(0), 'How long a neighbor counts as reachable after proof, in milliseconds. 0 leaves the host’s own value, normally 30 seconds.');
        p.f('Retransmission timer', '0, unspecified', u32(0), 'Time between solicitations, in milliseconds. 0 leaves the default of one second.');
        lla(p, 1, m.smac);
        p.layer('Option: MTU', '1500', false); p.f('Option type', '5, MTU', [5], 'The MTU of this link.'); p.f('Option length', '1 (8 bytes)', [1], 'In units of 8 bytes.'); p.f('Reserved', 0, [0, 0], 'Always zero.'); p.f('MTU', 1500, u32(1500), 'Hosts on this link use this value, so one setting on the router reaches all of them.');
        p.layer('Option: prefix information', `${m.prefix}/64, L 1, A ${m.A ? 1 : 0}`, true); p.f('Option type', '3, prefix', [3], 'One of these for each prefix on the link.'); p.f('Option length', '4 (32 bytes)', [4], 'In units of 8 bytes.');
        p.f('Prefix length', 64, [64], 'SLAAC needs 64 here, because the interface ID takes the other 64 bits.');
        p.f('L and A flags', `L 1, A ${m.A ? 1 : 0}`, [m.A ? 0xc0 : 0x80], 'L, on-link: reach this prefix directly, without the router. A, autonomous: make your own address from it.');
        p.f('Valid lifetime', life(2592000), u32(2592000), 'When this runs out, the address is removed. Each new advertisement starts it again.'); p.f('Preferred lifetime', life(604800), u32(604800), 'When this runs out, the address is deprecated: old connections may keep it, new ones choose another.');
        p.f('Reserved', 0, u32(0), 'Always zero.'); p.f('Prefix', m.prefix, ip6bytes(m.prefix), 'The first half of every address on this link.');
        if (m.rdnss) { p.layer('Option: recursive DNS server', V.DNS, true); p.f('Option type', '25, DNS server', [25], 'Lets hosts without DHCPv6 find DNS. Added in RFC 8106.'); p.f('Option length', '3 (24 bytes)', [3], 'In units of 8 bytes.'); p.f('Reserved', 0, [0, 0], 'Always zero.'); p.f('Lifetime', '1800 s', u32(1800), 'How long the host may use this server.'); p.f('DNS server', V.DNS, ip6bytes(V.DNS), 'It may be anywhere. It doesn’t have to be the router.'); }
      }).look(m.pref === 'high' ? 'Flags' : m.A ? 'L and A flags' : 'Flags');
    }
  };

  const TYPE = { Solicit: 1, Advertise: 2, Request: 3, Reply: 7, 'Information-request': 11 };
  const duid = (p, code, who, m) => { p.layer(`Option: ${who} identifier`, m); p.f('Option code', `${code}, ${who} ID`, u16(code), 'DHCPv6 options have two-byte codes, unlike DHCPv4.'); p.f('Option length', 10, u16(10), 'Bytes after this field.'); p.f('DUID type and hardware', '3, link-layer; Ethernet', [0, 3, 0, 1], 'A DUID identifies the machine, not the interface. Other types include a timestamp or a random UUID.'); p.f(`DUID, ${who}`, m, mac(m), who === 'client' ? 'Reservations match on the DUID. A client keeps it when its network card changes, so don’t expect the current MAC address here.' : 'Tells the client which server it is dealing with.'); };
  function dhcp(m) {
    const up = m.src !== V.R1LL, info = m.msg === 'Information-request';
    return W.udp({ ...head(m) }, { sport: up ? 546 : 547, dport: up ? 547 : 546, name: up ? 'DHCPv6 server' : 'DHCPv6 client' }, p => {
      p.layer('DHCPv6', m.msg, true); p.f('Message type', `${TYPE[m.msg]}, ${m.msg}`, [TYPE[m.msg]], info ? 'Asks for settings only, no address.' : 'Solicit, Advertise, Request and Reply are the counterparts of DHCPv4’s Discover, Offer, Request and Ack.'); p.f('Transaction ID', '0x10a001', [0x10, 0xa0, 1], 'Matches a reply with its request.');
      duid(p, 1, 'client', V.MAC.A); if (!up || m.msg === 'Request') duid(p, 2, 'server', V.MAC.R1);
      if (up) { p.layer('Option: elapsed time', '0'); p.f('Option code', '8, elapsed time', u16(8), 'How long the client has been trying.'); p.f('Option length', 2, u16(2), 'Bytes after this field.'); p.f('Elapsed time', 0, u16(0), 'Hundredths of a second. A backup server can wait until this grows.'); }
      if (!info && (up || m.lease)) {
        p.layer('Option: identity association', m.lease || 'any address', true); p.f('Option code', '3, IA_NA', u16(3), 'A container for non-temporary addresses. Prefix delegation uses option 25 instead.'); p.f('Option length', m.lease ? 40 : 12, u16(m.lease ? 40 : 12), 'Bytes after this field.'); p.f('IAID', 1, u32(1), 'Tells the client’s interfaces apart.');
        const t = up ? [0, 0] : [302400, 483840]; p.f('T1', `${t[0]} s`, u32(t[0]), 'When to renew with the same server.'); p.f('T2', `${t[1]} s`, u32(t[1]), 'When to try any server.');
        if (m.lease) { const l = up ? [0, 0] : [604800, 2592000]; p.f('Address option', '5, 24 bytes', [...u16(5), ...u16(24)], 'An option inside an option.'); p.f('Address', m.lease, ip6bytes(m.lease), 'No prefix length comes with it, so the host learns what is on-link from the router advertisement.'); p.f('Preferred lifetime', `${l[0]} s`, u32(l[0]), 'After this, new connections avoid the address.'); p.f('Valid lifetime', `${l[1]} s`, u32(l[1]), 'After this, the lease is over.'); }
      }
      if (up) { p.layer('Option: option request', 'DNS servers'); p.f('Option code', '6, option request', u16(6), 'What else the client would like to know.'); p.f('Option length', 2, u16(2), 'Bytes after this field.'); p.f('Requested option', '23, DNS servers', u16(23), 'There is no option for a default gateway. DHCPv6 doesn’t have one.'); }
      else { p.layer('Option: DNS servers', V.DNS, true); p.f('Option code', '23, DNS servers', u16(23), 'One or more addresses.'); p.f('Option length', 16, u16(16), 'Bytes after this field.'); p.f('DNS server', V.DNS, ip6bytes(V.DNS), 'The setting that most stateless setups exist for.'); }
    }).look('Message type');
  }

  const fill = p => { p.layer('Data', '32 bytes'); p.f('Data', '32 bytes', Array.from({ length: 32 }, (_, i) => 97 + (i % 23)), 'Application data.'); };
  function packet(m) {
    const h = head(m);
    if (m.kind === 'nd') return fix(ND[m.type](m), m);
    if (m.kind === 'dhcp') return fix(dhcp(m), m);
    if (m.kind === 'tcp') return W.tcp(h, m.reply ? { sport: 443, dport: 50000, seq: 7000, ack: 1001, flags: ['SYN', 'ACK'], mss: 1440 } : { sport: 50000, dport: 443, name: 'HTTPS', seq: 1000, flags: ['SYN'], mss: 1440 }).look(m.hop === 63 ? 'Hop limit' : m.reply ? 'Destination' : 'Source');
    if (m.kind === 'udp') return W.udp(h, { sport: 50000, dport: 5000 }, fill).look('Destination');
    return m.ack ? W.tcp(h, { sport: 5000, dport: 50000, seq: 1, ack: m.ack, flags: ['ACK'] }).look('Acknowledgment number') : W.tcp(h, { sport: 50000, dport: 5000, seq: m.seq, ack: 1, flags: ['PSH', 'ACK'] }, fill).look('Destination');
  }
  /* The question a router asks about the address built in the lab. */
  const ask = target => packet({ kind: 'nd', type: 'ns', smac: V.MAC.R1, src: V.R1LL, dst: V.group(target), target }).look('Destination');
  const api = { packet, ask };
  if (node) module.exports = api; else root.Ipv6Packets = api;
})(typeof self !== 'undefined' ? self : this);
