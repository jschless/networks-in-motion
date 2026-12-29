/* Turns frames from the forwarding models into packets. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, F = node ? require('./forwarding.js') : root.Forwarding;
  const { u16 } = W;
  /* ICMP for IPv4. body(p) adds everything after the checksum. */
  function icmp(p, h, { type, code = 0, name, codeText = '0', codeNote = 'Not used for echo.', open = true }, body) {
    return W.ip4(p, { ...h, proto: 1 }, () => {
      p.layer('ICMP', name, open); const at = p.bytes.length;
      p.f('Type', `${type}, ${name.split(',')[0]}`, [type], type === 8 || type === 0 ? 'A ping is type 8. The reply is type 0.' : type === 11 ? 'Type 11 is sent when a router lowers the TTL to zero.' : 'Type 3 is sent when a packet can’t be delivered. The code says why.');
      p.f('Code', codeText, [code], codeNote);
      const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.');
      body(p); const c = W.sum16(p.bytes.slice(at)); p.patch(ck, W.hex(c, 4), u16(c));
    });
  }
  const DATA = Array.from({ length: 56 }, (_, i) => i + 8);
  const idOf = f => (f.kind === 'pong' ? 0x2b00 : 0x1a00) + f.seq;
  /* The IP packet of a ping or a traceroute probe, without Ethernet. */
  function inner(p, f) {
    if (f.kind === 'probe') return W.udpOn(p, { src: f.src, dst: f.dst, ttl: f.ttl, id: 0x3c00 + f.probe, df: false }, { sport: f.sport, dport: f.dport, name: 'traceroute', open: true }, () => p.f('Data', '32 bytes', Array.from({ length: 32 }, (_, i) => 64 + i), 'Filler. Nobody reads it.'));
    const back = f.kind === 'pong';
    return icmp(p, { src: f.src, dst: f.dst, ttl: f.ttl, id: idOf(f), df: !back }, { type: back ? 0 : 8, name: `echo ${back ? 'reply' : 'request'}, sequence ${f.seq}` }, () => {
      p.f('Identifier', 7, u16(7), 'Tells one ping process from another.'); p.f('Sequence number', f.seq, u16(f.seq), 'Goes up by one per ping. A gap in the replies is a lost packet.');
      p.f('Data', '56 bytes', DATA, 'Filler, sent back unchanged in the reply.');
    });
  }
  /* An error quotes the packet that caused it, exactly as the router received it: the IP header and at least 8 more bytes. */
  function quote(p, f, all) {
    const q = new W.Packet(); inner(q, f);
    const end = all ? q.bytes.length : 28, ip = q.layers[0], rest = q.layers[1];
    p.f('Unused', 0, [0, 0, 0, 0], 'Zero here. For “fragmentation needed”, the last two bytes carry the MTU of the next link.');
    p.layer('Quoted IPv4 header', `${f.src} → ${f.dst}, TTL ${f.ttl}`, true);
    for (const x of ip.fields) p.f(x.n === 'Time to live' ? 'TTL on arrival' : x.n, x.v, q.bytes.slice(x.o, x.o + x.l), x.n === 'Source' ? 'The host that sent the lost packet. This ICMP message is addressed to it.' : x.n === 'Time to live' ? (f.kind === 'probe' && f.ttl === 1 ? 'What the probe carried when it arrived. The router lowered it to zero, and that ended the packet.' : 'What the packet carried when it arrived.') : x.n === 'Total length' ? 'The length of the original packet, though only part of it may be quoted.' : 'Copied from the lost packet.');
    p.layer(`Quoted ${rest.name}`, rest.sum, true);
    for (const x of rest.fields) if (x.o + x.l <= end) p.f(x.n, x.v, q.bytes.slice(x.o, x.o + x.l), f.kind === 'probe' ? 'Lets the sender match this error to one of its probes.' : 'Lets the sender match this error to the packet it sent.');
  }
  const open = f => { const p = new W.Packet(); W.ether(p, f, 0x800, 'IPv4'); return p; };
  const error = (f, o, all) => icmp(open(f), { src: f.src, dst: f.dst, ttl: f.ttl, tos: f.from === 'B' || f.src === F.IP.B ? 0 : 0xc0, tosName: f.src === F.IP.B ? 'default' : 'CS6', id: 0x4d00 + (f.quote.seq || f.quote.probe), df: false }, o, p => quote(p, f.quote, all));
  function frame(f) {
    if (f.kind === 'request') return W.arp({ smac: f.smac, dmac: f.dmac, op: 1, sip: f.sip, tip: f.tip });
    if (f.kind === 'reply') return W.arp({ smac: f.smac, dmac: f.dmac, op: 2, sip: f.sip, tmac: f.tmac, tip: f.tip });
    if (f.kind === 'unreach') return error(f, { type: 3, code: 0, name: 'destination unreachable, network', codeText: '0, network unreachable', codeNote: 'RFC 1812 asks for code 0 when a router has no route at all. IOS reports host unreachable, code 1, in the same situation.' }).look('Code');
    if (f.kind === 'exceeded') return error(f, { type: 11, name: 'time exceeded, TTL', codeText: '0, TTL exceeded in transit', codeNote: 'Code 1 is different: a host gave up waiting for the rest of the fragments.' }).look('TTL on arrival');
    if (f.kind === 'port') return error(f, { type: 3, code: 3, name: 'destination unreachable, port', codeText: '3, port unreachable', codeNote: 'The packet reached the host, but no program has that port open.' }, true).look('Code');
    return inner(open(f), f).look(f.kind === 'probe' ? 'Time to live' : 'Destination');
  }
  /* Traceroute events carry no MAC addresses, so add those of the segment. */
  const traced = e => frame({ ...e, smac: F.macOf(e.from, e.seg), dmac: F.macOf(e.to, e.seg) });
  const api = { frame, traced };
  if (node) module.exports = api; else root.ForwardingPackets = api;
})(typeof self !== 'undefined' ? self : this);
