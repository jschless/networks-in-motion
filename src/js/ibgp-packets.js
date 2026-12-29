/* Turns the messages and packets of the iBGP figures into bytes. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, B = node ? require('./bgp-wire.js') : root.BgpWire, I = node ? require('./ibgp.js') : root.Ibgp, A = B.A;
  const ORDER = ['ISP', 'R1', 'R2', 'R3', 'R4', 'R5', 'W', 'E', 'A', 'B', 'RR', 'C1', 'C2', 'RR1', 'RR2'], two = n => n.toString(16).padStart(2, '0');
  /* The interface of x toward y. */
  const mac = (x, y) => `02:00:00:00:${two(ORDER.indexOf(x) + 1)}:${two(ORDER.indexOf(y) + 1)}`;
  const hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

  /* The body of one UPDATE. With additional paths, every route has a path number in front, which the shared encoder doesn't know. */
  function body(p, m) {
    const x = m.path, id = m.add ? (m.k === 'W' ? 1 : 2) : 0;
    if (m.ext) return B.update(p, { attrs: [A.origin(), A.asPath([I.ISP_AS]), A.nextHop(m.nh), A.med(0)], routes: [I.PREFIX] });
    if (!x) return B.update(p, { withdrawn: [I.PREFIX] });
    const attrs = [A.origin(), A.asPath([I.ISP_AS]), A.nextHop(x.nh), A.med(0), A.localPref(100), ...(x.orig ? [A.originator(x.orig), A.clusterList(x.list)] : [])];
    if (!id) return B.update(p, { attrs, routes: [I.PREFIX] });
    const at = p.bytes.length; B.update(p, { attrs, summary: `announces ${I.PREFIX}, path ${id}` });
    p.f('Path identifier', id, W.u32(id), 'Only there because both routers agreed on the additional paths capability. Without it, a second path for the same prefix would replace the first.');
    const [a, n] = I.PREFIX.split('/'); p.f('Route', I.PREFIX, [+n, ...W.ip(a).slice(0, 3)], 'The prefix length in bits, then only as many bytes of the address as it needs.');
    const len = p.layers[p.layers.length - 1].fields.find(f => f.n === 'Length'), size = p.bytes.length - at; p.patch(len, size, W.u16(size)); return p;
  }
  const size = m => { const p = new W.Packet(); body(p, m); return p.bytes.length; };
  /* One message of a figure's network, as it leaves the sender. The TCP numbers count what this session carried before it. */
  function update(net, m, scope = '') {
    const ext = m.ext && net.exits.find(e => e.at === m.to), src = ext ? ext.nh : net.R[m.from].rid, dst = ext ? ext.me : net.R[m.to].rid;
    const first = ext ? m.to : net.igp[m.from].first[m.to], msg = ext ? { ...m, nh: ext.nh } : m, calls = I.num(src) > I.num(dst), port = 20000 + (hash(scope + [m.from, m.to].sort()) % 40000);
    /* 96 bytes: an OPEN with three capabilities and the first KEEPALIVE went before. */
    const sum = (a, b) => 97 + (ext ? 0 : net.log.slice(0, Math.max(0, net.log.indexOf(m))).filter(x => x.from === a && x.to === b).reduce((n, x) => n + size(x), 0));
    const p = B.send({ smac: mac(m.from, first), dmac: mac(first, m.from), src, dst, ttl: ext ? 1 : 255 }, { ...(calls ? { sport: port } : { dport: port }), seq: sum(m.from, m.to), ack: sum(m.to, m.from) }, p => body(p, msg));
    const f = (l, n) => p.layers.find(x => x.name === l).fields.find(x => x.n === n);
    if (!ext) f('IPv4', 'Time to live').note = 'An iBGP peer can be several routers away, so the packet starts with 255. An eBGP packet starts with 1.';
    const nh = p.layers[p.layers.length - 1].fields.find(x => x.n === 'Next hop'); if (nh && !ext) nh.note = msg.path.nh.startsWith('192.0.2.') ? 'Outside the AS. The receiver can use this route only if its IGP knows the way to this address.' : 'A loopback inside the AS, set by next hop self. Every router has an OSPF route to it. A reflector leaves it alone.';
    return p.look(m.look || (!m.path && !ext ? 'Withdrawn' : m.refused === 'originator' ? 'Originator' : msg.path?.list.length ? 'Cluster' : 'Next hop'));
  }
  /* The nth hop of a data packet. A host behind the first router sent it with a TTL of 64. */
  const NETS = { R2: 2, R3: 3, R4: 4, R5: 5, A: 11, B: 12 };
  function data(pkt, n) {
    const a = pkt.hops[n], b = pkt.hops[n + 1];
    return W.ping({ smac: mac(a, b), dmac: mac(b, a), src: `10.${NETS[pkt.from]}.0.10`, dst: I.TARGET, ttl: 63 - n, seq: pkt.n }).look('Time to live');
  }
  const api = { update, data, mac };
  if (node) module.exports = api; else root.IbgpPackets = api;
})(typeof self !== 'undefined' ? self : this);
