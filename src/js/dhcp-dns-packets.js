/* DNS messages of the DHCP chapter: questions, referrals, answers, NXDOMAIN with its SOA record, SERVFAIL, with name compression and EDNS. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, M = node ? require('./dhcp-dns.js') : root.DhcpDns;
  const MAC = { PC: '02:00:00:00:00:50', R1: '02:00:00:00:10:01', DNS1: '02:00:00:00:99:53', GW: '02:00:00:00:99:01' };
  const TYPE = { A: 1, NS: 2, SOA: 6 }, CODE = { 0: 'no error', 2: 'SERVFAIL', 3: 'NXDOMAIN' }, chars = s => [...s].map(c => c.charCodeAt(0));

  function dns(p, m) {
    const base = p.bytes.length, seen = {}, word = m.resp ? (m.rcode ? CODE[m.rcode] : m.an.length ? `${m.q} is ${m.an[0].data}` : `referral to ${m.au[0].data}`) : `A for ${m.q}?`;
    /* A name, with a pointer to an earlier copy of its end. at is where it starts in the message. */
    const name = (s, at) => {
      const out = [], parts = s.split('.');
      for (let i = 0; i < parts.length; i++) { const rest = parts.slice(i).join('.'); if (seen[rest] !== undefined) return [...out, ...W.u16(0xc000 | seen[rest])]; seen[rest] = at + out.length; out.push(parts[i].length, ...chars(parts[i])); }
      return [...out, 0];
    };
    const here = (extra = 0) => p.bytes.length - base + extra;
    p.layer('DNS', word, true);
    p.f('Transaction ID', W.hex(m.id, 4), W.u16(m.id), 'Ties the answer to the question. It is random, and so is the source port, so that nobody can guess both and send a false answer first.');
    const flags = (m.resp ? 0x8000 : 0) | (m.aa ? 0x400 : 0) | (m.rd ? 0x100 : 0) | (m.ra ? 0x80 : 0) | m.rcode;
    p.f('Flags', [m.resp ? 'answer' : 'question', m.aa && 'authoritative', m.rd && 'recursion desired', m.ra && 'recursion available', m.resp && CODE[m.rcode]].filter(Boolean).join(', '), W.u16(flags),
      !m.resp ? (m.rd ? 'One bit asks for recursion: do the whole search for me.' : 'The recursion bit is off. DNS1 wants whatever this server knows itself, and will do the rest.')
        : m.rcode === 3 ? 'The last four bits are the result. 3 is NXDOMAIN: the name doesn’t exist, with any type. A name that exists without an A record gives 0, no error, and no answers.'
        : m.rcode === 2 ? 'The last four bits are the result. 2 is SERVFAIL: the resolver couldn’t find out. It says nothing about the name.'
        : m.aa ? 'The authoritative bit is set: this comes from the server that holds the zone, not from a cache.' : m.ra ? 'No authoritative bit: this comes from a resolver, which may have had it in its cache.' : 'No error and no answers. With a name server in the next section, that makes it a referral.');
    p.f('Questions', 1, W.u16(1), 'Always one in practice.'); p.f('Answers', m.an.length, W.u16(m.an.length), 'Records that answer the question.');
    p.f('Authority records', m.au.length, W.u16(m.au.length), 'Records about who is responsible: name servers in a referral, the SOA record in a negative answer.');
    const more = m.ad.length + (m.edns ? 1 : 0); p.f('Additional records', more, W.u16(more), 'Extra help: addresses of the name servers above, and the EDNS record.');
    p.f('Question: name', m.q, name(m.q, here()), 'Each part of the name starts with its length, and a zero ends it. The answer repeats the question.');
    p.f('Question: type and class', 'A, internet', [0, 1, 0, 1], 'A is an IPv4 address. AAAA would ask for IPv6, in a message of its own.');
    const rr = (where, r) => {
      const t = TYPE[r.type], F = x => `${where}: ${x}`;
      p.f(F('name'), r.name, name(r.name, here()), 'Two bytes that start with 11 are a pointer to an earlier copy of the name in this message. That saves space.');
      p.f(F('type and class'), `${r.type}, internet`, [...W.u16(t), 0, 1], { A: 'An IPv4 address.', NS: 'The name of a server that holds this zone.', SOA: 'Start of authority: one record per zone, with its version and its timers.' }[r.type]);
      p.f(F('lifetime (TTL)'), `${r.ttl} s`, W.u32(r.ttl), r.type === 'SOA' ? 'How long the “no” may stay in a cache. The server sends the smaller of the record’s own TTL and its last field.' : r.type === 'A' && where === 'Answer' ? (m.aa ? 'The full lifetime, as the administrator set it.' : 'What is left of the lifetime in this cache. PC may keep the answer that long and no longer.') : 'Two days. Referrals change rarely, so caches keep them for long.');
      const len = p.f(F('length'), '', [0, 0], 'Bytes of data that follow.'), at = p.bytes.length;
      if (r.type === 'A') p.f(F('address'), r.data, W.ip(r.data), where === 'Answer' ? 'What PC wanted. DNS doesn’t check that anything lives there.' : 'The address of that name server, called glue. If it were missing, DNS1 would have to look up the server’s name first.');
      if (r.type === 'NS') p.f(F('name server'), r.data, name(r.data, here()), 'Ask this one. A real zone lists at least two.');
      if (r.type === 'SOA') {
        const a = `ns1.${M.ZONE}`, b = `admin.${M.ZONE}`; p.f(F('primary server'), a, name(a, here()), 'Where the zone is edited.'); p.f(F('contact'), b, name(b, here()), 'A mail address with a dot in place of the @: admin@example.com.');
        p.f(F('serial'), 2026030201, W.u32(2026030201), 'The version of the zone. The other name servers copy the zone when this number goes up. Forget to raise it, and they keep the old records.');
        p.f(F('refresh'), '7200 s', W.u32(7200), 'How often the other name servers check the serial.'); p.f(F('retry'), '900 s', W.u32(900), 'How soon they try again after a failure.'); p.f(F('expire'), '1209600 s', W.u32(1209600), 'After two weeks without contact, they stop answering for the zone.');
        p.f(F('negative lifetime'), `${r.min} s`, W.u32(r.min), 'Called “minimum” for historical reasons. It limits how long NXDOMAIN may be cached.');
      }
      const n = p.bytes.length - at; p.patch(len, n, W.u16(n));
    };
    m.an.forEach(r => rr('Answer', r)); m.au.forEach(r => rr('Authority', r)); m.ad.forEach(r => rr('Additional', r));
    if (m.edns) {
      p.f('EDNS: name', 'the root', [0], 'An empty name. This isn’t a real record, but a place for options that the old header has no room for.'); p.f('EDNS: type', '41, OPT', W.u16(41), 'Marks the EDNS record.');
      p.f('EDNS: largest UDP answer', '1232 bytes', W.u16(1232), 'Without EDNS the limit is 512. A larger answer comes back cut short, and the question is repeated over TCP.'); p.f('EDNS: version and flags', 0, W.u32(0), 'All zero. One of the bits would ask for DNSSEC signatures.'); p.f('EDNS: length', 0, [0, 0], 'No options.');
    }
  }
  /* The message as it looks at PC, or at DNS1 for the talk with the servers outside. */
  function build(m) {
    const atPC = m.from === 'PC' || m.to === 'PC', me = atPC ? 'PC' : 'DNS1', gw = atPC ? 'R1' : 'GW', out = m.from === me;
    const p = W.udp({ smac: MAC[out ? me : gw], dmac: MAC[out ? gw : me], src: M.IP[m.from], dst: M.IP[m.to], ttl: out ? 64 : atPC ? 63 : 52 }, m.resp ? { sport: 53, dport: m.sport } : { sport: m.sport, dport: 53, name: 'DNS' }, p => dns(p, m));
    return p.look(!m.resp ? (m.rd ? 'Question: name' : 'Flags') : m.rcode === 3 ? (m.aa ? 'Authority: negative lifetime' : 'Authority: lifetime (TTL)') : m.rcode ? 'Flags' : m.an.length ? (m.aa ? 'Answer: address' : 'Answer: lifetime (TTL)') : 'Authority: name server');
  }
  const api = { build };
  if (node) module.exports = api; else root.DhcpDnsPackets = api;
})(typeof self !== 'undefined' ? self : this);
