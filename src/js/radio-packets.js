/* 802.11 frames as a capture card writes them: a radiotap header, then the frame. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, R = node ? require('./radio.js') : root.Radio;
  const le16 = n => [n & 255, (n >> 8) & 255], le32 = n => [...le16(n & 65535), ...le16(n >>> 16)], s8 = n => [n & 255];
  const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };

  /* rate: {mbps, mcs, width} for an 802.11ac frame, or {mbps} for the old rates that every device reads. */
  function radiotap(p, { ch, signal, rate }) {
    const ac = rate.mcs !== undefined, low = ch < 15, mhz = low ? 2407 + 5 * ch : 5000 + 5 * ch, cck = low && [1, 2, 5.5, 11].includes(rate.mbps), len = ac ? 28 : 16;
    p.layer('Radiotap', `channel ${ch}, ${signal} dBm, ${rate.mbps} Mb/s`);
    p.f('Version', 0, [0, 0], 'Radiotap isn’t sent over the air. The capture card adds it to say how it received the frame.');
    p.f('Length', len, le16(len), 'Where the real frame starts.');
    p.f('Present', ac ? 'flags, channel, signal, noise, VHT' : 'flags, rate, channel, signal, noise', le32(ac ? 0x20006a : 0x6e), 'One bit for each field that follows.');
    p.f('Flags', 'FCS at the end', [0x10], 'The card kept the checksum at the end of the frame.');
    if (ac) p.f('Padding', 0, [0], 'Lines up the next field.');
    else p.f('Rate', `${rate.mbps} Mb/s`, [rate.mbps * 2], 'In steps of 500 kb/s. Control and management frames use an old, slow rate, so that everybody nearby can read them.');
    p.f('Channel frequency', `${mhz} MHz`, le16(mhz), `The center of channel ${ch}.`);
    p.f('Channel flags', `${low ? '2.4' : '5'} GHz, ${cck ? 'CCK' : 'OFDM'}`, le16(low ? (cck ? 0xa0 : 0xc0) : 0x140), 'The band and the kind of modulation.');
    p.f('Signal', `${signal} dBm`, s8(signal), 'How strong the frame was at the receiver. Every 3 dB less is half the power.');
    p.f('Noise', `${R.NOISE} dBm`, s8(R.NOISE), 'What the receiver hears when nobody sends. The distance to the signal decides the rate.');
    if (ac) {
      p.f('VHT known', 'STBC, guard interval, bandwidth', le16(0x45), 'Which of the next values are filled in.');
      p.f('VHT flags', 'no STBC, long guard interval', [0], 'The frame isn’t sent twice over two antennas. The guard interval is an 800 ns pause between symbols.');
      p.f('Bandwidth', `${rate.width} MHz`, [rate.width === 40 ? 1 : 0], 'Twice the width gives a little more than twice the rate, and uses up two channels.');
      p.f('MCS and streams', `MCS ${rate.mcs}, 1 stream`, [(rate.mcs << 4) | 1, 0, 0, 0], `Modulation and coding scheme ${rate.mcs}: ${rate.mbps} Mb/s. The sender picks it from the signal and from recent losses.`);
      p.f('Coding, group and AID', 0, [0, 0, 0, 0], 'Not filled in.');
    }
  }
  /* A QoS data frame from an AP to a client, encrypted with CCMP. The capture keeps the start of a frame of R.MPDU bytes. */
  function data({ ch, signal, rate, bssid, client, source, seq, retry }) {
    const p = new W.Packet(), dur = R.SIFS + R.ackTime(rate);
    radiotap(p, { ch, signal, rate });
    p.layer('802.11 QoS data', `${bssid} → ${client}${retry ? ', retry' : ''}`, true);
    p.f('Frame type', 'data, QoS data', [0x88], 'Version 0, type 2, subtype 8.');
    p.f('Frame flags', `from the AP, protected${retry ? ', retry' : ''}`, [0x42 | (retry ? 8 : 0)], retry ? 'The retry bit says that this frame was sent before and nobody acknowledged it. A high retry count is the first sign of trouble.' : 'From the AP to a client, with an encrypted body. The retry bit is 0: this is the first attempt.');
    p.f('Duration', `${dur} µs`, le16(dur), 'How long the air stays reserved after this frame: a short gap and the acknowledgment. Everyone who can read this stays quiet, even if they can’t hear the client.');
    p.f('Receiver', client, W.mac(client), 'The station that must acknowledge.');
    p.f('Transmitter', bssid, W.mac(bssid), 'The radio of the AP. It is also the BSSID, the name of this cell.');
    p.f('Source', source, W.mac(source), 'Who sent the Ethernet frame behind the AP. A wireless frame needs this third address, because the AP is only a relay.');
    p.f('Sequence number', seq, le16((seq & 4095) << 4), 'The same on a retry, so the receiver can throw away a copy.');
    p.f('QoS control', 'best effort', le16(0), 'The access category. Voice would wait for less time before it sends.');
    p.layer('CCMP', 'encrypted');
    p.f('Packet number', seq, [seq & 255, (seq >> 8) & 255, 0, 0x20, 0, 0, 0, 0], 'Counts up with every frame, so an old one can’t be replayed. The key ID is in here as well.');
    let s = seed(client, seq); p.f('Encrypted data', `16 of ${R.MPDU - 34} bytes`, Array.from({ length: 16 }, () => (s = (s * 1103515245 + 12345) % 2147483648, (s >> 12) & 255)), `The whole frame has ${R.MPDU} bytes, but this capture kept only the start. The rest is the IP packet, 8 bytes of integrity check and 4 bytes of checksum. The bytes shown are invented.`);
    p.wire = p.bytes.length + R.MPDU - 50; p.truth = { dur };
    return p.look('Duration');
  }
  const seed = (m, n) => W.mac(m).reduce((a, b) => (a * 31 + b) % 65521, n);
  function ack({ ch, signal, rate, to }) {
    const p = new W.Packet(), mbps = R.ackRate(rate);
    radiotap(p, { ch, signal, rate: { mbps } });
    p.layer('802.11 acknowledgment', `to ${to}`, true); const from = p.bytes.length;
    p.f('Frame type', 'control, acknowledgment', [0xd4], 'Version 0, type 1, subtype 13.');
    p.f('Frame flags', 0, [0], 'None are set.');
    p.f('Duration', '0 µs', le16(0), 'Nothing follows, so the reservation ends here.');
    p.f('Receiver', to, W.mac(to), 'The station that is waiting to hear that its frame arrived. There is no sender address: nobody else would answer at this moment.');
    p.f('Frame check sequence', 'correct', le32(crc(p.bytes.slice(from))), 'A checksum over the frame. A receiver that finds it wrong stays silent, and the sender tries again.');
    return p.look('Receiver');
  }

  /* Closes a frame that began at byte `from` with its checksum. */
  const fcs = (p, from) => p.f('Frame check sequence', 'correct', le32(crc(p.bytes.slice(from))), 'A checksum over the frame. A receiver that finds it wrong stays silent, and the sender tries again.');
  const KIND = { 0: 'association request', 1: 'association response', 2: 'reassociation request', 3: 'reassociation response', 4: 'probe request', 5: 'probe response', 8: 'beacon', 10: 'disassociation', 11: 'authentication', 12: 'deauthentication', 13: 'action' };
  /* A management frame. h: {ch, signal, mbps, to, from, bssid, seq, dur, protect}. body(p) adds the fixed fields and the elements. */
  function mgmt(h, type, body) {
    const p = new W.Packet(), { ch, signal, mbps = ch < 15 ? 1 : 6, to, from, bssid, seq = 1, dur = 0, protect } = h;
    radiotap(p, { ch, signal, rate: { mbps } });
    p.layer(`802.11 ${KIND[type]}`, `${from} → ${to}`, true); const at = p.bytes.length;
    p.f('Frame type', `management, ${KIND[type]}`, [type << 4], `Version 0, type 0, subtype ${type}.`);
    p.f('Frame flags', protect ? 'protected' : 0, [protect ? 0x40 : 0], protect ? 'The body is encrypted, because management frame protection is on.' : 'None are set. Management frames cross the air in the clear unless management frame protection is on.');
    p.f('Duration', `${dur} µs`, le16(dur), 'How long the air stays reserved after this frame.');
    p.f('Receiver', to, W.mac(to), to === 'ff:ff:ff:ff:ff:ff' ? 'Broadcast: every radio on the channel reads it, and nobody acknowledges it.' : 'The station that must acknowledge.');
    p.f('Transmitter', from, W.mac(from), 'The radio that sent this frame.');
    p.f('BSSID', bssid, W.mac(bssid), bssid === 'ff:ff:ff:ff:ff:ff' ? 'Any cell.' : 'The cell this frame belongs to, named by the MAC address of the AP’s radio.');
    p.f('Sequence number', seq, le16((seq & 4095) << 4), 'Lets the receiver throw away a copy after a retry.');
    body(p); fcs(p, at); return p;
  }
  /* One tagged element of a management frame. */
  const element = (p, id, name, shown, bytes, note, open = false) => { p.layer(name, shown, open); p.f('Element ID', id, [id], `Says that this is the ${name} element.`); p.f('Length', bytes.length, [bytes.length], 'Bytes that follow. A device skips an element that it doesn’t know.'); if (bytes.length) p.f(name, shown, bytes, note); };
  const ssid = (p, s) => element(p, 0, 'SSID', s || 'any network', [...new TextEncoder().encode(s)], 'The name of the network. Several APs can announce the same one, and that is what lets a client roam.', true);
  /* list: [{mbps, basic}] */
  const rates = (p, list) => element(p, 1, 'Supported rates', list.map(r => r.mbps + (r.basic ? ' (required)' : '')).join(', '), list.map(r => r.mbps * 2 | (r.basic ? 128 : 0)), 'In Mb/s. A client that can’t do a required rate may not join. Beacons go out at the lowest required rate.');
  const AKM = { 1: '802.1X', 2: 'PSK', 3: '802.1X with fast transition', 4: 'PSK with fast transition', 5: '802.1X with SHA-256', 6: 'PSK with SHA-256', 8: 'SAE', 9: 'SAE with fast transition' };
  /* What the network demands. akm: list of numbers from AKM. mfp: 'no' | 'capable' | 'required'. pmkids: 16-byte arrays. */
  function rsn(p, { akm = [2], mfp = 'no', pmkids = [] } = {}) {
    const suite = n => [0, 0x0f, 0xac, n], len = 20 + 4 * (akm.length - 1) + (pmkids.length ? 2 + 16 * pmkids.length : 0), caps = { no: 0, capable: 0x80, required: 0xc0 }[mfp];
    p.layer('RSN', `CCMP, ${akm.map(a => AKM[a]).join(' or ')}`, true);
    p.f('Element ID', 48, [48], 'RSN means Robust Security Network, the standard’s name for WPA2 and WPA3.'); p.f('Length', len, [len], 'Bytes that follow.'); p.f('RSN version', 1, le16(1), 'There is only one.');
    p.f('Group cipher', 'CCMP', suite(4), 'Encrypts broadcasts and multicasts. All clients of the cell share this key.');
    p.f('Pairwise cipher count', 1, le16(1), 'How many ciphers are offered for frames to a single client.'); p.f('Pairwise cipher', 'CCMP', suite(4), 'AES in CCM mode, with a key that only this client and the AP have.');
    p.f('AKM count', akm.length, le16(akm.length), 'AKM means authentication and key management.'); for (const a of akm) p.f('AKM suite', AKM[a], suite(a), 'How a client proves itself and where the keys come from. PSK is WPA2-Personal, SAE is WPA3-Personal, and 802.1X is Enterprise.');
    p.f('RSN capabilities', `management frame protection ${mfp === 'no' ? 'off' : mfp}`, le16(caps), 'Management frame protection signs or encrypts frames such as deauthentication, so a stranger can’t forge them. WPA3 requires it.');
    if (pmkids.length) { p.f('PMKID count', pmkids.length, le16(pmkids.length), 'How many keys the client offers to reuse.'); for (const k of pmkids) p.f('PMKID', W.hex((k[0] << 8) | k[1], 4) + '…', k, 'The name of a key that both sides may still have. If the AP knows it, the client skips the full login.'); }
  }
  /* A data frame whose body is readable: before the keys exist, or in an open network. h adds {down, client, bssid, peer}. peer is the third address. type is the EtherType. */
  function open(h, type, name, body) {
    const p = new W.Packet(), { ch, signal, rate = { mbps: 6 }, down, client, bssid, peer = bssid, seq = 1, dur = 48, retry } = h;
    radiotap(p, { ch, signal, rate });
    p.layer('802.11 QoS data', down ? `${bssid} → ${client}` : `${client} → ${bssid}`); const at = p.bytes.length;
    p.f('Frame type', 'data, QoS data', [0x88], 'Version 0, type 2, subtype 8.');
    p.f('Frame flags', `${down ? 'from' : 'to'} the AP${retry ? ', retry' : ''}`, [(down ? 2 : 1) | (retry ? 8 : 0)], 'The protected bit is 0: this body isn’t encrypted.');
    p.f('Duration', `${dur} µs`, le16(dur), 'How long the air stays reserved after this frame.');
    p.f('Receiver', down ? client : bssid, W.mac(down ? client : bssid), 'The station that must acknowledge.');
    p.f('Transmitter', down ? bssid : client, W.mac(down ? bssid : client), 'The radio that sent this frame.');
    p.f(down ? 'Source' : 'Destination', peer, W.mac(peer), 'The other end of the Ethernet frame behind the AP.');
    p.f('Sequence number', seq, le16((seq & 4095) << 4), 'Lets the receiver throw away a copy after a retry.'); p.f('QoS control', 'best effort', le16(0), 'The access category.');
    p.layer('LLC and SNAP', name); p.f('LLC header', 'SNAP follows', [0xaa, 0xaa, 3], 'Wireless frames have no EtherType of their own, so these 8 bytes carry it.'); p.f('Organization', 0, [0, 0, 0], 'Zero: an ordinary EtherType follows.'); p.f('Type', `${W.hex(type, 4)}, ${name}`, W.u16(type), `The body is ${name}.`);
    body(p); fcs(p, at); return p;
  }
  /* An EAPOL-Key message, the unit of the four-way handshake. Goes into the body of open(…, 0x888e, 'EAPOL', p => key(p, …)).
     n: 1 to 4, or 'g1' and 'g2' for the group key. nonce 32 bytes, mic 16 bytes, data the key data. ver: key descriptor version, 2 for WPA2 PSK, 0 for SAE. */
  function key(p, { n, replay = 1, nonce = Array(32).fill(0), mic = Array(16).fill(0), data = [], dataText, ver = 2, rsc = 0 }) {
    const info = { 1: 0x88, 2: 0x108, 3: 0x13c8, 4: 0x308, g1: 0x1380, g2: 0x300 }[n] | ver, len = 95 + data.length, bits = [[8, 'pairwise'], [0x40, 'install'], [0x80, 'ACK'], [0x100, 'MIC'], [0x200, 'secure'], [0x1000, 'encrypted data']].filter(([b]) => info & b).map(x => x[1]);
    const u64 = v => [0, 0, 0, 0, ...W.u32(v)], brief = b => (b.some(x => x) ? b.slice(0, 4).map(x => x.toString(16).padStart(2, '0')).join('') + '…' : 'empty');
    p.layer('EAPOL-Key', typeof n === 'number' ? `message ${n} of 4` : `group key, message ${n[1]} of 2`, true);
    p.f('Version', 2, [2], '802.1X-2004.'); p.f('Packet type', '3, Key', [3], 'Carries key material and not a login.'); p.f('Length', len, W.u16(len), 'Bytes that follow.');
    p.f('Descriptor type', '2, RSN', [2], 'The format that WPA2 and WPA3 use.'); p.f('Key information', bits.join(', '), W.u16(info), 'These bits tell the four messages apart. ACK comes from the AP and asks for an answer. Install tells the client to start using the key.');
    p.f('Key length', n === 1 || n === 3 ? 16 : 0, W.u16(n === 1 || n === 3 ? 16 : 0), 'Bytes in the CCMP key.'); p.f('Replay counter', replay, u64(replay), 'The answer repeats the number of the question. An old message has an old number and is dropped.');
    p.f('Nonce', brief(nonce), nonce, 'A random number used once. Both sides mix both nonces into the key, so every session gets a fresh one.'); p.f('Key IV', 'not used', Array(16).fill(0), 'Left over from older ciphers.');
    p.f('Receive sequence counter', rsc, [rsc & 255, rsc >> 8, 0, 0, 0, 0, 0, 0], 'Where the packet numbers of the group key stand now.'); p.f('Reserved', 0, Array(8).fill(0), 'Not used.');
    p.f('Integrity code', brief(mic), mic, mic.some(x => x) ? 'Computed with a key that only somebody with the right master key can derive. This is the proof.' : 'Empty, because the client can’t compute it yet.');
    p.f('Key data length', data.length, W.u16(data.length), 'Bytes of key data.'); if (data.length) p.f('Key data', dataText || `${data.length} bytes`, data, info & 0x1000 ? 'Encrypted. It holds the group key.' : 'Repeats what was said earlier, so that a change on the way would show.');
    return p.look('Key information');
  }
  const api = { mgmt, element, ssid, rates, rsn, AKM, open, key, fcs, KIND, data, ack, radiotap, crc, le16, le32 };
  if (node) module.exports = api; else root.RadioPackets = api;
})(typeof self !== 'undefined' ? self : this);
