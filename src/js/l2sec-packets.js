/* Turns the messages of the layer 2 protection model into packets. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, M = node ? require('./l2sec.js') : root.L2sec;
  const TYPE = { Discover: 1, Offer: 2, Request: 3, Ack: 5 }, WORD = t => (t === 'Ack' ? 'ACK' : t), XID = 0x3a7c19e2;

  function dhcp(d) {
    const reply = d.type === 'Offer' || d.type === 'Ack', srv = d.from;
    const h = reply ? { smac: M.MAC[srv], dmac: M.FF, src: M.IP[srv], dst: M.ALL } : { smac: M.MAC.A, dmac: M.FF, src: M.ZERO, dst: M.ALL };
    const p = W.udp({ ...h, ttl: 64, dstNote: 'Broadcast, so it stays in this VLAN.' }, { sport: reply ? 67 : 68, dport: reply ? 68 : 67, name: reply ? 'DHCP client' : 'DHCP server' }, p => {
      p.layer('DHCP', WORD(d.type), true); const at = p.bytes.length, ip = (n, v, note) => p.f(n, v, W.ip(v), note);
      p.f('Operation', reply ? '2, reply' : '1, request', [reply ? 2 : 1], 'The direction: from a client, or from a server.'); p.f('Hardware type and length', 'Ethernet, 6', [1, 6], 'The kind and length of the client’s hardware address.');
      p.f('Hops', 0, [0], 'A relay raises this. No relay is involved here.'); p.f('Transaction ID', W.hex(XID, 8), W.u32(XID), 'Picked by the client. It ignores replies that carry another number.');
      p.f('Seconds', 0, [0, 0], 'Seconds since the client began.'); p.f('Flags', '0x8000, broadcast', [0x80, 0], 'The client asks for replies by broadcast.');
      ip('Client address (ciaddr)', M.ZERO, 'Zero until the client has a valid lease.'); ip('Your address (yiaddr)', reply ? d.ip : M.ZERO, reply ? 'The address for the client. In an ACK, snooping copies it into the binding table.' : 'Filled in by the server.');
      ip('Next server (siaddr)', M.ZERO, 'For network boot.'); ip('Relay address (giaddr)', M.ZERO, d.o82 ? 'Zero, although option 82 is here. A real relay fills in both, so many servers and relays reject this combination.' : 'Zero: no relay has touched this.');
      p.f('Client hardware address (chaddr)', M.MAC.A, [...W.mac(M.MAC.A), ...Array(10).fill(0)], 'Whom the lease is for. On an untrusted port, snooping also checks that it matches the Ethernet source.');
      p.f('Server name', 'empty', Array(64).fill(0), 'Left over from BOOTP.'); p.f('Boot file', 'empty', Array(128).fill(0), 'For network boot.'); p.f('Magic cookie', '0x63825363', [99, 130, 83, 99], 'Says that DHCP options follow.');
      p.layer('DHCP options', d.o82 ? 'with option 82' : '', true); const opt = (n, name, v, b, note) => p.f(`Option ${n}: ${name}`, v, [n, b.length, ...b], note);
      opt(53, 'message type', `${TYPE[d.type]}, ${WORD(d.type)}`, [TYPE[d.type]], reply ? 'What snooping looks at. Only a server sends this type, so it may come in only on a trusted port.' : 'What snooping looks at. Clients may send this type from any port.');
      if (d.type === 'Request') opt(50, 'requested address', d.ip, W.ip(d.ip), 'The address from the Offer that the client chose.');
      if (reply || d.sid) opt(54, 'server identifier', reply ? M.IP[srv] : d.sid, W.ip(reply ? M.IP[srv] : d.sid), srv === 'X' || d.sid === M.IP.X ? 'X. On a client, this is the quickest way to spot a wrong server.' : 'Which server this is about.');
      if (reply) { opt(51, 'lease time', `${M.LEASE} s, 8 hours`, W.u32(M.LEASE), 'The binding expires together with the lease.'); opt(1, 'subnet mask', '255.255.255.0', [255, 255, 255, 0], 'The size of the subnet.');
        opt(3, 'router', M.IP[srv], W.ip(M.IP[srv]), srv === 'X' ? 'The harm is done here. The client will send everything for other subnets to X.' : 'The client’s default gateway.'); }
      if (d.o82) opt(82, 'relay agent information', `circuit: VLAN 10, port 0/1; remote: ${M.MAC.S1}`, [1, 6, 0, 4, 0, 10, 0, 1, 2, 8, 0, 6, ...W.mac(M.MAC.S1)], 'Added by S1, the switch, and not by a relay. Circuit ID says which VLAN and port, and remote ID says which switch.');
      p.f('Option 255: end', 'end', [255], 'The last option.');
      const n = 300 - (p.bytes.length - at); if (n > 0) p.f('Option 0: padding', `${n} zero bytes`, Array(n).fill(0), 'Fills the message to 300 bytes.');
    });
    return p.look(d.o82 ? 'Option 82: relay agent information' : reply && srv === 'X' ? 'Option 3: router' : 'Option 53: message type');
  }
  function arp(a) {
    const p = W.arp(a), F = n => p.layers.find(l => l.name === 'ARP').fields.find(x => x.n === n), lie = a.smac === M.MAC.X && a.sip === M.IP.R1;
    F('Sender IP').note = lie ? 'The gateway’s address, sent by X. ARP inspection looks this up for the port and finds that it belongs to somebody else.' : 'ARP inspection looks up this address and the sender MAC for the port that the message came in on.';
    return p.look('Sender IP');
  }
  function ping(k) {
    const p = W.ping({ ttl: 64, seq: 1, smac: k.smac, dmac: k.dmac, src: k.src, dst: M.IP.far }), src = p.layers.find(l => l.name === 'IPv4').fields.find(x => x.n === 'Source'), spoof = k.smac === M.MAC.X;
    src.note = spoof ? 'A’s address, although the frame comes from X. IP source guard compares this field with the entry for the port.' : 'IP source guard compares this field with the entry for the port.';
    src.n = 'Source IP';
    return p.look(k.dmac === M.MAC.X ? 'Destination' : 'Source IP');
  }
  const build = k => (k.dhcp ? dhcp(k) : k.arp ? arp(k) : ping(k));

  /* Frames for the port security figure. An ordinary ARP request will do, since only the Ethernet source matters. */
  const NUM = { A: 21, B: 22, C: 23 };
  function frame(m) {
    const one = m.length === 1, smac = one ? M.MAC[m] : m, p = W.arp({ op: 1, smac, dmac: M.FF, sip: one ? '10.0.10.' + NUM[m] : M.IP.X, tip: M.IP.R1 });
    p.layers[0].fields.find(x => x.n === 'Source').note = one ? 'The only field that port security looks at. The sender chooses it, so this is a count and not an identity.' : 'Made up by X. A switch learns from this field and has no way to tell that the device doesn’t exist.';
    return p.look('Source');
  }
  const leak = () => W.ping({ ttl: 63, seq: 1, smac: M.MAC.R1, dmac: '02:00:00:00:00:48', src: M.IP.far, dst: '10.0.10.72' }).look('Destination');
  const api = { build, frame, leak };
  if (node) module.exports = api; else root.L2secPackets = api;
})(typeof self !== 'undefined' ? self : this);
