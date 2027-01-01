/* One Kubernetes service with an outside address, two nodes and three pods. No drawing code.
   svc({ policy, ready, route, node }): policy is externalTrafficPolicy, 'Cluster' or 'Local'. ready: does P3, the only pod on N2, pass its readiness check?
   route: 'bgp' (MetalLB announces from each node) or 'static' (two static routes on TOR). node: where TOR's hash would send this connection.
   Rules: Kubernetes' virtual IP reference for kube-proxy, MetalLB's BGP mode, and the lab k8s-fabric. */
(function (root) {
  const IP = { C: '172.16.9.10', TOR: '10.1.0.1', N1: '10.1.0.11', N2: '10.1.0.12', VIP: '198.51.100.100', P1: '10.244.1.5', P2: '10.244.1.6', P3: '10.244.2.7' };
  const BR = { N1: '10.244.1.1', N2: '10.244.2.1' }, HOME = { P1: 'N1', P2: 'N1', P3: 'N2' }, AS = { TOR: 65000, N: 65001 }, CP = 40001, SP = 45001, PORT = 80, ISN = { ask: 1000, ans: 5000 };
  const pct = x => Math.round(x * 1000) / 10;

  function svc(s) {
    const local = s.policy === 'Local', pods = ['P1', 'P2', ...(s.ready ? ['P3'] : [])], on = n => pods.filter(p => HOME[p] === n);
    const announces = n => s.route === 'static' || !local || on(n).length > 0, nodes = ['N1', 'N2'].filter(announces), node = nodes.includes(s.node) ? s.node : nodes[0];
    /* Each node gets an equal share of the connections, because TOR counts nodes and not pods. */
    const share = { P1: 0, P2: 0, P3: 0, lost: 0 };
    for (const n of nodes) { const c = local ? on(n) : pods; if (!c.length) share.lost += 1 / nodes.length; c.forEach(p => (share[p] += 1 / nodes.length / c.length)); }
    for (const k in share) share[k] = pct(share[k]);
    const ev = [], st = { paths: [], sees: '', pod: '', entry: '', dead: '' };
    const add = (e, note, set = {}) => { Object.assign(st, set); ev.push({ ...e, note, st: JSON.parse(JSON.stringify(st)) }); };
    const tcp = (way, seg, note, set, lost) => add({ kind: 'tcp', way, seg, lost: !!lost }, note, set);

    if (s.route === 'bgp') add({ kind: 'bgp', moves: [{ from: 'N1', to: 'TOR' }, { from: 'N2', to: 'TOR' }] }, `MetalLB runs a BGP speaker on each node. Both announce the service address, ${IP.VIP}/32, and TOR has two equal paths.`, { paths: ['N1', 'N2'] });
    else add({ kind: 'note' }, `Somebody has written two static routes for ${IP.VIP} on TOR, one to each node. They stay as long as the links are up. They know nothing about pods.`, { paths: ['N1', 'N2'] });
    if (!s.ready) {
      const why = 'P3 fails its readiness check, so Kubernetes takes it off the service’s list of endpoints.';
      if (local && s.route === 'bgp') add({ kind: 'bgp', gone: true, moves: [{ from: 'N2', to: 'TOR' }] }, `${why} N2 has no other pod for this service. With the policy Local, its speaker withdraws the route. The BGP session itself stays up.`, { paths: ['N1'] });
      else add({ kind: 'note' }, `${why} ${local ? 'N2 has no pod left, but a static route can’t know that. TOR goes on sending N2 half of the connections.' : s.route === 'bgp' ? 'N2 keeps announcing the address. With the policy Cluster, it can pass connections on to N1’s pods.' : 'With the policy Cluster that is harmless, because N2 can pass connections on to N1’s pods.'}`);
    }
    const forced = node !== s.node, q = { src: IP.C, dst: IP.VIP, sport: CP, dport: PORT };
    const ASK = { flags: 'SYN', seq: ISN.ask, dir: 'ask' }, ANS = { flags: 'SYN, ACK', seq: ISN.ans, ack: ISN.ask + 1, dir: 'ans' };
    const pod = local ? on(node)[0] : node === 'N2' ? 'P1' : s.ready ? 'P3' : 'P2';
    tcp(['C', 'TOR', node], { ...q, ttl: 63, ...ASK }, `C connects to ${IP.VIP}. ${forced ? `TOR has only one path left, to ${node}.` : `TOR’s hash picks ${node}.`} No interface anywhere has the address ${IP.VIP}. It exists only in the rules that kube-proxy writes on every node.${pod ? '' : ` ${node} finds no pod of its own behind this service. The policy Local forbids it to use ${node === 'N2' ? 'N1' : 'N2'}’s, so it drops the packet.`}`, pod ? {} : { dead: 'at ' + node }, !pod);
    if (!pod) return end(false, `C gets a timeout, and so does about half of everybody else. TOR’s routes, the pods on N1 and the links all look fine. Only something that checks each node’s endpoints can withdraw the route in time.`);
    const far = HOME[pod] !== node, other = HOME[pod], src = local ? IP.C : far ? IP[node] : BR[node], sport = local ? CP : SP;
    const toPod = far ? [node, 'TOR', other, pod] : [node, pod], home = [...toPod].reverse();
    const entry = `src=${IP.C} dst=${IP.VIP} sport=${CP} dport=${PORT} src=${IP[pod]} dst=${src} sport=${PORT} dport=${sport}`;
    tcp(toPod, { src, dst: IP[pod], sport, dport: PORT, ttl: 62, ...ASK }, local ? `${node} picks one of its own pods, ${pod}, and rewrites only the destination. The source is still ${IP.C}.`
      : far ? `${node} picks ${pod} at random from all ready pods, and ${pod} runs on ${other}. So the packet goes out again through the same rack. ${node} also puts its own address in as the source. Otherwise ${pod}’s answer would go straight to C and skip ${node}, which has to undo the change.`
      : `${node} picks ${pod} at random from all ready pods. This one happens to run on ${node} itself. The source changes all the same, here to ${src}, ${node}’s address on the pod bridge.`, { sees: src, pod, entry });
    tcp(home, { src: IP[pod], dst: src, sport: PORT, dport: sport, ttl: 64, ...ANS }, local ? `${pod} answers C’s address and hands the packet to its gateway, which is ${node}. So the answer has to pass the node that changed the destination.` : far ? `${pod} answers the address it saw, and that is ${node}. The source change has done its work.` : `${pod} answers ${node}.`);
    tcp([node, 'TOR', 'C'], { src: IP.VIP, dst: IP.C, sport: PORT, dport: CP, ttl: local || !far ? 63 : 62, ...ANS }, `${node} undoes its changes. The answer comes from ${IP.VIP}, the address C called.`);
    const shares = pods.map(p => `${p} ${share[p]}%`).join(', ');
    return end(true, local ? (share.lost ? `This connection works, because it landed on N1. TOR sends the other half to N2, where it is dropped. Users report that every second try hangs.` : `It works, and ${pod} logs the real client, ${IP.C}. ${s.ready ? `TOR shares connections among nodes, not pods, so P3 carries as much as P1 and P2 together: ${shares}.` : 'N1 carries everything now, and the session with N2 is still Established.'}`)
      : `It works, but ${pod} logs ${src} instead of the client. ${far ? 'The traffic crossed the rack twice more, and N1 and N2 both carried it.' : 'Any other connection may cross to the other node.'} In return, the load is even: ${shares}.`);
    function end(works, note) { add({ kind: 'end' }, note); return { s, ev, n: ev.length, works, share, nodes, node, pods, pod, local }; }
  }
  const api = { IP, BR, HOME, AS, CP, SP, PORT, svc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.HostnetSvc = api;
})(typeof self !== 'undefined' ? self : this);
