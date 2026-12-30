/* What A's script sends and what comes back, from B or from the laptop with B's address. */
(function (root) {
  const node = typeof module !== 'undefined', W = node ? require('./wire.js') : root.Wire;
  const A = '10.0.10.11', B = '10.0.30.80', M = '02:00:00:00:0a:11', G = '02:00:00:00:10:01', port = p => 50000 + p.n;
  const out = { smac: M, dmac: G, src: A, dst: B, ttl: 64 }, back = p => ({ smac: G, dmac: M, src: B, dst: A, ttl: p.ttl });
  function packet(p, kind, reply) {
    if (kind === 'ping') return W.ping({ ...(reply ? back(p) : out), seq: p.n, reply }).look('Time to live');
    if (!reply) return W.tcp(out, { sport: port(p), dport: 443, name: 'HTTPS', seq: 1000, flags: ['SYN'], mss: 1460, open: true }).look('Flags');
    return W.tcp(back(p), { sport: 443, dport: port(p), name: 'HTTPS', seq: p.by === 'X' ? 0 : 5000, ack: 1001, flags: p.by === 'X' ? ['RST', 'ACK'] : ['SYN', 'ACK'], ...(p.by === 'X' ? {} : { mss: 1460 }), open: true }).look('Flags');
  }
  if (node) module.exports = { packet }; else root.TroubleFlapPackets = { packet };
})(typeof self !== 'undefined' ? self : this);
