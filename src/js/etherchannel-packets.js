/* Turns the link aggregation models into real frames. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, L = node ? require('./etherchannel.js') : root.Lag, B = L.BIT;
  const { u16, mac, hex } = W, NAMES = [['active', 'active'], ['short', 'short timeout'], ['aggregate', 'can aggregate'], ['sync', 'in sync'], ['collecting', 'collecting'], ['distributing', 'distributing'], ['defaulted', 'defaulted'], ['expired', 'expired']];
  const words = b => NAMES.filter(([k]) => b & B[k]).map(x => x[1]).join(', ') || 'none set';
  /* a and b are { sys, key, port, bits, sysPri, portPri }. b is null until the partner has been heard. */
  function lacpdu({ smac, a, b, look }) {
    const p = new W.Packet(), pri = 32768;
    p.layer('Ethernet II', `${smac} → 01:80:c2:00:00:02`);
    p.f('Destination', '01:80:c2:00:00:02', mac('01:80:c2:00:00:02'), 'The slow protocols group address. Switches never forward it, so an LACPDU describes this one cable.');
    p.f('Source', smac, mac(smac), 'The sending port’s own MAC address, not the bundle’s.'); p.f('Type', '0x8809, slow protocols', u16(0x8809), 'Shared by LACP, marker and link OAM. They are called slow because each sends only a few frames a second.');
    p.layer('LACP', 'version 1'); p.f('Subtype', '1, LACP', [1], 'Which slow protocol this is.'); p.f('Version', 1, [1], 'Version 1. Later revisions add fields at the end.');
    const side = (who, tlv, x) => {
      const actor = tlv === 1; p.layer(who, x ? `system ${x.sys}, key ${x.key}` : 'not heard yet', true);
      p.f(who + ' TLV and length', `${tlv}, 20 bytes`, [tlv, 20], actor ? 'What the sender says about itself.' : 'What the sender has heard about the far end. This is how each side learns that the other hears it.');
      p.f(who + ' system priority', x ? x.sysPri ?? pri : 0, u16(x ? x.sysPri ?? pri : 0), 'The lower value decides which switch picks the active members when there are too many.');
      p.f(who + ' system ID', x ? x.sys : 'empty', mac(x ? x.sys : '00:00:00:00:00:00'), 'One MAC address for the whole switch. All members of a bundle must end on the same system. An MLAG pair sends the same ID from two boxes.');
      p.f(who + ' key', x ? x.key : 0, u16(x ? x.key : 0), actor ? 'Ports with the same key may share a bundle. On Cisco switches it follows the channel group number. It has only local meaning, so the two ends may use different keys.' : 'The far end’s key. It must be the same on every member.');
      p.f(who + ' port priority', x ? x.portPri ?? pri : 0, u16(x ? x.portPri ?? pri : 0), 'With more than the allowed number of links, lower values become active first and the others stand by.');
      p.f(who + ' port', x ? x.port : 0, u16(x ? x.port : 0), 'The port number inside that switch.');
      p.f(who + ' state', `${hex(x ? x.bits : 0, 2)}, ${words(x ? x.bits : 0)}`, [x ? x.bits : 0], 'Eight bits. Sync, collecting and distributing must all be set at both ends before the port carries traffic. Defaulted means no partner information has arrived. The timeout bit asks the partner how often to send.');
      p.f(who + ' reserved', 0, [0, 0, 0], 'Always zero.');
    };
    side('Actor', 1, a); side('Partner', 2, b);
    p.layer('Collector', 'maximum delay'); p.f('Collector TLV and length', '3, 16 bytes', [3, 16], 'What the receiving side promises.'); p.f('Collector max delay', 0, [0, 0], 'How long the receiver may hold a frame, in tens of microseconds. The far end uses it when it moves flows between members.'); p.f('Collector reserved', '12 zero bytes', Array(12).fill(0), 'Always zero.');
    p.layer('Terminator', 'end of the TLVs'); p.f('Terminator TLV and length', '0, 0', [0, 0], 'Nothing follows.'); p.f('Reserved', '50 zero bytes', Array(50).fill(0), 'Every version 1 LACPDU is 128 bytes long with its frame checksum, so each one has the same fixed layout.');
    return p.look(look || (a.bits & B.sync || b ? 'Actor state' : 'Actor system ID'));
  }
  const portMac = (sys, port) => sys.slice(0, 15) + port.toString(16).padStart(2, '0');
  const fromBundle = (m, look) => { const d = m.pdu; return lacpdu({ smac: portMac(d.sys, d.port), a: { sys: d.sys, key: d.key, port: d.port, bits: d.bits }, b: d.partner, look }); };
  /* Data across a trunk in VLAN 10: host A is behind S1, host B behind S2. */
  const HOST = { S1: { mac: '02:00:00:00:00:0a', ip: '10.0.10.1' }, S2: { mac: '02:00:00:00:00:0b', ip: '10.0.10.2' } };
  const flow = f => { const a = HOST[f.dir], b = HOST[f.dir === 'S1' ? 'S2' : 'S1']; return W.pad(W.tcp({ smac: a.mac, dmac: b.mac, src: a.ip, dst: b.ip, tag: 10 }, { sport: 50001 + f.n, dport: 443, name: 'HTTPS', ack: 1, open: true })).look('Source port'); };
  const cast = from => W.arp({ smac: HOST[from].mac, dmac: 'ff:ff:ff:ff:ff:ff', tag: 10, op: 1, sip: HOST[from].ip, tip: '10.0.10.9' });
  const hashed = (f, by) => W.pad(W.tcp({ smac: f.smac, dmac: f.dmac, src: f.src, dst: f.dst, tag: 10 }, { sport: f.sport, dport: f.dport, name: 'HTTPS', ack: 1, open: true })).look(by === 'port' ? 'Source port' : 'Source');

  /* A vPC pair. Both peers answer with the domain’s system ID, 00:23:04:ee:be plus the domain number. */
  const VPC = { sys: '00:23:04:ee:be:0a', sysPri: 32667, key: 32778, port: { N1: 0x110, N2: 0x8110 }, sys2: { N1: '02:00:00:00:0e:01', N2: '02:00:00:00:0e:02' } }, ACC = { sys: '02:00:00:00:0a:00', key: 10, port: { N1: 1, N2: 2 } };
  function vpc(n, down) {
    const up = { sys: VPC.sys, sysPri: VPC.sysPri, key: VPC.key, port: VPC.port[n], bits: 61 }, acc = { sys: ACC.sys, key: ACC.key, port: ACC.port[n], bits: 61 };
    return down ? lacpdu({ smac: VPC.sys2[n], a: up, b: acc, look: 'Actor system ID' }) : lacpdu({ smac: portMac(ACC.sys, ACC.port[n]), a: acc, b: up, look: 'Partner system ID' });
  }
  const IP = { H: '10.0.10.10', P: '10.0.10.21', Q: '10.0.10.22' }, MAC = { H: '02:00:00:00:00:10', P: '02:00:00:00:00:21', Q: '02:00:00:00:00:22' };
  /* h tells two conversations between the same hosts apart. Only their client ports differ. */
  const talk = (from, to, h, tag) => { const back = from !== 'H', c = 50001 + h; return W.pad(W.tcp({ smac: MAC[from], dmac: MAC[to], src: IP[from], dst: IP[to], tag: tag ? 10 : undefined }, { sport: back ? 443 : c, dport: back ? c : 443, name: back ? '' : 'HTTPS', ack: 1, open: true })).look(back ? 'Destination port' : 'Source port'); };
  const api = { lacpdu, words, fromBundle, flow, cast, hashed, vpc, talk, VPC, ACC, IP, MAC };
  if (node) module.exports = api; else root.LagPackets = api;
})(typeof self !== 'undefined' ? self : this);
