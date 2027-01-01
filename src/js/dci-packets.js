/* Bytes for the chapter on two data centers: ARP and pings inside VXLAN, EVPN routes of types 2, 3, 4 and 5, plain BGP routes, and TCP. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, B = node ? require('./bgp-wire.js') : root.BgpWire, E = node ? require('./evpn-packets.js') : root.EvpnPackets, D = node ? require('./dci.js') : root.Dci, A = B.A, { u16, ip } = W;
  const hash = s => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261), port = s => 20000 + (hash(s) >>> 7) % 28000, eph = s => 49152 + (hash(s) >>> 9) % 16384;
  const NO = { L1: 0x11, L2: 0x12, A1: 0xa1, A2: 0xa2, B1: 0xb1, B2: 0xb2, DA: 0xda, DB: 0xdb, GA: 0x6a, GB: 0x6b, W: 0x77, U: 0x75 }, mac = (x, y) => `02:00:00:03:${NO[x].toString(16)}:${NO[y].toString(16)}`;
  const field = (p, layer, n) => p.layers.find(l => l.name === layer)?.fields.find(f => f.n === n), last = (p, n) => p.layers[p.layers.length - 1].fields.find(f => f.n === n);
  const outer = (from, to, src, dst, ttl, vni, inner, flow, note, vniNote) => { const p = E.vxlan({ smac: mac(from, to), dmac: mac(to, from), src, dst, ttl, dstNote: note }, { vni, port: eph(flow), vniNote }, inner); field(p, 'IPv4', 'Destination').n = 'Tunnel destination'; return p.look('Tunnel destination'); };

  /* ---- Figure 1 ---- */
  function storm(l) {
    const { arp, gw, vx, tag } = l.pk, ask = arp === 1, tip = gw ? '10.1.10.1' : D.R.ip, p = W.arp(ask ? { smac: D.H.mac, dmac: 'ff:ff:ff:ff:ff:ff', op: 1, sip: D.H.ip, tip, tag: tag && !vx ? 10 : undefined } : { smac: D.R.mac, dmac: D.H.mac, op: 2, sip: D.R.ip, tmac: D.H.mac, tip: D.H.ip, tag: tag && !vx ? 10 : undefined });
    if (ask) field(p, 'Ethernet II', 'Destination').note = 'Broadcast. Every switch with this VLAN copies it to all other ports. Nothing in the frame counts how often that has happened.';
    if (!vx) return p.look(ask ? 'Destination' : 'Sender MAC');
    return outer(l.from, l.to, D.VIP[l.from[1]], D.VIP[l.to[1]], 255, D.VNI, p, 'arp' + arp, 'The border gateway of the other site. Routers in between see an ordinary packet for this address.');
  }

  /* ---- BGP ---- One session per pair, and its numbers count what the run has sent so far. */
  const sessions = (list, i, body, addr, scope) => {
    const m = list[i], size = x => { const p = new W.Packet(); body(p, x); return p.bytes.length; }, sum = (a, b) => 121 + list.slice(0, i).filter(x => x.from === a && x.to === b).reduce((n, x) => n + size(x), 0), [one] = [m.from, m.to].sort(), c = port(scope + [m.from, m.to].sort().join());
    return B.send({ smac: mac(m.from, m.to), dmac: mac(m.to, m.from), ...addr(m) }, { ...(m.from === one ? { sport: c } : { dport: c }), seq: sum(m.from, m.to), ack: sum(m.to, m.from) }, p => body(p, m));
  };
  const messages = m => m.steps.flatMap((x, i) => x.legs.map((l, j) => ({ l, key: `${i}.${j}` })).filter(o => o.l.pk.bgp).sort((a, b) => a.l.k - b.l.k)).map(o => ({ key: o.key, from: o.l.from, to: o.l.to, r: o.l.pk.bgp }));

  /* A type 4 route names the segment that the gateways of one site share. bgp-wire.js has the other types. */
  const esi = id => [3, 0, 0, 0, 0, 0, id, 0, 0, 1];
  const attr = (type, flags, name, kind, note, body) => Object.assign(p => { const q = new W.Packet(); q.layer(''); body(q); const n = q.bytes.length; p.f(name, `${kind}, ${n} bytes`, [flags, type, n], `Attribute type ${type}. ${note}`); body(p); }, { type });
  const four = r => [attr(14, 0x80, 'MP_REACH_NLRI', 'optional, stays with this neighbor', 'An EVPN route and its next hop.', p => {
    const at = D.VTEP[r.by], rd = `${D.ID[r.by]}:1`; p.f('Address family', 'L2VPN EVPN', [0, 25, 70], 'What kind of routes follow.'); p.f('Next hop', at, [4, ...ip(at)], 'Its length, then the gateway’s own tunnel address. Broadcasts use the gateways’ own addresses, not the shared one.'); p.f('Reserved', 0, [0], 'Always zero.');
    p.f('Route type', '4, Ethernet segment', [4], 'I am one of the gateways of this site. The others use it to elect a forwarder.'); p.f('Length', 23, [23], 'Bytes in this route.'); p.f('Route distinguisher', rd, B.rdBytes(rd), 'Keeps the routes of two gateways apart in BGP.');
    p.f('Ethernet segment identifier', `site ID ${r.id} inside`, esi(r.id), 'Built from the site ID, so all gateways of one site have the same value and every other site has a different one. Each vendor builds it in its own way.');
    p.f('Address length', '32 bits', [32], 'The length of the next field.'); p.f('Originating router', at, ip(at), 'The gateways sort these addresses. The VNI modulo their number picks the forwarder.'); }),
  attr(16, 0xc0, 'EXTENDED COMMUNITIES', 'optional, passed on', 'Eight bytes each: a type and a value.', p => p.f('ES-Import target', `00:00:00:00:00:0${r.id}`, [6, 2, 0, 0, 0, 0, 0, r.id], 'Taken from the segment identifier. A gateway with another site ID ignores this route.'))];
  function routeBody(p, m) {
    const r = m.r, refl = r.by !== m.from ? [A.originator(D.ID[r.by]), A.clusterList([D.ID[m.from]])] : [], ebgp = D.SITE(m.from) !== D.SITE(m.to), base = [A.origin('igp'), A.asPath(r.path || []), ...(ebgp ? [] : [A.localPref(100)]), ...refl];
    if (r.type === 4) return B.update(p, { summary: `type 4, ${r.by} has site ID ${r.id}`, attrs: [...base, ...four(r)] });
    const ext = [{ rt: r.rt }, { encap: 'VXLAN' }, ...(r.type === 5 ? [{ rmac: D.RMAC[r.nh === D.VTEP.L1 ? 'L1' : r.nh === D.VIP.A ? 'A1' : 'B1'] }] : [])], net = r.net || '10.1.10.0/24';
    const one = r.type === 5 ? { type: 5, rd: r.rd, prefix: net, vni: D.L3VNI } : r.type === 3 ? { type: 3, rd: r.rd, ip: r.nh } : { type: 2, rd: r.rd, mac: D.H.mac, ip: D.H.ip, vni: D.VNI };
    return B.update(p, { summary: r.type === 5 ? `type 5, ${net} is behind ${r.nh}` : r.type === 3 ? `type 3, send broadcasts to ${r.nh}` : `type 2, ${D.H.ip} is behind ${r.nh}`, attrs: [...base, A.extCommunities(ext), ...(r.type === 3 ? [A.pmsi({ vni: D.VNI, ip: r.nh })] : []), A.reach('evpn', r.nh, [one])] });
  }
  function evpn(list, i, scope) {
    const m = list[i], p = sessions(list, i, routeBody, x => ({ src: D.ID[x.from], dst: D.ID[x.to], ttl: D.SITE(x.from) === D.SITE(x.to) ? 255 : 3 }), scope), nh = last(p, 'Next hop'), rt = last(p, 'Route target');
    if (m.r.type !== 4) nh.note = m.r.nh === D.VTEP.L1 ? 'L1 itself. Whoever uses this route builds a tunnel straight to L1, so it needs a route to this address.' : `The address that both gateways of site ${m.r.nh === D.VIP.A ? 'A' : 'B'} share. If one of them fails, the other still answers to it.`;
    if (rt) rt.note = m.r.rt.startsWith('65000:') ? 'Agreed on by both sites. A receiver that doesn’t import exactly this value has the route and ignores it.' : 'Used only inside one site. The border gateway swaps it, so sites can number their targets as they like.';
    return p.look(m.r.type === 4 ? 'Ethernet segment identifier' : 'Next hop');
  }
  /* ---- Figure 2, data ---- */
  const host = x => (x === 'H' ? D.H : D.R);
  function gate(l, s) {
    const { ask, ping, reply, out, ttl = 64, rmac, first = true, done } = l.pk, l3 = s.design === 'l3', far = l3 ? D.R2 : D.R, src = reply ? D.H : far, dst = reply ? far : D.H; let inner;
    if (ask) inner = W.arp({ smac: far.mac, dmac: 'ff:ff:ff:ff:ff:ff', op: 1, sip: far.ip, tip: l3 ? '10.2.10.1' : D.H.ip });
    else inner = E.ping({ smac: l3 ? (rmac ? D.RMAC[l.from] : done ? D.GWMAC : src.mac) : src.mac, dmac: rmac || (l3 && !done ? D.GWMAC : dst.mac), src: src.ip, dst: dst.ip, ttl, reply });
    if (rmac) field(inner, 'Ethernet II', 'Destination').note = `The router MAC address of ${l.to}. It says “route this again”. The sender learned it from the type 5 route.`;
    else if (ping) field(inner, 'Ethernet II', 'Destination').note = l3 && !done ? 'The gateway’s MAC address, because the other host is in another subnet.' : 'The other host itself. This frame is bridged all the way, across both sites.';
    if (!out) return inner.look(ask ? 'Destination' : ping && l3 ? 'Time to live' : 'Destination');
    const shared = Object.values(D.VIP).includes(out[1]), n = Object.keys(D.VTEP).find(x => D.VTEP[x] === out[1]);
    return outer(l.from, l.to, out[0], out[1], first ? 255 : l.from === (reply ? 'B1' : 'A1') ? 253 : 254, l3 ? D.L3VNI : D.VNI, inner, `${ask ? 'ask' + (l.pk.n || 0) : 'ping' + (reply ? 1 : 0)}`, shared ? 'The address that both border gateways of a site share. Either of them can take this packet.' : `The tunnel address of ${n}.`, l3 ? 'The VNI of the VRF. It tells the receiver in which routing table to look up the inner packet.' : undefined);
  }

  /* ---- Figure 3 ---- */
  const LINKS = { 'GA.W': ['192.0.2.1', '192.0.2.0'], 'GB.W': ['192.0.2.3', '192.0.2.2'] }, WAN = 65000, asOf = g => (g === 'GA' ? 65001 : 65002), U = { ip: '10.9.0.7', mac: '02:00:00:00:0c:0c' }, BOX = { V: '02:00:00:00:0d:01', S: '02:00:00:00:0d:02', C: '02:00:00:00:0d:03' };
  const plain = (list, i, scope) => { const p = sessions(list, i, (p, m) => B.update(p, { attrs: [A.origin('igp'), A.asPath(Array(m.r.long ? 4 : 1).fill(asOf(m.r.by))), A.nextHop(LINKS[m.from + '.W'][0])], routes: m.r.nets }), m => ({ src: LINKS[m.from + '.W'][0], dst: LINKS[m.from + '.W'][1], ttl: 1 }), scope);
    last(p, 'Sequence').note = list[i].r.long ? 'GB put its own number in four times. That makes the path longer, and W prefers the shorter one.' : 'The AS of the site. Both sites have a path of the same length unless one of them makes its own longer.';
    last(p, 'Route').note = 'The whole subnet. GB and GA both say it, and neither says which half of the machines it can really reach.'; return p.look(list[i].r.long ? 'Sequence' : 'Route'); };
  function web(l) {
    const { flow, dst, vx, reply } = l.pk, box = dst === D.C ? 'C' : reply ? (l.from === 'S' ? 'S' : 'V') : l.to === 'S' ? 'S' : 'V', gate = x => /^G|^W/.test(x), R = reply ? { src: dst, dst: U.ip } : { src: U.ip, dst };
    const m = (x, y) => (x === 'U' ? U.mac : BOX[x] ? BOX[x] : BOX[y] ? D.GWMAC : mac(x, y)), ttl = reply ? { V: 64, S: 64, C: 64, W: 62 }[l.from] || 63 : { U: 64, W: 63 }[l.from] || 62;
    const seg = reply ? { sport: 443, dport: 50001 + flow, flags: ['SYN', 'ACK'], mss: 1460, seq: 7000, ack: 1001 } : { sport: 50001 + flow, dport: 443, name: 'HTTPS', flags: ['SYN'], mss: 1460, seq: 1000 };
    const inner = W.tcp({ smac: vx ? D.GWMAC : m(l.from, l.to), dmac: vx ? BOX[dst === D.C ? 'C' : box] : m(l.to, l.from), ...R, ttl }, { ...seg, open: true });
    if (!vx) return W.pad(inner).look('Destination');
    return outer(l.from, l.to, D.VIP[l.from[1]], D.VIP[l.to[1]], 255, D.VNI, inner, 'web' + flow + dst, 'The gateway of the other site. The packet came into the wrong site and takes the detour.');
  }
  const api = { storm, messages, evpn, gate, plain, web, esi };
  if (node) module.exports = api; else root.DciPackets = api;
})(typeof self !== 'undefined' ? self : this);
