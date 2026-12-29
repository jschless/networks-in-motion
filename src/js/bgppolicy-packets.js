/* Turns the model’s messages into packets. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, B = node ? require('./bgp-wire.js') : root.BgpWire, M = node ? require('./bgppolicy.js') : root.Bgppolicy, A = B.A;
  const NETS = ['A-P1', 'P1-P2', 'P2-B', 'C-P2', 'P1-C', 'PE1-PE2', 'PE2-T', 'T-C', 'PE1-C', 'R1-N1', 'R1-N2', 'V-R1'], DISCARD = '10.66.66.66';
  /* The address that `me` uses on its link to `other`. */
  const addr = (me, other) => { const i = NETS.findIndex(x => x === `${me}-${other}` || x === `${other}-${me}`); return `10.0.${i + 1}.${NETS[i].startsWith(me + '-') ? 1 : 2}`; };
  const mac = (me, other) => { const [, , n, h] = addr(me, other).split('.').map(Number); return `02:00:00:00:${n.toString(16).padStart(2, '0')}:0${h}`; };
  const eth = (from, to) => ({ smac: mac(from, to), dmac: mac(to, from), src: addr(from, to), dst: addr(to, from) });
  /* From 100 on, n is a session of its own. */
  const port = n => (n < 100 ? 50000 : 50000 + n);
  const bgp = (from, to, n, body, ttl = 1) => B.send({ ...eth(from, to), ttl }, { sport: 179, dport: port(n), seq: 1000 + n * 400, ack: 5000 }, body);
  const inside = (a, b) => M.G.AS[a] && M.G.AS[a] === M.G.AS[b];

  /* m = { from, to, prefix, route } from the model, or a trial of the third figure. n keeps sequence numbers apart. */
  function update(m, n = 0) {
    const r = m.route, i = inside(m.from, m.to), look = !r ? 'Withdrawn' : r.comm?.length ? 'Community' : i ? 'Local preference' : 'Sequence';
    if (!r) return bgp(m.from, m.to, n, p => B.update(p, { withdrawn: [m.prefix] }), i ? 255 : 1).look(look);
    const nh = r.nh === 'discard' ? DISCARD : i ? addr(r.nh, m.from) : addr(m.from, m.to);
    return bgp(m.from, m.to, n, p => B.update(p, { attrs: [A.origin(), A.asPath(r.path), A.nextHop(nh), ...(i ? [A.localPref(r.lp)] : []), ...(r.comm?.length ? [A.communities(r.comm)] : [])], routes: [m.prefix] }), i ? 255 : 1).look(look);
  }
  /* RFC 4486 lets the sender add the address family and its limit. */
  const limit = (from, to, max, n = 0) => bgp(from, to, n, p => B.notification(p, { code: 6, sub: 1, data: [0, 1, 1, ...W.u32(max)] })).look('Error subcode');
  /* RPKI to router protocol, version 1: the validated line, not the signature. */
  function roa(list, n = 0) {
    return W.tcp({ ...eth('V', 'R1'), ttl: 64 }, { sport: 323, dport: 1000 + port(n), name: 'RPKI to router', seq: 1000 + n * 400, ack: 5000, flags: ['PSH', 'ACK'] }, p => {
      const head = (name, type, mid, size, sum) => { p.layer(name, sum, true); p.f('Version', 1, [1], 'RFC 8210. Version 0 is still common.'); p.f('Type', type, [type], 'What kind of message this is.'); p.f(type === 4 ? 'Zero' : 'Session ID', mid, W.u16(mid), type === 4 ? 'Not used in this message.' : 'Changes when the validator restarts, so that the router knows to load everything again.'); p.f('Length', size, W.u32(size), 'The whole message in bytes.'); };
      head('Cache response', 3, 7, 8, 'the data follows');
      list.forEach(r => { const [a, l] = r.prefix.split('/'); head('IPv4 prefix', 4, 0, 20, `${r.prefix}, up to /${r.max}, AS ${r.as}`);
        p.f('Flags', '1, announce', [1], '1 adds this line and 0 takes it away.'); p.f('Prefix length', l, [+l], 'Of the prefix in the ROA.'); p.f('Maximum length', r.max, [r.max], 'The longest prefix this AS may announce inside the block. Every extra bit here is room for a forged route.');
        p.f('Zero', 0, [0], 'Not used.'); p.f('Prefix', a, W.ip(a), 'The address block.'); p.f('AS number', r.as, W.u32(r.as), 'The only thing compared with the route is the last AS in its path.'); });
      head('End of data', 7, 7, 24, 'serial 12');
      p.f('Serial number', 12, W.u32(12), 'The version of the data. The router asks only for what changed after it.'); p.f('Refresh', '3600 s', W.u32(3600), 'Ask again after this long.'); p.f('Retry', '600 s', W.u32(600), 'If that fails, wait this long.'); p.f('Expire', '7200 s', W.u32(7200), 'Without fresh data for this long, the router forgets it all. Every route is then not found, and nothing is dropped.');
    }).look(list.length ? 'Maximum length' : 'Serial number');
  }
  /* A user’s packet on one link. */
  const data = (from, to, src, dst, ttl, n = 0) => W.tcp({ smac: mac(from, to), dmac: mac(to, from), src, dst, ttl }, { sport: 40000 + n, dport: 443, name: 'HTTPS', seq: 1000, ack: 5000, flags: ['ACK'] }, p => { p.layer('Data', '64 bytes'); p.f('Data', '64 bytes', Array(64).fill(0).map((_, i) => (i * 37) % 251), 'Encrypted for the reader at the other end. Routers never look at it.'); }).look('Destination');
  const api = { addr, update, limit, roa, data, DISCARD };
  if (node) module.exports = api; else root.BgppolicyPackets = api;
})(typeof self !== 'undefined' ? self : this);
