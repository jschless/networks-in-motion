/* Turns multicast events into packets: IGMP with the router alert option, PIM version 2, and data to a group. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, M = node ? require('./multicast.js') : root.Multicast;
  const h4 = x => '0x' + x.toString(16).padStart(4, '0'), two = n => String(n).padStart(2, '0');
  const mac = (r, peer) => (r in M.HOST ? `02:00:00:00:00:0${{ S: 1, A: 'a', B: 'b' }[r]}` : `02:00:00:00:${two(r[1])}:${two({ S: 0, A: 0, B: 0 }[peer] ?? peer[1])}`);
  /* What the shared Ethernet encoder says about a multicast MAC ignores snooping. */
  const group = (p, note = 'Built from the last 23 bits of the group. A switch without snooping floods it. A switch with snooping sends it only to ports that asked, and to routers.') => { p.layers[0].fields[0].note = note; return p; }, LOCAL = 'The MAC address for a group in 224.0.0.0/24. Switches flood these even with snooping, because every router or host on the link may need them.';
  const PIM_ALL = { dst: '224.0.0.13', dmac: '01:00:5e:00:00:0d', dstNote: 'All PIM routers. The TTL of 1 keeps it on this link.' }, CS6 = { tos: 0xc0, tosName: 'CS6' };

  /* An IPv4 header with the router alert option. Wire.ip4 has no options. */
  function alert(h, body) {
    const p = new W.Packet(); W.ether(p, h, 0x800, 'IPv4');
    p.layer('IPv4', `${h.src} → ${h.dst}, TTL 1`); const at = p.bytes.length;
    p.f('Version and header length', '4, 24 bytes', [0x46], 'Six 32-bit words instead of five, because an option follows.');
    p.f('DSCP and ECN', 'CS6', [0xc0], 'CS6 marks network control traffic.');
    const len = p.f('Total length', '', [0, 0], 'IP header, option and IGMP message.');
    p.f('Identification', '0x0000', [0, 0], 'Unused here.'); p.f('Flags and fragment offset', 'don’t fragment', [0x40, 0], 'The message is tiny.');
    p.f('Time to live', 1, [1], 'IGMP never leaves the link. Every VLAN needs its own querier for that reason.');
    p.f('Protocol', '2, IGMP', [2], 'IGMP runs directly on IP. An ACL on the host port must permit protocol 2.');
    const ck = p.f('Header checksum', '', [0, 0], 'Covers the IP header, including the option.');
    p.f('Source', h.src, W.ip(h.src), h.srcNote || 'Who sent the message.'); p.f('Destination', h.dst, W.ip(h.dst), h.dstNote);
    p.f('Option: router alert', '0x94, 4 bytes, value 0', [0x94, 4, 0, 0], 'Tells every router to look at this packet, even though it isn’t addressed to the router. A report goes to the group itself, so a router might otherwise ignore it.');
    const end = p.bytes.length; body(p); W.pad(p); const pad = p.layers[p.layers.length - 1].name === 'Padding' ? p.layers[p.layers.length - 1].fields[0].l : 0, n = p.bytes.length - at - pad;
    p.patch(len, n, W.u16(n)); const c = W.sum16(p.bytes.slice(at, end)); p.patch(ck, h4(c), W.u16(c));
    return h.dst.startsWith('224.0.0.') ? group(p, LOCAL) : group(p, 'Built from the last 23 bits of the group. A switch with snooping reads this report and passes it only to router ports.');
  }
  const sealed = (p, at, ck, to = p.bytes.length) => { const c = W.sum16(p.bytes.slice(at, to)); p.patch(ck, h4(c), W.u16(c)); };

  /* IGMPv2. h = { smac, src }. group = null makes a general query. */
  const report2 = (h, g) => alert({ ...h, dst: g, dmac: M.groupMac(g), dstNote: 'The group itself, so that the other members on the link hear it too and can stay silent.' }, p => {
    p.layer('IGMPv2', `membership report for ${g}`, true); const at = p.bytes.length;
    p.f('Type', '0x16, version 2 report', [0x16], '0x11 is a query, 0x16 a version 2 report, 0x17 a leave and 0x22 a version 3 report.');
    p.f('Max response time', 0, [0], 'Used only in queries.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the IGMP message.');
    p.f('Group', g, W.ip(g), 'What the host wants. Nothing here says who sends it. That is why sparse mode needs an RP.'); sealed(p, at, ck);
  }).look('Group');
  const query2 = h => alert({ ...h, dst: '224.0.0.1', dmac: '01:00:5e:00:00:01', srcNote: 'The querier. If two routers ask, the lower address wins and the other goes quiet.', dstNote: 'All hosts on this link.' }, p => {
    p.layer('IGMPv2', 'general query', true); const at = p.bytes.length;
    p.f('Type', '0x11, query', [0x11], 'Asks who still wants something.'); p.f('Max response time', '100 (10 s)', [100], 'In tenths of a second. Each host picks a random moment within this time, so that they don’t all answer at once.');
    const ck = p.f('Checksum', '', [0, 0], 'Covers the IGMP message.'); p.f('Group', '0.0.0.0, any', [0, 0, 0, 0], 'Zero in a general query. After a leave, the querier asks about one group only.'); sealed(p, at, ck);
  }).look('Max response time');
  const report3 = (h, g, s) => alert({ ...h, dst: '224.0.0.22', dmac: '01:00:5e:00:00:16', dstNote: 'All IGMPv3 routers. Version 3 hosts don’t listen to each other’s reports, so every member answers.' }, p => {
    p.layer('IGMPv3', `report: ${g} from ${s}`, true); const at = p.bytes.length;
    p.f('Type', '0x22, version 3 report', [0x22], 'A version 2 router ignores this type.'); p.f('Reserved', 0, [0], 'Always zero.');
    const ck = p.f('Checksum', '', [0, 0], 'Covers the IGMP message.'); p.f('Reserved, second part', 0, [0, 0], 'Always zero.'); p.f('Group records', 1, W.u16(1), 'One report can carry changes for many groups.');
    p.f('Record type', '5, allow new sources', [5], 'Adds sources to the list for this group. Types 1 and 2 describe the current state, 3 and 4 a change of filter mode, and 6 removes sources.'); p.f('Auxiliary data length', 0, [0], 'Not used.');
    p.f('Number of sources', 1, W.u16(1), 'How many source addresses follow.'); p.f('Group', g, W.ip(g), 'In 232.0.0.0/8, the range reserved for SSM.'); p.f('Source address', s, W.ip(s), 'The host names the sender itself, so the network doesn’t have to find it. The program has to know this address.'); sealed(p, at, ck);
  }).look('Source address');

  const TYPE = { 0: 'Hello', 1: 'Register', 2: 'Register-Stop', 3: 'Join/Prune' };
  /* PIM on IP. The checksum covers the whole message, or only the first 8 bytes of a Register. */
  const pim = (h, type, sum, body) => W.frame({ ttl: 1, ...CS6, ...h, proto: 103, protoNote: 'PIM runs directly on IP. An ACL must permit protocol 103.' }, p => {
    p.layer('PIM version 2', sum, true); const at = p.bytes.length;
    p.f('Version and type', `2, type ${type}, ${TYPE[type]}`, [0x20 + type], 'Version in the top four bits. 0 Hello, 1 Register, 2 Register-Stop, 3 Join/Prune.'); p.f('Reserved', 0, [0], 'Always zero.');
    const ck = p.f('Checksum', '', [0, 0], type === 1 ? 'Covers only the first 8 bytes and not the packet inside, so that R1 doesn’t have to read all the data.' : 'Covers the whole PIM message.');
    body(p); sealed(p, at, ck, type === 1 ? at + 8 : undefined);
  });
  const unicastAddr = (p, n, a, why) => p.f(n, a, [1, 0, ...W.ip(a)], why + ' The first two bytes say IPv4 and normal encoding.'), groupAddr = (p, g) => p.f('Group', `${g}/32`, [1, 0, 0, 32, ...W.ip(g)], 'Address family, encoding, flags and mask length, then the group.');
  const onLink = (a, b) => ({ smac: mac(a, b), src: M.addr(a, b), ...PIM_ALL });
  const hello = (a, b) => group(W.pad(pim(onLink(a, b), 0, 'Hello', p => {
    p.f('Option: hold time', '105 s', [0, 1, 0, 2, ...W.u16(105)], 'How long to believe in this neighbor. The default is 3.5 times the 30-second Hello interval.');
    p.f('Option: DR priority', 1, [0, 19, 0, 4, ...W.u32(1)], 'On a shared LAN, the highest priority becomes designated router, then the highest address. The DR sends Joins and Registers for the hosts there.');
    p.f('Option: generation ID', '0x5a10000' + a[1], [0, 20, 0, 4, ...W.u32(0x5a100000 + +a[1])], 'A random number chosen at startup. When it changes, neighbors know that the router restarted and send their Joins again.');
  })), LOCAL).look('Option: hold time');
  /* m = { kind: 'join' | 'prune', what: 'star' | 'sg' | 'rpt', from, to, G, rp } */
  const FLAG = { star: 7, sg: 4, rpt: 5 };
  const joinPrune = m => { const join = m.kind === 'join', src = m.what === 'star' ? m.rp : M.S, name = `${m.what === 'star' ? '(*,G)' : m.what === 'sg' ? '(S,G)' : '(S,G,rpt)'} ${join ? 'Join' : 'Prune'}`;
    return group(W.pad(pim(onLink(m.from, m.to), 3, name, p => {
      unicastAddr(p, 'Upstream neighbor', M.addr(m.to, m.from), 'The one router that should act on this, found by the reverse path lookup. The others on the link only listen.');
      p.f('Reserved, second part', 0, [0], 'Always zero.'); p.f('Number of groups', 1, [1], 'One message can carry many groups.'); p.f('Hold time', '210 s', W.u16(210), 'The entry disappears after this time unless the Join is repeated. The default repeat is 60 seconds.');
      groupAddr(p, m.G); p.f('Joined sources', join ? 1 : 0, W.u16(join ? 1 : 0), 'How many sources follow in the join list.'); p.f('Pruned sources', join ? 0 : 1, W.u16(join ? 0 : 1), 'How many follow in the prune list.');
      p.f(m.what === 'star' ? 'Source: the RP' : 'Source', `${src}/32, flags ${{ star: 'S, W, R', sg: 'S', rpt: 'S, R' }[m.what]}`, [1, 0, FLAG[m.what], 32, ...W.ip(src)], { star: 'W means any source, so the address is that of the RP. A router that has another RP for this group drops the Join. R means along the shared tree. S is always set in version 2.', sg: 'Without the W and R flags, this is a branch toward the source itself.', rpt: 'R means the shared tree. Pruned with R, only this one source stops coming that way.' }[m.what]);
    })), LOCAL).look(m.what === 'star' ? 'Source: the RP' : 'Source'); };

  const DATA = Array.from({ length: 32 }, (_, i) => (i * 37 + 11) & 255);
  const inner = (g, ttl) => ({ src: M.S, dst: g, ttl, tos: 0x88, tosName: 'AF41', dstNote: 'A group address. It never appears as a source, and no single device owns it.' });
  const body = (p, n) => { p.layer('Data', `packet ${n} of the stream`); p.f('Packet number', n, W.u32(n), 'The program’s own counter, so the receiver can notice a loss. UDP doesn’t.'); p.f('Payload', '32 bytes', DATA, 'A piece of the video.'); }, seg = { sport: 5004, dport: 5000, name: 'stream' };
  /* One hop of a data packet. h = { from, to, ttl, reg, path } */
  function data(h, G, n, rp) {
    if (h.reg) return W.frame({ smac: mac('R1', h.path[1]), dmac: mac(h.path[1], 'R1'), src: M.addr('R1', h.path[1]), dst: rp, ttl: 255, ...CS6, proto: 103, dstNote: 'The RP’s address, as R1 has it. This is plain unicast, so it also crosses links without PIM.', protoNote: 'PIM. A firewall that knows only TCP and UDP drops this.' }, p => {
      p.layer('PIM version 2', 'Register', true); const at = p.bytes.length;
      p.f('Version and type', '2, type 1, Register', [0x21], 'A whole multicast packet follows. Only the router next to the source sends these.'); p.f('Reserved', 0, [0], 'Always zero.');
      const ck = p.f('Checksum', '', [0, 0], 'Covers only the first 8 bytes and not the packet inside, so that R1 doesn’t have to read all the data.');
      p.f('Flags', 'none', [0, 0, 0, 0], 'Border and Null-Register. A Null-Register carries only a header. R1 uses it to ask, before the stop period ends, whether the RP has changed its mind.'); sealed(p, at, ck);
      W.udpOn(p, inner(G, h.ttl), seg, q => body(q, n));
    }).look('Checksum');
    const p = group(W.udp({ smac: mac(h.from, h.to), dmac: M.groupMac(G), ...inner(G, h.ttl) }, seg, q => body(q, n)));
    if (h.end === 'rpf') p.layers[0].fields[1].note = `${h.from}’s interface. ${h.to} accepts this source from another neighbor only, so it drops this copy.`;
    return p.look(h.end === 'rpf' ? 'Source' : 'Destination');
  }
  const stop = (from, path, G) => W.pad(W.frame({ smac: mac(from, path[1]), dmac: mac(path[1], from), src: M.loop(from), dst: M.addr('R1', path[path.length - 2]), ttl: 255, ...CS6, proto: 103, dstNote: 'R1, taken from the outer source address of the Register.', protoNote: 'PIM runs directly on IP.' }, p => {
    p.layer('PIM version 2', 'Register-Stop', true); const at = p.bytes.length; p.f('Version and type', '2, type 2, Register-Stop', [0x22], 'Sent when the RP gets the stream natively, when it has no receivers, or when it isn’t the RP at all.'); p.f('Reserved', 0, [0], 'Always zero.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the whole PIM message.');
    groupAddr(p, G); unicastAddr(p, 'Source address', M.S, 'The source whose Registers should stop.'); sealed(p, at, ck);
  })).look('Version and type');

  /* Everything one step of the tree can show: [{ key, text, sub, make }]. */
  function step(m, e) {
    if (e.kind === 'hello') return e.slips.map(([a, b]) => ({ key: `${a}${b}`, text: 'PIM Hello', sub: `${a} to ${b}`, make: () => hello(a, b) }));
    if (e.kind === 'igmp') return [{ key: 'm', text: m.ssm ? 'IGMPv3 report' : 'IGMPv2 report', sub: `${e.from} to ${e.to}`, make: () => { const h = { smac: mac(e.from), src: M.HOST[e.from] }; return m.ssm ? report3(h, m.G, M.S) : report2(h, m.G); } }];
    if (e.kind === 'join' || e.kind === 'prune') return [{ key: 'm', text: `${e.what === 'star' ? '(*,G)' : e.what === 'sg' ? '(S,G)' : '(S,G,rpt)'} ${e.kind === 'join' ? 'Join' : 'Prune'}`, sub: `${e.from} to ${e.to}`, make: () => joinPrune(e.pkt) }];
    if (e.kind === 'stop') return [{ key: 'm', text: 'Register-Stop', sub: `${e.from} to R1`, make: () => stop(e.from, e.path, m.G) }];
    if (e.kind === 'data') return e.data.hops.map((h, i) => ({ key: 'h' + i, a: h.a, text: h.reg ? 'Register' : `Data ${e.data.n}`, sub: `${h.from} to ${h.to}${h.end === 'rpf' ? ', dropped' : ''}`, make: () => data(h, m.G, e.data.n, M.loop(h.to)) }));
    return [];
  }
  /* The last switch. */
  const LAN = { S: 10, B: 11, C: 12, D: 13, R1: 1 }, lan = w => ({ smac: `02:00:00:00:50:${two(LAN[w])}`, src: `10.0.50.${LAN[w]}` });
  const lanIgmp = e => (e.kind === 'query' ? query2(lan('R1')) : report2(lan(e.from), e.group));
  const lanData = (g, n) => group(W.udp({ ...lan('S'), dmac: M.groupMac(g), ...inner(g, 16), src: lan('S').src }, seg, p => body(p, n))).look('Destination');
  const api = { step, hello, joinPrune, data, stop, report2, report3, query2, lanIgmp, lanData, LAN };
  if (node) module.exports = api; else root.MulticastPackets = api;
})(typeof self !== 'undefined' ? self : this);
