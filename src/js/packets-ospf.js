/* Turns events from the OSPF models into real packets. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, O = node ? require('./ospf.js') : root.OSPF, A = node ? require('./areas.js') : root.Areas;
  const rid = r => Array(4).fill(r[1]).join('.');
  const mac = (r, to) => `02:00:00:00:0${r[1] || 0}:0${to[1] || 0}`;
  const net = (a, b) => '10.0.' + [a, b].sort().map(x => x[1]).join('');
  const M24 = '255.255.255.0', LAN = { R1: '10.0.100', R6: '10.0.200' };

  /* Figure 1. With the interface still up, the subnet stays in the LSA and only the neighbor goes. */
  function routerLsa(r, { cut, ifDown = true, seq = 0x80000001, age = 1, links = O.LINKS } = {}) {
    const out = [];
    for (const n of O.neighbours(links, r)) {
      const dead = n.id === cut, base = net(r, n.to);
      if (!dead) out.push({ t: 1, id: rid(n.to), data: `${base}.${r[1]}`, m: n.cost });
      if (!dead || !ifDown) out.push({ t: 3, id: base + '.0', data: M24, m: n.cost });
    }
    if (LAN[r]) out.push({ t: 3, id: LAN[r] + '.0', data: M24, m: 10 });
    out.push({ t: 3, id: rid(r), data: '255.255.255.255', m: 1 });
    return { type: 1, id: rid(r), adv: rid(r), seq, age, links: out };
  }
  const flooded = (m, cut, ifDown) => W.lsu({ smac: mac(m.from, m.to), src: `${net(m.from, m.to)}.${m.from[1]}`, rid: rid(m.from), area: '0.0.0.0' },
    [routerLsa(m.origin, { cut, ifDown, seq: 0x80000002, age: m.hop })]).look('Sequence number');
  /* Hosts are A and B. The nth link of the trip has had n routers lower the TTL. */
  const HOST = { A: '02:00:00:00:aa:01', B: '02:00:00:00:bb:01' };
  const data = (seg, n, seq) => W.ping({ ttl: 64 - n, seq, smac: HOST[seg.from] || mac(seg.from, HOST[seg.to] ? 'R0' : seg.to), dmac: HOST[seg.to] || mac(seg.to, HOST[seg.from] ? 'R0' : seg.from) });

  /* Figure 2. */
  function adjacent(e, cfg, fault) {
    const c = cfg[e.from], [hello, dead] = c.timers.match(/\d+/g).map(Number), k = e.pkt, bc = c.net === 'broadcast', other = e.to;
    const h = { smac: mac(e.from, e.to), src: '10.0.12.' + e.from[1], rid: c.rid, area: '0.0.0.' + c.area, mtu: +c.mtu, hello, dead, pri: bc ? 1 : 0 };
    /* A broadcast interface sends these to the neighbor's own address; a point-to-point one uses the group. */
    const one = bc && !k.hello ? { ...h, dst: '10.0.12.' + e.to[1], dmac: mac(e.to, e.from) } : h;
    /* Before the adjacency is Full, each router LSA holds only its subnets. */
    const own = r => ({ type: 1, id: rid(r), adv: rid(r), links: [{ t: 3, id: '10.0.12.0', data: M24, m: 10 }, { t: 3, id: rid(r), data: '255.255.255.255', m: 1 }] });
    if (k.hello) return W.hello({ ...h, seen: k.hello }).look(fault === 'timers' ? 'Hello interval' : fault === 'area' ? 'Area ID' : k.hello.length ? 'Neighbor' : 'Hello interval');
    if (k.dbd) return W.dbd(one, { seq: k.dbd, init: k.init, more: k.init, master: k.init || k.master, lsas: k.init || k.empty ? [] : [own(e.from)] }).look(fault === 'mtu' ? 'Interface MTU' : k.init ? 'Flags' : 'DD sequence number');
    if (k.lsr) return W.lsr(one, [own(other)]).look('Link state ID');
    if (k.lsu) return W.lsu(one, [own(e.from)]).look('Number of links');
    return W.lsack(one, [own(other)]).look('Sequence number');
  }

  /* Figure 3. One hop of one LSA's flood. */
  function areaHop(L, hop) {
    const seg = hop.area === 1, base = seg ? '10.1.0' : hop.area === 0 ? '10.0.34' : '10.2.45';
    return W.lsu({ smac: mac(hop.from, seg ? 'R0' : hop.to), src: `${base}.${hop.from[1]}`, dst: seg && hop.from !== 'R3' ? '224.0.0.6' : '224.0.0.5', rid: A.RID[hop.from], area: '0.0.0.' + hop.area },
      [{ ...L, age: hop.step + 1 }]).look('Link state ID');
  }
  /* DR election Hellos. */
  const drHello = (r, e, pri) => { const ipOf = x => (x ? '10.1.0.' + x[1] : null), knows = !(e.hello.length === 1 && e.hello[0] === r);
    return W.hello({ smac: mac(r, 'R0'), src: ipOf(r), rid: rid(r), area: '0.0.0.0', hello: 10, dead: 40, pri: pri[r], dr: knows && ipOf(e.dr), bdr: knows && ipOf(e.bdr), seen: knows ? e.alive.filter(x => x !== r).map(rid) : [] }).look(e.dr && knows ? 'Designated router' : 'Router priority'); };
  /* Summarization. A withdrawn LSA is flooded one last time at its maximum age. */
  function flapHop(h, down) {
    const base = { 1: '10.1.13', 0: '10.0.34', 2: '10.2.45' }[h.area], L = h.type === 1
      ? { type: 1, id: rid('R1'), adv: rid('R1'), seq: 0x80000002, links: [{ t: 1, id: rid('R3'), data: '10.1.13.1', m: 10 }, { t: 3, id: '10.1.13.0', data: M24, m: 10 }, ...[0, 1, 2, 3].filter(n => !down.includes(n)).map(n => ({ t: 3, id: `10.1.${n}.0`, data: M24, m: 10 }))] }
      : { type: 3, id: h.prefix.split('/')[0], adv: rid(h.from), mask: h.prefix.endsWith('/22') ? '255.255.252.0' : M24, metric: h.metric, age: h.dead ? 3600 : 1 };
    return W.lsu({ smac: mac(h.from, h.to), src: `${base}.${h.from[1]}`, rid: rid(h.from), area: '0.0.0.' + h.area }, [L]).look(h.type === 1 ? 'Number of links' : h.dead ? 'LS age' : 'Link state ID');
  }
  /* Switching. */
  function l2(h) {
    const f = h.frame, S = node ? require('./switching.js') : root.Switching, a = S.HOSTS[f.src], b = S.HOSTS[f.dst], base = { smac: f.smac, dmac: f.dmac, tag: h.tag };
    if (f.kind === 'request') return W.arp({ ...base, op: 1, sip: a.ip, tip: h.ask });
    if (f.kind === 'gateway') return W.arp({ ...base, op: 1, sip: a.ip, tip: `10.0.${a.vlan}.254` });
    if (f.kind === 'reply') return W.arp({ ...base, op: 2, sip: a.ip, tmac: b.mac, tip: b.ip });
    return W.ping({ ...base, ttl: 64, seq: 1, src: a.ip, dst: b.ip, reply: f.kind === 'pong' }).look(h.tag ? 'Priority and VLAN ID' : 'Destination');
  }
  const bpduOf = (m, settled) => W.bpdu({ smac: m.bpdu[4].slice(0, 12) + m.bpdu[5].toString(16).padStart(2, '0') + ':' + m.bpdu[4].slice(-2), b: m.bpdu, age: m.cost / 4, settled });
  const bcast = () => W.arp({ smac: '02:00:00:00:00:0a', dmac: 'ff:ff:ff:ff:ff:ff', op: 1, sip: '10.0.10.1', tip: '10.0.10.2' });
  const api = { drHello, flapHop, l2, bpduOf, bcast, flooded, data, adjacent, areaHop, routerLsa };
  if (node) module.exports = api; else root.Packets = api;
})(typeof self !== 'undefined' ? self : this);
