/* RADIUS, DHCP and ARP packets for the policy server figures. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, A = node ? require('./auth.js') : root.Auth, M = node ? require('./ise.js') : root.Ise;
  const S1 = { mac: '02:00:00:00:51:63', ip: M.S1 }, NAC = { mac: '02:00:00:00:99:10', ip: M.NAC }, SVI = '02:00:00:00:51:90', P = M.DEVICES.printer.mac;
  /* Invented keys. IOS has one for logins and a second one for changes. */
  const SECRET = 'Example-login-key', COA = 'Example-coa-key', WRONG = 'Example-old-key', SPORT = 50212;
  const up = { smac: S1.mac, dmac: NAC.mac, src: S1.ip, dst: NAC.ip }, down = { smac: NAC.mac, dmac: S1.mac, src: NAC.ip, dst: S1.ip };
  const rnd = n => Array.from({ length: 16 }, (_, i) => (n * 73 + i * 151 + (i * i * 29 ^ n)) & 255);
  const dash = m => m.toUpperCase().replace(/:/g, '-'), bare = m => m.replace(/:/g, '');
  const at = (type, name, shown, bytes, note) => ({ type, name, shown, bytes, note }), str = (type, name, s, note) => at(type, name, s, A.text(s), note), num = (type, name, n, word, note) => at(type, name, word ? `${n}, ${word}` : n, A.int(n), note);
  const av = (s, note) => at(26, 'Cisco-AVPair', s, A.vendor(9, 1, A.text(s)), note);
  const sid = n => '0A006302' + ('0000001' + (n + 1)).slice(-8) + (n === 1 ? '05A2C410' : '05A311F8'), acct = n => '0000001' + (n + 1);
  const session = (n, note) => av('audit-session-id=' + sid(n), note || 'Cisco’s name for this session: the switch’s address in hex, a counter and a time. It is the same in every message about the session.');
  const who = (d, wifi) => [
    at(4, 'NAS-IP-Address', S1.ip, W.ip(S1.ip), 'Which switch is asking. The server also uses it to find its record of the switch.'),
    num(61, 'NAS-Port-Type', wifi ? 19 : 15, wifi ? 'wireless 802.11' : 'Ethernet', 'The kind of port. Policy sets often test this.'),
    ...(wifi ? [] : [str(87, 'NAS-Port-Id', 'GigabitEthernet1/0/1', 'Where the device is plugged in.')]),
    str(31, 'Calling-Station-Id', dash(d.mac), 'The device’s MAC address. Profiling begins here, because the first half names the maker.')];

  function request(dev, { id = 11, n = 1 } = {}) {
    const d = M.DEVICES[dev], auth = rnd(id), mab = d.method === 'mab', name = mab ? bare(d.mac) : d.id;
    return A.radius(up, { code: 1, id, sport: SPORT, dport: 1812, secret: SECRET, auth, summary: `Access-Request, ${mab ? 'MAB' : '802.1X'}`, attrs: [
      str(1, 'User-Name', name, mab ? 'With MAB there is no user, so the switch uses the MAC address.' : 'From the first EAP message. The method proves it later.'),
      ...(mab ? [at(2, 'User-Password', 'hidden: the MAC again', A.password(name, SECRET, auth), 'The password is the same MAC address, so it proves nothing.')] : []),
      num(6, 'Service-Type', mab ? 10 : 2, mab ? 'Call Check' : 'Framed', mab ? 'This value tells the server that it is MAB, and not a user who happens to have a MAC address for a name.' : 'A normal 802.1X login.'),
      ...who(d, M.port(d) === 'wireless'), session(n), ...(mab ? [] : [at(79, 'EAP-Message', 'Response, Identity', A.eap({ code: 2, id: 1, type: 1, data: A.text(d.id) }), 'The EAP message from the device, passed on unchanged.')])] }).look('Service-Type');
  }
  /* r: { vlan, dacl, sgt, url } */
  function accept(r, { id = 11, n = 1, eap, auth = rnd(id) } = {}) {
    const url = `https://${NAC.ip}:8443/portal/gateway?sessionId=${sid(n)}&action=cwa`;
    return A.radius(down, { code: 2, id, sport: 1812, dport: SPORT, secret: SECRET, reqAuth: auth, summary: `Access-Accept, VLAN ${r.vlan}`, attrs: [
      at(64, 'Tunnel-Type', '13, VLAN', [0, 0, 0, 13], 'The next three belong together. The switch needs all of them, or it ignores the VLAN.'),
      at(65, 'Tunnel-Medium-Type', '6, 802', [0, 0, 0, 6], 'Ethernet.'),
      str(81, 'Tunnel-Private-Group-ID', String(r.vlan), 'The VLAN, by number or name. It must exist on the switch.'),
      ...(r.dacl ? [av(`ACS:CiscoSecure-Defined-ACL=#ACSACL#-IP-${r.dacl}-5f3c2a10`, 'The name of a downloadable ACL. The switch fetches its lines with a second request and applies them to this session. The number at the end changes when somebody edits the list.')] : []),
      ...(r.sgt ? [av(`cts:security-group-tag=${r.sgt.toString(16).padStart(4, '0')}-00`, `Security group tag ${r.sgt}, in hex. Devices that understand tags can filter by group and not by address.`)] : []),
      ...(r.url ? [av('url-redirect-acl=NAC-REDIRECT', 'The name of an ACL that must already be on the switch. It picks the traffic to redirect.'), av('url-redirect=' + url, 'Where the browser is sent. The session ID in the address lets the server find this device again after the login.')] : []),
      ...(eap ? [at(79, 'EAP-Message', 'Success', A.eap({ code: 3, id: 9 }), 'The switch passes this to the device.')] : [])] }).look('Tunnel-Private-Group-ID');
  }
  const reject = (id, eap, auth = rnd(id)) => A.radius(down, { code: 3, id, sport: 1812, dport: SPORT, secret: SECRET, reqAuth: auth, summary: 'Access-Reject', attrs: eap ? [at(79, 'EAP-Message', 'Failure', A.eap({ code: 4, id: 9 }), 'The switch passes this to the device.')] : [] });

  const account = (id, n) => A.radius(up, { code: 4, id, sport: SPORT + 1, dport: 1813, secret: SECRET, summary: 'Accounting-Request, Start', attrs: [
    num(40, 'Acct-Status-Type', 1, 'Start', 'Start, interim update or stop. A session without updates is forgotten by the server sooner or later.'),
    str(44, 'Acct-Session-Id', acct(n), 'The standard’s name for the session. A disconnect usually carries it.'),
    str(1, 'User-Name', bare(P), 'The same name as in the login.'), ...who(M.DEVICES.printer), session(n)] }).look('Acct-Status-Type');

  /* m: { act, id, port, bad, stale } */
  function coa(m) {
    const kill = m.act === 'kill', cmd = { reauth: 'subscriber:command=reauthenticate', bounce: 'subscriber:command=bounce-host-port' }[m.act];
    return A.radius(down, { code: kill ? 40 : 43, id: m.id, sport: 41700, dport: m.port, secret: m.bad ? WRONG : COA, attrs: [
      at(4, 'NAS-IP-Address', S1.ip, W.ip(S1.ip), 'The switch this is meant for.'),
      str(31, 'Calling-Station-Id', dash(P), 'Which device. The switch needs at least one attribute that finds the session.'),
      ...(kill ? [str(44, 'Acct-Session-Id', acct(1), 'Which session, by the ID from accounting.')] : []),
      session(1, m.stale ? 'The server believes that this session exists. The switch has a newer one.' : 'Which session, by the ID from the first request.'),
      num(55, 'Event-Timestamp', 1798545600, '', 'When the server wrote this. It lets the switch refuse an old message that somebody recorded and sent again. Clocks have to agree for that.'),
      ...(cmd ? [av(cmd, m.act === 'bounce' ? 'What to do: take the port down and up again. Cisco’s own attribute, so other makers need another one.' : 'What to do: authenticate again. The new access isn’t in here. The switch has to ask for it.')] : [])] }).look(m.stale || m.bad || kill ? (m.bad ? 'Authenticator' : 'Code') : m.port === 3799 ? 'Destination port' : 'Cisco-AVPair');
  }
  const authOf = p => p.bytes.slice(46, 62);
  function answer(m, nak) {
    const kill = m.act === 'kill', req = coa({ act: m.act, id: m.id, port: 1700, stale: m.stale });
    return A.radius(up, { code: (kill ? 41 : 44) + (nak ? 1 : 0), id: m.id, sport: 1700, dport: 41700, secret: COA, reqAuth: authOf(req), attrs: [
      ...(nak ? [num(101, 'Error-Cause', 503, 'session context not found', 'Why the switch refused. 503 means that no session fits the attributes in the request.')] : []),
      at(4, 'NAS-IP-Address', S1.ip, W.ip(S1.ip), 'The switch that answers.')] }).look(nak ? 'Error-Cause' : 'Code');
  }

  /* type 1 is Discover, 5 is ACK. relay: the copy that goes to the policy server. */
  function dhcp({ type, ip, relay }) {
    const ack = type === 5, gw = relay ? `10.0.${relay}.1` : ip && ip.replace(/\d+$/, '1'), zero = '0.0.0.0', ffff = 'ff:ff:ff:ff:ff:ff';
    const h = relay ? { smac: S1.mac, dmac: NAC.mac, src: gw, dst: NAC.ip } : ack ? { smac: SVI, dmac: ffff, src: gw, dst: '255.255.255.255', dstNote: 'Broadcast, because the printer has no address yet.' } : { smac: P, dmac: ffff, src: zero, dst: '255.255.255.255', dstNote: 'Broadcast. The switch hears it and relays it.' };
    return W.udp(h, { sport: ack || relay ? 67 : 68, dport: ack ? 68 : 67, name: ack ? 'DHCP client' : 'DHCP server or relay' }, p => {
      p.layer('DHCP', ack ? `ACK, ${ip}` : `Discover${relay ? ', relayed' : ''}`, true); const o = p.bytes.length, addr = (n, v, note) => p.f(n, v, W.ip(v), note);
      p.f('Operation', ack ? '2, reply' : '1, request', [ack ? 2 : 1], 'The direction.');
      p.f('Hardware type and length', 'Ethernet, 6', [1, 6], 'What kind of hardware address the client has.');
      p.f('Hops', relay ? 1 : 0, [relay ? 1 : 0], 'A relay adds one.');
      p.f('Transaction ID', '0x7a31c05e', W.u32(0x7a31c05e), 'Pairs the reply with the request.');
      p.f('Seconds', 0, [0, 0], 'Time since the client began.');
      p.f('Flags', '0x8000, broadcast', [0x80, 0], 'The client asks for replies by broadcast.');
      addr('Client address (ciaddr)', zero, 'Zero, because the client has no lease in use.');
      addr('Your address (yiaddr)', ack ? ip : zero, ack ? 'The address for the printer. Its subnet has to fit the VLAN that the port is in.' : 'The server fills this in.');
      addr('Next server (siaddr)', zero, 'For network boot. Unused.');
      addr('Relay address (giaddr)', relay || ack ? gw : zero, relay || ack ? 'The relay. It tells the DHCP server which subnet to use.' : 'Zero until a relay writes its own address here.');
      p.f('Client hardware address (chaddr)', P, [...W.mac(P), ...Array(10).fill(0)], 'The policy server uses this to connect the DHCP facts with the RADIUS session.');
      p.f('Server name and boot file', 'empty', Array(192).fill(0), 'Left over from BOOTP.');
      p.f('Magic cookie', '0x63825363', [99, 130, 83, 99], 'DHCP options follow.');
      p.layer('DHCP options', ack ? 'the lease' : 'what the device says about itself', true);
      const opt = (n, name, v, b, note) => p.f(`Option ${n}: ${name}`, v, [n, b.length, ...b], note);
      opt(53, 'message type', ack ? '5, ACK' : '1, Discover', [type], ack ? 'The lease is granted.' : 'The first message of a new lease.');
      if (ack) { opt(54, 'server identifier', '10.0.99.53', W.ip('10.0.99.53'), 'The real DHCP server. The policy server never answers DHCP.'); opt(51, 'lease time', '28800 s, 8 hours', W.u32(28800), 'The printer asks again after half of this. Until then it has no reason to notice that its VLAN has changed.'); opt(1, 'subnet mask', '255.255.255.0', [255, 255, 255, 0], 'The size of the subnet.'); opt(3, 'router', gw, W.ip(gw), 'The gateway. In another VLAN this address doesn’t answer.'); }
      else { opt(12, 'host name', 'prn-2f-01', A.text('prn-2f-01'), 'Evidence for profiling. Whoever sets up the device chooses it.'); opt(60, 'vendor class identifier', 'ExamplePrinter 4200', A.text('ExamplePrinter 4200'), 'The best evidence in this message. The device’s software says what it is. Anybody can send the same text.'); opt(55, 'parameter list', '1, 3, 6, 15, 44', [1, 3, 6, 15, 44], 'The options the client wants, in its own order. The order differs between operating systems, so it works like a fingerprint.'); }
      p.f('Option 255: end', 'end', [255], 'The last option.');
      const n = 300 - (p.bytes.length - o); if (n > 0) p.f('Option 0: padding', `${n} zero bytes`, Array(n).fill(0), 'Fills the message to 300 bytes.');
    }).look(ack ? 'Your address (yiaddr)' : 'Option 60: vendor class identifier');
  }
  const arp = ip => { const gw = ip.replace(/\d+$/, '1'), p = W.arp({ smac: P, dmac: 'ff:ff:ff:ff:ff:ff', op: 1, sip: ip, tip: gw }); return p.look('Target IP'); };

  /* Any event of Ise.flow(). */
  function build(m, e) {
    const k = e.pkt; if (!k) return null;
    if (k.kind === 'request') return request('printer', { id: k.id, n: k.n });
    if (k.kind === 'accept') return accept(k, { id: k.id, n: k.n });
    if (k.kind === 'acct') return account(k.id, k.n);
    if (k.kind === 'coa') return coa(k);
    if (k.kind === 'ack' || k.kind === 'nak') return answer(k, k.kind === 'nak');
    if (k.kind === 'copy') return dhcp({ type: 1, relay: k.vlan });
    if (k.kind === 'dhcp') return dhcp(k);
    return arp(e.ip);
  }
  /* The first request and the last answer of a walk. The EAP messages between them belong to 802.1X. */
  const asked = w => request(Object.keys(M.DEVICES).find(k => M.DEVICES[k] === w.d), { id: 21 });
  const answered = w => { const eap = w.d.method !== 'mab', id = eap ? 29 : 21; return w.answer === 'accept' ? accept(M.RESULTS[w.result], { id, eap }) : reject(id, eap); };
  const api = { build, asked, answered, coa, sid, acct, dash, bare, SECRET, COA, WRONG, authOf };
  if (node) module.exports = api; else root.IsePackets = api;
})(typeof self !== 'undefined' ? self : this);
