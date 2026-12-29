/* Inter-VLAN routing models: one ping under three designs, the layer 3 boundary, and SVI autostate. */
(function (root) {
  /* ---- One ping, three ways ---- */
  const HOST = { A: { ip: '10.0.10.11', mac: '02:00:00:00:00:0a', vlan: 10, port: 'Gi1/0/1' }, B: { ip: '10.0.20.11', mac: '02:00:00:00:00:0b', vlan: 20, port: 'Gi1/0/2' } };
  const GW = { 10: '10.0.10.1', 20: '10.0.20.1' }, ALL = 'ff:ff:ff:ff:ff:ff';
  /* For each VLAN: the interface that owns the gateway address, its MAC address and whose MAC that is, and the switch port facing it. */
  const WAYS = {
    legs: { gw: 'R1', sw: 'S1', 10: { ifc: 'GigabitEthernet0/0/0', name: 'Gi0/0/0', owner: 'Gi0/0/0', mac: '02:00:00:00:01:00', port: 'Gi1/0/23' }, 20: { ifc: 'GigabitEthernet0/0/1', name: 'Gi0/0/1', owner: 'Gi0/0/1', mac: '02:00:00:00:01:01', port: 'Gi1/0/24' } },
    stick: { gw: 'R1', sw: 'S1', tagged: true, 10: { ifc: 'GigabitEthernet0/0/0.10', name: 'Gi0/0/0.10', owner: 'Gi0/0/0', mac: '02:00:00:00:01:00', port: 'Gi1/0/24' }, 20: { ifc: 'GigabitEthernet0/0/0.20', name: 'Gi0/0/0.20', owner: 'Gi0/0/0', mac: '02:00:00:00:01:00', port: 'Gi1/0/24' } },
    svi: { gw: 'D1', sw: null, 10: { ifc: 'Vlan10', name: 'Vlan10', owner: 'Vlan10', mac: '02:00:00:00:d1:10' }, 20: { ifc: 'Vlan20', name: 'Vlan20', owner: 'Vlan20', mac: '02:00:00:00:d1:20' } } };

  /* Every frame on every link, in order. Each step is one frame on one link, with the tables as they stand once it has arrived. */
  function ping(way, { learned = false } = {}) {
    const W = WAYS[way], { gw, sw } = W, box = sw || gw, tagged = !!W.tagged, steps = [], arp = {}, mac = {};
    for (const v of [10, 20]) arp[GW[v]] = { ip: GW[v], mac: W[v].mac, ifc: W[v].ifc, own: true };
    const learnMac = (vlan, m, port, who) => (mac[vlan + m] = { vlan, mac: m, port, who }), learnArp = h => (arp[HOST[h].ip] = { ip: HOST[h].ip, mac: HOST[h].mac, ifc: W[HOST[h].vlan].ifc });
    if (learned) for (const h of ['A', 'B']) { const v = HOST[h].vlan; learnArp(h); learnMac(v, HOST[h].mac, HOST[h].port, h); if (sw) learnMac(v, W[v].mac, W[v].port, gw); }
    const snap = o => JSON.parse(JSON.stringify(o));
    const push = (f, from, to, note) => steps.push({ from, to, tag: tagged && (from === gw || to === gw) ? f.vlan : null, frame: f, note, arp: snap(arp), mac: snap(mac) });
    /* From a host up to the router, or from the router down to a host. Through the access switch if there is one. */
    const up = (h, f, notes) => { const v = f.vlan = HOST[h].vlan; f.smac = HOST[h].mac; f.dmac = f.kind === 'request' ? ALL : W[v].mac; f.sn = h; f.dn = f.kind === 'request' ? 'everyone' : W[v].owner;
      learnMac(v, HOST[h].mac, HOST[h].port, h); if (!sw && f.arp) learnArp(h); push(f, h, box, notes[0]);
      if (sw) { if (f.arp) learnArp(h); push(f, sw, gw, notes[1]); } };
    const down = (h, f, notes) => { const v = f.vlan = HOST[h].vlan; f.smac = W[v].mac; f.dmac = f.kind === 'request' ? ALL : HOST[h].mac; f.sn = W[v].owner; f.dn = f.kind === 'request' ? 'everyone' : h;
      if (sw) { learnMac(v, W[v].mac, W[v].port, gw); push(f, gw, sw, notes[0]); push(f, sw, h, notes[1]); } else push(f, gw, h, notes[0]); };
    const X = W[10], Y = W[20], arpF = (kind, group, sip, tip, tmac) => ({ kind, group, arp: true, sip, tip, tmac }), icmp = (kind, group, ttl) => ({ kind, group, ttl, src: HOST[kind === 'pong' ? 'B' : 'A'].ip, dst: HOST[kind === 'pong' ? 'A' : 'B'].ip });
    const by = (legs, stick, svi) => ({ legs, stick, svi }[way]);

    if (!learned) {
      up('A', arpF('request', 'a', HOST.A.ip, GW[10]), [
        `B is 10.0.20.11, outside A’s subnet 10.0.10.0/24, so A needs its gateway. It knows the address 10.0.10.1 but not the MAC address, so it broadcasts an ARP request.`,
        by(`S1 floods the request through VLAN 10. Port Gi1/0/23 to R1 is an access port in VLAN 10, so the frame leaves without a tag.`, `S1 floods the request through VLAN 10, and that includes the trunk. The frame carries tag 10, so R1 hands it to subinterface Gi0/0/0.10.`)]);
      down('A', arpF('reply', 'a', GW[10], HOST.A.ip, HOST.A.mac), [
        by(`R1 owns 10.0.10.1 on Gi0/0/0 and answers with that port’s MAC address.`, `Subinterface Gi0/0/0.10 owns 10.0.10.1. It has no MAC address of its own, so R1 answers with the one on the physical port. The reply carries tag 10.`, `D1’s own interface Vlan10 is a member of VLAN 10, so it hears the broadcast. It has a MAC address like any router port, and D1 answers with it.`),
        by(`S1 forwards the reply to A.`, `S1 takes the tag off and forwards the reply to A.`)]);
    }
    up('A', icmp('ping', 'there', 64), [
      by(`The ping is addressed to B’s IP address and R1’s MAC address. That is how a host asks a router to take a packet.`, `The ping is addressed to B’s IP address and R1’s MAC address. That is how a host asks a router to take a packet.`, `The ping is addressed to B’s IP address and the MAC address of Vlan10. A frame sent to its own MAC address tells D1 to route the packet, not switch it.`),
      by(`S1 looks only at the MAC address and sends the frame to R1. The TTL stays at 64, because switching doesn’t touch it.`, `The ping’s first trip over the trunk. S1 adds tag 10 and sends the frame to R1. The TTL stays at 64, because switching doesn’t touch it.`)]);
    if (!learned) {
      down('B', arpF('request', 'b', GW[20], HOST.B.ip), [
        `${gw} finds 10.0.20.0/24 connected on ${Y.name} but has no MAC address for B. It holds the ping and broadcasts an ARP request ${by('out of its other port', 'back down the same trunk, with tag 20', 'into VLAN 20')}.`,
        by(`S1 floods the request through VLAN 20, and B gets it.`, `S1 takes tag 20 off and floods the request through VLAN 20. B gets it.`)]);
      up('B', arpF('reply', 'b', HOST.B.ip, GW[20], Y.mac), [
        `B answers. It also stores ${gw}’s MAC address from the request, so it won’t have to ask for its own gateway.`, by(`S1 forwards the reply to R1, and R1 can complete its ARP entry for B.`, `S1 adds tag 20 and forwards the reply to R1, which can complete its ARP entry for B.`)]);
    }
    down('B', icmp('ping', 'there', 63), [
      by(`R1 lowers the TTL to 63 and writes a new Ethernet header, from Gi0/0/1 to B. The packet leaves on the second cable.`, `The ping’s second trip over the trunk, in the opposite direction. R1 has lowered the TTL to 63 and written a new Ethernet header to B. The tag is now 20.`, `D1 lowers the TTL to 63 and writes a new Ethernet header, from Vlan20 to B. The packet changed VLANs inside the switch, so no link carried it twice.`),
      by(`S1 forwards the frame to B. The IP addresses haven’t changed since A sent it. Both MAC addresses have.`, `S1 takes off tag 20 and forwards the frame to B. The IP addresses haven’t changed since A sent it. Both MAC addresses have.`)]);
    up('B', icmp('pong', 'back', 64), [
      `B replies. A is in another subnet, so the frame goes to the MAC address of ${by('R1’s Gi0/0/1', 'R1’s Gi0/0/0', 'Vlan20')}, which is B’s gateway.`, by(`S1 sends the reply to R1 on the VLAN 20 cable.`, `The reply starts the same detour. It goes up the trunk with tag 20.`)]);
    down('A', icmp('pong', 'back', 63), [
      by(`R1 routes the reply out of Gi0/0/0 with TTL 63. It already knows A’s MAC address.`, `The reply comes back down the trunk with tag 10 and TTL 63. That is trip four.`, `D1 routes the reply from Vlan20 to Vlan10 and sends it to A with TTL 63.`),
      by(`S1 forwards the reply to A.`, `S1 takes the tag off and forwards the reply to A.`)]);
    const last = steps[steps.length - 1], end = { end: true, frame: { ...last.frame }, from: null, to: null, tag: null, arp: last.arp, mac: last.mac, note: by(
      `Done. Each packet went up one router cable and down the other. A third VLAN would need another router port, another switch port and another cable.`,
      `Done. The ping and the reply each crossed the trunk twice, so one round trip crossed it four times. The router and this one link limit all traffic between VLANs.`,
      `Done. Each packet entered D1 on one port and left on another, already routed. Hosts on an access switch below D1 would still share that switch’s uplink.`) };
    return { steps: [...steps, end], gw, sw, box };
  }
  const crossings = (steps, gw) => steps.filter(s => !s.end && !s.frame.arp && gw === 'R1' && (s.from === gw || s.to === gw)).length;

  /* ---- Where the layer 3 boundary sits ---- */
  const LINKS = [['C1', 'D1'], ['C1', 'D2'], ['D1', 'D2'], ['A1', 'D1'], ['A1', 'D2'], ['A2', 'D1'], ['A2', 'D2']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
  const L2SW = ['D1', 'D2', 'A1', 'A2'], NODES = ['C1', ...L2SW], PRI = { D1: 24586, D2: 28682, A1: 32778, A2: 32778 }, BID = { D1: '0200.0000.00d1', D2: '0200.0000.00d2', A1: '0200.0000.00a1', A2: '0200.0000.00a2' };
  const linkId = (a, b) => (LINKS.some(l => l.id === a + '-' + b) ? a + '-' + b : b + '-' + a);
  const hits = (what, a, b) => !!what && (what === a || what === b || what === linkId(a, b));
  const live = what => LINKS.filter(l => !hits(what, l.a, l.b));
  const near = (links, n) => links.filter(l => l.a === n || l.b === n).map(l => (l.a === n ? l.b : l.a));
  const lower = (x, y) => { for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
  /* The result of rapid spanning tree in VLAN 10. All links cost 2, which is 10 Gb/s in the short method. Links to the core are routed. */
  function tree(what) {
    const links = live(what).filter(l => l.a !== 'C1'), up = L2SW.filter(s => s !== what), id = s => [PRI[s], BID[s]], root = up.reduce((a, b) => (lower(id(b), id(a)) ? b : a));
    const cost = { [root]: 0 }, q = [root]; while (q.length) { const s = q.shift(); for (const n of near(links, s)) if (cost[n] === undefined) { cost[n] = cost[s] + 2; q.push(n); } }
    const roles = {}, via = {};
    for (const s of up) if (s !== root) via[s] = near(links, s).reduce((a, b) => (lower([cost[b], ...id(b)], [cost[a], ...id(a)]) ? b : a));
    for (const s of up) { roles[s] = {}; for (const n of near(links, s)) roles[s][n] = via[s] === n ? 'root' : lower([cost[s], ...id(s)], [cost[n], ...id(n)]) ? 'designated' : 'alternate'; }
    const blocked = up.flatMap(s => Object.keys(roles[s]).filter(n => roles[s][n] === 'alternate').map(n => [s, n]));
    return { root, cost, roles, blocked };
  }
  const alongTree = (t, from, to) => { const from1 = { [from]: null }, q = [from]; while (q.length) { const s = q.shift(); for (const n of Object.keys(t.roles[s] || {})) if (from1[n] === undefined && t.roles[s][n] !== 'alternate' && t.roles[n]?.[s] !== 'alternate') { from1[n] = s; q.push(n); } }
    if (from1[to] === undefined) return null; const out = [to]; while (out[0] !== from) out.unshift(from1[out[0]]); return out; };
  /* Next hops toward `to` with equal costs, from every node, over the links that are routed. */
  function fib(what, to, links = live(what)) {
    const d = { [to]: 0 }, q = [to]; while (q.length) { const s = q.shift(); for (const n of near(links, s)) if (d[n] === undefined) { d[n] = d[s] + 1; q.push(n); } }
    return Object.fromEntries(NODES.map(n => [n, { cost: d[n], hops: n === to ? [] : near(links, n).filter(x => d[x] === d[n] - 1).sort() }]));
  }
  const walk = (tab, from, to, flow) => { const out = [from]; while (out.at(-1) !== to && out.length < 8) { const h = tab[out.at(-1)].hops; if (!h.length) break; out.push(h[flow % h.length]); } return out; };
  const TOP = what => live(what).filter(l => l.a === 'C1' || l.id === 'D1-D2');
  /* Everything that forwards traffic, given which parts have adapted to the failure `what`. */
  function look(design, what, done) {
    const f = [0, 1];
    if (design === 'l2') {
      const t = tree(done.stp ? what : null), active = done.fhrp && what === 'D1' ? 'D2' : 'D1', w = done.route ? what : null, toC = fib(w, 'C1', TOP(w)), down = near(TOP(w), 'C1').sort();
      /* Frames for a gateway that is gone still go toward where it was, and die there. */
      const reach = (from, to) => alongTree(t, from, to) || (from === 'A1' ? ['A1', 'D2', to] : [from, to]);
      return { t, active, standby: active === 'D1' && !(done.fhrp && what === 'D2') ? 'D2' : null, up: f.map(i => [...reach('A1', active), ...walk(toC, active, 'C1', i).slice(1)]), down: f.map(i => { const d = down[i % down.length]; return ['C1', ...reach(d, 'A1')]; }), toCore: toC, toHost: { hops: down, cost: 2 } };
    }
    const touch = n => !!what && live(null).some(l => (l.a === n || l.b === n) && hits(what, l.a, l.b)), use = n => (done.far || (done.near && touch(n)) ? what : null);
    const mix = to => Object.fromEntries(NODES.map(n => [n, fib(use(n), to)[n]])), toC = mix('C1'), toA = mix('A1');
    return { up: f.map(i => walk(toC, 'A1', 'C1', i)), down: f.map(i => walk(toA, 'C1', 'A1', i)), toCore: toC, toHost: toA.C1, back: toA };
  }
  const lostAt = (path, end, what) => { for (let i = 1; i < path.length; i++) if (hits(what, path[i - 1], path[i])) return i - 1; return path.at(-1) === end ? -1 : path.length - 1; };
  const uniq = ps => [...new Map(ps.map(p => [p.join(' '), p])).values()], say = p => p.join(', '), both = ps => uniq(ps).map(say).join(' or ');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const NAME = what => (what.length === 2 ? what : what.replace('-', ' to ') + ' link');

  /* The story of one failure: what is lost, then which mechanism repairs what, in order. */
  function fail(design, what) {
    const steps = [], add = (tag, done, broken, note) => { const v = look(design, broken ? what : null, done), up = v.up.map(p => ({ path: p, lost: broken ? lostAt(p, 'C1', what) : -1 })), down = v.down.map(p => ({ path: p, lost: broken ? lostAt(p, 'A1', what) : -1 }));
      const s = { ...v, tag, broken, up, down }; s.note = note(s, steps[steps.length - 1]); steps.push(s); return s; };
    const lostWords = s => { const n = s.up.filter(x => x.lost >= 0).length; return n === 2 ? 'Both flows from H are lost for now.' : n ? 'One of H’s two flows is lost for now. The other uses the other uplink.' : 'H’s traffic to the server doesn’t use it, so nothing is lost in that direction.'; }, back = s => { const n = s.down.filter(x => x.lost >= 0).length; return s.up.some(x => x.lost >= 0) || !n ? '' : ' Half the traffic coming back does, and that half is lost.'; };
    const dead = what.length === 2 ? `${what} fails.` : `The ${NAME(what)} is cut.`, fixed = (s, p) => (p.up.some(x => x.lost >= 0) && s.up.every(x => x.lost < 0));
    const routes = s => `H to server now goes ${both(s.up.map(x => x.path))}.`;
    if (design === 'l2') {
      const a = tree(null), b = tree(what), done = {};
      add('before', {}, false, s => `VLAN 10 reaches both access switches. D1 is the active gateway and the spanning tree root. A1 and A2 each block their port to D2, so half the uplinks carry nothing.`);
      add('failure', {}, true, s => `${dead} ${lostWords(s)}${back(s)}`);
      const freed = a.blocked.filter(([s, n]) => b.roles[s]?.[n] && b.roles[s][n] !== 'alternate'), shut = b.blocked.filter(([s, n]) => !a.blocked.some(x => same(x, [s, n])));
      if (!same(a.blocked.filter(([s, n]) => !hits(what, s, n)), b.blocked) || a.root !== b.root) { done.stp = true; add('STP', { ...done }, true, (s, p) =>
        `${b.root !== a.root ? `Spanning tree elects ${b.root} as the new root. ` : ''}${freed.length ? `${freed.map(([s, n]) => `${s}’s port to ${n}`).join(' and ')} stop${freed.length > 1 ? '' : 's'} blocking.` : ''}${shut.length ? ` ${shut.map(([s, n]) => `${s}’s port to ${n}`).join(' and ')} block${shut.length > 1 ? '' : 's'} instead, because a loop is still possible.` : ''} ${what === 'D1' ? 'The link works, but the gateway’s MAC address belonged to D1, so H’s frames cross D2 and reach nobody.' : fixed(s, p) ? `Frames for D1 now go through D2, and H gets through.` : ''}`.replace(/  +/g, ' ').trim()); }
      const f0 = look('l2', what, { ...done }), f1 = look('l2', what, { ...done, route: true });
      if (!same(f0.toCore, f1.toCore) || !same(f0.toHost, f1.toHost)) { done.route = true; add('OSPF', { ...done }, true, (s, p) => what === 'D1' ? 'C1 sees its port to D1 go down and sends everything for VLAN 10 to D2. Traffic toward H works. H still has no gateway.' : what === 'C1-D1' ? 'D1 stays the active gateway, because its VLAN 10 interface is fine. OSPF gives it a way to the core through D2.' : what === 'D2' || what === 'C1-D2' ? 'C1 stops using D2 for traffic to VLAN 10. D1 carries all of it.' : 'D1 and D2 no longer have a routed link between them. It was only a backup path.'); }
      if (what === 'D1' || what === 'D2') { done.fhrp = true; add('HSRP', { ...done }, true, () => what === 'D1' ? 'D2 has heard no HSRP hello from D1 for a whole hold time, 10 seconds by default. It takes over 10.0.10.1 and the virtual MAC address. H keeps the same ARP entry and gets through.' : 'D1 notices that its standby is gone. It was already active, so H sees no difference. The next failure would have no backup.'); }
      add('after', { stp: true, route: true, fhrp: true }, true, s => `${routes(s)} ${what === 'A1-D1' ? 'H’s gateway is still D1, now one switch further away. HSRP never moved, because D1 and D2 still hear each other.' : what === 'D1' ? 'Two mechanisms had to finish, and each has its own timers.' : what === 'C1-D1' ? 'HSRP doesn’t watch uplinks unless you configure tracking, so the detour lasts until the link is back.' : what === 'D1-D2' ? 'HSRP hellos between D1 and D2 now cross A1.'  : what === 'A1-D2' ? 'Nothing changed for H, but A1 has no spare uplink now.' : 'Nothing changed for H.'}`);
    } else {
      add('before', {}, false, () => 'Each access switch is the gateway for its own subnets, and every uplink is a routed link. A1 has two equal routes to the core and uses both. Nothing blocks.');
      add('failure', {}, true, s => `${dead} ${lostWords(s)}${back(s)}`);
      const p0 = look('l3', what, {}), p1 = look('l3', what, { near: true }), p2 = look('l3', what, { far: true }), ends = what.length === 2 ? near(live(null), what).sort() : what.split('-');
      const and = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l.at(-1));
      add('local', { near: true }, true, (s, p) => `${and(ends)} see${ends.length > 1 ? '' : 's'} ${ends.length > 1 ? 'their own ports' : 'its own port'} go down. ${ends.includes('A1') ? `A1 removes ${what === 'D1' || what === 'A1-D1' ? 'D1' : 'D2'} from its route and sends both flows to the other next hop. It doesn’t wait for a message or a timer.` : what === 'C1-D1' || what === 'C1-D2' ? `${ends[1]} finds a longer way to the core through ${ends[1] === 'D1' ? 'D2' : 'D1'}, so the packets A1 still sends it get through.` : 'No route to the server used it.'}`);
      if (!same(p1.toCore, p2.toCore) || !same(p1.back, p2.back)) add('OSPF', { far: true }, true, s => `OSPF floods the news and every router recalculates. ${!same(p1.toCore.A1, p2.toCore.A1) ? `A1 learns that ${what.slice(-2)} is now the longer way and moves both flows to ${what.slice(-2) === 'D1' ? 'D2' : 'D1'}.` : !same(p1.toHost, p2.toHost) ? `C1 stops sending traffic for A1 through ${what.slice(-2)}.` : 'Nothing changes for this traffic.'}`);
      add('after', { far: true }, true, s => `${routes(s)} ${uniq(s.up.map(x => x.path)).length > 1 ? 'Both paths are still in use.' : 'One path is left, with half the capacity.'} H’s gateway is A1, before and after.`);
    }
    return steps;
  }

  /* ---- SVI state with autostate on ---- */
  function svi({ exists = true, admin = true, link = true, carries = true, stp = true } = {}) {
    const port = exists && link && carries && stp, up = exists && admin && port;
    const status = !admin ? 'administratively down' : exists ? 'up' : 'down', protocol = up ? 'up' : 'down';
    const why = !admin ? 'Vlan10 has been shut down. Someone has to enter no shutdown.' : !exists ? 'VLAN 10 isn’t in the VLAN database, or it is suspended. Creating the SVI doesn’t create the VLAN.' : !link ? 'No port in VLAN 10 is up, so nobody could use this gateway.' : !carries ? 'A port is up, but it doesn’t carry VLAN 10. Check the access VLAN, or the allowed list on the trunk.' : !stp ? 'The only port that carries VLAN 10 is blocked by spanning tree, or hasn’t reached the forwarding state yet.' : 'All five conditions hold. Vlan10 is up, and its subnet is in the routing table.';
    return { up, status, protocol, why };
  }
  const api = { HOST, GW, WAYS, ALL, ping, crossings, LINKS, NODES, PRI, BID, linkId, hits, tree, look, fail, fib, svi, both };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Intervlan = api;
})(typeof self !== 'undefined' ? self : this);
