/* Turns the events of the roaming models into frames. Keys, nonces and integrity codes are invented bytes, always the same. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, P = node ? require('./radio-packets.js') : root.RadioPackets, W = node ? require('./wire.js') : root.Wire, A = node ? require('./auth.js') : root.Auth, M = node ? require('./roam.js') : root.Roam, { le16 } = P;
  const MAC = { AP1: '02:00:00:00:a1:24', AP2: '02:00:00:00:a2:2c', AP3: '02:00:00:00:a3:30', Phone: '02:00:00:00:0b:0b', WLC: '02:00:00:00:98:01', AS: '02:00:00:00:99:20' };
  const IP = { wlc: '10.0.99.11', as: '10.0.99.20' }, SECRET = 'Example-secret-1', SSID = 'Corp', NAME = 'host/phone7.example.com', MDID = 0x2f14;
  const blob = (label, n) => { const o = []; for (let i = 0; o.length < n; i++) o.push(...A.md5(A.text(`${label} ${i}`))); return o.slice(0, n); };
  const brief = b => A.hexs(b.slice(0, 4)) + '…', RATES = [{ mbps: 6, basic: true }, { mbps: 9 }, { mbps: 12, basic: true }, { mbps: 18 }, { mbps: 24, basic: true }, { mbps: 36 }, { mbps: 48 }, { mbps: 54 }];
  const cap = p => p.f('Capabilities', 'ESS, privacy', le16(0x0011), 'An infrastructure network that encrypts.');
  const interval = p => p.f('Listen interval', 10, le16(10), 'How many beacons the phone may sleep through. The AP keeps frames for it at least that long.');
  const current = (p, ap) => p.f('Current AP', MAC[ap], W.mac(MAC[ap]), `This field is the difference between a reassociation and an association. It names ${ap}, the AP that the phone leaves.`);
  const status = (p, n = 0) => p.f('Status', n ? n : '0, success', le16(n), 'Zero means yes.');
  const h = (o, up, seq = 1) => ({ ch: M.CHANNEL[o.ap], signal: o.signal, to: up ? MAC[o.ap] : MAC.Phone, from: up ? MAC.Phone : MAC[o.ap], bssid: MAC[o.ap], seq, dur: 60 });

  /* 802.11k and 802.11v. One neighbor: BSSID, 4 bytes of information, operating class, channel, PHY type. */
  function neighbor(p, ap, pref) {
    const n = 13 + (pref ? 3 : 0); p.layer(`Neighbor ${ap}`, `channel ${M.CHANNEL[ap]}`, true);
    p.f('Element ID', 52, [52], 'Says that this is a neighbor report.'); p.f('Length', n, [n], 'Bytes that follow.');
    p.f('Neighbor BSSID', MAC[ap], W.mac(MAC[ap]), `The radio of ${ap}.`);
    p.f('Neighbor information', 'reachable, same security, same key domain', [0x0f, 0, 0, 0], 'Tells the phone that this AP uses the same security and shares keys with the current one.');
    p.f('Operating class', 115, [115], 'The channel block 36 to 48 with 20 MHz, in the numbering that is the same worldwide.');
    p.f('Channel', M.CHANNEL[ap], [M.CHANNEL[ap]], 'This is what saves the time. The phone listens here and skips all the other channels.');
    p.f('PHY type', '9, VHT', [9], '802.11ac.');
    if (pref) p.f('Preference', pref, [3, 1, pref], 'A candidate preference from 0 to 255. Higher is better, and 0 means “not this one”.');
  }
  const action = (p, cat, catName, n, name, token) => { p.f('Category', `${cat}, ${catName}`, [cat], 'Action frames are sorted by topic.'); p.f('Action', `${n}, ${name}`, [n], 'What this frame wants.'); p.f('Dialog token', token, [token], 'Pairs an answer with its request.'); };
  const probe = o => P.mgmt({ ...h({ ap: o.on, signal: o.signal }, true), to: 'ff:ff:ff:ff:ff:ff', bssid: 'ff:ff:ff:ff:ff:ff' }, 4, p => { P.ssid(p, SSID); P.rates(p, RATES); }).look('Receiver');
  const ask = o => P.mgmt(h(o, true), 13, p => action(p, 5, 'radio measurement', 4, 'neighbor report request', 3)).look('Action');
  const report = (o, list) => P.mgmt(h(o, false), 13, p => { action(p, 5, 'radio measurement', 5, 'neighbor report response', 3); list.forEach(ap => neighbor(p, ap)); }).look('Channel');
  const suggest = (o, to) => P.mgmt(h(o, false), 13, p => { action(p, 10, 'WNM', 7, 'BSS transition request', 5); p.f('Request mode', 'candidate list included', [1], 'Bit 0: a list follows. Bit 2 would be “disassociation imminent”, a warning that the AP will drop the client soon. It is off here, so this is only a suggestion.'); p.f('Disassociation timer', 0, le16(0), 'Not used without the warning.'); p.f('Validity interval', 200, [200], 'How long the list is good, in beacon intervals.'); neighbor(p, to, 255); }).look('Request mode');
  const answer = (o, to, ok) => P.mgmt(h(o, true), 13, p => { action(p, 10, 'WNM', 8, 'BSS transition response', 5); p.f('Status', ok ? '0, accept' : '1, reject', [ok ? 0 : 1], ok ? 'The phone agrees and names its target.' : 'The phone refuses and doesn’t have to say why. The controller counts this, and that count is how you find such clients.'); p.f('Termination delay', 0, [0], 'Not used.'); if (ok) p.f('Target BSSID', MAC[to], W.mac(MAC[to]), 'Where the phone will go. It may choose another AP than the suggested one.'); }).look('Status');
  function reassoc(o, from, { akm = [1], pmkid } = {}) {
    return P.mgmt(h(o, true, 2), 2, p => { cap(p); interval(p); current(p, from); P.ssid(p, SSID); P.rates(p, RATES); P.rsn(p, { akm, pmkids: pmkid ? [pmkid] : [] }); }).look(pmkid ? 'PMKID' : 'Current AP');
  }
  const beacon = (ap, signal) => P.mgmt({ ...h({ ap, signal }, false), to: 'ff:ff:ff:ff:ff:ff', dur: 0 }, 8, p => {
    p.f('Timestamp', 'clock of the AP', [0x40, 0x42, 0x0f, 0, 0, 0, 0, 0], 'Microseconds since the AP started. All clients set their clocks to it.'); p.f('Beacon interval', '100, or 102.4 ms', le16(100), 'In units of 1,024 microseconds. The phone measures about ten beacons a second, and this is how it notices that the AP gets weaker.'); cap(p);
    P.ssid(p, SSID); P.rates(p, RATES); P.rsn(p, { akm: [1] }); mde(p); }).look('Signal');
  /* The walk: key is 'number of the event, part'. */
  function walk(m, e) {
    const ap = e.ap, others = M.IDS.filter(x => x !== ap), sig = (id, t = e.t) => m.at(t).s[id], o = { ap, signal: sig(ap) };
    if (e.kind === 'roam') return [...(e.asked ? [{ part: 'yes', text: 'BSS transition response', sub: `Phone to ${e.from}, accepts`, make: () => answer({ ap: e.from, signal: sig(e.from) }, e.to, true) }] : []), { part: 'move', text: 'Reassociation request', sub: `Phone to ${e.to}`, make: () => reassoc({ ap: e.to, signal: e.signal }, e.from) }];
    if (['start', 'join'].includes(e.kind)) { const on = e.to || ap || m.steps[0].cur; return [{ part: 'beacon', text: 'Beacon', sub: `${on} to everybody`, make: () => beacon(on, sig(on)) }]; }
    if (e.kind === 'look') return m.k ? [{ part: 'ask', text: 'Neighbor request', sub: `Phone to ${ap}, 802.11k`, make: () => ask(o) }, { part: 'report', text: 'Neighbor report', sub: `${ap} to Phone, 802.11k`, make: () => report(o, others) }] : [{ part: 'probe', text: 'Probe request', sub: `Phone to all, channel ${M.CHANNEL[others[0]]}`, make: () => probe({ on: others[0], signal: sig(others[0]) }) }];
    if (e.kind === 'nag') return [{ part: 'nag', text: 'BSS transition request', sub: `${ap} to Phone, 802.11v`, make: () => suggest(o, e.to) }];
    if (e.kind === 'no') return [{ part: 'no', text: 'BSS transition response', sub: `Phone to ${ap}, refuses`, make: () => answer(o, e.to, false) }];
    return [];
  }

  /* The gap. */
  const KEY = { pmkid: blob('pmkid', 16), r0: blob('pmk-r0 name', 16), r1: blob('pmk-r1 name', 16), an: blob('anonce', 32), sn: blob('snonce', 32), state: blob('state', 8) }, R0 = 'wlc1.example.com';
  function mde(p) { p.layer('Mobility domain', W.hex(MDID, 4), true); p.f('Element ID', 54, [54], 'Says that this is the mobility domain element.'); p.f('Length', 3, [3], 'Bytes that follow.'); p.f('Mobility domain ID', W.hex(MDID, 4), le16(MDID), 'All APs that announce the same number share fast transition keys. A phone may use 802.11r only between them.'); p.f('FT capability', 'over the air', [0], 'Bit 0 would allow “over the DS”: the phone would talk to the new AP through its old one.'); }
  function fte(p, n) {
    const mic = n > 2, an = n > 1, r1 = W.mac(MAC.AP2), r0 = A.text(R0), gtk = n === 4 ? [0x01, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0, ...blob('gtk', 24)] : null;
    const len = 82 + (an ? 8 : 0) + 2 + r0.length + (gtk ? 2 + gtk.length : 0);
    p.layer('Fast transition', `${an ? 'both nonces' : 'the phone’s nonce'}${mic ? ', signed' : ''}`, true);
    p.f('Element ID', 55, [55], 'Says that this is the fast transition element.'); p.f('Length', len, [len], 'Bytes that follow.');
    p.f('MIC control', mic ? 'covers 3 elements' : 0, [0, mic ? 3 : 0], 'How many elements the integrity code protects.');
    p.f('FT integrity code', mic ? brief(blob('ftmic' + n, 16)) : 'empty', mic ? blob('ftmic' + n, 16) : Array(16).fill(0), mic ? 'Made with the new session key. Only somebody who holds the right key can compute it. The bytes shown are invented.' : 'Empty, because the session key doesn’t exist yet.');
    p.f('AP nonce', an ? brief(KEY.an) : 'empty', an ? KEY.an : Array(32).fill(0), 'A random number from AP2, used once.');
    p.f('Phone nonce', brief(KEY.sn), KEY.sn, 'A random number from the phone, used once. In a four-way handshake it would come in the second key message.');
    if (an) p.f('R1 key holder', MAC.AP2, [1, 6, ...r1], 'Who holds the key made for this AP. The phone needs this name to compute the same key.');
    p.f('R0 key holder', R0, [3, r0.length, ...r0], 'Who holds the first key, usually the controller where the phone logged in. AP2 asks there if it doesn’t have its own key yet.');
    if (gtk) p.f('Group key', 'encrypted', [2, gtk.length, ...gtk], 'The key for broadcasts in this cell, wrapped with the new session key.');
  }
  const ft = { akm: [3] }, sigs = { ap: 'AP2', signal: -62 };
  const auth = (up, alg, n, body) => P.mgmt(h(sigs, up, 1), 11, p => { p.f('Algorithm', alg ? '2, fast transition' : '0, open system', le16(alg), alg ? 'With 802.11r, the old authentication frame finally does something.' : 'No proof of anything.'); p.f('Transaction', n, le16(n), 'First or second frame of the pair.'); status(p); body?.(p); });
  const eapFrame = (up, e, shown, note) => P.open({ ch: 44, signal: -62, down: !up, client: MAC.Phone, bssid: MAC.AP2 }, 0x888e, 'EAPOL', p => {
    const b = A.eap(e); p.layer('802.1X', 'EAP packet'); p.f('Version', 2, [2], '802.1X-2004.'); p.f('Packet type', '0, EAP', [0], 'Carries one EAP message.'); p.f('Length', b.length, W.u16(b.length), 'Bytes that follow.');
    p.layer('EAP', { 1: 'request', 2: 'response', 3: 'success' }[e.code], true); p.f('Code', { 1: '1, request', 2: '2, response', 3: '3, success' }[e.code], [e.code], 'Requests come from the network, responses from the phone.'); p.f('Identifier', e.id, [e.id], 'An answer repeats the number of its question.'); p.f('EAP length', b.length, W.u16(b.length), 'The whole EAP message.');
    if (e.code < 3) { p.f('Type', '1, identity', [1], 'The question of who this is.'); if (e.data?.length) p.f('Identity', shown, e.data, note); }
  }).look(e.data?.length ? 'Identity' : 'Code');
  const REQ = blob('request', 16), RAD = { smac: MAC.WLC, dmac: MAC.AS, src: IP.wlc, dst: IP.as }, at = (type, name, bytes, note, shown) => ({ type, name, bytes, note, shown }), dash = m => m.toUpperCase().replace(/:/g, '-');
  function radius(code) {
    const id = code === 1 || code === 11 ? 40 : 40 + M.ROUNDS - 1, last = { type: 79, name: 'EAP-Message' };
    if (code === 1) return A.radius(RAD, { code, id, sport: 49205, secret: SECRET, auth: REQ, summary: 'Access-Request', attrs: [at(1, 'User-Name', A.text(NAME), 'Copied from the EAP identity.', NAME), at(4, 'NAS-IP-Address', [10, 0, 99, 11], 'The controller. The server sees it and never the AP.', IP.wlc), at(61, 'NAS-Port-Type', A.int(19), 'Wireless, 802.11.', '19, wireless'), at(30, 'Called-Station-Id', A.text(`${dash(MAC.AP2)}:${SSID}`), 'The radio of AP2 and the network name. In the server’s log, this is how you see on which AP a phone had to log in again.', `${dash(MAC.AP2)}:${SSID}`), at(31, 'Calling-Station-Id', A.text(dash(MAC.Phone)), 'The phone. Many of these within minutes mean that fast roaming isn’t working.', dash(MAC.Phone)), { ...last, bytes: A.eap({ code: 2, id: 1, type: 1, data: A.text(NAME) }), shown: 'identity', note: 'The phone’s answer, passed on as it is.' }] }).look('Called-Station-Id');
    const back = { smac: MAC.AS, dmac: MAC.WLC, src: IP.as, dst: IP.wlc }, mppe = (type, name, note) => at(26, name, A.vendor(311, type, [0x80 | type, 0x11, ...blob(name, 48)]), note, 'encrypted, 32-byte key');
    return A.radius(back, { code, id, dport: 49205, sport: 1812, secret: SECRET, reqAuth: code === 11 ? REQ : blob('last request', 16), attrs: code === 11 ? [at(24, 'State', KEY.state, 'The controller sends this back with its next request.'), { ...last, bytes: A.eap({ code: 1, id: 2, type: 13, data: [0x20] }), shown: 'EAP-TLS start', note: 'The first step of EAP-TLS. The certificates follow in the next messages.' }] : [at(1, 'User-Name', A.text(NAME), 'The name for this session.', NAME), mppe(16, 'MS-MPPE-Send-Key', 'The second half of the key material from TLS, hidden with the shared secret.'), mppe(17, 'MS-MPPE-Recv-Key', 'The master key (PMK), hidden with the shared secret. PMK caching, OKC and 802.11r all exist so that this message is needed only once.'), { ...last, bytes: A.eap({ code: 3, id: 9 }), shown: 'success', note: 'The controller passes this on to the phone.' }] }).look(code === 2 ? 'MS-MPPE-Recv-Key' : 'EAP-Message');
  }
  const rsnBytes = [0x30, 20, 1, 0, 0, 0x0f, 0xac, 4, 1, 0, 0, 0x0f, 0xac, 4, 1, 0, 0, 0x0f, 0xac, 1, 0, 0];
  function key(n) {
    const up = n % 2 === 0, o = { n, replay: n < 3 ? 1 : 2, ver: 2, nonce: n === 2 ? KEY.sn : n === 4 ? undefined : KEY.an, mic: n > 1 ? blob('mic' + n, 16) : undefined, data: n === 2 ? rsnBytes : n === 3 ? blob('group key', 56) : [], dataText: n === 2 ? 'the RSN element' : n === 3 ? '56 bytes, encrypted' : undefined };
    return P.open({ ch: 44, signal: -62, down: !up, client: MAC.Phone, bssid: MAC.AP2, seq: 5 + n }, 0x888e, 'EAPOL', p => P.key(p, o)).look('Key information');
  }
  const MAKE = {
    ft1: () => auth(true, 2, 1, p => { P.rsn(p, { ...ft, pmkids: [KEY.r0] }); mde(p); fte(p, 1); }).look('Phone nonce'), ft2: () => auth(false, 2, 2, p => { P.rsn(p, { ...ft, pmkids: [KEY.r0] }); mde(p); fte(p, 2); }).look('AP nonce'),
    ft3: () => P.mgmt(h(sigs, true, 2), 2, p => { cap(p); interval(p); current(p, 'AP1'); P.ssid(p, SSID); P.rates(p, RATES); P.rsn(p, { ...ft, pmkids: [KEY.r1] }); mde(p); fte(p, 3); }).look('FT integrity code'),
    ft4: () => P.mgmt(h(sigs, false, 2), 3, p => { cap(p); status(p); p.f('Association ID', 7, le16(7 | 0xc000), 'The phone’s number in this cell.'); P.rates(p, RATES); P.rsn(p, { ...ft, pmkids: [KEY.r1] }); mde(p); fte(p, 4); }).look('Group key'),
    auth1: () => auth(true, 0, 1).look('Algorithm'), auth2: () => auth(false, 0, 2).look('Status'), re1: () => reassoc(sigs, 'AP1'), re1k: () => reassoc(sigs, 'AP1', { pmkid: KEY.pmkid }),
    re2: () => P.mgmt(h(sigs, false, 2), 3, p => { cap(p); status(p); p.f('Association ID', 7, le16(7 | 0xc000), 'The phone’s number in this cell.'); P.rates(p, RATES); }).look('Status'),
    eap1: () => eapFrame(false, { code: 1, id: 1, type: 1 }), eap2: () => eapFrame(true, { code: 2, id: 1, type: 1, data: A.text(NAME) }, NAME, 'In clear text. The server uses it to find the right policy.'), eap3: () => eapFrame(false, { code: 3, id: 9 }),
    rad1: () => radius(1), rad2: () => radius(11), rad3: () => radius(2), key1: () => key(1), key2: () => key(2), key3: () => key(3), key4: () => key(4) };
  const wired = k => k.startsWith('rad');
  const api = { walk, MAKE, wired, MAC, MDID, SECRET };
  if (node) module.exports = api; else root.RoamPackets = api;
})(typeof self !== 'undefined' ? self : this);
