/* BGP messages, for every chapter that shows one. A segment can hold several messages.
   BgpWire.send(h, { sport, dport, seq, ack }, p => { BgpWire.open(p, …); BgpWire.keepalive(p); })
   BgpWire.update(p, { withdrawn: [prefix], attrs: [A.origin('igp'), A.asPath([65001]), …], routes: [prefix] }) with A = BgpWire.A
   AS numbers in paths take four bytes, as between any two routers that both sent the four-byte AS capability. */
(function (root) {
  const W = typeof module !== 'undefined' && module.exports ? require('./wire.js') : root.Wire;
  const { u16, u24, u32, ip, ip6bytes, mac } = W;
  const cut = s => { const [a, n] = s.split('/'); return [a, +n]; };
  const FAMILY = { ipv4: [1, 1, 'IPv4 unicast'], ipv6: [2, 1, 'IPv6 unicast'], labeled: [1, 4, 'IPv4 labeled unicast'], vpnv4: [1, 128, 'VPNv4'], vpnv6: [2, 128, 'VPNv6'], evpn: [25, 70, 'L2VPN EVPN'] };
  const NAME = { 1: 'OPEN', 2: 'UPDATE', 3: 'NOTIFICATION', 4: 'KEEPALIVE', 5: 'ROUTE-REFRESH' };
  const ERR = { 1: ['Message header error', { 1: 'connection not synchronized', 2: 'bad message length', 3: 'bad message type' }],
    2: ['OPEN message error', { 1: 'unsupported version', 2: 'bad peer AS', 3: 'bad BGP identifier', 4: 'unsupported optional parameter', 6: 'unacceptable hold time', 7: 'unsupported capability' }],
    3: ['UPDATE message error', { 1: 'malformed attribute list', 3: 'missing well-known attribute', 8: 'invalid NEXT_HOP', 11: 'malformed AS_PATH' }],
    4: ['Hold timer expired', {}], 5: ['Finite state machine error', {}],
    6: ['Cease', { 1: 'maximum number of prefixes reached', 2: 'administrative shutdown', 3: 'peer deconfigured', 4: 'administrative reset', 5: 'connection rejected', 6: 'other configuration change', 7: 'connection collision resolution' }] };

  const send = (h, seg, body) => W.tcp({ tos: 0xc0, tosName: 'CS6', ...h }, { sport: 179, dport: 179, name: seg.dport === 179 || seg.dport === undefined ? 'BGP' : '', flags: ['PSH', 'ACK'], ...seg }, body);
  function message(p, type, summary, body, open = true) {
    p.layer(`BGP ${NAME[type]}`, summary, open); const at = p.bytes.length;
    p.f('Marker', '16 bytes of ones', Array(16).fill(255), 'Marks the start of a message, because TCP is one long stream without borders. It carries no information today.');
    const len = p.f('Length', '', [0, 0], 'The whole message with this header, from 19 to 4096 bytes. It says where the next message starts.');
    p.f('Type', `${type}, ${NAME[type]}`, [type], 'One of five kinds of message.');
    body(p); const n = p.bytes.length - at; p.patch(len, n, u16(n)); return p;
  }
  /* caps: 'refresh', 'as4', a family name, or { gr: seconds }. as4 is on by default. */
  function open(p, { as, hold = 180, id, caps = ['ipv4', 'refresh', 'as4'] }) {
    return message(p, 1, `AS ${as}, identifier ${id}, hold time ${hold}`, p => {
      p.f('Version', 4, [4], 'BGP-4, in use since 1994.');
      p.f('My AS', as > 65535 ? '23456, a stand-in' : as, u16(as > 65535 ? 23456 : as), 'Must be the AS that the neighbor configured for this peer. A larger number doesn’t fit here, so 23456 stands in and the real one is in a capability.');
      p.f('Hold time', `${hold} seconds`, u16(hold), 'Without a KEEPALIVE or UPDATE for this long, the session is dropped. The lower of the two offers is used by both.');
      p.f('BGP identifier', id, ip(id), 'The router ID. It has to differ from the neighbor’s, and it breaks ties.');
      const total = p.f('Optional parameters length', '', [0], 'How many bytes of parameters follow.'), at = p.bytes.length;
      for (const c of caps) {
        const add = (code, name, value, note) => { p.f(`Capability: ${name}`, code, [2, 2 + value.length, code, value.length, ...value], note); };
        if (FAMILY[c]) add(1, FAMILY[c][2], [...u16(FAMILY[c][0]), 0, FAMILY[c][1]], 'A kind of route this router can exchange. Only the kinds that both sides list are used.');
        else if (c === 'refresh') add(2, 'route refresh', [], 'The neighbor may ask for all routes again, so a new inbound policy needs no reset.');
        else if (c === 'as4') add(65, `four-byte AS ${as}`, u32(as), 'The real AS number, however large.');
        else if (c.gr !== undefined) add(64, `graceful restart, ${c.gr} s`, u16(c.gr), 'Asks the neighbor to keep forwarding for this long while BGP restarts.');
        else throw new Error(`capability ${JSON.stringify(c)}`);
      }
      const n = p.bytes.length - at; p.patch(total, n, [n]);
    });
  }
  const keepalive = p => message(p, 4, 'the neighbor is alive', () => {}, false);
  const notification = (p, { code, sub = 0, data = [] }) => { const [name, subs] = ERR[code]; return message(p, 3, `${name}${subs[sub] ? `: ${subs[sub]}` : ''}`, p => {
    p.f('Error code', `${code}, ${name}`, [code], 'What went wrong. The sender closes the TCP connection right after this message.');
    p.f('Error subcode', subs[sub] ? `${sub}, ${subs[sub]}` : sub, [sub], 'The detail. Both routers log it, so it is the first thing to look for.');
    if (data.length) p.f('Data', data.map(x => W.hex(x, 2).slice(2)).join(' '), data, 'The part of the message that caused the error.');
  }); };
  const refresh = (p, { family = 'ipv4' } = {}) => { const [afi, safi, name] = FAMILY[family]; return message(p, 5, `send me ${name} again`, p => p.f('Address family', name, [...u16(afi), 0, safi], 'Which routes to send again.')); };

  /* A prefix is its length and only as many bytes as that needs. */
  const short = s => { const [a, n] = cut(s); return [n, ...(a.includes(':') ? ip6bytes(a) : ip(a)).slice(0, Math.ceil(n / 8))]; };
  const LEN = 'The prefix length in bits, then only as many bytes of the address as it needs.';
  /* Route distinguisher or target: '65000:10' or '10.0.0.1:10'. */
  const rdBytes = s => { const [a, n] = s.split(':'); return a.includes('.') ? [0, 1, ...ip(a), ...u16(+n)] : +a > 65535 ? [0, 2, ...u32(+a), ...u16(+n)] : [0, 0, ...u16(+a), ...u32(+n)]; };
  const label3 = (n, bottom = 1) => u24(n * 16 + bottom);
  const RD = 'Route distinguisher. It makes equal prefixes from different customers different in BGP. It doesn’t say who imports them.';
  const list = r => (typeof r === 'string' ? r : r.prefix || r.mac || r.ip || '');
  /* One route in MP_REACH_NLRI or MP_UNREACH_NLRI. withdrawn labels are 0x800000. */
  function route(p, family, r, gone) {
    if (family === 'ipv4' || family === 'ipv6') return p.f(gone ? 'Withdrawn' : 'Route', r, short(r), LEN);
    if (family === 'labeled' || family.startsWith('vpn')) {
      const [n, ...a] = short(r.prefix), vpn = family !== 'labeled';
      p.f('Length', `${n + 24 + (vpn ? 64 : 0)} bits`, [n + 24 + (vpn ? 64 : 0)], `Label${vpn ? ', route distinguisher' : ''} and prefix together.`);
      p.f('Label', gone ? 'withdrawn' : r.label, gone ? [0x80, 0, 0] : label3(r.label), gone ? 'A fixed value. The receiver doesn’t need the label to remove a route.' : 'The sender expects packets for this route with this label. The label means something only to that sender.');
      if (vpn) p.f('Route distinguisher', r.rd, rdBytes(r.rd), RD);
      return p.f('Prefix', r.prefix, a, 'The network itself, as short as its length allows.');
    }
    const t = r.type, NAMES = { 2: 'MAC/IP advertisement', 3: 'inclusive multicast', 5: 'IP prefix' }; if (!NAMES[t]) throw new Error(`EVPN type ${t}`);
    p.f('Route type', `${t}, ${NAMES[t]}`, [t], { 2: 'A host lives behind me: its MAC address and perhaps its IP address.', 3: 'Send me your broadcast, unknown and multicast frames for this segment.', 5: 'A routed prefix, not tied to one host.' }[t]);
    const len = p.f('Length', '', [0], 'Bytes in this route.'), at = p.bytes.length, vni = (name, n, note) => p.f(name, n, u24(n), note);
    p.f('Route distinguisher', r.rd, rdBytes(r.rd), RD);
    if (t !== 3) p.f('Ethernet segment identifier', r.esi ? '10 bytes' : '0, one uplink', r.esi || Array(10).fill(0), 'Not zero when a host or switch is connected to several leaves at once.');
    p.f('Ethernet tag', r.tag || 0, u32(r.tag || 0), 'Tells several broadcast domains in one instance apart. Zero in the usual design with one VLAN per instance.');
    if (t === 2) {
      p.f('MAC address length', '48 bits', [48], 'Always 48.'); p.f('MAC address', r.mac, mac(r.mac), 'The host. Switches install it with the next hop of this route as the tunnel’s end.');
      p.f('IP address length', r.ip ? `${r.ip.includes(':') ? 128 : 32} bits` : '0', [r.ip ? (r.ip.includes(':') ? 128 : 32) : 0], 'Zero if the leaf knows only the MAC address.');
      if (r.ip) p.f('IP address', r.ip, r.ip.includes(':') ? ip6bytes(r.ip) : ip(r.ip), 'Lets a leaf answer ARP for this host and route to it directly.');
      vni('Layer 2 VNI', r.vni, 'With VXLAN, the label field holds the VNI of the bridged segment.'); if (r.l3vni) vni('Layer 3 VNI', r.l3vni, 'The VNI of the VRF, for routed traffic.');
    } else if (t === 3) { p.f('Address length', '32 bits', [32], 'The length of the next field.'); p.f('Originating router', r.ip, ip(r.ip), 'The leaf that wants the copies.'); }
    else { const [a, n] = cut(r.prefix); p.f('Prefix length', n, [n], 'Of the network that follows.'); p.f('Prefix', r.prefix, ip(a), 'Always four bytes here, unlike in ordinary BGP routes.'); p.f('Gateway', r.gw || '0.0.0.0', ip(r.gw || '0.0.0.0'), 'Zero means: use the next hop of the route.'); vni('Layer 3 VNI', r.vni, 'The VNI of the VRF.'); }
    const n = p.bytes.length - at; p.patch(len, n, [n]);
  }

  /* Path attributes. Each is a function that appends itself. flags: 0x40 well-known, 0x80 optional, 0xc0 optional transitive. */
  const KIND = { 0x40: 'well-known', 0x80: 'optional, stays with this neighbor', 0xc0: 'optional, passed on' };
  const attr = (type, name, flags, note, body) => Object.assign(p => {
    const probe = new W.Packet(); probe.layer(''); body(probe); const n = probe.bytes.length, big = n > 255;
    p.f(name, `${KIND[flags]}, ${n} byte${n === 1 ? '' : 's'}`, [flags | (big ? 0x10 : 0), type, ...(big ? u16(n) : [n])], `Attribute type ${type}. ${note}`);
    body(p);
  }, { type });
  const WELL = { 'no-export': 0xffffff01, 'no-advertise': 0xffffff02, 'local-AS': 0xffffff03, blackhole: 0xffff029a, 'graceful-shutdown': 0xffff0000 };
  const EXT = {
    rt: v => ['Route target', v, (b => [b[1] === 0 ? 0 : b[1], 2, ...b.slice(2)])(rdBytes(v)), 'Every VRF that imports this value takes the route. This decides who gets it, not the route distinguisher.'],
    soo: v => ['Site of origin', v, (b => [b[1], 3, ...b.slice(2)])(rdBytes(v)), 'Marks the site that a route came from, so it isn’t sent back there.'],
    encap: v => ['Encapsulation', v, [3, 0x0c, 0, 0, 0, 0, 0, { VXLAN: 8, MPLS: 10 }[v]], 'How to wrap traffic for this route.'],
    rmac: v => ['Router’s MAC', v, [6, 3, ...mac(v)], 'The inner destination MAC for routed traffic to this leaf.'],
    mobility: v => ['MAC mobility', `sequence ${v}`, [6, 0, 0, 0, ...u32(v)], 'Goes up each time a host moves. The highest number wins.'] };
  const A = {
    origin: (v = 'igp') => attr(1, 'ORIGIN', 0x40, 'How the route got into BGP.', p => p.f('Origin', v, [{ igp: 0, egp: 1, incomplete: 2 }[v]], 'A network statement gives IGP, redistribution gives incomplete. IGP wins if everything before it ties.')),
    /* [65001, 65002] is a sequence. An inner array is a set: [65001, [65010, 65020]]. Empty inside the AS. */
    asPath: (path = []) => attr(2, 'AS_PATH', 0x40, 'Every AS on the way. Shorter wins, and a router that finds its own AS here refuses the route.', p => {
      const seq = path.filter(x => !Array.isArray(x)), part = (kind, name, xs) => p.f(name, xs.join(' '), [kind, xs.length, ...xs.flatMap(u32)], kind === 2 ? 'The nearest AS comes first.' : 'An unordered set from summarizing. It counts as one.');
      if (seq.length) part(2, 'Sequence', seq); path.filter(Array.isArray).forEach(x => part(1, 'Set', x));
    }),
    nextHop: v => attr(3, 'NEXT_HOP', 0x40, 'Where to send the traffic. It needs a route of its own.', p => p.f('Next hop', v, ip(v), 'Changed at the border between two ASs and, by default, not changed inside one.')),
    med: v => attr(4, 'MULTI_EXIT_DISC', 0x80, 'A hint to the neighboring AS about which entrance to use.', p => p.f('Metric', v, u32(v), 'Lower wins, normally only between routes from the same AS.')),
    localPref: v => attr(5, 'LOCAL_PREF', 0x40, 'Sent only inside the AS.', p => p.f('Local preference', v, u32(v), 'Higher wins. The default is 100.')),
    atomic: () => attr(6, 'ATOMIC_AGGREGATE', 0x40, 'This route is a summary, and some AS numbers may be missing from the path.', () => {}),
    aggregator: (as, id) => attr(7, 'AGGREGATOR', 0xc0, 'Who made the summary.', p => { p.f('AS', as, u32(as), 'The AS that summarized.'); p.f('Router', id, ip(id), 'The router that summarized.'); }),
    communities: vs => attr(8, 'COMMUNITIES', 0xc0, 'Labels for a policy to read. They do nothing by themselves, apart from a few well-known ones.', p => vs.forEach(v => p.f('Community', v, WELL[v] !== undefined ? u32(WELL[v]) : v.split(':').flatMap(x => u16(+x)), WELL[v] !== undefined ? 'A well-known community. Routers act on it without any policy.' : 'By custom the first half is an AS number, and the second half means whatever that AS says.'))),
    originator: v => attr(9, 'ORIGINATOR_ID', 0x80, 'Added by a route reflector.', p => p.f('Originator', v, ip(v), 'The router that brought the route into the AS. If it gets its own route back, it ignores it.')),
    clusterList: vs => attr(10, 'CLUSTER_LIST', 0x80, 'The reflectors this route has passed.', p => vs.forEach(v => p.f('Cluster', v, ip(v), 'A reflector that finds its own cluster here ignores the route.'))),
    extCommunities: vs => attr(16, 'EXTENDED COMMUNITIES', 0xc0, 'Eight bytes each: a type and a value.', p => vs.forEach(v => { const [k, x] = Object.entries(v)[0]; p.f(...EXT[k](x)); })),
    largeCommunities: vs => attr(32, 'LARGE_COMMUNITY', 0xc0, 'Three numbers of four bytes, so a four-byte AS fits.', p => vs.forEach(v => p.f('Large community', v, v.split(':').flatMap(x => u32(+x)), 'The first number is the AS that defines the other two.'))),
    pmsi: ({ vni, ip: at }) => attr(22, 'PMSI_TUNNEL', 0xc0, 'How to deliver frames for everybody.', p => { p.f('Flags', 0, [0], 'None set.'); p.f('Tunnel type', '6, ingress replication', [6], 'The sender makes one copy for each leaf.'); p.f('VNI', vni, u24(vni), 'The segment.'); p.f('Tunnel endpoint', at, ip(at), 'Where the copies go.'); }),
    reach: (family, nextHop, routes) => attr(14, 'MP_REACH_NLRI', 0x80, `Routes of another family: ${FAMILY[family][2]}. The next hop is in here, too.`, p => {
      const [afi, safi, name] = FAMILY[family], nh = nextHop.includes(':') ? ip6bytes(nextHop) : ip(nextHop), full = family.startsWith('vpn') ? [...Array(8).fill(0), ...nh] : nh;
      p.f('Address family', name, [...u16(afi), safi], 'What kind of routes follow.');
      p.f('Next hop', nextHop, [full.length, ...full], family.startsWith('vpn') ? 'Its length, eight zero bytes in place of a route distinguisher, then the address of the provider edge router.' : 'Its length, then the address.');
      p.f('Reserved', 0, [0], 'Always zero.'); routes.forEach(r => route(p, family, r, false));
    }),
    unreach: (family, routes) => attr(15, 'MP_UNREACH_NLRI', 0x80, `${FAMILY[family][2]} routes that are gone.`, p => { const [afi, safi, name] = FAMILY[family]; p.f('Address family', name, [...u16(afi), safi], 'What kind of routes follow.'); routes.forEach(r => route(p, family, r, true)); }) };

  function update(p, { withdrawn = [], attrs = [], routes = [], summary }) {
    return message(p, 2, summary || [withdrawn.length && `withdraws ${withdrawn.join(', ')}`, routes.length && `announces ${routes.join(', ')}`].filter(Boolean).join(', ') || (attrs.length ? 'routes of another family' : 'end of table'), p => {
      const block = (name, note, body) => { const len = p.f(name, '', [0, 0], note), at = p.bytes.length; body(); const n = p.bytes.length - at; p.patch(len, n, u16(n)); };
      block('Withdrawn routes length', 'Bytes of IPv4 prefixes that are gone. Often zero.', () => withdrawn.forEach(r => p.f('Withdrawn', r, short(r), LEN)));
      block('Path attributes length', 'Bytes of attributes. They apply to every route in this message.', () => [...attrs].sort((a, b) => a.type - b.type).forEach(a => a(p)));
      routes.forEach(r => p.f('Route', r, short(r), `${LEN} All routes in one UPDATE share the same attributes.`));
    });
  }
  const api = { send, open, keepalive, notification, refresh, update, A, FAMILY, rdBytes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BgpWire = api;
})(typeof self !== 'undefined' ? self : this);
