/* Turns FHRP events into packets. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, F = node ? require('./fhrp.js') : root.Fhrp;
  const MAC = { A: '02:00:00:00:00:0a', R1: '02:00:00:00:10:01', R2: '02:00:00:00:10:02' }, UP = { R1: ['02:00:00:00:13:01', '02:00:00:00:13:03'], R2: ['02:00:00:00:23:02', '02:00:00:00:23:03'] };
  const STATE = { Init: 1, Listen: 3, Speak: 4, Standby: 5, Active: 6 }, OP = { hello: 0, coup: 1 };
  const about = { dst: '224.0.0.102', dstNote: 'The HSRP version 2 group. Version 1 uses 224.0.0.2, so the two versions don’t hear each other.' };

  /* m = { from, state, pri, op, group, vip, auth } */
  function hsrp(m) {
    const g = m.group ?? F.GROUP, vip = m.vip || F.VIP, act = m.state === 'Active', op = m.op || 'hello', st = STATE[m.state], word = (m.auth || 'cisco').padEnd(8, '\0');
    return W.pad(W.udp({ smac: act ? F.PROTO.hsrp.vmac(g) : MAC[m.from], dmac: '01:00:5e:00:00:66', src: F.IP[m.from], ...about, ttl: 1, tos: 0xc0, tosName: 'CS6' }, { sport: 1985, dport: 1985, name: 'HSRP' }, p => {
      p.layer('HSRP group state', `${op === 'coup' ? 'Coup' : 'Hello'}, ${m.state}, priority ${m.pri}`, true);
      p.f('TLV type', '1, group state', [1], 'Version 2 is built from type, length and value blocks, so new ones can be added.');
      p.f('TLV length', 40, [40], 'Bytes after this field.');
      p.f('Version', 2, [2], 'HSRP version 2.');
      p.f('Operation', `${OP[op]}, ${op === 'coup' ? 'Coup' : 'Hello'}`, [OP[op]], op === 'coup' ? 'Coup: the sender is taking over the active role now. This is preemption on the wire.' : '0 Hello, 1 Coup, 2 Resign. A router that is shut down cleanly sends Resign, so nobody has to wait for the hold timer.');
      p.f('State', `${st}, ${m.state}`, [st], 'The sender’s state. Only routers in Speak, Standby and Active send Hellos.');
      p.f('IP version', 4, [4], 'Version 2 also carries IPv6 groups.');
      p.f('Group', g, W.u16(g), `Sets the virtual MAC, ${F.dots(F.PROTO.hsrp.vmac(g))}. The range is 0 to 4095. A router ignores groups it isn’t in.`);
      p.f('Identifier', MAC[m.from], W.mac(MAC[m.from]), 'The sender’s own MAC address. The Ethernet source hides it when the active router speaks.');
      p.f('Priority', m.pri, W.u32(m.pri), 'The highest wins. Tracking works by lowering this number.');
      p.f('Hello time', '3000 ms', W.u32(3000), 'Milliseconds, where version 1 had whole seconds.');
      p.f('Hold time', '10000 ms', W.u32(10000), 'How long to wait after the last Hello. A router with no timers of its own learns them from the active router.');
      p.f('Virtual IP', vip, [...W.ip(vip), ...Array(12).fill(0)], 'The hosts’ default gateway. The field has 16 bytes, so that an IPv6 address fits.');
      p.layer('HSRP text authentication', `“${m.auth || 'cisco'}”`);
      p.f('TLV type', '3, text authentication', [3], 'MD5 authentication uses type 4 instead.'); p.f('TLV length', 8, [8], 'Bytes after this field.');
      p.f('Password', m.auth || 'cisco', [...word].map(c => c.charCodeAt(0)), 'Plain text, and “cisco” unless you change it. It stops accidents, not attackers.');
    })).look(op === 'coup' ? 'Operation' : m.look || 'Priority');
  }

  function vrrp(m) {
    const g = m.group ?? F.GROUP, vip = m.vip || F.VIP, src = F.IP[m.from];
    return W.pad(W.frame({ smac: F.PROTO.vrrp.vmac(g), dmac: '01:00:5e:00:00:12', src, dst: '224.0.0.18', dstNote: 'The VRRP group. Only routers listen to it.', ttl: 255, proto: 112, protoNote: 'VRRP runs directly on IP, with no UDP port. An ACL must permit protocol 112.', tos: 0xc0, tosName: 'CS6' }, p => {
      p.layer('VRRP version 3', `advertisement, priority ${m.pri}`, true); const at = p.bytes.length;
      p.f('Version and type', '3, advertisement', [0x31], 'Version in the top four bits. Advertisement is the only message VRRP has.');
      p.f('Virtual router ID', g, [g], `One byte, 1 to 255. Sets the virtual MAC, ${F.dots(F.PROTO.vrrp.vmac(g))}. It must be unique on the VLAN.`);
      p.f('Priority', m.pri, [m.pri], 'The highest wins. 255 means the sender owns the virtual address. 0 means it is leaving, so a backup needn’t wait.');
      p.f('Address count', 1, [1], 'How many virtual addresses follow.');
      p.f('Advertisement interval', '100 (1 s)', W.u16(100), 'Hundredths of a second, in the lower 12 bits. A backup learns it from here and uses it for its down timer.');
      const ck = p.f('Checksum', '', [0, 0], '');
      p.f('Virtual IP', vip, W.ip(vip), 'The hosts’ default gateway.');
      const body = p.bytes.slice(at), c = W.sum16(body), alt = W.sum16([...W.ip(src), ...W.ip('224.0.0.18'), 0, 112, ...W.u16(body.length), ...body]), h = x => '0x' + x.toString(16).padStart(4, '0');
      p.patch(ck, h(c), W.u16(c));
      ck.note = `For IPv4, RFC 9568 covers the VRRP message only. Some devices also add the IP addresses, which gives ${h(alt)}, and drop packets that don’t match. Wireshark expects that too, unless you turn on “V3 checksum as in V2”.`;
    })).look(m.look || 'Priority');
  }

  const say = (proto, m) => (proto === 'hsrp' ? hsrp : vrrp)(m);
  function garp(proto, group = F.GROUP, vip = F.VIP) {
    const v = F.PROTO[proto].vmac(group), p = W.arp({ smac: v, dmac: 'ff:ff:ff:ff:ff:ff', op: 1, sip: vip, tip: vip }), L = p.layers[1], f = n => L.fields.find(x => x.n === n);
    L.sum = `gratuitous: ${vip} is at ${v}`;
    f('Operation').note = 'A request that nobody has to answer. The sender asks for its own address, so that everyone hears it.';
    f('Sender MAC').note = 'The virtual MAC. It didn’t change, so a host that has it cached has nothing to update.';
    f('Target MAC').note = 'Zero. No answer is wanted.'; f('Target IP').note = 'The same as the sender IP. That is what makes it gratuitous.';
    p.layers[0].fields.find(x => x.n === 'Source').note = 'The virtual MAC. This field is what moves the address to a new port in every switch’s table.';
    return p.look('Source');
  }
  /* The nth routed leg of a ping: 0 is A to its gateway, then each router in turn. */
  const legs = p => { const rs = p.path.filter(x => x[0] === 'R' && x !== 'R3'); return [['A', p.path.length > 2 ? rs[0] : 'S1'], ...rs.slice(0, p.ok ? 2 : 0).map((x, i) => [x, rs[i + 1] || 'R3'])]; };
  function ping(proto, p, n) {
    const [from, to] = legs(p)[n], v = F.PROTO[proto].vmac(F.GROUP), h = { ttl: 64 - n, seq: p.n, src: '10.0.10.10', dst: '10.0.99.10' };
    if (from === 'A') return W.ping({ ...h, smac: MAC.A, dmac: v }).look('Destination');
    return W.ping({ ...h, smac: to === 'R3' ? UP[from][0] : MAC[from], dmac: to === 'R3' ? UP[from][1] : MAC[to] }).look('Time to live');
  }
  /* One message of the ladder, with the sender's own settings. */
  const elected = (m, e) => { const c = m.cfg[e.from]; return e.pkt.kind === 'garp' ? garp(m.proto, c.group, c.vip) : say(m.proto, { from: e.from, state: e.pkt.state, pri: c.pri, group: c.group, vip: c.vip, auth: c.auth, look: { group: m.proto === 'hsrp' ? 'Group' : 'Virtual router ID', auth: m.proto === 'hsrp' ? 'Password' : 'Priority', vip: 'Virtual IP' }[m.fault] }); };
  const api = { elected, hsrp, vrrp, say, garp, ping, legs };
  if (node) module.exports = api; else root.FhrpPackets = api;
})(typeof self !== 'undefined' ? self : this);
