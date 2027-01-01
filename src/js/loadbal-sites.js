/* One service at two sites, E and W, and what moves the users when E fails. No drawing code.
   run({ steer, tied, fail }): steer is 'ttl30', 'ttl300', 'pin' (DNS, but the program never looks again) or 'any' (anycast).
   tied: a health check controls the DNS answer or the route. fail: 'svc' (program on E), 'site' (power at E and RE) or 'path' (link R1 to RE). */
(function (root) {
  const NAME = 'shop.example.com', VIP = { E: '10.1.0.80', W: '10.2.0.80', any: '10.9.9.80' }, FAULT = 10, DOWN = 16;
  const IP = { C: '10.0.50.7', N1: '10.0.53.53', N2: '10.0.53.54', E: '10.1.0.2', RE: '10.1.0.1', W: '10.2.0.2', RW: '10.2.0.1', R1e: '10.0.1.1', REr: '10.0.1.2', R1w: '10.0.2.1', RWr: '10.0.2.2' };
  const AS = { R1: 65000, RE: 65001, RW: 65002, E: 65101, W: 65102 }, TTL = { ttl30: 30, ttl300: 300, pin: 30 }, FOREVER = Infinity;
  const STEER = { ttl30: 'DNS, TTL 30', ttl300: 'DNS, TTL 300', pin: 'DNS, app ignores TTL', any: 'Anycast' };

  function run(o) {
    const { steer, tied, fail } = o, any = steer === 'any', ttl = TTL[steer], ev = [], st = { cache: null, exp: 0, rec: 'E', route: 'E', alt: true, e: 'up', users: 'E', conn: 'open', r1re: true };
    const say = (t, note, x = {}, set = {}) => { Object.assign(st, set); ev.push({ t, note, ...x, st: { ...st } }); };
    const path = to => (to === 'E' ? (st.r1re ? ['C', 'R1', 'RE', 'E'] : ['C', 'R1', 'RW', 'RE', 'E']) : ['C', 'R1', 'RW', 'W']), rev = a => [...a].reverse();
    const web = (to, what, port, lost) => ({ kind: 'web', to, vip: any ? VIP.any : VIP[to], what, port, lost });
    const q = (from, to, set) => ({ kind: 'dns', from, to, way: from === 'C' || to === 'C' ? [from, 'R1', to] : [from, 'R1', to], ...set });
    const bgp = (from, to, m) => ({ kind: 'bgp', from, to, way: [from, to], m });
    const at = any ? VIP.any : VIP.E; let out = 0;

    if (any) say(0, `Both sites announce the same address, ${at}/32, in BGP. R1 knows two ways there and is set to prefer the one that ends at E. To R1 this is one destination with two paths.`, bgp('E', 'RE', { path: ['E'] }));
    else {
      say(0, `C needs the address of ${NAME} and asks its resolver, N1.`, q('C', 'N1', { q: 1, ttl }));
      say(0, `N1 has nothing in its cache, so it asks N2. N2 is the name server that picks a site for each answer. That is global server load balancing, or GSLB. ${tied ? 'It also tests both sites.' : 'Here nobody told it to test the sites.'}`, q('N1', 'N2', { q: 1, ttl }));
      say(0, `N2 answers with E’s address, ${VIP.E}. The answer may be kept for ${ttl} seconds.`, q('N2', 'N1', { ip: VIP.E, ttl }), { cache: 'E', exp: ttl });
      say(0, steer === 'pin' ? 'N1 passes it on. The program on C keeps the address for as long as it runs and forgets the lifetime. Some do.' : 'N1 passes it on. From here on, N2 has no say until the copy expires.', q('N1', 'C', { ip: VIP.E, ttl }));
    }
    say(1, `C opens a connection to ${at} and sends a request.`, { ...web('E', 'get', 41001), way: path('E') });
    say(1, 'E answers. The connection stays open for the next request.', { ...web('E', 'ok', 41001), way: rev(path('E')) });

    if (fail === 'path') {
      say(FAULT, `The link between R1 and RE fails. E is healthy. ${any ? 'R1 loses its path to E and takes the other one it has, to W.' : 'Routing finds another way to E, through RW.'}`, { fault: 1 }, { r1re: false, route: 'W', alt: false });
      if (any) {
        say(11, 'C sends the next request on its open connection. The network delivers it to W now, because the address is the same.', { ...web('W', 'get2', 41001), way: path('W') });
        say(11, 'W has never heard of this connection and answers with a RST. Nothing was broken at either site, and the user still sees an error. TCP state doesn’t follow a route.', { ...web('W', 'rst2', 41001), way: rev(path('W')) }, { conn: 'reset', users: 'W' });
        say(12, 'C opens a new connection. It goes to W from its first packet.', { ...web('W', 'get', 41002), way: path('W') });
        say(12, 'W answers. For a DNS query or another single exchange over UDP, the move would have gone unnoticed. That is why DNS uses anycast so much.', { ...web('W', 'ok', 41002), way: rev(path('W')) }, {});
        say(20, 'When the link returns, every connection that moved will break again. A path that flaps is worse for anycast than one that stays down.');
      } else {
        say(11, 'C sends the next request on its open connection. It takes one more hop and arrives at the same machine.', { ...web('E', 'get2', 41001), way: path('E') });
        say(11, 'E knows the connection and answers. Routing repaired routing, and DNS had nothing to do.', { ...web('E', 'ok2', 41001), way: rev(path('E')) });
        say(20, 'With a different address at each site, the address says where the connection lives. Choose anycast to see the other side of that.');
      }
      return pack(0);
    }

    const site = fail === 'site', back = { conn: 'lost' };
    say(FAULT, site ? 'Site E loses power, and its router RE with it.' : `The program on E stops. ${any ? 'E itself still runs, and so does its BGP daemon.' : 'E itself still runs.'}`, { fault: 1 }, { e: site ? 'off' : 'dead', conn: 'lost', ...(site ? { route: 'W', alt: false, r1re: false } : {}) });
    const tryE = (t, note, port) => { say(t, note, { ...web('E', 'syn', port, site), way: site ? ['C', 'R1', 'RE'] : path('E') }); if (!site) say(t, 'E answers with a RST, because nothing listens on port 80.', { ...web('E', 'rst', port), way: rev(path('E')) }); };
    const tryW = (t, note, port) => { say(t, note, { ...web('W', 'get', port), way: path('W') }, { users: 'W' }); };
    if (any && site) {
      say(11, 'The link went down with RE, so R1 drops the BGP session and every route that came over it. The path to W is already in the table and takes over. Without the lost link, R1 would wait for its hold timer.');
      tryW(12, 'C’s next connection goes to W. No cache had to expire, and C still uses the same address.', 41002);
      say(12, `W answers. The service was away for about a second. ${tied ? '' : 'No health check was needed, because the route died with the site. '}Connections that were open to E are lost.`, { ...web('W', 'ok', 41002), way: rev(path('W')) });
      return pack(1);
    }
    st.users = 'none';
    tryE(11, any ? `C tries a new connection. R1 still has its path to E, so the SYN goes there.` : `C tries a new connection. It still has the address ${VIP.E}, so it goes there${site ? ' and gets no answer' : ''}.`, 41002);
    if (any && tied) {
      say(DOWN, 'A small program on E tests the service every 2 seconds. The third test fails, so it removes the address from E’s loopback, and BGP withdraws the route.', bgp('E', 'RE', { gone: 1 }));
      say(DOWN, 'RE still knows a longer way, through RW, and offers that to R1 in place of the old one. R1 compares it with RW’s own path, which is shorter.', bgp('RE', 'R1', { path: ['RE', 'RW', 'W'] }), { route: 'W' });
      tryW(17, 'C’s next connection goes to W, with the same address as before.', 41003);
      say(17, 'W answers. The outage lasted 6 seconds, and all of it was the health check’s patience.', { ...web('W', 'ok', 41003), way: rev(path('W')) });
      return pack(DOWN - FAULT);
    }
    if (any) {
      say(DOWN, 'Nothing watches the service. E’s BGP session is up, its keepalives arrive, and R1 keeps the best path to E. The route has outlived its service.');
      tryE(60, 'A minute later, C tries again. R1 sends the SYN to E once more.', 41003);
      say(120, 'Users near E get errors, and users near W see nothing wrong. Every router shows a healthy session and a valid route. The site that fails keeps attracting traffic until somebody withdraws the route.');
      return pack(FOREVER);
    }
    if (tied) say(DOWN, 'N2 tests both sites every 2 seconds. The third test of E in a row fails, so N2 changes its answer to W. C and N1 don’t hear about that.', { kind: 'check', way: site ? ['N2', 'R1', 'RE'] : ['N2', 'R1', 'RE', 'E'], lost: site }, { rec: 'W' });
    else say(DOWN, 'Nothing watches the service. N2 keeps giving out the address of E, because that is what its zone file says.');
    if (steer === 'pin') {
      say(30, 'N1’s copy has expired. That helps only those who ask again, and the program on C doesn’t.', {}, { cache: null });
      tryE(600, 'Ten minutes later, the program still calls the same address.', 41003);
      say(900, `It goes on until somebody restarts the program. ${tied ? 'The name server has had the right answer all along.' : 'And even then, DNS would send it back to E.'} A very low TTL can’t fix a client that doesn’t read it.`);
      return pack(FOREVER);
    }
    if (ttl === 300) tryE(120, 'Two minutes in, C still fails. N1 answers from its cache and is right to do so.', 41003);
    say(ttl, `${ttl} seconds are over, and N1’s copy expires. C asks again, and N1 asks N2. ${tied ? `This time the answer is W’s address, ${VIP.W}.` : 'The answer is E’s address again.'}`, q('N2', 'N1', { ip: tied ? VIP.W : VIP.E, ttl, id: 2 }), { cache: tied ? 'W' : 'E', exp: 2 * ttl });
    if (tied) {
      tryW(ttl + 1, 'C opens a connection to W.', 41004);
      say(ttl + 1, `W answers. C was without the service for ${ttl - FAULT} seconds. The check needed 6 of them, and the cache took the rest.`, { ...web('W', 'ok', 41004), way: rev(path('W')) });
      return pack(ttl - FAULT);
    }
    tryE(ttl + 1, 'C tries E again.', 41004);
    say(ttl + 30, 'A short TTL made C ask more often and get the same wrong answer. The lifetime decides how fast a change spreads, but something has to make the change.');
    return pack(FOREVER);
    function pack(outage) { return { o, ev, outage, any, ttl, last: ev[ev.length - 1].st, openKept: fail === 'path' && !any }; }
  }
  const words = x => (x === FOREVER ? 'until someone acts' : x === 0 ? 'not at all' : `about ${x} s`);
  const api = { NAME, VIP, IP, AS, TTL, FAULT, DOWN, STEER, run, words };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LoadbalSites = api;
})(typeof self !== 'undefined' ? self : this);
