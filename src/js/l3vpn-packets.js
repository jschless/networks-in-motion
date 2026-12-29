/* BGP updates and labeled pings for the L3VPN figures. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, B = node ? require('./bgp-wire.js') : root.BgpWire, L = node ? require('./labels.js') : root.Labels, M = node ? require('./l3vpn.js') : root.L3vpn;
  const { u16 } = W, A = B.A, { N, LO, SITE } = M;
  const hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 15000, 7);
  /* Both customers use the same link addresses, too. The two ends of a link are a CE or a core router. */
  const ce = x => !(x in N), macOf = (x, y) => (ce(x) || ce(y) ? `02:00:00:00:${ce(x) ? x.toLowerCase() : y.toLowerCase()}:${ce(x) ? '02' : '01'}` : `02:00:00:00:${[N[x], N[y]].sort().join('')}:0${N[x]}`);
  const ether = (from, to) => ({ smac: macOf(from, to), dmac: macOf(to, from) }), wan = (x, y) => `10.9.${ce(x) ? x[1] : y[1]}.${ce(x) ? 2 : 1}`;
  const size = body => { const p = new W.Packet(); p.layer(''); body(p); return p.bytes.length; };

  const ebgp = (from, to, scope, attrs, prefix) => B.send({ ...ether(from, to), src: wan(from, to), dst: wan(to, from), ttl: 1 }, { sport: 49152 + hash(scope + from + to), seq: 3001, ack: 5001 }, p => B.update(p, { attrs, routes: [prefix] }));
  function vpnv4(h, scope, before, r, extra = []) {
    const body = x => p => B.update(p, { summary: `VPNv4 route ${x.rd}:${x.prefix}, label ${x.label}`, attrs: [A.origin(), A.asPath([x.as]), A.localPref(100), ...(x.rts.length || x.soo ? [A.extCommunities([...x.rts.map(rt => ({ rt })), ...(x.soo ? [{ soo: x.soo }] : [])])] : []), ...(x.extra || []), A.reach('vpnv4', x.nh, [{ prefix: x.prefix, rd: x.rd, label: x.label }])] });
    return B.send(h, { sport: 49152 + hash(scope + h.src + h.dst), seq: 7001 + before.reduce((n, x) => n + size(body(x)), 0), ack: 5001 }, body({ ...r, extra }));
  }

  /* Figure 1. m is a message of a step, n the network's state. */
  function update(m, n, fault) {
    const c = m.cust;
    if (m.kind === 'ce') return ebgp(c + 2, 'PE2', fault, [A.origin(), A.asPath([M.CEAS[c + 2]]), A.nextHop('10.9.2.2')], M.net(2)).look('Route');
    if (m.kind === 'pe') return ebgp('PE1', c + 1, fault, [A.origin(), A.asPath([M.AS, M.install(n, 'PE1', c).as]), A.nextHop('10.9.1.1')], M.net(2)).look('Route');
    const rs = M.sent(n, 'PE2'), i = c === 'A' ? 0 : 1;
    return vpnv4({ ...ether('P1', 'PE1'), src: LO.PE2, dst: LO.PE1, ttl: 253 }, fault, rs.slice(0, i), rs[i]).look(rs[i].rts.length ? 'Route target' : 'Route distinguisher');
  }
  const CORE = { 201: 'P1', 204: 'P1', 301: 'P2', 304: 'P2' }, noteOf = l => (CORE[l] ? `The transport label. ${CORE[l]} chose ${l} for ${l % 100 === 4 ? LO.PE2 : LO.PE1}, and it changes at every hop.` : `The VPN label. ${l > 400 ? 'PE2' : 'PE1'} chose ${l} for customer ${l % 100 === 10 ? 'A' : 'B'} and sent it with the VPNv4 route. Only that PE reads it.`);
  function icmp(p, k) {
    const back = k.kind === 'reply';
    W.ip4(p, { src: k.src, dst: k.dst, ttl: k.ttl, proto: 1, id: (back ? 0x2b00 : 0x1a00) + k.seq, dstNote: 'The same address exists in both customers’ networks. Nothing in this header says which one is meant.' }, () => {
      p.layer('ICMP', `echo ${back ? 'reply' : 'request'}, sequence ${k.seq}`); const at = p.bytes.length;
      p.f('Type', back ? '0, echo reply' : '8, echo request', [back ? 0 : 8], '8 asks and 0 answers.'); p.f('Code', 0, [0], 'Not used for echo.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.');
      p.f('Identifier', 7, u16(7), 'Tells one ping process from another.'); p.f('Sequence number', k.seq, u16(k.seq), 'Goes up by one per ping.'); p.f('Data', '56 bytes', Array.from({ length: 56 }, (_, i) => i + 8), 'Filler, sent back unchanged in the reply.');
      const c = W.sum16(p.bytes.slice(at)); p.patch(ck, W.hex(c, 4), u16(c));
    });
  }
  function hop(h) {
    const k = h.pkt, e = ether(h.from, h.to); if (k.labels.length) return L.frame(e, k.labels.map(l => ({ ...l, note: noteOf(l.label) })), p => icmp(p, k)).look('Label, class, bottom bit');
    const p = new W.Packet(); W.ether(p, e, 0x800, 'IPv4'); icmp(p, k); return p.look('Destination');
  }

  /* Figure 2. from is a PE and to is RR, or a reflected route on its way to a PE. */
  function reflect(m, r, to) {
    const O = x => 'x' + M.PES.indexOf(x), i = M.PES.indexOf(to || r.pe) + 1, pe = `02:00:00:00:51:0${i}`, rr = `02:00:00:00:5f:0${i}`, as = 65100 + m.vrfs[r.pe].site, x = { ...r, as, rts: r.rts.map(t => '65000:' + t) }, scope = JSON.stringify(m.vrfs) + O(r.pe) + (to || '');
    const h = to ? { smac: rr, dmac: pe, src: M.ID.RR, dst: M.ID[to], ttl: 255 } : { smac: pe, dmac: rr, src: M.ID[r.pe], dst: M.ID.RR, ttl: 255 };
    return vpnv4(h, scope, [], x, to ? [A.originator(M.ID[r.pe]), A.clusterList([M.ID.RR])] : []).look(x.rts.length ? 'Route target' : 'Route distinguisher');
  }

  /* Figure 3. e is an event of the ladder. */
  function pece(e, s) {
    const scope = 'pece' + JSON.stringify(s), at = p => p.look('Sequence');
    if (e.pkt === 'ce') return at(ebgp('A2', 'PE2', scope, [A.origin(), A.asPath(e.path), A.nextHop('10.9.2.2')], M.net(2)));
    if (e.pkt === 'pe') return at(ebgp('PE1', 'A1', scope, [A.origin(), A.asPath(e.path), A.nextHop('10.9.1.1')], M.net(2)));
    if (e.pkt === 'vpn') { const p = vpnv4({ ...ether('P1', 'PE1'), src: LO.PE2, dst: LO.PE1, ttl: 253 }, scope, [], { rd: M.RT.A, prefix: M.net(2), as: 65010, label: 410, nh: LO.PE2, rts: [M.RT.A], soo: e.soo }); return p.look(e.soo ? 'Site of origin' : 'Sequence'); }
    const n = M.state('none'), hops = M.walk(n, 'A', 1, 'ping').hops;
    if (e.pkt === 'in') { const p = new W.Packet(); W.ether(p, { smac: '02:00:00:00:aa:01', dmac: '02:00:00:00:aa:02' }, 0x800, 'IPv4'); icmp(p, { ...hops[0].pkt }); return p.look('Destination'); }
    return hop(e.from === 'A1' ? hops[0] : e.from === 'PE2' ? hops[4] : hops[1]);
  }
  const api = { update, hop, reflect, pece };
  if (node) module.exports = api; else root.L3vpnPackets = api;
})(typeof self !== 'undefined' ? self : this);
