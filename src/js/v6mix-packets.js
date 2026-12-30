/* Packets of the chapter IPv6 beside IPv4: DNS, TCP over both versions, IPv6 in IPv4 and GRE, Packet Too Big, fragments, and both sides of NAT64. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, U = node ? require('./tunnel.js') : root.Tunnel, M = node ? require('./v6mix.js') : root.V6mix;
  const MAC = { A: '02:00:00:00:00:0a', S: '02:00:00:00:00:99', DNS: '02:00:00:00:00:53', R1: '02:00:00:00:11:01', P: '02:00:00:00:21:01', R2: '02:00:00:00:12:01', FW: '02:00:00:00:13:01', N64: '02:00:00:00:64:01' };
  const chars = s => [...s].map(c => c.charCodeAt(0)), is6 = a => a.includes(':');
  const letters = n => Array.from({ length: n }, (_, i) => 97 + (i % 23));
  const field = (p, n) => p.layers.flatMap(l => l.fields).find(f => f.n === n);
  const append = (p, q) => q.layers.forEach(l => { p.layer(l.name, l.sum, l.open); l.fields.forEach(f => p.f(f.n, f.v, q.bytes.slice(f.o, f.o + f.l), f.note)); });
  /* A bare IP packet goes into a frame for one link. */
  const onLink = (q, from, to, look) => { const p = new W.Packet(), six = q.bytes[0] >> 4 === 6; W.ether(p, { smac: MAC[from], dmac: MAC[to] }, six ? 0x86dd : 0x800, six ? 'IPv6' : 'IPv4'); append(p, q);
    /* Both headers have a Source and a Destination. Different names let a packet open at the right one. */
    p.layers.forEach(l => { if (/^IPv[46]$/.test(l.name)) l.fields.forEach(f => { if (f.n === 'Source' || f.n === 'Destination') f.n += ' address'; }); });
    return p.look(look); };
  const data = (p, n) => { p.layer('Data', `${n} bytes`); p.f('Data', `${n} bytes`, letters(n), 'What the application sent.'); };
  const http = (p, text, n, what) => { const b = chars(text); p.layer('HTTP', what); p.f('Text', text.trim().split('\r\n')[0], b, 'Readable, because this example uses plain HTTP. With HTTPS you would see a TLS record here.'); if (n > b.length) p.f('Body', `${n - b.length} bytes`, letters(n - b.length), 'The first part of the page.'); };

  /* ---- DNS ---- */
  /* k = { kind: 'q' | 'r', type: 'A' | 'AAAA', data, made } */
  function dns(p, k, id) {
    const T = { A: 1, AAAA: 28 }[k.type], r = k.kind === 'r', q = [...M.NAME.split('.').flatMap(x => [x.length, ...chars(x)]), 0];
    p.layer('DNS', r ? (k.data ? `${k.type} ${k.data}` : `no ${k.type} record`) : `${k.type} for ${M.NAME}?`, true);
    p.f('Identifier', W.hex(id, 4), W.u16(id), 'Matches the answer to the question. The two questions have different numbers.');
    p.f('Flags', r ? 'answer, no error' : 'question, recursion desired', r ? [0x81, 0x80] : [1, 0], r && !k.data ? '“No error” with no answers means that the name exists and has no record of this type. A name that doesn’t exist gives error 3 instead.' : 'Question or answer, and an error code.');
    p.f('Questions', 1, W.u16(1), 'One question per message. That is why a dual-stack host sends two messages.');
    p.f('Answers', r && k.data ? 1 : 0, W.u16(r && k.data ? 1 : 0), 'How many records answer the question.'); p.f('Other records', 0, [0, 0, 0, 0], 'Authority and additional records. None here.');
    p.f('Name', M.NAME, q, 'Each part of the name starts with its length.'); p.f('Record type', `${T}, ${k.type}`, W.u16(T), T === 28 ? 'AAAA holds an IPv6 address, which is four times as long as an IPv4 address.' : 'A holds an IPv4 address.'); p.f('Class', '1, internet', W.u16(1), 'Always 1 in practice.');
    if (r && k.data) {
      const b = T === 28 ? W.ip6bytes(k.data) : W.ip(k.data);
      p.f('Answer: name', 'as above', [0xc0, 12], 'A pointer to byte 12 of this message, to save space.'); p.f('Answer: type and class', `${k.type}, internet`, [...W.u16(T), 0, 1], 'The same as in the question.');
      p.f('Answer: lifetime', '60 s', W.u32(60), 'How long a client may keep this. Lower it before you publish an AAAA record, so that you can take the record back quickly.'); p.f('Answer: length', b.length, W.u16(b.length), '4 bytes for A and 16 for AAAA.');
      p.f('Answer: address', k.data, b, k.made ? 'Made up by DNS64. The last 32 bits are the server’s IPv4 address. Such an answer has no valid DNSSEC signature, so a host that checks signatures itself rejects it.' : 'This says where the server should be. It doesn’t say that anything answers there.');
    }
  }
  const DNSLOOK = k => (k.kind === 'q' ? 'Record type' : k.data ? 'Answer: address' : 'Answers');

  /* ---- TCP over either version ---- */
  /* c = { src, dst, sport, isn, peer }: the client's side. kind is seen from the client. mss overrides the option. */
  const GET = `GET / HTTP/1.1\r\nHost: ${M.NAME}\r\n\r\n`, OK = 'HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 48000\r\n\r\n';
  function tcp(p, c, kind, { mss, ttl = 64, n = 0 } = {}) {
    const back = ['synack', 'rst', 'data'].includes(kind), h = { src: back ? c.dst : c.src, dst: back ? c.src : c.dst, ttl, hop: ttl, df: true }, ports = back ? { sport: 80, dport: c.sport } : { sport: c.sport, dport: 80, name: 'HTTP' };
    mss = mss || (is6(c.src) ? 1440 : 1460); const get = GET.length;
    const S = { syn: { seq: c.isn, flags: ['SYN'], mss }, synack: { seq: c.peer, ack: c.isn + 1, flags: ['SYN', 'ACK'], mss }, rst: { seq: 0, ack: c.isn + 1, flags: ['RST', 'ACK'], win: 0 }, get: { seq: c.isn + 1, ack: c.peer + 1, flags: ['PSH', 'ACK'] }, data: { seq: c.peer + 1, ack: c.isn + 1 + get, flags: ['ACK'] } }[kind];
    return W.tcpOn(p, h, { ...ports, ...S }, kind === 'get' ? p => http(p, GET, 0, 'request') : kind === 'data' ? p => http(p, OK, n, `${n} bytes of the answer`) : undefined);
  }
  const TCPLOOK = kind => ({ syn: 'Option: maximum segment size', synack: 'Option: maximum segment size', rst: 'Flags', get: 'Text', data: 'Text' }[kind]);

  /* ---- 1. The race ---- */
  /* shift moves the ports, so that a test can put many runs into one capture. */
  function race(m, k, shift = 0) {
    const e = m.ev[k], x = e.pk, to = e.from === 'A' ? 'R1' : e.to === 'A' ? 'R1' : 'A';
    if (x.kind === 'q' || x.kind === 'r') { const q = x.kind === 'q', a = { src: M.HOST.v4, dst: M.HOST.dns }, port = (x.type === 'A' ? 41001 : 41002) + shift, p = new W.Packet(); W.udpOn(p, q ? a : { src: a.dst, dst: a.src }, q ? { sport: port, dport: 53, name: 'DNS' } : { sport: 53, dport: port }, p => dns(p, x, (x.type === 'A' ? 0x3a01 : 0x3a28) + shift)); return onLink(p, e.from, 'R1', DNSLOOK(x)); }
    const c = { ...m.addr(x.f), sport: (x.f === 6 ? 50006 : 50004) + shift * 10, isn: x.f === 6 ? 6000 : 4000, peer: x.f === 6 ? 86000 : 84000 }, p = new W.Packet();
    tcp(p, c, x.kind, { n: x.f === 6 ? 1440 : 1460 }); return onLink(p, e.from, to, TCPLOOK(x.kind));
  }

  /* ---- 2. The tunnel ---- */
  const EXTRA = { 41: 'IPv6', 44: 'fragment header' };
  /* Wire knows the common protocol numbers. This names the others. */
  const named = (p, f, n) => { const x = p.layers.flatMap(l => l.fields).find(z => z.n === f && z.v.startsWith(`${n}, `)); if (x) x.v = `${n}, ${EXTRA[n]}`; };
  /* The IPv6 packet, without a tunnel. */
  function plain(m, x) {
    const E = m.E, p = new W.Packet(), hop = x.hop || 64, up = { src: E.A, dst: E.S, hop }, down = { src: E.S, dst: E.A, hop }, k = x.kind;
    const c = { src: E.A, dst: E.S, sport: 50100, isn: 1000, peer: 71000 };
    if (k === 'syn' || k === 'synack' || k === 'get') { if (k === 'get') { W.tcpOn(p, up, { sport: 50100, dport: 80, name: 'HTTP', seq: 1001, ack: 71001, flags: ['PSH', 'ACK'] }, p => http(p, 'GET /large HTTP/1.1\r\nHost: files\r\n\r\n   ', 40, 'request')); return p; } return tcp(p, c, k, { mss: x.mss, ttl: hop }); }
    if (k === 'data') return W.tcpOn(p, down, { sport: 80, dport: 50100, seq: 71001, ack: 1041 }, p => data(p, x.size - 60));
    if (k === 'ask') return W.udpOn(p, up, { sport: 40000, dport: 5001 }, p => data(p, 52));
    if (k === 'dgram') return W.udpOn(p, down, { sport: 5001, dport: 40000 }, p => data(p, x.size - 48));
    if (k === 'echo') { const h = x.reply ? down : up, q = W.icmp6({ smac: MAC.A, dmac: MAC.R1, ...h }, { type: x.reply ? 129 : 128, name: x.reply ? 'echo reply' : 'echo request' }, p => { p.f('Identifier', 1, W.u16(1), 'Tells one ping process from another.'); p.f('Sequence number', 1, W.u16(1), 'Goes up by one per ping.'); p.f('Data', '56 bytes', letters(56), 'Filler, sent back unchanged.'); }); return bare(q); }
    if (k === 'ptb') return bare(W.icmp6({ smac: MAC.R2, dmac: MAC.FW, src: E.R2, dst: E.S, hop: 64 }, { type: 2, name: 'Packet Too Big' }, p => {
      p.f('MTU', x.mtu, W.u32(x.mtu), 'The largest packet that fits the next link, here the tunnel. The sender uses it for this destination from now on.');
      const o = plain(m, { ...x.of, hop: 63 }).bytes.slice(0, 1232); p.f('Start of the dropped packet', `${o.length} of ${x.of.size} bytes`, o, 'As much as fits without making this message larger than 1280 bytes, the smallest MTU that IPv6 allows. The sender looks inside for the addresses and ports.');
    }));
    /* frag: a piece of the 1460 bytes of UDP that the whole datagram would carry. */
    const whole = plain(m, { kind: 'dgram', size: 1500 }).bytes.slice(40);
    W.ip6(p, { ...down, next: 44 }, p => {
      p.layer('Fragment header', x.more ? 'first piece, more follow' : `last piece, from byte ${x.from}`, true);
      p.f('Next header', '17, UDP', [17], 'What the whole packet carries.'); p.f('Reserved', 0, [0], 'Always zero.');
      p.f('Offset and more flag', `${x.from}, ${x.more ? 'more follow' : 'last'}`, W.u16(x.from + (x.more ? 1 : 0)), 'Where this piece belongs. The last bit says whether more follow.'); p.f('Identification', '0x00004711', W.u32(0x4711), 'The same in all pieces of one packet.');
      const part = whole.slice(x.from, x.from + x.len);
      if (x.from) { p.layer('Rest of the datagram', `${x.len} bytes`); p.f('Rest of the datagram', `${x.len} bytes`, part, 'No port numbers here. An access list that checks ports can’t judge this piece.'); }
      else { p.layer('UDP', 'port 5001 → 40000'); p.f('Source port', 5001, part.slice(0, 2), 'The sending program.'); p.f('Destination port', 40000, part.slice(2, 4), 'The program that should receive this.'); p.f('Length', 1460, part.slice(4, 6), 'Of the whole datagram, not of this piece.'); p.f('Checksum', W.hex(part[6] * 256 + part[7], 4), part.slice(6, 8), 'Covers the whole datagram. It can be checked only after both pieces are here.'); p.layer('Data', `first ${x.len - 8} bytes`); p.f('Data', `${x.len - 8} bytes`, part.slice(8), 'What the application sent.'); }
    });
    named(p, 'Next header', 44); return p;
  }
  /* Takes the Ethernet header off again. */
  function bare(q) { const p = new W.Packet(), at = q.layers[0].fields.reduce((n, f) => n + f.l, 0); p.layers = q.layers.slice(1).map(l => ({ ...l, fields: l.fields.map(f => ({ ...f, o: f.o - at })) })); p.bytes = q.bytes.slice(at); return p; }
  const LOOK = { echo: 'Type', syn: 'Option: maximum segment size', synack: 'Option: maximum segment size', get: 'Destination address', ask: 'Destination address', data: 'Payload length', dgram: 'Payload length', ptb: 'MTU', frag: 'Offset and more flag' };
  /* The packet x of a trip on the link from → to. In the tunnel it gets the outer header. */
  function leg(m, x, from, to) {
    const inner = plain(m, x), tunnel = x.outer || (from === 'R1' && to === 'P') || (from === 'P' && to === 'R1'); if (!tunnel) return onLink(inner, from, to, LOOK[x.kind]);
    const down = from === 'P' && to === 'R1' && !x.outer, h = { src: down ? M.V4.R2 : M.V4.R1, dst: down ? M.V4.R1 : M.V4.R2, ttl: from === 'P' ? 254 : 255, df: false, id: 0x2200 }, p = new W.Packet();
    if (m.o.form === 'gre') U.gre(p, h, { type: 0x86dd }, p => append(p, inner));
    else { W.ip4(p, { ...h, proto: 41, protoNote: 'An IPv6 packet follows at once. There are no ports, so PAT has nothing to translate, and a filter that allows only TCP and UDP drops it.', ...(m.o.form === '6to4' ? { dstNote: 'Copied from bits 17 to 48 of the IPv6 destination below. Compare the bytes.' } : {}) }, p => append(p, inner)); named(p, 'Protocol', 41); }
    return onLink(p, from, to, m.o.form === 'gre' ? 'Protocol type' : m.o.form === '6to4' ? 'Destination address' : 'Protocol');
  }

  /* ---- 3. NAT64 ---- */
  const PORT = { a: 50200, n: 1024 };
  function nat64(m, k, shift = 0) {
    const e = m.ev[k], x = e.pk, N = M.N, a = PORT.a + shift, p = new W.Packet();
    if (x.kind === 'q' || x.kind === 'r') { const q = x.kind === 'q', port = (x.type === 'A' ? 41003 : 41004) + shift; W.udpOn(p, q ? { src: N.A, dst: m.dns } : { src: m.dns, dst: N.A }, q ? { sport: port, dport: 53, name: 'DNS' } : { sport: 53, dport: port }, p => dns(p, x, (x.type === 'A' ? 0x4b01 : 0x4b28) + shift)); return onLink(p, e.from, e.to, DNSLOOK(x)); }
    const back = x.kind === 'synack' || x.kind === 'data', first = e.from === 'A' || e.from === 'S';
    const c = x.side === 4 ? { src: N.out, dst: N.S4, sport: PORT.n + shift } : { src: x.src, dst: x.side === 'native' ? N.S6 : m.s64, sport: a };
    tcp(p, { ...c, isn: x.side === 'native' ? 3000 : 2000, peer: 82000 }, x.kind, { mss: back ? 1460 : 1440, ttl: first ? 64 : 63, n: 1440 });
    return onLink(p, e.from, e.to, x.kind === 'data' ? (x.side === 4 ? 'Total length' : 'Payload length') : x.kind === 'synack' && x.side === 6 ? 'Source address' : x.side === 4 && x.kind === 'syn' ? 'Source address' : 'Destination address');
  }
  const api = { MAC, race, leg, plain, nat64, PORT, field };
  if (node) module.exports = api; else root.V6mixPackets = api;
})(typeof self !== 'undefined' ? self : this);
