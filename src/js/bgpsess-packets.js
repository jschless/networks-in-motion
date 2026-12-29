/* Turns the events of the BGP session models into packets. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, B = node ? require('./bgp-wire.js') : root.BgpWire, S = node ? require('./bgpsess.js') : root.BgpSess, Auth = node ? require('./auth.js') : root.Auth;
  const m = x => '02:00:00:00:' + x, field = (p, layer, name) => p.layers.find(l => l.name === layer).fields.find(f => f.n === name), A = B.A;
  const MAC = { R1: m('12:01'), R2: m('12:02'), X: m('12:0a') }, ISN = { R1: 1000000, R2: 7000000 }, PFX = { R1: '10.1.0.0/16', R2: '10.2.0.0/16' };
  const TTL1 = 'eBGP packets leave with a TTL of 1 by default, so they can’t pass a single router. It limits how far this router’s own packets go. It says nothing about what it accepts.';

  /* A SYN with the MD5 option of RFC 2385. Wire.tcp has no other options than the segment size, so this builds the header itself. */
  function md5syn(h, { sport, seq, key }) {
    const p = new W.Packet(); W.ether(p, h, 0x800, 'IPv4');
    return W.ip4(p, { tos: 0xc0, tosName: 'CS6', ...h, proto: 6 }, p => {
      p.layer('TCP', `port ${sport} → 179, SYN, signed`, true); const at = p.bytes.length;
      p.f('Source port', sport, W.u16(sport), 'The sending program.'); p.f('Destination port', '179, BGP', W.u16(179), 'The program that should receive this.');
      p.f('Sequence number', seq, W.u32(seq), 'The number of the first byte in this segment.'); p.f('Acknowledgment number', 0, W.u32(0), 'Valid only when ACK is set.');
      p.f('Header length', '44 bytes', [0xb0], 'In 32-bit words, in the top four bits. The options make this header longer than usual.'); p.f('Flags', 'SYN', [2], 'SYN opens a connection.');
      p.f('Window', 16384, W.u16(16384), 'How many more bytes the sender can accept.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the segment and the IP addresses.'); p.f('Urgent pointer', 0, [0, 0], 'Not used.');
      p.f('Option: maximum segment size', 1460, [2, 4, ...W.u16(1460)], 'The largest segment this side will accept. Sent only with SYN.');
      const pseudo = n => [...W.ip(h.src), ...W.ip(h.dst), 0, 6, ...W.u16(n)], digest = Auth.md5([...pseudo(44), ...p.bytes.slice(at, at + 20), ...Auth.chars(key)]);
      p.f('Option: MD5 signature', Auth.hexs(digest), [19, 18, ...digest], 'MD5 over the addresses, the TCP header, the data and the password. The password itself is never sent. The receiver does the same with its own password, and a different result means that the segment is dropped without an answer.');
      p.f('Option: padding', '2 bytes', [1, 1], 'Fills the header up to a multiple of four bytes.');
      const c = W.sum16([...pseudo(44), ...p.bytes.slice(at)]); p.patch(ck, W.hex(c, 4), W.u16(c));
    }).look('Option: MD5 signature');
  }
  /* The router in the middle returns the IP header and the first eight bytes of what it dropped. */
  function exceeded(dropped, h) {
    const q = dropped.bytes.slice(14, 42), p = W.frame({ ...h, proto: 1, ttl: 255 }, p => {
      p.layer('ICMP', 'time to live exceeded', true); const at = p.bytes.length;
      p.f('Type', '11, time exceeded', [11], 'A router threw the packet away. Traceroute lives on this message.'); p.f('Code', '0, in transit', [0], 'The TTL ran out on the way.');
      const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.'); p.f('Unused', 0, [0, 0, 0, 0], 'Always zero here.');
      p.f('Original IP header', '20 bytes', q.slice(0, 20), 'The header of the packet that died. It tells the sender which one it was.');
      p.f('Original ports', `${(q[20] << 8) + q[21]} → 179`, q.slice(20, 24), 'Port 179 shows that this was BGP.'); p.f('Original sequence number', '', q.slice(24, 28), 'The next four bytes of the TCP header. A router has to return at least these eight.');
      const c = W.sum16(p.bytes.slice(at)); p.patch(ck, W.hex(c, 4), W.u16(c));
    });
    field(p, 'ICMP', 'Original sequence number').v = String(q.slice(24, 28).reduce((a, b) => a * 256 + b, 0));
    return p.look('Type');
  }

  /* Ethernet has a Type as well, so the one in BGP gets a longer name to be found by. */
  const showType = p => { const l = p.layers.find(l => l.name === 'BGP KEEPALIVE'); l.open = true; l.fields.find(f => f.n === 'Type').n = 'Message type'; return p.look('Message type'); };

  /* All packets of one ladder. Sequence numbers follow from the sizes of the messages before. */
  function up(run) {
    const { c } = run, open = {}, out = [];
    run.ev.forEach((e, i) => {
      if (!e.from) { out.push(null); return; }
      if (e.kind === 'icmp') { out.push(exceeded(out[i - 1], { smac: MAC.X, dmac: MAC.R1, src: '10.0.12.10', dst: S.LINK.R1 })); return; }
      const me = c[e.from], peer = e.from === 'R1' ? 'R2' : 'R1', them = c[peer], h = { smac: MAC[e.from], dmac: run.far ? MAC.X : MAC[peer], ttl: me.ttl };
      if (e.kind === 'syn') {
        const n = out.filter((p, k) => p && run.ev[k].kind === 'syn' && run.ev[k].from === e.from).length, x = { a: e.from, src: me.src, dst: me.peer, sport: S.PORT[e.from], seq: { [e.from]: ISN[e.from], [peer]: ISN[peer] } };
        Object.assign(open, x); h.id = n + 1;
        if (run.far && e.from === 'R2') { h.smac = m('23:02'); h.dmac = m('23:0a'); }
        const p = me.pass ? md5syn({ ...h, src: x.src, dst: x.dst }, { sport: x.sport, seq: ISN[e.from], key: me.pass }) : W.tcp({ tos: 0xc0, tosName: 'CS6', ...h, src: x.src, dst: x.dst }, { sport: x.sport, dport: 179, name: 'BGP', seq: ISN[e.from], flags: ['SYN'], mss: 1460, open: true });
        /* The Ethernet layer has a field called Source as well, and the page can highlight only the first of that name. */
        if (!me.pass) p.look(run.far ? 'Time to live' : 'Destination port');
        if (['source', 'source1'].includes(run.fault)) { field(p, 'IPv4', 'Source').n = 'Source address'; field(p, 'IPv4', 'Source address').note = `${e.from} sends from ${me.src}. The other side accepts only the address in its own neighbor statement.`; p.look('Source address'); }
        if (me.ttl === 1) field(p, 'IPv4', 'Time to live').note = TTL1; else field(p, 'IPv4', 'Time to live').note = 'iBGP starts at 255, because peers inside an AS are often several routers apart.';
        out.push(p); open.seq[e.from]++; return;
      }
      const first = e.from === open.a, H = { ...h, src: first ? open.src : open.dst, dst: first ? open.dst : open.src }, seg = { sport: first ? open.sport : 179, dport: first ? 179 : open.sport, seq: open.seq[e.from], ack: open.seq[peer] };
      const tcp = (flags, mss) => W.tcp({ tos: 0xc0, tosName: 'CS6', ...H }, { ...seg, name: first ? 'BGP' : '', flags, mss, open: true }).look('Flags');
      let p;
      if (e.kind === 'rst') p = tcp(['RST', 'ACK']);
      else if (e.kind === 'synack') { p = tcp(['SYN', 'ACK'], 1460); open.seq[e.from]++; }
      else if (e.kind === 'ack') p = tcp(['ACK']);
      else {
        const nh = H.src, at = { open: ['My AS', p => B.open(p, { as: me.as, hold: me.hold, id: S.RID[e.from] })], ka: ['Type', B.keepalive], notif: ['Error subcode', p => B.notification(p, { code: 2, sub: 2, data: W.u16(them.as) })],
          update: ['Next hop', p => B.update(p, { attrs: [A.origin(), A.asPath(run.ibgp ? [] : [me.as]), A.nextHop(nh), ...(run.ibgp ? [A.localPref(100)] : [])], routes: [PFX[e.from]] })] }[e.kind];
        p = B.send(H, seg, at[1]).look(at[0]); if (e.kind === 'ka') showType(p);
        open.seq[e.from] += p.bytes.length - 54;
      }
      if (me.ttl === 1) field(p, 'IPv4', 'Time to live').note = TTL1;
      out.push(p);
    });
    return out;
  }

  /* The established session: keepalives, the last NOTIFICATION, BFD and data. */
  const link = from => (from === 'R1' ? { smac: MAC.R1, dmac: MAC.R2, src: S.LINK.R1, dst: S.LINK.R2 } : { smac: MAC.R2, dmac: MAC.R1, src: S.LINK.R2, dst: S.LINK.R1 });
  /* n messages sent before this one, got messages received from the other side. */
  const seg = (from, n, got = n) => ({ sport: from === 'R1' ? 50001 : 179, dport: from === 'R1' ? 179 : 50001, seq: (from === 'R1' ? 1000300 : 7000300) + 19 * n, ack: (from === 'R1' ? 7000300 : 1000300) + 19 * got });
  const keepalive = (from, n, got) => { const p = B.send({ ...link(from), ttl: 1 }, seg(from, n, got), B.keepalive); field(p, 'IPv4', 'Time to live').note = TTL1; return showType(p); };
  const expired = (from, n, got) => B.send({ ...link(from), ttl: 1 }, seg(from, n, got), p => B.notification(p, { code: 4 })).look('Error code');
  function bfd(from) {
    const mine = from === 'R1' ? 1 : 7, us = '300000 µs (300 ms)';
    const p = W.udp({ ...link(from), ttl: 255, tos: 0xc0, tosName: 'CS6' }, { sport: 49152, dport: 3784, name: 'BFD control' }, p => {
      p.layer('BFD', 'state Up, 3 × 300 ms', true);
      p.f('Version and diagnostic', '1, no diagnostic', [0x20], 'Version in the top three bits, then the reason for the last change to Down.'); p.f('State and flags', 'Up, no flags', [0xc0], 'The sender’s view of the BFD session.');
      p.f('Detect multiplier', 3, [3], 'After this many intervals of silence, the receiver calls the neighbor dead.'); p.f('Length', 24, [24], 'Bytes in the BFD packet.');
      p.f('My discriminator', mine, W.u32(mine), 'The sender’s number for this session.'); p.f('Your discriminator', 8 - mine, W.u32(8 - mine), 'The other side’s number, echoed back.');
      p.f('Desired minimum TX interval', us, W.u32(300000), 'How often the sender wants to send.'); p.f('Required minimum RX interval', us, W.u32(300000), 'The fastest rate that the sender can receive.'); p.f('Required minimum echo RX interval', 0, W.u32(0), 'Zero: no echo packets here.');
    });
    field(p, 'IPv4', 'Time to live').note = 'Always 255 on a single hop, and the receiver drops anything lower. This is the same idea as TTL security for BGP.';
    return p.look('Detect multiplier');
  }
  const data = (leg, n) => W.ping({ smac: leg ? MAC.R1 : m('00:0a'), dmac: leg === 'R2' ? MAC.R2 : leg === 'R3' ? m('13:03') : m('01:01'), src: '10.1.0.10', dst: '203.0.113.10', ttl: leg ? 63 : 64, seq: n }).look('Destination');

  /* One hop of the TTL model. legIndex keeps the forged packet's numbers apart. */
  function hop(run, l, i) {
    const { from, to, ttl } = l.hops[i], a = S.ADDR[l.from] || S.ADDR[run.P], b = S.ADDR[l.to], ends = [from, to].map((r, k) => m(`f${k}:0${S.ROW.indexOf(r)}`)), P = run.P;
    const h = { smac: ends[0], dmac: ends[1], src: l.key === 'forged' ? S.ADDR[P] : a, dst: b, ttl, tos: 0xc0, tosName: 'CS6', id: i + 1 }, answer = l.kind === 'synack';
    const p = W.tcp(h, { sport: answer ? 179 : l.key === 'out' ? 50001 : l.key === 'back' ? 50002 : 40666, dport: answer ? 50001 : 179, name: answer ? '' : 'BGP', seq: { out: 1000000, back: 7000000, forged: 666000 }[l.key], ack: answer ? 1000001 : 0, flags: answer ? ['SYN', 'ACK'] : ['SYN'], mss: 1460 });
    p.layers.find(x => x.name === 'IPv4').open = true;
    field(p, 'IPv4', 'Time to live').note = l.key === 'forged' ? 'The attacker can write anything here, up to 255. The routers on the way each take one off, and nobody can prevent that.' : `It left ${l.from} with ${l.hops[0].ttl}. Each router on the way takes one off.`;
    if (l.key === 'forged') field(p, 'IPv4', 'Source').note = `Forged. This is ${P}’s address, but the packet comes from M.`;
    return p.look('Time to live');
  }
  const api = { up, keepalive, expired, bfd, data, hop, md5syn };
  if (node) module.exports = api; else root.BgpSessPackets = api;
})(typeof self !== 'undefined' ? self : this);
