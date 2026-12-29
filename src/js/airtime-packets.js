/* RTS, CTS, block acknowledgment and uploaded data, byte for byte. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, R = node ? require('./radio.js') : root.Radio, P = node ? require('./radio-packets.js') : root.RadioPackets;
  const { le16 } = P, MAC = { AP1: '02:00:00:00:a1:36', A: '02:00:00:00:0a:0a', B: '02:00:00:00:0b:0b' }, us = n => `${n.toLocaleString('en-US')} µs`;
  /* x is a frame from the model's log. ch and signal say how AP1's side of the capture saw it. */
  function rts(x, { ch = 36, signal, mbps }) {
    const p = new W.Packet(); P.radiotap(p, { ch, signal, rate: { mbps } });
    p.layer('802.11 RTS', `${x.from} → AP1`, true); const at = p.bytes.length;
    p.f('Frame type', 'control, request to send', [0xb4], 'Version 0, type 1, subtype 11.'); p.f('Frame flags', 0, [0], 'None are set.');
    p.f('Duration', us(x.dur), le16(x.dur), 'How long the whole exchange will take after this frame: the CTS, the data, the acknowledgment and three short gaps. Everyone who can read this stays quiet for that long.');
    p.f('Receiver', MAC.AP1, W.mac(MAC.AP1), 'The station that should answer with a CTS.'); p.f('Transmitter', MAC[x.from], W.mac(MAC[x.from]), 'Who is asking. The CTS will repeat this address.');
    P.fcs(p, at); return p.look('Duration');
  }
  function cts(x, { ch = 36, signal, mbps }) {
    const p = new W.Packet(), self = x.from === x.to; P.radiotap(p, { ch, signal, rate: { mbps } });
    p.layer('802.11 CTS', self ? `${x.from} to itself` : `AP1 → ${x.to}`, true); const at = p.bytes.length;
    p.f('Frame type', 'control, clear to send', [0xc4], 'Version 0, type 1, subtype 12.'); p.f('Frame flags', 0, [0], 'None are set.');
    p.f('Duration', us(x.dur), le16(x.dur), self ? 'How long the data and its acknowledgment will take. It works only for those who can hear the sender.' : 'The duration from the RTS, less one short gap and this CTS. A hidden client never saw the RTS, but it reads the same reservation here.');
    p.f('Receiver', MAC[x.to], W.mac(MAC[x.to]), self ? 'The sender’s own address. Nobody answers, and the data follows after a short gap.' : 'The client that may send now. There is no transmitter address, in this frame or in an acknowledgment.');
    P.fcs(p, at); return p.look('Duration');
  }
  /* got: the sequence numbers that arrived. The bitmap starts at the first one that was sent. */
  function blockAck(x, { ch = 36, signal }) {
    const p = new W.Packet(), mbps = R.ackRate(x.rate), first = x.seqs[0], map = Array(8).fill(0); for (const s of x.got) { const i = s - first; if (i >= 0 && i < 64) map[i >> 3] |= 1 << (i & 7); }
    P.radiotap(p, { ch, signal, rate: { mbps } });
    p.layer('802.11 block acknowledgment', `AP1 → ${x.to}`, true); const at = p.bytes.length;
    p.f('Frame type', 'control, block acknowledgment', [0x94], 'Version 0, type 1, subtype 9.'); p.f('Frame flags', 0, [0], 'None are set.');
    p.f('Duration', '0 µs', le16(0), 'Nothing follows, so the reservation ends here.'); p.f('Receiver', MAC[x.to], W.mac(MAC[x.to]), 'The client that sent the packets.'); p.f('Transmitter', MAC.AP1, W.mac(MAC.AP1), 'The AP that received them.');
    p.f('Control', 'compressed bitmap, best effort', le16(0x0004), 'One bit for each packet, for traffic identifier 0.');
    p.f('Starting sequence', first, le16((first & 4095) << 4), 'The packet that the first bit stands for.');
    p.f('Bitmap', `${x.got.length} of ${x.seqs.length} arrived`, map, 'A 1 means that this packet arrived. The sender repeats only the packets that are missing, and that is what makes long aggregates safe to use.');
    P.fcs(p, at); return p.look('Bitmap');
  }
  /* The first packet of an uploaded frame. The capture keeps only its start. */
  function up(x, { ch = 36, signal }) {
    const p = new W.Packet(), from = MAC[x.from], seq = x.seqs[0], n = x.seqs.length, dst = '02:00:00:00:00:01'; P.radiotap(p, { ch, signal, rate: x.rate });
    p.layer('802.11 QoS data', `${x.from} → AP1${n > 1 ? `, first of ${n} packets` : ''}${x.retry ? ', retry' : ''}`, true);
    p.f('Frame type', 'data, QoS data', [0x88], 'Version 0, type 2, subtype 8.');
    p.f('Frame flags', `to the AP, protected${x.retry ? ', retry' : ''}`, [0x41 | (x.retry ? 8 : 0)], x.retry ? 'The retry bit says that this packet was sent before and nobody acknowledged it. Many retries at a good signal are the mark of a hidden client.' : 'From a client to the AP, with an encrypted body. The retry bit is 0: this is the first attempt.');
    p.f('Duration', us(x.dur), le16(x.dur), 'Covers one short gap and the acknowledgment. A client that can’t hear this frame can’t read this either.');
    p.f('Receiver', MAC.AP1, W.mac(MAC.AP1), 'The radio of the AP.'); p.f('Transmitter', from, W.mac(from), 'The client.'); p.f('Destination', dst, W.mac(dst), 'Where the AP should send the packet on the wired side.');
    p.f('Sequence number', seq, le16((seq & 4095) << 4), 'The same on a retry, so the receiver can throw away a copy.'); p.f('QoS control', 'best effort', le16(0), 'The access category.');
    p.layer('CCMP', 'encrypted'); p.f('Packet number', seq, [seq & 255, (seq >> 8) & 255, 0, 0x20, 0, 0, 0, 0], 'Counts up with every packet, so an old one can’t be replayed.');
    let s = seq * 31 + from.charCodeAt(13); p.f('Encrypted data', `16 of ${R.MPDU - 34} bytes`, Array.from({ length: 16 }, () => (s = (s * 1103515245 + 12345) % 2147483648, (s >> 12) & 255)), `This part of the frame has ${R.MPDU} bytes, but the capture kept only the start. The bytes shown are invented.`);
    p.wire = p.bytes.length + R.MPDU - 50; return p.look('Duration');
  }
  const make = (x, o) => (x.kind === 'rts' ? rts(x, o) : x.kind === 'cts' ? cts(x, o) : x.kind === 'data' ? up(x, o) : x.seqs.length > 1 ? blockAck(x, o) : P.ack({ ch: 36, signal: o.signal, rate: x.rate, to: MAC[x.to] }));
  const api = { make, MAC };
  if (node) module.exports = api; else root.AirtimePackets = api;
})(typeof self !== 'undefined' ? self : this);
