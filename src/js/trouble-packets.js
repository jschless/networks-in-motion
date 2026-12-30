/* What a capture on the testing host shows for each test: what it sends and what comes back. */
(function (root) {
  const node = typeof module !== 'undefined', W = node ? require('./wire.js') : root.Wire, M = node ? require('./trouble.js') : root.Trouble;
  const HOST = { A: { ip: '10.0.10.11', mac: '02:00:00:00:0a:11', gw: '02:00:00:00:10:01' }, C: { ip: '10.0.20.12', mac: '02:00:00:00:0c:12', gw: '02:00:00:00:20:01' } }, DNS = '10.0.40.53';
  const text = s => [...s].map(c => c.charCodeAt(0)), qname = s => [...s.split('.').flatMap(l => [l.length, ...text(l)]), 0];
  const out = (h, dst, ttl = 64) => ({ smac: h.mac, dmac: h.gw, src: h.ip, dst, ttl }), back = (h, src, ttl) => ({ smac: h.gw, dmac: h.mac, src, dst: h.ip, ttl });
  const arp = (h, tip) => W.arp({ smac: h.mac, dmac: 'ff:ff:ff:ff:ff:ff', op: 1, sip: h.ip, tmac: '00:00:00:00:00:00', tip });
  const dns = (h, addr) => W.udp(addr ? back(h, DNS, 62) : out(h, DNS), { sport: addr ? 53 : 51820, dport: addr ? 51820 : 53, name: 'DNS' }, p => {
    p.layer('DNS', addr ? `${M.NAME} is ${addr}` : `where is ${M.NAME}?`, true);
    p.f('Transaction ID', '0x1a2b', [0x1a, 0x2b], 'Ties the answer to the question.'); p.f('Flags', addr ? '0x8580, answer' : '0x0100, question', addr ? [0x85, 0x80] : [1, 0], addr ? 'The last four bits are the result code. 0 means no error, whatever the address is worth.' : 'Asks the server to do the whole search.');
    p.f('Counts', addr ? '1 question, 1 answer' : '1 question', [0, 1, 0, addr ? 1 : 0, 0, 0, 0, 0], 'Questions, answers, authority and additional records.');
    p.f('Question', M.NAME, qname(M.NAME), 'Each part of the name with its length in front.'); p.f('Question type', 'A, class IN', [0, 1, 0, 1], 'An IPv4 address. AAAA asks for IPv6.');
    if (addr) { p.f('Answer name', 'the same name', [0xc0, 12], 'A pointer to the question, to save space.'); p.f('Answer type', 'A, class IN', [0, 1, 0, 1], 'An IPv4 address.'); p.f('Time to live', '300 s', [0, 0, 1, 0x2c], 'How long it may be cached. After you correct a record, some hosts keep the old one this long.'); p.f('Length', '4', [0, 4], 'Four bytes of address.'); p.f('Address', addr, addr.split('.').map(Number), 'Compare this with the address that the server really has. DNS doesn’t check it.'); }
  }).look(addr ? 'Address' : 'Question');
  const syn = (h, dst) => W.tcp(out(h, dst), { sport: 49152, dport: 443, name: 'HTTPS', seq: 1000, flags: ['SYN'], mss: 1460, open: true }).look('Flags'), synack = (h, src) => W.tcp(back(h, src, 61), { sport: 443, dport: 49152, name: 'HTTPS', seq: 5000, ack: 1001, flags: ['SYN', 'ACK'], mss: 1460, open: true }).look('Flags');
  const icmp = (h, dst, reply, big) => (big ? W.frame({ ...(reply ? back(h, dst, 61) : out(h, dst)), proto: 1 }, p => {
    p.layer('ICMP', reply ? 'echo reply' : 'echo request', true); const at = p.bytes.length;
    p.f('Type', reply ? '0, echo reply' : '8, echo request', [reply ? 0 : 8], 'A ping.'); p.f('Code', '0', [0], 'Always 0 for a ping.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.'); p.f('Identifier', '1', [0, 1], 'Which ping program this belongs to.'); p.f('Sequence', '1', [0, 1], 'Which ping this is.');
    p.f('Data', '1472 bytes', Array.from({ length: 1472 }, (_, i) => i & 255), '1472 bytes of data, 8 of ICMP and 20 of IP make 1500. The don’t fragment bit is set, so it fits or it dies.');
    let s = 0; const b = p.bytes.slice(at); for (let i = 0; i < b.length; i += 2) s += (b[i] << 8) + (b[i + 1] || 0); while (s >> 16) s = (s & 65535) + (s >> 16); s = ~s & 65535; p.patch(ck, '0x' + s.toString(16).padStart(4, '0'), [s >> 8, s & 255]);
  }).look('Data') : W.ping({ ...(reply ? { smac: h.gw, dmac: h.mac, src: dst, dst: h.ip, ttl: dst === M.B ? 61 : 255 } : { smac: h.mac, dmac: h.gw, src: h.ip, dst, ttl: 64 }), seq: 1, reply }));
  /* Items for one step. A host that gets no ARP answer sends nothing else. */
  function seen(step, cause) {
    const k = step.test || 'page', T = M.TESTS[k]; if (!['A', 'C'].includes(T.at) || k === 'conf') return [];
    const f = step.done ? undefined : cause, h = HOST[T.at], r = M.answer(k, f), items = [], add = (key, text, sub, make) => items.push({ key, text, sub, make });
    if (T.at === 'A' && (M.local(f) && !(k === 'gate' && f === 'gw'))) { add('arp', 'ARP request', 'A, no answer', () => arp(h, f === 'gw' ? '10.0.10.254' : '10.0.10.1')); return items; }
    if (['page', 'compare', 'dig'].includes(k)) {
      const deaf = T.at === 'A' && f === 'back'; add('q', 'DNS question', `${T.at} to ${DNS}${deaf ? ', no answer' : ''}`, () => dns(h)); if (deaf) return items;
      const addr = f === 'dns' ? '10.0.30.90' : M.B; add('a', 'DNS answer', `${addr}`, () => dns(h, addr)); if (k === 'dig') return items.reverse();
      const up = r.cls !== 'timeout'; add('s', 'TCP SYN', `${T.at} to ${addr}${up ? '' : ', no answer'}`, () => syn(h, addr)); if (up) add('sa', 'TCP SYN, ACK', `${addr} to ${T.at}`, () => synack(h, addr)); return items.reverse();
    }
    if (k === 'tcp') { const up = r.cls === 'ok'; add('s', 'TCP SYN', `A to ${M.B}${up ? '' : ', no answer'}`, () => syn(h, M.B)); if (up) add('sa', 'TCP SYN, ACK', `${M.B} to A`, () => synack(h, M.B)); return items.reverse(); }
    if (k === 'trace') { [1, 2, 3, 4].slice(0, r.cls === 'one' ? 2 : 4).forEach(n => add('t' + n, `Probe, TTL ${n}`, r.cls === 'one' && n === 2 ? 'A to B, no answer' : `answered by ${['', 'R1', 'R2', 'R3', 'B'][n]}`, () => W.udp(out(h, M.B, n), { sport: 40000 + n, dport: 33433 + n, name: 'traceroute' }, p => { p.layer('Data', '8 bytes'); p.f('Data', '8 bytes', Array(8).fill(0x40), 'The content doesn’t matter. The TTL does: the router that lowers it to 0 has to answer.'); }).look('Time to live'))); return items.reverse(); }
    const dst = k === 'gate' ? '10.0.10.1' : M.B, up = r.cls === 'ok', big = k === 'big'; add('p', 'Ping', `A to ${dst}${up ? '' : ', no answer'}`, () => icmp(h, dst, false, big)); if (up) add('r', 'Ping reply', `${dst} to A`, () => icmp(h, dst, true, big)); return items.reverse();
  }
  const api = { seen }; if (node) module.exports = api; else root.TroublePackets = api;
})(typeof self !== 'undefined' ? self : this);
