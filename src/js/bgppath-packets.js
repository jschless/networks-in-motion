/* The UPDATEs behind the figures. Weight, age and the metric to the next hop are never in them. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, G = node ? require('./bgp-wire.js') : root.BgpWire, X = node ? require('./bgppath-exits.js') : root.BgpPathExits, A = G.A;
  const mac = n => '02:00:00:00:00:' + n.toString(16).padStart(2, '0');
  const LOOK = { med: ['MULTI_EXIT_DISC', 'Metric'], lp: ['LOCAL_PREF', 'Local preference'], as: ['', 'Sequence'], origin: ['', 'Origin'], nh: ['', 'Next hop'], cluster: ['CLUSTER_LIST', 'Cluster'] };
  function update({ from, to, src, dst, ext, as, med, lp, nh, origin = 'igp', cluster = 0, originator, prefix, seq, look }) {
    const attrs = [A.origin(origin), A.asPath(as), A.nextHop(nh)];
    if (med !== null) attrs.push(A.med(med));
    if (!ext) attrs.push(A.localPref(lp)); /* never sent to another AS */
    if (cluster) attrs.push(A.originator(originator), A.clusterList(Array.from({ length: cluster }, (_, i) => `10.0.0.${101 + i}`)));
    const p = G.send({ smac: mac(from), dmac: mac(to), src, dst, ttl: ext ? 1 : 255 }, { sport: 50000 + from * 64 + to, seq, ack: 1 }, p => G.update(p, { attrs, routes: [prefix] }));
    const has = n => p.layers.some(l => l.fields.some(f => f.n === n)), want = (LOOK[look] || [])[1];
    return p.look(want && has(want) ? want : 'Sequence');
  }
  /* What neighbor A, B, C or D sent to R1. */
  const path = (p, look) => { const n = 'ABCD'.indexOf(p.id) + 10; return update({ from: n, to: 1, src: p.peer, dst: p.ext ? (p.peer === '10.0.1.6' ? '10.0.1.5' : '10.0.1.1') : '10.0.0.1', ext: p.ext, as: p.as, med: p.med, lp: p.lp, nh: p.peer, origin: p.origin, cluster: p.cluster, originator: p.rid, prefix: '203.0.113.0/24', seq: 1000 + n, look }); };
  const N = { R1: 1, R2: 2, P1: 3, P2: 4, X: 5 };
  const hop = e => { const [src, dst] = X.ends(e.from, e.to), r = e.route; return update({ from: N[e.from], to: N[e.to], src, dst, ext: r.ext, as: r.as, med: r.med, lp: r.lp, nh: src, prefix: e.pfx, seq: 5000 + (e.pfx === X.OURS ? 0 : 500), look: !r.ext ? 'lp' : r.med !== null ? 'med' : 'as' }); };
  const api = { path, hop };
  if (node) module.exports = api; else root.BgpPathPackets = api;
})(typeof self !== 'undefined' ? self : this);
