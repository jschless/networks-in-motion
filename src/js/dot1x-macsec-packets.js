/* Turns the steps of the MACsec model into frames. Keys, check values and ciphertext are computed, not invented. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, C = node ? require('./dot1x-macsec-crypto.js') : root.Dot1xMacsecCrypto, M = node ? require('./dot1x-macsec.js') : root.Dot1xMacsec, A = node ? require('./auth.js') : root.Auth;
  const { u16, u32 } = W, { hex } = M, sciText = s => `${hex(s.slice(0, 6)).replace(/(..)(?=.)/g, '$1:')}, port ${s[7]}`;
  /* Shown in groups, so that a long value can wrap. */
  const show = b => hex(b).replace(/(.{8})(?=.)/g, '$1 ');
  const field = (p, l, n) => p.layers.find(x => x.name === l).fields.find(x => x.n === n);

  /* One MKA message, IEEE 802.1X clause 11.11, for AES-128. The check value covers the frame from the first MAC address on. */
  function mka(F, m) {
    const p = new W.Packet(), w = m.who, dst = A.PAE, cak = m.bad ? M.PSK.typo : F.cak, { ick, kek } = C.keys(cak, F.ckn), at = l => (l === 'K' ? M.MI.SW1 : M.MI.P), name = { K: F.K, P: F.P };
    W.ether(p, { smac: F.mac[w], dmac: dst }, 0x888e, '802.1X');
    field(p, 'Ethernet II', 'Destination').note = 'A reserved group address. Ordinary switches never forward it, so MKA lives for one cable. A device in the middle that follows the rule breaks MACsec.';
    p.layer('802.1X', 'MKA', false);
    p.f('Version', 3, [3], 'Version 3 is the 2010 standard, which added MKA.'); p.f('Type', '5, MKA', [5], 'The same EtherType as a login, but another type of message.'); const len = p.f('Length', '', [0, 0], 'Everything that follows, with the check value.');
    const from = p.bytes.length, n = 28 + F.ckn.length;
    p.layer('Basic parameter set', `${name[w]}, message ${m.mn}`, true);
    p.f('MKA version', 1, [1], 'Version 1 is the most widely supported.'); p.f('Key server priority', F.prio[w], [F.prio[w]], 'The lowest number becomes key server. 255 means never. A tie goes to the lower SCI.');
    p.f('Flags and length', `${m.ks ? 'key server, ' : ''}MACsec desired, can encrypt; ${n} bytes`, [(m.ks ? 0x80 : 0) | 0x40 | 0x20 | n >> 8, n & 255], 'Whether the sender takes itself for the key server, whether it wants MACsec, and what its hardware can do.');
    p.f('SCI', sciText(F.sci[w]), F.sci[w], 'Secure channel identifier: the MAC address of the port and a port number. It names one direction of traffic.');
    p.f('Member identifier', show(at(w)), at(w), 'Random for each start. It shows that this is a live party and not an old recording.'); p.f('Message number', m.mn, u32(m.mn), 'Goes up by one with each message.');
    p.f('Algorithm agility', 'AES-CMAC', [0, 0x80, 0xc2, 1], 'How the keys and the check value are computed.');
    p.f('CAK name (CKN)', show(F.ckn), F.ckn, 'Says which CAK to use. It isn’t secret, and it has to match on both ends to the last digit, zeros included.');
    const list = (type, label, rows) => { p.layer(label, rows.map(([x, k]) => `${name[x]}, message ${k}`).join(), true); p.f('Set type', `${type}, ${label.toLowerCase()}`, [type], type === 1 ? 'Peers that have proved they are alive, because they have named this sender.' : 'Peers that this sender has heard but that haven’t named it yet.'); p.f('Set length', 16 * rows.length, [0, ...u16(16 * rows.length)], 'A reserved byte, then the length.');
      rows.forEach(([x, k]) => { p.f('Peer’s member identifier', show(at(x)), at(x), 'Copied from the message that came in. Without the CAK, nobody gets this far.'); p.f('Peer’s message number', k, u32(k), 'The latest message heard from it.'); }); };
    if (m.live) list(1, 'Live peer list', m.live); if (m.potential) list(2, 'Potential peer list', m.potential);
    if (m.use) {
      const { rx, tx } = m.use; p.layer('SAK use', `receiving${tx ? ' and sending' : ', not sending yet'}`, true);
      p.f('Set type', '3, SAK use', [3], 'Tells the others how far this sender is with the new key.');
      p.f('Latest and old key', `latest: number 0, ${tx ? 'sending' : 'not sending'}, receiving; old: none`, [tx << 5 | rx << 4], 'Two bits of association number, then one bit each for sending and receiving. The same again for the old key, which stays in use for a moment during a change.');
      p.f('Flags and length', '40 bytes', [0, 40], 'Four flags, among them whether the sender allows clear text, then the length.');
      p.f('Latest key: server', show(at('K')), at('K'), 'Whose key it is.'); p.f('Latest key: number', 1, u32(1), 'The first SAK of this key server.'); p.f('Latest key: lowest acceptable packet number', 1, u32(1), 'Older frames are refused.');
      p.f('Old key', 'none', Array(20).fill(0), 'Filled in while one key replaces another.');
    }
    if (m.sak) {
      p.layer('Distributed SAK', 'wrapped', true); p.f('Set type', '4, distributed SAK', [4], 'Only the key server sends this.'); p.f('Association number and offset', 'number 0, encrypt from the first byte', [0x10], 'The number, 0 to 3, goes into every protected frame and picks the key. The offset can leave the first 30 or 50 bytes readable for devices on the way.');
      p.f('Set length', '28 bytes', [0, 28], 'With AES-256 or extended packet numbers the set also names the cipher and is longer.'); p.f('Key number', 1, u32(1), 'Counts the SAKs of this key server.');
      p.f('Wrapped SAK', '24 bytes', C.wrap(kek, F.sak), 'The data key, encrypted with the KEK, which comes from the CAK. Whoever records this message can’t use it.');
    }
    p.patch(len, p.bytes.length - from + 16, u16(p.bytes.length - from + 16));
    p.layer('Integrity check value', 'AES-CMAC', true); p.f('ICV', '16 bytes', C.cmac(ick, p.bytes), 'Computed with the ICK, which also comes from the CAK. If the CAKs differ, this doesn’t match and the receiver drops the message in silence.');
    return p.look(m.sak ? 'Wrapped SAK' : m.use ? 'Latest and old key' : m.potential ? 'Peer’s member identifier' : m.bad || m.mn > 1 ? 'ICV' : 'CAK name (CKN)');
  }

  function plain(x) {
    const out = x.dir === 'out', [s, d] = out ? ['A', 'B'] : ['B', 'A'];
    return W.ping({ ttl: 64, seq: 1, smac: M.MAC[s], dmac: M.MAC[d], src: M.IP[s], dst: M.IP[d], tag: x.tag || undefined, reply: !out });
  }
  function sealed(F, x) {
    const inner = plain(x).bytes, p = new W.Packet(), pn = u32(x.pn), sci = F.sci[x.who], tci = 0x2c, sec = [0x88, 0xe5, tci, 0, ...pn, ...sci], g = C.gcm(F.sak, [...sci, ...pn], [...inner.slice(0, 12), ...sec], inner.slice(12));
    const E = W.ether, [s, d] = x.dir === 'out' ? ['A', 'B'] : ['B', 'A'];
    E(p, { smac: M.MAC[s], dmac: M.MAC[d] }, 0x88e5, 'MACsec');
    field(p, 'Ethernet II', 'Destination').note = 'Readable. A switch in the path needs it to forward the frame. This is the receiver’s own address, not the address of the next switch.'; field(p, 'Ethernet II', 'Source').note = 'Readable, like the destination, but protected: if anyone changes either, the check value no longer fits.';
    /* The EtherType is the first field of the tag, so it moves there. */
    p.layers[0].fields.pop(); p.bytes.length = 12;
    p.layer('SecTAG', `packet ${x.pn}, 16 bytes`, true);
    p.f('EtherType', '0x88e5, MACsec', [0x88, 0xe5], 'Whoever doesn’t know this type can’t read on. The real EtherType is encrypted.');
    p.f('Control bits', 'SCI present, encrypted, changed; association 0', [tci], 'The last two bits pick one of four keys, so that a new SAK can take over without a pause. Encryption is optional: with these bits clear, MACsec only proves who sent the frame.');
    p.f('Short length', 0, [0], 'Used only when fewer than 48 bytes follow.'); p.f('Packet number', x.pn, pn, 'Stops replays, and goes into the encryption, so it must never repeat with the same key. With small frames at 100 Gb/s, 32 bits run out in about half a minute. Extended packet numbers (XPN) use 64.');
    p.f('SCI', sciText(sci), sci, 'Which port encrypted this frame. Optional on a link with only two ends, where leaving it out saves 8 bytes.');
    p.layer('Encrypted data', `${g.data.length} bytes`, true); p.f('Encrypted data', `${g.data.length} bytes`, g.data, `${x.tag ? 'The VLAN tag, the ' : 'The '}real EtherType, the IP header and the ping. Someone in the middle sees only the length.`);
    p.layer('Integrity check value', '16 bytes', true); p.f('ICV', show(g.icv), g.icv, 'Covers the frame from the first MAC address to here. One changed bit, or another key, and the receiver drops the frame.');
    return p.look('EtherType');
  }
  const success = F => A.eapol({ smac: F.mac.K, dmac: F.mac.P }, { e: { code: 3, id: 9 } }).look('Code');
  const build = (F, x) => (x.eap ? success(F) : x.mka ? mka(F, x) : x.sec ? sealed(F, x) : plain(x).look(x.tag ? 'Priority and VLAN ID' : 'Data'));
  const api = { build };
  if (node) module.exports = api; else root.Dot1xMacsecPackets = api;
})(typeof self !== 'undefined' ? self : this);
