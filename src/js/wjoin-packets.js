/* Turns the events of the join model into 802.11 frames. Integrity codes, the wrapped group key and the encrypted DHCP frames are real. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, P = node ? require('./radio-packets.js') : root.RadioPackets;
  const M = node ? require('./wjoin.js') : root.Wjoin, C = node ? require('./wjoin-crypto.js') : root.WjoinCrypto, D = node ? require('./dhcp.js') : root.Dhcp, DP = node ? require('./dhcp-packets.js') : root.DhcpPackets;
  const { MAC, CODE } = M, field = (p, n) => p.layers.flatMap(l => l.fields).find(x => x.n === n);
  const lease = D.dora({ fault: 'none', reply: 'unicast', o82: 'off' }).ev;

  const rsnBytes = o => { const p = new W.Packet(); P.rsn(p, o); return p.bytes; };
  /* The key data of message 3: the settings of the real network, then the group key, filled up to a multiple of 8 and wrapped with the KEK. */
  const keyData = rsn => { const d = [...rsnBytes(rsn), 0xdd, 22, 0, 0x0f, 0xac, 1, 1, 0, ...M.GTK]; if (d.length % 8) { d.push(0xdd); while (d.length % 8) d.push(0); } return d; };
  /* m is the result of join() or shake(). */
  function keyArgs(m, k, by) {
    const { n, replay } = k, keys = k.pass && M.ptk(k.pass), o = { n, replay, nonce: n === 1 || n === 3 ? M.ANONCE : n === 2 ? M.SNONCE : undefined };
    if (n === 2) { o.data = rsnBytes({ akm: [2], mfp: 'no' }); o.dataText = 'RSN element: CCMP, PSK'; }
    if (n === 3) { o.data = C.wrap(keys.kek, keyData(m.wlan.rsn)); o.dataText = `${o.data.length} bytes, encrypted`; }
    if (n > 1) { const p = new W.Packet(); P.key(p, o); o.mic = C.hmac(M.ptk(by || k.pass).kck, p.bytes).slice(0, 16); }
    return o;
  }
  /* The integrity code as the sender made it, and as a side with another passphrase would make it. */
  const mics = (m, k, checker) => ({ sent: keyArgs(m, k).mic, mine: keyArgs(m, k, checker).mic });

  const base = (m, up, k) => ({ ch: m.wlan.ch, signal: up ? -61 : -58, seq: 200 + k, bssid: MAC.AP1 });
  function secret(h, body, keys) {
    const p = new W.Packet(), { ch, signal, down, bssid, peer, seq, pn, what } = h, client = MAC.Phone, rate = { mbps: 24 }, a1 = down ? client : bssid, a2 = down ? bssid : client, fc = [0x88, 0x40 | (down ? 2 : 1)];
    const six = [pn >> 8, pn].map(x => x & 255), aad = [...fc, ...[a1, a2, peer].flatMap(W.mac), 0, 0, 0, 0], e = C.ccm(keys.tk, [0, ...W.mac(a2), 0, 0, 0, 0, ...six], aad, body);
    P.radiotap(p, { ch, signal, rate }); p.layer('802.11 QoS data', `${a2} → ${a1}, protected`, true); const at = p.bytes.length;
    p.f('Frame type', 'data, QoS data', [fc[0]], 'Version 0, type 2, subtype 8.'); p.f('Frame flags', `${down ? 'from' : 'to'} the AP, protected`, [fc[1]], 'The protected bit is 1 now. In the EAPOL messages it was 0.');
    p.f('Duration', '44 µs', P.le16(44), 'How long the air stays reserved after this frame: a short gap and the acknowledgment.');
    p.f('Receiver', a1, W.mac(a1), 'The station that must acknowledge. Addresses are never encrypted.'); p.f('Transmitter', a2, W.mac(a2), 'The radio that sent this frame.');
    p.f(down ? 'Source' : 'Destination', peer, W.mac(peer), down ? 'The gateway behind the AP, which relays DHCP.' : 'Broadcast on the wire. On the air it goes to the AP first, as a unicast.');
    p.f('Sequence number', seq, P.le16((seq & 4095) << 4), 'Lets the receiver throw away a copy after a retry.'); p.f('QoS control', 'best effort', P.le16(0), 'The access category.');
    p.layer('CCMP', 'encrypted', true); p.f('Packet number', `${pn}, key 0`, [pn & 255, pn >> 8, 0, 0x20, 0, 0, 0, 0], 'Counts up with every frame under this key and is mixed into the encryption. The same number must never be used twice with one key.');
    p.f('Encrypted data', `${e.data.length} bytes`, e.data, `${what} in here, encrypted with the TK. A capture shows the size, the time and the addresses, and nothing else.`);
    p.f('Integrity check', '8 bytes', e.mic, 'Shows that nobody changed the data or the addresses on the way.'); P.fcs(p, at); return p.look('Encrypted data');
  }
  const inner = (p, name) => { const l = p.layers.find(x => x.name === name); l.open = true; };

  function build(m, k) {
    const e = m.ev[k], x = e.pkt, up = e.from !== 'AP1' && e.from !== 'WLC' && e.from !== 'DHCP', h = base(m, up, k), me = MAC.Phone, w = m.wlan;
    const list = l => l.map(([mbps, basic]) => ({ mbps, basic })), low = Math.min(...(up ? m.sta : w).rates.filter(r => up || r[1]).map(r => r[0]));
    const mg = (type, to, body) => P.mgmt({ ...h, mbps: low, from: up ? me : MAC.AP1, to, bssid: to === MAC.all && up ? MAC.all : MAC.AP1 }, type, body);
    const caps = (p, ap) => p.f('Capabilities', ap ? 'AP, privacy' : 'client, privacy', P.le16(0x11), 'Privacy means that data has to be encrypted. The RSN element says how.');
    if (x.kind === 'beacon' || x.kind === 'presp') return mg(x.kind === 'beacon' ? 8 : 5, x.kind === 'beacon' ? MAC.all : me, p => {
      p.f('Timestamp', `${1 + k * 4} s`, [...P.le32(1000000 * (1 + k * 4)), 0, 0, 0, 0], 'The AP’s clock in microseconds. Clients set theirs by it, so that they wake up in time for the next beacon.');
      p.f('Beacon interval', '100 time units, 102.4 ms', P.le16(100), 'A time unit is 1,024 µs. 100 is the usual setting.'); caps(p, true); P.ssid(p, x.ssid); P.rates(p, list(w.rates)); P.rsn(p, w.rsn);
      if (!x.ssid) { p.layers.find(l => l.name === 'SSID').sum = 'empty'; field(p, 'Length').note = 'Zero: the name is hidden.'; }
      if (m.f === 'security') inner(p, 'RSN'); if (m.f === 'rates') inner(p, 'Supported rates');
    }).look(!x.ssid ? 'Length' : m.f === 'security' ? 'AKM suite' : m.f === 'rates' ? 'Supported rates' : 'SSID');
    if (x.kind === 'probe') return mg(4, MAC.all, p => { P.ssid(p, x.ssid); P.rates(p, list(m.sta.rates)); if (!x.ssid) field(p, 'Length').note = 'Zero means any network. It is called a wildcard probe.'; }).look(x.ssid ? 'SSID' : 'Length');
    if (x.kind === 'auth') return mg(11, up ? MAC.AP1 : me, p => { p.f('Algorithm', '0, open system', P.le16(0), 'Open means that there is nothing to check. WPA3 puts 3 here and does real work in this step.'); p.f('Transaction', x.n, P.le16(x.n), '1 is the question and 2 is the answer.'); p.f('Status', '0, success', P.le16(0), up ? 'Always 0 in a question.' : 'The answer is yes, for everybody.'); }).look(up ? 'Algorithm' : 'Status');
    if (x.kind === 'areq') return mg(0, MAC.AP1, p => { caps(p); p.f('Listen interval', '10 beacons', P.le16(10), 'How long the client may sleep before it collects its frames.'); P.ssid(p, M.SSID); P.rates(p, list(m.sta.rates)); P.rsn(p, m.sta.rsn); if (m.f === 'rates') inner(p, 'Supported rates'); }).look(m.f === 'rates' ? 'Supported rates' : 'AKM suite');
    if (x.kind === 'aresp') return mg(1, me, p => { caps(p, true); p.f('Status', `${x.status}, ${CODE.status[x.status]}`, P.le16(x.status), x.status ? 'Why the request was refused. A status answers a request. A reason, in a deauthentication, ends something that existed.' : 'Accepted. The client is a member of the cell.'); p.f('Association ID', x.status ? 'none' : 1, P.le16(x.status ? 0 : 0xc001), x.status ? 'Only a client that was accepted gets a number.' : 'The client’s number in this cell. Beacons use it to say who has frames waiting.'); P.rates(p, list(w.rates)); }).look('Status');
    if (x.kind === 'deauth') return mg(12, up ? MAC.AP1 : me, p => p.f('Reason', `${x.reason}, ${CODE.reason[x.reason]}`, P.le16(x.reason), 'Why the sender ends the connection. It is the first number to look for in a capture or a log.')).look('Reason');
    if (x.kind === 'key') { const o = keyArgs(m, x), p = P.open({ ...h, down: !up, client: me, rate: { mbps: 6 } }, 0x888e, 'EAPOL', p => P.key(p, o)); if (x.n === 4) field(p, 'Nonce').note = 'Empty. Nothing new is needed.'; if (x.n === 3) field(p, 'Key data').note = 'The security settings of the network and the group key, encrypted with the KEK.'; return p.look(x.n === 1 ? 'Nonce' : 'Integrity code'); }
    if (x.kind === 'dhcp') {
      const f = lease.find(z => z.pkt?.d?.type === x.type && (z.from === 'PC' || z.to === 'PC')).pkt, eth = DP.build({ ...f, d: { ...f.d, secs: Math.round(m.ev.slice(0, k).filter(q => q.pkt?.type === x.type).length && e.t) } }).bytes, body = [0xaa, 0xaa, 3, 0, 0, 0, ...eth.slice(12)];
      const pn = m.ev.slice(0, k + 1).filter(q => q.pkt?.kind === 'dhcp' && (q.from === e.from)).length;
      return secret({ ...h, down: !up, peer: up ? MAC.all : MAC.gw, pn, what: `${up ? 'A DHCP message to the server is' : 'A DHCP message to the client is'}` }, body, M.ptk(m.pass));
    }
    return null;
  }
  const api = { build, mics, keyData };
  if (node) module.exports = api; else root.WjoinPackets = api;
})(typeof self !== 'undefined' ? self : this);
