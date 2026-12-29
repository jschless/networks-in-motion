/* GRE and IPsec: a packet's trip through a tunnel, an IKEv2 negotiation, and a tunnel that routes itself into itself. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const U = node ? require('./tunnel.js') : root.Tunnel, P = node ? require('./ipsec-packets.js') : root.IpsecPackets;
  const { IP, IKE } = P;

  /* ---- 1. The trip ---- */
  const FORM = { plain: 'No tunnel', gre: 'GRE', esp: 'IPsec tunnel mode', greesp: 'GRE over IPsec' }, SHORT = { plain: 'plain', gre: 'GRE', esp: 'ESP', greesp: 'ESP' };
  /* The size on the wire, without Ethernet, of an n-byte packet in each form, and the largest n that fits a link. */
  const outer = (form, n) => (form === 'plain' ? n : form === 'gre' ? n + 24 : 20 + U.espBytes(form === 'esp' ? n : n + 4));
  const fit = (form, mtu) => { let n = mtu; while (outer(form, n) > mtu) n--; return n; };
  /* Where the bytes go. */
  const parts = (form, n) => {
    if (form === 'plain') return [['A’s packet', n]];
    if (form === 'gre') return [['New IP header', 20], ['GRE header', 4], ['A’s packet', n]];
    const g = form === 'greesp' ? 4 : 0;
    return [['New IP header', 20], ['ESP header and IV', 16], ...(g ? [['GRE header', 4]] : []), ['A’s packet', n], ['Padding and trailer', outer(form, n) - 52 - g - n], ['Integrity check', 16]];
  };
  /* o = { form, send: 'ping' | 'udp' | 'tcp', path: 1500 | 1400, mtu: 'fit' | 1400 | 1300, icmp: 'ok' | 'blocked' } */
  function journey(o) {
    const { form } = o, plain = form === 'plain', ev = [], N = { ping: 84, udp: 1500, tcp: 1500 }[o.send], big = 1500, path = +o.path, sealed = form === 'esp' || form === 'greesp', clamp = o.mtu !== 'fit' && !plain;
    let tunnel = plain ? big : o.mtu === 'fit' ? fit(form, big) : +o.mtu, known = big, id = 0, oid = 0, seq = 0, frags = { R1: 0, R2: 0, B: 0 }, hits = { P1: {} };
    const add = (note, x = {}) => ev.push({ note, tunnel, known, frags: { ...frags }, hits: { ...hits.P1 }, ...x });
    /* pk = { form, make(opened), size, frag }: one packet on one link. */
    const pk = (form, make, x) => { const q = make(false); return { form, make, size: q.bytes.length, df: !!(q.bytes[6] & 0x40), ...x }; };
    const see = p => { const k = p.frag > 1 ? 'fragments' : { plain: 'ip', gre: 'gre', esp: 'esp', greesp: 'esp' }[p.form]; hits.P1[k] = (hits.P1[k] || 0) + 1; };
    const sizes = l => l.map(p => p.size).join(' and ');
    const error = (q, h) => ({ kind: 'icmp', form: 'plain', size: 56, make: () => P.tooBig(q, h) });

    /* One attempt by A with an n-byte packet. Returns what happened. */
    function attempt(n, kind, again) {
      const df = kind === 'tcp' || kind === 'syn', me = ++id, q = P.inner({ kind, n, df, id: me, mss: 1460 }), what = { ping: 'ping', udp: 'UDP packet', tcp: 'TCP segment', syn: 'SYN' }[kind], first = pk('plain', () => q);
      add(kind === 'syn' ? 'A opens a TCP connection. Its SYN says that A accepts segments of 1460 bytes, which would make 1500-byte packets.'
        : again === 'wait' ? `TCP gets no answer and sends the same ${n} bytes again. This time R1 knows the limit.` : again === 'same' ? `A gets no answer, so it sends the same ${n} bytes again. Nobody has told it to use less.` : again ? `A sends the data again, now in packets of ${n} bytes. One of them is shown.`
          : `A sends a ${what} of ${n} bytes to B.${kind === 'ping' ? '' : df ? ' The DF bit is set: don’t fragment. TCP does this to find out what the path can carry.' : ' The DF bit is off, so routers may split it.'}`, { from: 'A', to: 'R1', pkts: [first], n });
      const mine = kind === 'syn' && clamp ? P.inner({ kind, n, df, id: me, ttl: 63, mss: tunnel - 40 }) : P.inner({ kind, n, df, id: me, ttl: 63 });
      if (n > tunnel && df) {
        if (o.icmp === 'ok') { add(`${n} bytes don’t fit into the tunnel, and DF forbids splitting. R1 drops the packet and tells A the size that fits: ${tunnel}.`, { from: 'R1', to: 'A', pkts: [error(q, { from: IP.A1, to: IP.A, mtu: tunnel })], n }); return 'smaller'; }
        add(again ? 'R1 drops it again, in silence.' : `${n} bytes don’t fit into the tunnel, and DF forbids splitting. R1 drops the packet. Its message to A is filtered, so A never learns why.`, { at: 'R1', lost: 'R1', n }); return 'silent';
      }
      const inside = n > tunnel ? P.split(mine, tunnel) : [mine]; if (n > tunnel) frags.R1 += inside.length;
      const out = inside.map((x, i) => { const s = sealed ? ++seq : 0, d = form === 'esp' && df, k = ++oid; return pk(form, (opened, ttl = 255) => (plain ? x : P.wrap(x, { form, id: k, seq: s, df: d, ttl, opened })), { piece: inside.length > 1 ? i + 1 : 0 }); });
      const wrapNote = plain ? 'There is no tunnel, so R1 sends the packet as it is, with private addresses.'
        : inside.length > 1 ? `The packet is larger than the tunnel MTU of ${tunnel}, so R1 splits it first and wraps each piece. ${sizes(out)} bytes go out.`
          : kind === 'syn' ? `R1 passes the SYN into the tunnel and changes the MSS in it from 1460 to ${tunnel - 40}. B now never sends more, and R1 changes B’s answer in the same way for A.`
            : { gre: `R1 adds 24 bytes: a new IP header and a GRE header. ${n} bytes become ${out[0].size}.${n > 1000 && df ? ' DF isn’t set on the outside.' : ''}`, esp: `R1 encrypts the whole packet and adds a new IP header. ${n} bytes become ${out[0].size}.${n > 1000 && df ? ' It copies the DF bit to the outside.' : ''}`, greesp: `R1 adds the GRE header, then encrypts it together with the packet. ${n} bytes become ${out[0].size}.` }[form];
      out.forEach(see); add(again === 'same' && !(n > tunnel) ? `R1 wraps it as before: ${out[0].size} bytes.` : wrapNote, { from: 'R1', to: 'P1', pkts: out, n }); if (kind === 'syn') return 'syn';
      if (plain) { add('P1 has no route to 10.2.2.0/24, because the internet doesn’t route private addresses. It drops the packet. This is why tunnels were invented.', { at: 'P1', lost: 'P1', n }); return 'silent'; }
      const tooLong = out.find(p => p.size > path);
      if (tooLong && tooLong.df) {
        const quoted = tooLong.make(false);
        if (o.icmp === 'ok') { known = path; const was = tunnel; tunnel = Math.min(tunnel, fit(form, path)); add(`The next link carries only ${path} bytes, and DF is set on the outside. P1 drops the packet and tells R1, because R1’s address is on it. R1 lowers the limit of the tunnel from ${was} to ${tunnel}.`, { from: 'P1', to: 'R1', pkts: [error(quoted, { from: IP.P1, to: IP.R1, mtu: path })], n }); return 'learned'; }
        add(again ? 'P1 drops it again, and again nobody hears about it.' : `The next link carries only ${path} bytes, and DF is set on the outside. P1 drops the packet. R1’s filter discards the message about it, so nobody at either end knows.`, { at: 'P1', lost: 'P1', n }); return 'silent';
      }
      const legs = ttl => out.flatMap(p => { const whole = p.make(false, ttl); return whole.bytes.length > path ? P.split(whole, path).map((f, i) => pk(form, () => f, { frag: i + 1, piece: p.piece })) : [pk(form, op => p.make(op, ttl), { piece: p.piece })]; });
      const cutUp = !!tooLong, a = legs(254), b = legs(253);
      add(cutUp ? `The next link carries only ${path} bytes. DF is off on the outside, so P1 splits what it got: ${sizes(a)} bytes.` : { gre: 'P1 forwards it by the outer addresses. Everything inside is there to read as well.', esp: 'P1 forwards it by the outer addresses. It sees two gateways and a size, and nothing else.', greesp: 'P1 forwards it by the outer addresses. It can’t even see that there is GRE inside.' }[form], { from: 'P1', to: 'P2', pkts: a, n });
      add(cutUp ? 'P2 forwards the fragments. It doesn’t put them together. Only the destination address on the outside does that.' : 'P2 forwards it to R2.', { from: 'P2', to: 'R2', pkts: b, n });
      const back = inside.map(x => pk('plain', () => P.older(x, 62), { frag: 0 })); if (inside.length > 1) back.forEach((p, i) => (p.frag = i + 1));
      if (cutUp) frags.R2 += a.filter(p => p.frag).length;
      add(`${cutUp ? `R2 must collect all fragments before it can ${sealed ? 'decrypt anything' : 'remove the tunnel headers'}, which costs memory and processor time. Then it does that` : sealed ? 'R2 checks and decrypts' : 'R2 removes the outer headers'}${inside.length > 1 ? `, and B gets the two pieces and joins them.` : ', and B gets the packet that A sent.'}`, { from: 'R2', to: 'B', pkts: back, n, ok: true });
      return 'ok';
    }
    if (o.send === 'tcp' && clamp) attempt(44, 'syn');
    let n = o.send === 'tcp' && clamp ? Math.min(N, tunnel) : N, how, tries = 0, again;
    while (tries++ < 7) {
      how = attempt(n, o.send, again);
      if (how === 'smaller') { n = tunnel; again = 'less'; } else if (how === 'learned') again = 'wait'; else if (how === 'silent' && again !== 'same' && !plain && o.send !== 'ping') again = 'same'; else break;
    }
    const ok = how === 'ok', last = ev[ev.length - 1], split = frags.R1 || frags.R2;
    const small = o.send === 'ping';
    add(ok ? (small ? `The ping works, and it would work in every one of these tunnels. ${outer(form, 84)} bytes fit everywhere, so a small ping proves nothing about large packets.`
      : split ? `It works, at a price: ${frags.R2 && frags.R1 ? 'R2 and B both reassemble' : frags.R2 ? 'R2 reassembles' : 'B reassembles'} for every large packet, and one lost fragment loses the whole packet.${frags.R2 && sealed ? ' Under load, that can cost much of the gateway’s throughput.' : ''}`
        : `It works without a single fragment. ${n < N ? `A sends ${n} bytes at a time, which makes ${outer(form, n)} on the internet.` : ''}`)
      : plain ? 'Nothing got through. Choose a tunnel.' : 'This is a black hole. Pings work and connections open, and then every large transfer hangs. Allow ICMP type 3 code 4, or lower the tunnel MTU and the MSS.', { done: true, n, ok, hits: last.hits });
    return { o, ev, ok, N, last: n, frags, tunnel, works: ok };
  }

  /* ---- 2. IKEv2 ---- */
  const NAT = { 500: 1027, 4500: 1028 };
  const KEYS = [['SK_d', 'makes the ESP keys'], ['SK_ei, SK_er', 'encrypt IKE messages'], ['SK_ai, SK_ar', 'protect them from changes'], ['SK_pi, SK_pr', 'go into the AUTH proofs']];
  /* o = { path: 'direct' | 'nat', fault: 'none' | 'proposal' | 'group' | 'psk' | 'ts' | 'udp500' | 'udp4500' | 'esp' } */
  function negotiate(o) {
    const nat = o.path === 'nat', f = o.fault, ev = [], me = nat ? IP.inside : IP.R1, seenAs = IP.R1, port = nat ? 4500 : 500, PK = P;
    let st = { R1: 'Idle', R2: 'Idle' }, info = { R1: {}, R2: {} };
    const put = (who, state, x = {}) => { st = { ...st, [who]: state }; info = { ...info, [who]: { ...info[who], ...x } }; };
    const add = (note, x = {}) => ev.push({ note, state: st, info, ...x });
    /* Addresses of a message on R1's side and on R2's side of the NAT device. */
    const ways = (from, p) => { const a = { src: me, dst: IP.R2, sport: p, dport: p }, b = { src: seenAs, dst: IP.R2, sport: nat ? NAT[p] : p, dport: p }, turn = h => ({ src: h.dst, dst: h.src, sport: h.dport, dport: h.sport });
      return from === 'R1' ? [{ ...a, smac: 'R1', dmac: nat ? 'NAT' : 'P1' }, { ...b, smac: nat ? 'NAT' : 'P1', dmac: 'R2' }] : [{ ...turn(b), smac: 'R2', dmac: nat ? 'NAT' : 'P1' }, { ...turn(a), smac: nat ? 'NAT' : 'P1', dmac: 'R1' }]; };
    const msg = (from, label, short, p, body, note, x = {}) => add(note, { from, to: from === 'R1' ? 'R2' : 'R1', label, short, msg: { ways: ways(from, p), body, nat, sealed: body.sealed }, ...x });
    const sa1 = (g, bits = 256) => PK.sa(1, 0, [PK.T.aes(bits), PK.T.prf, PK.T.integ, ...g.map(PK.T.dh)]), sa2 = spi => PK.sa(3, spi, [PK.T.gcm, PK.T.esn]);
    const found = (from, spir) => { const w = ways(from, 500), h = w[0]; return [PK.notify(16388, PK.natHash(IKE.R1, spir, h.src, h.sport), 'SHA-1 over the SPIs, the sender’s address and its port. If NAT changed either on the way, the receiver computes something else.'), PK.notify(16389, PK.natHash(IKE.R1, spir, h.dst, h.dport), 'The same for the receiver’s address, as the sender sees it. A mismatch means that the receiver itself is behind NAT.')]; };
    /* What the receiver of a message from `from` finds when it repeats the calculation. */
    const zero = Array(8).fill(0), differs = (from, spir) => { const [a, b] = ways(from, 500); return { source: PK.hex(PK.natHash(IKE.R1, spir, a.src, a.sport)) !== PK.hex(PK.natHash(IKE.R1, spir, b.src, b.sport)), dest: PK.hex(PK.natHash(IKE.R1, spir, a.dst, a.dport)) !== PK.hex(PK.natHash(IKE.R1, spir, b.dst, b.dport)) }; };
    const init = (g, groups) => ({ ex: 34, spir: false, list: [sa1(groups), PK.ke(g, 0x1111 + g), PK.nonce(0x2222), ...found('R1', zero)], look: 'Proposal' });
    const lostOn = (body, label, short, p, why, state) => {
      msg('R1', label, short, p, body, why[0], { drop: true }); msg('R1', label + ' again', short, p, body, 'R1 hears nothing and sends the same message again, with the same message ID.', { drop: true });
      msg('R1', label + ' again', short, p, body, why[1], { drop: true }); put('R1', 'Gave up'); add(why[2]);
    };

    add('A pings B. R1 has a policy: traffic from 10.1.1.0/24 to 10.2.2.0/24 must be encrypted. It has no keys for that yet, so it calls R2, and the first ping is lost.');
    put('R1', 'Waiting');
    const groups = f === 'group' ? [14, 19] : [19], guess = groups[0];
    const offer = 'R1 offers its algorithms and sends its public Diffie-Hellman key along with them. All of this is readable.';
    if (f === 'udp500') { lostOn(init(guess, groups), 'IKE_SA_INIT', 'SA_INIT', 500, [offer + ' UDP port 500 is blocked on the way, so it never arrives.', 'Every wait is longer than the last. R2’s log stays empty, and that is the clue: the problem is before R2.', 'R1 gives up until the next packet for B arrives. An access list on the way has to allow UDP 500 and 4500 and IP protocol 50.']); return done(); }
    msg('R1', 'IKE_SA_INIT', 'SA_INIT', 500, init(guess, groups), f === 'group' ? 'R1 offers groups 14 and 19, and guesses that R2 will take 14. It sends its public key for group 14.' : f === 'proposal' ? 'R1 offers AES-256 with SHA-256 and group 19. R2 is configured for AES-128 only.' : offer);
    if (f === 'proposal') { put('R1', 'Refused'); msg('R2', 'NO_PROPOSAL_CHOSEN', 'No proposal', 500, { ex: 34, reply: true, spir: false, list: [PK.notify(14)], look: 'Notify type' }, 'R2 finds no set that both have, and says so in clear text. No association exists on either side.'); add('Compare the encryption, integrity, PRF and group on both routers. This error comes before anyone has proved who they are, so the pre-shared key doesn’t matter yet.'); return done(); }
    if (f === 'group') { msg('R2', 'INVALID_KE_PAYLOAD', 'Wrong group', 500, { ex: 34, reply: true, spir: false, list: [PK.notify(17, [0, 19], 'Two bytes: the group that R2 has chosen.')], look: 'Group to use' }, 'R2 prefers group 19, and a key for group 14 is no use there. This isn’t a failure. R2 only asks for the right key.'); msg('R1', 'IKE_SA_INIT, group 19', 'SA_INIT 19', 500, init(19, groups), 'R1 starts again with a key for group 19. The guess cost one round trip.'); }
    const d1 = differs('R1', zero), d2 = differs('R2', IKE.R2);
    put('R2', 'Keys', { keys: true, behind: d1.source }); put('R1', 'Keys', { keys: true, behind: d2.dest });
    msg('R2', 'IKE_SA_INIT reply', 'SA_INIT reply', 500, { ex: 34, reply: true, spir: true, list: [sa1([19]), PK.ke(19, 0x3333), PK.nonce(0x4444), ...found('R2', IKE.R2)], look: nat ? 'Hash' : 'Public key' }, `${d1.source ? 'R1’s address hash didn’t match, so R2 knows that there is NAT in between. ' : ''}R2 chooses one set and sends its own public key. Both now compute the same secret keys.${nat ? '' : ' Neither knows yet who the other is.'}`);
    const authReq = { ex: 35, spir: true, sealed: true, seed: 0x5a5a01, list: [PK.id(35, 'r1.example.com'), PK.auth(0x6101), sa2(PK.SPI.R1), PK.ts(44, '10.1.1.0'), PK.ts(45, '10.2.2.0')], look: nat ? 'Destination port' : 'Encrypted data' };
    const name = nat ? 'IKE_AUTH on 4500' : 'IKE_AUTH', to4500 = nat ? 'R1’s own address hash didn’t match either, so it moves to UDP port 4500. ' : '';
    if (f === 'udp4500' && nat) { lostOn(authReq, name, 'AUTH, 4500', port, [to4500 + 'That port is blocked, so the message is lost.', 'The first exchange worked, and this one never does. That pattern means NAT on the way and UDP 4500 blocked.', 'R1 gives up. Both ends made keys, and neither ever proved who it is.']); return done(); }
    msg('R1', name, nat ? 'AUTH, 4500' : 'AUTH', port, authReq, to4500 + (nat ? 'From here on, everything is encrypted: R1’s name, its proof, and the traffic that it wants to protect.' : 'From here on, everything is encrypted. R1 says who it is, proves it with the pre-shared key, and names the traffic that it wants to protect.'));
    const reply = (list, look) => ({ ex: 35, reply: true, spir: true, sealed: true, seed: 0x5a5a02, list, look: nat ? 'Source port' : look || 'Encrypted data' });
    if (f === 'psk') { put('R1', 'Refused', { keys: false }); put('R2', 'Refused', { keys: false }); msg('R2', 'AUTHENTICATION_FAILED', 'Auth failed', port, reply([PK.notify(24)]), 'R2 can decrypt the message, because the keys come from Diffie-Hellman. But R1’s proof was made with another pre-shared key, so R2 refuses.'); add('Someone who captures this sees two encrypted messages and no reason. The reason is in the logs of the routers. Check the key and the identities on both.'); return done(); }
    if (f === 'ts') { put('R1', 'IKE up', { ike: true, proven: true }); put('R2', 'IKE up', { ike: true, proven: true }); msg('R2', 'TS_UNACCEPTABLE', 'TS refused', port, reply([PK.id(36, 'r2.example.com'), PK.auth(0x6202), PK.notify(38)]), 'R1’s proof is right, and R2 sends its own. But R2 is configured to protect 10.3.3.0/24, not 10.2.2.0/24, so it creates no ESP association.'); add('IKE is up and no data flows. The networks on the two routers have to mirror each other. A larger range on one side is allowed, and then the responder may narrow it.'); return done(); }
    put('R1', 'All up', { ike: true, proven: true, child: true }); put('R2', 'All up', { ike: true, proven: true, child: true });
    msg('R2', 'IKE_AUTH reply', 'AUTH reply', port, reply([PK.id(36, 'r2.example.com'), PK.auth(0x6202), sa2(PK.SPI.R2), PK.ts(44, '10.1.1.0'), PK.ts(45, '10.2.2.0')]), 'R2 proves who it is and agrees to the traffic. Four messages built the IKE association and the first pair of ESP associations, one for each direction.');
    const data = (from, note, x = {}) => { const [a, b] = ways(from, 4500), clean = h => (nat ? h : { ...h, sport: 0, dport: 0 }); add(note, { from, to: from === 'R1' ? 'R2' : 'R1', label: nat ? 'Ping in ESP, in UDP 4500' : 'Ping in ESP', short: nat ? 'ESP in UDP' : 'ESP', data: true, msg: { ways: [clean(a), clean(b)], esp: true, nat, sealed: true }, ...x }); };
    const count = (who, k) => { info = { ...info, [who]: { ...info[who], [k]: (info[who][k] || 0) + 1 } }; };
    const blocked = f === 'esp' && !nat;
    count('R1', 'sent'); if (!blocked) count('R2', 'got');
    data('R1', blocked ? 'A’s next ping leaves R1 as ESP, IP protocol 50. An access list on the way allows UDP 500 and nothing else, so it disappears.' : nat ? 'A’s next ping travels as ESP inside UDP. ESP has no ports, so a NAT device that shares one address among many couldn’t translate it alone.' : 'A’s next ping travels as ESP, directly on IP. No port numbers, no names, no trace of A or B.', { drop: blocked });
    count('R2', 'sent'); if (!blocked) count('R1', 'got');
    data('R2', blocked ? 'A ping from B to A has the same fate. Both routers count packets that they sent and none that they received.' : 'B’s answer uses the other ESP association, with its own SPI and its own key.', { drop: blocked });
    if (blocked) add('IKE says that everything is fine, because its own messages get through. Look at the ESP counters: encapsulated goes up, decapsulated stays at 0. Now try the same fault with NAT.');
    else if (nat) {
      add('When nothing else is sent, R1 sends one byte to R2 now and then, because it is the one behind NAT. Otherwise the NAT entry expires and R2 can’t reach R1 any more.', { from: 'R1', to: 'R2', label: 'NAT keepalive', short: 'Keepalive', msg: { ways: ways('R1', 4500), keep: true, nat } });
      if (f === 'esp') add('Protocol 50 is blocked, and nobody notices. With NAT in between, ESP hides inside UDP 4500 and never appears as protocol 50.');
    } else if (f === 'udp4500') add('UDP 4500 is blocked, and nobody notices. Without NAT the routers never use it. The day someone puts a NAT device in between, the tunnel stops.');
    return done();
    function done() { return { o, ev, nat, port, me, up: ev[ev.length - 1].state.R1 === 'All up' && !(f === 'esp' && !nat) }; }
  }
  /* The packet of an event. side 0 is as the sender put it on the wire, 1 after the NAT device. */
  function packet(e, side = 0, opened = false, plain = false) {
    const h = e.msg.ways[side], ttl = 255 - side;
    if (e.msg.keep) return P.keepalive(h);
    if (e.msg.esp) return P.espPing({ ...h, back: e.from === 'R2', opened });
    return P.ike({ ...h, ...e.msg.body, ttl, opened, plain, look: opened ? { 24: 'Notify type', 38: 'Notify type' }[e.msg.body.list.map(l => (l[1] === 'AUTHENTICATION_FAILED' ? 24 : l[1] === 'TS_UNACCEPTABLE' ? 38 : 0)).find(Boolean)] || 'Identity' : e.msg.body.look });
  }

  /* ---- 3. The tunnel that routes itself into itself ---- */
  const bits = a => a.split('.').reduce((x, y) => x * 256 + +y, 0);
  const lookup = (rib, dst) => rib.filter(r => Math.floor(bits(r.net) / 2 ** (32 - r.len)) === Math.floor(bits(dst) / 2 ** (32 - r.len))).sort((a, b) => b.len - a.len)[0];
  /* fix = 'none' | 'omit' | 'static' | 'vrf' */
  function recurse(fix) {
    const ev = [], base = { c: 'S*', net: '0.0.0.0', len: 0, via: '203.0.113.2', out: 'Gi0/1' }, host = { c: 'S', net: '198.51.100.2', len: 32, via: '203.0.113.2', out: 'Gi0/1' }, lan = { c: 'O', net: '10.2.2.0', len: 24, via: '172.16.0.2', out: 'Tunnel0' }, wan = { c: 'O', net: '198.51.100.0', len: 24, via: '172.16.0.2', out: 'Tunnel0' };
    const inet = [base], own = fix === 'vrf' ? [] : fix === 'static' ? [base, host] : [base]; let rib = [...own], up = true, ospf = 'Down', log = [], downs = 0;
    const add = (note, x = {}) => { const r = lookup(fix === 'vrf' ? inet : rib, '198.51.100.2'); ev.push({ note, up, ospf, rib: [...rib], inet: fix === 'vrf' ? inet : null, log: [...log], end: r, loop: r.out === 'Tunnel0', data: up && !!lookup(rib, '10.2.2.20') && rib.includes(lan) && r.out !== 'Tunnel0' ? 'ok' : 'lost', downs, ...x }); };
    add(fix === 'vrf' ? 'The tunnel ends at 198.51.100.2. The internet routes are in a table of their own, called INET, and the tunnel looks for its destination only there.' : fix === 'static' ? 'The tunnel ends at 198.51.100.2. A static host route says how to get there, directly to P1.' : 'The tunnel ends at 198.51.100.2. R1 reaches that address over its default route, so Tunnel0 is up.');
    const learn = again => {
      up = true; ospf = 'Full'; rib = fix === 'omit' ? [...own, lan] : [...own, lan, wan]; log.push('%OSPF-5-ADJCHG: Process 1, Nbr 10.0.0.2 on Tunnel0 from LOADING to FULL, Loading Done');
      add(again ? 'OSPF comes up, and R1 learns the same two routes again. The tunnel’s destination points into the tunnel.' : fix === 'omit' ? 'OSPF comes up through the tunnel. R2 announces only its LAN, 10.2.2.0/24. The address where the tunnel ends isn’t in it.'
        : fix === 'static' ? 'OSPF comes up, and R2 announces its LAN and also its WAN network, 198.51.100.0/24. The /32 is longer than the /24, so the tunnel’s destination stays with P1.'
          : fix === 'vrf' ? 'OSPF comes up, and R2 announces its LAN and also its WAN network, 198.51.100.0/24. That route goes into the normal table, and the tunnel doesn’t look there.'
            : 'OSPF comes up through the tunnel. R2 announces its LAN, 10.2.2.0/24, and by mistake its WAN network, 198.51.100.0/24. That is longer than the default route, so R1 now looks for the end of the tunnel inside the tunnel.');
    };
    learn(false);
    if (fix !== 'none') { add('The tunnel stays up, and A reaches B. What the tunnel needs to exist never depends on what the tunnel delivers.'); return { fix, ev, stable: true }; }
    for (const round of [1, 2]) {
      if (round === 2) { add('The tunnel comes back, because its destination is reachable over the default route once more. Nothing has been fixed.'); learn(true); }
      up = false; downs++; ospf = 'Down'; log.push('%TUN-5-RECURDOWN: Tunnel0 temporarily disabled due to recursive routing', '%LINEPROTO-5-UPDOWN: Line protocol on Interface Tunnel0, changed state to down');
      add(round === 2 ? 'R1 shuts the tunnel down again. This goes on forever, and each time it looks healthy for a moment.' : 'A packet for the tunnel would need the tunnel to leave R1, without end. IOS notices and shuts Tunnel0 down.');
      rib = [...own]; add(round === 2 ? 'Everything learned through the tunnel is gone. Choose a fix above.' : 'With the tunnel gone, OSPF loses R2, and both routes disappear. A can’t reach B.');
    }
    return { fix, ev, stable: false };
  }

  const api = { FORM, SHORT, outer, fit, parts, journey, negotiate, packet, recurse, lookup, KEYS, NAT };
  if (node) module.exports = api; else root.Ipsec = api;
})(typeof self !== 'undefined' ? self : this);
