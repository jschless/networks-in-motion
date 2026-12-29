/* MPLS labels between the Ethernet and IP headers.
   Labels.frame({ smac, dmac }, [{ label, ttl, tc, note }], p => { … what the labels carry, such as Wire.ip4 or Wire.udpOn … }) with the outermost label first */
(function (root) {
  const W = typeof module !== 'undefined' && module.exports ? require('./wire.js') : root.Wire;
  const RESERVED = { 0: 'explicit null', 1: 'router alert', 2: 'IPv6 explicit null', 3: 'implicit null, never seen in a packet' };
  function stack(p, labels, body) {
    labels.forEach(({ label, ttl = 64, tc = 0, note }, i) => {
      const last = i === labels.length - 1;
      p.layer('MPLS label', `${label}, TTL ${ttl}${last ? ', bottom of the stack' : ''}`, true);
      p.f('Label, class, bottom bit', `${label}${RESERVED[label] ? ` (${RESERVED[label]})` : ''}, class ${tc}, ${last ? 'last label' : 'more labels follow'}`, W.u24(label * 16 + tc * 2 + (last ? 1 : 0)), note || 'Twenty bits of label, three of traffic class for QoS, and one that marks the last label. The receiving router chose the label, and it means nothing anywhere else.');
      p.f('TTL', ttl, [ttl], 'Goes down at every label switching router. It keeps a loop from lasting forever, as in IP.');
    });
    body(p); return p;
  }
  function frame(h, labels, body) { const p = new W.Packet(); W.ether(p, h, 0x8847, 'MPLS'); return stack(p, labels, body); }
  const api = { stack, frame };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Labels = api;
})(typeof self !== 'undefined' ? self : this);
