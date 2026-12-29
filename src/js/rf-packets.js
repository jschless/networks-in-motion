/* The beacon as a radio engineer reads it: signal and noise in front, then channel, width and power. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, P = node ? require('./radio-packets.js') : root.RadioPackets, W = node ? require('./wire.js') : root.Wire;
  const { le16, element } = P, s8 = n => [n & 255], ALL = 'ff:ff:ff:ff:ff:ff';
  const MAC = { AP1: '02:00:00:00:a1:', AP2: '02:00:00:00:a2:', AP3: '02:00:00:00:a3:', AP4: '02:00:00:00:a4:', AP5: '02:00:00:00:a5:', AP6: '02:00:00:00:a6:' }, bssid = (ap, band) => MAC[ap] + { 2.4: '24', 5: '50', 6: '60' }[band];
  const named = (p, name, f) => { for (const l of p.layers) if (l.name === name) return l.fields.find(x => x.n === f); };
  /* The shared radiotap header knows neither 6 GHz nor another noise level, so correct what it wrote. */
  function tune(p, { band, ch, noise }) {
    if (noise !== undefined) p.patch(named(p, 'Radiotap', 'Noise'), `${noise} dBm`, s8(noise));
    if (+band === 6) { const mhz = 5950 + 5 * ch, a = named(p, 'Radiotap', 'Channel frequency'); p.patch(a, `${mhz} MHz`, le16(mhz)); p.patch(named(p, 'Radiotap', 'Channel flags'), 'OFDM', le16(0x40)); }
    return p;
  }
  const RATES = [{ mbps: 12, basic: true }, { mbps: 18 }, { mbps: 24, basic: true }, { mbps: 36 }, { mbps: 48 }, { mbps: 54 }];
  /* Multi-byte elements get one field for each part. */
  const open = (p, id, name, sum, len, note) => { p.layer(name, sum, true); p.f('Element ID', id, [id], note); p.f('Length', len, [len], 'Bytes that follow. A device skips an element that it doesn’t know.'); };
  function beacon({ ap, band, chan, power, signal, noise, seq = 1, ts = 0 }) {
    const B = +band, me = bssid(ap, B), six = B === 6, width = chan.width, center = chan.lo + (width / 5 - 4) / 2;
    const p = P.mgmt({ ch: chan.ch, signal, mbps: 12, to: ALL, from: me, bssid: me, seq }, 8, p => {
      p.layer('Beacon', 'every 102.4 ms');
      p.f('Timestamp', `${ts} µs`, [...W.u32(ts)].reverse().concat([0, 0, 0, 0]), 'The clock of this cell. Every client follows it, for example to wake up at the right moment.');
      p.f('Beacon interval', '100 units of 1,024 µs', le16(100), 'About ten beacons a second, for each network name. Every one costs airtime, and it goes out at a slow rate.');
      p.f('Capabilities', B === 5 ? 'infrastructure, protected, spectrum management' : 'infrastructure, protected', le16(B === 5 ? 0x111 : 0x11), B === 5 ? 'Spectrum management means that this AP follows the radar rules and may announce a channel change.' : 'An AP sends this, and the network is encrypted.');
      P.ssid(p, 'Office'); P.rates(p, RATES);
      if (B === 2.4) element(p, 3, 'DS parameter', `channel ${chan.ch}`, [chan.ch], 'The channel the AP is really on. In 2.4 GHz a radio often hears a beacon from a neighboring channel, so the frame has to name its own.', true);
      if (!six) {
        const t = B === 5 ? [[36, 4, 23], [52, 4, 23], [100, 12, 24], [149, 5, 30]] : [[1, 11, 30]], body = 3 + 3 * t.length, pad = body % 2;
        open(p, 7, 'Country', 'US', body + pad, 'The rules of the country: which channels exist and how much power is allowed.');
        p.f('Country code', 'US, indoors and outdoors', [0x55, 0x53, 0x20], 'A client may use only what this country allows. A wrong code on an AP hides channels from clients.');
        for (const [a, n, m] of t) p.f(`Channels from ${a}`, `${n} channels, up to ${m} dBm`, [a, n, m], 'First channel, how many, and the most power that a client may use there.');
        if (pad) p.f('Padding', 0, [0], 'Makes the length even.');
      }
      if (B === 5) element(p, 32, 'Power constraint', '0 dB', [0], 'How far below the country limit clients must stay.');
      open(p, 35, 'TPC report', `sent at ${power} dBm`, 2, 'TPC means transmit power control.');
      p.f('Transmit power', `${power} dBm`, s8(power), `The AP says how loud it sends. This one arrived at ${String(signal).replace('-', '−')} dBm, so the path cost ${power - signal} dB, antennas included. The client can now work out how well the AP would hear it.`);
      p.f('Link margin', 0, [0], 'Not used in a beacon.');
      P.rsn(p, { akm: [8], mfp: 'required' });
      if (six) {
        open(p, 195, 'Transmit power envelope', '−1 dBm per MHz', 2, 'Replaces the simple power limit for wide channels.');
        p.f('Power information', 'power density, one value', [1 << 3], 'The next byte limits the power per megahertz and not the total.');
        p.f('Client power density', '−1 dBm per MHz', s8(-2), 'In steps of half a dB. This is the US limit for clients of an indoor AP, 6 dB below the AP itself. Twice the width may carry twice the power, which cancels the extra noise.');
        const code = { 20: 0, 40: 1, 80: 2, 160: 3 }[width];
        open(p, 255, 'HE operation', `primary channel ${chan.ch}, ${width} MHz`, 12, 'An extended element. HE means high efficiency, the standard’s name for Wi-Fi 6.');
        p.f('Extended ID', 36, [36], 'HE operation.');
        p.f('HE parameters', '6 GHz information present', [0, 0, 2], 'One bit says that the 6 GHz part follows below.');
        p.f('BSS color', 1, [1], 'A small number that tells this cell from others on the same channel without reading the whole frame.');
        p.f('Basic rates', 'MCS 0 to 7, 1 stream', le16(0xfffc), 'What every client must be able to do.');
        p.f('Primary channel', chan.ch, [chan.ch], 'Beacons and probes use only this 20 MHz part. It is one of the 15 preferred scanning channels, so clients find it.');
        p.f('Control', `${width} MHz`, [code], 'The width of the whole channel.');
        p.f('Center channel', center, [center], 'The middle of the whole channel.');
        p.f('Second center', 0, [0], 'Only used for 160 MHz.');
        p.f('Minimum rate', '6 Mb/s', [6], 'The slowest rate that clients may use here.');
      } else {
        const up = width > 20 ? ((chan.ch - 36 - (chan.ch >= 149 ? 1 : 0)) % 8 === 0 ? 1 : 3) : 0;
        open(p, 61, 'HT operation', `primary channel ${chan.ch}`, 22, 'HT means high throughput, the standard’s name for Wi-Fi 4.');
        p.f('Primary channel', chan.ch, [chan.ch], 'Beacons and old clients use only this 20 MHz part. Two APs on one wide channel should also share the primary part, so that they can read each other.');
        p.f('Second 20 MHz', { 0: 'none', 1: 'above', 3: 'below' }[up], [up | (up ? 4 : 0)], 'Where the other half of a 40 MHz channel lies.');
        p.f('Protection', 'none needed', [0, 0, 0, 0], 'Whether older clients are around that can’t read newer frames.');
        p.f('Basic MCS set', 'none', Array(16).fill(0), 'Rates that every Wi-Fi 4 client would have to support.');
        if (width > 40) {
          open(p, 192, 'VHT operation', `${width} MHz, center ${center}`, 5, 'VHT means very high throughput, the standard’s name for Wi-Fi 5.');
          p.f('Width', '80 MHz', [1], 'Zero would mean 20 or 40 MHz.'); p.f('Center channel', center, [center], 'The middle of the 80 MHz.'); p.f('Second center', 0, [0], 'Only used for 160 MHz.'); p.f('Basic MCS set', 'MCS 0 to 7, 1 stream', le16(0xfffc), 'What every client must be able to do.');
        }
        open(p, 201, 'Reduced neighbor report', '6 GHz on channel 37', 17, 'Tells a client where else this AP can be found. This is the usual way to find a 6 GHz network: listen in 2.4 or 5 GHz first.');
        p.f('Entry header', '1 neighbor, 13 bytes', [0, 13], 'How many radios follow and how long each entry is.');
        p.f('Operating class', '133, 80 MHz in 6 GHz', [133], 'Names the band and the width.');
        p.f('Neighbor channel', 37, [37], 'The primary channel of the 6 GHz radio.');
        p.f('Beacon offset', 'unknown', [255], 'How long until that radio sends its next beacon.');
        p.f('Neighbor BSSID', bssid(ap, 6), W.mac(bssid(ap, 6)), 'The 6 GHz radio in the same box.');
        p.f('Short SSID', W.hex(P.crc([...'Office'].map(c => c.charCodeAt(0))), 8), P.le32(P.crc([...'Office'].map(c => c.charCodeAt(0)))), 'A checksum of the network name. It says that the network is the same one.');
        p.f('Neighbor flags', 'same SSID, same AP', [0x42], 'The other radio is in the same housing, so its signal will be similar.');
        p.f('Neighbor power density', '−1 dBm per MHz', s8(-2), 'The client power limit there, in steps of half a dB.');
      }
    });
    return tune(p, { band, ch: chan.ch, noise }).look('Signal');
  }
  /* A phone asking who is there. It goes the other way, so the AP measures it. */
  function probe({ band, ch, signal, noise }) {
    const p = P.mgmt({ ch, signal, mbps: 6, to: ALL, from: '02:00:00:00:0b:0b', bssid: ALL, seq: 7 }, 4, p => { P.ssid(p, ''); P.rates(p, [6, 9, 12, 18, 24, 36, 48, 54].map(mbps => ({ mbps }))); });
    return tune(p, { band, ch, noise }).look('Signal');
  }
  const api = { beacon, probe, bssid };
  if (node) module.exports = api; else root.RfPackets = api;
})(typeof self !== 'undefined' ? self : this);
