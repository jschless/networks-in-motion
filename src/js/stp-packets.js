/* Turns the spanning tree models' messages into real BPDUs. Layouts: IEEE 802.1D-2004 clause 9.
   VLAN 1 is used because Cisco switches send its BPDUs as standard IEEE frames, untagged. */
(function (root) {
  const W = typeof module !== 'undefined' && module.exports ? require('./wire.js') : root.Wire, { u16, u32, hex } = W, GROUP = '01:80:c2:00:00:00';
  const portMac = (bridge, port) => bridge.slice(0, 12) + port.toString(16).padStart(2, '0') + bridge.slice(14);
  const head = (smac, len) => { const p = new W.Packet(); p.layer('IEEE 802.3', `${smac} → ${GROUP}`);
    p.f('Destination', GROUP, W.mac(GROUP), 'The bridge group address. A standard bridge never forwards frames sent to it, so a BPDU lives for one link.');
    p.f('Source', smac, W.mac(smac), 'The sending port.'); p.f('Length', len, u16(len), 'Values up to 1500 are a length, not an EtherType.');
    p.layer('LLC', 'spanning tree'); p.f('DSAP, SSAP and control', '42 42 03', [0x42, 0x42, 3], 'Identifies the payload as spanning tree.'); return p; };
  const ROLE = { root: [8, 'root'], designated: [12, 'designated'], alternate: [4, 'alternate or backup'], backup: [4, 'alternate or backup'] };
  function flagsOf(m) {
    if (m.type === 'config') return [(m.tc ? 1 : 0) | (m.tca ? 0x80 : 0), [m.tc && 'topology change', m.tca && 'acknowledgment']];
    return [(m.tc ? 1 : 0) | (m.proposal ? 2 : 0) | ROLE[m.role][0] | (m.learning ? 0x10 : 0) | (m.forwarding ? 0x20 : 0) | (m.agreement ? 0x40 : 0), [ROLE[m.role][1], m.proposal && 'proposal', m.agreement && 'agreement', m.learning && 'learning', m.forwarding && 'forwarding', m.tc && 'topology change']];
  }
  const vlan = n => (n % 4096 ? `${n} (${n - (n % 4096)} + VLAN ${n % 4096})` : n);
  function bpdu(m) {
    const v = m.vec, smac = portMac(v[4], v[5]);
    if (m.type === 'tcn') { const p = head(smac, 7);
      p.layer('TCN BPDU', 'topology change notification', true); p.f('Protocol', '0, spanning tree', [0, 0], 'Always 0.'); p.f('Version', '0, 802.1D', [0], 'The original protocol.');
      p.f('BPDU type', '0x80, topology change notification', [0x80], 'The whole message is four bytes. It says that something changed, but not what or where. It travels toward the root, and each switch on the way acknowledges it.');
      return W.pad(p).look('BPDU type'); }
    const old = m.type === 'config', p = head(smac, old ? 38 : 39), [fl, words] = flagsOf(m), t = n => u16(n * 256);
    p.layer(old ? 'Configuration BPDU' : 'RSTP BPDU', `root ${v[1]}, cost ${v[2]}`, true);
    p.f('Protocol', '0, spanning tree', [0, 0], 'Always 0.');
    p.f('Version', old ? '0, 802.1D' : '2, rapid', [old ? 0 : 2], old ? 'An RSTP switch that hears version 0 falls back to 802.1D on that port, timers included.' : '0 is 802.1D, 2 is rapid spanning tree, 3 is MST.');
    p.f('BPDU type', old ? '0x00, configuration' : '0x02', [old ? 0 : 2], old ? 'The other 802.1D type is 0x80, a topology change notification.' : 'Rapid and MST BPDUs both use type 2.');
    p.f('Flags', hex(fl, 2) + (words.some(Boolean) ? ', ' + words.filter(Boolean).join(', ') : ', none'), [fl], old ? 'Only two bits are used. Topology change tells switches to age MAC entries out after 15 s. The acknowledgment answers a TCN. Nothing here says which role or state the sender’s port is in.' : 'All eight bits have a use: topology change, proposal, two bits of port role, learning, forwarding, agreement and topology change acknowledgment. Role, proposal and agreement are what let RSTP skip the timers.');
    p.f('Root priority', vlan(v[0]), u16(v[0]), 'Compared first. Lower wins. The top four bits are the priority you configure, in steps of 4096. The low 12 bits hold the VLAN ID.');
    p.f('Root MAC', v[1], W.mac(v[1]), 'Breaks ties on root priority. Lower wins, and low addresses often belong to old switches.');
    p.f('Root path cost', v[2], u32(v[2]), 'The sender’s cost to the root. The receiver adds the cost of its own port.');
    p.f('Bridge priority', vlan(v[3]), u16(v[3]), 'The sender’s own priority.'); p.f('Bridge MAC', v[4], W.mac(v[4]), 'With the priority, this is the sender’s bridge ID. It breaks ties between paths of equal cost.');
    p.f('Port ID', `128.${v[5]}`, [128, v[5]], 'The sender’s port priority and number. It decides between two links to the same switch.');
    p.f('Message age', m.age + ' s', t(m.age), 'One more for each switch between the sender and the root. An 802.1D switch keeps this information for max age minus this value.');
    p.f('Max age', '20 s', t(20), 'Set by the root. Information older than this is discarded.');
    p.f('Hello time', '2 s', t(2), 'How often BPDUs are sent.' + (old ? '' : ' RSTP gives up on a neighbor after three misses.'));
    p.f('Forward delay', '15 s', t(15), old ? 'How long a port spends in listening, and again in learning. Also the short MAC aging time after a topology change.' : 'How long a port waits in each state when no handshake is possible.');
    if (!old) p.f('Version 1 length', 0, [0], 'Always 0.');
    return W.pad(p).look(m.look || (m.tc || m.tca || m.proposal || m.agreement || !old ? 'Flags' : 'Root path cost'));
  }
  /* A message of the election model, in which a bridge ID has no VLAN in it yet. */
  const election = (m, settled) => { const v = [...m.bpdu]; v[0] += 1; v[3] += 1; return bpdu({ type: 'rst', vec: v, role: 'designated', age: m.cost / 4, proposal: !settled, learning: settled, forwarding: settled, look: v[1] === v[4] ? 'Root MAC' : 'Root path cost' }); };
  const label = m => (m.type === 'tcn' ? ['TCN', 'TCN'] : m.proposal ? ['Proposal', 'Prop'] : m.agreement ? [m.tc ? 'Agree, TC' : 'Agreement', 'Agr'] : m.tca ? [m.tc ? 'TCA, TC' : 'TCA', 'TCA'] : m.tc ? ['TC', 'TC'] : ['Hello', 'Hi']);
  const arp = () => W.arp({ smac: '02:00:00:00:00:0a', dmac: 'ff:ff:ff:ff:ff:ff', op: 1, sip: '10.0.1.10', tip: '10.0.1.20' });
  const api = { bpdu, election, label, arp };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StpPackets = api;
})(typeof self !== 'undefined' ? self : this);
