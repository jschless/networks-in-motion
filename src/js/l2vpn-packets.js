/* LDP messages that signal a pseudowire, and customer frames before, inside and after the provider's network. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, L = node ? require('./labels.js') : root.Labels, M = node ? require('./l2vpn.js') : root.L2vpn;
  const { u16, u24, u32, ip } = W, { LO, LSP, VC, HOST, TYPE, TAGS } = M;
  const SEG = { ac1: ['02:00:00:00:0a:0a', '02:00:00:00:0a:01'], core1: ['02:00:00:00:12:01', '02:00:00:00:12:02'], core2: ['02:00:00:00:24:02', '02:00:00:00:24:04'] };
  const field = (p, n) => p.layers.flatMap(l => l.fields).find(f => f.n === n);

  /* ---- LDP ---- */
  const NAME = { 1: 'Notification', 0x100: 'Hello', 0x400: 'Label Mapping', 0x402: 'Label Withdraw', 0x403: 'Label Release' };
  const tlv = (p, type, name, n, note, u = 0) => p.f('TLV', `${W.hex(type, 4)}, ${name}, ${n} bytes`, [...u16(type | (u ? 0x8000 : 0)), ...u16(n)], note);
  function pdu(p, from, type, id, sum, body) {
    p.layer('LDP', `from ${LO[from]}:0`); p.f('Version', 1, u16(1), 'Always 1.'); const len = p.f('PDU length', '', [0, 0], 'Everything after this field.'), at = p.bytes.length;
    p.f('LSR ID', LO[from], ip(LO[from]), 'The sender’s LDP router ID, here its loopback.'); p.f('Label space', 0, u16(0), '0 means labels for the whole router.');
    p.layer(`LDP ${NAME[type]}`, sum, true); p.f('Message type', `${W.hex(type, 4)}, ${NAME[type]}`, u16(type), 'The same message types as for ordinary LDP labels. Only the contents differ.');
    const ml = p.f('Message length', '', [0, 0], 'Everything after this field.'), ma = p.bytes.length; p.f('Message ID', id, u32(id), 'A notification can point back to a message by this number.'); body();
    const a = p.bytes.length - ma, b = p.bytes.length - at; p.patch(ml, a, u16(a)); p.patch(len, b, u16(b));
  }
  /* m = { id, type, mtu, cw, label }. With params, the element describes the port as well as the circuit. */
  function fec(p, m, params) {
    const size = params ? 12 : 4; tlv(p, 0x100, 'FEC', 8 + size, 'Says what the label stands for. In ordinary LDP this is a prefix.');
    p.f('Element type', '128, pseudowire ID', [0x80], 'The reason for the name “FEC 128”. Element 129 uses longer names and works with automatic discovery.');
    p.f('Control word and type', `${m.cw ? 'control word' : 'no control word'}, type ${m.type} (${TYPE[m.type]})`, u16((m.cw ? 0x8000 : 0) | m.type), 'The top bit, the C-bit, asks for a control word. The rest is the type. Type 5 carries any Ethernet frame, and type 4 is meant for one VLAN and always has a tag.');
    p.f('Information length', size, [size], 'The pseudowire ID and the parameters after it.'); p.f('Group ID', 0, u32(0), 'Can name many pseudowires at once, for example all those on one port.');
    p.f('Pseudowire ID', m.id, u32(m.id), 'Must be equal on both sides. IOS calls it the VC ID. It means something only between these two routers.');
    if (!params) return;
    p.f('Interface MTU', `${m.mtu} bytes`, [1, 4, ...u16(m.mtu)], 'The MTU of the customer’s port, not of the core. If the two sides differ, the pseudowire must not be used.');
    p.f('Connectivity check', m.cw ? 'control word or router alert, LSP ping' : 'router alert, LSP ping', [0x0c, 4, m.cw ? 3 : 2, 2], 'VCCV: which ways of testing the pseudowire from PE to PE this router supports.');
  }
  const status = (p, code) => { tlv(p, 0x96a, 'pseudowire status', 4, 'In the first offer, this shows that the sender can report its status. Without it, a PE has to withdraw the label to report a fault.', 1); p.f('Status', `${W.hex(code, 8)}${code ? ', customer port can’t receive or send' : ', forwarding'}`, u32(code), 'Zero is healthy. 0x1 not forwarding, 0x2 and 0x4 the customer port can’t receive or send, 0x8 and 0x10 the same for the side toward the core.'); };
  const reason = (p, code, name) => { tlv(p, 0x300, 'LDP status', 10, 'Why this message was sent.'); p.f('Status code', `${W.hex(code, 8)}, ${name}`, u32(code), code === 0x25 ? 'The two sides asked for different things. A withdraw with this code is part of a normal negotiation, not a fault.' : 'The detail follows in the pseudowire status.'); p.f('About message', 'none', [0, 0, 0, 0, 0, 0], 'The ID and type of a message that this one answers.'); };
  const label = (p, m) => { tlv(p, 0x200, 'generic label', 4, 'The label itself.'); p.f('Label', m.label, u32(m.label), 'The sender picks it and expects frames for this pseudowire with this label at the bottom of the stack.'); };
  function body(x, n) {
    const { kind, m, from } = x, id = 300 + n;
    return p => kind === 'map' ? pdu(p, from, 0x400, id, `label ${m.label} for pseudowire ${m.id}`, () => { fec(p, m, true); label(p, m); status(p, 0); })
      : kind === 'withdraw' ? pdu(p, from, 0x402, id, `label ${m.label} for pseudowire ${m.id}`, () => { fec(p, m); label(p, m); reason(p, 0x25, 'wrong C-bit'); })
      : kind === 'release' ? pdu(p, from, 0x403, id, `label ${m.label} for pseudowire ${m.id}`, () => { fec(p, m); label(p, m); })
      : pdu(p, from, 1, id, 'pseudowire status', () => { reason(p, 0x28, 'pseudowire status'); status(p, x.code); fec(p, m); });
  }
  /* One message, as it crosses the last link before the other PE. earlier: the messages before it in this session. scope sets the port. */
  function sig(x, earlier = [], scope = 0) {
    const one = x.from === 'PE1', to = one ? 'PE2' : 'PE1', [a, b] = one ? SEG.core2 : [...SEG.core1].reverse(), h = { smac: a, dmac: b, src: LO[x.from], dst: LO[to], ttl: 254, tos: 0xc0, tosName: 'CS6', df: false };
    if (x.kind === 'hello') return W.udp({ ...h, id: 0x100 + scope, dstNote: 'The other PE’s loopback. An ordinary Hello goes to 224.0.0.2 and stays on the link.' }, { sport: 646, dport: 646, name: 'LDP' }, p => pdu(p, x.from, 0x100, 10 + (one ? 1 : 2), 'targeted, hold time 90 s', () => {
      tlv(p, 0x400, 'common Hello parameters', 4, 'Type and length, then the value.'); p.f('Hold time', '90 s', u16(90), 'IOS sends a targeted Hello every 10 seconds and waits 90. On a link it is 5 and 15.');
      p.f('Flags', 'targeted, please answer', u16(0xc000), 'The top bit marks a targeted Hello. The second asks the other side to send them, too. Many routers ignore that unless they are told to accept it.');
      tlv(p, 0x401, 'IPv4 transport address', 4, 'Optional, but nearly always there.'); p.f('Transport address', LO[x.from], ip(LO[x.from]), 'Where the TCP session ends. The PE with the higher address opens it.');
    })).look('Flags');
    const seq = { PE1: 61000, PE2: 48000 }, tcp = earlier.filter(e => e.kind !== 'hello'); tcp.forEach((e, i) => { const q = new W.Packet(); body(e, i)(q); seq[e.from] += q.bytes.length; });
    const c = 41000 + scope, [sport, dport] = one ? [646, c] : [c, 646];
    return W.tcp({ ...h, id: 0x900 + tcp.length + 16 * scope % 4096 }, { sport, dport, name: one ? 'the port PE2 chose' : 'LDP', seq: seq[x.from], ack: seq[to], flags: ['PSH', 'ACK'] }, body(x, tcp.length)).look({ map: x.look || 'Pseudowire ID', withdraw: 'Status code', release: 'Label', notify: 'Status' }[x.kind]);
  }

  /* ---- Customer frames ---- */
  /* Copies a finished frame into p. The outer of two tags goes in before the one that is there. */
  function graft(p, q, tags, inside) {
    q.layers.forEach(l => {
      if (l.name === '802.1Q tag' && tags.length > 1) { p.layer('802.1ad tag', `VLAN ${tags[0]}`, true); p.f('Tag type', '0x88a8', u16(0x88a8), 'A service tag. Older equipment uses 0x8100 for the outer tag as well, and both sides have to agree.'); p.f('Service VLAN ID', `priority 0, VLAN ${tags[0]}`, u16(tags[0]), 'The outer tag of QinQ. The network in the middle switches on this one and never reads the inner tag.'); }
      p.layer(l.name === 'Ethernet II' && inside ? 'Customer Ethernet' : l.name, l.sum, l.open || l.name === '802.1Q tag');
      l.fields.forEach(f => p.f(f.n, f.v, q.bytes.slice(f.o, f.o + f.l), inside && l.name === 'Ethernet II' && f.n !== 'Type' ? 'The customer’s own address. It travels through the provider’s network unchanged and unread.' : f.note));
    });
  }
  /* lan: the ping belongs to two hosts behind the customer's routers, so the routers' MAC addresses carry other IP addresses. */
  function customer({ k, src = 'A', dst = 'B', tags = [], lan }) {
    const a = HOST[src], b = HOST[dst], tag = tags[tags.length - 1], all = 'ff:ff:ff:ff:ff:ff';
    if (k === 'req') return W.arp({ smac: a.mac, dmac: all, tag, op: 1, sip: a.ip, tip: b.ip });
    if (k === 'rep') return W.arp({ smac: a.mac, dmac: b.mac, tag, op: 2, sip: a.ip, tmac: b.mac, tip: b.ip });
    return W.ping({ smac: a.mac, dmac: b.mac, src: lan ? LAN[src] : a.ip, dst: lan ? LAN[dst] : b.ip, tag, ttl: lan ? 63 : 64, seq: 1, reply: k === 'reply' });
  }
  const LAN = { A: '10.21.1.10', B: '10.21.2.10' };
  const plain = o => { const p = new W.Packet(), q = customer(o); graft(p, q, o.tags || [], false); field(p, 'Source').note = 'The customer’s device. No switch and no PE changes it, and a PE with several sites learns from it.'; if (o.k !== 'req') field(p, 'Destination').note = 'The other customer device, at the far site. To A and B, both are on one Ethernet.'; return p.look((o.tags || []).length > 1 ? 'Service VLAN ID' : q.focus); };
  /* o.labels: [{ label, note }], outermost first. cw: with a control word. */
  function labeled(o, mac, labels, cw, ttl) {
    return L.frame({ smac: mac[0], dmac: mac[1] }, labels.map(l => ({ ttl, ...l })), p => {
      if (cw) { p.layer('Control word', 'sequence 0', true); p.f('First four bits', '0', [0], 'Zero, so that no router in the core takes the payload for an IP packet. IPv4 starts with 4 and IPv6 with 6.'); p.f('Reserved', 0, [0], 'Not used for Ethernet.'); p.f('Sequence number', 0, u16(0), 'Zero means that frames aren’t numbered.'); }
      graft(p, customer(o), o.tags || [], true);
    }).look('Label, class, bottom bit');
  }
  const NOTE = { [LSP.PE2]: 'The transport label. P chose it for PE2’s loopback.', [LSP.PE1]: 'The transport label. P chose it for PE1’s loopback.', [VC.PE2]: 'The pseudowire label. PE2 chose it, and it tells PE2 which customer port the frame belongs to.', [VC.PE1]: 'The pseudowire label. PE1 chose it, and it tells PE1 which customer port the frame belongs to.' };
  /* Figure 1 and 3: a frame at one place. at: ac1, core1, core2, ac2 */
  function hop(f) {
    const east = f.k === 'req' || f.k === 'ping', o = { k: f.k, src: east ? 'A' : 'B', dst: east ? 'B' : 'A', tags: TAGS[f.tags || 'none'], lan: f.lan };
    if (f.at === 'ac1' || f.at === 'ac2') return plain(o);
    const first = east === (f.at === 'core1'), mac = east ? SEG[f.at] : [...SEG[f.at]].reverse(), far = east ? 'PE2' : 'PE1', ls = [...(first ? [LSP[far]] : []), VC[far]].map(l => ({ label: l, note: NOTE[l] }));
    return labeled(o, mac, ls, f.cw, first ? 255 : 254);
  }
  /* Figure 2: a copy between two places. Each PE gave each of the others its own label. */
  const vcOf = (to, from) => 100 * to[2] + 50 + +from[2];
  function copy(m, kind) {
    const o = { k: { ask: 'req', answer: 'rep', ping: 'ping' }[kind], src: m.f.src, dst: m.f.dst === '*' ? 'C' : m.f.dst };
    if (!(M.SITE[m.from] && M.SITE[m.to])) return plain(o).look('Source');
    return labeled(o, [`02:00:00:00:2f:0${m.to[2]}`, `02:00:00:00:2f:1${m.to[2]}`], [{ label: vcOf(m.to, m.from), note: `${m.to} chose this label for its pseudowire to ${m.from}. So it also tells ${m.to} where the frame came from, and that is how it learns the customer’s address.` }], true, 254);
  }
  /* Figure 3: what the customer's routers send into the service. */
  function bfd({ from, state }) {
    const r1 = from === 'R1', a = HOST[r1 ? 'A' : 'B'], b = HOST[r1 ? 'B' : 'A'], up = state === 'Up', tx = up ? 300000 : 1000000, us = n => `${n / 1000} ms`;
    return W.udp({ smac: a.mac, dmac: b.mac, src: a.ip, dst: b.ip, ttl: 255, tos: 0xc0, tosName: 'CS6' }, { sport: 49152, dport: 3784, name: 'BFD control' }, p => {
      p.layer('BFD', `state ${state}`, true); p.f('Version and diagnostic', up ? '1, no diagnostic' : '1, control detection time expired', [0x20 | (up ? 0 : 1)], 'Code 1 says why the sender went down: packets stopped arriving.');
      p.f('State and flags', `${state}, no flags`, [(up ? 3 : 1) << 6], 'The sender’s view. When one side says Down, the other goes down too. That is how a fault in one direction becomes known in both.');
      p.f('Detect multiplier', 3, [3], 'Dead after this many intervals of silence.'); p.f('Length', 24, [24], 'Bytes in the BFD packet.');
      p.f('My discriminator', r1 ? 1 : 7, u32(r1 ? 1 : 7), 'The sender’s number for this session.'); p.f('Your discriminator', up ? (r1 ? 7 : 1) : 0, u32(up ? (r1 ? 7 : 1) : 0), up ? 'The other side’s number, echoed back.' : 'Zero, because the sender no longer hears the other side.');
      p.f('Desired minimum TX interval', us(tx), u32(tx), 'How often the sender wants to send. At least a second while the session is down.'); p.f('Required minimum RX interval', us(300000), u32(300000), 'The fastest rate that the sender can receive.'); p.f('Required minimum echo RX interval', 0, u32(0), 'No echo packets here.');
    }).look('State and flags');
  }
  const hello = seen => W.hello({ smac: HOST.B.mac, src: HOST.B.ip, rid: '10.20.255.2', area: '0.0.0.0', hello: 10, dead: 40, pri: 1, dr: HOST.B.ip, bdr: seen.length ? HOST.A.ip : '0.0.0.0', seen }).look(seen.length ? 'Neighbor' : 'Backup designated router');
  const api = { sig, hop, copy, plain, bfd, hello, vcOf, field };
  if (node) module.exports = api; else root.L2vpnPackets = api;
})(typeof self !== 'undefined' ? self : this);
