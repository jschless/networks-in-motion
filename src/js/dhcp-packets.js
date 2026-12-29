/* Turns the frames of the DHCP model into packets. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, M = node ? require('./dhcp.js') : root.Dhcp;
  const TYPE = { Discover: 1, Offer: 2, Request: 3, Decline: 4, Ack: 5, Nak: 6 };
  const ABOUT = { Discover: 'Is there a server for me?', Offer: 'The server holds this address for the client for a short time.', Request: 'The client asks for one address, or for more time with the one it has.', Decline: 'The client found that somebody else uses the address.', Ack: 'The lease is granted. Nothing before this message counts.', Nak: 'The client can’t have this address and must start again.' };
  const text = s => [...s].map(c => c.charCodeAt(0));

  function dhcp(f) {
    const d = f.d, reply = M.FROM_SERVER.includes(d.type), lease = d.type === 'Offer' || d.type === 'Ack', was = d.was || {}, ch = (v, k) => (k in was && was[k] !== v ? `${v}, was ${was[k]}` : v);
    const kind = reply ? 'reply' : d.ciaddr !== M.ZERO ? (f.dst === M.ALL || d.giaddr !== M.ZERO ? 'rebind' : 'renew') : '';
    const bcast = f.dst === M.ALL, p = W.udp({ ...f, dstNote: bcast ? 'Broadcast. The packet stays on this link, and no router forwards it.' : f.dst === d.giaddr ? 'The relay’s address, copied from giaddr. The server needs a route back to it.' : reply ? (f.dst === d.ciaddr ? 'The client’s address. It is valid, so this is an ordinary routed packet.' : 'The new address. The client doesn’t use it yet, so the relay gets the MAC address from chaddr and not from ARP.') : d.giaddr !== M.ZERO ? 'The helper address. The relay turned a broadcast into a unicast.' : 'The server that gave the lease, taken from option 54.' }, { sport: f.sport, dport: f.dport, name: f.dport === 67 ? 'DHCP server or relay' : 'DHCP client' }, p => {
      p.layer('DHCP', `${M.word(d.type)}${d.was ? ', changed by the relay' : d.stripped ? ', option 82 removed' : ''}`, true); const at = p.bytes.length, ip = (n, k, v, note) => p.f(n, v, W.ip(k), note);
      p.f('Operation', reply ? '2, reply' : '1, request', [reply ? 2 : 1], 'Only the direction. What kind of message this is stands in option 53.');
      p.f('Hardware type and length', 'Ethernet, 6', [1, 6], 'The kind and length of the client’s hardware address.');
      p.f('Hops', ch(d.hops, 'hops'), [d.hops], d.was ? 'The relay raised it by one. A relay drops a message with too many hops, which ends relay loops.' : 'Relays raise this. Clients and servers send 0.');
      p.f('Transaction ID', W.hex(d.xid, 8), W.u32(d.xid), 'A random number from the client. It ignores replies with any other number, because broadcasts for its neighbors reach it too.');
      p.f('Seconds', d.secs, W.u16(d.secs), 'Seconds since the client began. Some relays and backup servers wait until this isn’t zero.');
      p.f('Flags', d.bcast ? '0x8000, broadcast' : '0x0000, unicast', d.bcast ? [0x80, 0] : [0, 0], d.bcast ? (d.type === 'Nak' ? 'The server sets it in a NAK that goes through a relay, because the client may have no valid address.' : 'The client can’t receive unicast before its address is set, so it asks for replies by broadcast.') : 'The client can receive unicast frames for an address it doesn’t have yet.');
      ip('Client address (ciaddr)', d.ciaddr, d.ciaddr, d.ciaddr === M.ZERO ? 'Zero unless the client already has a valid lease on an address.' : 'The address the client is using now. A Request with this field filled is a renewal or a rebind.');
      ip('Your address (yiaddr)', d.yiaddr, d.yiaddr, d.yiaddr === M.ZERO ? 'Filled in by the server, in an Offer or an ACK.' : 'The address the server gives to the client.');
      ip('Next server (siaddr)', M.ZERO, M.ZERO, 'Where to boot from, not who the DHCP server is. That is option 54.');
      ip('Relay address (giaddr)', d.giaddr, ch(d.giaddr, 'giaddr'), d.giaddr === M.ZERO ? 'Zero: no relay has touched this. The server uses the subnet of the interface it arrived on.' : reply ? 'Copied from the request. It tells the server where to send the reply.' : 'Written by the first relay: the address of the interface that heard the client. The server picks the scope by this field.');
      p.f('Client hardware address (chaddr)', M.MAC.PC, [...W.mac(M.MAC.PC), ...Array(10).fill(0)], 'The client’s MAC address, in a 16-byte field. The Ethernet source changes at the relay, and this doesn’t.');
      p.f('Server name', 'empty', Array(64).fill(0), 'Left over from BOOTP. It is usually empty.'); p.f('Boot file', 'empty', Array(128).fill(0), 'For network boot. Option 67 does the same job.');
      p.f('Magic cookie', '0x63825363', [99, 130, 83, 99], 'Says that DHCP options follow. Plain BOOTP is the same packet without them.');
      p.layer('DHCP options', lease ? `lease ${d.lease} s` : d.o82 ? 'with option 82' : '', true);
      const opt = (n, name, v, b, note) => p.f(`Option ${n}: ${name}`, v, [n, b.length, ...b], note);
      opt(53, 'message type', `${TYPE[d.type]}, ${M.word(d.type)}`, [TYPE[d.type]], ABOUT[d.type]);
      if (!reply) opt(61, 'client identifier', `1, ${M.MAC.PC}`, [1, ...W.mac(M.MAC.PC)], 'How the server recognizes the client. Here it is the hardware type and the MAC address, so an IOS reservation has to begin with 01.');
      if (d.req) opt(50, 'requested address', d.req, W.ip(d.req), d.type === 'Decline' ? 'The address the client refuses.' : 'The address the client wants. ciaddr stays zero, because the client may not use it yet.');
      if (d.sid) opt(54, 'server identifier', d.sid, W.ip(d.sid), reply ? 'Who is answering. The client sends its renewals here.' : 'The server the client chose. Every other server withdraws its offer.');
      if (lease) {
        opt(51, 'lease time', `${d.lease} s, 8 hours`, W.u32(d.lease), 'How long the client may use the address.');
        opt(58, 'renewal time (T1)', `${M.T1} s`, W.u32(M.T1), 'When to ask this server for more time. 50% of the lease unless the server says otherwise.'); opt(59, 'rebinding time (T2)', `${M.T2} s`, W.u32(M.T2), 'When to ask any server. 87.5% of the lease by default.');
        opt(1, 'subnet mask', '255.255.255.0', [255, 255, 255, 0], 'Taken from the scope. It comes before option 3.'); opt(3, 'router', d.gw, W.ip(d.gw), 'The client’s default gateway. Nothing checks that it exists.');
        opt(6, 'DNS servers', '10.0.99.53', W.ip('10.0.99.53'), 'A list, in order of preference.'); opt(15, 'domain name', 'example.com', text('example.com'), 'Added to short names.');
      }
      if (!reply && d.type !== 'Decline') { opt(12, 'host name', 'pc-10', text('pc-10'), 'Some servers use it to update DNS.'); opt(55, 'parameter list', '1, 3, 6, 15, 121', [1, 3, 6, 15, 121], 'The options the client wants. A server may leave out what isn’t on this list.'); }
      if (d.o82) { const c = text('Gi0/0'), m = W.mac(M.MAC.lan); opt(82, 'relay agent information', `circuit Gi0/0, remote ${M.MAC.lan}`, [1, c.length, ...c, 2, 6, ...m], reply ? 'The server returns it unchanged, and the relay removes it before the client sees it.' : 'Added by the relay. Circuit ID says which port, and remote ID says which device. The format depends on the vendor.'); }
      p.f('Option 255: end', 'end', [255], 'The last option.');
      const n = 300 - (p.bytes.length - at); if (n > 0) p.f('Option 0: padding', `${n} zero bytes`, Array(n).fill(0), 'Fills the message to 300 bytes. Old BOOTP relays drop anything shorter.');
    });
    const src = p.layers.find(l => l.name === 'IPv4').fields.find(x => x.n === 'Source');
    if (f.src === M.ZERO) src.note = 'All zeros: the client has no address yet.'; else if (d.was) src.note = 'The relay is the sender now. Here it uses the same address as in giaddr. Some relays use the interface toward the server.';
    return p.look(d.type === 'Nak' ? 'Option 53: message type' : d.was ? 'Relay address (giaddr)' : kind === 'renew' || kind === 'rebind' ? 'Client address (ciaddr)' : f.dst === d.giaddr ? 'Destination' : lease ? 'Your address (yiaddr)' : d.sid ? 'Option 54: server identifier' : d.req ? 'Option 50: requested address' : 'Transaction ID');
  }
  function build(f) {
    if (!f.arp) return dhcp(f);
    const p = W.arp(f.arp), F = n => p.layers[1].fields.find(x => x.n === n);
    if (f.arp.op === 1 && f.arp.sip === M.ZERO) { p.layers[1].sum = `probe: does anyone have ${f.arp.tip}?`; F('Sender IP').note = 'Zero, so that nobody puts an address into their cache that may turn out to be a duplicate.'; F('Target IP').note = 'The address the client wants to use. Any answer means that it is taken.'; return p.look('Sender IP'); }
    return p.look(f.arp.op === 1 ? 'Target IP' : 'Sender MAC');
  }
  const api = { build };
  if (node) module.exports = api; else root.DhcpPackets = api;
})(typeof self !== 'undefined' ? self : this);
