/* Packets of the GRE and IPsec chapter: data in every kind of tunnel, fragments, ICMP errors and IKEv2. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, U = node ? require('./tunnel.js') : root.Tunnel, C = node ? require('./wjoin-crypto.js') : root.WjoinCrypto;
  const IP = { A: '10.1.1.10', B: '10.2.2.20', A1: '10.1.1.1', R1: '203.0.113.1', R2: '198.51.100.2', P1: '203.0.113.2', inside: '10.9.0.2' };
  const MAC = { A: '02:00:00:00:00:0a', B: '02:00:00:00:00:0b', R1: '02:00:00:00:11:01', P1: '02:00:00:00:21:01', P2: '02:00:00:00:22:02', R2: '02:00:00:00:12:02', NAT: '02:00:00:00:30:01' };
  const SPI = { R1: 0x3f7a21c4, R2: 0x9b04e6d1 };
  const letters = n => Array.from({ length: n }, (_, i) => 97 + (i % 23));
  const field = (p, n) => p.layers.flatMap(l => l.fields).find(f => f.n === n);

  /* ---- Parts: a bare IP packet, a way to put it into another one, and a way to cut it ---- */
  function append(p, q) { const at = p.bytes.length; q.layers.forEach(l => { p.layer(l.name, l.sum, l.open); l.fields.forEach(f => p.f(f.n, f.v, q.bytes.slice(f.o, f.o + f.l), f.note)); }); return at; }
  /* The packet that A sends, n bytes long with its IP header. */
  function inner({ kind, n, df = false, ttl = 64, id = 1, mss = 1460 }) {
    const p = new W.Packet(), h = { src: IP.A, dst: IP.B, ttl, df, id: 0x1000 + id }, data = (p, k) => { p.layer('Data', `${k} bytes`); p.f('Data', `${k} bytes`, letters(k), 'What the application sent.'); };
    if (kind === 'udp') W.udpOn(p, h, { sport: 40000, dport: 5001 }, p => data(p, n - 28));
    else if (kind === 'syn') W.tcpOn(p, h, { sport: 40001, dport: 443, name: 'HTTPS', seq: 1000, flags: ['SYN'], mss });
    else if (kind === 'tcp') W.tcpOn(p, h, { sport: 40001, dport: 443, name: 'HTTPS', seq: 1001, ack: 501, flags: ['ACK'] }, p => data(p, n - 40));
    else W.ip4(p, { ...h, proto: 1 }, p => {
      p.layer('ICMP', 'echo request'); const at = p.bytes.length;
      p.f('Type', '8, echo request', [8], 'A ping.'); p.f('Code', 0, [0], 'Not used for echo.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.');
      p.f('Identifier', 1, W.u16(1), 'Tells one ping process from another.'); p.f('Sequence number', id, W.u16(id), 'Goes up by one per ping.'); p.f('Data', `${n - 28} bytes`, letters(n - 28), 'Filler.');
      const c = W.sum16(p.bytes.slice(at)); p.patch(ck, W.hex(c, 4), W.u16(c));
    });
    return p;
  }
  function reheader(p, flags, text, note) {
    const put = (n, v, b) => p.patch(field(p, n), v, b), len = p.bytes.length;
    put('Total length', len, W.u16(len)); put('Flags and fragment offset', text, W.u16(flags)); field(p, 'Flags and fragment offset').note = note;
    put('Header checksum', '', [0, 0]); const c = W.sum16(p.bytes.slice(0, 20)); put('Header checksum', W.hex(c, 4), W.u16(c)); return p;
  }
  /* One fragment of the IP packet q: len bytes of its payload, from byte `from`. */
  function cut(q, from, len) {
    const p = new W.Packet(), end = 20 + from + len, more = end < q.bytes.length; append(p, { bytes: q.bytes, layers: [q.layers[0]] });
    if (from) { p.layer('Rest of the packet', `${len} bytes, from byte ${from}`, true); p.f('Rest of the packet', `${len} bytes`, q.bytes.slice(20 + from, end), 'There is no second header here, so no port numbers and no SPI. An access list that checks ports can’t judge this fragment.'); }
    else for (const l of q.layers.slice(1)) { const fs = l.fields.filter(f => f.o < end); if (!fs.length) break; p.layer(l.name, l.sum, l.open); fs.forEach(f => { const part = Math.min(f.l, end - f.o); p.f(f.n, part < f.l ? `${part} of ${f.l} bytes` : f.v, q.bytes.slice(f.o, f.o + part), f.note); }); }
    return reheader(p, (more ? 0x2000 : 0) + from / 8, more ? `more fragments, offset ${from}` : `last fragment, offset ${from}`, 'The receiver sorts the pieces by offset and waits until none is missing. If one is lost, the whole packet is lost.');
  }
  /* Cuts q so that each piece fits. All pieces but the last carry a multiple of 8 bytes. */
  function split(q, mtu) { const all = q.bytes.length - 20, step = Math.floor((mtu - 20) / 8) * 8, out = []; for (let a = 0; a < all; a += step) out.push(cut(q, a, Math.min(step, all - a))); return out; }

  /* q in a tunnel. o = { form, id, seq, df, ttl, opened } */
  function wrap(q, { form, id, seq, df = false, ttl = 255, opened }) {
    const p = new W.Packet(), h = { src: IP.R1, dst: IP.R2, ttl, df, id: 0x7000 + id }, body = p => append(p, q);
    if (form === 'plain') { append(p, q); return p; }
    if (form === 'gre') return U.gre(p, h, {}, body);
    return U.esp(p, h, { spi: SPI.R2, seq, opened, next: form === 'esp' ? 4 : 47 }, form === 'esp' ? body : p => U.greHeader(p, {}, body));
  }
  const older = (q, ttl) => { const p = new W.Packet(); append(p, q); p.layers[0].sum = p.layers[0].sum.replace(/TTL \d+/, `TTL ${ttl}`); p.patch(field(p, 'Time to live'), ttl, [ttl]); p.patch(field(p, 'Header checksum'), '', [0, 0]); const c = W.sum16(p.bytes.slice(0, 20)); p.patch(field(p, 'Header checksum'), W.hex(c, 4), W.u16(c)); return p; };
  /* "Fragmentation needed": quotes the header of the packet that didn't fit, and 8 bytes more. */
  function tooBig(q, { from, to, mtu, code = 4 }) {
    const p = new W.Packet();
    return W.ip4(p, { src: from, dst: to, ttl: 255, proto: 1, df: false, id: 0x2222, tos: 0xc0, tosName: 'CS6' }, p => {
      p.layer('ICMP', code === 4 ? `fragmentation needed, MTU ${mtu}` : 'net unreachable', true); const at = p.bytes.length;
      p.f('Type', '3, destination unreachable', [3], 'An error message about another packet.');
      p.f('Code', code === 4 ? '4, fragmentation needed' : '0, net unreachable', [code], code === 4 ? 'The packet was too big for the next link, and its DF bit forbids splitting it. A filter that drops this message breaks path MTU discovery.' : 'The router has no route to the destination.');
      const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.'); p.f('Unused', 0, [0, 0], 'Zero.');
      p.f('Next-hop MTU', mtu, W.u16(mtu), 'The largest packet that fits. The sender uses this size from now on.');
      p.layer('The packet that didn’t fit', 'first 28 bytes', true);
      p.f('Its IP header', `${q.layers[0].sum.replace(/, TTL.*/, '')}`, q.bytes.slice(0, 20), 'Tells the receiver which conversation this is about.');
      p.f('8 more bytes', 'start of its payload', q.bytes.slice(20, 28), 'Ports for TCP and UDP. For ESP these are the SPI and the sequence number, so the router can find the right security association.');
      const c = W.sum16(p.bytes.slice(at)); p.patch(ck, W.hex(c, 4), W.u16(c));
    });
  }
  /* An IP packet on the cable between two devices. */
  function onLink(q, from, to, look = 'Total length') { const p = new W.Packet(); W.ether(p, { smac: MAC[from], dmac: MAC[to] }, 0x800, 'IPv4'); append(p, q); return W.pad(p).look(look); }

  /* ---- IKEv2, RFC 7296 ---- */
  const IKE = { R1: [0xa1, 0xc3, 0x5e, 0x07, 0x92, 0x4d, 0xb8, 0x16], R2: [0x6b, 0x20, 0xf4, 0x9a, 0x3c, 0xd5, 0x71, 0xe8] }, NONE = Array(8).fill(0);
  const hex = b => b.map(x => x.toString(16).padStart(2, '0')).join('');
  const PAY = { 0: 'none', 33: 'Security association', 34: 'Key exchange', 35: 'Identity, initiator', 36: 'Identity, responder', 39: 'Authentication', 40: 'Nonce', 41: 'Notify', 44: 'Traffic selector, initiator', 45: 'Traffic selector, responder', 46: 'Encrypted and authenticated' };
  const NOTIFY = { 14: ['NO_PROPOSAL_CHOSEN', 'The responder accepts none of the offered sets.'], 17: ['INVALID_KE_PAYLOAD', 'The set is fine, but the public key belongs to another group. The data names the group to use.'], 24: ['AUTHENTICATION_FAILED', 'The proof in the AUTH payload was wrong. The message doesn’t say why.'], 38: ['TS_UNACCEPTABLE', 'The two ends don’t agree on any traffic to protect.'], 16388: ['NAT_DETECTION_SOURCE_IP', ''], 16389: ['NAT_DETECTION_DESTINATION_IP', ''] };
  const GROUP = { 14: ['2048-bit MODP', 256], 19: ['256-bit elliptic curve', 64] };
  /* What a device puts into a NAT detection notify, and what the other side computes to compare. */
  const natHash = (spii, spir, addr, port) => C.sha1([...spii, ...spir, ...W.ip(addr), ...W.u16(port)]);

  const transform = (type, tname, id, name, bits, note) => (p, i, n) => { const b = bits ? [0x80, 14, ...W.u16(bits)] : []; p.f(`Transform ${i + 1}, ${tname}`, `${name}`, [i === n - 1 ? 0 : 3, 0, ...W.u16(8 + b.length), type, 0, ...W.u16(id), ...b], note); };
  const T = {
    aes: bits => transform(1, 'encryption', 12, `AES-CBC, ${bits} bits`, bits, 'Encrypts. The key length is part of the offer, so 128 and 256 don’t match.'),
    gcm: transform(1, 'encryption', 20, 'AES-GCM, 256 bits, 16-byte ICV', 256, 'Encrypts and protects against changes in one step, so no separate integrity transform is offered.'),
    prf: transform(2, 'pseudorandom function', 5, 'HMAC-SHA2-256', 0, 'Turns the shared secret and the nonces into keys.'),
    integ: transform(3, 'integrity', 12, 'HMAC-SHA2-256-128', 0, 'Protects IKE messages from changes.'),
    dh: g => transform(4, 'Diffie-Hellman group', g, `${g}, ${GROUP[g][0]}`, 0, 'The mathematics for the shared secret. Both ends need the same group.'),
    esn: transform(5, 'extended sequence numbers', 0, 'no', 0, 'Whether ESP counts with 64 bits instead of 32.')
  };
  /* Each payload is [type, critical text, body writer]. chain() writes them with their "next payload" links. */
  const sa = (proto, spi, list) => [33, `${proto === 1 ? 'IKE' : 'ESP'}, one proposal`, p => {
    const at = p.bytes.length, head = p.f('Proposal', `1, ${proto === 1 ? 'IKE' : `ESP, SPI ${W.hex(spi, 8)}`}, ${list.length} transforms`, [0, 0, 0, 0, 1, proto, proto === 1 ? 0 : 4, list.length, ...(proto === 1 ? [] : W.u32(spi))], proto === 1 ? 'Number, protocol and transform count. IKE’s own SPIs are in the header, so none is here.' : 'The sender picks the SPI that it wants to see on packets it receives. That is why each direction has its own.');
    list.forEach((t, i) => t(p, i, list.length)); const n = W.u16(p.bytes.length - at); p.bytes[head.o + 2] = n[0]; p.bytes[head.o + 3] = n[1];
  }];
  const ke = (g, seed) => [34, `group ${g}`, p => { p.f('Group', `${g}, ${GROUP[g][0]}`, W.u16(g), 'Must be the group of the chosen proposal. The initiator has to guess it, because it sends its key along with the offer.'); p.f('Reserved', 0, [0, 0], 'Zero.'); p.f('Public key', `${GROUP[g][1]} bytes`, U.noise(seed, GROUP[g][1]), 'The public half of a key pair made for this session. Both ends combine it with their own private half and get the same secret, which never crosses the wire.'); }];
  const nonce = seed => [40, '32 bytes', p => p.f('Nonce', '32 random bytes', U.noise(seed, 32), 'Fresh random bytes from each side, so that old messages can’t be replayed and the keys are always new.')];
  const notify = (type, data = [], note) => [41, NOTIFY[type][0], p => { p.f('Protocol and SPI size', '0, 0', [0, 0], 'Not about one particular ESP association.'); p.f('Notify type', `${type}, ${NOTIFY[type][0]}`, W.u16(type), type < 16384 ? NOTIFY[type][1] : 'A status, not an error.'); if (data.length) p.f(type === 17 ? 'Group to use' : 'Hash', type === 17 ? data[1] : hex(data).slice(0, 16) + '…', data, note || NOTIFY[type][1]); }];
  const id = (type, name) => [type, name, p => { p.f('Identity type', '2, domain name', [2], 'Address, domain name, user name or certificate name. Behind NAT, a name works better than an address.'); p.f('Reserved', 0, [0, 0, 0], 'Zero.'); p.f('Identity', name, [...name].map(c => c.charCodeAt(0)), 'Who the sender claims to be. The receiver uses it to pick the right pre-shared key or policy.'); }];
  const auth = seed => [39, 'pre-shared key', p => { p.f('Method', '2, shared key', [2], '1 is an RSA signature, 2 a pre-shared key.'); p.f('Reserved', 0, [0, 0, 0], 'Zero.'); p.f('Authentication data', '32 bytes', U.noise(seed, 32), 'Computed from the pre-shared key and the sender’s first message. The key itself is never sent. If anyone changed that message, the proof fails too.'); }];
  const ts = (type, net) => [type, net + '/24', p => { const a = W.ip(net), z = [...a.slice(0, 3), 255]; p.f('Number of selectors', 1, [1], 'How many ranges follow.'); p.f('Reserved', 0, [0, 0, 0], 'Zero.'); p.f('Selector type and protocol', 'IPv4 range, any protocol', [7, 0, 0, 16], 'A selector can also name one protocol.'); p.f('Ports', '0 to 65535', [0, 0, 255, 255], 'All ports.'); p.f('Start address', net, a, 'First address of the range.'); p.f('End address', z.join('.'), z, 'Last address of the range. A route-based VPN usually sends 0.0.0.0 to 255.255.255.255 and lets routing decide.'); }];
  function chain(p, list) {
    list.forEach(([type, sum, body], i) => {
      const next = list[i + 1]?.[0] || 0; p.layer(PAY[type], sum, type === 33 || type === 41); const at = p.bytes.length;
      p.f('Next payload', `${next}, ${PAY[next].toLowerCase()}`, [next], 'What comes after this payload.'); p.f('Critical bit', 0, [0], 'If set, a receiver that doesn’t know this payload has to refuse the message.');
      const len = p.f('Payload length', '', [0, 0], 'This payload with its 4-byte header.'); body(p); const n = p.bytes.length - at; p.patch(len, n, W.u16(n));
    });
  }
  const EXCH = { 34: 'IKE_SA_INIT', 35: 'IKE_AUTH' };
  /* m = { from, to, src, dst, sport, dport, ex, reply, spir, list, sealed, opened, seed, plain }
     plain writes the inner payloads without encryption, which only the tests use, to have Wireshark check them. */
  function ike(m) {
    const natt = m.sport === 4500 || m.dport === 4500, p = new W.Packet(); W.ether(p, { smac: MAC[m.smac], dmac: MAC[m.dmac] }, 0x800, 'IPv4');
    return W.pad(W.udpOn(p, { src: m.src, dst: m.dst, ttl: m.ttl || 255, df: false, id: m.id || 0 }, { sport: m.sport, dport: m.dport, name: m.dport === 4500 ? 'IPsec NAT traversal' : m.dport === 500 ? 'IKE' : '' }, p => {
      if (natt) { p.layer('Non-ESP marker', 'this is IKE'); p.f('Non-ESP marker', 0, [0, 0, 0, 0], 'IKE and ESP share UDP port 4500. An ESP packet has its SPI here, which is never 0, so four zero bytes mean IKE.'); }
      const first = m.sealed && !m.plain ? 46 : m.list[0][0]; p.layer('IKEv2 header', `${EXCH[m.ex]} ${m.reply ? 'response' : 'request'}`, true); const at = p.bytes.length;
      p.f('Initiator’s SPI', hex(IKE.R1), IKE.R1, 'The initiator’s number for this IKE association. Together, the two SPIs name it, whatever happens to addresses and ports.');
      p.f('Responder’s SPI', m.spir ? hex(IKE.R2) : 'zero', m.spir ? IKE.R2 : NONE, m.spir ? 'The responder’s number.' : m.reply ? 'Zero. The responder refused, so it created nothing.' : 'Zero, because the responder hasn’t answered yet.');
      p.f('Next payload', `${first}, ${PAY[first].toLowerCase()}`, [first], 'The type of the first payload.'); p.f('Version', '2.0', [0x20], 'IKEv1 has 1.0 here, and the two don’t work together.');
      p.f('Exchange type', `${m.ex}, ${EXCH[m.ex]}`, [m.ex], '34 IKE_SA_INIT, 35 IKE_AUTH, 36 CREATE_CHILD_SA, 37 INFORMATIONAL.'); const fl = m.reply ? 0x20 : 0x08;
      p.f('Flags', m.reply ? 'response' : 'initiator', [fl], 'Says whether this is a request or a response, and whether the original initiator sent it.');
      p.f('Message ID', m.ex - 34, W.u32(m.ex - 34), 'A response repeats the ID of its request. A repeated request has the same ID.'); const len = p.f('Length', '', [0, 0, 0, 0], 'The whole message with this header.');
      if (!m.sealed || m.plain) chain(p, m.list);
      else {
        const q = new W.Packet(); chain(q, m.list); const pad = (16 - ((q.bytes.length + 1) % 16)) % 16, n = q.bytes.length + pad + 1;
        p.layer(PAY[46], m.opened ? 'opened with SK_e' : 'only the two ends can read it', true);
        p.f('Next payload', `${m.list[0][0]}, ${PAY[m.list[0][0]].toLowerCase()}`, [m.list[0][0]], 'The type of the first payload inside. This much is visible to everyone.'); p.f('Critical bit', 0, [0], 'Not set.');
        p.f('Payload length', 4 + 16 + n + 16, W.u16(4 + 16 + n + 16), 'This payload with everything in it.'); p.f('Initialization vector', '16 bytes', U.noise(m.seed ^ 0x51ed27, 16), 'Makes equal messages encrypt differently.');
        if (m.opened) { append(p, q); p.layer('End of the encrypted part', `${pad} bytes of padding`); if (pad) p.f('Padding', `${pad} bytes`, Array(pad).fill(0), 'Fills the last 16-byte AES block.'); p.f('Pad length', pad, [pad], 'How much padding to throw away.'); }
        else p.f('Encrypted data', `${n} bytes`, U.noise(m.seed, n), 'The payloads inside. SK_ei encrypts what the initiator sends, SK_er what the responder sends.');
        if (m.opened) p.layer('Integrity', '16 bytes', true);
        p.f('Integrity checksum', '16 bytes', U.noise(m.seed ^ 0x77aa31, 16), 'Made with SK_ai or SK_ar. A changed message is dropped without an answer.');
      }
      p.patch(len, p.bytes.length - at, W.u32(p.bytes.length - at));
    })).look(m.look);
  }
  /* A ping between the LANs in ESP, with or without UDP around it. */
  function espPing({ smac, dmac, src, dst, sport, dport, back, opened }) {
    const p = new W.Packet(); W.ether(p, { smac: MAC[smac], dmac: MAC[dmac] }, 0x800, 'IPv4'); const natt = sport ? { sport, dport } : false;
    return U.esp(p, { src, dst, ttl: 255, df: false, id: 0x7100 }, { spi: back ? SPI.R1 : SPI.R2, seq: 1, natt, opened }, p => W.ip4(p, { src: back ? IP.B : IP.A, dst: back ? IP.A : IP.B, ttl: 63, proto: 1, df: false, id: 0x1001 }, p => {
      p.layer('ICMP', back ? 'echo reply' : 'echo request'); const at = p.bytes.length; p.f('Type', back ? '0, echo reply' : '8, echo request', [back ? 0 : 8], 'A ping between the two networks.'); p.f('Code', 0, [0], 'Not used for echo.');
      const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.'); p.f('Identifier', 1, W.u16(1), 'Tells one ping process from another.'); p.f('Sequence number', 2, W.u16(2), 'Number 1 was lost while there was no tunnel yet.'); p.f('Data', '56 bytes', letters(56), 'Filler.');
      const c = W.sum16(p.bytes.slice(at)); p.patch(ck, W.hex(c, 4), W.u16(c));
    })).look(natt ? 'Destination port' : 'Security parameters index');
  }
  function keepalive({ smac, dmac, src, dst, sport, dport }) { const p = new W.Packet(); W.ether(p, { smac: MAC[smac], dmac: MAC[dmac] }, 0x800, 'IPv4'); return W.pad(W.udpOn(p, { src, dst, ttl: 255, df: false }, { sport, dport, name: 'IPsec NAT traversal' }, p => { p.layer('NAT keepalive', '1 byte', true); p.f('Keepalive', '0xff', [0xff], 'The receiver ignores it. Its only job is to pass the NAT device, so that the entry there doesn’t expire.'); })).look('Keepalive'); }

  const api = { IP, MAC, SPI, IKE, inner, split, cut, wrap, older, tooBig, onLink, ike, espPing, keepalive, natHash, sa, ke, nonce, notify, id, auth, ts, T, hex, field };
  if (node) module.exports = api; else root.IpsecPackets = api;
})(typeof self !== 'undefined' ? self : this);
