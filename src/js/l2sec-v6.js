/* IPv6 first-hop security on the access switch S1 of this chapter. No drawing code.
   first() plays one morning: A looks for a router and for DHCPv6, then sends a packet, while the laptop X misbehaves. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, V = node ? require('./ipv6.js') : root.Ipv6, L = node ? require('./l2sec.js') : root.L2sec;
  const { MAC, PORT } = L, NET = V.NET, BAD = V.BAD, R1LL = V.R1LL, FAR = V.WEB, DNS = V.DNS;
  const ll = m => V.join8('fe80::', V.eui64(V.macBytes(m))), slaac = V.join8(BAD, V.stable(BAD));
  const IP = { A: V.LEASE, X: '2001:db8:10::1066', All: ll(MAC.A), Xll: ll(MAC.X), fake: '2001:db8:10::10ad', fake4: '2001:db8:bad::10ad', slaac };
  const CHECKS = ['ra', 'dhcp', 'nd', 'src'], NAME = { ra: 'RA Guard', dhcp: 'DHCPv6 Guard', nd: 'ND inspection', src: 'Source guard' }, LIFETIME = 1800;
  const READS = { ra: 'ra', dhcp: 'server', nd: 'nd', src: 'data' };
  /* These need a router that A already believes in. */
  const NEEDS6 = ['na', 'ip'];

  /* ---- The four checks. on = { ra, dhcp, nd, src }, trust = ports that may act as router and server, table = [{ port, ip, mac }] ----
     Each reads one kind of message and answers: true to let it in. Whatever isn't its kind passes. */
  const kind = m => (m.type === 'ra' ? 'ra' : m.type === 'na' || m.type === 'ns' ? 'nd' : m.type === 'Reply' ? 'server' : m.type === 'ping' || m.type === 'dns' ? 'data' : 'other');
  const owner = (table, ip) => table.find(b => b.ip === ip);
  const PASS = {
    ra: (m, port, trust) => kind(m) !== 'ra' || trust.includes(port),
    dhcp: (m, port, trust) => kind(m) !== 'server' || trust.includes(port),
    /* The address in the message must belong to this port and MAC. An address that nobody has yet is learned instead. */
    nd: (m, port, trust, table) => { if (kind(m) !== 'nd' || port === PORT.R1) return true; const b = owner(table, m.target); return !b || (b.port === port && b.mac === m.smac); },
    src: (m, port, trust, table) => kind(m) !== 'data' || port === PORT.R1 || table.some(b => b.port === port && b.ip === m.src)
  };

  /* o = { event: 'none' | 'ra' | 'dhcp' | 'na' | 'ip', net: 'v6' | 'v4' | 'uplink', ra, dhcp, nd, src: booleans }
     net v4: R1 routes only IPv4. net uplink: somebody put the host policy of RA Guard and DHCPv6 Guard on R1's port as well. */
  function first(o) {
    const { event, net } = o, v4 = net === 'v4', trap = net === 'uplink';
    if (NEEDS6.includes(event) && v4) throw new Error(`${event} needs a router`);
    if (trap && !o.ra && !o.dhcp) throw new Error('this mistake needs RA Guard or DHCPv6 Guard');
    const trust = trap ? [] : [PORT.R1], table = o.nd || o.src, steps = [];
    const S = { A: { ips: [], gw: null, gwBy: null, gwMac: null, dns: null, dnsBy: null, state: 'looking' }, table: [], drops: { ra: 0, dhcp: 0, nd: 0, src: 0 }, log: [], leases: v4 ? [] : ['X'] };
    const bind = (who, ip, how) => { if (table && !owner(S.table, ip)) S.table.push({ who, ip, mac: MAC[who], port: PORT[who], how }); };
    const add = (k, text, x = {}) => steps.push({ kind: k, text, hops: [], ...x, now: JSON.parse(JSON.stringify(S)) });
    const stopper = (m, from) => CHECKS.find(c => o[c] && !PASS[c](m, PORT[from], trust, S.table)) || null;
    const P = { ra: 'NDP::RA', dhcp: 'DHCPv6::REP', nd: 'NDP::NA' };
    const drop = (c, m, from) => { S.drops[c]++; if (P[c]) S.log.push(`%SISF-4-PAK_DROP: Message dropped A=${m.src.toUpperCase()} G=- V=10 I=${PORT[from]} P=${P[c]} Reason=${c === 'nd' ? 'More trusted entry exists' : 'Message unauthorized on port'}`); };
    const send = (k, from, to, pkt, text, by) => add(k, text, { from, to, pkt, by, dropAt: by ? 'S1' : null, hops: by ? [[from, 'S1', 'drop']] : [[from, 'S1'], ...to.map(t => ['S1', t])] });
    /* Which checks read this message at all. Exactly one does, and it is the one that would stop X. */
    const verdicts = m => CHECKS.map(c => ({ c, on: o[c], sees: READS[c] === kind(m) }));

    bind('X', IP.Xll, 'ND'); if (!v4) { bind('R1', R1LL, 'ND'); bind('X', IP.X, 'DH6'); } bind('A', IP.All, 'ND');
    const on = CHECKS.filter(c => o[c]).map(c => NAME[c]);
    add('start', `A starts up and already has a link-local address, ${IP.All}. ${v4 ? 'This network has only IPv4, and nobody has configured IPv6 on R1. A runs IPv6 anyway, because its operating system does so by default.' : 'It needs a router and a global address.'} ${on.length ? `S1 has ${on.length > 1 ? `${on.slice(0, -1).join(', ')} and ${on[on.length - 1]}` : on[0]}.` : 'S1 checks nothing.'}`);

    /* ---- Router advertisements ---- */
    const RS = { type: 'rs', smac: MAC.A, src: IP.All, dst: V.ALLR };
    send('rs', 'A', ['R1', 'X'], RS, `A asks all routers to speak up.${event === 'ra' ? ' X hears it as well.' : v4 ? ' R1 doesn’t route IPv6 and stays silent.' : ''}`);
    const ra = who => ({ type: 'ra', who, smac: MAC[who], src: who === 'R1' ? R1LL : IP.Xll, dst: V.ALLN, M: who === 'R1' ? 1 : 0, O: 0, A: who === 'R1' ? 0 : 1, pref: who === 'R1' ? 'medium' : 'high', prefix: who === 'R1' ? NET : BAD });
    if (event === 'ra') {
      const m = ra('X'), by = stopper(m, 'X'), vs = verdicts(m);
      if (by) { drop(by, m, 'X'); send('rogue', 'X', [], m, `X is a laptop whose owner has turned on connection sharing. It now thinks that it is a router and says so. ${PORT.X} is a host port, so RA Guard drops the advertisement and logs the port.`, by); }
      else {
        const others = on.length ? ` ${on.length > 1 ? 'None of the checks that are on reads' : `${on[0]} doesn’t read`} router advertisements.` : '';
        S.A.ips.push(slaac); bind('A', slaac, 'ND'); Object.assign(S.A, { gw: IP.Xll, gwBy: 'X', gwMac: MAC.X, state: 'via X' });
        send('rogue', 'X', ['A', 'R1'], m, `X is a laptop whose owner has turned on connection sharing. It tells everyone that it is a router, and A believes it: new address, new default router.${others} One message was enough for the whole VLAN.`);
      }
      steps[steps.length - 1].verdicts = vs;
    }
    if (!v4) {
      const m = ra('R1'), by = stopper(m, 'R1');
      if (by) { drop(by, m, 'R1'); send('realra', 'R1', [], m, `R1 answers A. But somebody has put the host policy on every port, ${PORT.R1} included. S1 drops the advertisement of the real router.`, by); }
      else {
        if (!S.A.gw) Object.assign(S.A, { gw: R1LL, gwBy: 'R1', gwMac: MAC.R1, state: 'router found' });
        send('realra', 'R1', ['A', 'X'], m, S.A.gwBy === 'X' ? `R1 answers too. A now knows two routers. X announced itself with high preference and R1 with medium, so A stays with X. With equal preference, it would depend on the host.` : `R1 announces itself as the router, ${R1LL}. ${o.ra ? `It comes in on ${PORT.R1}, where a router is allowed. ` : ''}The M flag tells A to get its address from DHCPv6.`);
      }
    }
    /* ---- DHCPv6, the two-message form ---- */
    const sol = { type: 'Solicit', smac: MAC.A, src: IP.All, dst: V.DHCPS };
    const heard = S.A.gw, asks = !(event === 'ra' && v4 && S.A.gw);
    if (asks) {
      send('solicit', 'A', ['R1', 'X'], sol, heard ? `A asks for an address from DHCPv6${S.A.gwBy === 'X' ? ', because R1’s message told it to' : ''}.` : `A has ${trap || v4 ? 'heard no router' : 'no router'}. It asks for DHCPv6 all the same, as Windows does.`);
      const rep = who => ({ type: 'Reply', who, smac: MAC[who], src: who === 'R1' ? R1LL : IP.Xll, dst: IP.All, dmac: MAC.A, ip: who === 'R1' ? IP.A : v4 ? IP.fake4 : IP.fake, dns: who === 'R1' ? DNS : IP.Xll });
      const take = who => { const r = rep(who); S.A.ips.push(r.ip); Object.assign(S.A, { dns: r.dns, dnsBy: who }); if (S.A.state === 'router found') S.A.state = 'online'; else if (S.A.state === 'looking') S.A.state = 'no router'; bind('A', r.ip, 'DH6'); };
      if (event === 'dhcp') {
        const m = rep('X'), by = stopper(m, 'X'), vs = verdicts(m);
        if (by) { drop(by, m, 'X'); send('rogue', 'X', [], m, `X runs a DHCPv6 server and answers. ${PORT.X} is a client port, so DHCPv6 Guard drops everything that only a server sends.`, by); }
        else { take('X'); send('rogue', 'X', ['A'], m, `X answers first, and A takes the first reply. DHCPv6 can’t hand out a default router, so X uses what it can: it names itself as the DNS server.${on.length ? ` ${on.length > 1 ? 'The checks that are on don’t' : `${on[0]} doesn’t`} read DHCPv6 replies.` : ''}`); }
        steps[steps.length - 1].verdicts = vs;
      }
      if (!v4) {
        const m = rep('R1'), by = stopper(m, 'R1');
        if (by) { drop(by, m, 'R1'); send('realreply', 'R1', [], m, `R1 is the DHCPv6 server too. ${PORT.R1} has the client policy, so S1 drops the real server’s reply as well.`, by); }
        else if (S.A.dnsBy === 'X') send('realreply', 'R1', ['A'], m, 'R1 answers a moment later. A already has what it wanted and ignores it.');
        else { take('R1'); S.leases.push('A'); send('realreply', 'R1', ['A'], m, `R1 gives A the address ${IP.A} and the DNS server.${table ? ` S1 is listening and writes down who has it: A’s MAC address, on ${PORT.A}.` : ''}${S.A.gw ? '' : ' A has an address now, but DHCPv6 never names a router.'}`); }
      }
    }
    /* ---- X claims to be R1 ---- */
    if (event === 'na') {
      const m = { type: 'na', smac: MAC.X, src: R1LL, dst: V.ALLN, target: R1LL, R: 1, S: 0, O: 1 }, by = stopper(m, 'X'), vs = verdicts(m);
      if (by) { drop(by, m, 'X'); send('rogue', 'X', [], m, `X announces that ${R1LL}, the address of R1, is at X’s MAC address. S1’s table has ${R1LL} on ${PORT.R1}, so ND inspection drops the claim.`, by); }
      else { if (S.A.gw === R1LL) { S.A.gwMac = MAC.X; S.A.state = 'via X'; } send('rogue', 'X', ['A', 'R1'], m, `X announces that ${R1LL} is at X’s MAC address. This is ARP spoofing with another message.${S.A.gw ? ' The override flag is set, so A replaces its entry.' : ' A has no router and doesn’t care.'}${o.ra ? ' RA Guard lets it pass, because it isn’t a router advertisement.' : ''}`); }
      steps[steps.length - 1].verdicts = vs;
    }
    /* ---- A uses what it has learned ---- */
    const global = S.A.ips.find(i => S.A.gwBy === 'X' ? i === slaac : i !== slaac);
    const ping = { type: 'ping', who: 'A', smac: MAC.A, dmac: S.A.gwMac, src: global, dst: FAR };
    if (S.A.gw && global) {
      const by = stopper(ping, 'A');
      if (by) throw new Error('source guard dropped an honest packet');
      if (S.A.gwMac === MAC.X) {
        const back = event === 'na', path = back ? [['A', 'S1'], ['S1', 'X'], ['X', 'S1'], ['S1', 'R1']] : [['A', 'S1'], ['S1', 'X']];
        add('stolen', back ? `A pings ${FAR}. The packet goes to X, which passes it on to R1. It works, so nobody looks. X can read and change whatever isn’t encrypted.` : `A pings ${FAR}. The packet goes to X and leaves through its cell phone connection, past the company’s firewall and logs. If X’s sharing doesn’t work, the packet is simply lost, and users say that some sites hang.`, { from: 'A', to: ['X'], pkt: ping, hops: path, serial: true });
      } else send('ping', 'A', ['R1'], ping, `A pings ${FAR}. The packet goes straight to R1.${o.src ? ` Source guard lets it in, because ${global} is bound to ${PORT.A}.` : ''}`);
    }
    if (S.A.dnsBy === 'X') { if (S.A.state !== 'via X') S.A.state = 'DNS from X'; const m = { type: 'dns', who: 'A', smac: MAC.A, dmac: MAC.X, src: IP.All, dst: IP.Xll }; send('dns', 'A', ['X'], m, `A looks up a name and asks X. X decides which address A gets, even for servers that use only IPv4.`); }
    /* ---- X borrows A's address ---- */
    if (event === 'ip') {
      const m = { type: 'ping', who: 'X', smac: MAC.X, dmac: MAC.R1, src: IP.A, dst: FAR }, by = stopper(m, 'X'), vs = verdicts(m);
      if (by) { drop(by, m, 'X'); send('rogue', 'X', [], m, `X sends a packet with A’s address as the source. ${owner(S.table, IP.A) ? `The table has ${IP.A} on ${PORT.A}, not on ${PORT.X}` : `The table doesn’t list ${IP.A} on ${PORT.X}`}. Source guard drops the packet in hardware.`, by); }
      else send('rogue', 'X', ['R1'], m, `X sends a packet with A’s address as the source. S1 forwards it, and every log beyond this point blames A.${o.nd ? ' ND inspection reads only neighbor discovery, and this is an ordinary packet.' : ''}`);
      steps[steps.length - 1].verdicts = vs;
    }
    const st = S.A.state;
    add('end', trap ? (st === 'online' ? 'A is online.' : o.ra ? `A has ${S.A.ips.length ? 'an address and no way out' : 'no router and no address'}. Hosts that were already online keep R1 for the rest of its lifetime, up to ${LIFETIME} seconds. So the outage starts about half an hour after the change, and nobody connects the two.` : 'A knows its router and has no address. RA Guard isn’t the only policy that must stay off the uplink.')
      : st === 'via X' ? (event === 'ra' ? `${v4 ? 'The network has no IPv6, and still a host uses it. IPv6 is preferred over IPv4, so A tries X first for every name that has an IPv6 address.' : 'A is online, or seems to be.'} RA Guard on the host ports stops this at the first message.` : `A is online and notices nothing. The clue is in its neighbor cache: ${R1LL} and X’s own address share one MAC address.`)
      : st === 'DNS from X' ? `A notices nothing. The clue is its DNS server, ${IP.Xll}, an address on the local link. DHCPv6 Guard is the check for that.`
      : event === 'none' ? (v4 ? `All is quiet, and A works with IPv4. But A asked for a router and a DHCPv6 server, and it would believe the first answer. ${o.ra && o.dhcp ? 'The two guards are what stands in the way.' : 'RA Guard and DHCPv6 Guard need no IPv6 on R1, so turn them on here too.'}` : on.length ? `A is online. ${table ? 'S1 knows who has which address.' : 'S1 has checked and dropped nothing.'} In a quiet network, that is all you see.` : 'All is well, because nobody abused the trust.')
      : event === 'ip' && !o.src ? 'A is online, and X can act in A’s name. Source guard is the check for that.'
      : v4 ? 'A stays on IPv4, as intended. S1 counted the attempt.' : 'A is online, and X got nowhere. S1 counted the attempt.');
    return { o, steps, table, trust, end: steps[steps.length - 1].now };
  }
  const api = { first, PASS, CHECKS, NAME, NEEDS6, MAC, PORT, IP, R1LL, FAR, DNS, NET, BAD, LIFETIME, ll };
  if (node) module.exports = api; else root.L2secV6 = api;
})(typeof self !== 'undefined' ? self : this);
