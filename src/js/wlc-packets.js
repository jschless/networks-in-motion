/* CAPWAP (RFC 5415), its DTLS session, and the frames that travel through it. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, M = node ? require('./wlc.js') : root.Wlc, R = node ? require('./radio-packets.js') : root.RadioPackets;
  const { u16, u24, u32, ip } = W, text = s => [...s].map(c => c.charCodeAt(0));
  const MAC = { AP1: '02:00:00:00:a1:01', radio: '02:00:00:00:a1:30', R1: '02:00:00:00:01:10', S1: '02:00:00:00:00:05', WLC: '02:00:00:00:00:20', A: '02:00:00:00:0a:0a', S: '02:00:00:00:50:10', P: '02:00:00:00:30:09', SW1: '02:00:00:00:01:01', CORE: '02:00:00:00:02:01', ALL: 'ff:ff:ff:ff:ff:ff' };
  const VENDOR = 32473, SPORT = 5264;
  /* Two real X.509 certificates, signed by a CA that was invented for this page. The private keys were thrown away. */
  const CERT = { WLC: 'MIICsTCCAZkCFGb2UtDz10JVr4Be/t35ZDqL4wmXMA0GCSqGSIb3DQEBCwUAMBwxGjAYBgNVBAMMEUV4YW1wbGUgRGV2aWNlIENBMB4XDTIwMDMwMTAwMDAwMFoXDTMwMDMwMTAwMDAwMFowDjEMMAoGA1UEAwwDV0xDMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuWVZzt4qIPkzFpuXnxz52v1q0eVv3zMUty88tT8FneyuAtiAEuWjC8h/A89QPrP2gP6NfY3LyM/1uhoU6x4NKDG2AbCEJ0eRjRn0d+8Fa5fMp4vbhCKSl34P2Sh7wlNh0Klkm20Qc8XbJyFoIzZPvrpj/ltvEYhvxVQed4ttCG8SkEu+mesJQBMG/CwtWN+wG2HzRvLE50QXK8NPPMFlBf3NvwNpu1pM7L5zLgttmPEyw5BdOusmP4K1jxuYeiS0bqawYxCMqypJ7/HTsOGpR/tGDtR5V04qBxBHfVpt+/SOi63p3XuuKrrpzbjad7pGkucJlWR/6f0gA3Z5Aa6MbwIDAQABMA0GCSqGSIb3DQEBCwUAA4IBAQBEcycBE07hpRJbheoi0lqzex6zQ8wud09KaqvU5+SqqWVPhWTXi8a75oQXtcaM5GpoMQYU9yPLWto3kV0dXJfefvoE+i5Pv3IHU8VuvBZk8VwONFelf62sC212Nr9fBTSFi8YrxNYMFxQ9NWJT9Nc6TWd/iudRq5AAn3KDjzMM2AaWP1bsgkwfk9A7lLV13HzCWY7O3nR6PCup8SFwV1AbYWOY2cS5EtpSel9ikynAxAeF/PXDMaYE17pxA7ibs7E5fDlWUiJ/eSnsXkAbycje+HZk2Bliq/z7fPQAlOWBwwgaFp0447cKvb3BR5XaUyJ9kJ1EAtmIVUEqybb/yJiO', AP1: 'MIICsTCCAZkCFElX/RHxNiGgA8GqF9ki4YadePpBMA0GCSqGSIb3DQEBCwUAMBwxGjAYBgNVBAMMEUV4YW1wbGUgRGV2aWNlIENBMB4XDTIxMDMwMTAwMDAwMFoXDTMxMDMwMTAwMDAwMFowDjEMMAoGA1UEAwwDQVAxMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuvwaL6EjpyIFnuTumysrug8doIzP8b0pMByvCT/NNZ+t/nbzxR0/i1QN40gA5erLHY9dBkGYpD83XJa0MB1tD8+GsLLb1/4bcCmOCKroop9dhbp15Sr9eiEZDt1sBFr2Q/nCAv/HJypoZ9cYtmA5Zbo2ww92+OFKr/wyiHryKSlTDcikZTJd75RK7tt61BkGgO/ECOaPMbPHjRoeqwP5wDB32ZNue4T8832IuUVtwlt++YUbZBQBZnoTviJOah4wA8SsoGJZoSY1X/QzIQoEKZ4/Pc09YbQ+DtzV/OgnGWlCKr11TXhjK5tYAspd8MC5zh3yRRE14K7onmFNpzAIHwIDAQABMA0GCSqGSIb3DQEBCwUAA4IBAQAoCpQxg/ylmxEZBZAcolEvzmxHGBLlMzPJeSK3HFQQcY5L+uGGYolwiW32i327hQ7EaXmKNPNQNxIy+rxIQbsS5LF0QtJzUwWfhU43ZqrJFWuHzT/FK74MwtFXQwlw9M7421rKT7YjjuVzGtbLuvYDOuAR7iZU/Nk18zMlrlV4iiEuxVu+XzDvKOwIj+uME4MOV4GPlRSYySEsDnT4rduXu7z1SmuUm3D7zMNXPPaIdcV2CgyAkAo8qfjMid8Sf6DSux4o2TEk5d8dhL+6J+O88LBNaltZQFLFbphrQC2WPBaPvNvqHBJDOChmMAdmKZpOyOCrrTTka72y4GTmeTv9' };
  const der = who => [...atob(CERT[who])].map(c => c.charCodeAt(0));
  const noise = (n, s) => Array.from({ length: n }, () => (s = (s * 1103515245 + 12345) % 2147483648, (s >> 12) & 255));

  /* ---- CAPWAP ---- */
  const preamble = (p, dtls) => p.f('Preamble', dtls ? 'version 0, encrypted' : 'version 0, not encrypted', [dtls ? 1 : 0], dtls ? 'A 1 in the low four bits means that a DTLS record follows.' : 'A 0 in the low four bits means that an ordinary CAPWAP header follows.');
  /* o: { rid, native, keep, mac, info: {rssi, snr, rate} } */
  function header(p, { rid = 0, native, keep, mac, info } = {}) {
    const words = 2 + (mac ? 2 : 0) + (info ? 2 : 0), flags = (native ? 256 : 0) | (info ? 32 : 0) | (mac ? 16 : 0) | (keep ? 8 : 0), names = [native && 'native frame', info && 'radio information', mac && 'radio MAC', keep && 'keep-alive'].filter(Boolean);
    p.layer('CAPWAP', keep ? 'keep-alive' : native ? 'carries an 802.11 frame' : 'control', !!(keep || native));
    preamble(p, false);
    p.f('Header length, radio, binding, flags', `${words * 4} bytes, radio ${rid}, 802.11, ${names.join(' and ') || 'no flags'}`, u24((words << 19) | (rid << 14) | (1 << 9) | flags), native ? 'Radio 1 is the 5 GHz radio here. The T flag says that a whole wireless frame follows, not an Ethernet frame.' : 'The binding says which radio technology the AP uses. 1 means 802.11.');
    p.f('Fragment ID', 0, u16(0), 'CAPWAP can split a packet that became too large for the path. All pieces would share this number.'); p.f('Fragment offset', 0, u16(0), 'Where a piece belongs, in units of 8 bytes.');
    if (mac) { p.f('Radio MAC address', mac, [6, ...W.mac(mac)], 'The AP’s first radio. The controller knows the AP by this address, even if the AP’s name or IP address changes.'); p.f('Header padding', 0, [0], 'Fills the header to a multiple of 4 bytes.'); }
    if (info) p.f('Signal, SNR, rate', `${info.rssi} dBm, ${info.snr} dB, ${info.rate} Mb/s`, [4, info.rssi & 255, info.snr, ...u16(info.rate * 10), 0, 0, 0], 'How well AP1 heard the client. The controller has no radio, so the AP has to tell it.');
  }
  const TYPE = { 1: 'Discovery Request', 2: 'Discovery Response', 3: 'Join Request', 4: 'Join Response', 5: 'Configuration Status Request', 6: 'Configuration Status Response', 11: 'Change State Event Request', 12: 'Change State Event Response' };
  function control(p, type, seq, parts) {
    p.layer('Control message', TYPE[type], !parts.length);
    p.f('Message type', `${type}, ${TYPE[type]}`, u32(type), type % 2 ? 'Requests have odd numbers. Whoever gets one must answer.' : 'A response has the number of its request plus one.'); p.f('Sequence number', seq, [seq], 'A response repeats it. A request without a response is sent again.');
    const len = p.f('Message element length', '', [0, 0], 'Everything after the sequence number, this field included.'), at = p.bytes.length - 2; p.f('Flags', 0, [0], 'Reserved.');
    for (const x of parts) x(p); const n = p.bytes.length - at; p.patch(len, n, u16(n));
  }
  /* One element. fields: [[name, shown, bytes, note]] */
  const el = (n, name, sum, fields, open) => p => { p.layer(name, sum, open); const len = fields.reduce((a, f) => a + f[2].length, 0); p.f('Element type', `${n}, ${name}`, u16(n), 'Which kind of information follows.'); p.f('Element length', len, u16(len), 'Bytes that follow in this element.'); for (const f of fields) p.f(...f); };
  const sub = (kind, name, value, note) => [name, value, [...u32(VENDOR), ...u16(kind), ...u16(value.length), ...text(value)], note];
  const HOW = { broadcast: [0, 'unknown'], stored: [1, 'static configuration'], opt43: [2, 'DHCP'], dns: [3, 'DNS'] };
  const discovery = how => el(20, 'Discovery Type', HOW[how][1], [['How AP1 found out', HOW[how].join(', '), [HOW[how][0]], how === 'broadcast' ? 'AP1 has no address to name. It is asking everyone.' : 'Tells the controller’s administrator which method works at this site.']], true);
  const board = el(38, 'WTP Board Data', 'model and serial number', [['Vendor', VENDOR, u32(VENDOR), 'A number reserved for examples. WTP, wireless termination point, is the standard’s word for an AP.'], ['Model', 'EX-AP-1', [...u16(0), ...u16(7), ...text('EX-AP-1')], 'The model also says for which part of the world the radios were built.'], ['Serial number', 'EX00000001', [...u16(1), ...u16(10), ...text('EX00000001')], 'Unique to this device.']]);
  const wtp = el(39, 'WTP Descriptor', 'two radios, software 17.12', [['Radios', '2 possible, 2 in use', [2, 2], 'Here 2.4 GHz is radio 0 and 5 GHz is radio 1.'], ['Encryption', '802.11, CCMP', [1, 1, ...u16(1)], 'What the AP can encrypt by itself.'], sub(0, 'Hardware version', '1.0', 'Which hardware this is.'), sub(1, 'Software version', '17.12', 'The controller compares it with its own. A different version means a download and a restart.'), sub(2, 'Boot version', '1.1', 'The boot loader.')]);
  const tunnel = el(41, 'WTP Frame Tunnel Mode', 'native 802.11', [['Modes', 'native frames', [8], 'AP1 will send whole wireless frames through the tunnel, not frames already turned into Ethernet.']]);
  const macType = el(44, 'WTP MAC Type', 'split MAC', [['MAC type', '1, split MAC', [1], 'The work is divided. The AP does what can’t wait: beacons, acknowledgments, encryption. The controller does what can: association, authentication, policy.']]);
  const radio = (id, g) => el(1048, '802.11 Radio Information', `radio ${id}`, [['Radio', id, [id], 'Which radio this is about.'], ['Radio type', g ? '802.11b, g and n' : '802.11a and n', u32(g ? 0xd : 0xa), 'One bit for each kind of radio in the original list. Newer standards use vendor extensions.']]);
  const ac = n => el(1, 'AC Descriptor', `${n} of 250 APs`, [['Clients', '85, limit 5000', [...u16(85), ...u16(5000)], 'AC, access controller, is the standard’s word for the controller.'], ['APs', `${n}, limit 250`, [...u16(n), ...u16(250)], 'An AP with several answers and no preference takes the controller with the most room.'], ['Security', 'certificates', [2], 'How the DTLS session can be proved: with X.509 certificates here, or with a shared key.'], ['Radio MAC support', 'yes', [1], 'The controller accepts the radio MAC address in the header.'], ['Reserved', 0, [0], 'Always 0.'], ['Data channel policy', 'clear text or DTLS', [6], 'Control is always encrypted. The clients’ data is encrypted only if both sides agree, and most networks leave it off.'], sub(4, 'Hardware version', '1.0', 'The controller’s hardware.'), sub(5, 'Software version', '17.12', 'The version AP1 will have to run too.')], true);
  const name = el(4, 'AC Name', 'WLC', [['Name', 'WLC', text('WLC'), 'A configured primary controller is compared with this name. The case of every letter counts.']], true);
  const ctlIp = (a, n) => el(10, 'CAPWAP Control IPv4 Address', a, [['Address', a, ip(a), 'Where AP1 should send its Join. Behind NAT, a controller has to give its outside address here.'], ['APs on this address', n, u16(n), 'For sharing the load over several addresses.']], true);
  const local = a => el(30, 'CAPWAP Local IPv4 Address', a, [['Address', a, ip(a), 'The sender’s own idea of its address. If it differs from the IP header, there is NAT on the way.']]);
  const result = (n, t) => el(33, 'Result Code', t, [['Result', `${n}, ${t}`, u32(n), '0 is success. Every other number is a reason.']], true);
  const session = () => el(35, 'Session ID', 'one AP’s session', [['Session ID', 'random', noise(16, 77), 'Links the data channel on port 5247 to the control channel on 5246.']]);
  const oper = (id, bad) => el(32, 'Radio Operational State', `radio ${id} ${bad ? 'down' : 'up'}`, [['Radio', id, [id], id ? 'The 5 GHz radio.' : 'The 2.4 GHz radio.'], ['State', bad ? '2, disabled' : '1, enabled', [bad ? 2 : 1], bad ? 'This radio won’t send anything.' : 'Ready.'], ['Cause', bad ? '2, software' : '0, normal', [bad ? 2 : 0], bad ? 'The standard has no number for a wrong country. The AP’s own log says it in words.' : 'Nothing to report.']], bad);
  const BODY = {
    joinreq: [3, [el(28, 'Location Data', 'Branch 1', [['Location', 'Branch 1', text('Branch 1'), 'Text for people.']]), wtp, board, el(45, 'WTP Name', 'AP1', [['Name', 'AP1', text('AP1'), 'From the AP’s memory. A new AP uses a name made from its MAC address.']], true), session, tunnel, macType, radio(0, true), radio(1), el(53, 'ECN Support', 'limited', [['ECN', '0, limited', [0], 'Whether congestion marks survive the tunnel.']]), local(M.IP.AP1)]],
    joinresp: [4, w => [result(0, 'success'), ac(13), name, radio(0, true), radio(1), el(53, 'ECN Support', 'limited', [['ECN', '0, limited', [0], 'Whether congestion marks survive the tunnel.']]), ctlIp(w, 13), local(w)]],
    cfgreq: [5, [name, ...[0, 1].map(id => el(31, 'Radio Administrative State', `radio ${id} enabled`, [['Radio', id, [id], 'Which radio.'], ['State', '1, enabled', [1], 'What the administrator wants, not what the radio does.']])), el(36, 'Statistics Timer', '120 s', [['Interval', '120 s', u16(120), 'How often the AP reports its counters.']]), el(48, 'WTP Reboot Statistics', '3 restarts', [['Restarts', 3, u16(3), 'How often AP1 has started. A fast-growing number points at power.'], ['Reasons', 'controller 1, others 0', [0, 1, ...Array(10).fill(0)], 'Asked by the controller, link failure, software, hardware, other and unknown.'], ['Last reason', '1, controller', [1], 'Why it restarted last time.']])]],
    cfgresp: [6, [el(12, 'CAPWAP Timers', 'discovery 20 s, echo 30 s', [['Discovery', '20 s', [20], 'The longest wait between two rounds of discovery.'], ['Echo', '30 s', [30], 'How often AP1 checks that the controller is alive. This decides how long a dead controller goes unnoticed.']], true), ...[0, 1].map(id => el(16, 'Decryption Error Report Period', `radio ${id}`, [['Radio', id, [id], 'Which radio.'], ['Interval', '120 s', u16(120), 'How often the AP reports frames that it couldn’t decrypt.']])), el(23, 'Idle Timeout', '300 s', [['Timeout', '300 s', u32(300), 'A silent client is forgotten after this time.']]), el(40, 'WTP Fallback', 'on', [['Fallback', '1, enabled', [1], 'AP1 returns to its first choice of controller when that one is back.']])]],
    chgresp: [12, []]
  };
  const SEQ = { joinreq: 1, joinresp: 1, cfgreq: 2, cfgresp: 2, chgreq: 3, chgresp: 3 };

  /* Headers between AP1 and the other end, as seen on AP1's switch port. */
  function ends(k, WLC) {
    const near = WLC.startsWith('10.1.10.'), ipOf = x => (x === 'WLC' ? WLC : M.IP[x]), far = near && (k.from === 'WLC' || k.to === 'WLC') ? 'WLC' : 'R1';
    const h = { smac: k.from === 'AP1' ? MAC.AP1 : MAC[far], dmac: k.from === 'AP1' ? MAC[far] : MAC.AP1, src: ipOf(k.from), dst: ipOf(k.to), ttl: k.from === 'AP1' || far === 'WLC' ? 64 : 63 };
    if (k.how === 'broadcast') Object.assign(h, { dmac: MAC.ALL, dst: M.IP.ALL, dstNote: 'Broadcast. It reaches every host in this VLAN and nothing behind a router.' });
    return h;
  }
  const ports = (k, n, what) => (k.from === 'AP1' ? { sport: SPORT, dport: n, name: `CAPWAP ${what}` } : { sport: n, dport: SPORT });
  const dtlsRecord = (p, type, epoch, seq, len, label, open) => { p.layer('DTLS record', label, open); p.f('Content type', `${type}, ${{ 20: 'change cipher spec', 21: 'alert', 22: 'handshake', 23: 'application data' }[type]}`, [type], epoch ? 'Even now anyone can read what kind of record this is, but not what it says.' : 'What the record holds.'); p.f('Version', 'DTLS 1.2', [0xfe, 0xfd], 'Written upside down on purpose: 254.253 means 1.2.'); p.f('Epoch', epoch, u16(epoch), epoch ? 'Goes from 0 to 1 when encryption begins.' : 'Epoch 0 isn’t encrypted.'); p.f('Record sequence number', seq, [0, 0, ...u32(seq)], 'UDP can lose or reorder packets, so DTLS numbers its records. TLS doesn’t have to.'); p.f('Record length', len, u16(len), 'Bytes that follow.'); };
  const shake = (p, type, label, seq, body, open = true) => { p.layer(label, `${body} bytes`, open); p.f('Handshake type', type, [type], `${label}.`); p.f('Handshake length', body, u24(body), 'The whole message.'); p.f('Message sequence', seq, u16(seq), 'The cookie exchange before this used number 0.'); p.f('Fragment', `0 to ${body}`, [...u24(0), ...u24(body)], 'A long message such as a certificate may need several packets. This one arrived whole.'); };
  function cert(p, who) {
    const b = der(who), L = who === 'WLC' ? '1 Mar 2020 to 1 Mar 2030' : '1 Mar 2021 to 1 Mar 2031', cut = (n, a) => b.slice(a, a + n), find = s => { const t = text(s); return b.findIndex((_, i) => t.every((c, k) => b[i + k] === c)); };
    const from = find(who === 'WLC' ? '200301000000Z' : '210301000000Z') - 2, cn = find(who), ca = find('Example Device CA');
    let at = 0; const f = (n, v, to, note) => { p.f(n, v, cut(to - at, at), note); at = to; };
    p.layer('Certificate', `${who}, ${L}`, true);
    f('Serial number and algorithm', 'RSA with SHA-256', ca, 'The number of this certificate and how it was signed.'); f('Issuer', 'Example Device CA', ca + 17, 'Who signed it. Both sides must trust this name already.'); f('Validity header', '30 bytes', from, 'Two dates follow.');
    f('Not before', who === 'WLC' ? '1 Mar 2020' : '1 Mar 2021', from + 15, 'A receiver whose clock is earlier than this refuses the certificate.'); f('Not after', who === 'WLC' ? '1 Mar 2030' : '1 Mar 2031', from + 30, 'A receiver whose clock is later refuses it too. APs outlive their certificates more often than you would think.');
    f('Subject header', 'common name', cn, 'A name follows.'); f('Subject', who, cn + 3, 'Who this is.'); f('Public key', 'RSA, 2048 bits', b.length - 276, 'The key that proves the sender owns this certificate.'); f('Signature', '2048 bits', b.length, 'Made by the issuer. Changing any byte above would break it.');
  }
  const handCert = (p, who, seq, rec) => { const n = der(who).length; dtlsRecord(p, 22, 0, rec, n + 18, 'certificate'); shake(p, 11, 'Certificate message', seq, n + 6, false); p.f('Certificates length', n + 3, u24(n + 3), 'All certificates together.'); p.f('Certificate length', n, u24(n), 'One certificate follows.'); cert(p, who); };

  function make(k) {
    const h = ends(k, k.WLC), dir = k.from === 'AP1' ? 1 : 2;
    if (k.kind === 'dhcpreq' || k.kind === 'dhcpack') return dhcp(k);
    if (k.kind === 'dnsq' || k.kind === 'dnsr') return dns(k, h);
    if (k.kind === 'keep') return W.udp(h, { ...ports(k, 5247, 'data'), open: true }, p => { header(p, { keep: true }); p.layer('Keep-alive', 'names the session', true); p.f('Length', 22, u16(22), 'This field and the element after it.'); session()(p); }).look(k.from === 'AP1' ? 'Destination port' : 'Source port');
    return W.udp(h, { ...ports(k, 5246, 'control'), open: k.kind === 'discreq' }, p => {
      if (k.kind === 'discreq') { header(p, { mac: MAC.radio }); control(p, 1, 0, [discovery(k.how), board, wtp, tunnel, macType, radio(0, true), radio(1)]); return; }
      if (k.kind === 'discresp') { header(p); control(p, 2, 0, [ac(12), name, radio(0, true), radio(1), ctlIp(k.WLC, 12)]); return; }
      if (k.opened) { const [t, parts] = k.kind === 'chgreq' ? [11, [...(k.bad ? [oper(1, true), oper(0)] : [oper(0), oper(1)]), result(k.bad ? 12 : 0, k.bad ? 'can’t apply all settings' : 'success')]] : BODY[k.kind]; header(p, dir === 1 ? { mac: MAC.radio } : {}); control(p, t, SEQ[k.kind], typeof parts === 'function' ? parts(k.WLC) : parts.map(x => (x === session ? session() : x))); return; }
      p.layer('CAPWAP DTLS header', 'an encrypted session follows'); preamble(p, true); p.f('Reserved', 0, [0, 0, 0], 'Four bytes, and then ordinary DTLS.');
      if (k.kind === 'hello') {
        const body = 2 + 32 + 1 + 21 + 6 + 2; dtlsRecord(p, 22, 0, 1, body + 12, 'handshake'); shake(p, 1, 'ClientHello', 1, body);
        p.f('Highest version', 'DTLS 1.2', [0xfe, 0xfd], 'The newest version AP1 can use.'); p.f('Random', '32 bytes', noise(32, 5), 'Goes into the keys, so that every session gets new ones.'); p.f('Session ID', 'empty', [0], 'AP1 isn’t resuming an old session.');
        p.f('Cookie', '20 bytes', [20, ...noise(20, 9)], 'WLC sent this to AP1 a moment ago, in answer to a first ClientHello that isn’t drawn. Returning it proves that AP1 really has its address, so a forged source can’t waste WLC’s time.');
        p.f('Cipher suites', 'RSA with AES-128-CBC and SHA-256, or SHA-1', [0, 4, 0, 0x3c, 0, 0x2f], 'The second one is the cipher that the CAPWAP standard requires. Newer products offer stronger ones.'); p.f('Compression', 'none', [1, 0], 'Always none today.');
      } else if (k.kind === 'srvcert') {
        dtlsRecord(p, 22, 0, 1, 50, 'handshake'); shake(p, 2, 'ServerHello', 1, 38, false); p.f('Chosen version', 'DTLS 1.2', [0xfe, 0xfd], 'Both sides can do this one.'); p.f('Random', '32 bytes', noise(32, 6), 'WLC’s part of the new keys.'); p.f('Session ID', 'empty', [0], 'This session can’t be resumed.'); p.f('Chosen cipher', 'RSA with AES-128-CBC and SHA-256', [0, 0x3c], 'One from AP1’s list.'); p.f('Compression', 'none', [0], 'Not used.');
        handCert(p, 'WLC', 2, 2); dtlsRecord(p, 22, 0, 3, 20, 'handshake'); shake(p, 13, 'Certificate request', 3, 8); p.f('Certificate types', 'RSA', [1, 1], 'A web server rarely asks for this. A controller always does: the AP has to prove itself as well.'); p.f('Signature algorithms', 'RSA with SHA-256', [0, 2, 4, 1], 'What AP1 may sign with.'); p.f('Accepted issuers', 'any', [0, 0], 'An empty list leaves the choice to AP1.');
        dtlsRecord(p, 22, 0, 4, 12, 'handshake'); shake(p, 14, 'ServerHello done', 4, 0, false);
      } else if (k.kind === 'apcert') handCert(p, 'AP1', 2, 2);
      else if (k.kind === 'alert') { dtlsRecord(p, 21, 0, 5, 2, 'alert', true); p.f('Level', '2, fatal', [2], 'The session is over.'); p.f('Description', '45, certificate expired', [45], 'The standard uses this for any certificate that isn’t valid now, also one from the future. Some software sends 42, bad certificate, instead.'); }
      else if (k.kind === 'finished') { dtlsRecord(p, 20, 0, 5, 1, 'change cipher spec'); p.f('Change cipher spec', 1, [1], 'From the next record on, WLC encrypts.'); dtlsRecord(p, 22, 1, 0, 80, 'encrypted', true); p.f('Encrypted handshake', '80 bytes', noise(80, 11), 'A checksum over everything both sides said. If someone had changed a word on the way, it wouldn’t match. The bytes shown are invented.'); }
      else { const n = { joinreq: 272, joinresp: 208, cfgreq: 128, cfgresp: 128, chgreq: 80, chgresp: 64 }[k.kind]; dtlsRecord(p, 23, 1, SEQ[k.kind], n, 'encrypted', true); p.f('Encrypted data', `${n} bytes`, noise(n, n + dir), 'The CAPWAP message. In a capture you see its size and nothing more, so troubleshoot a join in the logs of the AP and the controller. The bytes shown are invented.'); }
    }).look({ discreq: k.how === 'broadcast' ? 'Destination' : 'How AP1 found out', discresp: 'APs', hello: 'Cookie', srvcert: 'Issuer', apcert: 'Not before', alert: 'Description', finished: 'Epoch' }[k.kind] || (k.opened ? { joinreq: 'Software version', joinresp: 'Result', cfgreq: 'Restarts', cfgresp: 'Echo', chgreq: 'State', chgresp: 'Message type' }[k.kind] : 'Encrypted data'));
  }
  function dhcp(k) {
    const ack = k.kind === 'dhcpack', h = ack ? { smac: MAC.R1, dmac: MAC.AP1, src: M.IP.gw, dst: M.IP.AP1, dstNote: 'The new address. The relay takes the MAC address from chaddr.' } : { smac: MAC.AP1, dmac: MAC.ALL, src: '0.0.0.0', dst: M.IP.ALL, dstNote: 'Broadcast. R1 relays it to the DHCP server S1.' };
    const p = W.udp(h, ack ? { sport: 67, dport: 68, name: 'DHCP client' } : { sport: 68, dport: 67, name: 'DHCP server or relay' }, p => {
      p.layer('DHCP', ack ? 'ACK' : 'Request', false); const at = p.bytes.length, z = '0.0.0.0', a = (n, v, note) => p.f(n, v, ip(v), note);
      p.f('Operation', ack ? '2, reply' : '1, request', [ack ? 2 : 1], 'The direction.'); p.f('Hardware type and length', 'Ethernet, 6', [1, 6], 'The kind of client address.'); p.f('Hops', 0, [0], 'Relays count here on the way to the server.'); p.f('Transaction ID', '0x5a10c001', u32(0x5a10c001), 'Ties the answer to the question.'); p.f('Seconds', 0, u16(0), 'Since the client began.'); p.f('Flags', 'unicast', [0, 0], 'AP1 can receive a unicast reply.');
      a('Client address (ciaddr)', z, 'Zero, because AP1 has no valid address yet.'); a('Your address (yiaddr)', ack ? M.IP.AP1 : z, 'Filled in by the server.'); a('Next server (siaddr)', z, 'Not used.'); a('Relay address (giaddr)', ack ? M.IP.gw : z, ack ? 'R1 relayed the request from AP1’s VLAN.' : 'The relay fills this in.');
      p.f('Client hardware address (chaddr)', MAC.AP1, [...W.mac(MAC.AP1), ...Array(10).fill(0)], 'AP1’s Ethernet port.'); p.f('Server name and boot file', 'empty', Array(192).fill(0), 'Left over from BOOTP.'); p.f('Magic cookie', '0x63825363', [99, 130, 83, 99], 'DHCP options follow.');
      p.layer('DHCP options', ack && k.opt43 ? 'with a controller address' : '', true); const o = (n, t, v, b, note) => p.f(`Option ${n}: ${t}`, v, [n, b.length, ...b], note);
      o(53, 'message type', ack ? '5, ACK' : '3, Request', [ack ? 5 : 3], 'What kind of message this is.');
      if (ack) { o(54, 'server identifier', M.IP.S1, ip(M.IP.S1), 'Who is answering.'); o(51, 'lease time', '86400 s', u32(86400), 'One day.'); o(1, 'subnet mask', '255.255.255.0', [255, 255, 255, 0], 'AP1’s subnet.'); o(3, 'router', M.IP.gw, ip(M.IP.gw), 'AP1’s gateway.'); o(6, 'DNS servers', M.IP.S1, ip(M.IP.S1), 'AP1 needs one to look up the controller’s name.'); o(15, 'domain name', 'example.com', text('example.com'), 'AP1 adds this to the controller’s name.');
        if (k.opt43) o(43, 'vendor information', `type 0xf1, ${k.WLC}`, [0xf1, 4, ...ip(k.WLC)], 'Every vendor fills this option in its own way. Cisco APs expect type f1, the length, 4 for each address, and then the addresses. A wrong length is the usual mistake, and it fails in silence.'); }
      else { o(50, 'requested address', M.IP.AP1, ip(M.IP.AP1), 'The address from the Offer.'); o(54, 'server identifier', M.IP.S1, ip(M.IP.S1), 'The server AP1 chose.'); o(60, 'vendor class', 'Example AP', text('Example AP'), 'Says what kind of device is asking. A server can use it to send option 43 to APs only.'); o(55, 'parameter list', '1, 3, 6, 15, 43', [1, 3, 6, 15, 43], 'What AP1 wants to know. 43 is on the list.'); }
      p.f('Option 255: end', 'end', [255], 'The last option.'); const n = 300 - (p.bytes.length - at); if (n > 0) p.f('Option 0: padding', `${n} zero bytes`, Array(n).fill(0), 'Fills the message to 300 bytes.');
    });
    return p.look(ack ? (k.opt43 ? 'Option 43: vendor information' : 'Option 6: DNS servers') : 'Option 60: vendor class');
  }
  function dns(k, h) {
    const ans = k.kind === 'dnsr', q = M.NAME.split('.').flatMap(x => [x.length, ...text(x)]).concat(0);
    return W.udp(h, ans ? { sport: 53, dport: 49301 } : { sport: 49301, dport: 53, name: 'DNS' }, p => {
      p.layer('DNS', ans ? (k.ok ? k.WLC : 'no such name') : M.NAME, true); p.f('Transaction ID', W.hex(k.ok ? 0x4c01 : 0x4c02, 4), u16(k.ok ? 0x4c01 : 0x4c02), 'Ties the answer to the question.');
      p.f('Flags', ans ? (k.ok ? 'answer, no error' : 'answer, name doesn’t exist') : 'question', u16(ans ? (k.ok ? 0x8580 : 0x8583) : 0x0100), ans && !k.ok ? 'Code 3: the server knows the domain, and this name isn’t in it.' : 'Question or answer, and how it went.');
      p.f('Questions', 1, u16(1), 'One name.'); p.f('Answers', ans && k.ok ? 1 : 0, u16(ans && k.ok ? 1 : 0), 'Records that follow the question.'); p.f('Other records', 0, [0, 0, 0, 0], 'None.');
      p.f('Name', M.NAME, q, 'The first part is built into every Cisco AP. The rest is the domain from DHCP option 15, so a wrong domain breaks this too.'); p.f('Type and class', 'A, internet', [0, 1, 0, 1], 'An IPv4 address.');
      if (ans && k.ok) { p.f('Answer name', 'same as above', [0xc0, 12], 'A pointer to the name in the question.'); p.f('Answer type and class', 'A, internet', [0, 1, 0, 1], 'An IPv4 address.'); p.f('Time to live', '3600 s', u32(3600), 'How long it may be remembered.'); p.f('Answer length', 4, u16(4), 'Bytes in the address.'); p.f('Controller address', k.WLC, ip(k.WLC), 'AP1 sends its next Discovery here.'); }
    }).look(ans ? (k.ok ? 'Controller address' : 'Flags') : 'Name');
  }

  /* ---- a client's ping, hop by hop ---- */
  function icmp(p, reply) {
    p.layer('ICMP', reply ? 'echo reply' : 'echo request'); const at = p.bytes.length;
    p.f('Type', reply ? '0, echo reply' : '8, echo request', [reply ? 0 : 8], 'A ping is type 8. The reply is type 0.'); p.f('Code', 0, [0], 'Not used for echo.'); const ck = p.f('Checksum', '', [0, 0], 'Covers the ICMP message.'); p.f('Identifier', 1, u16(1), 'Tells one ping process from another.'); p.f('Sequence number', 1, u16(1), 'The first ping.'); p.f('Data', '32 bytes', Array.from({ length: 32 }, (_, i) => 97 + (i % 23)), 'Filler.');
    const c = W.sum16(p.bytes.slice(at)); p.patch(ck, W.hex(c, 4), u16(c));
  }
  const inner = (p, k, ttl) => W.ip4(p, { src: k.src, dst: k.dst, ttl, proto: 1 }, q => icmp(q, k.reply));
  const isAp = x => x === 'AP1', gwMac = k => (k.mode === 'central' ? MAC.CORE : MAC.SW1);
  function hop(k) {
    const up = !k.reply;
    if (k.form === 'air') {
      const p = new W.Packet(), rate = { mbps: 24 }; R.radiotap(p, { ch: 36, signal: -58, rate }); p.layer('802.11 QoS data', up ? 'A → AP1' : 'AP1 → A', true); const at = p.bytes.length;
      p.f('Frame type', 'data, QoS data', [0x88], 'Version 0, type 2, subtype 8.'); p.f('Frame flags', `${up ? 'to' : 'from'} the AP, protected`, [0x40 | (up ? 1 : 2)], 'The body is encrypted. Only A and AP1 have the key, so it ends here, at the AP, in both designs.'); p.f('Duration', '44 µs', R.le16(44), 'Keeps the air free for the acknowledgment.');
      p.f('Receiver', up ? MAC.radio : MAC.A, W.mac(up ? MAC.radio : MAC.A), 'The station that must acknowledge.'); p.f('Transmitter', up ? MAC.A : MAC.radio, W.mac(up ? MAC.A : MAC.radio), 'The radio that sent this frame.'); p.f(up ? 'Destination' : 'Source', gwMac(k), W.mac(gwMac(k)), 'A’s gateway. ' + (k.mode === 'central' ? 'It is at head office, although A is in the branch.' : 'It is SW1, in the same building.'));
      p.f('Sequence number', 1, R.le16(16), 'Lets the receiver throw away a copy after a retry.'); p.f('QoS control', 'best effort', R.le16(0), 'The access category.'); p.layer('CCMP', 'encrypted'); p.f('Packet number', 1, [1, 0, 0, 0x20, 0, 0, 0, 0], 'Counts up with every frame, so an old one can’t be replayed.'); p.f('Encrypted data', '76 bytes', noise(76, up ? 21 : 22), 'The ping with its headers, and 8 bytes of integrity check. The bytes shown are invented.');
      R.fcs(p, at); return p.look('Frame flags');
    }
    if (k.form === 'plain') {
      const from = k.from === 'WLC' || isAp(k.from) ? MAC.A : MAC[k.from], to = k.to === 'WLC' || isAp(k.to) ? MAC.A : k.from === 'WLC' || isAp(k.from) ? gwMac(k) : MAC[k.to], p = new W.Packet();
      W.ether(p, { smac: from, dmac: to, tag: k.tag }, 0x800, 'IPv4'); inner(p, k, k.ttl); if (from === MAC.A) { p.layers[0].fields[1].note = `A’s own address, although ${k.from} sent the frame. ${k.from} bridges and doesn’t route, so the switch learns A on this port.`; } return p.look(k.tag ? 'Priority and VLAN ID' : 'Destination');
    }
    const out = k.from === 'AP1' || k.to === 'WLC' || (k.from === 'SW1' && k.to === 'CORE') , src = out ? M.ADDR.AP1 : M.ADDR.WLC, dst = out ? M.ADDR.WLC : M.ADDR.AP1;
    const p = W.udp({ smac: MAC[k.from], dmac: MAC[k.to], tag: k.tag, src, dst, ttl: k.ttl, dstNote: out ? 'The controller. Nothing out here says who A is or whom A wants to reach.' : 'AP1. Every switch and router on the way sees only this.' }, out ? { sport: SPORT, dport: 5247, name: 'CAPWAP data', open: true } : { sport: 5247, dport: SPORT, open: true }, p => {
      header(p, out ? { rid: 1, native: true, info: { rssi: -58, snr: 37, rate: 24 } } : { rid: 1, native: true });
      p.layer('802.11 inside', out ? 'A → AP1' : 'AP1 → A', true); const bssid = MAC.radio, gw = gwMac(k);
      p.f('Frame control', `QoS data, ${out ? 'to' : 'from'} the AP`, [out ? 1 : 2, 0x88], 'Cisco APs write these two bytes in the opposite order from the air, where 88 comes first. Wireshark swaps them back by default. If a tunneled frame looks like nonsense, check Swap Frame Control in its CAPWAP preferences. The protected bit is 0: AP1 already decrypted the frame.');
      p.f('Duration', '44 µs', R.le16(44), 'Means nothing on a wire.'); p.f('Receiver', out ? bssid : MAC.A, W.mac(out ? bssid : MAC.A), out ? 'The radio that heard A. This is how WLC knows which cell A is in.' : 'The client.'); p.f('Transmitter', out ? MAC.A : bssid, W.mac(out ? MAC.A : bssid), out ? 'The client.' : 'The radio that should send this.'); p.f(out ? 'Destination' : 'Source', gw, W.mac(gw), 'A’s gateway at head office.'); p.f('Sequence number', 1, R.le16(16), 'From the wireless side.'); p.f('QoS control', 'best effort', R.le16(0), 'The access category. AP1 also translates it into the DSCP of the outer packet.');
      p.layer('LLC and SNAP', 'IPv4'); p.f('LLC header', 'SNAP follows', [0xaa, 0xaa, 3], 'Wireless frames have no EtherType of their own, so these 8 bytes carry it.'); p.f('Organization', 0, [0, 0, 0], 'An ordinary EtherType follows.'); p.f('EtherType', '0x0800, IPv4', u16(0x800), 'The body is IPv4.');
      inner(p, k, k.inner); const two = p.layers.filter(l => l.name === 'IPv4'); two[0].name = 'Outer IPv4'; two[1].name = 'Inner IPv4';
    });
    return p.look(out ? 'Destination port' : 'Source port');
  }
  /* What the tunnel adds to the client's IP packet, in bytes of the outer IP packet. */
  const overhead = up => { const p = hop({ form: 'tunnel', mode: 'central', from: up ? 'AP1' : 'WLC', to: up ? 'SW1' : 'CORE', ttl: 64, inner: 64, src: M.ADDR.A.central, dst: M.ADDR.S }); return p.bytes.length - 14 - 60; };
  const api = { make, hop, overhead, MAC, der };
  if (node) module.exports = api; else root.WlcPackets = api;
})(typeof self !== 'undefined' ? self : this);
