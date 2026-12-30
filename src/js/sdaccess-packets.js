/* Bytes for the SD-Access figures: LISP control messages, VXLAN with a group tag, and the RADIUS answer that sets the tag. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, S = node ? require('./sdaccess.js') : root.Sdaccess, A = node ? require('./auth.js') : root.Auth, C = node ? require('./wjoin-crypto.js') : root.WjoinCrypto;
  const { u16, u24, u32 } = W, { RLOC, HOST, IID, GROUP, ISE } = S;
  const N = { E1: 1, E2: 2, E3: 3, I1: 0x11, CP1: 0x21, B1: 0x31, F: 0x41, ISE: 0x51, X: 0x61 }, two = n => n.toString(16).padStart(2, '0'), mac = (a, b) => (HOST[a]?.mac || `02:00:00:02:${two(N[a])}:${two(N[b] || 0)}`);
  /* Every edge has the same gateway MAC. Routed packets in the fabric carry a fixed MAC that belongs to nobody. */
  const GW = '02:00:00:00:99:20', DUMMY = 'ba:25:cd:f4:ad:38', KEY = 'Example-lisp-key', WRONG = 'Example-old-key';
  const field = (p, layer, n) => p.layers.find(l => l.name === layer)?.fields.find(f => f.n === n);
  const hash = s => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261), port = s => 49152 + (hash(s) >>> 9) % 16384;
  const nonce = n => [0x5d, 0xac, 0x3e, 0x71, 0x90, 0x2b, n >> 8, n & 255], hexs = b => '0x' + b.map(two).join('');
  /* Outer addresses of one leg. The second leg has passed I1, so the TTL is one lower. */
  const outer = (leg, a, b) => ({ smac: mac(leg.from, leg.to), dmac: mac(leg.to, leg.from), src: RLOC[a], dst: RLOC[b], ttl: leg.from === 'I1' ? 254 : 255 });

  /* An address with its instance ID (LCAF type 2). */
  function eid(p, name, ip, iid, note) {
    p.f(name + ': family', '16387, address with extras', u16(16387), 'LISP’s own address format. It can carry more than an address, and here it adds the virtual network.');
    p.f(name + ': type', '2, instance ID', [0, 0, 2, 32, 0, 10], 'Type 2 says that an instance ID comes first. Then the number of its bits that count, 32, and the length, 10 bytes.');
    p.f(name + ': instance ID', iid, u32(iid), 'The virtual network. The same IP address may exist in another instance and is then another device. In this fabric it is also the VNI.');
    p.f(name + ': address family', '1, IPv4', u16(1), 'What kind of address follows. A layer 2 instance would have MAC addresses here.');
    return p.f(name, ip, W.ip(ip), note);
  }
  const ACT = { 0: 'none', 1: 'forward natively', 2: 'send Map-Request' };
  /* A mapping record, the same in registrations, notifications and replies. r: { ip, len, iid, ttl, rloc, act } */
  function record(p, r, L) {
    p.layer('Mapping record', r.rloc ? `${r.ip}/${r.len} is behind ${r.rloc}` : `${r.ip}/${r.len} is not in the fabric`, true);
    p.f('TTL', `${r.ttl} minutes`, u32(r.ttl), r.ttl === S.DAY ? '24 hours, the Cisco default. The receiver keeps the answer that long, even if it becomes wrong. That is why a move needs more than a new registration.' : 'A short life, so that the address is asked for again. It may appear in the fabric at any time.');
    p.f('Locator count', r.rloc ? 1 : 0, [r.rloc ? 1 : 0], r.rloc ? 'How many tunnel addresses follow. Two would mean that the device is behind a pair.' : 'Zero makes this a negative reply: no edge has the address.');
    p.f('Prefix length', r.len, [r.len], r.len === 32 ? 'One device. LISP follows single devices, not subnets, so one subnet can be spread over all edges.' : 'The largest block around the address that holds nothing of the fabric, so that one answer covers many addresses.');
    p.f('Action and authoritative', `${ACT[r.act || 0]}${r.auth ? ', authoritative' : ''}`, u16(((r.act || 0) << 13) | (r.auth ? 0x1000 : 0)), 'What to do with packets for this block when there is no locator.');
    p.f('Map version', '0, not used', u16(0), 'Would number the versions of this mapping.');
    eid(p, 'Endpoint', r.ip, r.iid, 'The endpoint identifier, EID: who. It doesn’t say where, and it stays the same when the device moves.');
    if (!r.rloc) return;
    p.layer('Locator', r.rloc, true);
    p.f('Priority and weight', '10 and 10', [10, 10], 'The lowest priority is used, and equal ones share the traffic by weight. 255 means don’t use.');
    p.f('Multicast priority and weight', '255 and 0', [255, 0], 'For multicast. 255 means don’t use.');
    p.f('Flags', L ? 'local, reachable' : 'reachable', u16(L ? 5 : 1), 'Whether the locator belongs to the sender, and whether it is up.');
    p.f('Locator family', '1, IPv4', u16(1), 'The underlay here is IPv4.');
    p.f('Locator', r.rloc, W.ip(r.rloc), 'The routing locator, RLOC: where. It is the loopback of the edge, and the outer destination of every tunnel packet.');
  }
  const about = { h: 'The hash covers the whole message, with this field set to zero. Whoever can sign a registration can take over any address, so the key matters.' };
  /* A message with a signature. fill(p) adds what follows it. */
  function signed(p, title, type, bits, bitText, bitNote, n, key, fill) {
    p.layer(title, 'one record', true); const at = p.bytes.length;
    p.f('Type and flags', `${type}, ${bitText}`, bits, bitNote); p.f('Record count', 1, [1], 'How many mappings are in this message. A busy edge sends many at once.');
    p.f('Nonce', hexs(nonce(n)), nonce(n), type === 3 ? 'A number that comes back in the confirmation, so that E pairs the two.'.replace('E pairs', 'the edge can pair') : 'Copied from the registration that this confirms, or new if nobody asked.');
    p.f('Key and algorithm', '0, HMAC-SHA-1-96', u16(1), 'Which shared key and hash. RFC 9301 also defines HMAC-SHA-256 and prefers it.'); p.f('Signature length', 20, u16(20), 'Bytes of the signature.');
    const sig = p.f('Signature', '', Array(20).fill(0), about.h); fill(); const mark = C.hmac(C.chars(key), p.bytes.slice(at)); p.patch(sig, hexs(mark), mark);
  }
  const pin = m => ({ ip: HOST[m.h].ip, len: 32, iid: IID.CAMPUS });

  function register(m, leg) {
    return W.udp(outer(leg, m.from, 'CP1'), { sport: port('reg' + m.from + m.n), dport: 4342, name: 'LISP control' }, p => signed(p, 'LISP Map-Register', 3, [0x38, 0, 1], 'answer for me, confirm', 'Type 3. The first flag asks CP1 to answer requests itself. Without it, CP1 passes each question on to the edge. The second asks for a Map-Notify.', m.n, m.bad ? WRONG : KEY, () => record(p, { ...pin(m), ttl: S.DAY, rloc: RLOC[m.from], auth: true }, true))).look(m.bad ? 'Signature' : 'Endpoint');
  }
  function notify(m, leg) {
    const at = m.at || m.to, p = W.udp(outer(leg, 'CP1', m.to), { sport: 4342, dport: 4342, name: 'LISP control' }, p => signed(p, 'LISP Map-Notify', 4, [0x40, 0, 0], 'no flags', m.pub ? 'Type 4. Subscriptions reuse this message and call it a publication (RFC 9437).' : m.away ? 'Type 4. The same message that confirms a registration also tells the old edge that the device has moved.' : 'Type 4, the answer to a Map-Register. It repeats the record that was accepted.', m.n, KEY, () => record(p, { ...pin(m), ttl: S.DAY, rloc: RLOC[at], auth: true })));
    return p.look(at === m.to ? 'Endpoint' : 'Locator');
  }
  /* The body of a Map-Request. An SMR is a Map-Request with one bit set. */
  function question(p, m, kind) {
    p.layer(kind === 'smr' ? 'LISP Solicit-Map-Request' : 'LISP Map-Request', `${HOST[m.h].ip} in instance ${IID.CAMPUS}`, true);
    p.f('Type and flags', kind === 'smr' ? '1, SMR' : m.smr ? '1, sent because of an SMR' : '1, no flags', [kind === 'smr' ? 0x11 : 0x10, m.smr ? 0x40 : 0, 0], kind === 'smr' ? 'Type 1, with the solicit bit. It means: ask again. The answer to it isn’t a reply but a new Map-Request to the control plane node.' : 'Type 1.' + (m.smr ? ' The flag says that an SMR caused this request.' : ''));
    p.f('Record count', 1, [1], 'How many addresses are asked for.'); p.f('Nonce', hexs(nonce(m.n)), nonce(m.n), 'A number that must come back in the reply. An attacker who can’t see the request can’t guess it.');
    eid(p, 'Source endpoint', HOST[m.src].ip, IID.CAMPUS, 'The device whose packet started this.');
    p.f('Reply-to family', '1, IPv4', u16(1), 'The address family of the next field.'); p.f('Reply-to locator', RLOC[m.from], W.ip(RLOC[m.from]), 'Where the answer should go: the edge that asks.');
    p.f('Reserved', 0, [0], 'Always zero.'); p.f('Prefix length', 32, [32], 'One address.'); eid(p, 'Wanted endpoint', HOST[m.h].ip, IID.CAMPUS, 'The address that the edge has to find. Compare the reply: it repeats it and adds a locator.');
  }
  const sport = m => port('ask' + (m.from || m.to) + m.n);
  function request(m, leg) {
    return W.udp(outer(leg, m.from, 'CP1'), { sport: port('ecm' + m.from + m.n), dport: 4342, name: 'LISP control' }, p => {
      p.layer('LISP encapsulated control', 'a packet for the wanted address'); p.f('Type and flags', '8, encapsulated', [0x80, 0, 0, 0], 'Type 8. The question is written as a packet to the wanted address and wrapped for the control plane node. A map server that doesn’t answer itself can unwrap it and pass it on.');
      const n = p.layers.length; W.udpOn(p, { src: RLOC[m.from], dst: HOST[m.h].ip, ttl: 255, dstNote: 'The address that is wanted, not the address of CP1.' }, { sport: sport(m), dport: 4342, name: 'LISP control' }, p => question(p, m));
      p.layers[n].name = 'Inner IPv4'; p.layers[n + 1].name = 'Inner UDP'; p.layers[n + 1].fields[0].note = 'The reply comes back to this port.';
    }).look('Wanted endpoint');
  }
  const smr = (m, leg) => W.udp(outer(leg, m.from, m.to), { sport: sport(m), dport: 4342, name: 'LISP control' }, p => question(p, m, 'smr')).look('Type and flags');
  function reply(m, leg) {
    const [ip, len] = m.eid.split('/');
    return W.udp(outer(leg, 'CP1', m.to), { sport: 4342, dport: sport(m) }, p => {
      p.layer('LISP Map-Reply', m.neg ? 'negative' : `use ${RLOC[m.rloc]}`, true); p.f('Type and flags', '2, no flags', [0x20, 0, 0], 'Type 2. CP1 answers on behalf of the edge, because the edge asked for that when it registered.');
      p.f('Record count', 1, [1], 'How many mappings follow.'); p.f('Nonce', hexs(nonce(m.n)), nonce(m.n), 'The same as in the request. A reply with another number is thrown away. Nothing else protects a plain reply.');
      record(p, { ip, len: +len, iid: IID.CAMPUS, ttl: m.ttl, rloc: m.neg ? null : RLOC[m.rloc], act: m.neg ? 1 : 0 });
    }).look(m.neg ? 'Locator count' : 'Locator');
  }

  /* ---- Data ---- */
  const graft = (p, q) => { for (const l of q.layers) { p.layer('Inner ' + l.name, l.sum, l.open && l.name !== 'Ethernet II'); for (const f of l.fields) p.f(f.n, f.v, q.bytes.slice(f.o, f.o + f.l), f.note); } };
  function vxlan(h, { vni, sgt, port }, inner) {
    const p = new W.Packet(); W.ether(p, h, 0x800, 'IPv4');
    W.inet(p, { dstNote: 'The loopback of the other edge or of the border. The intermediate nodes look at nothing else.', ...h }, 17, () => {
      p.layer('UDP', `port ${port} → 4789`); const at = p.bytes.length;
      p.f('Source port', port, u16(port), 'A hash of the inner headers, so that parallel links each get some of the flows.'); p.f('Destination port', '4789, VXLAN', u16(4789), 'Original LISP carries data on port 4341 and has no room for a MAC address or a tag. SD-Access takes LISP’s questions and VXLAN’s packets.');
      const len = p.f('Length', '', [0, 0], 'UDP header plus everything in it.'); p.f('Checksum', '0, not used', [0, 0], 'Zero over IPv4, as the VXLAN standard recommends.');
      p.layer('VXLAN with group policy', `VNI ${vni}, group ${sgt}`, true);
      p.f('Flags', '0x88, tag present, VNI valid', [0x88], '0x08 says that the VNI is valid, as in all VXLAN. 0x80 is the addition: a group tag follows. A device that doesn’t know this bit ignores the tag.');
      p.f('Policy flags', '0, not judged yet', [0], 'One bit here would say that the rules have already been applied, so that the next device doesn’t apply them again.');
      p.f('Group tag', `${sgt}, ${GROUP[sgt]}`, u16(sgt), sgt ? 'The sender’s scalable group tag, SGT, in bytes that plain VXLAN leaves empty. 16 bits. The receiver’s group isn’t here: the last edge knows it.' : 'Zero means unknown. The first edge had no group for the sender, and the rules for unknown apply.');
      p.f('VNI', vni, u24(vni), 'The virtual network. The last edge looks up the destination in this network’s table and in no other.'); p.f('Reserved', 0, [0], 'Always zero.');
      graft(p, inner); const n = p.bytes.length - at; p.patch(len, n, u16(n));
    });
    return p.look('Group tag');
  }
  const route = p => { const d = field(p, 'Inner Ethernet II', 'Destination'), s = field(p, 'Inner Ethernet II', 'Source'); d.note = 'A fixed address that no device owns. The packet has been routed, so the inner frame is only a wrapper. The last edge writes a real one.'; s.note = 'The edge that wrapped the packet.'; return p; };
  /* One leg of a data packet. Outside the tunnel it is an ordinary frame. m.from and m.to are the tunnel's ends. */
  function carry(m, leg, make, sgt, vn, me) {
    const host = HOST[leg.from] || HOST[leg.to] || leg.to === 'F', ends = [leg.from, leg.to];
    if (host) { const first = !!HOST[leg.from], x = ends.includes('X'), smac = first ? (HOST[leg.from].mac || mac('X', leg.to)) : x || leg.to === 'F' ? mac(leg.from, leg.to) : GW, dmac = first ? (x ? mac(leg.to, 'X') : GW) : HOST[leg.to]?.mac || mac(leg.to, leg.from); return make({ smac, dmac, ttl: first ? 64 : 62 }); }
    return route(vxlan(outer(leg, m.from, m.to), { vni: IID[vn], sgt, port: port('data' + me) }, make({ smac: mac(m.from, m.from), dmac: DUMMY, ttl: 63 })));
  }
  function data(m, leg) {
    const p = carry(m, leg, h => W.ping({ ...h, seq: 2, src: HOST[m.h].ip, dst: HOST[m.dst].ip, reply: m.reply }), m.sgt, m.vn, m.h + m.dst); return p.focus === 'Group tag' ? p.look('VNI') : p;
  }
  function syn(m, leg) {
    const make = h => { const p = new W.Packet(); W.ether(p, h, 0x800, 'IPv4'); return W.tcpOn(p, { ...h, src: HOST[m.who].ip, dst: HOST.P.ip }, { sport: 50000 + S.TAG[m.who], dport: m.port, name: m.port === 22 ? 'SSH' : 'printing', seq: 1000 * S.TAG[m.who] + m.port, flags: ['SYN'], mss: 1460, open: true }).look('Destination port'); };
    return carry({ from: 'E1', to: m.vn === 'IOT' ? 'B1' : 'E2' }, leg, make, m.sgt, m.vn, m.who + m.port);
  }
  /* The answer from ISE. */
  function accept(m, leg) {
    const mab = m.who === 'V' || m.who === 'P', vlan = { A: '1021', C: '1022', P: '1023', V: '1031' }[m.who], tag = m.sgt.toString(16).padStart(4, '0').toUpperCase() + '-00', id = 40 + S.TAG[m.who];
    const at = (type, name, shown, bytes, note) => ({ type, name, shown, bytes, note });
    return A.radius({ smac: mac(leg.from, leg.to), dmac: mac(leg.to, leg.from), src: ISE, dst: RLOC[m.to], ttl: leg.from === 'I1' ? 254 : 255 }, { code: 2, id, sport: 1812, dport: 50000 + id, secret: 'Example-login-key', reqAuth: Array.from({ length: 16 }, (_, i) => (id * 37 + i * 91) & 255), summary: m.sgt ? `Access-Accept, group ${m.sgt}` : 'Access-Accept, no group', attrs: [
      at(64, 'Tunnel-Type', '13, VLAN', [1, 0, 0, 13], 'The next attributes describe a VLAN.'), at(65, 'Tunnel-Medium-Type', '6, 802', [1, 0, 0, 6], 'Ethernet. Always sent with a VLAN.'),
      at(81, 'Tunnel-Private-Group-ID', vlan, [1, ...A.text(vlan)], 'The VLAN for the port. On the edge it belongs to one virtual network, so this choice is the macro segment.'),
      ...(m.sgt ? [at(26, 'Cisco-AVPair', `cts:security-group-tag=${tag}`, A.vendor(9, 1, A.text('cts:security-group-tag=' + tag)), `The group tag in hexadecimal, ${tag.slice(0, 4)} is ${m.sgt}, then a version number. This choice is the micro segment.`)] : []),
      ...(mab ? [] : [at(79, 'EAP-Message', 'EAP Success', A.eap({ code: 3, id }), 'For the device. It learns that it is in, and nothing about its VLAN or group.')])] }).look(m.sgt ? 'Cisco-AVPair' : 'Tunnel-Private-Group-ID');
  }
  const MAKE = { register, notify, request, smr, reply, data, syn, accept }, make = (m, leg) => MAKE[m.type](m, leg);
  /* The ladder has no intermediate node, so its messages are shown as they arrive. */
  const last = m => make(m, { from: 'I1', to: m.type === 'register' || m.type === 'request' ? 'CP1' : m.to });
  const flow = (T, to) => data({ from: T, to, h: T === 'B1' ? 'X' : 'P', dst: 'A', sgt: T === 'B1' ? 0 : 40, vn: 'CAMPUS' }, { from: 'I1', to });
  const api = { make, last, flow, KEY, port };
  if (node) module.exports = api; else root.SdaccessPackets = api;
})(typeof self !== 'undefined' ? self : this);
