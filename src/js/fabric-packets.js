/* Bytes for the fabric figures: hashed flows, the underlay's BGP messages, EVPN routes of types 1, 2 and 4, LACP and VXLAN. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, B = node ? require('./bgp-wire.js') : root.BgpWire, L = node ? require('./etherchannel-packets.js') : root.LagPackets;
  const V = node ? require('./evpn-packets.js') : root.EvpnPackets, F = node ? require('./fabric.js') : root.Fabric, S = node ? require('./fabric-esi.js') : root.FabricEsi, A = B.A, { u16, u24, u32, ip } = W;
  const id = { L1: 0x11, L2: 0x12, L3: 0x13, L4: 0x14, S1: 0x51, S2: 0x52, S3: 0x53, S4: 0x54 }, mac = (x, y) => `02:00:00:01:${id[x].toString(16)}:${id[y].toString(16)}`;
  const hash = s => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261), port = s => 20000 + (hash(s) >>> 7) % 28000;
  const field = (p, layer, n) => p.layers.find(l => l.name === layer)?.fields.find(f => f.n === n);

  /* Figure 1: a flow on its way from L1 to the spine it was hashed to. */
  function flow(f) {
    const p = W.pad(W.tcp({ smac: mac('L1', f.via || 'S1'), dmac: mac(f.via || 'S1', 'L1'), src: f.src, dst: f.dst, ttl: 63 }, { sport: f.sport, dport: f.dport, name: 'HTTPS', ack: 1, open: true }));
    field(p, 'TCP', 'Source port').note = 'Two connections between the same servers differ only here. With it in the hash, they can take different spines.';
    field(p, 'Ethernet II', 'Destination').note = `${f.via || 'S1'}’s port. L1 has equal routes and writes the address of the one that the hash picked.`; return p.look('Source port');
  }
  /* One eBGP message on the link between a leaf and a spine. Each session counts its own bytes. */
  function bgp(list, i, body, scope, focus) {
    const m = list[i], size = x => { const p = new W.Packet(); body(p, x); return p.bytes.length; }, sum = (a, b) => 121 + list.slice(0, i).filter(x => x.from === a && x.to === b).reduce((n, x) => n + size(x), 0), leaf = m.from[0] === 'L' ? m.from : m.to, c = port(scope + [m.from, m.to].sort().join());
    return B.send({ smac: mac(m.from, m.to), dmac: mac(m.to, m.from), src: F.IP(m.from, m.to), dst: F.IP(m.to, m.from), ttl: 1 }, { ...(m.from === leaf ? { sport: c } : { dport: c }), seq: sum(m.from, m.to), ack: sum(m.to, m.from) }, p => body(p, m)).look(focus(m));
  }
  /* m: { from, to, net } where net is the leaf whose subnet is gone. */
  const gone = (list, i, scope) => bgp(list, i, (p, m) => B.update(p, { withdrawn: [F.NET(m.net)] }), scope, () => 'Withdrawn');
  /* Figure 2. m: { from, to, path } with path null for a withdrawal. */
  const LOOP = '10.255.0.3/32';
  const plan = (list, i, scope) => { const p = bgp(list, i, (p, m) => (m.path ? B.update(p, { attrs: [A.origin('igp'), A.asPath(m.path), A.nextHop(F.IP(m.from, m.to))], routes: [LOOP] }) : B.update(p, { withdrawn: [LOOP] })), scope, m => (m.path ? 'Sequence' : 'Withdrawn')), m = list[i];
    if (m.path) field(p, 'BGP UPDATE', 'Sequence').note = m.refused ? `${m.to} finds its own number in here and throws the route away. That is BGP’s whole protection against loops.` : 'The nearest AS comes first. The receiver looks for its own number, then counts the length.'; return p; };

  /* ---- EVPN types 1 and 4. bgp-wire.js has types 2, 3 and 5. ---- */
  const esi = s => s.replace(/:/g, '').match(/../g).map(x => parseInt(x, 16)), LAB = 'A number that is the same on every leaf with a cable to this server. It names the bundle, not the leaf.';
  const attr = (type, flags, name, kind, note, body) => Object.assign(p => { const q = new W.Packet(); q.layer(''); body(q); const n = q.bytes.length; p.f(name, `${kind}, ${n} bytes`, [flags, type, n], `Attribute type ${type}. ${note}`); body(p); }, { type });
  function route(p, r) {
    const rd = `${F.LO(r.from)}:${r.type === 1 && r.per === 'evi' ? 10 : 1}`, es = r.type === 1 && r.per === 'es';
    p.f('Route type', r.type === 4 ? '4, Ethernet segment' : '1, Ethernet auto-discovery', [r.type], r.type === 4 ? 'I have a cable to this segment. Only leaves of the same segment need it, to find each other and elect a forwarder.' : es ? 'My cable to this segment is up. Without this route, nobody may send me frames for it.' : 'I can deliver this VNI to the segment, even for a MAC address that I haven’t announced.');
    p.f('Length', r.type === 4 ? 23 : 25, [r.type === 4 ? 23 : 25], 'Bytes in this route.'); p.f('Route distinguisher', rd, B.rdBytes(rd), 'Keeps the routes of two leaves apart in BGP.');
    p.f('Ethernet segment identifier', r.esi, esi(r.esi), LAB);
    if (r.type === 4) { p.f('Address length', '32 bits', [32], 'The length of the next field.'); p.f('Originating router', S.VTEP[r.from], ip(S.VTEP[r.from]), 'The leaves sort these addresses. The position in that list decides who forwards broadcasts for which VLAN.'); }
    else { p.f('Ethernet tag', es ? '0xffffffff, whole segment' : 0, u32(es ? 0xffffffff : 0), es ? 'All ones: this route speaks for the whole segment and not for one VLAN. Withdrawing it takes back every MAC address behind the segment.' : 'Zero with one VLAN per instance. This route is for that VLAN.');
      p.f('Label or VNI', es ? 0 : S.VNI, u24(es ? 0 : S.VNI), es ? 'Must be zero in the route for the whole segment.' : 'The VNI to use toward this leaf.'); }
  }
  const reach = r => attr(14, 0x80, 'MP_REACH_NLRI', 'optional, stays with this neighbor', 'An EVPN route and its next hop.', p => { p.f('Address family', 'L2VPN EVPN', [0, 25, 70], 'What kind of routes follow.'); p.f('Next hop', S.VTEP[r.from], [4, ...ip(S.VTEP[r.from])], 'Its length, then the tunnel address of the leaf. The spine must pass it on unchanged.'); p.f('Reserved', 0, [0], 'Always zero.'); route(p, r); });
  const unreach = r => attr(15, 0x80, 'MP_UNREACH_NLRI', 'optional, stays with this neighbor', 'EVPN routes that are gone.', p => { p.f('Address family', 'L2VPN EVPN', [0, 25, 70], 'What kind of routes follow.'); route(p, r); });
  const RT = '65000:10010', ext = r => attr(16, 0xc0, 'EXTENDED COMMUNITIES', 'optional, passed on', 'Eight bytes each: a type and a value.', p => {
    if (r.type === 4) { const m = esi(r.esi).slice(1, 7); p.f('ES-Import target', m.map(x => x.toString(16).padStart(2, '0')).join(':'), [6, 2, ...m], 'Six bytes of the segment identifier. Leaves with the same value import the route, and the others ignore it. A typo in the last three bytes isn’t visible here.'); return; }
    p.f('Route target', RT, [0, 2, ...u16(65000), ...u32(10010)], 'The same target as for the MAC routes, so every leaf with this VNI imports it.');
    if (r.per === 'es') p.f('ESI label', 'all links active, label 0', [6, 1, 0, 0, 0, 0, 0, 0], 'The last bit of the flags would say that only one leaf is active at a time. MPLS uses the label to recognize frames from the same segment. VXLAN has no room for it and looks at the tunnel’s source address.');
    p.f('Encapsulation', 'VXLAN', [3, 0x0c, 0, 0, 0, 0, 0, 8], 'How to wrap traffic for this route.'); });
  const HOST = { H: { ip: '10.1.10.11', mac: '02:00:00:00:0a:0a' }, R: { ip: '10.1.10.13', mac: '02:00:00:00:0c:0c' } };
  const path = m => (m.from[0] === 'S' ? [65100, 65000 + F.LEAVES.indexOf(m.b.from) + 1] : [65000 + F.LEAVES.indexOf(m.b.from) + 1]);
  function routeBody(p, m) {
    const r = m.b, what = { 4: `type 4, ${r.from} has a cable to …${r.esi?.slice(-4)}`, 1: `type 1, ${r.per === 'es' ? 'the cable is up' : `VNI ${S.VNI} can be reached`}`, 2: `type 2, ${HOST.H.mac}` }[r.type];
    if (r.under) return B.update(p, { withdrawn: [`${S.VTEP[r.under]}/32`] });
    if (r.gone) return B.update(p, { attrs: [unreach(r)], summary: `withdraws type ${r.type} of ${r.from}` });
    const at = [A.origin('igp'), A.asPath(path(m))];
    if (r.type === 2) { B.update(p, { summary: what, attrs: [...at, A.extCommunities([{ rt: RT }, { encap: 'VXLAN' }, ...(r.seq ? [{ mobility: r.seq }] : [])]), A.reach('evpn', S.VTEP[r.from], [{ type: 2, rd: `${F.LO(r.from)}:10`, esi: esi(r.esi), mac: HOST.H.mac, ip: HOST.H.ip, vni: S.VNI }])] }); const f = p.layers[p.layers.length - 1].fields.find(x => x.n === 'Ethernet segment identifier'); f.v = r.esi; f.note = LAB + ' A leaf with a type 1 route for the same number can be used for this MAC address as well.'; return p; }
    return B.update(p, { summary: what, attrs: [...at, ext(r), reach(r)] });
  }
  /* Every BGP message of one run of figure 3, in order. */
  const messages = m => m.steps.flatMap((x, i) => x.legs.map((l, j) => ({ l, key: `${i}.${j}` })).filter(o => o.l.pk.bgp || o.l.pk.under).sort((a, b) => a.l.k - b.l.k)).map(o => ({ key: o.key, from: o.l.from, to: o.l.to, b: o.l.pk.bgp || { under: o.l.pk.under } }));
  const evpn = (list, i, scope) => bgp(list, i, routeBody, scope, m => (m.b.under ? 'Withdrawn' : m.b.seq ? 'MAC mobility' : m.b.type === 1 ? 'Ethernet tag' : 'Ethernet segment identifier'));

  const lacp = l => L.lacpdu({ smac: l === 'L1' ? '02:00:00:00:1e:01' : '02:00:00:00:1e:02', a: { sys: S.LID[l === 'L1' ? 'pair' : 'L2'], key: 10, port: l === 'L1' ? 1 : 2, bits: l === 'L1' ? 61 : 5 }, b: { sys: HOST.H.mac, key: 1, port: l === 'L1' ? 1 : 2, bits: l === 'L1' ? 61 : 5 }, look: 'Actor system ID' });
  /* A frame on a server's cable, or inside VXLAN when pk has the two leaves sl and dl. */
  function data(l) {
    const pk = l.pk, me = pk.arp; let inner;
    if (me) inner = W.arp({ smac: HOST[me].mac, dmac: 'ff:ff:ff:ff:ff:ff', op: 1, sip: HOST[me].ip, tip: HOST[me === 'H' ? 'R' : 'H'].ip });
    else { const up = l.from === 'H', a = HOST[up ? 'H' : 'R'], b = HOST[up ? 'R' : 'H']; inner = W.tcp({ smac: a.mac, dmac: b.mac, src: a.ip, dst: b.ip }, { ...(up ? { sport: 443, dport: 50000 + pk.flow } : { sport: 50000 + pk.flow, dport: 443, name: 'HTTPS' }), ack: 1, open: true }); if (!pk.sl) W.pad(inner); }
    if (!pk.sl) return inner.look(me ? 'Destination' : l.from === 'H' ? 'Destination port' : 'Source port');
    const p = V.vxlan({ smac: mac(l.from, l.to), dmac: mac(l.to, l.from), src: S.VTEP[pk.sl], dst: S.VTEP[pk.dl], ttl: l.from === pk.sl ? 255 : 254 }, { vni: S.VNI, port: 49152 + (hash(`${me || ''}${pk.flow || ''}${pk.sl}`) >>> 9) % 16384 }, inner);
    const src = field(p, 'IPv4', 'Source'); if (me === 'H') { src.note = 'The leaf that the frame came in on. Another leaf of the same segment sees this address and doesn’t deliver the frame to H. This is local bias.'; src.n = 'Tunnel source'; p.look('Tunnel source'); } return p;
  }
  const api = { flow, gone, plan, messages, evpn, lacp, data, HOST, esi };
  if (node) module.exports = api; else root.FabricPackets = api;
})(typeof self !== 'undefined' ? self : this);
