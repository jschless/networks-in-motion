/* One web request between pods on two nodes, over an overlay or routed. No drawing code.
   pods({ net, mtu, path }): net 'overlay' (VXLAN between the nodes) or 'routed'. mtu: the pods' interface MTU, 1450, 1500 or 8950.
   path: 'all1500', 'all9000' (the switch takes 9216), 'mixed' (the nodes say 9000, the switch port takes 1500) or 'acl' (1500, and the switch drops UDP 4789).
   Nodes are routers, so they answer a packet that is too big with ICMP. SW1 is a layer 2 switch, so it drops a frame that is too big and says nothing.
   The MTU outcomes were compared with a Linux kernel. */
(function (root) {
  const IP = { P1: '10.244.1.5', P3: '10.244.2.7', N1: '10.1.0.11', N2: '10.1.0.12', GW: '10.244.2.1' }, VXLAN = 50, CP = 40001, PORT = 80, ISN = { ask: 1000, ans: 5000 };
  const NODE = { all1500: 1500, all9000: 9000, mixed: 9000, acl: 1500 }, SW = { all1500: 1500, all9000: 9216, mixed: 1500, acl: 1500 };
  const GET = ['GET /big HTTP/1.1', 'Host: p3'], req = GET.join('\r\n').length + 4, n = x => x.toLocaleString('en-US');
  const WAY = ['P1', 'N1', 'SW1', 'N2', 'P3'], BACK = [...WAY].reverse();

  function pods(s) {
    const over = s.net === 'overlay', node = NODE[s.path], sw = SW[s.path], exit = over ? node - VXLAN : node, mss = s.mtu - 40, ev = [], st = { inner: 0, outer: 0, size: '', dead: '', got: 'nothing' };
    const wire = x => x + (over ? VXLAN : 0), blocked = over && s.path === 'acl';
    const add = (e, note, set = {}) => { Object.assign(st, set); ev.push({ ...e, note, st: { ...st } }); };
    const end = (works, note) => { add({ kind: 'end' }, note); return { s, ev, n: ev.length, works, exit, node, sw, mss, over, wire }; };
    const send = (what, size, note, set = {}, lost) => add({ kind: what, way: ['syn', 'get'].includes(what) ? WAY : BACK, size, lost: lost || '' }, note, { inner: size, outer: wire(size), ...set });
    const carry = over ? 'N1 wraps it in VXLAN for N2, which adds 50 bytes' : 'N1 has a route to 10.244.2.0/24 through N2, so the packet travels as it is, with the pods’ own addresses';
    send('syn', 44, `P1 opens a connection to P3. ${carry}. ${blocked ? 'SW1 has an access list that doesn’t know UDP port 4789, and drops it.' : `The SYN carries P1’s largest segment, ${n(mss)} bytes, which comes from its interface MTU of ${n(s.mtu)}.`}`, blocked ? { dead: 'SW1, by the access list' } : {}, blocked && 'SW1');
    if (blocked) {
      send('syn', 44, 'P1 tries again a second later, with the same result.', {}, 'SW1');
      return end(false, 'P1 reports a timeout. N1 and N2 can ping each other and SSH works, so the nodes look healthy. Only traffic between pods on different nodes is dead, whatever its size. The port to open is 4789 or 8472, depending on the network plugin.');
    }
    send('synack', 44, `P3 answers. Both ends have now agreed on segments of up to ${n(mss)} bytes. Neither has asked whether the path can carry them.`, { got: 'the connection' });
    send('get', 40 + req, 'P1 asks for a large page. The request is small, so it gets through.', {});
    const big = s.mtu, fits = big <= exit, tooWide = z => wire(z) > sw;
    let size = big;
    if (!fits) {
      add({ kind: 'big', way: BACK, size, lost: 'N2' }, `P3 fills a packet of ${n(size)} bytes. N2 has to send it ${over ? `through the tunnel, where only ${n(exit)} bytes fit` : `out of an interface with an MTU of ${n(exit)}`}. The packet says “don’t fragment”, so N2 drops it.`, { inner: size, outer: 0, dead: 'N2, too big' });
      size = exit;
      add({ kind: 'icmp', way: ['N2', 'P3'], mtu: exit }, `N2 is a router, so it tells P3 why: fragmentation needed, MTU ${n(exit)}. This is path MTU discovery at work. If a firewall or a network policy drops this message, P3 never learns it, and the connection hangs.`, { dead: '' });
    }
    if (tooWide(size)) {
      const w = wire(size), list = over ? `P3 sends ${n(size)} bytes, and N2 adds 50 and puts ${n(w)} on the wire.` : `P3 sends ${n(size)} bytes, and N2 passes them on.`;
      send('big', size, `${list} N2 thinks that ${n(node)} bytes are fine. The port on SW1 takes only ${n(sw)}. SW1 is a switch, not a router, so it drops the frame and tells nobody.`, { dead: 'SW1, too big' }, 'SW1');
      send('big', size, 'P3 hears nothing and sends the same bytes again, in the same size, with longer and longer pauses. Each copy dies at the same place.', {}, 'SW1');
      return end(false, 'The connection opens and then hangs. Pings work, health checks work, small pages work. Ping with the full size and “don’t fragment” to find it, and look for a counter of oversized frames on the switch.');
    }
    send('big', size, fits ? `P3 sends a full packet of ${n(size)} bytes. ${over ? `With the tunnel header it is ${n(wire(size))} on the wire` : 'It is no larger on the wire'}, and that fits everywhere.` : `P3 sends again in packets of ${n(size)} bytes, ${over ? `which are ${n(wire(size))} on the wire. They fit` : 'and they fit'}.`, { got: 'the page', dead: '' });
    return end(true, !fits ? 'It works, but only thanks to one ICMP message for each pod and destination. Give the pods the right MTU and the question never comes up.'
      : over && size < exit ? `It works, and it would work with bigger packets, too. ${s.path === 'mixed' ? 'Small pods hide the wrong switch port. It shows up on the day somebody raises the pods’ MTU.' : `The nodes can send ${n(node)} bytes, and the pods fill only ${n(wire(size))} of them.`}`
      : over ? `It works. The pods’ MTU is ${n(size)}, and the fabric carries 50 bytes more. That difference is the whole secret of an overlay’s MTU.`
      : size < 1500 ? 'It works. Without a tunnel the pods could use 1,500, so they give away 50 bytes in each packet.' : 'It works, and nothing is added. The price is that the network between the nodes sees pod addresses and has to know or ignore them.');
  }
  const api = { IP, VXLAN, CP, PORT, ISN, GET, req, NODE, SW, pods, MTUS: [1450, 1500, 8950], PATHS: Object.keys(NODE) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.HostnetPods = api;
})(typeof self !== 'undefined' ? self : this);
