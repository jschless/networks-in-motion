/* One frame on an idle channel, taken apart: how much of its airtime is waiting, preamble, headers, data and acknowledgment. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, R = node ? require('./radio.js') : root.Radio;
  /* pre: preamble. bits: data bits per symbol. sym: symbol length. 802.11ac at 20 MHz uses the long guard interval, at 80 MHz the short one. */
  const RATES = {
    6.5: { mbps: 6.5, pre: 40, bits: 26, sym: 4, what: '802.11ac, 20 MHz, one stream, lowest rate' },
    78: { mbps: 78, pre: 40, bits: 312, sym: 4, what: '802.11ac, 20 MHz, one stream' },
    433: { mbps: 433.3, pre: 40, bits: 1560, sym: 3.6, what: '802.11ac, 80 MHz, one stream' },
    1201: { mbps: 1201, pre: 50.4, bits: 980 * 10 * 2 * 5 / 6, sym: 13.6, what: '802.11ax, 80 MHz, two streams' },
  };
  const COUNTS = [1, 4, 16, 64], MAX = 5484, BACKOFF = 7.5 * R.SLOT, WAIT = R.AIFS + BACKOFF, HEAD = R.MPDU - 1500;
  /* On the air each packet gets its headers, a 4-byte delimiter and padding to a multiple of 4. */
  const unit = size => 4 * Math.ceil((size + HEAD + 4) / 4);
  const field = (r, n, size) => { const k = Math.ceil((16 + 8 * n * unit(size) + 6) / r.bits); return r.sym === 3.6 ? 4 * Math.ceil((k * 3.6) / 4 - 1e-9) : k * r.sym; };
  const ackTime = (r, n) => { const m = R.ackRate(r); return 20 + 4 * Math.ceil((16 + 8 * (n > 1 ? 32 : 14) + 6) / (4 * m)); };
  function build({ rate = '1201', want = 1, size = 1500 } = {}) {
    const r = RATES[rate]; let n = +want; while (n > 1 && r.pre + field(r, n, size) > MAX) n--;
    const all = field(r, n, size), data = (8 * n * size * r.sym) / r.bits, ack = ackTime(r, n);
    const parts = [['wait', WAIT], ['pre', r.pre], ['head', all - data], ['data', data], ['ack', R.SIFS + ack]].map(([id, len]) => ({ id, len })); let t = 0; for (const p of parts) { p.a = t; t += p.len; p.b = t; }
    return { r, n, want: +want, size, parts, T: t, ack, get: (8 * n * size) / t, share: data / t, busy: 1 - (WAIT + R.SIFS) / t };
  }
  const NAME = { wait: 'Waiting', pre: 'Preamble', head: 'Headers', data: 'Data', ack: 'Gap and acknowledgment' }, us = n => `${n < 9.95 ? Math.round(n * 10) / 10 : Math.round(n).toLocaleString('en-US')} µs`, mb = n => (n < 9.95 ? Math.round(n * 10) / 10 : Math.round(n)), pc = n => (n < 0.095 ? Math.round(n * 1000) / 10 : Math.round(n * 100)) + '%';
  const rate = m => m.r.mbps.toLocaleString('en-US') + ' Mb/s';
  function say(m, id) {
    const p = m.parts.find(x => x.id === id), many = m.n > 1;
    if (id === 'wait') return `AP1 may not send at once. It waits ${R.AIFS} µs and then counts down, on average for ${BACKOFF} µs. Every frame costs this silence, at any data rate.`;
    if (id === 'pre') return `The preamble takes ${us(p.len)}. The receiver needs it to tune in. Its first part uses the oldest format, so that every radio on the channel can read how long the frame is.`;
    if (id === 'head') return `${many ? `Each of the ${m.n} packets carries` : 'The packet carries'} about 60 bytes of addresses, encryption fields, checksum and padding. With the unused end of the last symbol, that is ${us(p.len)}${many ? ' in all' : ''}.`;
    if (id === 'data') return `${many ? `${m.n} packets` : 'One packet'} of ${m.size.toLocaleString('en-US')} bytes ${many ? 'take' : 'takes'} ${us(p.len)} at ${rate(m)}. Only this part counts as throughput.`;
    if (id === 'ack') return `After a gap of ${R.SIFS} µs the client confirms ${many ? 'all packets with one block acknowledgment' : 'the packet'}. It is short, but it goes at ${R.ackRate(m.r)} Mb/s, so it takes ${us(m.ack)}.`;
    return `${us(m.T)} in all for ${(m.n * m.size).toLocaleString('en-US')} bytes. That makes ${mb(m.get)} Mb/s on a ${rate(m)} link, and data uses ${pc(m.share)} of the time. ` + (m.n < m.want ? `Only ${m.n} packets fit, because no frame may last longer than 5.484 ms.` : m.n === 1 ? 'More packets in one frame would share the same wait and preamble.' : m.share > 0.7 ? 'The fixed costs are now spread over many packets.' : 'The fixed costs still weigh a lot.');
  }
  const api = { RATES, COUNTS, MAX, WAIT, NAME, build, say, us, mb, pc, rate, field, unit };
  if (node) module.exports = api; else root.AirtimeBudget = api;
})(typeof self !== 'undefined' ? self : this);
