/* One TCP connection to or inside a cloud network, and everything that judges it. No drawing here.
   RemoteCloud.run({ flow, fault }) returns { ev, checks, works, log }. flow: 'office' | 'tier' | 'peer' | 'hop' | 'edge'. fault: 'none' | 'sg' | 'acl' | 'route'.
   Each event: { path, pkt: 'syn' | 'synack' | null, lostAt, note, upto }. upto is how many checks are decided. */
(function (root) {
  const NET = { office: '10.20.0.0/16', A: '10.50.0.0/16', B: '10.51.0.0/16', C: '10.52.0.0/16' };
  const HOST = { O: { ip: '10.20.1.10', net: 'office', what: 'PC in the office' }, W: { ip: '10.50.1.10', net: 'A', sub: 'web', subnet: '10.50.1.0/24' }, D: { ip: '10.50.2.10', net: 'A', sub: 'data', subnet: '10.50.2.0/24' }, B: { ip: '10.51.1.10', net: 'B', sub: 'app', subnet: '10.51.1.0/24' }, C: { ip: '10.52.1.10', net: 'C', sub: 'app', subnet: '10.52.1.0/24' } };
  const FLOW = { office: ['O', 'W', 443], tier: ['W', 'D', 5432], peer: ['W', 'B', 443], hop: ['W', 'C', 443], edge: ['O', 'B', 443] }, EPH = 51000;
  const ROUTER = { A: 'RA', B: 'RB', C: 'RC' };
  /* The route table of each network. The fault removes the way back to the sender. */
  function routes(net, s) {
    const all = { A: [[NET.A, 'local'], [NET.office, 'GW, by BGP'], [NET.B, 'peering to B'], [NET.C, 'peering to B']], B: [[NET.B, 'local'], [NET.A, 'peering to A'], [NET.C, 'peering to C']], C: [[NET.C, 'local'], [NET.B, 'peering to B']] }[net];
    const [from, to] = FLOW[s.flow], gone = s.fault === 'route' && HOST[to].net === net ? NET[HOST[from].net] : null;
    return all.filter(([n, v]) => n !== gone || v === 'local').filter(([n]) => net !== 'A' || n !== NET.C || s.flow === 'hop');
  }
  function run(s) {
    const [f, t, port] = FLOW[s.flow], F = HOST[f], T = HOST[t], ev = [], checks = [], log = [], m = { ev, checks, log, s, from: f, to: t, port, works: false, why: '' };
    const check = (where, rule, result = 'passes') => checks.push({ where, rule, result });
    const add = (path, pkt, note, x = {}) => ev.push({ path, pkt, note, upto: checks.length, logged: log.length, ...x });
    const rec = (dir, ok) => log.push(dir === 'in' ? [F.ip, T.ip, EPH, port, ok] : [T.ip, F.ip, port, EPH, ok]);
    const end = (why, works = false) => { m.why = why; m.works = works; return m; };
    const rt = ROUTER[T.net];
    const into = f === 'O' ? ['GW', rt, t] : [rt, t], range = F.net === 'office' ? NET.office : F.subnet;

    /* ---- The way there ---- */
    if (f === 'O') {
      add(['O', 'R1', 'GW'], 'syn', `The PC in the office opens a connection to ${T.ip}. ${s.flow === 'office' ? 'R1 learned 10.50.0.0/16 by BGP and sends the packet through an IPsec tunnel.' : 'R1 has a static route for VPC B, which points into the same tunnel. Somebody thought that A would pass it on.'}`);
      if (s.flow === 'edge') { check('GW, route', `${NET.B} isn’t VPC A`, 'dropped'); add(['GW', 'RA'], 'syn', 'GW belongs to VPC A and delivers only to addresses in VPC A. The peering to B is for A’s own servers, not for visitors. The packet is dropped.', { lostAt: 0 }); return end('edge'); }
      check('GW, route', `${NET.A} is local`);
    } else {
      check(`Security group of ${f}, out`, 'all traffic'); check(`Network ACL of subnet ${F.sub}, out`, 'all traffic');
      const r = s.flow === 'tier' ? 'local' : 'peering to B'; check('Route table of A', `${NET[T.net]}: ${r}`);
      if (s.flow === 'tier') add([f, 'RA'], 'syn', 'W opens a connection to the database in another subnet. The route for the whole VPC, 10.50.0.0/16, is called local. Every table has it, and you can’t delete it.');
      else add([f, 'RA', 'RB'], 'syn', `W opens a connection to ${T.ip}. Someone added a route for ${NET[T.net]} that points to the peering, so the packet reaches VPC B.`);
      if (s.flow === 'hop') { check('Peering, into B', `${NET.C} isn’t VPC B`, 'dropped'); add(['RB', 'RC'], 'syn', 'VPC B is peered with C, and its table has a route to C. Still the packet ends here. A peering accepts only packets for addresses in the peer itself, so B can’t be a transit network.', { lostAt: 0 }); return end('hop'); }
    }
    check(`Network ACL of subnet ${T.sub}, in`, `TCP ${port} allowed`);
    if (s.fault === 'sg') { check(`Security group of ${t}, in`, `no rule for ${port}`, 'dropped'); rec('in', false); add(into, 'syn', `The network ACL lets the packet into the subnet. The security group of ${t} has no rule for TCP ${port} from ${range}, so the packet is dropped. The sender hears nothing and times out.`, { lostAt: into.length - 2 }); return end('sg'); }
    check(`Security group of ${t}, in`, `TCP ${port} from ${range}`); rec('in', true);
    add(into, 'syn', `The network ACL of the subnet allows TCP ${port}, and so does the security group of ${t}. The security group also remembers the connection.`);

    /* ---- The way back ---- */
    check(`Security group of ${t}, out`, 'known connection');
    if (s.fault === 'acl') { check(`Network ACL of subnet ${T.sub}, out`, `no rule for port ${EPH}`, 'dropped'); rec('out', false); add([t, rt], 'synack', `${t} answers, to port ${EPH}. The security group knows the connection. The network ACL has no memory, and its outbound rules allow only port ${port}. The answer is dropped at the edge of the subnet.`, { lostAt: 0 }); return end('acl'); }
    check(`Network ACL of subnet ${T.sub}, out`, 'ports 1024 to 65535'); rec('out', true);
    const want = NET[F.net], via = { office: 'GW, by BGP', A: T.net === 'A' ? 'local' : 'peering to A' }[F.net];
    add([t, rt], 'synack', `${t} answers, to port ${EPH}. The security group needs no rule for that. The network ACL does, for every port that a client may have picked.`);
    if (s.fault === 'route' && s.flow !== 'tier') { check(`Route table of ${T.net}`, `nothing for ${want}`, 'dropped'); add([rt, s.flow === 'office' ? 'GW' : 'RA'], 'synack', `The subnet’s route table has nothing for ${want}, so the answer is dropped. ${s.flow === 'office' ? 'BGP told the gateway, but propagation into this table is off.' : 'A peering needs a route on both sides, and only A has one.'} The flow log shows two accepted packets.`, { lostAt: 0 }); return end('route'); }
    check(`Route table of ${T.net}`, `${want}: ${via}`);
    if (f === 'O') add(['RA', 'GW', 'R1', 'O'], 'synack', 'The route table of the subnet points to GW for 10.20.0.0/16. The answer goes back through the tunnel, and the connection is open.');
    else { check(`Network ACL of subnet ${F.sub}, in`, 'ports 1024 to 65535'); check(`Security group of ${f}, in`, 'known connection'); add(T.net === 'A' ? ['RA', f] : [rt, 'RA', f], 'synack', `${s.fault === 'route' ? 'Nobody can remove the local route, so this fault can’t happen inside one VPC. ' : T.net === 'A' ? 'The local route leads back. ' : 'VPC B has a route back to A. '}On the way in, W’s own network ACL is asked as well. The connection is open.`); }
    return end('', true);
  }
  const api = { NET, HOST, FLOW, EPH, routes, run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RemoteCloud = api;
})(typeof self !== 'undefined' ? self : this);
