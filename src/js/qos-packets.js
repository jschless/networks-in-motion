/* Turns QoS events into packets. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, Q = node ? require('./qos.js') : root.Qos;
  const MAC = { R1: '02:00:00:00:01:01', PE: '02:00:00:00:0e:01', P: '02:00:00:00:20:0a', C: '02:00:00:00:10:0c', R1l: '02:00:00:00:01:20', R2: '02:00:00:00:02:02', PE2: '02:00:00:00:0e:02', R2l: '02:00:00:00:02:40', Q: '02:00:00:00:40:0a', S: '02:00:00:00:30:05' };
  const TOS = { EF: 184, AF31: 104, AF33: 120, default: 0 }, WHY = {
    EF: 'DSCP 46, Expedited Forwarding, in the top six bits. By convention it means voice. It gets a queue of its own only where a device was told to give it one.',
    AF31: 'DSCP 26. AF31 means class 3, drop precedence 1. The class picks the queue, and the drop precedence says who goes first when that queue fills up.',
    AF33: 'DSCP 30: still class 3, but drop precedence 3. It stays in the same queue, so nothing gets out of order, and it is dropped first.',
    default: 'DSCP 0, the default. Unmarked traffic and traffic whose mark was reset look the same.'
  };
  /* Invented payload. The page shows only the start of a long one. */
  const fill = (seed, n) => { let x = (seed * 2654435761 + 1) >>> 0; return Array.from({ length: n }, () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x >>> 24; }); };
  const KEEP = 24, last = (p, n, note) => { p.f('Data', `${n} bytes`, fill(n + p.bytes.length, n), note + (n > KEEP ? ` Only the first ${KEEP} are shown.` : '')); };
  const cut = p => { const L = p.layers[p.layers.length - 1], f = L.fields[L.fields.length - 1]; if (f.n === 'Data' && f.l > KEEP) { p.wire = p.bytes.length; p.bytes.length -= f.l - KEEP; f.l = KEEP; } return p; };
  const mark = (p, m) => { const L = p.layers.find(l => l.name === 'IPv4'), f = L.fields.find(x => x.n === 'DSCP and ECN'); L.open = true; f.note = WHY[m]; f.v = m === 'default' ? '0, default' : `${TOS[m] / 4}, ${m}`; return p; };
  const names = (h, m) => ({ ...h, tos: TOS[m], tosName: m });

  /* Voice: 20 ms of G.711, 160 bytes, in RTP. */
  const rtp = (h, m, { n, flow = 1, type = 0, size = 160 }) => cut(mark(W.udp(names(h, m), { sport: 16400 + flow * 2, dport: 16600 + flow * 2, name: 'RTP' }, p => {
    p.layer('RTP', type ? `video, packet ${n + 1}` : `voice, packet ${n + 1}`);
    p.f('Version and flags', 'version 2', [0x80], 'No padding, no extension.');
    p.f('Payload type', type ? '96, dynamic' : '0, G.711 µ-law', [type], type ? 'A number that the two ends agreed on. It says nothing about QoS.' : 'How the voice is coded. G.711 needs 64 kb/s. With all headers on Ethernet, that is 87.2 kb/s each way.');
    p.f('Sequence number', 1000 + n, W.u16(1000 + n), 'The receiver sees a loss or a new order here. There is no retransmission.');
    p.f('Timestamp', type ? n * 3000 : 160 * n, W.u32(type ? n * 3000 : 160 * n), 'When the sound was recorded. The receiver compares it with the time of arrival, and the difference from packet to packet is jitter.');
    p.f('Source', W.hex(0x51000 + flow, 8), W.u32(0x51000 + flow), 'Identifies the stream.');
    last(p, size, type ? 'Compressed video.' : 'Twenty milliseconds of sound.');
  }), m)).look('DSCP and ECN');
  const data = (h, m, { n, sport, dport, name, size }) => cut(mark(W.tcp(names(h, m), { sport, dport, name, seq: 1 + n * size, ack: 1 }, p => { p.layer('Data', `${size} bytes`); last(p, size, 'Part of a file or a request.'); }), m)).look('DSCP and ECN');

  /* A frame on R1's WAN link in the first figure. Frame sizes there include four bytes of FCS that a capture doesn't show. */
  const WAN = { smac: MAC.R1, dmac: MAC.PE, dst: '10.0.40.10', ttl: 63 };
  function frame(p) {
    if (p.cls === 'voice') return rtp({ ...WAN, src: `10.0.20.${10 + p.flow}`, dst: `10.0.40.${10 + p.flow}` }, 'EF', { n: p.n, flow: p.flow });
    if (p.cls === 'cam') return rtp({ ...WAN, src: '10.0.60.10', dst: '10.0.40.60' }, 'EF', { n: p.n, flow: 40, type: 96, size: 1460 });
    if (p.cls === 'app') return data({ ...WAN, src: '10.0.10.21', dst: '10.0.30.8' }, 'AF31', { n: p.n, sport: 50021, dport: 7010, name: 'the application', size: 460 });
    return data({ ...WAN, src: '10.0.10.22', dst: '10.0.30.5' }, 'default', { n: p.n, sport: 50022, dport: 7020, name: 'backup', size: 1460 });
  }
  /* A packet of the token bucket: 1,500 bytes with its Ethernet header and FCS. */
  const train = p => data({ smac: MAC.R1, dmac: MAC.PE, src: '10.0.10.21', dst: '10.0.30.8', ttl: 63 }, p.marked ? 'AF33' : 'AF31', { n: p.id, sport: 50031, dport: 7010, name: 'the application', size: 1442 });
  /* One hop of the path figure. */
  const HOP = { SW1: ['P', 'R1l'], R1: ['R1', 'PE'], ISP: ['PE2', 'R2'], R2: ['R2l', 'Q'], SW2: ['R2l', 'Q'] };
  function hop(m, i) {
    const e = m.ev[i], V = m.V, [a, b] = HOP[e.from] || ['P', 'R1l'], sub = x => MAC[!V && x === 'P' ? 'C' : !V && x === 'Q' ? 'S' : x], M = Q.DSCP[e.dscp];
    const h = { smac: sub(a), dmac: sub(b), src: V ? '10.0.20.10' : '10.0.10.12', dst: V ? '10.0.40.10' : '10.0.30.5', ttl: e.ttl, ...(e.vlan ? { tag: e.vlan, pcp: e.pcp } : {}) };
    const p = V ? rtp(h, M, { n: 0 }) : data(h, M, { n: 0, sport: 50040, dport: 7020, name: 'backup', size: 1460 }), t = p.layers.find(l => l.name === '802.1Q tag');
    if (t) t.fields.find(f => f.n === 'Priority and VLAN ID').note = `The top three bits are the priority, ${e.pcp} here. It lives in the tag, so it can’t leave this VLAN or cross a router.`;
    return p;
  }
  const api = { frame, train, hop, rtp, data };
  if (node) module.exports = api; else root.QosPackets = api;
})(typeof self !== 'undefined' ? self : this);
