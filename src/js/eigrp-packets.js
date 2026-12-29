/* EIGRP packets, version 2 with classic metrics. m is a message from the model's log. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, E = node ? require('./eigrp.js') : root.Eigrp;
  const OP = { update: [1, 'Update'], query: [3, 'Query'], reply: [4, 'Reply'], hello: [5, 'Hello'], ack: [5, 'Hello, used as an Ack'], siaq: [10, 'SIA-Query'], siar: [11, 'SIA-Reply'] };
  const WHY = { update: 'Tells neighbors about a changed route. Nobody has to answer it.', query: 'The sender has gone active. It asks for a path that doesn’t depend on it, and it can’t go on until every neighbor has replied.', reply: 'Answers a query. The sender of the query counts these, one for each neighbor it asked.',
    hello: '1 Update, 3 Query, 4 Reply, 5 Hello, 10 SIA-Query, 11 SIA-Reply.', ack: 'An Ack has no number of its own. It is a Hello with nothing inside and the acknowledgment field filled in.', siaq: 'Asks whether a neighbor that still owes a reply is alive and working on it.', siar: 'Says: I am alive and still waiting for others. It keeps the adjacency but isn’t the reply.' };
  const hex = (n, w) => '0x' + (n >>> 0).toString(16).padStart(w, '0'), mac = (a, b) => `02:00:00:00:${E.NO[a].toString(16).padStart(2, '0')}:${E.NO[b].toString(16).padStart(2, '0')}`;
  const seqOf = m => 40 + m.n;

  function packet(from, to, op, { seq = 0, ack = 0 }, body = () => {}) {
    const [code, name] = OP[op], group = op === 'hello' || op === 'update' || op === 'query';
    return W.frame({ smac: mac(from, to), dmac: group ? '01:00:5e:00:00:0a' : mac(to, from), src: E.addr(from, to), dst: group ? '224.0.0.10' : E.addr(to, from), dstNote: group ? 'All EIGRP routers on this link.' : 'Sent to one neighbor only.', ttl: 2, tos: 0xc0, tosName: 'CS6', df: false, proto: 88, protoNote: 'EIGRP runs directly on IP, with its own reliable transport. An ACL must permit protocol 88.' }, p => {
      p.layer('EIGRP header', `${op === 'ack' ? 'Ack' : name}, AS 100`, true); const at = p.bytes.length;
      p.f('Version', 2, [2], 'The version of the packet header.');
      p.f('Opcode', `${code}, ${name}`, [code], WHY[op]);
      const ck = p.f('Checksum', '', [0, 0], 'Covers the whole EIGRP packet, but not the IP header.');
      p.f('Flags', '0x00000000', W.u32(0), 'Init, conditional receive, restart and end of table. Init asks a new neighbor for its full table.');
      p.f('Sequence', seq, W.u32(seq), seq ? 'The receiver has to acknowledge this number. If it doesn’t, the packet is sent again to that neighbor alone.' : 'Zero: this packet isn’t delivered reliably and needs no acknowledgment.');
      p.f('Acknowledge', ack, W.u32(ack), ack ? 'The sequence number that has arrived. It confirms delivery only. A query that was acknowledged can still go unanswered.' : 'Zero: nothing is acknowledged here.');
      p.f('Virtual router ID', 0, W.u16(0), '0 is the normal unicast address family.');
      p.f('Autonomous system', 100, W.u16(100), 'Must match. A router ignores a packet for another number and logs nothing, so the neighbor just never appears.');
      body(p); const c = W.sum16(p.bytes.slice(at)); p.patch(ck, hex(c, 4), W.u16(c));
    });
  }
  const STUB = 0x01 | 0x04;
  function hello(from, to, { stub = false } = {}) {
    return packet(from, to, 'hello', {}, p => {
      p.layer('Parameters', 'K1 = 1, K3 = 1, hold time 15 s', true);
      p.f('TLV type', '0x0001, parameters', W.u16(1), 'Everything after the header is built from type, length and value.'); p.f('TLV length', 12, W.u16(12), 'Includes the type and length fields.');
      [[1, 1, 'Weights bandwidth.'], [2, 0, 'Weights load. Off, because load changes all the time and the routes would change with it.'], [3, 1, 'Weights delay.'], [4, 0, 'Weights reliability, with K5.'], [5, 0, 'Weights reliability, with K4. At 0 the whole term is left out.'], [6, 0, 'For wide metrics.']].forEach(([n, v, why]) => p.f('K' + n, v, [v], why + ' All K values must match, or the routers don’t become neighbors.'));
      p.f('Hold time', '15 s', W.u16(15), 'How long the receiver should wait for the next Hello. It is the sender’s setting, so the two ends may differ.');
      p.layer('Software version', 'IOS 15.9, TLV version 1.2'); p.f('TLV type', '0x0004, software version', W.u16(4), 'Lets each side know which route format the other understands.'); p.f('TLV length', 8, W.u16(8), 'Includes the type and length fields.');
      p.f('Release', '15.9', [15, 9], 'The software release.'); p.f('TLV version', '1.2', [1, 2], '1.2 means classic metrics. 2.0 means wide metrics.');
      if (stub) { p.layer('Stub', 'connected, summary', true); p.f('TLV type', '0x0006, stub', W.u16(6), 'Present only if the sender is a stub.'); p.f('TLV length', 6, W.u16(6), 'Includes the type and length fields.'); p.f('Stub flags', '0x0005, connected and summary', W.u16(STUB), 'What the stub will advertise. The neighbor that hears this stops sending it queries.'); }
    }).look(stub ? 'Stub flags' : 'Autonomous system');
  }
  function route(p, m) {
    const gone = m.d === Infinity, delay = gone ? 0xffffffff : 256 * m.d, active = m.type === 'siaq' || m.type === 'siar';
    p.layer('Internal route', `${E.N}, ${gone ? 'unreachable' : `metric ${E.metric(m.d)}`}`, true);
    p.f('TLV type', '0x0102, IPv4 internal route', W.u16(0x102), 'The classic format. External routes use 0x0103, and wide metrics 0x0602.'); p.f('TLV length', 28, W.u16(28), 'Includes the type and length fields. The prefix takes only the bytes it needs.');
    p.f('Next hop', '0.0.0.0', [0, 0, 0, 0], 'Zero means the sender itself.');
    p.f('Scaled delay', gone ? '4294967295, unreachable' : delay, W.u32(delay), gone ? 'All ones: no path. This is also what a router tells the neighbor it uses itself.' : `The sum of the delays, ${m.d} tens of microseconds, times 256.`);
    p.f('Scaled bandwidth', 2560, W.u32(2560), '10,000,000 divided by the slowest link in kbit/s, times 256. Here every link runs at 1 Gb/s. Bandwidth isn’t added up along the path. Only the slowest link counts.');
    p.f('MTU', 1500, W.u24(1500), 'The smallest on the path. Carried along, but never part of the metric.');
    p.f('Hop count', gone ? 0 : m.hops, [gone ? 0 : m.hops], 'Not part of the metric. A route above 100 hops, the default limit, is dropped.');
    p.f('Reliability', '255', [255], '255 is perfect. Used only with K5.'); p.f('Load', '1', [1], '1 is idle, 255 is full. Used only with K2.');
    p.f('Internal tag', 0, [0], 'A route tag of one byte.'); p.f('Route flags', active ? '0x04, active' : '0x00', [active ? 4 : 0], active ? 'Active: the sender is still working on this route.' : 'Set for a candidate default, or for a route that is still active.');
    p.f('Prefix length', 24, [24], 'How many bits of the destination count.'); p.f('Destination', '10.9.0.0', [10, 9, 0], 'Three bytes are enough for a /24.');
  }
  const msg = m => packet(m.from, m.to, m.type, { seq: seqOf(m) }, p => route(p, m)).look({ siaq: 'Opcode', siar: 'Route flags' }[m.type] || 'Scaled delay');
  /* The acknowledgment of m, from the router that received it. */
  const ack = m => packet(m.to, m.from, 'ack', { ack: seqOf(m) }).look('Acknowledge');
  const NAME = { update: 'Update', query: 'Query', reply: 'Reply', siaq: 'SIA-Query', siar: 'SIA-Reply' };
  const label = m => (m.type === 'update' || m.type === 'reply' ? `${NAME[m.type]} ${m.d === Infinity ? '∞' : m.d}` : NAME[m.type]);
  const api = { hello, msg, ack, label, NAME, seqOf };
  if (node) module.exports = api; else root.EigrpPackets = api;
})(typeof self !== 'undefined' ? self : this);
