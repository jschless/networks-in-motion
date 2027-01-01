/* A user's VPN: which packets go into the tunnel, who answers DNS, and whether the reply finds its way back. No drawing here.
   Remote.vpn({ dest: 'wiki' | 'web', tunnel: 'split' | 'full', dns: 'company' | 'home', outer: 'ike' | 'tls', fault }) returns { ev, works, ... }.
   Each event: { path: [nodes], pkt, lostAt, note, phase, up, seen }. lostAt is the leg on which the packet is lost. */
(function (root) {
  const ADDR = { home: '192.168.1.50', homeClash: '10.20.0.50', R: '192.168.1.1', RClash: '10.20.0.1', Rout: '203.0.113.50', GW: '198.51.100.1', pool: '10.99.0.10', S: '10.20.0.10', D: '10.20.53.53', W: '192.0.2.80' };
  const NAME = { wiki: 'wiki.corp.example', web: 'www.example.com' }, TARGET = { wiki: 'S', web: 'W' };
  const num = a => a.split('.').reduce((n, x) => n * 256 + +x, 0);
  const covers = (net, a) => { const [n, l] = net.split('/'), size = 2 ** (32 - l); return Math.floor(num(n) / size) === Math.floor(num(a) / size); };
  /* Longest match over [{ net, via }]. */
  const best = (routes, a) => routes.filter(r => covers(r.net, a)).sort((x, y) => y.net.split('/')[1] - x.net.split('/')[1])[0];
  const LEG = { PC: ['PC', 'R'], tunnel: ['PC', 'R', 'ISP', 'GW'] }, back = p => [...p].reverse();

  function vpn(s) {
    const clash = s.fault === 'clash', lan = clash ? '10.20.0.0/24' : '192.168.1.0/24', R = clash ? ADDR.RClash : ADDR.R, me = clash ? ADDR.homeClash : ADDR.home, tls = s.outer === 'tls';
    const proto = tls ? 'TCP 443' : 'UDP 4500', before = [{ net: '0.0.0.0/0', via: R, dev: 'Wi-Fi' }, { net: lan, via: 'direct', dev: 'Wi-Fi' }];
    const pushed = (s.tunnel === 'full' ? ['0.0.0.0/0'] : ['10.20.0.0/16']).map(net => ({ net, via: 'tunnel', dev: 'tunnel' }));
    /* The gateway's own address must stay outside the tunnel, or the tunnel would lead into itself. */
    const after = s.tunnel === 'full' ? [...pushed, before[1], { net: `${ADDR.GW}/32`, via: R, dev: 'Wi-Fi' }] : [before[0], ...pushed, before[1]];
    const ev = [], add = (path, pkt, note, x = {}) => ev.push({ path, pkt, note, up: ev.length > 1, ...x });
    const m = { ev, s, lan, R, me, proto, before, after, works: false, name: NAME[s.dest], why: '' };
    const end = (why, works = false) => { m.why = why; m.works = works; return m; };
    const P = (kind, x = {}) => ({ kind, me, ...x });

    add(LEG.tunnel, P(tls ? 'tlsHello' : 'ikeInit'), tls ? 'PC opens a TLS connection to the gateway, on TCP 443. To the network at home this looks like any secure website.' : 'PC starts IKEv2 with the gateway, as two routers would. R translates PC’s address on the way, so both will move to UDP 4500.', s.fault === 'udp' && !tls ? { lostAt: 0, phase: 'login', up: false } : { phase: 'login', up: false });
    if (s.fault === 'udp' && !tls) { Object.assign(ev[0], { note: 'PC starts IKEv2 on UDP 500, and R drops it. This hotel lets only web traffic out.' }); add(null, null, 'PC repeats the message and never gets an answer. Choose TLS on TCP 443 and try again.', { phase: 'login', up: false }); return end('udp'); }
    add(back(LEG.tunnel), P(tls ? 'tlsConfig' : 'ikeConfig'), `The login worked. GW gives PC an address, ${ADDR.pool}, a DNS server and the networks that belong in the tunnel: ${s.tunnel === 'full' ? 'everything' : '10.20.0.0/16'}.${s.fault === 'udp' ? ' UDP is blocked here, and nobody noticed.' : ''}`, { phase: 'login', up: false });

    const server = s.dns === 'company' ? 'D' : 'R', sent = { up: 0, down: 0 }, seal = x => P('data', { ...x, outer: s.outer, seq: ++sent[x.resp || x.what === 'synack' ? 'down' : 'up'] });
    /* DNS. R's own address is on the local network, so that route beats any tunnel. */
    const q = { what: 'dns', name: m.name, resp: false }, a = { what: 'dns', name: m.name, resp: true };
    if (server === 'D') {
      add(LEG.tunnel, seal({ ...q, leg: 'sealed' }), `PC needs the address of ${m.name}. It asks the company’s DNS server, ${ADDR.D}, and the route to that goes into the tunnel.`, { phase: 'dns' });
      add(['GW', 'CORE', 'D'], P('inner', { ...q }), `GW opens the packet and forwards what was inside. The source is ${ADDR.pool}, from the address pool.`, { phase: 'dns' });
      if (s.fault === 'return') { add(['D', 'CORE', 'GW'], P('inner', { ...a }), `D answers. CORE has no route to 10.99.0.0/24 and drops the answer. The tunnel is up, and every name times out.`, { phase: 'dns', lostAt: 0 }); return end('return'); }
      add(['D', 'CORE', 'GW'], P('inner', { ...a }), `D answers. CORE has a route for the pool, 10.99.0.0/24, that points to GW. Without it, the answer would end here.`, { phase: 'dns' });
      add(back(LEG.tunnel), seal({ ...a, leg: 'sealed' }), `PC now knows that ${m.name} is ${ADDR[TARGET[s.dest]]}.`, { phase: 'dns', known: true });
    } else {
      add(LEG.PC, P('clear', { ...q }), `PC asks the router at home about ${m.name}. ${R} is on the local network, so the question doesn’t use the tunnel${s.tunnel === 'full' ? ', although it is a full one. This is a DNS leak' : ''}.`, { phase: 'dns', leak: m.name });
      if (s.dest === 'wiki') { add(back(LEG.PC), P('clear', { ...a, nx: true }), 'The public DNS has never heard of this name and says so. The wiki is up, the tunnel is up, and the browser says that the site doesn’t exist.', { phase: 'dns', leak: m.name }); return end('nx'); }
      add(back(LEG.PC), P('clear', { ...a }), `The answer is ${ADDR.W}. Whoever runs the network at home now knows which site PC wants.`, { phase: 'dns', known: true, leak: m.name });
    }

    /* The connection itself. */
    const T = TARGET[s.dest], dst = ADDR[T], r = best(after, dst), syn = { what: 'syn', dst }, ack = { what: 'synack', dst };
    m.route = r;
    if (r.via === 'direct') { add(LEG.PC, P('arp', { dst }), `PC’s home network is ${lan} too, and that is more specific than the route into the tunnel. So PC looks for the wiki at home, with ARP.`, { phase: 'app', lostAt: 0 }); add(null, null, 'Nobody at home has that address, so nothing answers. DNS worked because its server is outside the overlapping range.', { phase: 'app' }); return end('clash'); }
    if (r.dev === 'Wi-Fi') {
      add(['PC', 'R', 'ISP', 'W'], P('clear', { ...syn }), `${dst} matches only the default route, which still points to the home router. The website sees ${ADDR.Rout}, and the company sees nothing of this.`, { phase: 'app', leak: `${ADDR.W}` });
      add(['W', 'ISP', 'R', 'PC'], P('clear', { ...ack }), 'The website answers directly. That is split tunneling: a short path and no load on the gateway, and no company firewall on the way.', { phase: 'app', leak: `${ADDR.W}` }); return end('', true);
    }
    add(LEG.tunnel, seal({ ...syn, leg: 'sealed' }), `${dst} matches ${r.net}, so the packet goes into the tunnel. Everyone on the way sees only ${ADDR.GW} and ${proto}.`, { phase: 'app' });
    if (T === 'S') {
      add(['GW', 'CORE', 'S'], P('inner', { ...syn }), `GW opens the packet, checks what this user may reach, and forwards it. S sees a visitor from ${ADDR.pool}.`, { phase: 'app' });
      add(['S', 'CORE', 'GW'], P('inner', { ...ack }), 'S replies, and the route to the pool brings the reply back to GW.', { phase: 'app' });
    } else {
      if (s.fault === 'nonat') { add(['GW', 'ISP', 'W'], P('inner', { ...syn, nat: false, wan: true }), `GW sends the packet back out with the source ${ADDR.pool}. The provider drops private addresses. GW’s NAT rule covers the office and forgot the pool.`, { phase: 'app', lostAt: 0 }); return end('nonat'); }
      add(['GW', 'ISP', 'W'], P('inner', { ...syn, nat: true, wan: true }), `GW changes the source to its own ${ADDR.GW} and sends the packet back out of the interface it came in on. The website sees a visitor from the company.`, { phase: 'app' });
      add(['W', 'ISP', 'GW'], P('inner', { ...ack, nat: true, wan: true }), 'The reply comes to GW, which translates it back. This traffic crosses the company’s internet line twice in each direction.', { phase: 'app' });
    }
    add(back(LEG.tunnel), seal({ ...ack, leg: 'sealed' }), `The reply reaches PC through the tunnel, and ${s.dest === 'wiki' ? 'the wiki opens' : 'the website opens'}.`, { phase: 'app' });
    return end('', true);
  }
  const api = { ADDR, NAME, TARGET, best, covers, vpn };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Remote = api;
})(typeof self !== 'undefined' ? self : this);
