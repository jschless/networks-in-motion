/* Bytes for the EVPN figures: VXLAN around a whole Ethernet frame, and the BGP updates that carry routes of types 2 and 3. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, B = node ? require('./bgp-wire.js') : root.BgpWire, E = node ? require('./evpn.js') : root.Evpn, A = B.A;
  const { u16, u24 } = W, { LO, VTEP, HOST, AS, IRB, GW, L3VNI, RMAC } = E, KEEP = 64;
  const N = { L1: 0x11, L2: 0x12, L3: 0x13, S1: 0x51, S2: 0x52 }, mac = (x, y) => `02:00:00:01:${N[x].toString(16)}:${N[y].toString(16)}`;
  const hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const field = (p, layer, n) => p.layers.find(l => l.name === layer)?.fields.find(f => f.n === n);

  /* ---- VXLAN ---- */
  /* Appends a finished frame to p, with every layer marked as the inner one. */
  function graft(p, q) { for (const l of q.layers) { p.layer('Inner ' + l.name, l.sum, l.open || l.name === 'Ethernet II'); for (const f of l.fields) p.f(f.n, f.v, q.bytes.slice(f.o, f.o + f.l), f.note); } return p; }
  /* h: { smac, dmac, src, dst, ttl }. inner is a finished packet that starts with Ethernet. */
  function vxlan(h, { vni, port, vniNote }, inner) {
    const p = new W.Packet(); W.ether(p, h, 0x800, 'IPv4');
    W.inet(p, { dstNote: 'The tunnel address of the other leaf. This is all that the spines look at.', ...h }, 17, () => {
      p.layer('UDP', `port ${port} → 4789`, true); const at = p.bytes.length;
      p.f('Source port', port, u16(port), 'Not a program. The leaf computes it from the inner headers, so that spines spread different flows over different links and keep each flow together.');
      p.f('Destination port', '4789, VXLAN', u16(4789), 'The assigned port. Old Linux and Cisco setups used 8472, and the two don’t understand each other. An ACL between the leaves must permit this.');
      const len = p.f('Length', '', [0, 0], 'UDP header plus everything in it.'); p.f('Checksum', '0, not used', [0, 0], 'The standard recommends zero over IPv4, because a switch chip can’t sum up a whole frame. The inner packet has its own checksums.');
      p.layer('VXLAN', `VNI ${vni}`, true);
      p.f('Flags', '0x08, VNI is valid', [8], 'Only this one bit is defined in the original standard.'); p.f('Reserved', 0, [0, 0, 0], 'Always zero here.');
      p.f('VNI', vni, u24(vni), vniNote || 'The segment. 24 bits, so about 16 million of them, compared with 4,094 VLANs. The VLAN number itself isn’t sent.'); p.f('Reserved', 0, [0], 'Always zero.');
      graft(p, inner); const n = p.bytes.length - at; p.patch(len, n, u16(n));
    });
    field(p, 'IPv4', 'Flags and fragment offset').note = 'Don’t fragment. A leaf must not fragment VXLAN packets, so every link in the fabric needs room for 50 more bytes.';
    return p.look('VNI');
  }
  function ping({ smac, dmac, src, dst, ttl = 64, size = 60, reply }) {
    const p = new W.Packet(), n = size - 28; W.ether(p, { smac, dmac }, 0x800, 'IPv4');
    return W.ip4(p, { src, dst, ttl, proto: 1, df: true }, () => {
      p.layer('ICMP', `echo ${reply ? 'reply' : 'request'}, sequence 1`, true); const at = p.bytes.length;
      p.f('Type', reply ? '0, echo reply' : '8, echo request', [reply ? 0 : 8], 'A ping is type 8. The reply is type 0.'); p.f('Code', 0, [0], 'Not used for echo.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.');
      p.f('Identifier', 7, u16(7), 'Tells one ping process from another.'); p.f('Sequence number', 1, u16(1), 'Goes up by one per ping.');
      p.f('Data', `${n} bytes`, Array.from({ length: n }, (_, i) => (i + 8) & 255), n > KEEP ? 'Filler. Only the first bytes are shown here.' : 'Filler, sent back unchanged in the reply.');
      const c = W.sum16(p.bytes.slice(at)); p.patch(ck, W.hex(c, 4), u16(c));
    });
  }
  const cut = p => { const a = p.layers[p.layers.length - 1], f = a.fields[a.fields.length - 1]; if (f.n === 'Data' && f.l > KEEP) { p.wire = p.bytes.length; p.bytes.length -= f.l - KEEP; f.l = KEEP; } return p; };

  /* The frame that a host or a leaf puts in. pk comes from the model, H says which addresses the hosts have. */
  function frame(pk, H) {
    if (pk.kind === 'arp') {
      const gw = { ip: '10.1.20.1', mac: GW }, me = pk.h === 'GW' ? gw : H[pk.h], who = pk.who === 'GW' ? gw : H[pk.who];
      const p = W.arp({ smac: me.mac, dmac: pk.op === 1 ? 'ff:ff:ff:ff:ff:ff' : who.mac, op: pk.op, sip: me.ip, tmac: pk.op === 1 ? undefined : who.mac, tip: who.ip });
      if (pk.proxy) field(p, 'ARP', 'Sender MAC').note = `${pk.h} never sent this. The leaf wrote it, with the address from a type 2 route. The asker can’t tell the difference.`;
      return p;
    }
    const me = H[pk.h], to = H[pk.who || pk.to], p = ping({ smac: pk.smac || me.mac, dmac: pk.dmac || to.mac, src: me.ip, dst: to.ip, ttl: pk.ttl || 64, size: pk.size || 60, reply: pk.reply }), d = field(p, 'Ethernet II', 'Destination');
    const router = Object.keys(RMAC).find(l => RMAC[l] === pk.dmac);
    d.note = router ? `The router MAC of ${router}. It says “route this again”. ${router} announced it with its routes.` : pk.dmac === GW ? 'The gateway’s MAC address. It is the same on every leaf.' : 'The destination host itself. Whoever gets this frame only has to bridge it.';
    return p.look('Destination');
  }
  /* One leg of a data track: { from, to } on an access port, or a tunnel leg with the outer header's facts. */
  function data(leg, pk, H = HOST) {
    const inner = frame(pk, H); if (!leg.vx) return cut(inner);
    const out = leg.from === leg.sl;
    return cut(vxlan({ smac: mac(leg.from, leg.to), dmac: mac(leg.to, leg.from), src: VTEP[leg.sl], dst: VTEP[leg.dl], ttl: out ? 255 : 254 }, { vni: leg.vni, port: leg.port, vniNote: leg.vni === L3VNI ? 'The VNI of the VRF, not of a VLAN. It tells the receiving leaf in which routing table to look up the inner packet.' : undefined }, inner));
  }

  /* ---- BGP ---- m: { from, to, by, route: { type, from, host, vni, rt, l3, seq }, gone }. by is S1 when the reflector passes the route on. ---- */
  const TWO = { ...HOST, M: E.VM };
  function body(p, m) {
    const r = m.route, l = r.from, h = m.hosts?.[r.host] || TWO[r.host], rd = `${LO[l]}:${r.vni === 10020 && m.hosts ? 20 : 10}`, one = r.type === 3 ? { type: 3, rd, ip: VTEP[l] } : { type: 2, rd, mac: h.mac, ip: h.ip, vni: r.vni, ...(r.l3 ? { l3vni: L3VNI } : {}) };
    if (m.gone) return B.update(p, { attrs: [A.unreach('evpn', [one])], summary: `withdraws ${h.mac}` });
    const ext = [{ rt: r.rt || `${AS}:${r.vni}` }, ...(r.l3 ? [{ rt: `${AS}:${L3VNI}` }] : []), { encap: 'VXLAN' }, ...(r.l3 ? [{ rmac: RMAC[l] }] : []), ...(r.seq ? [{ mobility: r.seq }] : [])];
    return B.update(p, { summary: r.type === 3 ? `type 3, send broadcasts for VNI ${r.vni} to ${VTEP[l]}` : `type 2, ${h.ip} is behind ${VTEP[l]}`,
      attrs: [A.origin('incomplete'), A.asPath([]), A.localPref(100), ...(m.from === 'S1' ? [A.originator(LO[l]), A.clusterList([LO.S1])] : []), A.extCommunities(ext), ...(r.type === 3 ? [A.pmsi({ vni: r.vni, ip: VTEP[l] })] : []), A.reach('evpn', VTEP[l], [one])] });
  }
  const size = m => { const p = new W.Packet(); body(p, m); return p.bytes.length; };
  /* Message i of all the BGP messages of a figure. TCP numbers count what this session carried before. */
  function bgp(list, i, scope = '') {
    const m = list[i], sum = (a, b) => 121 + list.slice(0, i).filter(x => x.from === a && x.to === b).reduce((n, x) => n + size(x), 0), leaf = m.from === 'S1' ? m.to : m.from, port = 20000 + (hash(scope + leaf) % 29000);
    const p = B.send({ smac: mac(m.from, m.to), dmac: mac(m.to, m.from), src: LO[m.from], dst: LO[m.to], ttl: 255 }, { ...(m.from === 'S1' ? { sport: port } : { dport: port }), seq: sum(m.from, m.to), ack: sum(m.to, m.from) }, p => body(p, m));
    const nh = p.layers[p.layers.length - 1].fields.find(f => f.n === 'Next hop'); if (nh) nh.note = 'The tunnel address of the leaf that has the host. A reflector leaves it alone. In a fabric with eBGP, each spine must be told to leave it alone.';
    return p.look(m.route.seq ? 'MAC mobility' : m.route.type === 3 ? 'Tunnel endpoint' : m.gone ? 'MAC address' : 'Route target');
  }
  /* The route that a leaf in the second figure sends for its host, on its way through the reflector. */
  const irbRoute = (m, r) => ({ type: 2, from: r.from, host: r.host, vni: E.VNI[r.host], l3: m.l3[r.from] });
  /* All BGP messages of the second figure: the routes for A and, unless it is silent, B from before the ping, then what is sent on the way. */
  function routes(m) {
    const list = [], leg = (r, from, to) => list.push({ from, to, hosts: IRB, route: irbRoute(m, r) }), both = r => { leg(r, r.from, 'S1'); leg(r, 'S1', r.from === 'L1' ? 'L2' : 'L1'); };
    both({ from: 'L1', host: 'A' }); if (m.s.fault !== 'silent') both({ from: 'L2', host: 'B' });
    m.steps.forEach(s => s.tracks.filter(t => t.route).forEach(t => t.legs.filter(Boolean).forEach(l => leg(t.route, l.from, l.to)))); return list;
  }
  /* The third figure shows the copy that the reflector passes on. */
  const moved = e => ({ from: 'S1', to: e.to, gone: e.pkt.gone, route: { type: 2, host: 'M', vni: 10010, ...e.pkt.route } });
  const toVm = at => data({ from: 'L3', to: 'S2', vx: true, sl: 'L3', dl: at, vni: 10010, port: E.flow('pingCM') }, { kind: 'ping', h: 'C', who: 'M' }, { ...HOST, M: E.VM });
  const api = { routes, moved, toVm, vxlan, data, bgp, frame, ping };
  if (node) module.exports = api; else root.EvpnPackets = api;
})(typeof self !== 'undefined' ? self : this);
