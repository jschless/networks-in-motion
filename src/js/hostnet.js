/* Two containers on a Linux bridge, the host that routes and translates for them, and the network outside. No drawing code.
   path({ dir, fault }) follows the opening of one TCP connection. Each machine forwards by its own rules, so a broken setting fails by itself.
   dir: 'out' (C1 calls S), 'in' (S calls port 8080 of H1, published for C1), 'peer' (C2 calls C1).
   fault: 'none', 'forward' (ip_forward is 0), 'policy' (FORWARD drops), 'masq' (no source NAT), 'bind' (C1 listens on 127.0.0.1 only), 'overlap' (S has an address inside the bridge's subnet).
   The outcomes were compared with a Linux kernel: namespaces, a bridge and iptables rules like these. */
(function (root) {
  const IP = { C1: '172.17.0.2', C2: '172.17.0.3', BR: '172.17.0.1', H1: '10.0.20.11', R1: '10.0.20.1', S: '10.0.50.7', X: '172.17.5.9' };
  const CP = 40001, WEB = 80, PUB = 8080, ISN = { ask: 1000, ans: 5000 };
  const inside = a => a.startsWith('172.17.');

  function path({ dir, fault }) {
    const far = fault === 'overlap' && dir !== 'peer' ? IP.X : IP.S, ev = [], st = { entry: null, dead: '' };
    const add = (e, note, set = {}) => { Object.assign(st, set); ev.push({ ...e, note, st: JSON.parse(JSON.stringify(st)) }); };
    const tcp = (way, seg, note, set, lost) => add({ kind: 'tcp', way, lost: !!lost, seg }, note, set);
    const arp = (who, ip, note) => add({ kind: 'arp', way: [who, 'br0'], flood: true, arp: { from: who, ip } }, note);
    const end = (works, note) => { add({ kind: 'end' }, note); return { o: { dir, fault }, ev, n: ev.length, works, far }; };
    const SYN = { flags: 'SYN', seq: ISN.ask, dir: 'ask' }, SA = { flags: 'SYN, ACK', seq: ISN.ans, ack: ISN.ask + 1, dir: 'ans' }, RST = { flags: 'RST, ACK', seq: 0, ack: ISN.ask + 1, dir: 'ans' };
    const back = fault === 'bind' && dir !== 'out' ? RST : SA;
    /* What H1 does with a packet that isn't for itself. */
    const stop = fault === 'forward' ? 'H1 isn’t allowed to route: net.ipv4.ip_forward is 0. The packet isn’t for H1 itself, so H1 drops it and tells nobody.' : fault === 'policy' ? 'H1 would route it, but the firewall’s FORWARD chain has the policy “drop” and no rule that allows this packet.' : '';

    if (dir === 'peer') {
      const q = { src: IP.C2, dst: IP.C1, sport: CP, dport: WEB, ttl: 64 }, a = { src: IP.C1, dst: IP.C2, sport: WEB, dport: CP, ttl: 64 };
      tcp(['C2', 'br0', 'C1'], { ...q, ...SYN }, 'C2 and C1 are in the same subnet, so C2 sends the frame straight to C1’s MAC address. The bridge forwards it as any switch would. H1 doesn’t route it or change anything.');
      tcp(['C1', 'br0', 'C2'], { ...a, ...back }, back === RST ? 'C1 refuses. Its program listens on 127.0.0.1, and that loopback exists only inside C1’s own namespace. For everybody else, the port is closed.' : 'C1 answers the same way. Both see each other’s real address.');
      return end(back === SA, back === RST ? 'The network is fine, and the RST proves it: it came from C1. The program must listen on 0.0.0.0, or on C1’s eth0 address.' : fault === 'none' ? 'It works, and nothing of it ever reaches H1’s eth0. A capture on the switch port outside shows none of this traffic.' : 'It works. The fault is in H1’s routing, firewall or NAT, and bridged frames don’t pass those here. So “the containers can ping each other” proves little about the rest.');
    }
    if (dir === 'out') {
      const q = { src: IP.C1, dst: far, sport: CP, dport: WEB, ttl: 64 };
      if (inside(far)) {
        arp('C1', far, `C1 wants to reach ${far}. Its own address is ${IP.C1}/16, so ${far} looks like a neighbor. C1 doesn’t use its gateway. It asks the bridge who has that address.`);
        add({ kind: 'note' }, 'C2 and H1 hear the question, but neither has the address. The real S is two hops away and never hears an ARP request from inside H1.', { dead: 'no ARP answer' });
        return end(false, `C1 gives up after about three seconds with “no route to host”. The network outside is fine. H1 uses 172.17.0.0/16 for its bridge, and the company uses a part of it, too.`);
      }
      tcp(['C1', 'br0', 'H1'], { ...q, ...SYN }, stop ? `C1 sends the packet to its gateway, ${IP.BR}, which is H1’s own address on the bridge. ${stop}` : `C1 calls S. Its gateway is ${IP.BR}, H1’s address on the bridge, so the frame crosses the bridge to H1. So far this is a host, a switch and a router, all inside one server.`, stop ? { dead: 'at H1' } : {}, !!stop);
      if (stop) return end(false, `C1 sends the SYN again and again and then reports a timeout. H1 itself can reach S, because its own packets aren’t forwarded ones. ${fault === 'policy' ? 'The counter of the FORWARD policy goes up with each try.' : 'Some hardening guides and scripts switch this off.'}`);
      const masq = fault !== 'masq', src = masq ? IP.H1 : IP.C1, entry = { a: `src=${IP.C1} dst=${far} sport=${CP} dport=${WEB}`, b: `src=${far} dst=${src} sport=${WEB} dport=${CP}`, state: 'SYN_SENT' };
      tcp(['H1', 'R1', 'S'], { ...q, src, ttl: 63, ...SYN }, masq ? `H1 routes the packet and replaces the source with its own address, ${IP.H1}. Linux calls this masquerading. S has no idea that a container exists.` : `H1 routes the packet but leaves the source alone. ${IP.C1} arrives at S, which doesn’t mind. R1 doesn’t either, as long as it doesn’t check sources.`, { entry });
      if (!masq) {
        tcp(['S', 'R1'], { src: far, dst: IP.C1, sport: WEB, dport: CP, ttl: 64, ...SA }, `S answers ${IP.C1}. Nobody outside H1 knows where 172.17.0.0/16 is, and thousands of servers use the same addresses inside. R1 has no route and drops the answer.`, { dead: 'at R1' }, true);
        return end(false, 'The request arrives and the answer doesn’t. In a capture outside, this is the address you should never see: a container’s private one on the wire.');
      }
      tcp(['S', 'R1', 'H1'], { src: far, dst: IP.H1, sport: WEB, dport: CP, ttl: 64, ...SA }, 'S answers H1, because that is who called, as far as it knows.');
      tcp(['H1', 'br0', 'C1'], { src: far, dst: IP.C1, sport: WEB, dport: CP, ttl: 62, ...SA }, 'H1 finds the connection in its table, puts C1’s address back and sends the packet into the bridge.', { entry: { ...entry, state: 'SYN_RECV' } });
      return end(true, 'It works. The same connection looks different on the two sides of H1. Before you compare captures or logs, ask where each was taken.' + (fault === 'bind' ? ' Where C1 listens doesn’t matter for connections that it opens itself.' : ''));
    }
    /* in: S calls the published port. */
    const q = { src: far, dst: IP.H1, sport: CP, dport: PUB };
    const entry = { a: `src=${far} dst=${IP.H1} sport=${CP} dport=${PUB}`, b: `src=${IP.C1} dst=${far} sport=${WEB} dport=${CP}`, state: 'SYN_SENT' };
    tcp(['S', 'R1', 'H1'], { ...q, ttl: 64, ...SYN }, `S calls ${IP.H1}, port ${PUB}. That is H1’s own address. A rule on H1 says that port ${PUB} belongs to C1’s port ${WEB}. Docker calls this a published port.`);
    if (stop) add({ kind: 'note' }, `H1 changes the destination to ${IP.C1}, port ${WEB}. Now the packet isn’t for H1 anymore. ${fault === 'forward' ? 'It would have to be routed, and net.ipv4.ip_forward is 0, so H1 drops it.' : 'It would have to be routed, and the firewall’s FORWARD chain drops it.'}`, { dead: 'at H1' });
    if (stop) return end(false, `S sees a timeout, not a refusal. ${fault === 'policy' ? 'Note the chain: a published port is checked in FORWARD, not in INPUT. So a rule in INPUT neither allows nor blocks it.' : 'A published port needs forwarding, even though it uses H1’s own address.'}`);
    tcp(['H1', 'br0', 'C1'], { src: far, dst: IP.C1, sport: CP, dport: WEB, ttl: 62, ...SYN }, `H1 changes the destination to ${IP.C1}, port ${WEB}, and sends the packet into the bridge. The source stays, so C1 sees the real client.`, { entry });
    if (inside(far)) {
      arp('C1', far, `C1 wants to answer ${far}. That address lies inside its own subnet, ${IP.BR}/16, so C1 asks the bridge for it instead of using the gateway.`);
      add({ kind: 'note' }, 'Nobody on the bridge has this address, so C1 can’t send its answer.', { dead: 'no ARP answer' });
      return end(false, 'S gets a timeout, and so does everybody in the same subnet. Users elsewhere are fine, so it looks like a fault of that one subnet. Look at the addresses that the server uses inside.');
    }
    tcp(['C1', 'br0', 'H1'], { src: IP.C1, dst: far, sport: WEB, dport: CP, ttl: 64, ...back }, back === RST ? 'C1 refuses. Its program listens on 127.0.0.1, which is the loopback inside C1’s namespace. The packet arrived on eth0.' : 'C1 answers the client through its gateway, which is H1. So the answer passes the machine that changed the address.');
    tcp(['H1', 'R1', 'S'], { src: IP.H1, dst: far, sport: PUB, dport: CP, ttl: 63, ...back }, back === RST ? `H1 puts its own address and port ${PUB} back, so the RST seems to come from H1. From outside, a closed port in C1 looks exactly like a closed port on H1.` : `H1 puts ${IP.H1} and port ${PUB} back, and S accepts the answer.`, { entry: { ...entry, state: back === RST ? 'CLOSE' : 'SYN_RECV' } });
    return end(back === SA, back === RST ? 'Connection refused. A test inside C1 works, the port is published, and no firewall is to blame. Make the program listen on 0.0.0.0.' : fault === 'masq' ? 'It works without the source NAT rule. The table entry made by the first packet also covers the answer. Only connections that C1 opens itself need that rule.' : 'It works, and C1 knows the real client. H1 is a NAT router, with the rules and the failures of one.');
  }
  /* What a capture shows at each place: { C1, br0, eth0, S } with the packets seen there so far. */
  function seen(ev, i) {
    const out = { inner: {}, outer: {} };
    ev.slice(0, i + 1).forEach(e => { if (!e.seg) return; const g = e.seg, text = `${g.src}:${g.sport} → ${g.dst}:${g.dport}`; (e.way.includes('br0') ? out.inner : out.outer)[g.dir] = text; });
    return out;
  }
  const api = { IP, CP, WEB, PUB, path, seen, DIRS: ['out', 'in', 'peer'], FAULTS: ['none', 'forward', 'policy', 'masq', 'bind', 'overlap'] };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Hostnet = api;
})(typeof self !== 'undefined' ? self : this);
