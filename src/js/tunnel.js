/* GRE and ESP, for any chapter that puts one packet inside another. Both append to a packet, like Wire.ip4 does.
   Tunnel.gre(p, h, { key }, p => { … inner packet … })
   Tunnel.esp(p, h, { spi, seq, natt, opened }, p => { … what is encrypted … }) */
(function (root) {
  const W = typeof module !== 'undefined' && module.exports ? require('./wire.js') : root.Wire;
  /* h is the outer IP header: { src, dst, ttl, tos, tosName, df }. type is the EtherType of what GRE carries. */
  function gre(p, h, { key, type = 0x800, name = type === 0x800 ? 'IPv4' : type === 0x86dd ? 'IPv6' : 'other' } = {}, body) {
    return W.inet(p, { ...h, protoNote: 'GRE runs directly on IP and has no ports. A firewall must permit protocol 47, and PAT has nothing to translate.' }, 47, p => greHeader(p, { key, type, name }, body));
  }
  /* The header alone, for GRE inside ESP in transport mode. */
  function greHeader(p, { key, type = 0x800, name = 'IPv4' } = {}, body) {
    const k = key !== undefined;
    p.layer('GRE', k ? `key ${key}, carries ${name}` : `carries ${name}`, true);
    p.f('Flags and version', k ? 'key present, version 0' : 'none, version 0', [k ? 0x20 : 0, 0], 'Says which optional fields follow. Both ends must agree on using a key.');
    p.f('Protocol type', `${W.hex(type, 4)}, ${name}`, W.u16(type), 'What is inside, with the same numbers as an Ethernet type.');
    if (k) p.f('Key', key, W.u32(key), 'Tells tunnels between the same two addresses apart. It travels in clear text, so it is a label and not a password.');
    body(p); return p;
  }
  /* Invented ciphertext: the same input always gives the same bytes, and they look random. */
  const noise = (seed, n) => { let x = (seed >>> 0) || 1; return Array.from({ length: n }, () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return (x >>> 11) & 255; }); };
  /* AES-GCM: an 8-byte IV and a 16-byte integrity check value. next is what the encrypted part starts with: 4 for tunnel mode, 47 for GRE in transport mode.
     opened: true shows the packet as the two ends see it. Don't give an opened packet to Wireshark. */
  function esp(p, h, { spi, seq, next = 4, natt = false, opened = false }, body) {
    const inner = new W.Packet(); inner.layer(''); body(inner);
    const n = inner.bytes.length, pad = (4 - ((n + 2) % 4)) % 4, seed = (spi ^ Math.imul(seq, 0x9e3779b1)) >>> 0, NEXT = { 4: 'IPv4, tunnel mode', 41: 'IPv6, tunnel mode', 47: 'GRE, transport mode', 6: 'TCP, transport mode', 17: 'UDP, transport mode' };
    const rest = p => {
      p.layer('ESP', `SPI ${W.hex(spi, 8)}, sequence ${seq}`, true);
      p.f('Security parameters index', W.hex(spi, 8), W.u32(spi), 'Picks the security association, and with it the key. The receiver chose this number.');
      p.f('Sequence number', seq, W.u32(seq), 'Goes up by one per packet. The receiver drops a number that it has seen or that is too old, which stops replays.');
      p.f('Initialization vector', '8 bytes', noise(seed ^ 0x5bd1e995, 8), 'Makes equal packets encrypt differently. It must never repeat with the same key.');
      if (opened) {
        body(p);
        p.layer('ESP trailer', NEXT[next] || `protocol ${next}`);
        if (pad) p.f('Padding', `${pad} bytes`, Array.from({ length: pad }, (_, i) => i + 1), 'Fills the last 32-bit word.');
        p.f('Pad length', pad, [pad], 'How much padding to throw away.');
        p.f('Next header', `${next}, ${NEXT[next] || 'payload'}`, [next], 'What was encrypted. It is inside the encrypted part, so nobody on the way can tell which mode is in use.');
      } else p.f('Encrypted data', `${n + pad + 2} bytes`, noise(seed, n + pad + 2), 'The packet inside with all its headers, then padding, pad length and next header. A device on the way sees only the size.');
      p.f('Integrity check value', '16 bytes', noise(seed ^ 0x27d4eb2f, 16), 'Changes if anyone alters a single bit. The receiver checks it before it uses the packet.');
    };
    if (natt) return W.udpOn(p, h, { sport: natt.sport || 4500, dport: natt.dport || 4500, name: 'IPsec NAT traversal' }, rest);
    return W.inet(p, { ...h, protoNote: 'ESP runs directly on IP and has no ports. A firewall must permit protocol 50, and PAT has nothing to translate.' }, 50, rest);
  }
  /* Bytes that ESP adds after the outer IP header, for a payload of n bytes. */
  const espBytes = (n, natt) => 8 + 8 + n + ((4 - ((n + 2) % 4)) % 4) + 2 + 16 + (natt ? 8 : 0);
  const api = { gre, greHeader, esp, espBytes, noise };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Tunnel = api;
})(typeof self !== 'undefined' ? self : this);
