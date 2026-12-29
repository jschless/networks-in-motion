/* Turns the events of the 802.1X model into packets. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const A = node ? require('./auth.js') : root.Auth, M = node ? require('./dot1x.js') : root.Dot1x, D = node ? require('./dhcp-packets.js') : root.DhcpPackets;
  const MAC = { dev: '02:00:00:00:00:0a', port: '02:00:00:00:51:05', sw: '02:00:00:00:51:00', as: '02:00:00:00:99:20', PH: '02:00:00:00:00:70', A: '02:00:00:00:00:0a', B: '02:00:00:00:00:0b' };
  const IP = { sw: '10.0.99.2', as: '10.0.99.20' }, SECRET = 'Example-secret-1', TYPO = 'Example-secret-l';
  const unhex = s => s.match(/../g).map(x => parseInt(x, 16)), text = A.text;
  /* A real TLS 1.2 handshake with throwaway certificates for radius.example.com and pc7.example.com, recorded once with OpenSSL.
     inner is a real encrypted record from a PEAP tunnel. The leading EAP-TLS flags byte is added below. */
  const TLS = {
    server_tls: '160303005d0200005903035db6a72639fa2956d09510b8879a0a3d9a43b4375496296621bce81ae6d4433720afcfe40fd825738bf28b9edefc0b968e44cfa187575520461041cf2f3954e40fc02b000011ff01000100000b0004030001020017000016030301790b00017500017200016f3082016b30820110a003020102021439849f4635c570be90bc586bf8e882d7acdcb36e300a06082a8648ce3d04030230153113301106035504030c0a4578616d706c65204341301e170d3236313232393131343634395a170d3239313232383131343634395a301d311b301906035504030c127261646975732e6578616d706c652e636f6d3059301306072a8648ce3d020106082a8648ce3d03010703420004ca258e3a0a9883715d164160d628f88dc5847969cbdeda9257fcff3b8fb6d0e62dc5d963832471c1d2a3351731e7b9614c5f6e4dbc6fde80fef66f359bef8258a3363034301d0603551d110416301482127261646975732e6578616d706c652e636f6d30130603551d25040c300a06082b06010505070301300a06082a8648ce3d0403020349003046022100ad7e6c3728e93f9c49b3ec437b1bd79a0763598ff1f764f64e68b409746e8cf00221008fb1d868427b1aa85d41dcaccbf8192671b1a833a427cfa351ab77a7d164fb8716030300730c00006f03001d20c23912ac6f21e80e912eeafc40bcca209eb6d84e425275e9b61908961ce8260c040300473045022100930b10900d18059ad6248890e67974d62bca9cbdcbe4237598d54c2670028b8402201fffefd84873f595d04a5503b172c48873b7cea659254f2c75d35357c789e42416030300340d000030030102400028040305030603080708080809080a080b080408050806040105010601030303010302040205020602000016030300040e000000',
    client: '16030301710b00016d00016a000167308201633082010aa003020102021439849f4635c570be90bc586bf8e882d7acdcb36f300a06082a8648ce3d04030230153113301106035504030c0a4578616d706c65204341301e170d3236313232393131343634395a170d3239313232383131343634395a301a3118301606035504030c0f7063372e6578616d706c652e636f6d3059301306072a8648ce3d020106082a8648ce3d0301070342000418929379fed5aa8a016e1bf80a02cad5ee7cc8b235ae07e5dbcb2330a83f146585b1dd8b4a0751a60d3ca66466899ae873140b0c9ffc84929783ded7e955ce12a3333031301a0603551d1104133011820f7063372e6578616d706c652e636f6d30130603551d25040c300a06082b06010505070302300a06082a8648ce3d04030203470030440220223bb708fcc49aedd3d756438de3bedcd3b22f7a965a2cf908cc20511a42a15102200e0f4d0e66ebd5c378f89b6237072aaed9392dde8e4586afa4310c9e65e973d9160303002510000021208437b1fb6a107a6ddb89508df7582a0b3d0a665c418d38a64dc52d6ef3efec1416030300500f00004c040300483046022100c6e23e67c9ab3ab535249d149a17a346901beb3e36980b9fa49fd6b3f7cf1997022100b1d852c9124b008d3cd7c6c08c7067e79221ffc7c303bd523a801b4851621b9114030300010116030300284a125b5207d6ab69caae9e4bfb6ea9abc718ac30cc8c6d9e234e3d39bcad2db632f96c88e12b927d',
    server_peap: '160303005d02000059030388f4c3a8cfdfd35ab66e78d9c0b9535583d65c58d374b12fd049b40fc5ce93ee202a53274f607e40529363c98d2932b27057b24c5338c948c4b6f310377419b490c02b000011ff01000100000b0004030001020017000016030301790b00017500017200016f3082016b30820110a003020102021439849f4635c570be90bc586bf8e882d7acdcb36e300a06082a8648ce3d04030230153113301106035504030c0a4578616d706c65204341301e170d3236313232393131343634395a170d3239313232383131343634395a301d311b301906035504030c127261646975732e6578616d706c652e636f6d3059301306072a8648ce3d020106082a8648ce3d03010703420004ca258e3a0a9883715d164160d628f88dc5847969cbdeda9257fcff3b8fb6d0e62dc5d963832471c1d2a3351731e7b9614c5f6e4dbc6fde80fef66f359bef8258a3363034301d0603551d110416301482127261646975732e6578616d706c652e636f6d30130603551d25040c300a06082b06010505070301300a06082a8648ce3d0403020349003046022100ad7e6c3728e93f9c49b3ec437b1bd79a0763598ff1f764f64e68b409746e8cf00221008fb1d868427b1aa85d41dcaccbf8192671b1a833a427cfa351ab77a7d164fb8716030300720c00006e03001d202439718ea30bdc089a3a5c6b9e46e57a392ecb3616c6825abad6f02318639528040300463044022072bf9301d6818bdbe19a924738c763701935ad98d20b10612e70a235ce6e09a002200a46e55442ee939c988561adc560c219e4f09e717fca6d95049bf8d9fb28e6ee16030300040e000000',
    inner: '170303005452a7a1dd009b491eeab3324b2611b58ca7c586835d2664cbbb1a57fc5aa1bd3f7ef304a761aabe4cb513372299b42bd4fdc6624fd4c6f574b5da6d347ac2a2efa5e9544a28705793e9792237abf9d044c1044b83',
    alert: '15030300020230' };
  const BLOB = {
    server_tls: ['ServerHello, certificate, request for one', 'A flags byte, then TLS: the server’s hello, its certificate for radius.example.com, its key share and a request for the client’s certificate. The first byte would say whether more fragments follow.'],
    server_peap: ['ServerHello, certificate', 'A flags byte, then TLS: the server’s hello, its certificate for radius.example.com and its key share. PEAP doesn’t ask the client for a certificate.'],
    client: ['client certificate, signature', 'A flags byte, then TLS: the certificate for pc7.example.com, a key share and a signature over the handshake. The signature proves that the PC holds the private key.'],
    inner: ['encrypted', 'A flags byte, then one encrypted TLS record. Inside is the MSCHAPv2 answer. Only the PC and AS have the keys.'],
    alert: ['TLS alert, unknown CA', 'A flags byte, then a fatal TLS alert, number 48. The client didn’t find the signer of the server’s certificate in its list of trusted CAs.'] };

  /* e = { code, id, type, blob }, filled in with the bytes for this device. */
  function fill(e, dev) {
    if (e.code > 2) return e;
    if (e.type === 1) return e.code === 1 ? { ...e, data: [] } : { ...e, data: text(M.NAME[dev]), shown: M.NAME[dev], note: 'In clear text. A supplicant that uses a tunnel can send “anonymous” here and give the real name inside.' };
    const k = e.blob === 'server' ? 'server_' + dev : e.blob; return { ...e, data: [0, ...unhex(TLS[k])], shown: BLOB[k][0], note: BLOB[k][1] };
  }
  const frame = (down, e, start) => A.eapol({ smac: down ? MAC.port : MAC.dev }, start ? { type: 1 } : { e });
  function eapol(ev, dev) {
    if (ev.pkt.start) return frame(false, null, true).look('Type');
    const e = fill(ev.pkt.eap, dev), p = frame(ev.from === 'SW1', e), L = p.layers, dst = L[0].fields.find(f => f.n === 'Destination');
    dst.note = 'A reserved group address. Switches don’t forward it, so 802.1X stays between the device and its own switch port.';
    return p.look(e.code > 2 ? 'Code' : e.data.length ? 'Data' : e.type === 1 ? 'Type' : 'Code');
  }

  const dash = m => m.toUpperCase().replace(/:/g, '-'), seed = s => A.md5(text(s));
  const at = (type, name, bytes, note, shown) => ({ type, name, bytes, note, shown });
  const eapParts = e => { const b = A.eap(e), out = []; for (let i = 0; i < b.length; i += 253) out.push(b.slice(i, i + 253)); return out.map((x, i) => at(79, 'EAP-Message', x, i ? 'The next piece. The receiver joins all EAP-Message attributes in order.' : out.length > 1 ? `The first of ${out.length} pieces, because an attribute holds 253 bytes at most. Together they are the EAP message exactly as it was on the cable.` : 'The EAP message exactly as it is on the cable. The switch adds nothing and reads nothing.', e.code > 2 ? (e.code === 3 ? 'Success' : 'Failure') : out.length > 1 ? `piece ${i + 1} of ${out.length}, ${x.length} bytes` : e.shown)); };
  /* o = { id, mac, user, mab, eap, state, typo } */
  const authOf = o => seed(`request ${o.id} ${o.mac}`);
  function request(o) {
    const auth = authOf(o), secret = o.typo ? TYPO : SECRET, m = dash(o.mac);
    const p = A.radius({ smac: MAC.sw, dmac: MAC.as, src: IP.sw, dst: IP.as }, { code: 1, id: o.id, sport: 49205, dport: 1812, secret, auth, summary: `Access-Request, ${o.user}`, attrs: [
      at(1, 'User-Name', text(o.user), o.mab ? 'The MAC address, because the device gave no name. Each vendor writes it differently, and the server must expect the same form.' : 'Copied from the EAP identity, so that the server can route the request without opening EAP.', o.user),
      ...(o.mab ? [at(2, 'User-Password', A.password(o.user, secret, auth), 'The MAC address again, hidden with the shared secret. It is no secret at all.', 'the MAC address, hidden')] : []),
      at(6, 'Service-Type', A.int(o.mab ? 10 : 2), o.mab ? 'Call Check is how a Cisco switch says that this is MAB. A server should accept a MAC address as a password only with this value.' : 'Framed: a network session, not an administrator’s login.', o.mab ? '10, Call Check' : '2, Framed'),
      at(4, 'NAS-IP-Address', [10, 0, 99, 2], 'The switch. NAS means network access server, the RADIUS name for the authenticator.', IP.sw),
      at(87, 'NAS-Port-Id', text('GigabitEthernet1/0/5'), 'The port, so that policy and logs can say where the device is.', 'GigabitEthernet1/0/5'),
      at(61, 'NAS-Port-Type', A.int(15), 'Ethernet. A wireless controller sends 19. Policy often starts with this.', '15, Ethernet'),
      at(31, 'Calling-Station-Id', text(m), 'The device’s MAC address. The server uses it to find the session again.', m),
      ...(o.eap ? eapParts(o.eap) : []), ...(o.state ? [at(24, 'State', o.state, 'Copied from the last Challenge. It tells the server which conversation this belongs to.')] : [])] });
    if (o.typo) { const f = p.layers.flatMap(l => l.fields).find(x => x.n === 'Message-Authenticator'); f.note = 'Computed with the mistyped secret. The server computes another value, so it must drop the packet, and it sends nothing back.'; return p.look('Message-Authenticator'); }
    return p.look(o.mab ? 'User-Name' : 'EAP-Message');
  }
  /* o = the request it answers, plus { code, vlan, acl, voice, reply (EAP), state } */
  function answer(o) {
    const V = String(o.vlan), p = A.radius({ smac: MAC.as, dmac: MAC.sw, src: IP.as, dst: IP.sw }, { code: o.code, id: o.id, sport: 1812, dport: 49205, secret: SECRET, reqAuth: authOf(o), summary: A.CODES[o.code] + (o.code === 2 && o.vlan ? `, VLAN ${V}` : ''), attrs: [
      ...(o.code === 2 ? [at(1, 'User-Name', text(o.user), 'The name to show for this session on the switch.', o.user)] : []),
      ...(o.code === 2 && o.vlan ? [at(64, 'Tunnel-Type', [0, 0, 0, 13], 'VLAN. All three tunnel attributes must be there, or the switch ignores the VLAN.', '13, VLAN'), at(65, 'Tunnel-Medium-Type', [0, 0, 0, 6], 'IEEE 802, which means Ethernet.', '6, 802'), at(81, 'Tunnel-Private-Group-ID', text(V), 'The VLAN, by number or by name. It must exist on the switch, or the authorization fails.', V)] : []),
      ...(o.voice ? [at(26, 'Cisco-AVPair', A.vendor(9, 1, text('device-traffic-class=voice')), 'Puts the device into the voice domain. Without it, a multi-domain port counts the phone as the data device.', 'device-traffic-class=voice')] : []),
      ...(o.acl ? [at(26, 'Cisco-AVPair', A.vendor(9, 1, text('ACS:CiscoSecure-Defined-ACL=#ACSACL#-IP-PERMIT_ALL-5f3a1c20')), 'Only the name of a downloadable ACL. The switch asks for its lines in a second request.', 'ACL PERMIT_ALL')] : []),
      ...(o.code === 11 ? [at(24, 'State', o.state, 'The switch sends this back with its next request.')] : []),
      ...(o.reply ? eapParts(o.reply) : [])] });
    return p.look(o.vlan ? 'Tunnel-Private-Group-ID' : o.acl || o.voice ? 'Cisco-AVPair' : o.code === 11 ? 'EAP-Message' : 'Code');
  }
  const STATE = seed('conversation 1');
  function join(m, k) {
    const e = m.ev[k], x = e.pkt, dev = m.o.dev;
    if (x.dhcp) return discover(130);
    if (!x.rad) return eapol(e, dev);
    const o = { id: x.id, mac: MAC.dev, user: M.NAME[dev], mab: dev === 'mab', typo: m.o.fault === 'secret' }, ea = x.eap && fill(x.eap, dev);
    return x.rad === 1 ? request({ ...o, eap: ea, state: x.id > 21 ? STATE : null }) : answer({ ...o, code: x.rad, vlan: x.vlan, reply: ea, state: STATE });
  }
  /* The last request and its answer for one device of the second figure. */
  function check(a, reply) {
    const mab = a.how === 'mab', mac = MAC[a.d], user = mab ? mac.replace(/:/g, '') : `host/pc${a.d === 'A' ? 7 : 8}.example.com`, o = { id: 40 + 'PH,A,B'.split(',').indexOf(a.d), mac, user, mab };
    if (!reply) return request({ ...o, eap: mab ? null : { code: 2, id: 4, type: 13, data: [0], shown: 'EAP-TLS, empty' }, state: mab ? null : STATE });
    return answer({ ...o, code: a.ok ? 2 : 3, vlan: a.vlan, acl: a.acl, voice: a.voice, reply: mab ? null : { code: 3, id: 4 } });
  }
  function discover(secs) { const p = D.build({ smac: MAC.dev, dmac: 'ff:ff:ff:ff:ff:ff', src: '0.0.0.0', dst: '255.255.255.255', ttl: 64, sport: 68, dport: 67, d: { type: 'Discover', hops: 0, xid: 0x3d1e5a01, secs: Math.floor(secs), bcast: false, ciaddr: '0.0.0.0', yiaddr: '0.0.0.0', giaddr: '0.0.0.0' } }).look('Source'); p.layers[0].fields.find(f => f.n === 'Source').note = 'The device’s own MAC address. MAB needs nothing else from this frame.'; return p; }
  /* The third figure: one entry of the log. */
  function timed(m, x) {
    const o = { id: 21, mac: MAC.dev, user: M.NAME.mab, mab: true };
    return x.kind === 'eap' ? eapol({ from: 'SW1', pkt: { eap: { code: 1, id: 1, type: 1 } } }, 'mab') : x.kind === 'dhcp' ? discover(x.t % 360) : x.kind === 'mab' ? request(o) : answer({ ...o, code: 2, ...(m.o.start === 'low' ? { acl: true } : { vlan: M.VLAN.mab }) });
  }
  const api = { join, check, timed, SECRET, TYPO, MAC, IP };
  if (node) module.exports = api; else root.Dot1xPackets = api;
})(typeof self !== 'undefined' ? self : this);
