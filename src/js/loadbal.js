/* One balancer, two servers and the way back. No drawing code.
   run({ mode, gw, vip, client }) follows one web request. Every host forwards by its own rules, so a broken design fails by itself.
   mode: l7 and l4 are proxies, dnat rewrites the destination, dsr is direct server return. gw: the servers' default gateway.
   vip: does the servers' loopback hold the virtual address: 'none', 'quiet' (no ARP answers) or 'loud'. */
(function (root) {
  const IP = { C: '10.0.50.7', D: '10.0.20.50', R1: '10.0.20.1', LB: '10.0.20.5', VIP: '10.0.20.10', S1: '10.0.20.21', S2: '10.0.20.22' };
  const MODE = { l7: 'layer 7 proxy', l4: 'layer 4 proxy', dnat: 'destination NAT', dsr: 'direct server return' };
  /* The settings that each mode needs to work. */
  const GOOD = { l7: { gw: 'R1', vip: 'none' }, l4: { gw: 'R1', vip: 'none' }, dnat: { gw: 'LB', vip: 'none' }, dsr: { gw: 'R1', vip: 'quiet' } };
  const CP = 40001, LP = 50001, HOST = 'shop.example.com', ISN = { client: 1000, LB: 3000, S1: 5000, front: 7000 };
  const get = xff => ['GET / HTTP/1.1', 'Host: ' + HOST, ...(xff ? ['X-Forwarded-For: ' + xff] : [])], ok = ['HTTP/1.1 200 OK', 'Content-Length: 12'], BODY = 'Served by S1';
  const size = lines => lines.join('\r\n').length + 4, local = a => a.startsWith('10.0.20.');

  function run(o) {
    const { mode, gw, vip, client } = o, me = IP[client], ev = [], proxy = mode === 'l7' || mode === 'l4', dsr = mode === 'dsr', owner = vip === 'loud' ? 'S1' : 'LB';
    const st = { front: '', back: '', sees: '', real: '', lbIn: 0, lbOut: 0, arp: dsr || vip === 'loud' ? '' : 'LB' }, asker = client === 'C' ? 'R1' : 'D';
    const between = (a, b) => (a === 'C' ? ['C', 'R1', 'SW1', b] : b === 'C' ? [a, 'SW1', 'R1', 'C'] : [a, 'SW1', b]);
    const add = (e, note, set = {}) => { Object.assign(st, set); ev.push({ ...e, note, st: { ...st } }); };
    /* A TCP segment as seen on VLAN 20. hw: the MAC address it is sent to, when that isn't the last host of the way. */
    const tcp = (from, to, seg, note, set, lost) => { const L2 = x => (x === 'C' ? 'R1' : x); if (to === 'LB' && from === client) st.lbIn++; if (from === 'LB' && to === client) st.lbOut++;
      add({ kind: 'tcp', way: between(from, to), lost, seg: { smac: L2(from), dmac: L2(to), ttl: from === 'C' ? 63 : 64, ...seg }, dir: [client, 'LB'].includes(from) && to !== client ? 'in' : 'out' }, note, set); };
    const ask = { src: me, dst: IP.VIP, sport: CP, dport: 80 }, answer = { src: IP.VIP, dst: me, sport: 80, dport: CP };
    const SYN = { flags: 'SYN', seq: ISN.client }, GET = (x, srv, ack) => ({ flags: 'PSH, ACK', seq: x + 1, ack: ack + 1, lines: srv }), REQ = size(get());
    const SA = (x, peer) => ({ flags: 'SYN, ACK', seq: x, ack: peer + 1 }), RES = (x, peer, n) => ({ flags: 'PSH, ACK', seq: x + 1, ack: peer + 1 + n, lines: ok, body: BODY });
    let good = false;
    const end = (works, note) => { good = works; add({ kind: 'end' }, note); };
    const retry = () => end(false, `${client} sends the SYN again after about one second and keeps trying for a while. Each try ends the same way, and the browser reports a timeout. The balancer’s own checks of S1 still pass.`);

    /* Who owns the virtual address on this VLAN? Shown where it matters. */
    if (!st.arp) {
      const who = `${asker} wants to send to the virtual address ${IP.VIP} and asks the VLAN who has it.`;
      add({ kind: 'arp', way: [asker, 'SW1'], flood: true, arp: { op: 1, from: asker } }, who + (dsr ? ' Three machines hold this address: the balancer and, on their loopbacks, both servers.' : ' The servers hold it on their loopbacks, too.'));
      add({ kind: 'arp', way: ['LB', 'SW1', asker], arp: { op: 2, from: 'LB', to: asker } }, vip === 'quiet' ? 'Only the balancer answers. The servers have been told to keep quiet about an address that isn’t on the interface where the question came in.' : vip === 'none' ? 'The balancer answers with its own MAC address.' : `The balancer answers, and ${asker} stores its MAC address. That is how it should be.`, { arp: 'LB' });
      if (vip === 'loud') {
        add({ kind: 'arp', way: ['S2', 'SW1', asker], arp: { op: 2, from: 'S2', to: asker } }, `S2 answers as well, because Linux replies for any address it holds, on any interface. ${asker} overwrites its entry.`, { arp: 'S2' });
        add({ kind: 'arp', way: ['S1', 'SW1', asker], arp: { op: 2, from: 'S1', to: asker } }, `S1 is the last to answer, so ${asker} keeps S1’s MAC address. The balancer is now out of the picture, and which machine wins can change with every ARP refresh.`, { arp: 'S1' });
      }
    }
    /* A server sends to the client. Returns true when the client accepts it. */
    const back = (seg, what, set) => {
      const mine = seg.src === IP.VIP, direct = local(seg.dst), hop = direct ? client : gw;
      if (hop === 'LB') {
        if (seg.src === IP.VIP) { tcp('S1', 'LB', seg, `S1 answers from ${IP.VIP} and hands the packet to its default gateway, which is the balancer. The balancer holds ${IP.VIP} itself. A packet that comes in from its own address looks forged, so Linux drops it.`, { ...set, dead: 'at the balancer' }, true); return false; }
        tcp('S1', 'LB', seg, `${what} The packet is addressed to the client, ${me}, and S1’s default gateway is the balancer. So the answer passes the one box that knows what was changed.`, set);
        tcp('LB', client, { ...seg, src: IP.VIP, ttl: 63 }, seg.flags === 'SYN, ACK' ? `The balancer finds the connection in its table and puts ${IP.VIP} back as the source. ${client} gets its answer from the address it called.` : `The source changes back to ${IP.VIP}, and the page arrives. The balancer carried every byte of it.`); return true;
      }
      const why = direct ? `${client} is on S1’s own subnet, so S1 needs no gateway and answers directly.` : 'S1’s default gateway is R1, so the answer goes there and misses the balancer.';
      if (mine) { tcp('S1', client, seg, `${what} ${why} ${seg.lines ? 'The balancer never carries the large half of the traffic.' : `The source is ${IP.VIP}, the address ${client} called, so ${client} accepts it.`}`, set); return true; }
      tcp('S1', client, seg, `${what} ${why} Nobody changes the source back, and the packet arrives from ${seg.src}.`, set);
      tcp(client, 'S1', { src: me, dst: seg.src, sport: CP, dport: 80, flags: 'RST', seq: ISN.client + 1 }, `${client} called ${IP.VIP} and knows nothing of ${seg.src}. It refuses the connection with a RST, sent to S1.`, { front: 'SYN sent', back: 'reset', dead: 'at the client' });
      return false;
    };
    if (owner === 'S1') {
      /* The client's side reaches S1 without the balancer. */
      tcp(client, 'S1', { ...ask, ...SYN }, `${client} opens the connection. The frame goes straight to S1’s MAC address. S1 holds ${IP.VIP}, so it accepts.`, { sees: me, real: 'the IP header', back: 'SYN received' });
      if (!back({ ...answer, ...SA(ISN.S1, ISN.client) }, `S1 answers from ${IP.VIP}.`)) { retry(); return pack(); }
      tcp(client, 'S1', { ...ask, ...GET(ISN.client, get(), ISN.S1) }, 'The request goes the same way. The balancer sees nothing and counts nothing.', { back: 'open' });
      back({ ...answer, ...RES(ISN.S1, ISN.client, REQ) }, 'S1 sends the page.');
      end(true, `The page works, which is why this lasts. But ${client === 'C' ? 'everybody behind R1' : 'D'} now uses S1, whatever the balancer thinks, even if S1 fails its health check. ${client === 'C' ? 'Click R1 to see its ARP entry.' : 'The cause is one line in D’s ARP cache.'}`);
      return pack();
    }
    if (proxy) {
      tcp(client, 'LB', { ...ask, ...SYN }, `${client} opens a connection to ${IP.VIP}. It ends here: a proxy is the server as far as ${client} can tell.`, { front: 'SYN received' });
      tcp('LB', client, { ...answer, ...SA(ISN.front, ISN.client) }, 'The balancer answers by itself. No server knows about this connection yet.', { front: 'open' });
      const askGet = () => tcp(client, 'LB', { ...ask, ...GET(ISN.client, get(), ISN.front) }, mode === 'l7' ? 'Now the request arrives. A layer 7 balancer waits for it, because the path, the host name or a cookie may decide which server gets it.' : 'The request arrives. The balancer copies the bytes without reading them, so they could be encrypted or not be HTTP at all.');
      if (mode === 'l7') askGet();
      const B = { src: IP.LB, dst: IP.S1, sport: LP, dport: 80 }, R = { src: IP.S1, dst: IP.LB, sport: 80, dport: LP }, line = `PROXY TCP4 ${me} ${IP.VIP} ${CP} 80`, req = mode === 'l7' ? get(me) : get(), pre = mode === 'l4' ? line.length + 2 : 0;
      tcp('LB', 'S1', { ...B, flags: 'SYN', seq: ISN.LB }, `The balancer picks S1 and opens a second connection, from its own address ${IP.LB}. ${mode === 'l4' ? 'It chose before seeing any data.' : 'In practice it often reuses one that is already open.'}`, { back: 'SYN sent', sees: IP.LB, real: 'not yet' });
      tcp('S1', 'LB', { ...R, ...SA(ISN.S1, ISN.LB) }, 'S1 answers the balancer, its neighbor on the same subnet. The default gateway of the servers plays no part, so routing can’t break this.', { back: 'open' });
      if (mode === 'l4') { tcp('LB', 'S1', { ...B, flags: 'PSH, ACK', seq: ISN.LB + 1, ack: ISN.S1 + 1, line }, `Before anything else, the balancer sends one line of text with the real addresses. This is the PROXY protocol. S1 must expect it, or it takes the line for a broken request.`, { real: 'the PROXY line' }); askGet(); }
      tcp('LB', 'S1', { ...B, flags: 'PSH, ACK', seq: ISN.LB + 1 + pre, ack: ISN.S1 + 1, lines: req }, mode === 'l7' ? `The balancer sends the request on with one more header: X-Forwarded-For says ${me}. Without it, S1’s log would show ${IP.LB} for every visitor.` : 'The balancer passes the same bytes on to S1. It added nothing to the request itself.', mode === 'l7' ? { real: 'X-Forwarded-For' } : {});
      tcp('S1', 'LB', { ...R, ...RES(ISN.S1, ISN.LB, pre + size(req)) }, 'S1 answers the balancer. It has no connection with the client.');
      tcp('LB', client, { ...answer, ...RES(ISN.front, ISN.client, REQ) }, `The balancer copies the page to ${client}’s connection. Both directions pass it, always.`);
      end(true, `It works, and it doesn’t care where ${client} is or what the servers’ gateway is. The price: S1 learns the real client only if the balancer says so, and the balancer carries all traffic.`);
      return pack();
    }
    /* dnat and dsr: one connection, from the client to S1. */
    const hop = (seg, first) => {
      tcp(client, 'LB', { ...ask, ...seg }, first ? `${client} opens a connection to ${IP.VIP}. This balancer doesn’t answer. It picks S1 and remembers the choice for this pair of addresses and ports.` : 'The request follows. The balancer finds the connection in its table, so it goes to the same server.', { front: first ? 'SYN seen' : 'open' });
      const t = client === 'C' ? 62 : 63;
      if (!dsr) { tcp('LB', 'S1', { ...ask, ...seg, dst: IP.S1, ttl: t }, first ? `The balancer replaces the destination ${IP.VIP} with ${IP.S1}. The source stays ${me}, so S1 sees the real client.` : 'The destination changes again, and S1 gets the request.', { sees: me, real: 'the IP header', back: first ? 'SYN received' : 'open' }); return true; }
      const has = vip === 'quiet';
      tcp('LB', 'S1', { ...ask, ...seg, ttl: t }, !has ? `The balancer sends the packet on, still addressed to ${IP.VIP}, in a frame to S1. But S1 doesn’t have that address. The packet isn’t for S1, and S1 is no router, so it drops it without a word.` : first ? `The balancer changes only the destination MAC address, to S1’s. The IP packet is still for ${IP.VIP}, and S1 accepts it because its loopback holds that address.` : 'Again only the MAC address changes. Requests are small, so the balancer has little to carry.', has ? { sees: me, real: 'the IP header', back: first ? 'SYN received' : 'open' } : { dead: 'at S1' }, !has);
      return has;
    };
    const from = dsr ? answer : { ...answer, src: IP.S1 };
    if (!hop(SYN, true)) { retry(); return pack(); }
    if (!back({ ...from, ...SA(ISN.S1, ISN.client) }, 'S1 answers.')) { retry(); return pack(); }
    hop(GET(ISN.client, get(), ISN.S1), false);
    back({ ...from, ...RES(ISN.S1, ISN.client, REQ) }, 'S1 sends the page.');
    end(true, dsr ? `It works, and the balancer saw ${st.lbIn} packets in and none out. It never learns whether S1 answered, and it can’t change a port, read a cookie or decrypt anything.` : `It works, and S1 sees the real client without any help. It depends on one thing that isn’t set on the balancer: every answer has to come back through it.`);
    return pack();
    function pack() { return { o, ev, works: good, n: ev.length, arp: ev[ev.length - 1].st.arp }; }
  }
  const api = { IP, MODE, GOOD, CP, LP, HOST, run, size };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Loadbal = api;
})(typeof self !== 'undefined' ? self : this);
