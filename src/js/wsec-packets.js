/* Frames for the wireless security chapter. The random numbers, keys and codes are invented. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, P = node ? require('./radio-packets.js') : root.RadioPackets, A = node ? require('./auth.js') : root.Auth, M = node ? require('./wsec.js') : root.Wsec;
  const MAC = { AP1: '02:00:00:00:a1:36', P: '02:00:00:00:0b:0b', Phone: '02:00:00:00:0b:0b', X: '02:00:00:00:ee:36', S: '02:00:00:00:0c:01', E: '02:00:00:00:0c:03', N: '02:00:00:00:0c:04' }, ALL = 'ff:ff:ff:ff:ff:ff', LAN = '02:00:00:00:00:01', CH = 36;
  const le16 = P.le16, chars = s => [...s].map(c => c.charCodeAt(0));
  const junk = (seed, n) => { let s = seed * 7919 + 17; return Array.from({ length: n }, () => ((s = (s * 1103515245 + 12345) % 2147483648), (s >> 12) & 255)); };
  const AKM = { 2: 'PSK', 5: '802.1X with SHA-256', 8: 'SAE', 18: 'OWE' }, WHAT = { 2: 'WPA2-Personal. The master key is computed from the passphrase and the network name, and nothing else.', 5: 'WPA3-Enterprise. The master key comes from the EAP login.', 8: 'WPA3-Personal. The passphrase only takes part in making a fresh master key.', 18: 'Enhanced Open. A key without any login.' };

  function rsn(p, akm, mfp) {
    const s = n => [0, 0x0f, 0xac, n], len = 16 + 4 * akm.length;
    p.layer('RSN', `CCMP, ${akm.map(a => AKM[a]).join(' or ')}`, true);
    p.f('Element ID', 48, [48], 'RSN means Robust Security Network. A beacon offers with this element, and an association request picks from the offer.'); p.f('Length', len, [len], 'Bytes that follow.'); p.f('RSN version', 1, le16(1), 'There is only one.');
    p.f('Group cipher', 'CCMP', s(4), 'Encrypts broadcasts. All clients share this key.'); p.f('Pairwise cipher count', 1, le16(1), 'Ciphers offered for a single client.'); p.f('Pairwise cipher', 'CCMP', s(4), 'AES in CCM mode. WPA2 and WPA3 both use it. What differs is where the key comes from.');
    p.f('AKM count', akm.length, le16(akm.length), 'AKM means authentication and key management.'); for (const a of akm) p.f('AKM suite', `${a}, ${AKM[a]}`, s(a), WHAT[a]);
    p.f('RSN capabilities', `management frame protection ${mfp === 'no' ? 'off' : mfp}`, le16({ no: 0, capable: 0x80, required: 0xc0 }[mfp]), 'Two bits: capable and required. If either side requires protection and the other can’t do it, the join fails.');
  }
  const H2E = p => P.element(p, 244, 'RSN extension', 'hash-to-element', [0x20], 'Says that the sender knows the newer way to turn a passphrase into a point on the curve.');
  const rates = (p, only) => P.element(p, 1, 'Supported rates', `6 (required), 12, 24${only ? ', and marker 123' : ''}`, [0x8c, 0x18, 0x30, ...(only ? [0xfb] : [])], only ? 'In Mb/s. The last one isn’t a rate. A client that can’t do hash-to-element sees a required rate it doesn’t know and stays away.' : 'In Mb/s.');
  const pub = (p, seed) => P.element(p, 255, 'OWE Diffie-Hellman parameter', 'group 19, public number', [32, 19, 0, ...junk(seed, 32)], 'The type, the group (19 is the 256-bit curve P-256) and the public number. The matching secret never leaves the sender.', true);
  const base = (signal, from, to, bssid = MAC.AP1, x) => ({ ch: CH, signal, from, to, bssid, ...x });

  const beacon = (h, { ssid, akm, mfp, h2e, only }) => P.mgmt({ ...h, to: ALL }, 8, p => {
    p.layer('Beacon', 'fixed fields'); p.f('Timestamp', 1, [1, 0, 0, 0, 0, 0, 0, 0], 'The clock of the cell, in microseconds.'); p.f('Beacon interval', '100 TU', le16(100), 'About 102 milliseconds.');
    p.f('Capabilities', akm ? 'AP, privacy' : 'AP', le16(akm ? 0x11 : 1), akm ? 'The privacy bit says that data frames are encrypted.' : 'The privacy bit is 0: data frames aren’t encrypted.');
    P.ssid(p, ssid); rates(p, only); if (akm) rsn(p, akm, mfp); if (h2e) H2E(p);
  }).look(akm ? 'AKM suite' : 'Capabilities');
  const ask = (h, { ssid, akm, mfp, owe, h2e }) => P.mgmt(h, 0, p => {
    p.layer('Association request', 'fixed fields'); p.f('Capabilities', akm ? 'privacy' : 0, le16(akm ? 0x11 : 1), 'What the client supports.'); p.f('Listen interval', 10, le16(10), 'How many beacons the client may sleep through.');
    P.ssid(p, ssid); rates(p); if (akm) rsn(p, [akm], mfp); if (h2e) H2E(p); if (owe) pub(p, 41);
  }).look(owe ? 'OWE Diffie-Hellman parameter' : akm ? 'RSN capabilities' : 'SSID');
  const answer = (h, { status, owe }) => P.mgmt(h, 1, p => {
    p.layer('Association response', 'fixed fields', true); p.f('Capabilities', 'AP, privacy', le16(0x11), 'What the AP supports.');
    p.f('Status', { 0: '0, success', 30: '30, refused for now', 31: '31, management frame policy' }[status], le16(status), { 0: 'The client is in.', 30: 'The AP already has a protected session with this address and checks it first.', 31: 'One side requires protected management frames and the other can’t do them.' }[status]);
    p.f('Association ID', status ? 0 : 1, le16(status ? 0 : 0xc001), 'The number of this client on the AP.'); rates(p);
    if (status === 30) P.element(p, 56, 'Timeout interval', 'come back after 1000 TU', [3, ...P.le32(1000)], 'Type 3 is the association comeback time. 1000 time units are about a second.', true);
    if (owe) { rsn(p, [18], 'required'); pub(p, 43); }
  }).look(owe ? 'OWE Diffie-Hellman parameter' : 'Status');
  const sae = (h, step, seed) => P.mgmt(h, 11, p => {
    p.layer('Authentication', step === 1 ? 'SAE commit' : 'SAE confirm', true); p.f('Algorithm', '3, SAE', le16(3), 'Simultaneous authentication of equals. An open network and WPA2 use 0 here, which checks nothing.'); p.f('Transaction', step, le16(step), '1 is commit, 2 is confirm. Both sides send both.');
    p.f('Status', step === 1 ? '126, hash-to-element' : '0, success', le16(step === 1 ? 126 : 0), step === 1 ? 'Not an error. It says that the sender uses hash-to-element.' : 'No objection.');
    if (step === 1) { p.f('Group', '19, P-256', le16(19), 'The curve. Every WPA3 device knows this one.'); p.f('Scalar', '32 bytes', junk(seed, 32), 'The sum of two secret numbers. Without one of them, it tells nothing.'); p.f('Element', '64 bytes', junk(seed + 1, 64), 'A point on the curve that hides the passphrase behind a secret number. Every possible passphrase fits it equally well.'); }
    else { p.f('Send-confirm', 1, le16(1), 'Counts repeats.'); p.f('Confirm', '32 bytes', junk(seed, 32), 'A keyed hash over the whole exchange. The key depends on both secrets, so only the two ends can compute or check it.'); }
  }).look(step === 1 ? 'Element' : 'Confirm');
  const goodbye = h => P.mgmt(h, 12, p => { p.layer('Deauthentication', 'reason 7', true); p.f('Reason', '7, not associated', le16(7), '“You sent data, but I don’t know you.” An AP that has lost its state says exactly this. Nothing in this frame proves who wrote it.'); }).look('Reason');
  const ccmp = (p, pn, n, seed, what) => { p.layer('CCMP', 'encrypted', true); p.f('Packet number', pn, [pn & 255, pn >> 8, 0, 0x20, 0, 0, 0, 0], 'Counts up with every frame, so an old one can’t be replayed.'); p.f('Encrypted body', `${n} bytes`, junk(seed, n), what); p.f('Integrity check', '8 bytes', junk(seed + 5, 8), 'Only somebody with the session key can compute it. A forged or changed frame fails here.'); };
  /* An SA Query is an action frame: category 8, action 0 or 1, and a transaction number of two bytes. */
  const query = (h, pn, reply) => P.mgmt({ ...h, protect: true }, 13, p => ccmp(p, pn, 4, pn, `Four bytes: category 8 for SA Query, action ${reply ? '1 for response' : '0 for request'}, and a random number of two bytes that ${reply ? 'repeats the one in the request' : 'the answer must repeat'}. A capture shows only that this was a protected action frame.`)).look('Encrypted body');
  function sealed({ signal, down, client, bssid = MAC.AP1, seq, n, what }) {
    const p = new W.Packet(); P.radiotap(p, { ch: CH, signal, rate: { mbps: 24 } });
    p.layer('802.11 QoS data', down ? `${bssid} → ${client}` : `${client} → ${bssid}`); const at = p.bytes.length;
    p.f('Frame type', 'data, QoS data', [0x88], 'Version 0, type 2, subtype 8.'); p.f('Frame flags', `${down ? 'from' : 'to'} the AP, protected`, [down ? 0x42 : 0x41], 'The protected bit is 1: the body is encrypted.'); p.f('Duration', '44 µs', le16(44), 'How long the air stays reserved after this frame.');
    p.f('Receiver', down ? client : bssid, W.mac(down ? client : bssid), 'Addresses are never encrypted. A listener can count devices and see who is busy.'); p.f('Transmitter', down ? bssid : client, W.mac(down ? bssid : client), 'The radio that sent this frame.'); p.f(down ? 'Source' : 'Destination', LAN, W.mac(LAN), 'The other end behind the AP, here the gateway.');
    p.f('Sequence number', seq, le16(seq << 4), 'Lets the receiver throw away a copy.'); p.f('QoS control', 'best effort', le16(0), 'The access category.');
    ccmp(p, seq, n, seq + 60, what); P.fcs(p, at); return p.look('Encrypted body');
  }
  const eapol = (h, e, open) => P.open(h, 0x888e, 'EAPOL', p => {
    const b = A.eap(e), T = { 1: 'Identity', 13: 'EAP-TLS' };
    p.layer('802.1X', 'EAP packet'); p.f('Version', 2, [2], '802.1X-2004.'); p.f('Type', '0, EAP packet', [0], 'Carries one EAP message.'); p.f('Length', b.length, W.u16(b.length), 'Bytes that follow.');
    p.layer('EAP', open, true); p.f('Code', { 1: '1, request', 2: '2, response', 3: '3, success' }[e.code], [e.code], 'Requests come from the network side.'); p.f('Identifier', e.id, [e.id], 'Pairs a response with its request.'); p.f('Length', b.length, W.u16(b.length), 'The whole EAP message.');
    if (e.code < 3) { p.f('Type', `${e.type}, ${T[e.type]}`, [e.type], 'The method, or 1 for the question of who this is.'); p.f('Data', e.shown, e.data, e.note); }
  }).look(e.code < 3 ? 'Data' : 'Code');
  const DNSLEN = 28 + 12 + M.SITE.length + 2 + 4 + 16;
  const dnsBody = p => {
    p.layer('DNS', `answer: ${M.SITE}`, true); const q = [...M.SITE.split('.').flatMap(l => [l.length, ...chars(l)]), 0];
    p.f('Transaction ID', '0x1a2b', [0x1a, 0x2b], 'Pairs the answer with the question.'); p.f('Flags', 'response, no error', [0x81, 0x80], 'An answer from a resolver.'); p.f('Counts', '1 question, 1 answer', [0, 1, 0, 1, 0, 0, 0, 0], 'What follows.');
    p.f('Question', M.SITE, [...q, 0, 1, 0, 1], 'The name that P looked up, in plain text.'); p.f('Answer', '203.0.113.80', [0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 1, 0x2c, 0, 4, 203, 0, 113, 80], 'The address of the site, valid for 300 seconds.');
  };
  const dnsOpen = signal => P.open({ ch: CH, signal, down: true, client: MAC.P, bssid: MAC.AP1, peer: LAN, seq: 9 }, 0x800, 'IPv4', p => W.udpOn(p, { src: '10.0.10.1', dst: '10.0.10.55' }, { sport: 53, dport: 53124, name: 'client' }, dnsBody)).look('Question');

  /* Figure 1. e is an event of Wsec.listen(). */
  function heard(m, e) {
    const net = M.NETS[m.net], s = m.sig[e.from], up = e.from === 'P', h = base(s, MAC[e.from], MAC[e.to], MAC.AP1, { seq: 5 + m.ev.indexOf(e) }), o = { ch: CH, signal: s, down: !up, client: MAC.P, bssid: MAC.AP1, seq: 5 + m.ev.indexOf(e) }, mfp = m.net === 'wpa2' ? 'capable' : 'required', ver = { wpa2: 2, ent: 3 }[m.net] || 0;
    const key = n => P.open(o, 0x888e, 'EAPOL', p => P.key(p, { n, ver, replay: n === 3 ? 2 : 1, nonce: junk(n === 2 ? 72 : 71, 32), mic: n === 1 ? undefined : junk(80 + n, 16), data: n === 3 ? junk(90, 56) : [] })).look(n === 1 ? 'Nonce' : 'Integrity code');
    switch (e.id) {
      case 'beacon': return beacon(h, { ssid: net.ssid, akm: net.akm && [net.akm], mfp, h2e: m.net === 'wpa3' });
      case 'join': return ask(h, { ssid: net.ssid, akm: net.akm, mfp: 'capable', owe: m.net === 'owe', h2e: m.net === 'wpa3' });
      case 'dh': return answer(h, { status: 0, owe: true });
      case 'commitP': return sae(h, 1, 51); case 'commitA': return sae(h, 1, 53); case 'confirmP': return sae(h, 2, 55); case 'confirmA': return sae(h, 2, 57);
      case 'name': return eapol(o, { code: 2, id: 1, type: 1, data: chars(M.OUTER), shown: M.OUTER, note: 'The outer identity, readable by everyone. It only has to lead to the right server. The real name can stay inside the tunnel.' }, 'response, identity');
      case 'tls': return eapol(o, { code: 1, id: 2, type: 13, data: [0x20], shown: 'start', note: 'The start flag. The TLS handshake follows in messages like this one.' }, 'request, EAP-TLS');
      case 'proof': return eapol(o, { code: 2, id: 6, type: 13, data: [0, 0x14, 3, 3, 0, 1, 1, 0x16, 3, 3, 0, 40, ...junk(33, 40)], shown: 'finished, encrypted', note: 'The end of the client’s TLS 1.2 handshake. It proves the private key without showing it.' }, 'response, EAP-TLS');
      case 'success': return eapol(o, { code: 3, id: 7 }, 'success');
      case 'm1': return key(1); case 'm2': return key(2); case 'm3': return key(3);
      case 'dns': return m.net === 'open' ? dnsOpen(s) : sealed({ signal: s, down: true, client: MAC.P, seq: 9, n: DNSLEN + 8, what: 'A DNS answer, but a listener sees only its length. The bytes shown are invented.' });
    }
  }
  /* Figure 2. What the capture card beside the phone or the AP receives. The stranger is a little stronger than the real sender. */
  function managed(m, e) {
    const from = e.from === 'Stranger' ? (e.to === 'Phone' ? 'AP1' : 'Phone') : e.from, s = e.from === 'Stranger' ? -48 : -61, i = m.ev.indexOf(e), h = base(s, MAC[from], MAC[e.to], MAC.AP1, { seq: 20 + i }), k = e.pkt;
    if (k.kind === 'assoc') return ask(h, { ssid: 'Corp', akm: 2, mfp: k.mfp }); if (k.kind === 'answer') return answer(h, { status: k.status });
    if (k.kind === 'deauth') return goodbye(h); if (k.kind === 'query') return query(h, 300 + i, /response/.test(e.label));
    return sealed({ signal: s, down: false, client: MAC.Phone, seq: 40 + i, n: 80, what: 'Ordinary data, encrypted with a key that AP1 no longer has.' });
  }
  /* Figure 3. */
  function mixed(m, e, reply) {
    const n = M.MODE[m.mode], only = n.h2e, mfp = { off: 'no', optional: 'capable', required: 'required' }[m.pmf], x = e.id === 'twin';
    if (x || e.id === 'beacon') return beacon(base(x ? -45 : -55, MAC[e.from], ALL, MAC[e.from]), { ssid: 'Corp', akm: x ? [2] : [...n.akm].sort((a, b) => a - b), mfp: x ? 'no' : mfp, h2e: !x && n.akm.includes(8), only: !x && only });
    const c = M.CLIENT[e.client], to = MAC[e.to || 'AP1'];
    if (reply) return answer(base(-55, to, MAC[e.client], to), { status: e.r.ok ? 0 : 31 });
    const akm = e.fall ? 2 : e.r.ok ? e.r.akm : 2; return ask(base(-58, MAC[e.client], to, to), { ssid: 'Corp', akm, mfp: c.pmf && !e.fall ? 'capable' : 'no', h2e: akm === 8 && c.h2e });
  }
  const api = { MAC, heard, managed, mixed };
  if (node) module.exports = api; else root.WsecPackets = api;
})(typeof self !== 'undefined' ? self : this);
