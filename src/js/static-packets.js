/* Turns the static-route models' events into packets. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, S = node ? require('./static.js') : root.Statics;
  const m = x => '02:00:00:00:' + x, field = (p, layer, name) => p.layers.find(l => l.name === layer).fields.find(f => f.n === name);
  /* R1's side and the neighbor's side of each link. */
  const LINK = { 'A>R1': [m('00:0a'), m('01:01')], 'R1>R2': [m('12:01'), m('12:02')], 'R1>R3': [m('13:01'), m('13:03')], 'R1>R4': [m('14:01'), m('14:04')], 'R2>B': [m('09:02'), m('00:0b')], 'R3>B': [m('09:03'), m('00:0b')] };

  /* An event of Statics.next(). */
  function next(e) {
    const [a, b] = LINK['R1>R2'];
    if (e.kind === 'arpq') { const p = W.arp({ smac: a, dmac: 'ff:ff:ff:ff:ff:ff', op: 1, sip: '10.0.12.1', tip: e.ip }); field(p, 'ARP', 'Target IP').note = e.ip === '10.0.12.2' ? 'The next hop. One answer serves every destination behind it.' : 'The final destination, which is two networks away. A host on another link can’t hear this.'; return p.look('Target IP'); }
    if (e.kind === 'arpr') { const p = W.arp({ smac: b, dmac: a, op: 2, sip: e.ip, tmac: a, tip: '10.0.12.1' }); if (e.ip !== '10.0.12.2') field(p, 'ARP', 'Sender IP').note = 'Not R2’s address. This is proxy ARP: R2 answers for a destination that it can reach.'; return p.look('Sender IP'); }
    const up = e.from !== 'R1' && !e.lost, via = e.from === 'R1' ? e.to : e.from, [s, d] = LINK[up ? `${via}>B` : `R1>${via}`];
    return W.ping({ smac: s, dmac: d, src: '10.0.1.10', dst: e.dst, ttl: up ? 62 : 63, seq: e.seq }).look('Destination');
  }

  /* BFD control packet, RFC 5880, in UDP port 3784 for a single hop, RFC 5881. */
  function bfd({ from, state }) {
    const r1 = from === 'R1', [a, b] = LINK['R1>R2'], up = state === 'Up', mine = r1 ? 1 : 7, yours = up ? (r1 ? 7 : 1) : 0, tx = up ? 300000 : 1000000, us = n => `${n} µs (${n / 1000} ms)`;
    const p = W.udp({ smac: r1 ? a : b, dmac: r1 ? b : a, src: r1 ? '10.0.12.1' : '10.0.12.2', dst: r1 ? '10.0.12.2' : '10.0.12.1', ttl: 255, tos: 0xc0, tosName: 'CS6' }, { sport: 49152, dport: 3784, name: 'BFD control' }, p => {
      p.layer('BFD', `state ${state}, 3 × ${tx / 1000} ms`, true);
      p.f('Version and diagnostic', up ? '1, no diagnostic' : '1, control detection time expired', [0x20 | (up ? 0 : 1)], 'Version in the top three bits, then the reason for the last change to Down. Code 1 means that packets stopped arriving.');
      p.f('State and flags', `${state}, no flags`, [(up ? 3 : 1) << 6], 'The sender’s view of the session: AdminDown, Down, Init or Up. If one side says Down, the other goes down too.');
      p.f('Detect multiplier', 3, [3], 'The receiver declares the session dead after this many intervals of silence.');
      p.f('Length', 24, [24], 'Bytes in the BFD packet. Small on purpose, because it is sent all the time.');
      p.f('My discriminator', mine, W.u32(mine), 'The sender’s number for this session.');
      p.f('Your discriminator', yours, W.u32(yours), yours ? 'The other side’s number, echoed back. It proves that the sender hears us.' : 'Zero, because the sender no longer hears the other side.');
      p.f('Desired minimum TX interval', us(tx), W.u32(tx), up ? 'How often the sender wants to send. The slower of this and the receiver’s minimum is used.' : 'At least one second while the session isn’t up, so that dead sessions cost little.');
      p.f('Required minimum RX interval', us(300000), W.u32(300000), 'The fastest rate that the sender can receive.');
      p.f('Required minimum echo RX interval', '0', W.u32(0), 'Zero: no echo packets here. IOS turns echo on by default on many platforms.');
    });
    field(p, 'IPv4', 'Time to live').note = 'Always 255 on a single hop. The receiver drops anything lower, so nobody beyond this link can fake a session.';
    return p.look(up ? 'Detect multiplier' : 'State and flags');
  }
  /* reply: the answer as it reaches R1. */
  function probe(x, reply) {
    const [a, b] = LINK[`R1>${x.via}`], me = '10.0.12.1';
    const p = W.ping({ smac: reply ? b : a, dmac: reply ? a : b, src: reply ? S.TARGET : me, dst: reply ? me : S.TARGET, ttl: reply ? 254 : 255, seq: x.n, reply });
    field(p, 'ICMP', reply ? 'Type' : 'Sequence number').note = reply ? 'Type 0, a reply. One of these within the timeout counts as success.' : 'Goes up by one per probe. If no reply with this number arrives in time, the probe has failed.';
    if (!reply) field(p, 'Ethernet II', 'Destination').note = x.via === 'R2' ? 'R2’s MAC address, so this probe tests the primary path.' : 'R3’s MAC address. This probe tests the backup path, not the one it is meant to watch.';
    return p.look(reply ? 'Type' : 'Destination');
  }
  const ping = (p, leg) => { const [s, d] = LINK[leg ? `R1>${p.via}` : 'A>R1']; return W.ping({ smac: s, dmac: d, src: '10.0.1.10', dst: '10.0.9.10', ttl: 64 - leg, seq: p.n }).look('Destination'); };
  const api = { next, bfd, probe, ping };
  if (node) module.exports = api; else root.StaticPackets = api;
})(typeof self !== 'undefined' ? self : this);
