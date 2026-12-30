/* Troubleshooting: one network, eight possible causes, and the answer that each test gives for each of them. No DOM.
   A cause stays possible as long as it would have given the same answers as the ones the reader got. */
(function (root) {
  const CAUSES = {
    vlan: { short: 'Access VLAN', text: 'A’s port is in the wrong VLAN', fix: 'You put A’s port into VLAN 10' },
    trunk: { short: 'Trunk', text: 'VLAN 10 isn’t allowed on the trunk', fix: 'You add VLAN 10 to the trunk' },
    gw: { short: 'Default gateway', text: 'A has a wrong default gateway', fix: 'You correct A’s default gateway' },
    route: { short: 'Route to B', text: 'R3 doesn’t advertise B’s network', fix: 'You make R3 advertise 10.0.30.0/24' },
    back: { short: 'Route back to A', text: 'R1 doesn’t advertise VLAN 10', fix: 'You make R1 advertise 10.0.10.0/24' },
    acl: { short: 'ACL', text: 'An ACL drops web traffic from VLAN 10', fix: 'You remove the deny line from the ACL on R3' },
    dns: { short: 'DNS record', text: 'The name points to a wrong address', fix: 'You correct the DNS record' },
    mtu: { short: 'MTU', text: 'Full-size packets are lost between R2 and R3', fix: 'You set the MTU between R2 and R3 back to 1500' },
  };
  const ALL = Object.keys(CAUSES), TICKETS = ['back', 'dns', 'trunk', 'mtu', 'gw', 'acl', 'vlan', 'route'], FIX = 5;
  const local = f => ['vlan', 'trunk', 'gw'].includes(f), lost = f => ['route', 'back'].includes(f);
  const B = '10.0.30.80', NAME = 'portal.example';
  const HERE = 'From 10.0.10.11 icmp_seq=1 Destination Host Unreachable';
  const ospf = (net, metric, from, via, port) => [`Routing entry for ${net}`, `  Known via "ospf 1", distance 110, metric ${metric}, type intra area`, `  * ${via}, from ${from}, 01:12:09 ago, via ${port}`];
  const reply = (host, n) => [`${n} bytes from ${host}: icmp_seq=1 ttl=${host === B ? 61 : 255} time=1.2 ms`, '1 packets transmitted, 1 received, 0% packet loss'];

  /* of(cause) is the answer: a class, a sentence and the output. Two causes with the same class can't be told apart by this test.
     A cause of undefined is the healthy network. far is how far along the path the test proves that packets get through. */
  const TESTS = {
    page: { at: 'A', label: 'Open the page', cost: 1, cmd: `curl -m 10 https://${NAME}`, ask: 'You open the page on A, to see the fault yourself. The error message matters more than the word “down”.',
      of: f => local(f) || f === 'back' ? ['name', 'A can’t even turn the name into an address. That doesn’t mean that DNS is at fault: the DNS server is behind R2, so any broken path looks like this.', [`curl: (28) Resolving timed out after 10000 milliseconds`]]
        : f === 'mtu' ? ['hangs', 'The connection opens and then nothing arrives. So small packets make it in both directions, and the full-size ones that carry the page don’t.', ['* Connected to portal.example (10.0.30.80) port 443', '* Request completely sent off', 'curl: (28) Operation timed out after 10000 milliseconds with 0 bytes received']]
        : f ? ['timeout', 'The name resolves, but no connection opens. A path, a filter or the address itself can be at fault.', ['curl: (28) Connection timed out after 10000 milliseconds']] : ['ok', 'The page opens.', ['<!doctype html><title>Portal</title>'], 'B'] },
    compare: { at: 'C', label: 'Open the page', cost: 3, cmd: `curl -m 10 https://${NAME}`, ask: 'You ask a user on C, in VLAN 20, to open the same page. It takes a phone call, but who else is affected is worth it.',
      of: f => ['route', 'dns'].includes(f) ? ['timeout', 'C fails too. So the fault is in something that both share.', ['curl: (28) Connection timed out after 10000 milliseconds']]
        : f === 'mtu' ? ['hangs', 'C connects and gets no page either. The fault is in something that both share, and small packets pass.', ['* Connected to portal.example (10.0.30.80) port 443', 'curl: (28) Operation timed out after 10000 milliseconds with 0 bytes received']]
        : ['ok', 'It works from C. B, its name and its network are fine, so the fault belongs to A or to VLAN 10.', ['<!doctype html><title>Portal</title>'], 'B'] },
    gate: { at: 'A', label: 'Ping R1', cost: 1, cmd: 'ping -c 1 10.0.10.1', ask: 'You ping R1’s address in A’s own subnet. That tests the switch and nothing beyond it.',
      of: f => ['vlan', 'trunk'].includes(f) ? ['no', 'No answer from A’s own subnet. The routers further on don’t matter yet.', [HERE, '1 packets transmitted, 0 received, +1 errors, 100% packet loss']] : ['ok', 'R1 answers, so the cable, the VLAN and the trunk are fine. It says nothing about A’s gateway setting, because A doesn’t need it for its own subnet.', reply('10.0.10.1', 64), 'R1'] },
    ping: { at: 'A', label: 'Ping B', cost: 1, cmd: `ping -c 1 ${B}`, ask: 'You ping B by its address. That leaves out the name, the web port and large packets, all at once.',
      of: f => local(f) ? ['local', 'A reports the error itself: it gets no ARP answer from its gateway. The packet never left the subnet.', [HERE, '1 packets transmitted, 0 received, +1 errors, 100% packet loss']]
        : lost(f) ? ['silent', 'Silence. The packet left the subnet, and either it or its answer was lost further on.', ['1 packets transmitted, 0 received, 100% packet loss']] : ['ok', 'B answers. Routing works in both directions, so look at the name, at filters and at packet size.', reply(B, 64), 'B'] },
    big: { at: 'A', label: 'Ping B, full size', cost: 1, cmd: `ping -c 1 -M do -s 1472 ${B}`, ask: 'You ping B with 1500-byte packets that must not be fragmented.',
      of: f => local(f) ? ['local', 'A gets no ARP answer from its gateway. The size makes no difference here.', [HERE, '1 packets transmitted, 0 received, +1 errors, 100% packet loss']]
        : lost(f) || f === 'mtu' ? ['silent', 'Silence. That alone doesn’t point to the size. It does if a small ping gets an answer.', ['1 packets transmitted, 0 received, 100% packet loss']] : ['ok', 'B answers a full-size packet. The path is fine for any size.', reply(B, 1480), 'B'] },
    trace: { at: 'A', label: 'Trace to B', cost: 2, cmd: `traceroute -n ${B}`, ask: 'You trace the path to B. Each router that drops a packet with an expired TTL reports back, if it knows the way back.',
      of: f => local(f) ? ['none', 'Not even the first router shows up. The fault is before R1.', ['traceroute to 10.0.30.80, 30 hops max', ' 1  10.0.10.11  3061.2 ms !H']]
        : lost(f) ? ['one', 'R1 answers and then nobody does. It’s tempting to blame the way to B. But if R2 has no route back to A, it looks exactly the same.', ['traceroute to 10.0.30.80, 30 hops max', ' 1  10.0.10.1  0.6 ms', ' 2  *', ' 3  *', ' 4  *'], 'R1']
          : ['full', 'Every hop answers, B included. Routing works both ways.', ['traceroute to 10.0.30.80, 30 hops max', ' 1  10.0.10.1  0.6 ms', ' 2  10.0.12.2  0.9 ms', ' 3  10.0.23.3  1.1 ms', ' 4  10.0.30.80  1.3 ms'], 'B'] },
    dig: { at: 'A', label: 'Look up the name', cost: 1, cmd: `dig +short ${NAME}`, ask: 'You ask DNS for the address of portal.example.',
      of: f => local(f) || f === 'back' ? ['none', 'No answer. The DNS server is behind R2, so this tests the path as much as it tests DNS.', [';; communications error to 10.0.40.53#53: timed out']]
        : f === 'dns' ? ['wrong', 'DNS answers with 10.0.30.90. Compare it with the address that B really has, 10.0.30.80.', ['10.0.30.90'], 'N'] : ['right', 'DNS answers with 10.0.30.80, which is right. The path to R2 works in both directions.', [B], 'N'] },
    tcp: { at: 'A', label: 'Open port 443', cost: 1, cmd: `nc -vz -w 3 ${B} 443`, ask: 'You open a TCP connection to port 443 on B’s address, without the name and without loading a page.',
      of: f => local(f) ? ['local', 'A gets no ARP answer from its gateway.', [`nc: connect to ${B} port 443 (tcp) failed: No route to host`]]
        : lost(f) || f === 'acl' ? ['silent', 'Timed out. Something on the way drops it without a word. Compare it with a ping to the same address.', [`nc: connect to ${B} port 443 (tcp) timed out`]] : ['ok', 'The port opens. Routing is fine, and no filter is in the way.', [`Connection to ${B} 443 port [tcp/https] succeeded!`], 'B'] },
    conf: { at: 'A', label: 'Show its settings', cost: 1, cmd: 'ip route', ask: 'You look at A’s own settings.',
      of: f => f === 'gw' ? ['bad', 'The default gateway is 10.0.10.254. No device has that address. R1 is 10.0.10.1.', ['default via 10.0.10.254 dev eth0', '10.0.10.0/24 dev eth0 proto kernel scope link src 10.0.10.11']] : ['fine', 'The address and the default gateway are right.', ['default via 10.0.10.1 dev eth0', '10.0.10.0/24 dev eth0 proto kernel scope link src 10.0.10.11']] },
    ports: { at: 'S1', badge: 'VLANs', label: 'Show the VLANs', cost: 2, cmd: 'show vlan brief', ask: 'You log in to S1 and check which VLAN A’s port, Gi0/1, is in.',
      of: f => (f === 'vlan' ? ['bad', 'Gi0/1 is in VLAN 20, together with C. A belongs in VLAN 10.', ['VLAN Name          Status    Ports', '10   USERS         active', '20   STAFF         active    Gi0/1, Gi0/2']] : ['fine', 'Gi0/1 is in VLAN 10, where it belongs.', ['VLAN Name          Status    Ports', '10   USERS         active    Gi0/1', '20   STAFF         active    Gi0/2']]) },
    trunk: { at: 'S1', badge: 'trunk', label: 'Show the trunk', cost: 2, cmd: 'show interfaces trunk | begin allowed on', ask: 'You log in to S1 and check which VLANs may use the trunk to R1.',
      of: f => f === 'trunk' ? ['bad', 'Only VLAN 20 is allowed. VLAN 10 ends on this switch.', ['Port        Vlans allowed on trunk', 'Gi0/24      20']] : ['fine', 'Both VLANs are allowed.', ['Port        Vlans allowed on trunk', 'Gi0/24      10,20']] },
    r1: { at: 'R1', badge: 'to B', label: 'Route to B', cost: 2, cmd: `show ip route ${B}`, ask: 'You log in to R1 and look for its route to B.',
      of: f => f === 'route' ? ['bad', 'R1 has no route to B’s network. Now ask who should have announced it.', ['% Subnet not in table']] : ['fine', 'R1 knows the way to B. That is one direction out of two.', ospf('10.0.30.0/24', 3, '10.255.0.3', '10.0.12.2', 'GigabitEthernet0/1')] },
    r2: { at: 'R2', badge: 'to A', label: 'Route back to A', cost: 2, cmd: 'show ip route 10.0.10.11', ask: 'You log in to R2 and look for the way back to A.',
      of: f => f === 'back' ? ['bad', 'R2 has no route to VLAN 10. Packets from A get there, and the answers don’t come back.', ['% Subnet not in table']] : ['fine', 'R2 knows the way back to A.', ospf('10.0.10.0/24', 2, '10.255.0.1', '10.0.12.1', 'GigabitEthernet0/0')] },
    r2mtu: { at: 'R2', badge: 'MTU', label: 'Show the MTU', cost: 2, cmd: 'show ip interface Gi0/1 | include MTU|unreachables', ask: 'You log in to R2 and check the interface toward R3.',
      of: f => f === 'mtu' ? ['bad', 'The MTU is 1400, and the router doesn’t tell anybody when it drops a larger packet.', ['  MTU is 1400 bytes', '  ICMP unreachables are never sent']] : ['fine', 'The MTU is 1500, as everywhere else.', ['  MTU is 1500 bytes', '  ICMP unreachables are never sent']] },
    r3: { at: 'R3', badge: 'ACL', label: 'Show the ACL', cost: 2, cmd: 'show ip access-lists TO-SERVERS', ask: 'You log in to R3 and read the access list in front of B.',
      of: f => f === 'acl' ? ['bad', 'Line 10 denies web traffic from VLAN 10, and its counter goes up each time A tries.', ['Extended IP access list TO-SERVERS', '    10 deny tcp 10.0.10.0 0.0.0.255 any eq 443 (37 matches)', '    20 permit ip any any (90214 matches)']] : ['fine', 'Nothing here stops A.', ['Extended IP access list TO-SERVERS', '    20 permit ip any any (90214 matches)']] },
    r3back: { at: 'R3', badge: 'to A', label: 'Route back to A', cost: 2, cmd: 'show ip route 10.0.10.11', ask: 'You log in to R3 and look for the way back to A.',
      of: f => f === 'back' ? ['bad', 'R3 has no route to VLAN 10, so B’s answers end here. R3 only repeats what it hears, so look at R1, where the network begins.', ['% Subnet not in table']] : ['fine', 'R3 knows the way back to A.', ospf('10.0.10.0/24', 3, '10.255.0.1', '10.0.23.2', 'GigabitEthernet0/0')] },
  };
  const AT = ['A', 'C', 'S1', 'R1', 'R2', 'R3'], at = x => Object.keys(TESTS).filter(k => TESTS[k].at === x);
  const answer = (test, f) => { const [cls, say, out, far] = TESTS[test].of(f); return { cls, say, out, far }; };

  /* log: [{ test }] or [{ fix: cause }]. Once the right fix is in, the network is healthy. */
  function replay(cause, log) {
    let left = ALL, now = cause, t = 0; const steps = [];
    for (const e of log) {
      const cost = e.test ? TESTS[e.test].cost : FIX, before = left; let r;
      if (e.test) { r = answer(e.test, now); if (now) left = left.filter(c => answer(e.test, c).cls === r.cls); }
      else if (e.fix === now) { now = undefined; left = [e.fix]; r = { ...answer('page'), solved: true }; }
      else { r = now ? answer('page', now) : answer('page'); left = left.filter(c => c !== e.fix); }
      steps.push({ ...e, ...r, a: t, b: t + cost, before, left, out: r.out, done: !now }); t += cost;
    }
    return { steps, left, minutes: t, solved: !now };
  }
  /* The next test is the one that leaves the fewest causes on average. The cheaper one wins a tie. */
  function suggest(left, used = []) {
    let best = null;
    for (const k of Object.keys(TESTS)) {
      if (used.includes(k)) continue;
      const n = {}; left.forEach(c => { const x = answer(k, c).cls; n[x] = (n[x] || 0) + 1; });
      const rest = Object.values(n).reduce((a, x) => a + x * x, 0) / left.length;
      if (rest < left.length && (!best || rest < best.rest - 1e-9 || (Math.abs(rest - best.rest) < 1e-9 && TESTS[k].cost < TESTS[best.test].cost))) best = { test: k, rest };
    }
    return best;
  }
  function method(cause) { const log = [{ test: 'page' }]; for (;;) { const r = replay(cause, log); if (r.left.length === 1) return log; log.push({ test: suggest(r.left, log.map(e => e.test)).test }); } }
  const list = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  /* What is said at minute t: first what you do, then what came out and what it rules out. */
  function note(steps, i, half) {
    const s = steps[i];
    if (s.test) {
      if (!half) return TESTS[s.test].ask;
      const gone = s.before.filter(c => !s.left.includes(c)).length;
      return s.say + (s.done ? '' : s.left.length === 1 && gone ? ' Only one cause is left.' : gone ? ` ${s.left.length} causes are left.` : ' It rules nothing out.');
    }
    if (!half) return `${CAUSES[s.fix].fix}, and test again. That takes ${FIX} minutes.`;
    if (!s.solved) return s.done ? 'The page still opens. This wasn’t broken, so undo the change.' : 'The page still doesn’t open. That wasn’t the cause, so undo this change before you try anything else.';
    const n = steps.slice(0, i).filter(x => x.test).length, m = method(s.fix).length, guess = s.before.length > 1;
    return `The page opens, after ${s.b} minutes and ${n} ${n === 1 ? 'test' : 'tests'}. ${guess ? `But ${s.before.length} causes were still possible, so this was a lucky guess.` : `Halving the list each time needs ${m}.`} Ask the user to confirm, then write down the cause.`;
  }
  const api = { CAUSES, ALL, TICKETS, TESTS, AT, FIX, B, NAME, at, answer, replay, suggest, method, note, local };
  if (typeof module !== 'undefined') module.exports = api; else root.Trouble = api;
})(typeof self !== 'undefined' ? self : this);
