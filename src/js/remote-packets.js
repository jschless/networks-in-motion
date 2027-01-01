/* Packets of this chapter: a user's VPN with IKEv2 or TLS, WireGuard, and TCP through a cloud network.
   vpn(event, n, s), wg(event, n) and cloud(event, n, run) return a list of views of one event: { id, text, sub, look, make }. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, load = (f, n) => (node ? require(f) : root[n]);
  const W = load('./wire.js', 'Wire'), U = load('./tunnel.js', 'Tunnel'), K = load('./ipsec-packets.js', 'IpsecPackets'), V = load('./remote.js', 'Remote'), G = load('./remote-wg.js', 'RemoteWg'), C = load('./remote-cloud.js', 'RemoteCloud');
  const MAC = { PC: '02:00:00:00:50:01', R: '02:00:00:00:50:02', Rout: '02:00:00:00:51:01', M: '02:00:00:00:52:01', ISP: '02:00:00:00:51:02', GW: '02:00:00:00:53:01', GWin: '02:00:00:00:53:02', CORE: '02:00:00:00:53:03', S: '02:00:00:00:53:10', D: '02:00:00:00:53:53', W: '02:00:00:00:54:80',
    O: '02:00:00:00:60:10', R1: '02:00:00:00:60:01', vgw: '02:00:00:00:61:01', RA: '02:00:00:00:61:02', Wc: '02:00:00:00:61:10', Dc: '02:00:00:00:61:20', RB: '02:00:00:00:62:02', B: '02:00:00:00:62:10', RC: '02:00:00:00:63:02', C: '02:00:00:00:63:10' };
  const chars = s => [...s].map(c => c.charCodeAt(0)), le32 = n => W.u32(n).reverse();
  const open = (a, b) => { const p = new W.Packet(); W.ether(p, { smac: MAC[a], dmac: MAC[b] }, 0x800, 'IPv4'); return p; };

  /* ---- What people send ---- */
  function dnsOn(p, h, { name, resp, nx, addr, sport, id }) {
    return W.udpOn(p, h, resp ? { sport: 53, dport: sport } : { sport, dport: 53, name: 'DNS' }, p => {
      const q = name.split('.').flatMap(x => [x.length, ...chars(x)]).concat(0), yes = resp && !nx;
      p.layer('DNS', resp ? (nx ? `${name} doesn’t exist` : `${name} is ${addr}`) : `A for ${name}?`, true);
      p.f('Transaction ID', W.hex(id, 4), W.u16(id), 'Ties the answer to the question.');
      p.f('Flags', resp ? (nx ? 'answer, NXDOMAIN' : 'answer, no error') : 'question, recursion desired', W.u16(resp ? (nx ? 0x8183 : 0x8180) : 0x100), nx ? 'NXDOMAIN: the public DNS says that the name doesn’t exist. PC may remember that, so the name can go on failing for a while after you fix the DNS server.' : 'Says whether this is a question or an answer, and how it went.');
      p.f('Questions', 1, W.u16(1), 'Always one in practice.'); p.f('Answers', yes ? 1 : 0, W.u16(yes ? 1 : 0), 'Records that answer the question.'); p.f('Other records', 0, [0, 0, 0, 0], 'Left out here. A real server adds some.');
      p.f('Question: name', name, q, 'Readable by everyone who carries this packet. Inside a tunnel, only by the company.'); p.f('Question: type and class', 'A, internet', [0, 1, 0, 1], 'The IPv4 address.');
      if (yes) { p.f('Answer: name', name, [0xc0, 12], 'A pointer back to the question.'); p.f('Answer: type and class', 'A, internet', [0, 1, 0, 1], 'An IPv4 address.'); p.f('Answer: lifetime (TTL)', '300 s', W.u32(300), 'How long PC may remember this.'); p.f('Answer: length', 4, [0, 4], 'Bytes that follow.'); p.f('Answer: address', addr, W.ip(addr), 'PC now looks this address up in its routing table, and that decides whether the tunnel is used.'); }
    });
  }
  const synOn = (p, h, { port, sport, back, n, mss = 1460 }) => W.tcpOn(p, h, back ? { sport: port, dport: sport, seq: 7000 + n * 100, ack: 4001, flags: ['SYN', 'ACK'], mss } : { sport, dport: port, name: port === 443 ? 'HTTPS' : port === 5432 ? 'PostgreSQL' : '', seq: 4000, flags: ['SYN'], mss });
  const echoOn = (p, h, { back, seq }) => W.ip4(p, { ...h, proto: 1 }, p => {
    p.layer('ICMP', back ? 'from S to PC' : 'from PC to S', true); const at = p.bytes.length;
    p.f('Type', back ? '0, echo reply' : '8, echo request', [back ? 0 : 8], 'A small packet that stands for any traffic.'); p.f('Code', 0, [0], 'Not used for echo.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.');
    p.f('Identifier', 7, W.u16(7), 'Tells one ping process from another.'); p.f('Sequence number', seq, W.u16(seq), 'Goes up by one per ping.'); p.f('Data', '32 bytes', Array.from({ length: 32 }, (_, i) => 97 + (i % 23)), 'Filler.');
    const c = W.sum16(p.bytes.slice(at)); p.patch(ck, W.hex(c, 4), W.u16(c));
  });

  /* ---- IKEv2: the message that gives a user an address ---- */
  const hex = b => b.map(x => x.toString(16).padStart(2, '0')).join('');
  const PAY = { 0: 'none', 33: 'security association', 34: 'key exchange', 39: 'authentication', 40: 'nonce', 41: 'notify', 44: 'traffic selector, initiator', 45: 'traffic selector, responder', 46: 'encrypted and authenticated', 47: 'configuration' };
  const cp = full => [47, 'the address and the networks for PC', p => {
    p.f('Kind', '2, CFG_REPLY', [2], 'PC asked with a CFG_REQUEST and empty fields. This is the answer.'); p.f('Reserved', 0, [0, 0, 0], 'Zero.');
    const at = (type, name, v, bytes, note) => p.f(name, v, [...W.u16(type), ...W.u16(bytes.length), ...bytes], note);
    at(1, 'INTERNAL_IP4_ADDRESS', V.ADDR.pool, W.ip(V.ADDR.pool), 'PC’s address inside the company, from a pool on GW. Every router inside needs a route for that pool back to GW.');
    at(3, 'INTERNAL_IP4_DNS', V.ADDR.D, W.ip(V.ADDR.D), 'The DNS server to use. What the client does with it depends on the operating system.');
    at(13, 'INTERNAL_IP4_SUBNET', full ? '0.0.0.0/0' : '10.20.0.0/16', full ? Array(8).fill(0) : [10, 20, 0, 0, 255, 255, 0, 0], full ? 'Everything: this is a full tunnel.' : 'Networks behind GW. The client makes its routes from these, which is split tunneling. Not every client listens.');
    if (!full) at(25, 'INTERNAL_DNS_DOMAIN', 'corp.example', [4, ...chars('corp'), 7, ...chars('example'), 0], 'RFC 8598: ask the DNS server above only for names that end in this. All other names go to the normal resolver.');
  }];
  const ts = (type, a, z, note) => [type, `${a} to ${z}`, p => { p.f('Number of selectors', 1, [1], 'How many ranges follow.'); p.f('Reserved', 0, [0, 0, 0], 'Zero.'); p.f('Selector type and protocol', 'IPv4 range, any protocol', [7, 0, 0, 16], 'Any protocol.'); p.f('Ports', '0 to 65535', [0, 0, 255, 255], 'All ports.'); p.f('Start address', a, W.ip(a), note); p.f('End address', z, W.ip(z), 'The last address of the range.'); }];
  function chain(p, list) { list.forEach(([type, sum, body], i) => { const next = list[i + 1]?.[0] || 0, n0 = PAY[type]; p.layer(n0[0].toUpperCase() + n0.slice(1), sum, type === 47); const at = p.bytes.length;
    p.f('Next payload', `${next}, ${PAY[next]}`, [next], 'What comes after this payload.'); p.f('Critical bit', 0, [0], 'Not set.'); const len = p.f('Payload length', '', [0, 0], 'This payload with its 4-byte header.'); body(p); const n = p.bytes.length - at; p.patch(len, n, W.u16(n)); }); }
  /* mode: 'sealed', 'opened' for the page, or 'plain', which only the tests use so that Wireshark can read the payloads. */
  function ikeOn(p, h, { ex, back, list, mode, ports }) {
    return W.udpOn(p, h, { ...ports, name: ex === 34 ? 'IKE' : 'IPsec NAT traversal' }, p => {
      if (ex !== 34) { p.layer('Non-ESP marker', 'this is IKE'); p.f('Non-ESP marker', 0, [0, 0, 0, 0], 'On port 4500, four zero bytes say that this is IKE and not ESP.'); }
      const first = ex === 34 || mode === 'plain' ? list[0][0] : 46, at = p.bytes.length; p.layer('IKEv2 header', `${ex === 34 ? 'IKE_SA_INIT' : 'IKE_AUTH'} ${back ? 'response' : 'request'}`, true);
      p.f('Initiator’s SPI', hex(K.IKE.R1), K.IKE.R1, 'PC’s number for this IKE association.'); p.f('Responder’s SPI', ex === 34 ? 'zero' : hex(K.IKE.R2), ex === 34 ? Array(8).fill(0) : K.IKE.R2, ex === 34 ? 'Zero, because GW hasn’t answered yet.' : 'GW’s number.');
      p.f('Next payload', `${first}, ${PAY[first]}`, [first], 'The type of the first payload.'); p.f('Version', '2.0', [0x20], 'IKE version 2.'); p.f('Exchange type', `${ex}, ${ex === 34 ? 'IKE_SA_INIT' : 'IKE_AUTH'}`, [ex], '34 IKE_SA_INIT, 35 IKE_AUTH. With a user name and EAP, IKE_AUTH takes several rounds.');
      p.f('Flags', back ? 'response' : 'initiator', [back ? 0x20 : 0x08], 'Request or response, and from which side.'); p.f('Message ID', ex === 34 ? 0 : 1, W.u32(ex === 34 ? 0 : 1), 'A response repeats the ID of its request.'); const len = p.f('Length', '', [0, 0, 0, 0], 'The whole message with this header.');
      if (ex === 34 || mode === 'plain') chain(p, list);
      else {
        const q = new W.Packet(); chain(q, list); const pad = (16 - ((q.bytes.length + 1) % 16)) % 16, n = q.bytes.length + pad + 1;
        p.layer('Encrypted and authenticated', mode === 'opened' ? 'opened, as PC and GW see it' : 'only PC and GW can read it', true);
        p.f('Next payload', `${list[0][0]}, ${PAY[list[0][0]]}`, [list[0][0]], 'The type of the first payload inside.'); p.f('Critical bit', 0, [0], 'Not set.'); p.f('Payload length', 36 + n, W.u16(36 + n), 'This payload with everything in it.'); p.f('Initialization vector', '16 bytes', U.noise(0x1234, 16), 'Makes equal messages encrypt differently.');
        if (mode === 'opened') { chain(p, list); p.layer('End of the encrypted part', ''); if (pad) p.f('Padding', `${pad} bytes`, Array(pad).fill(0), 'Fills the last 16-byte block.'); p.f('Pad length', pad, [pad], 'How much padding to throw away.'); }
        else p.f('Encrypted data', `${n} bytes`, U.noise(0x4321, n), 'The address, the DNS server and the networks for PC are in here.');
        p.f('Integrity checksum', '16 bytes', U.noise(0x9999, 16), 'A changed message is dropped without an answer.');
      }
      const n = p.bytes.length - at; p.patch(len, n, W.u32(n));
    });
  }
  const initList = () => [K.sa(1, 0, [K.T.aes(256), K.T.prf, K.T.integ, K.T.dh(19)]), K.ke(19, 0x5151), K.nonce(0x6161)];
  const authList = s => { const full = s.tunnel === 'full'; return [K.auth(0x7171), cp(full), K.sa(3, 0xc1a70010, [K.T.gcm, K.T.esn]), ts(44, V.ADDR.pool, V.ADDR.pool, 'PC may send only from the address it was given.'), full ? ts(45, '0.0.0.0', '255.255.255.255', 'Anything may go through the tunnel.') : ts(45, '10.20.0.0', '10.20.255.255', 'Only these addresses may be reached through the tunnel.')]; };

  /* ---- The user's VPN ---- */
  const tlsOn = (p, h, { ports, back, seq, n, seed }) => W.tcpOn(p, h, { ...ports, seq: back ? 90001 + seq * 400 : 5001 + seq * 400, ack: back ? 5001 + seq * 400 : 90001 + seq * 400, flags: ['PSH', 'ACK'] }, p => {
    p.layer('TLS record', `${n} bytes, encrypted`, true); p.f('Type', '23, application data', [23], 'A web page would have the same number here.'); p.f('Version', '0x0303', [3, 3], 'TLS 1.2. TLS 1.3 also writes this, so that old firewalls let it pass.'); p.f('Length', n, W.u16(n), 'Bytes in this record.');
    p.f('Encrypted data', `${n} bytes`, U.noise(seed, n), 'The user’s packet, or a message of the VPN itself. Nobody on the way can tell which.');
  });
  function inner(p, e, s, n, ttl = 64) {
    const k = e.pkt, A = V.ADDR, src = k.kind === 'clear' ? k.me : k.nat ? A.GW : A.pool;
    if (k.what === 'dns') { const srv = k.kind === 'clear' ? (s.fault === 'clash' ? A.RClash : A.R) : A.D; return dnsOn(p, k.resp ? { src: srv, dst: src, ttl } : { src, dst: srv, ttl }, { name: k.name, resp: k.resp, nx: k.nx, addr: A[V.TARGET[s.dest]], sport: 53124, id: 0x5a31 }); }
    const back = k.what === 'synack'; return synOn(p, back ? { src: k.dst, dst: src, ttl } : { src, dst: k.dst, ttl }, { port: 443, sport: k.nat ? 41020 : 52011, back, n, mss: back || k.kind === 'clear' ? 1460 : 1360 });
  }
  function vpn(e, n, s) {
    const k = e.pkt, A = V.ADDR, back = e.path[0] === 'GW' && e.path.length === 4, me = k.me, name = { dns: k.resp ? 'DNS answer' : 'DNS question', syn: 'TCP SYN', synack: 'TCP SYN, ACK' }[k.what];
    const views = [], put = (id, text, sub, look, build) => views.push({ id, text, sub, look, make: () => W.pad(build()).look(look) });
    /* The outer packet, at home or after R has translated it. */
    const outer = (where, sport, dport, fn) => { const home = where === 'home', mine = { ip: home ? me : A.Rout, port: home ? sport : sport + 1000 + (sport === 500 ? 527 : 0) }, legs = home ? ['PC', 'R'] : ['Rout', 'ISP'], ttl = back ? (home ? 61 : 62) : home ? 64 : 63;
      return back ? fn(open(...[...legs].reverse()), { src: A.GW, dst: mine.ip, ttl, df: false }, { sport: dport, dport: mine.port }) : fn(open(...legs), { src: mine.ip, dst: A.GW, ttl, df: false }, { sport: mine.port, dport }); };
    const both = (text, look, sp, dp, fn, wheres = e.lostAt === 0 ? ['home'] : ['home', 'net']) => (back ? [...wheres].reverse() : wheres).forEach(w => put(w, text, w === 'home' ? 'at home' : 'on the internet', look, () => outer(w, sp, dp, fn)));
    if (k.kind === 'ikeInit') both('IKE_SA_INIT', 'Destination port', 500, 500, (p, h, ports) => ikeOn(p, h, { ex: 34, list: initList(), ports }));
    else if (k.kind === 'ikeConfig') { const one = mode => (p, h, ports) => ikeOn(p, h, { ex: 35, back: true, list: authList(s), mode, ports }); both('IKE_AUTH', 'Encrypted data', 4500, 4500, one('sealed')); put('opened', 'IKE_AUTH, opened', 'as PC reads it', 'INTERNAL_IP4_ADDRESS', () => outer('home', 4500, 4500, one('opened'))); }
    else if (k.kind === 'tlsHello') both('TCP SYN to GW', 'Destination port', 52001, 443, (p, h, ports) => W.tcpOn(p, h, { ...ports, name: 'HTTPS', seq: 5000, flags: ['SYN'], mss: 1460 }));
    else if (k.kind === 'tlsConfig') both('TLS record', 'Encrypted data', 52001, 443, (p, h, ports) => tlsOn(p, h, { ports, back: true, seq: 1, n: 380, seed: 0x3131 }));
    else if (k.kind === 'data') {
      const size = (() => { const q = new W.Packet(); inner(q, e, s, n); return q.bytes.length; })(), esp = opened => (p, h, ports) => U.esp(p, h, { spi: back ? 0x77a1c202 : 0xc1a70010, seq: k.seq, natt: ports, opened }, p => inner(p, e, s, n, back ? 62 : 64));
      if (k.outer === 'tls') { both(`${name}, sealed`, 'Encrypted data', 52001, 443, (p, h, ports) => tlsOn(p, h, { ports, back, seq: k.seq + 1, n: size + 24, seed: 0x8000 + n })); }
      else both(`${name}, sealed`, 'Encrypted data', 4500, 4500, esp(false));
      put('opened', `${name}, opened`, 'what the two ends see', k.what === 'dns' ? (k.resp ? 'Answer: address' : 'Question: name') : 'Flags', () => (k.outer === 'tls' ? (() => { const p = open(back ? 'GWin' : 'PC', back ? 'PC' : 'GWin'); return inner(p, e, s, n, back ? 62 : 64); })() : outer('home', 4500, 4500, esp(true))));
      if (k.outer === 'tls') views[views.length - 1].sub = 'as if the tunnel were a cable';
    } else if (k.kind === 'arp') put('a', 'ARP request', 'at home, no answer', 'Target IP', () => W.arp({ smac: MAC.PC, dmac: 'ff:ff:ff:ff:ff:ff', op: 1, sip: me, tip: k.dst }));
    else {
      const [a, b] = e.path, x = k.wan ? { GW: 'GW' } : { GW: 'GWin' }; put('a', name, `${a} to ${b}`, k.what === 'dns' ? (k.resp ? (k.nx ? 'Flags' : 'Answer: address') : 'Question: name') : 'Source', () => inner(open(x[a] || a, x[b] || b), e, s, n, a === 'GW' ? 63 : 64));
    }
    return views;
  }

  /* ---- WireGuard ---- */
  const IDX = { PC: 0x2f81c4a7, GW: 0x9d02e65b };
  function wgBody(p, k, n, opened) {
    const mine = k.dir === 'up' ? 'PC' : 'GW', peer = mine === 'PC' ? 'GW' : 'PC', seed = 0x1000 + n * 77, t = { init: 1, resp: 2, data: 4, keep: 4 }[k.kind], NAME = { 1: 'handshake initiation', 2: 'handshake response', 4: k.kind === 'keep' ? 'keepalive' : 'transport data' };
    p.layer('WireGuard', NAME[t], true); p.f('Type', `${t}, ${NAME[t]}`, [t], '1 and 2 are the handshake, 3 is a cookie for a receiver under load, 4 is data. There is nothing else.'); p.f('Reserved', 0, [0, 0, 0], 'Zero.');
    const index = (name, who, note) => p.f(name, W.hex(IDX[who], 8), le32(IDX[who]), note), macs = () => { p.f('MAC 1', '16 bytes', U.noise(seed ^ 0x44, 16), 'Made with the receiver’s public key. Whoever doesn’t know that key can’t even get an error message.'); p.f('MAC 2', 'zero', Array(16).fill(0), 'Used only after the receiver has sent a cookie, when it is under load.'); };
    if (t < 3) p.f('Ephemeral public key', '32 bytes', U.noise(seed, 32), 'A new key pair for every handshake. Recorded traffic stays secret even if the permanent keys leak later.');
    if (t === 1) {
      const e = p.layers[p.layers.length - 1].fields.pop(); p.bytes.splice(e.o); index('Sender index', mine, 'PC’s number for this session. The answer will carry it.'); p.f(e.n, e.v, U.noise(seed, 32), e.note);
      p.f('Encrypted static key', '48 bytes', U.noise(seed ^ 0x22, 48), 'The sender’s permanent public key and a 16-byte check. The receiver uses it to find the peer.'); p.f('Encrypted timestamp', '28 bytes', U.noise(seed ^ 0x33, 28), 'The receiver accepts only a later time than the last one it saw from this peer, which stops replays. A device whose clock went back is ignored.'); macs();
    } else if (t === 2) {
      const e = p.layers[p.layers.length - 1].fields.pop(); p.bytes.splice(e.o); index('Sender index', mine, 'The answering side’s own number.'); index('Receiver index', peer, 'Repeats the number from the first message.'); p.f(e.n, e.v, U.noise(seed, 32), e.note); p.f('Encrypted nothing', '16 bytes', U.noise(seed ^ 0x55, 16), 'An empty message with a check. It proves that the sender has the right private key.'); macs();
    } else {
      index('Receiver index', peer, 'Tells the receiver which session and which keys to use, whatever address the packet came from. That makes roaming possible.'); p.f('Counter', k.ctr, [...le32(k.ctr), 0, 0, 0, 0], 'Goes up by one per packet. A number that was seen before is dropped.');
      if (k.kind === 'keep') p.f('Integrity check', '16 bytes', U.noise(seed ^ 0x66, 16), 'The encrypted part is empty, so only the check is left. 32 bytes in all.');
      else if (!opened) p.f('Encrypted packet', '80 bytes', U.noise(seed ^ 0x66, 80), 'A 60-byte IP packet, 4 bytes of padding and a 16-byte check. The padding hides the exact size.');
      else { const back = k.dir === 'down'; echoOn(p, back ? { src: G.ADDR.S, dst: G.ADDR.tun, ttl: 63 } : { src: G.ADDR.tun, dst: G.ADDR.S, ttl: 64 }, { back, seq: n }); p.layer('End of the encrypted part', '4 bytes of padding'); p.f('Padding', '4 bytes', [0, 0, 0, 0], 'Fills the packet up to a multiple of 16.'); p.f('Integrity check', '16 bytes', U.noise(seed ^ 0x77, 16), 'A changed packet is dropped without a word.'); }
    }
  }
  function wg(e, n) {
    const k = e.pkt, A = G.ADDR, P = G.PORT, views = [], look = { init: 'Encrypted static key', resp: 'Receiver index', data: 'Counter', keep: 'Integrity check' }[k.kind], text = { init: 'Handshake initiation', resp: 'Handshake response', data: 'Data', keep: 'Keepalive' }[k.kind];
    if (k.kind === 'plain') {
      const [a, b] = e.path, h = k.back ? { src: A.S, dst: A.tun, ttl: 64 } : { src: k.clear ? A.PC : A.tun, dst: A.S, ttl: k.clear ? 64 : 63 };
      return [{ id: 'a', text: k.clear ? 'Ping, not encrypted' : k.back ? 'S to PC' : 'PC to S', sub: `${a} to ${b}`, make: () => echoOn(open(a === 'GW' ? 'GWin' : a, b === 'GW' ? 'GWin' : b), h, { back: k.back, seq: n }).look('Source') }];
    }
    const up = k.dir === 'up', cell = k.via === 'M', priv = { ip: cell ? A.Min : A.PC, port: P.PC }, pub = { ip: cell ? A.Mout : A.Rout, port: cell ? P.M : P.R }, hs = k.kind === 'init' || k.kind === 'resp';
    const one = (me, legs, ttl, opened) => () => { const g = { ip: A.GW, port: P.GW }, [s, d] = up ? [me, g] : [g, me]; return W.udpOn(open(...(up ? legs : [...legs].reverse())), { src: s.ip, dst: d.ip, ttl, df: false, ...(hs ? { tos: 0x88, tosName: 'AF41' } : {}) }, { sport: s.port, dport: d.port, name: up ? 'WireGuard' : '' }, p => wgBody(p, k, n, opened)).look(opened ? 'Padding' : look); };
    const near = { id: 'home', text, sub: cell ? 'on the cell network' : 'at home', make: one(priv, ['PC', cell ? 'M' : 'R'], up ? 64 : 61) }, far = { id: 'net', text, sub: 'on the internet', make: one(pub, [cell ? 'M' : 'Rout', 'ISP'], up ? 63 : 62) };
    views.push(...(up ? [near, far] : e.lostAt !== undefined ? [far] : [far, near]));
    if (k.kind === 'data') views.push({ id: 'opened', text: 'Data, opened', sub: 'what the two ends see', make: () => one(up ? priv : pub, up ? ['PC', cell ? 'M' : 'R'] : [cell ? 'M' : 'Rout', 'ISP'], up ? 64 : 62, true)().look('Receiver index') });
    return views;
  }

  /* ---- TCP through the cloud ---- */
  function cloud(e, n, m) {
    const H = C.HOST, back = e.pkt === 'synack', src = H[back ? m.to : m.from].ip, dst = H[back ? m.from : m.to].ip, M = x => ({ GW: 'vgw', W: 'Wc', D: 'Dc' }[x] || x), office = m.from === 'O', name = back ? 'TCP SYN, ACK' : 'TCP SYN';
    const leg = (i, ttl) => { const a = e.path[i], b = e.path[i + 1]; return { id: String(i), text: name, sub: `${a} to ${b}`, make: () => W.pad(synOn(open(M(a), M(b)), { src, dst, ttl, id: 0x100 + n }, { port: m.port, sport: C.EPH, back, n })).look(back ? 'Destination port' : 'Destination') }; };
    const views = e.path.slice(1).map((_, i) => i), R = e.path.indexOf('R1');
    return views.map(i => {
      const a = e.path[i], b = e.path[i + 1], tunnel = (a === 'R1' && b === 'GW') || (a === 'GW' && b === 'R1'), ttl = office && !back && (i > 0 || a !== 'O') ? 63 : office && back && a === 'R1' ? 63 : 64, v = leg(i, ttl);
      if (!tunnel) return v;
      const out = a === 'R1', ends = { us: '203.0.113.1', cloud: '198.51.100.20' };
      return { ...v, text: `${name} in ESP`, make: () => U.esp(open(M(a), M(b)), { src: out ? ends.us : ends.cloud, dst: out ? ends.cloud : ends.us, ttl: 255, df: false }, { spi: out ? 0xa5100001 : 0xb5100001, seq: 40 + n, natt: false }, p => synOn(p, { src, dst, ttl, id: 0x100 + n }, { port: m.port, sport: C.EPH, back, n })).look('Security parameters index') };
    });
  }
  const api = { MAC, vpn, wg, cloud, ikeOn, authList, initList };
  if (node) module.exports = api; else root.RemotePackets = api;
})(typeof self !== 'undefined' ? self : this);
