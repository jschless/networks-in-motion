/* Turns the events of the device security figures into packets. The SSH exchange is a real one: the test checks both signatures. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, D = node ? require('./devsec.js') : root.Devsec, K = node ? require('./devsec-keys.js') : root.DevsecKeys;
  const { u16, u32 } = W, text = s => [...s].map(c => c.charCodeAt(0)), hex = s => (s.match(/../g) || []).map(x => parseInt(x, 16));
  const MAC = { admin: ['02:00:00:00:30:01', '02:00:00:00:10:01'], user: ['02:00:00:00:00:0a', '02:00:00:00:10:02'], mgmt: ['02:00:00:00:00:fa', '02:00:00:00:10:00'] };
  const last = (p, n) => p.layers.flatMap(l => l.fields).filter(f => f.n === n).pop();
  const some = (n, seed) => Array.from({ length: n }, (_, i) => (Math.imul(i + seed, 2654435761) >>> 13) & 255);

  /* ---- SSH messages before encryption, RFC 4253. ---- */
  const VC = 'SSH-2.0-OpenSSH_9.6', VS = 'SSH-2.0-Cisco-1.25';
  const LISTS = {
    C: ['curve25519-sha256,ecdh-sha2-nistp256', 'rsa-sha2-512,rsa-sha2-256', 'aes128-ctr,aes256-ctr', 'aes128-ctr,aes256-ctr', 'hmac-sha2-256,hmac-sha2-512', 'hmac-sha2-256,hmac-sha2-512', 'none', 'none', '', ''],
    S: ['curve25519-sha256,ecdh-sha2-nistp256', 'rsa-sha2-512', 'aes128-ctr,aes256-ctr', 'aes128-ctr,aes256-ctr', 'hmac-sha2-256', 'hmac-sha2-256', 'none', 'none', '', ''],
  };
  const NAMES = ['Key exchange methods', 'Host key algorithms', 'Ciphers, client to server', 'Ciphers, server to client', 'MACs, client to server', 'MACs, server to client', 'Compression, client to server', 'Compression, server to client', 'Languages, client to server', 'Languages, server to client'];
  const WHY = ['How both sides will agree on a secret. The first of the client’s methods that the server also has is used.', 'How the server may prove who it is. The first common one wins. The old ssh-rsa signs with SHA-1, and current clients refuse it.', 'What will encrypt the session. Remove CBC and 3DES from the device if they are still listed.', 'The same choice for the other direction.', 'What will protect each packet against changes.', 'The same choice for the other direction.', 'No compression.', 'No compression.', 'Never used in practice.', 'Never used in practice.'];
  const str = b => [...u32(b.length), ...b];
  /* An mpint has a leading zero when its top bit is set, so that it isn’t read as negative. */
  const mpint = b => str(b[0] & 128 ? [0, ...b] : b);
  const kexinit = who => [20, ...hex(K.cookie[who]), ...LISTS[who].flatMap(x => str(text(x))), 0, 0, 0, 0, 0];
  const hostKey = k => [...str(text('ssh-rsa')), ...mpint([1, 0, 1]), ...mpint(hex(K.host[k].n))];
  const signature = k => [...str(text('rsa-sha2-512')), ...str(hex(K.host[k].sig))];

  /* One SSH packet: length, padding length, message, padding. body(p) adds the message. */
  function record(p, name, body) {
    p.layer('SSH packet', name, true); const at = p.bytes.length;
    const len = p.f('Packet length', '', [0, 0, 0, 0], 'Everything after this field. It is readable here because encryption hasn’t started.'), pad = p.f('Padding length', '', [0], 'Padding fills the packet up to a multiple of 8 bytes, and hides the exact size once it is encrypted.');
    body(p); const n = 8 - ((p.bytes.length - at) % 8), k = n < 4 ? n + 8 : n;
    p.f('Padding', `${k} bytes`, Array(k).fill(0), 'Zeros here. A real device sends random bytes.');
    p.patch(pad, k, [k]); const l = p.bytes.length - at - 4; p.patch(len, l, u32(l));
  }
  const msg = {
    version: (who) => p => { const v = who === 'C' ? VC : VS; p.layer('SSH version exchange', v, true); p.f('Identification string', v, [...text(v), 13, 10], `Plain text ending in CR and LF. ${who === 'S' ? 'Version 2.0 means that only SSH version 2 is spoken. A server that says 1.99 also accepts version 1, which is broken.' : 'Both strings go into the hash that the server signs later, so nobody can change them on the way.'}`); return 'Identification string'; },
    kexinit: (who) => p => { record(p, 'algorithm lists', () => { p.f('Message', '20, key exchange init', [20], 'Each side lists what it supports, best first.'); p.f('Cookie', K.cookie[who].slice(0, 16) + '…', hex(K.cookie[who]), 'Random, so that no two sessions have the same hash.'); LISTS[who].forEach((x, i) => p.f(NAMES[i], x || 'none', str(text(x)), WHY[i])); p.f('First packet follows', 'no', [0], 'The sender could guess the method and save a round trip. It doesn’t here.'); p.f('Reserved', 0, [0, 0, 0, 0], 'Always zero.'); }); return 'Host key algorithms'; },
    share: () => p => { record(p, 'client’s half of the secret', () => { p.f('Message', '30, ECDH init', [30], 'Starts the exchange that both sides chose, curve25519.'); p.f('Client public value', K.qc.slice(0, 16) + '…', str(hex(K.qc)), 'Anyone may see it. Without the private half, it doesn’t give away the secret.'); }); return 'Client public value'; },
    proof: (k) => p => { record(p, 'host key, server’s half, signature', () => {
      p.f('Message', '31, ECDH reply', [31], 'The answer, and the proof of identity.'); const h = hostKey(k), s = signature(k);
      p.f('Host key', `RSA 3072, ${K.host[k].fp.slice(0, 18)}…`, str(h), `The device’s public key. The client hashes it and gets the fingerprint ${K.host[k].fp}. This is what it compares with its known_hosts file.`);
      p.f('Server public value', K.qs.slice(0, 16) + '…', str(hex(K.qs)), 'With the client’s value, this gives both sides the same secret.');
      p.f('Signature', `rsa-sha2-512, ${K.host[k].sig.slice(0, 12)}…`, str(s), 'Covers both version strings, both algorithm lists, the host key, both public values and the secret. Only the owner of the host key can make it, and a copy from another session is useless.'); }); return 'Host key'; },
    newkeys: () => p => { record(p, 'new keys', () => p.f('Message', '21, new keys', [21], 'The last readable message. Everything after it is encrypted.')); return 'Message'; },
    secret: () => p => { p.layer('SSH, encrypted', '84 bytes', true); p.f('Encrypted packet', '52 bytes', some(52, 7), 'The user name, the password and every command go in here. Someone on the path sees sizes and timing, and no content.'); p.f('MAC', '32 bytes', some(32, 99), 'HMAC-SHA-256 with a key that only the two ends have. A changed packet ends the session.'); return 'Encrypted packet'; },
    options: () => p => { p.layer('Telnet', 'four options', true); p.f('Will echo', 'ff fb 01', [255, 251, 1], 'The router will echo what you type. That is how it can hide a password on your screen. It isn’t hidden on the wire.'); p.f('Will suppress go ahead', 'ff fb 03', [255, 251, 3], 'With echo, this makes the client send every key at once instead of whole lines.'); p.f('Do terminal type', 'ff fd 18', [255, 253, 24], 'Asks what kind of terminal this is.'); p.f('Do window size', 'ff fd 1f', [255, 253, 31], 'Asks for the size of the window.'); return 'Will echo'; },
    ask: () => p => { p.layer('Telnet', 'password prompt', true); p.f('Text', 'Password: ', [13, 10, ...text('Password: ')], 'Plain text, like everything in Telnet.'); return 'Text'; },
    key: (c) => p => { p.layer('Telnet', `one key, ${c}`, true); p.f('Text', c, text(c), 'One letter of the password, readable by anyone on the path. The next letters follow in packets of their own.'); return 'Text'; },
  };

  /* Event i of a login. Sequence numbers come from the events before it. */
  function login(m, i) {
    const e = m.ev[i], c = D.CLIENT[m.o.from], [near, r1] = MAC[m.o.from], up = e.from !== 'R1', port = m.o.app === 'ssh' ? 22 : 23, name = m.o.app === 'ssh' ? 'SSH' : 'Telnet', sport = 51022;
    const size = x => { if (!x.pkt) return 0; const k = x.pkt; if (k.tcp) return k.tcp === 'SYN' || k.tcp === 'SYNACK' ? 1 : 0; const q = new W.Packet(); msg[k.ssh](k.arg)(q); return q.bytes.length; };
    let cs = 1000, ss = 5000; for (const x of m.ev.slice(0, i)) if (x.pkt && !x.drop) { if (x.from === 'R1') ss += size(x); else cs += size(x); }
    const h = up ? { smac: near, dmac: r1, src: c.ip, dst: c.to, ttl: c.ttl } : { smac: r1, dmac: near, src: c.to, dst: c.ip, ttl: 255, tos: 0xc0, tosName: 'CS6' };
    const seg = { sport: up ? sport : port, dport: up ? port : sport, name: up ? name : '', seq: up ? cs : ss, ack: up ? ss : cs, open: true }, k = e.pkt;
    if (k.tcp) {
      const f = { SYN: ['SYN'], SYNACK: ['SYN', 'ACK'], ACK: ['ACK'], RST: ['RST', 'ACK'], FIN: ['FIN', 'ACK'] }[k.tcp];
      const p = W.tcp(h, { ...seg, ...(k.tcp === 'SYN' ? { ack: 0 } : {}), ...(k.tcp === 'RST' ? { seq: 0, ack: 1001, win: 0 } : {}), flags: f, mss: k.tcp.startsWith('SYN') ? (up ? 1460 : 1460) : undefined });
      last(p, 'Flags').note = { SYN: 'Opens a connection. Nothing has been said about SSH or a user yet.', SYNACK: 'The router accepts the connection. The control-plane policy, the transport setting and the access list have all said yes.', ACK: 'Completes the handshake.', RST: 'Refuses the connection at once. The client knows that something is there and said no. Silence would look like a dead router.', FIN: 'The client hangs up. It never sent a user name or a password.' }[k.tcp];
      return p.look('Flags');
    }
    let focus; const p = W.tcp(h, { ...seg, open: false, flags: ['PSH', 'ACK'] }, q => { focus = msg[k.ssh](k.arg)(q); }); return p.look(focus);
  }

  /* ---- What heads for the CPU in the first figure ---- */
  const FROM = '02:00:00:00:20:01', TO = '02:00:00:00:10:01';
  const cpu = kind => {
    const o = { smac: FROM, src: '10.0.12.2', rid: '10.0.255.2', area: '0.0.0.0' };
    if (kind === 'hello') return W.hello({ ...o, hello: 10, dead: 40, pri: 1, dr: '10.0.12.2', bdr: '10.0.12.1', seen: ['10.0.255.1'] }).look('Dead interval');
    if (kind === 'lsu') return W.lsu(o, [{ type: 5, id: '10.0.77.0', adv: '10.0.255.9', seq: 0x80000002, mask: '255.255.255.0', metric: 20, fwd: '0.0.0.0' }]).look('Number of LSAs');
    if (kind === 'ssh') return W.tcp({ smac: FROM, dmac: TO, src: '10.0.9.50', dst: '10.0.255.1', ttl: 62 }, { sport: 51022, dport: 22, name: 'SSH', seq: 4000, ack: 9000, flags: ['PSH', 'ACK'] }, msg.secret()).look('Destination port');
    if (kind === 'ping') { const p = W.ping({ smac: FROM, dmac: TO, src: '198.51.100.7', dst: '10.0.255.1', ttl: 55, seq: 1 }).look('Destination address'), f = p.layers[1].fields.find(x => x.n === 'Destination'); f.n = 'Destination address'; f.note = 'R1’s own address. The forwarding hardware has nowhere to send it but up to the CPU.'; return p; }
    const ttl = kind === 'ttl' ? 1 : 55, p = W.udp({ smac: FROM, dmac: TO, src: '198.51.100.7', dst: '10.0.30.10', ttl, dstNote: 'A host behind R1, not R1 itself.' }, { sport: 40000, dport: 33434 }, x => { x.layer('Data', '32 bytes'); x.f('Data', '32 bytes', some(32, 3), 'Its content doesn’t matter to R1.'); }).look('Time to live');
    last(p, 'Time to live').note = kind === 'ttl' ? 'It runs out here. The hardware can’t forward the packet, and the CPU has to write the time exceeded message. The destination isn’t R1, but R1’s CPU pays.' : 'Plenty left. The hardware lowers it by one and forwards the packet. The CPU never knows.';
    return p;
  };
  const api = { login, cpu, VC, VS, kexinit, hostKey, signature, str, mpint, hex };
  if (node) module.exports = api; else root.DevsecPackets = api;
})(typeof self !== 'undefined' ? self : this);
