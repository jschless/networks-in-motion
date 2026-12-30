/* OSPF between the virtual pair D and its neighbor C1. The Grace-LSA (RFC 3623) is a type 9 opaque LSA (RFC 5250), which wire.js doesn't know. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, { u16, u24, u32, ip, hex, sum16 } = W;
  const RID = { D: '10.255.0.11', C1: '10.255.0.1' }, IP = { D: '10.1.13.2', C1: '10.1.13.1' }, MAC = { D: '02:00:00:00:00:d1', C1: '02:00:00:00:00:c1' };
  const h = from => ({ smac: MAC[from], src: IP[from], rid: RID[from], area: '0.0.0.0', mtu: 1500, hello: 10, dead: 40, pri: 0 }), M24 = '255.255.255.0';
  const net = (id, m) => ({ t: 3, id, data: M24, m });
  const LSA = {
    D: seq => ({ type: 1, id: RID.D, adv: RID.D, seq: 0x80000000 + seq, links: [{ t: 1, id: RID.C1, data: IP.D, m: 1 }, net('10.1.13.0', 1), net('10.0.10.0', 1), net('10.0.20.0', 1)] }),
    C1: (seq, less, gone) => ({ type: 1, id: RID.C1, adv: RID.C1, seq: 0x80000000 + seq, links: [...(gone ? [] : [{ t: 1, id: RID.D, data: IP.C1, m: 1 }]), net('10.1.13.0', 1), net('10.0.99.0', 1), ...(less ? [] : [net('10.0.98.0', 1)])] }) };
  const REASON = { 0: 'unknown', 1: 'software restart', 2: 'software reload or upgrade', 3: 'switch to redundant control processor' };

  function body(age, seq) { return [...u16(age), 2, 9, 3, 0, 0, 0, ...ip(RID.D), ...u32(seq), 0, 0, 0, 36, ...u16(1), ...u16(4), ...u32(120), ...u16(2), ...u16(1), 3, 0, 0, 0]; }
  /* RFC 2328 section 12.1.7: a Fletcher checksum over the LSA without its age. */
  function fletcher(lsa) { const b = lsa.slice(2); b[14] = b[15] = 0; let c0 = 0, c1 = 0; for (const x of b) { c0 = (c0 + x) % 255; c1 = (c1 + c0) % 255; }
    const x = ((((b.length - 15) * c0 - c1) % 255) + 255) % 255 || 255; let y = 510 - c0 - x; if (y > 255) y -= 255; return (x << 8) | y; }
  function header(p, age) {
    const seq = 0x80000001, ck = fletcher(body(age, seq));
    p.layer('LSA header', 'type 9, opaque, link-local', true);
    p.f('LS age', `${age} s`, u16(age), age === 3600 ? 'The maximum age. Sending an LSA like this withdraws it, so C1 knows that the restart is over.' : 'Seconds since it was written. The grace period counts from then as well.');
    p.f('Options', '0x02, E', [2], 'Capabilities of the originator.'); p.f('LS type', '9, opaque LSA, link-local', [9], 'Type 9 stays on this link. Every neighbor gets its own, and nobody passes it on.');
    p.f('Opaque type', '3, Grace-LSA', [3], 'What the opaque LSA is for. 3 is graceful restart.'); p.f('Opaque ID', 0, u24(0), 'Always 0 for a Grace-LSA.');
    p.f('Advertising router', RID.D, ip(RID.D), 'Who is restarting.'); p.f('Sequence number', hex(seq, 8), u32(seq), 'The restarted router has forgotten the numbers it used before, so it starts at the first one.');
    p.f('Checksum', hex(ck, 4), u16(ck), 'Covers the LSA except its age.'); p.f('Length', 36, u16(36), 'LSA header plus the values below.');
  }
  function ospf(from, type, name, make) {
    const o = h(from);
    return W.frame({ smac: o.smac, dmac: '01:00:5e:00:00:05', src: o.src, dst: '224.0.0.5', ttl: 1, proto: 89, tos: 0xc0, tosName: 'CS6' }, p => {
      const at = p.bytes.length; p.layer('OSPF header', `type ${type}, ${name}`);
      p.f('Version', 2, [2], 'OSPFv2, for IPv4.'); p.f('Type', `${type}, ${name}`, [type], 'One of five: Hello, Database Description, Request, Update, Acknowledgment.');
      const len = p.f('Packet length', '', [0, 0], 'OSPF header plus body.'); p.f('Router ID', o.rid, ip(o.rid), 'The sender’s identity.'); p.f('Area ID', o.area, ip(o.area), 'The area of the sending interface.');
      const ck = p.f('Checksum', '', [0, 0], 'Covers the OSPF packet except the authentication field.'); p.f('Authentication type', '0, none', [0, 0], 'Both ends must match.'); const auth = p.f('Authentication data', 'empty', Array(8).fill(0), 'Unused here.');
      make(p); const n = p.bytes.length - at; p.patch(len, n, u16(n)); const c = sum16([...p.bytes.slice(at, auth.o), ...p.bytes.slice(auth.o + 8)]); p.patch(ck, hex(c, 4), u16(c)); });
  }
  const grace = flush => ospf('D', 4, 'Link State Update', p => {
    p.layer('Link State Update', '1 LSA'); p.f('Number of LSAs', 1, u32(1), 'One update can carry several LSAs.'); header(p, flush ? 3600 : 1);
    p.layer('Grace-LSA', '120 seconds, please', true);
    p.f('Type', '1, grace period', u16(1), 'The first of two values.'); p.f('Length', 4, u16(4), 'Four bytes follow.'); p.f('Grace period', '120 s', u32(120), 'How long the neighbors should keep the adjacency. If the restart takes longer, they drop it. 120 is the default on IOS XE.');
    p.f('Type', '2, reason', u16(2), 'The second value.'); p.f('Length', 1, u16(1), 'One byte, without the padding.'); p.f('Reason', `3, ${REASON[3]}`, [3], '1 is a software restart, 2 a reload or upgrade, 3 a switch to the other control processor.'); p.f('Padding', '3 bytes', [0, 0, 0], 'Fills the value up to four bytes.');
  }).look(flush ? 'LS age' : 'Grace period');
  const gack = () => ospf('C1', 5, 'Link State Acknowledgment', p => header(p, 1)).look('Opaque type');

  function make(e) {
    const k = e.pkt, o = h(e.from), seen = RID[e.to];
    if (k.k === 'hello') return W.hello({ ...o, seen: k.seen ? [seen] : [] }).look(k.seen ? 'Neighbor' : 'Hello interval');
    if (k.k === 'grace') return grace(k.flush); if (k.k === 'gack') return gack();
    if (k.k === 'dbd') return W.dbd(o, { seq: k.seq, init: k.init, more: k.init, master: k.init || k.who === 'D', lsas: k.list ? [LSA.C1(k.lsa, k.less, k.gone), LSA.D(5)] : [] }).look(k.init ? 'Flags' : 'DD sequence number');
    if (k.k === 'lsr') return W.lsr(o, [LSA.C1(k.lsa), LSA.D(5)]).look('Advertising router');
    return W.lsu(o, k.who === 'both' ? [LSA.C1(k.seq, k.less, k.gone), LSA.D(5)] : [LSA[k.who](k.seq, k.less)]).look('Sequence number');
  }
  const api = { make, grace, gack, RID, IP };
  if (node) module.exports = api; else root.DesignPackets = api;
})(typeof self !== 'undefined' ? self : this);
