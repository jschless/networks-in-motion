/* Turns the events of the three load balancing models into frames. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, B = node ? require('./bgp-wire.js') : root.BgpWire;
  const M = node ? require('./loadbal.js') : root.Loadbal, H = node ? require('./loadbal-health.js') : root.LoadbalHealth, S = node ? require('./loadbal-sites.js') : root.LoadbalSites;
  const MAC = { D: '02:00:00:00:20:50', R1: '02:00:00:00:20:01', LB: '02:00:00:00:20:05', S1: '02:00:00:00:20:21', S2: '02:00:00:00:20:22', S3: '02:00:00:00:20:23' };
  const chars = s => [...s].map(c => c.charCodeAt(0)), crlf = s => chars(s + '\r\n');
  const ipFields = p => { const l = p.layers.find(l => l.name === 'IPv4'); l.fields.forEach(f => { if (f.n === 'Source' || f.n === 'Destination') f.n += ' address'; }); return l; };
  const note = (p, name, text) => { const f = p.layers.flatMap(l => l.fields).find(x => x.n === name); f.note = text; };

  const WHY = { GET: 'Only a layer 7 balancer reads this line. It can send /api and /images to different servers.', Host: 'Which site the browser wants. One address can serve many names.', 'X-Forwarded-For': 'The client as the balancer saw it. Anyone can send this header, so the balancer has to replace what comes in from outside, and the server should believe it only from the balancer.', HTTP: 'The result. A check that doesn’t look at this number takes a 500 for a healthy answer.', 'Content-Length': 'How many bytes follow the empty line.', Connection: 'The sender will close the connection afterward.' };
  const LABEL = { GET: 'Request', HTTP: 'Status' };
  function http(p, lines, body) {
    p.layer('HTTP', lines[0], true);
    lines.forEach(l => { const k = l.match(/^[A-Za-z-]+/)[0]; p.f(LABEL[k] || k, LABEL[k] ? l : l.slice(k.length + 2), crlf(l), WHY[k] || 'One line of the message.'); });
    p.f('End of headers', 'empty line', [13, 10], 'Separates the headers from the content.');
    if (body) p.f('Content', body, chars(body), 'The page.');
  }
  const segment = (h, g) => W.pad(W.tcp(h, { sport: g.sport, dport: g.dport, name: g.dport === 80 ? 'HTTP' : '', seq: g.seq, ack: g.ack || 0, flags: g.flags.split(', '), win: g.flags === 'RST' ? 0 : 16384, mss: g.flags.includes('SYN') ? 1460 : undefined, open: !g.lines && !g.line }, p => {
    if (g.line) { p.layer('PROXY protocol, version 1', g.line, true); p.f('PROXY line', g.line, crlf(g.line), 'The word PROXY, the family, the client’s address, the address it called, and both ports, in plain text. Version 2 says the same in binary.'); }
    if (g.lines) http(p, g.lines, g.body);
  }));

  /* ---- Figure 1: an event of Loadbal.run, as seen on VLAN 20 ---- */
  function path(e, mode) {
    if (e.kind === 'arp') {
      const { op, from, to } = e.arp, ask = op === 1;
      const p = W.arp({ smac: MAC[from], dmac: ask ? 'ff:ff:ff:ff:ff:ff' : MAC[to], op, sip: ask ? M.IP[from] : M.IP.VIP, tmac: ask ? undefined : MAC[to], tip: ask ? M.IP.VIP : M.IP[to] });
      if (!ask) note(p, 'Sender MAC', from === 'LB' ? 'The balancer’s MAC address. With this entry, requests reach the balancer.' : 'A server’s own MAC address beside the virtual IP address. The cache has room for one entry, and the last answer stays.');
      return p.look(ask ? 'Target IP' : 'Sender MAC');
    }
    const g = e.seg, p = segment({ ...g, smac: MAC[g.smac], dmac: MAC[g.dmac] }, g); ipFields(p);
    if (g.src === M.IP.VIP) note(p, 'Source address', 'The virtual address. It is the one the client called, so the client accepts the answer.');
    else if (g.src === M.IP.S1) note(p, 'Source address', 'S1’s real address. If this packet reaches a client that called the virtual address, the client refuses it.');
    else if (g.src === M.IP.LB) note(p, 'Source address', 'The balancer’s own address. This is the client that S1 sees.');
    if (g.dst === M.IP.VIP) note(p, 'Destination address', g.dmac === 'S1' ? 'Still the virtual address. S1 accepts the packet only if it holds this address, too.' : 'The virtual address. DNS points to it, and it belongs to no server.');
    if (g.dst === M.IP.S1) note(p, 'Destination address', g.smac === 'LB' ? 'The balancer wrote S1’s real address here.' : 'S1’s real address, which the client has only just learned from the wrong answer.');
    return p.look(g.line ? 'PROXY line' : g.lines && e.way[0] === 'LB' && mode === 'l7' && g.dst === M.IP.S1 ? 'X-Forwarded-For' : e.way[0] === 'LB' && g.dst === M.IP.VIP ? 'Destination' : g.dst === M.IP.S1 || (g.dst === M.IP.VIP && g.dmac === 'LB') ? 'Destination address' : 'Source address');
  }

  /* ---- Figure 2: checks and requests between the balancer and a server ---- */
  const wire = (s, out, g, seq) => { const a = { smac: MAC.LB, dmac: MAC[s], src: H.IP.LB, dst: H.IP[s] }, h = out ? a : { smac: a.dmac, dmac: a.smac, src: a.dst, dst: a.src }; return segment(h, { sport: out ? seq : 80, dport: out ? 80 : seq, ...g }); };
  const fileOf = { page: '/health.html', deep: '/ready', home: '/', cart: '/cart' };
  /* what: 'ask' or 'answer'. port tells connections apart. */
  function talk(s, what, want, code, port) {
    const L = ['GET ' + fileOf[want] + ' HTTP/1.1', 'Host: ' + M.HOST], x = 100000 + port * 50;
    if (want === 'tcp' || code === 'L4CON' || code === 'L4TOUT' || code === 'refused' || code === 'hangs') {
      if (what === 'ask') return wire(s, true, { flags: 'SYN', seq: x }, port).look('Flags');
      if (code === 'L4CON' || code === 'refused') return wire(s, false, { flags: 'RST, ACK', seq: 0, ack: x + 1 }, port).look('Flags');
      const p = wire(s, false, { flags: 'SYN, ACK', seq: x + 20000, ack: x + 1 }, port); note(p, 'Flags', 'The operating system sends this as soon as a program listens on the port. The program itself doesn’t have to do anything, and may be stuck.'); return p.look('Flags');
    }
    if (what === 'ask') return wire(s, true, { flags: 'PSH, ACK', seq: x + 1, ack: x + 20001, lines: L }, port).look('Request');
    const bad = code === 'L7STS' || code === '500', body = bad ? 'error' : want === 'page' ? 'OK' : want === 'deep' ? 'ready' : 'Hello';
    return wire(s, false, { flags: 'PSH, ACK', seq: x + 20001, ack: x + 1 + M.size(L), lines: [bad ? 'HTTP/1.1 500 Internal Server Error' : 'HTTP/1.1 200 OK', 'Content-Length: ' + body.length], body }, port).look('Status');
  }

  /* ---- Figure 3: DNS, web and BGP messages ---- */
  const hw = { C: '02:00:00:00:50:07', N1: '02:00:00:00:53:53', N2: '02:00:00:00:53:54', E: '02:00:00:01:00:02', W: '02:00:00:02:00:02' }, GW = { C: '02:00:00:00:50:01', N1: '02:00:00:00:53:01', N2: '02:00:00:00:53:01', E: '02:00:00:01:00:01', W: '02:00:00:02:00:01' };
  const qname = s => [...s.split('.').flatMap(l => [l.length, ...chars(l)]), 0];
  function dns(e) {
    /* N1 and N2 share a subnet. C sits behind R1. */
    const { from, to, q, ip, ttl } = e, near = from !== 'C' && to !== 'C', gslb = from === 'N2' || to === 'N2', nth = (e.id || 1) + (ttl === 300 ? 16 : 0) + (ip === S.VIP.W ? 32 : 0), id = (gslb ? 0x2b00 : 0x1a00) + nth, port = (gslb ? 52000 : 51000) + nth;
    return W.udp({ smac: hw[from], dmac: near ? hw[to] : from === 'C' ? GW.C : hw.C, ...(from === 'C' || near ? {} : { smac: GW.C }), src: S.IP[from], dst: S.IP[to], ttl: from === 'C' || near ? 64 : 63 }, q ? { sport: port, dport: 53, name: 'DNS' } : { sport: 53, dport: port }, p => {
      p.layer('DNS', q ? `A for ${S.NAME}?` : `${S.NAME} is ${ip}`, true);
      p.f('Transaction ID', W.hex(id, 4), W.u16(id), 'Ties the answer to the question.');
      const fl = (q ? 0 : 0x8000) | (gslb ? (q ? 0 : 0x400) : q ? 0x100 : 0x180); p.f('Flags', q ? (gslb ? 'question' : 'question, recursion desired') : gslb ? 'answer, authoritative' : 'answer, from a resolver', W.u16(fl), q ? 'Asks one question.' : gslb ? 'This comes from the server that decides, not from a cache.' : 'No authoritative bit: this is a copy.');
      p.f('Counts', q ? '1 question' : '1 question, 1 answer', [0, 1, 0, q ? 0 : 1, 0, 0, 0, 0], 'Questions, answers, authority and additional records.');
      p.f('Question', S.NAME, qname(S.NAME), 'Each part of the name with its length in front.'); p.f('Question type', 'A, class IN', [0, 1, 0, 1], 'An IPv4 address.');
      if (!q) { p.f('Answer name', 'the same name', [0xc0, 12], 'A pointer to the question, to save space.'); p.f('Answer type', 'A, class IN', [0, 1, 0, 1], 'An IPv4 address.');
        p.f('Lifetime (TTL)', `${ttl} s`, W.u32(ttl), 'How long the copy may be used. Until then, a change at N2 reaches nobody who already has the answer.'); p.f('Length', 4, [0, 4], 'Four bytes of address.'); p.f('Address', ip, W.ip(ip), 'The site that this client will use. N2 can choose it by health, by load or by where the resolver is.'); }
    }).look(q ? 'Question' : 'Address');
  }
  function web(e) {
    const { to, vip, what, port } = e, out = ['syn', 'get', 'get2'].includes(what), C = { src: S.IP.C, dst: vip, sport: port, dport: 80, smac: hw.C, dmac: GW.C }, R = { src: vip, dst: S.IP.C, sport: 80, dport: port, smac: GW.C, dmac: hw.C, ttl: 61 };
    const L = ['GET / HTTP/1.1', 'Host: ' + S.NAME], len = M.size(L), x = port * 10, body = 'Served by ' + to, ans = ['HTTP/1.1 200 OK', 'Content-Length: ' + body.length], al = M.size(ans) + body.length, P = 'PSH, ACK';
    const g = { syn: { flags: 'SYN', seq: x }, rst: { flags: 'RST, ACK', seq: 0, ack: x + 1 }, get: { flags: P, seq: x + 1, ack: 9001, lines: L }, ok: { flags: P, seq: 9001, ack: x + 1 + len, lines: ans, body }, get2: { flags: P, seq: x + 1 + len, ack: 9001 + al, lines: L }, ok2: { flags: P, seq: 9001 + al, ack: x + 1 + 2 * len, lines: ans, body }, rst2: { flags: 'RST', seq: 9001 + al } }[what];
    const p = segment(out ? C : R, { ...(out ? C : R), ...g }); ipFields(p);
    if (vip === S.VIP.any) note(p, out ? 'Destination address' : 'Source address', 'The anycast address. Both sites have it, so the packet doesn’t show which one it will reach or came from.');
    return p.look(what.startsWith('rst') ? 'Flags' : out ? 'Destination address' : 'Content');
  }
  function bgp(e) {
    const { from, to, m } = e, ends = { E: [S.IP.E, S.IP.RE, hw.E, GW.E], RE: [S.IP.REr, S.IP.R1e, '02:00:00:00:12:02', '02:00:00:00:12:01'] }[from], pre = S.VIP.any + '/32';
    const p = B.send({ src: ends[0], dst: ends[1], smac: ends[2], dmac: ends[3], ttl: 1 }, { sport: from === 'E' ? 45001 : 45002, seq: m.gone ? 20200 : 20000, ack: 30000 }, p => B.update(p, m.gone ? { withdrawn: [pre] } : { attrs: [B.A.origin('igp'), B.A.asPath(m.path.map(x => S.AS[x])), B.A.nextHop(ends[0])], routes: [pre] }));
    return p.look(p.layers.flatMap(l => l.fields).find(f => String(f.v).includes(pre)).n);
  }
  function check(e) { return segment({ smac: hw.N2, dmac: GW.N2, src: S.IP.N2, dst: S.VIP.E }, { sport: 46003, dport: 80, flags: 'SYN', seq: 46000 }).look('Flags'); }
  const site = e => ({ dns, web, bgp, check })[e.kind](e);
  const api = { path, talk, site, MAC };
  if (node) module.exports = api; else root.LoadbalPackets = api;
})(typeof self !== 'undefined' ? self : this);
