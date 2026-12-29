/* Turns one step of the inter-VLAN ping into a real packet. */
(function (root) {
  const W = typeof module !== 'undefined' && module.exports ? require('./wire.js') : root.Wire;
  function hop(s) {
    const f = s.frame, h = { smac: f.smac, dmac: f.dmac, tag: s.tag };
    if (f.arp) return W.arp({ ...h, op: f.kind === 'request' ? 1 : 2, sip: f.sip, tip: f.tip, tmac: f.tmac });
    return W.ping({ ...h, ttl: f.ttl, seq: 1, src: f.src, dst: f.dst, reply: f.kind === 'pong' }).look(s.tag ? 'Priority and VLAN ID' : f.ttl === 64 ? 'Destination' : 'Time to live');
  }
  const api = { hop };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.IntervlanPackets = api;
})(typeof self !== 'undefined' ? self : this);
