/* A server H with one cable to L1 and one to L2, EVPN multihoming with all links active, and VXLAN behind it.
   Rules: RFC 7432 (segment identifier, route types 1 and 4, designated forwarder, aliasing, mass withdrawal), RFC 8365 (local bias for VXLAN). */
(function (root) {
  const E1 = '0011:2233:4455:6677:8801', E2 = '0011:2233:4455:6677:8802', VLAN = 10, VNI = 10010, VMS = 200, LID = { pair: '02:00:00:00:0e:0a', L2: '02:00:00:00:0e:02' };
  const VTEP = { L1: '10.255.1.1', L2: '10.255.1.2', L3: '10.255.1.3' };
  /* The modulo rule: the leaves of one segment, sorted by address. The VLAN number modulo their count picks one. */
  const forwarder = (leaves, vlan = VLAN) => (leaves.length ? [...leaves].sort()[vlan % leaves.length] : null);
  /* seg: { leaf: ESI } for the leaves whose port to H is up. */
  const mates = (seg, l) => Object.keys(seg).filter(x => seg[x] && seg[x] === seg[l]);
  /* May leaf l deliver a broadcast to its segment? from is the leaf whose tunnel it came out of. */
  const deliver = (seg, l, from) => (!seg[l] ? 'port' : mates(seg, l).includes(from) ? 'split' : forwarder(mates(seg, l)) !== l ? 'notdf' : 'yes');
  /* Where L3 sends frames for a MAC address. mac: { from, esi } or null. ad: { leaf: ESI } from the type 1 routes that L3 holds. */
  const hops = (mac, ad) => { if (!mac) return []; const all = Object.keys(ad).filter(l => ad[l] && ad[l] === mac.esi).sort(); return ad[mac.from] === mac.esi ? all : all.filter(l => l !== mac.from); };

  /* s: { watch: 'uni' | 'in' | 'out' | 'link' | 'leaf', fault: 'none' | 'esi' | 'lacp' } */
  function esi(s) {
    const esiOf = { L1: E1, L2: s.fault === 'esi' ? E2 : E1 }, bundle = { L1: 'in the bundle', L2: s.fault === 'lacp' ? 'left out' : 'in the bundle' }, steps = [];
    const seg = { L1: E1, ...(s.fault === 'lacp' ? {} : { L2: esiOf.L2 }) }; let t4 = {}, ad = {}, mac = null, got = 0, own = 0, down = null;
    const add = (note, legs, o = {}) => steps.push({ note, legs, seg: { ...seg }, t4: { ...t4 }, ad: { ...ad }, mac: mac && { ...mac }, hops: hops(mac, ad), bundle: { ...bundle }, got, own, down, ...o });
    const slip = (k, from, to, bgp, o = {}) => ({ k, kind: 'slip', from, to, pk: { bgp }, ...(bgp.gone ? { text: `type ${bgp.type} gone`, short: `−T${bgp.type}` } : { text: `type ${bgp.type}`, short: `T${bgp.type}` }), ...o });
    const dot = (k, from, to, pk, o = {}) => ({ k, kind: 'dot', from, to, pk, ...o });
    const route = (k, l, bgp, to) => [slip(k, l, 'S1', { ...bgp, from: l }), ...to.map(x => slip(k + 1, 'S1', x, { ...bgp, from: l }))];
    const tun = (k, a, b, pk) => [dot(k, a, 'S1', { ...pk, sl: a, dl: b }), dot(k + 1, 'S1', b, { ...pk, sl: a, dl: b })];
    const two = Object.keys(seg), other = l => (l === 'L1' ? 'L2' : 'L1');

    /* ---- Who shares the segment? ---- */
    if (s.fault === 'lacp') add('L1 and L2 should pretend to be one LACP partner, but L2 was given another system ID. H bundles only links that lead to one partner, so it leaves the cable to L2 out.', [{ k: 0, kind: 'slip', from: 'L1', to: 'H', text: 'LACPDU', short: 'LACP', pk: { lacp: 'L1' } }, { k: 0, kind: 'slip', from: 'L2', to: 'H', text: 'LACPDU', short: 'LACP', pk: { lacp: 'L2' } }]);
    t4 = { ...seg };
    add({ none: 'L1 and L2 each send a type 4 route: “I have a cable to segment …8801.” Each now knows its partner. Both apply the same rule, 10 modulo 2 is 0, so for VLAN 10 the first leaf, L1, is the designated forwarder.',
      esi: 'L1 announces segment …8801 and L2 announces …8802. Somebody mistyped one digit. Neither leaf finds a partner for its segment, so each makes itself the designated forwarder.',
      lacp: 'L2’s port to H isn’t part of a working bundle, so L2 announces no segment. L1 is alone and becomes the designated forwarder for every VLAN.' }[s.fault], two.flatMap(l => route(0, l, { type: 4, esi: esiOf[l] }, [other(l)])), { elect: true });
    ad = { ...seg };
    add({ none: 'Each leaf also sends two type 1 routes. One says that its cable to the segment is up. The other says that it can deliver VNI 10010 there. L3 now knows that L1 and L2 lead to the same place.',
      esi: 'Each leaf sends its type 1 routes for its own segment ID. L3 sees two segments with one leaf each, and nothing that connects them.',
      lacp: 'L1 sends its type 1 routes. L3 sees a segment with a single leaf.' }[s.fault], two.flatMap(l => [...route(0, l, { type: 1, per: 'es', esi: esiOf[l] }, ['L3']), ...route(1, l, { type: 1, per: 'evi', esi: esiOf[l] }, ['L3'])]));

    const arp = who => ({ arp: who }), flow = n => ({ flow: n });
    if (s.watch === 'in') {
      const ok = ['L1', 'L2'].filter(l => deliver(seg, l, 'L3') === 'yes'); got = ok.length;
      add({ none: 'R asks for H with an ARP broadcast. L3 sends a copy to every leaf with this VNI. L1 delivers it. L2 has a cable to H too, but it isn’t the designated forwarder, so it drops its copy.',
        esi: 'R sends a broadcast. L1 and L2 both believe they are the designated forwarder, so H gets it twice. ARP survives that. A multicast stream arrives at double the rate.',
        lacp: 'R sends a broadcast. Both leaves get a copy. L1 delivers it, and L2 has no working port to deliver it to. Nothing looks wrong, which is the trouble with this mistake.' }[s.fault],
      [dot(0, 'R', 'L3', arp('R')), ...['L1', 'L2'].flatMap(l => tun(1, 'L3', l, arp('R'))), ...['L1', 'L2'].map(l => dot(3, l, 'H', arp('R'), { lost: !ok.includes(l) }))]);
    }
    if (s.watch === 'out') {
      const via = s.fault === 'lacp' ? 'L1' : 'L2', o = other(via), r = deliver(seg, o, via); own = r === 'yes' ? 1 : 0;
      add({ none: 'H sends a broadcast, and its hash picks the cable to L2. L2 copies it to L1 and L3. L1 is the designated forwarder, yet it drops its copy: it came from the tunnel address of L2, which shares the segment, so H already knows this frame.',
        esi: 'H sends a broadcast through L2. L1 gets a copy. It sees no partner in L2, and it is the forwarder of its own segment, so it delivers the frame back to H. If H were a switch, it would now learn its own hosts on the uplink.',
        lacp: 'H can use only its cable to L1. L1 copies the broadcast to L2 and L3. L2 has no working port to H, so nothing comes back. Half of H’s bandwidth is missing.' }[s.fault],
      [dot(0, 'H', via, arp('H')), ...tun(1, via, o, arp('H')), ...tun(1, via, 'L3', arp('H')), dot(3, 'L3', 'R', arp('H')), dot(3, o, 'H', arp('H'), { lost: !own })]);
    }
    if (s.watch === 'uni' || s.watch === 'link' || s.watch === 'leaf') {
      const fail = s.watch !== 'uni'; mac = { from: 'L1', esi: E1 };
      add(`${fail ? `H runs ${VMS} virtual machines. Their frames leave through L1, which announces each address` : 'H sends its first frame through L1. L1 learns the MAC address and announces it'} with a type 2 route. ${{ none: 'The route names the segment, so L2 points the address at its own cable to H.', esi: 'The route names segment …8801, which L2 doesn’t know, so L2 treats H as a host behind L1.', lacp: 'L2 has no working cable to H and sends its own frames for H to L1.' }[s.fault]}`,
        [dot(0, 'H', 'L1', flow(1)), ...route(1, 'L1', { type: 2, esi: E1 }, ['L2', 'L3'])]);
      const send = (k, list, lost) => list.flatMap((l, i) => [dot(k, 'R', 'L3', flow(i + 1)), ...tun(k + 1, 'L3', l, flow(i + 1)), ...(lost.includes(l) ? [] : [dot(k + 3, l, 'H', flow(i + 1))])]);
      if (!fail) {
        const h = hops(mac, ad);
        add({ none: 'R sends two conversations to H. L3 sends one to L1 and the other to L2, although L2 never announced this MAC address. Its type 1 route for the same segment is enough. This is called aliasing.',
          esi: 'R sends two conversations to H. L3 sends both to L1, because L2 announced another segment. Half of the bandwidth toward H stays idle.', lacp: 'R sends two conversations to H. L3 knows one way, L1, and uses it for both.' }[s.fault], send(0, h.length > 1 ? h : ['L1', 'L1'], []));
        if (s.fault === 'esi') { mac = { from: 'L2', esi: E2, seq: 1 }; add('Now H’s hash puts a conversation on its cable to L2. L2 learns the same MAC address, sees that L1 had it, and announces it with sequence number 1. L3 takes it for a machine that has moved. H’s next frame through L1 moves it back, until a leaf calls it a duplicate.', [dot(0, 'H', 'L2', flow(2)), ...route(1, 'L2', { type: 2, esi: E2, seq: 1 }, ['L1', 'L3'])], { flap: true }); }
      } else {
        const link = s.watch === 'link', was = hops(mac, ad); down = link ? 'link' : 'leaf'; delete seg.L1; bundle.L1 = 'down'; if (s.fault === 'lacp') bundle.L2 = 'joining';
        const hit = was.length > 1 ? 'L3 still sends half of the traffic for H to L1, and that half is lost.' : 'L3 still sends everything for H to L1, and all of it is lost.';
        add(`${link ? 'The cable between H and L1 breaks.' : 'L1 loses power.'} ${s.fault === 'lacp' ? 'H loses its only working link and starts LACP with L2.' : 'H sees its port go down and uses the cable to L2 at once.'} ${hit}`,
          was.length > 1 ? [dot(0, 'R', 'L3', flow(1)), dot(0, 'R', 'L3', flow(2)), ...(link ? tun(1, 'L3', 'L1', flow(1)) : [dot(1, 'L3', 'S1', { ...flow(1), sl: 'L3', dl: 'L1' })]), dot(link ? 3 : 2, link ? 'L1' : 'S1', link ? 'H' : 'L1', { ...flow(1), ...(link ? {} : { sl: 'L3', dl: 'L1' }) }, { lost: true }), ...tun(1, 'L3', 'L2', flow(2)), dot(3, 'L2', 'H', flow(2))]
            : [1, 2].flatMap(n => [dot(0, 'R', 'L3', flow(n)), ...(link ? tun(1, 'L3', 'L1', flow(n)) : [dot(1, 'L3', 'S1', { ...flow(n), sl: 'L3', dl: 'L1' })]), dot(link ? 3 : 2, link ? 'L1' : 'S1', link ? 'H' : 'L1', { ...flow(n), ...(link ? {} : { sl: 'L3', dl: 'L1' }) }, { lost: true })]), { broke: true });
        delete ad.L1; delete t4.L1;
        const told = link ? route(0, 'L1', { type: 1, per: 'es', esi: E1, gone: true }, ['L2', 'L3']).concat(route(1, 'L1', { type: 4, esi: E1, gone: true }, ['L2'])) : ['L2', 'L3'].map(l => ({ k: 0, kind: 'slip', from: 'S1', to: l, text: 'withdraw L1', short: '−L1', pk: { under: 'L1' } }));
        const why = link ? `L1 withdraws one type 1 route. That single message makes L3 stop using L1 for all ${VMS} addresses, and the ${VMS} type 2 routes can follow later. This is mass withdrawal.` : `L1 can’t withdraw anything anymore. The spine notices and withdraws the route to L1’s tunnel address, so every EVPN route that points there is unusable at once.`;
        if (s.fault === 'none') add(`${why} L2 is now alone and becomes the designated forwarder.`, told);
        else add(`${link ? 'L1 withdraws its type 1 route, so L3 stops using L1 at once.' : 'The spine withdraws the route to L1’s tunnel address, so L3 stops using L1.'} But no other leaf belongs to this segment, so L3 has nowhere to send frames for H. ${s.fault === 'esi' ? `All ${VMS} machines are unreachable until L2 has heard each one.` : 'L2 has to bundle its port, announce the segment and wait for the election first.'}`, told);
        mac = { from: 'L2', esi: s.fault === 'lacp' ? E1 : esiOf.L2 }; seg.L2 = esiOf.L2; ad.L2 = esiOf.L2; t4.L2 = esiOf.L2; bundle.L2 = 'in the bundle';
        add(s.fault === 'none' ? `Everything arrives through L2, with half the bandwidth. L2 hears the machines itself by now and announces them, so nothing depends on L1’s old routes.`
          : `L2 ${s.fault === 'esi' ? 'hears the machines one after another and announces' : 'has its port up, hears the machines and announces'} each address. H is reachable again. ${s.fault === 'esi' ? 'Until today nobody knew about the wrong digit.' : 'The outage lasted seconds rather than a fraction of one.'}`,
        [dot(0, 'H', 'L2', flow(1)), ...route(1, 'L2', { type: 2, esi: esiOf.L2 }, ['L3']), ...send(3, ['L2'], [])]);
      }
    }
    let T = 0; steps.forEach(x => { x.n = Math.max(...x.legs.map(l => l.k)) + 1; x.d = Math.max(2.6, x.n * 1.05 + 0.5); x.t = T; T += x.d; });
    return { s, steps, T, esiOf };
  }
  const api = { E1, E2, VLAN, VNI, VMS, VTEP, LID, forwarder, mates, deliver, hops, esi };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.FabricEsi = api;
})(typeof self !== 'undefined' ? self : this);
