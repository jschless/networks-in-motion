/* Turns the events of the three server networking models into frames. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, B = node ? require('./bgp-wire.js') : root.BgpWire, V = node ? require('./evpn-packets.js') : root.EvpnPackets;
  const H = node ? require('./hostnet.js') : root.Hostnet, S = node ? require('./hostnet-svc.js') : root.HostnetSvc, O = node ? require('./hostnet-pods.js') : root.HostnetPods;
  const chars = s => [...s].map(c => c.charCodeAt(0)), KEEP = 64;
  const name = p => { p.layers.filter(l => l.name.endsWith('IPv4')).forEach(l => l.fields.forEach(f => { if (f.n === 'Source' || f.n === 'Destination') f.n += ' address'; })); return p; };
  const note = (p, n, text, layer) => { const f = p.layers.filter(l => !layer || l.name === layer).flatMap(l => l.fields).find(x => x.n === n); if (f) f.note = text; return p; };
  const segment = (h, g) => W.pad(name(W.tcp(h, { sport: g.sport, dport: g.dport, name: g.dport === 80 ? 'HTTP' : '', seq: g.seq, ack: g.ack || 0, flags: g.flags.split(', '), win: g.flags.includes('RST') ? 0 : 16384, mss: g.flags.includes('SYN') ? g.mss || 1460 : undefined, open: true })));

  /* ---- Figure 1. Packets inside H1 are shown as on the bridge, the others as on the cable between H1 and R1, or on S's cable when they never get that far. ---- */
  const MAC = { C1: '02:00:ac:11:00:02', C2: '02:00:ac:11:00:03', BR: '02:00:ac:11:00:01', H1: '02:00:00:00:20:11', R1: '02:00:00:00:20:01', R1s: '02:00:00:00:50:01', S: '02:00:00:00:50:07' };
  function path(e) {
    if (e.kind === 'arp') return W.arp({ smac: MAC[e.arp.from], dmac: 'ff:ff:ff:ff:ff:ff', op: 1, sip: H.IP[e.arp.from], tip: e.arp.ip }).look('Target IP');
    const g = e.seg, a = e.way[0], z = e.way[e.way.length - 1], inside = e.way.includes('br0'), onS = a === 'S' && z === 'R1';
    const mac = x => (inside ? (x === 'H1' ? MAC.BR : MAC[x]) : x === 'H1' ? MAC.H1 : onS ? (x === 'S' ? MAC.S : MAC.R1s) : MAC.R1);
    const p = segment({ smac: mac(a), dmac: mac(z), src: g.src, dst: g.dst, ttl: a === 'S' && !onS ? 63 : g.ttl }, g);
    if (!inside && g.src === H.IP.H1) note(p, 'Source address', 'H1’s own address. The NAT rule wrote it here in place of C1’s.');
    if (!inside && g.src === H.IP.C1) note(p, 'Source address', 'A container’s address, out on the real network. No router knows the way back to it.');
    if (inside && g.src === H.IP.C1) note(p, 'Source address', 'C1’s own address. It means something only inside H1.');
    if (onS) note(p, 'Destination address', 'C1’s private address. R1 has no route for it. Nobody outside H1 could have one, because every server uses the same range inside.');
    if (!inside && g.dst === H.IP.H1) note(p, 'Destination address', g.dir === 'ask' ? 'H1’s address. Only the port says that a container is meant.' : 'H1’s address. H1 looks the connection up in its table to find out which container it belongs to.');
    return p.look(g.flags.includes('RST') ? 'Flags' : a === 'H1' && !inside ? 'Source address' : a === 'H1' || z === 'H1' || onS ? 'Destination address' : 'Source address');
  }

  /* ---- Figure 2. All packets between nodes are shown as on the rack's network, others as on the pod's interface. ---- */
  const NM = { C: '02:00:00:00:90:10', TOR: '02:00:00:00:10:01', N1: '02:00:00:00:10:11', N2: '02:00:00:00:10:12', P1: '02:00:0a:f4:01:05', P2: '02:00:0a:f4:01:06', P3: '02:00:0a:f4:02:07', B1: '02:00:0a:f4:01:01', B2: '02:00:0a:f4:02:01' };
  function svc(e, key = 0) {
    if (e.kind === 'bgp') {
      const { from } = e.moves[key], n = from === 'N1' ? 0 : 1, pre = S.IP.VIP + '/32';
      const p = B.send({ smac: NM[from], dmac: NM.TOR, src: S.IP[from], dst: S.IP.TOR, ttl: 1 }, { sport: 46001 + n, seq: 20000 + 1000 * n + (e.gone ? 300 : 0), ack: 30000 }, p => B.update(p, e.gone ? { withdrawn: [pre] } : { attrs: [B.A.origin('igp'), B.A.asPath([S.AS.N]), B.A.nextHop(S.IP[from])], routes: [pre] }));
      return p.look(p.layers.flatMap(l => l.fields).find(f => String(f.v).includes(pre)).n);
    }
    const g = e.seg, a = e.way[0], z = e.way[e.way.length - 1], rack = e.way.includes('TOR'), ends = rack ? e.way.filter(x => ['N1', 'N2', 'TOR'].includes(x)) : e.way;
    /* Between the nodes, TOR only switches. Toward C, it routes. */
    const hop = rack && e.way.includes('C') ? ends : rack ? [ends[0], ends[ends.length - 1]] : e.way, mac = x => (rack || NM[x] === undefined || !/^N/.test(x) ? NM[x] : x === 'N1' ? NM.B1 : NM.B2);
    const p = segment({ smac: mac(hop[0]), dmac: mac(hop[hop.length - 1]), src: g.src, dst: g.dst, ttl: g.ttl === 64 && rack ? 63 : g.ttl }, g);
    if (g.dst === S.IP.VIP) note(p, 'Destination address', 'The service’s address. No machine owns it. The node that gets this packet replaces it with a pod’s address.');
    else if (g.dir === 'ask') { note(p, 'Destination address', 'One pod. The node chose it and wrote it here.'); note(p, 'Source address', g.src === S.IP.C ? 'Still the real client. The pod can log it, and a network policy can judge it.' : 'The node’s address, not the client’s. The pod, its log and its network policy see only this.'); }
    else if (g.src === S.IP.VIP) note(p, 'Source address', 'The service’s address again. C would refuse an answer from a pod’s address.');
    return p.look(g.dir === 'ask' ? (g.dst === S.IP.VIP ? 'Destination address' : 'Source address') : z === 'C' ? 'Source address' : 'Destination address');
  }

  /* ---- Figure 3. Everything is shown as on SW1, except what N2 refuses or writes itself: that is shown on P3's interface. ---- */
  const VT = { N1: '02:00:00:00:44:01', N2: '02:00:00:00:44:02' }, VNI = 4096;
  const fill = n => Array.from({ length: n }, (_, i) => 97 + (i % 23));
  function tcp(p, h, e, m, again) {
    const ask = e.way[0] === 'P1', x = O.ISN, n = e.size - 40, flags = { syn: ['SYN'], synack: ['SYN', 'ACK'], get: ['PSH', 'ACK'], big: ['ACK'] }[e.kind];
    return W.tcpOn(p, { ...h, src: ask ? O.IP.P1 : O.IP.P3, dst: ask ? O.IP.P3 : O.IP.P1 }, { sport: ask ? O.CP : O.PORT, dport: ask ? O.PORT : O.CP, name: ask ? 'HTTP' : '', flags, seq: e.kind === 'syn' ? x.ask : e.kind === 'get' ? x.ask + 1 : e.kind === 'synack' ? x.ans : x.ans + 1, ack: e.kind === 'syn' ? 0 : e.kind === 'get' ? x.ans + 1 : x.ask + 1 + (e.kind === 'big' ? O.req : 0), mss: e.kind.startsWith('syn') ? m.mss : undefined, open: true }, () => {
      if (e.kind === 'get') { p.layer('HTTP', O.GET[0], true); p.f('Request', O.GET[0], chars(O.GET[0] + '\r\n'), 'A small question with a large answer.'); p.f('Host', O.GET[1].slice(6), chars(O.GET[1] + '\r\n'), 'The name that was called.'); p.f('End of headers', 'empty line', [13, 10], 'The request ends here.'); }
      if (e.kind === 'big') { p.layer('Data', `${n} bytes`, true); p.f('Data', `${n} bytes`, chars('HTTP/1.1 200 OK\r\nContent-Length: 200000\r\n\r\n').concat(fill(n)).slice(0, n), 'The first part of the page. Only the first bytes are shown here.'); }
    });
  }
  const cut = p => { const l = p.layers[p.layers.length - 1], f = l.fields[l.fields.length - 1]; if (f.n === 'Data' && f.l > KEEP) { p.wire = p.bytes.length; p.bytes.length -= f.l - KEEP; f.l = KEEP; } return p; };
  const frame = (macs, body) => { const p = new W.Packet(); W.ether(p, macs, 0x800, 'IPv4'); body(p); return p; };
  const df = p => note(p, 'Flags and fragment offset', 'Don’t fragment. Linux sets this on all TCP packets, so that it finds out what fits.');
  function pods(m, i) {
    const e = m.ev[i], ask = e.way[0] === 'P1', own = e.kind === 'icmp' || e.lost === 'N2', [a, z] = ask ? ['N1', 'N2'] : ['N2', 'N1'];
    const pod = ttl => frame({ smac: NM.P3, dmac: NM.B2 }, p => tcp(p, { ttl }, e, m));
    if (e.kind === 'icmp') {
      const q = new W.Packet(); tcp(q, { ttl: 64 }, m.ev[i - 1], m);
      const p = frame({ smac: NM.B2, dmac: NM.P3 }, p => W.ip4(p, { src: O.IP.GW, dst: O.IP.P3, ttl: 64, proto: 1, df: false, id: 0x2222, tos: 0xc0, tosName: 'CS6' }, () => {
        p.layer('ICMP', `fragmentation needed, MTU ${e.mtu}`, true); const at = p.bytes.length;
        p.f('Type', '3, destination unreachable', [3], 'An error message about another packet.'); p.f('Code', '4, fragmentation needed', [4], 'The packet was too big for the next link, and it says “don’t fragment”.');
        const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.'); p.f('Unused', 0, [0, 0], 'Zero.'); p.f('Next-hop MTU', e.mtu, W.u16(e.mtu), 'The largest packet that fits. P3 remembers it for this destination, by default for ten minutes.');
        p.layer('The packet that didn’t fit', 'first 28 bytes', true); p.f('Its IP header', `${O.IP.P3} → ${O.IP.P1}`, q.bytes.slice(0, 20), 'Tells P3 which conversation this is about.'); p.f('Its first 8 bytes', `port ${O.PORT} → ${O.CP}`, q.bytes.slice(20, 28), 'The ports and the sequence number. Linux quotes more of the packet than this.');
        const c = W.sum16(p.bytes.slice(at)); p.patch(ck, W.hex(c, 4), W.u16(c));
      }));
      return name(p).look('Next-hop MTU');
    }
    const focus = e.kind.startsWith('syn') ? 'Option: maximum segment size' : e.kind === 'get' ? 'Request' : 'Total length';
    if (own) return cut(df(name(pod(64)))).look(focus);
    if (!m.over) { const p = df(name(frame({ smac: NM[a], dmac: NM[z] }, p => tcp(p, { ttl: 63 }, e, m)))); note(p, 'Source address', 'A pod’s address on the network between the nodes. A filter or a source check there has to expect it.'); return cut(p).look(focus); }
    const inner = frame({ smac: VT[a], dmac: VT[z] }, p => tcp(p, { ttl: 63 }, e, m));
    const p = V.vxlan({ smac: NM[a], dmac: NM[z], src: O.IP[a], dst: O.IP[z], ttl: 64, df: false, dstNote: `The other node, ${z}. The network between the nodes sees only node addresses.` }, { vni: VNI, port: ask ? 52113 : 51888, vniNote: 'The number of the overlay. Calico uses 4096 by default, and flannel uses 1. One number is enough for the whole cluster.' }, inner);
    note(p, 'Flags and fragment offset', 'Linux leaves “don’t fragment” off in the outer header. That doesn’t help here, because a switch can’t fragment.', 'IPv4');
    note(p, 'Flags and fragment offset', 'Don’t fragment. This inner header is the one that P3’s and P1’s systems care about.', 'Inner IPv4');
    note(p, 'Source port', 'Computed from the inner packet, so that links in parallel carry different flows and each flow stays on one.', 'UDP');
    note(p, 'Destination port', 'The assigned port. Calico uses it. Flannel on Linux uses 8472, the kernel’s old default. An access list between the nodes must permit the right one.', 'UDP');
    note(p, 'Destination', `The tunnel interface of ${z}. ${z} then routes the packet to its pod.`, 'Inner Ethernet II');
    return cut(name(p)).look(e.lost === 'SW1' && e.kind === 'syn' ? 'Destination port' : focus);
  }
  const api = { path, svc, pods, MAC, NM };
  if (node) module.exports = api; else root.HostnetPackets = api;
})(typeof self !== 'undefined' ? self : this);
