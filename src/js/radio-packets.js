/* 802.11 frames as a capture card writes them: a radiotap header, then the frame. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, R = node ? require('./radio.js') : root.Radio;
  const le16 = n => [n & 255, (n >> 8) & 255], le32 = n => [...le16(n & 65535), ...le16(n >>> 16)], s8 = n => [n & 255];
  const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };

  /* rate: {mbps, mcs, width} for an 802.11ac frame, or {mbps} for the old rates that every device reads. */
  function radiotap(p, { ch, signal, rate }) {
    const ac = rate.mcs !== undefined, len = ac ? 28 : 16;
    p.layer('Radiotap', `channel ${ch}, ${signal} dBm, ${rate.mbps} Mb/s`);
    p.f('Version', 0, [0, 0], 'Radiotap isn’t sent over the air. The capture card adds it to say how it received the frame.');
    p.f('Length', len, le16(len), 'Where the real frame starts.');
    p.f('Present', ac ? 'flags, channel, signal, noise, VHT' : 'flags, rate, channel, signal, noise', le32(ac ? 0x20006a : 0x6e), 'One bit for each field that follows.');
    p.f('Flags', 'FCS at the end', [0x10], 'The card kept the checksum at the end of the frame.');
    if (ac) p.f('Padding', 0, [0], 'Lines up the next field.');
    else p.f('Rate', `${rate.mbps} Mb/s`, [rate.mbps * 2], 'In steps of 500 kb/s. Acknowledgments use an old, slow rate, so that everybody nearby can read them.');
    p.f('Channel frequency', `${5000 + 5 * ch} MHz`, le16(5000 + 5 * ch), `The center of channel ${ch}.`);
    p.f('Channel flags', '5 GHz, OFDM', le16(0x140), 'The band and the kind of modulation.');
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
  const api = { data, ack, radiotap, crc, le16, le32 };
  if (node) module.exports = api; else root.RadioPackets = api;
})(typeof self !== 'undefined' ? self : this);
