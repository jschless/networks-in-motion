/* Turns events of the lossless Ethernet figures into packets: RoCEv2, TCP with selective acknowledgments, and PFC pause frames. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, L = node ? require('./lossless.js') : root.Lossless;
  const mac = n => `02:00:00:00:00:${n}`, fill = (seed, n) => { let x = (seed * 2654435761 + 1) >>> 0; return Array.from({ length: n }, () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x >>> 24; }); };
  const le32 = n => W.u32(n).reverse();
  /* CRC-32 as Ethernet has it. The result goes on the wire with its lowest byte first. */
  const crc32 = b => { let c = 0xffffffff; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  /* The invariant CRC skips what routers may change: it sees ones in those places, and eight bytes of ones in front. */
  const icrc = b => { const x = b.slice(14); for (const i of [1, 8, 10, 11, 26, 27, 32]) x[i] = 255; return crc32([...Array(8).fill(255), ...x]); };
  const KEEP = 24, CE = { 0: '00, no ECN', 1: '01, ECN possible', 2: '10, ECN possible', 3: '11, congestion seen' };
  const OP = { 4: 'SEND only', 6: 'RDMA WRITE first', 7: 'RDMA WRITE middle', 8: 'RDMA WRITE last', 17: 'acknowledge', 129: 'congestion notification' };

  /* h: addresses. o: { op, psn, qp, ack, becn, dscp, ecn, sport } */
  function roce(h, o, body = () => {}) {
    const name = { 26: 'AF31', 34: 'AF41', 48: 'CS6', 0: 'default' }[o.dscp], tos = o.dscp * 4 + o.ecn;
    const p = W.udp({ ttl: 64, ...h, tos, tosName: name }, { sport: o.sport, dport: 4791, name: 'RoCEv2' }, p => {
      p.layer('InfiniBand base transport header', `${OP[o.op]}, PSN ${o.psn}`, true);
      p.f('Opcode', `${o.op}, ${OP[o.op]}`, [o.op], { 6: 'The first packet of a write. It names the place in the receiver’s memory.', 7: 'A packet from the middle. It carries no address, only its number. So it is useless to the receiver if an earlier one is missing.', 8: 'The last packet of the write.', 17: 'An answer from the receiver. The next header says whether it is good news.', 129: 'A congestion notification packet, CNP. The receiver sends it to the sender of a marked frame, and the sender slows down.', 4: 'A message in a single packet.' }[o.op]);
      p.f('Flags and version', '0', [0], 'Solicited event, migration state, padding and header version.');
      p.f('Partition key', '0xffff', [255, 255], 'The default partition. Both ends must agree.');
      p.f('FECN and BECN', o.becn ? 'BECN set' : '0', [o.becn ? 0x40 : 0], o.becn ? 'Backward notification: congestion on the way from you to me. Slow down.' : 'RoCEv2 marks congestion in the IP header. BECN is set only in a CNP.');
      p.f('Destination queue pair', W.hex(o.qp, 6), W.u24(o.qp), 'Like a port number, but for one connection of the network card.');
      p.f('Acknowledge request', o.ack ? 'yes' : 'no', [o.ack ? 0x80 : 0], 'Asks for an acknowledgment. Usually only the last packet of a message does.');
      p.f('Packet sequence number', o.psn, W.u24(o.psn), 'Counts packets, where TCP counts bytes. The receiver accepts only the next number.');
      body(p);
      p.layer('Invariant CRC', '4 bytes'); p.f('ICRC', '', [0, 0, 0, 0], 'Protects everything that no router changes, from end to end. The TTL, the DSCP and the ECN bits are left out, so that they may change on the way.');
    });
    const f = p.layers.find(l => l.name === 'Invariant CRC').fields[0], U = p.layers.find(l => l.name === 'UDP').fields.find(x => x.n === 'Checksum');
    p.patch(U, '0, not used', [0, 0]); U.note = 'RoCEv2 cards normally leave it at zero. The invariant CRC at the end is stronger.';
    const c = icrc(p.bytes.slice(0, -4)); p.patch(f, W.hex(c, 8), le32(c));
    const I = p.layers.find(l => l.name === 'IPv4'), d = I.fields.find(x => x.n === 'DSCP and ECN'); I.open = true; d.v = `DSCP ${o.dscp}, ECN ${CE[o.ecn]}`;
    d.note = o.ecn === 3 ? 'Six bits of DSCP, two of ECN. A switch has set both ECN bits, because its queue was long. The frame itself goes through.' : o.ecn ? 'Six bits of DSCP, two of ECN. The DSCP selects the lossless class, by agreement and not by any standard. The ECN bits tell switches that the two ends understand marks.' : 'Notifications get their own class, often DSCP 48, so that they don’t stand in the jam that they report.';
    return p;
  }
  const payload = (p, seed, n) => p.f('Data', `${n} bytes`, fill(seed, n), 'The contents, invented here.');
  const reth = (p, len) => { p.layer('RDMA extended header', `${len} bytes to memory`, true); p.f('Virtual address', '0x00007f0000100000', [0, 0, 0x7f, 0, 0, 0x10, 0, 0], 'Where to put the data in the receiver’s memory. Its processor isn’t asked.'); p.f('Remote key', '0x00001a2b', W.u32(0x1a2b), 'Proves that the sender was given access to this memory.'); p.f('Length', len, W.u32(len), 'For the whole message, not for this packet.'); };
  const aeth = (p, nak, msn) => { p.layer('Acknowledge extended header', nak ? 'NAK, sequence error' : 'ACK', true); p.f('Syndrome', nak ? '0x60, NAK, PSN sequence error' : '0x1f, ACK', [nak ? 0x60 : 0x1f], nak ? 'The packet with the number above was expected, and a later one came. Everything since then has been thrown away.' : 'All packets up to the number above have arrived.'); p.f('Message number', msn, W.u24(msn), 'How many messages the receiver has completed.'); };

  /* ---- Figure 1: A and B ---- */
  const AB = { smac: mac('0a'), dmac: mac('0b'), src: '10.0.50.10', dst: '10.0.50.20' }, BA = { smac: mac('0b'), dmac: mac('0a'), src: '10.0.50.20', dst: '10.0.50.10' };
  const PSN = n => L.FIRST + n - 1, SEQ = n => L.TSEQ + (n - 1) * L.SIZE;
  function one(e) {
    const k = e.pkt, n = k.n;
    if (k.kind === 'write') return roce(AB, { op: n === 1 ? 6 : n === L.COUNT ? 8 : 7, psn: PSN(n), qp: 0x1201, ack: n === L.COUNT, dscp: 26, ecn: 2, sport: 52001 }, p => { if (n === 1) reth(p, L.COUNT * L.SIZE); p.layer('Data', `${L.SIZE} bytes`); payload(p, n, L.SIZE); }).look('Packet sequence number');
    if (k.kind === 'ack' || k.kind === 'nak') return roce(BA, { op: 17, psn: PSN(n), qp: 0x0a01, dscp: 26, ecn: 2, sport: 52002 }, p => aeth(p, k.kind === 'nak', k.kind === 'nak' ? 0 : 1)).look('Syndrome');
    if (k.kind === 'seg') return W.tcp(AB, { sport: 50200, dport: 4420, name: 'NVMe over TCP', seq: SEQ(n), ack: 9001, flags: n === L.COUNT ? ['PSH', 'ACK'] : ['ACK'] }, p => {
      let left = L.SIZE;
      if (n === 1) { const total = L.COUNT * L.SIZE; left -= 24; p.layer('NVMe/TCP', 'data from host to controller', true); p.f('PDU type', '6, H2CData', [6], 'Data for a write, from the host to the storage.'); p.f('Flags', 'last', [4], 'The last piece of data for this request.'); p.f('Header length', 24, [24], 'Fixed for this type.'); p.f('Data offset', 24, [24], 'The data starts right after the header.'); p.f('PDU length', total, le32(total), 'The whole unit, spread over six TCP segments.');
        p.f('Command ID', 7, [7, 0], 'Which command this data belongs to.'); p.f('Transfer tag', 1, [1, 0], 'Chosen by the storage when it asked for the data.'); p.f('Offset', 0, [0, 0, 0, 0], 'The place within the command’s data.'); p.f('Data length', total - 24, le32(total - 24), 'Bytes of data in this unit.'); p.f('Reserved', 0, [0, 0, 0, 0], 'Not used.'); }
      p.layer('Data', `${left} bytes`); payload(p, n, left);
    }).look('Sequence number');
    return tack(k).look(k.sack ? 'Option: selective acknowledgment' : 'Acknowledgment number');
  }
  /* A bare acknowledgment, with the blocks that arrived beyond the gap. */
  function tack({ n, sack }) {
    return W.frame({ ...BA, proto: 6 }, p => {
      const at = p.bytes.length, opt = sack ? [1, 1, 5, 10, ...W.u32(SEQ(sack[0])), ...W.u32(SEQ(sack[1] + 1))] : [], words = 5 + opt.length / 4;
      p.layer('TCP', 'port 4420 → 50200, ACK', true);
      p.f('Source port', '4420, NVMe over TCP', W.u16(4420), 'The storage.'); p.f('Destination port', 50200, W.u16(50200), 'The host.'); p.f('Sequence number', 9001, W.u32(9001), 'This side sends no data here, so the number stands still.');
      p.f('Acknowledgment number', SEQ(n), W.u32(SEQ(n)), sack ? 'The next byte that the receiver needs. It stays the same until the gap is filled.' : 'The next byte that the receiver needs. Everything before it has arrived.');
      p.f('Header length', `${words * 4} bytes`, [words * 16], 'In 32-bit words, in the top four bits.'); p.f('Flags', 'ACK', [16], 'The acknowledgment number is valid.'); p.f('Window', 16384, W.u16(16384), 'How many more bytes the receiver can take.');
      const ck = p.f('Checksum', '', [0, 0], 'Covers the segment and the IP addresses.'); p.f('Urgent pointer', 0, [0, 0], 'Not used.');
      if (sack) { p.f('Padding', '2 bytes', opt.slice(0, 2), 'Keeps the next option aligned.'); p.f('Option: selective acknowledgment', `has ${SEQ(sack[0])} to ${SEQ(sack[1] + 1) - 1}`, opt.slice(2), 'These bytes have arrived although something before them is missing. So the sender repeats only the gap.'); }
      const n2 = p.bytes.length - at, c = W.sum16([...W.ip(BA.src), ...W.ip(BA.dst), 0, 6, ...W.u16(n2), ...p.bytes.slice(at)]); p.patch(ck, W.hex(c, 4), W.u16(c));
    });
  }

  /* ---- PFC ---- */
  function pfc({ smac, prio = 3, on = true, gbps = 100 }) {
    const p = new W.Packet(), us = L.quantaUs(65535, gbps);
    W.ether(p, { smac, dmac: '01:80:c2:00:00:01' }, 0x8808, 'MAC control');
    const E = p.layers[0]; E.fields[0].note = 'A reserved group address that no switch forwards. A pause is always between two neighbors on one link.'; E.fields[1].note = 'The port that wants silence, not the sender of the traffic.'; E.sum = `${smac} → 01:80:c2:00:00:01`;
    p.layer('Priority flow control', on ? `pause priority ${prio}` : `resume priority ${prio}`, true);
    p.f('Opcode', '0x0101, per priority', [1, 1], 'The older pause frame has 0x0001 and stops the whole link.');
    p.f('Priorities in this frame', `priority ${prio}`, W.u16(1 << prio), 'One bit for each of eight priorities. Only those marked here change.');
    for (let i = 0; i < 8; i++) { const v = i === prio && on ? 65535 : 0; p.f(`Time, priority ${i}`, i === prio ? (on ? `65,535 quanta` : '0, resume') : 'not used', W.u16(v), i !== prio ? 'Ignored, because its bit above isn’t set.' : on ? `How long to stay silent, in units of 512 bit times. At ${gbps} Gb/s this is ${Math.round(us)} µs. The switch repeats the frame before the time runs out, or sends 0 when it has room again.` : 'Zero means go on at once.'); }
    return W.pad(p).look(`Time, priority ${prio}`);
  }

  /* ---- Figure 2 ---- */
  const HOST = i => ({ smac: mac('1' + (i + 1)), src: `10.0.60.${11 + i}` }), H = { mac: mac('1f'), ip: '10.0.60.50' }, PORT = i => mac('2' + (i + 1));
  const big = (i, n, ce, h) => { const g = n % L.BURST, op = g === 0 ? 6 : g === L.BURST - 1 ? 8 : 7; return roce(h || { ...HOST(i), dmac: H.mac, dst: H.ip }, { op, psn: L.FIRST + n, qp: 0x1300 + i, ack: op === 8, dscp: 26, ecn: ce ? 3 : 2, sport: 52100 + i }, p => { if (op === 6) reth(p, L.BURST * L.MTU); p.layer('Data', `${L.MTU} bytes`); payload(p, n + i * 977, L.MTU); }).look(ce ? 'DSCP and ECN' : 'Packet sequence number'); };
  /* The page shows the start of a large frame. */
  const cut = p => { const D = p.layers.find(l => l.name === 'Data'), f = D && D.fields[0]; if (!f || f.l <= KEEP) return p; p.layers = p.layers.slice(0, p.layers.indexOf(D) + 1); p.bytes = p.bytes.slice(0, f.o + KEEP); f.l = KEEP; f.note += ` Only the first ${KEEP} are shown. Four bytes of invariant CRC end the frame.`; return p; };
  const notify = (i, psn = 0) => roce({ smac: H.mac, dmac: HOST(i).smac, src: H.ip, dst: HOST(i).src }, { op: 129, psn, qp: 0x0b00 + i, becn: true, dscp: 48, ecn: 0, sport: 52200 + i }, p => { p.layer('Reserved', '16 bytes'); p.f('Reserved', '16 bytes of zero', Array(16).fill(0), 'A CNP says only one thing, so there is nothing to put here.'); }).look('Opcode');
  const nak = (i, n) => roce({ smac: H.mac, dmac: HOST(i).smac, src: H.ip, dst: HOST(i).src }, { op: 17, psn: L.FIRST + n, qp: 0x0b00 + i, dscp: 26, ecn: 2, sport: 52200 + i }, p => aeth(p, true, 0)).look('Syndrome');
  const event = e => (e.kind === 'pause' || e.kind === 'resume' ? pfc({ smac: PORT(e.i), on: e.kind === 'pause' }) : e.kind === 'cnp' ? notify(e.i) : e.kind === 'nak' ? nak(e.i, e.n) : big(e.i, e.n, e.ce));

  /* ---- Figure 3 ---- */
  const NODE = { A: '41', B: '42', C: '43', D: '44', E: '45', S1: '51', S2: '52', L1: '61', L2: '62', L3: '63', L4: '64' }, IP = { A: '10.0.71.10', E: '10.0.71.11', B: '10.0.72.10', C: '10.0.73.10', D: '10.0.74.10' };
  const pause = e => pfc({ smac: mac(NODE[e.from]), prio: e.c ? 4 : 3, on: e.kind === 'pause' });
  /* A data frame on the sender's first link. In a class of its own, E's traffic has another DSCP. */
  const flow = (a, b, own) => roce({ smac: mac(NODE[a]), dmac: mac(NODE[L.AT[a]]), src: IP[a], dst: IP[b] }, { op: 7, psn: L.FIRST + 4, qp: 0x1401, dscp: own ? 34 : 26, ecn: 2, sport: 52300 + a.charCodeAt(0) }, p => { p.layer('Data', `${L.MTU} bytes`); payload(p, a.charCodeAt(0), L.MTU); }).look('DSCP and ECN');
  const api = { one, flow, pfc, big, cut, notify, nak, event, pause, icrc, roce, NODE, IP, PSN, SEQ };
  if (node) module.exports = api; else root.LosslessPackets = api;
})(typeof self !== 'undefined' ? self : this);
