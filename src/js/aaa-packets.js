/* Turns AAA messages into packets. TACACS+ bodies are scrambled for real, as in RFC 8907. Needs Wire and Auth. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, U = node ? require('./auth.js') : root.Auth, A = node ? require('./aaa.js') : root.Aaa;
  const MAC = { R1: '02:00:00:00:10:01', T1: '02:00:00:00:99:10', T2: '02:00:00:00:99:11' }, C = U.chars, u16 = W.u16;
  const TYPE = { start: 1, getpass: 1, continue: 1, pass: 1, fail: 1, error: 1, ask: 2, yes: 2, no: 2, acct: 3, ok: 3 }, NAME = { 1: 'Authentication', 2: 'Authorization', 3: 'Accounting' };
  /* Session IDs are random in real life. These are fixed, so that a packet looks the same each time you open it. */
  const sid = n => (0x5c1e77a3 + n * 0x2b7f4d19) >>> 0;
  const hexs = b => b.map(x => x.toString(16).padStart(2, '0')).join(' ');

  /* RFC 8907, 4.5: MD5(session ID, key, version, sequence number), then the same with the last digest appended, until it is long enough. */
  function pad(m, n, key = m.key) {
    const seed = [...W.u32(sid(m.sess)), ...C(key), 0xc0, m.seq]; let out = [], prev = [];
    while (out.length < n) { prev = U.md5([...seed, ...prev]); out.push(...prev); }
    return out.slice(0, n);
  }
  const xor = (b, k) => b.map((x, i) => x ^ k[i]);

  /* The body as [field, shown, bytes, why]. */
  function body(m) {
    const { user, port, rem, args = [] } = m, type = m.type || TYPE[m.kind], L = s => [s.length];
    const login = (n) => [[n || 'Authentication type', '1, ASCII', [1], 'The server asks for the password with a prompt, as in a plain terminal login. 2 is PAP and 3 is CHAP.'], ['Service', '1, login', [1], 'The user wants a login on the device.']];
    const lens = [['User length', user?.length, L(user || ''), 'Bytes in the user name below.'], ['Port length', port?.length, L(port || ''), 'Bytes in the port name below.'], ['Remote address length', rem?.length, L(rem || ''), 'Bytes in the address below.']];
    const names = [['User', user, C(user || ''), 'Who is asking. RADIUS sends this in the clear.'], ['Port', port, C(port || ''), port === 'tty0' ? 'The line on R1. tty0 is the console.' : 'The line on R1. A VTY has a number such as tty2.'], ['Remote address', rem, C(rem || ''), rem === 'async' ? 'The console has no address, so there is nothing useful here.' : 'Where the user comes from. A server can use it in its policy, and it is worth having in the log.']];
    const argl = args.map((a, i) => [`Argument ${i + 1} length`, a.length, [a.length], 'One length byte per argument, all of them ahead of the text.']);
    const why = a => (a === 'cmd=' ? 'Empty: a shell is wanted, not one command.' : a.startsWith('cmd=') && type === 3 ? 'The whole command as it ran. This is the line you search for after an outage.' : a.startsWith('cmd=') ? 'The first word of the command, spelled out in full.' : a.startsWith('cmd-arg') ? 'One more word of the command. <cr> marks the end of the line.' : a.startsWith('priv-lvl') ? 'The privilege level. 15 is everything, 1 is only looking.' : a.startsWith('service') ? 'A shell on the device.' : a.startsWith('task_id') ? 'Pairs a start record with its stop record.' : 'The device’s time zone.');
    const argv = args.map((a, i) => [`Argument ${i + 1}`, a, C(a), why(a)]);
    const reply = (status, name, note, msg = '', flags = 0) => [['Status', `${status}, ${name}`, [status], note], ['Flags', flags ? '1, no echo' : 0, [flags], flags ? 'Don’t show what the user types.' : 'Nothing special.'], ['Message length', msg.length, u16(msg.length), 'Bytes of text for the user.'], ['Data length', 0, [0, 0], 'Text for the device’s own log. None here.'], ['Message', msg, C(msg), 'What the device may show to the user.']];
    const answer = (status, name, note) => [['Status', `${status}, ${name}`, [status], note], ['Argument count', args.length, [args.length], args.length ? 'Arguments that the server adds to the request.' : 'Nothing to add.'], ['Message length', 0, [0, 0], 'Text for the user. None here.'], ['Data length', 0, [0, 0], 'Text for the device’s log. None here.'], ...argl, ...argv];
    const list = {
      start: () => [['Action', '1, login', [1], '1 is a login. 2 changes a password.'], ['Privilege level', 1, [1], 'The level the user has now. A new login starts at 1.'], ...login(), ...lens, ['Data length', 0, [0], 'An ASCII login has no data yet. With PAP, the password would be here, and the server could answer at once.'], ...names],
      getpass: () => reply(5, 'GETPASS', 'Asks for the password. PASS is 1, FAIL is 2 and ERROR is 7.', 'Password: ', 1),
      continue: () => [['Message length', m.pw.length, u16(m.pw.length), 'Bytes in what the user typed. The scrambling hides this too, but not the length of the whole body.'], ['Data length', 0, [0, 0], 'Only used when the login is aborted.'], ['Flags', 0, [0], '1 would mean that the user gave up.'], ['User message', m.pw, C(m.pw), 'The password. Anyone with the shared key and a capture can read it.']],
      pass: () => reply(1, 'PASS', 'The user is who they say. It says nothing about what they may do.'),
      fail: () => reply(2, 'FAIL', 'A clear no. The device must not try another method after this.', 'Authentication failed'),
      error: () => (type === 2 ? answer(0x11, 'ERROR', 'The server couldn’t process the request. The device should try the next method.') : reply(7, 'ERROR', 'The server couldn’t process the request. The device should try the next method.')),
      ask: () => [['Authentication method', '6, TACACS+', [6], 'How the user was authenticated. 5 would be a local user.'], ['Privilege level', m.what === 'shell' ? 1 : 15, [m.what === 'shell' ? 1 : 15], 'The user’s level at this moment.'], ...login(), ...lens, ['Argument count', args.length, [args.length], 'How many arguments follow.'], ...argl, ...names, ...argv],
      yes: () => answer(1, 'PASS_ADD', 'Allowed. The device uses the request’s arguments plus any that follow here. 2 would replace them.'),
      no: () => answer(0x10, 'FAIL', 'Not allowed. A clear no, so the device refuses and asks nobody else.'),
      acct: () => [['Flags', `${m.flag}, ${m.flag === 2 ? 'start' : 'stop'}`, [m.flag], '2 is start, 4 is stop and 8 is an update on the way.'], ['Authentication method', '6, TACACS+', [6], 'How the user was authenticated.'], ['Privilege level', 15, [15], 'The user’s level at this moment.'], ...login(), ...lens, ['Argument count', args.length, [args.length], 'How many arguments follow.'], ...argl, ...names, ...argv],
      ok: () => [['Message length', 0, [0, 0], 'Text for the user. None here.'], ['Data length', 0, [0, 0], 'Text for the device’s log. None here.'], ['Status', '1, SUCCESS', [1], 'The record is stored. 2 is an error.']],
    }[m.kind]();
    return list.filter(f => f[2].length);
  }
  const plain = m => body(m).flatMap(f => f[2]), length = m => plain(m).length;
  /* What the other end gets when it uses its own key: the bytes, and the length that they add up to. */
  function misread(m) {
    const n = length(m), b = xor(xor(plain(m), pad(m, n)), pad(m, n, m.other)), sum = m.kind === 'start' ? 8 + b[4] + b[5] + b[6] + b[7] : null;
    return { bytes: b, sum, length: n };
  }

  const LOOK = { start: 'User', getpass: 'Status', continue: 'User message', pass: 'Status', fail: 'Status', error: 'Status', yes: 'Status', no: 'Status', acct: 'Flags', ok: 'Status' };
  const host = m => (m.dir === 'out' ? { smac: MAC.R1, dmac: MAC[m.server], src: A.IP.R1, dst: A.IP[m.server] } : { smac: MAC[m.server], dmac: MAC.R1, src: A.IP[m.server], dst: A.IP.R1 });
  /* msgs is everything on the wire so far, in order, so that TCP sequence numbers are right. clear: show the body as somebody with the key reads it. The bytes are the same either way. */
  function tacacs(msgs, i, clear) {
    const m = msgs[i], out = m.dir === 'out', sport = 49300 + m.conn * 7;
    if (m.kind === 'syn') return W.tcp(host(m), { sport, dport: 49, name: 'TACACS+', seq: 0, flags: ['SYN'], mss: 1460, open: true }).look('Destination port');
    const sent = d => msgs.slice(0, i).filter(x => x.conn === m.conn && x.dir === d && x.kind !== 'syn').reduce((s, x) => s + 12 + length(x), 1);
    const n = length(m), k = pad(m, n), type = m.type || TYPE[m.kind];
    return W.tcp(host(m), { sport: out ? sport : 49, dport: out ? 49 : sport, name: out ? 'TACACS+' : '', seq: sent(m.dir), ack: sent(out ? 'in' : 'out'), flags: ['PSH', 'ACK'] }, p => {
      p.layer('TACACS+ header', `${NAME[type].toLowerCase()}, session ${m.sess}, packet ${m.seq}`, true);
      p.f('Version', '0xc0', [0xc0], 'Major version 12, minor version 0. The header is never scrambled, so anyone on the path can read these 12 bytes.');
      p.f('Type', `${type}, ${NAME[type]}`, [type], '1 authentication, 2 authorization, 3 accounting. Each is a session of its own.');
      p.f('Sequence number', m.seq, [m.seq], `Counts packets in this session. The device sends odd numbers and the server even ones. A new session starts at 1${m.seq === 1 ? ', as here' : ''}.`);
      p.f('Flags', m.single ? '0x04, single connection' : '0x00', [m.single ? 4 : 0], m.single ? 'Offers to keep this TCP connection for more sessions. It counts only in the first two packets, and only if both sides set it.' : 'Bit 0x01 would mean that the body isn’t scrambled at all. Never accept that outside a lab. Bit 0x04 offers a single connection.');
      p.f('Session ID', '0x' + sid(m.sess).toString(16), W.u32(sid(m.sess)), 'Random, and the same in every packet of this session. It feeds the pad, so the same password looks different each time.');
      p.f('Length', n, W.u32(n), 'Bytes in the body. An eavesdropper sees this, and it hints at the length of a password.');
      if (!clear) { p.layer('TACACS+ body', 'scrambled', true); p.f('Body', `${n} bytes`, xor(plain(m), k), 'This is all that an eavesdropper sees. The body is XORed with an MD5 pad made from the session ID, the shared key, the version and the sequence number.'); return; }
      p.layer('TACACS+ body', m.other ? 'as its sender meant it' : 'read with the shared key', true); let at = 0;
      for (const [name, shown, b, why] of body(m)) { p.f(name, shown, b.map(x => x ^ k[at++]), why); }
    }).look(!clear ? 'Body' : m.kind === 'ask' ? (m.what === 'shell' ? 'Argument 2' : `Argument ${m.args.length - 1}`) : m.kind === 'yes' && m.args.length ? 'Argument 1' : m.kind === 'acct' && m.flag === 4 ? `Argument ${m.args.length}` : LOOK[m.kind]);
  }

  const REQ = Array.from({ length: 16 }, (_, i) => (i * 73 + 29) * 7 & 255);
  function radius(m, clear) {
    const h = host(m), out = m.dir === 'out', t = (type, name, s, note, shown = s) => ({ type, name, shown, bytes: C(s), note }), who = t(1, 'User-Name', m.user, 'Readable by anyone on the path.');
    const nas = { type: 4, name: 'NAS-IP-Address', shown: A.IP.R1, bytes: W.ip(A.IP.R1), note: 'The device that asks. NAS means network access server, a name from the days of dial-up.' }, line = t(87, 'NAS-Port-Id', m.port, 'The line on the device.'), from = t(31, 'Calling-Station-Id', m.rem, 'Where the user comes from. Also readable.');
    if (m.kind === 'req') return U.radius(h, { code: 1, id: 21, sport: 49211, secret: m.key, auth: REQ, attrs: [who, { type: 2, name: 'User-Password', shown: clear ? m.pw : 'hidden', bytes: U.password(m.pw, m.key, REQ), note: 'The only part that is hidden, with the same kind of MD5 pad that TACACS+ uses for its whole body.' }, nas, line, from] }).look('User-Password');
    if (m.kind === 'accept' || m.kind === 'reject') { const yes = m.kind === 'accept'; return U.radius(h, { code: yes ? 2 : 3, id: 21, sport: 1812, dport: 49211, secret: m.key, reqAuth: REQ, attrs: yes ? [{ type: 26, name: 'Cisco-AVPair', shown: 'shell:priv-lvl=15', bytes: U.vendor(9, 1, C('shell:priv-lvl=15')), note: 'Authorization inside the Accept. Vendor 9 is Cisco. Other vendors use attributes of their own.' }] : [t(18, 'Reply-Message', 'Authentication failed', 'Text for the user.')] }).look(yes ? 'Cisco-AVPair' : 'Code'); }
    const attrs = [{ type: 40, name: 'Acct-Status-Type', shown: '1, Start', bytes: W.u32(1), note: '1 start, 2 stop, 3 an update on the way. There is no value for a command.' }, t(44, 'Acct-Session-Id', '00000029', 'Pairs the start record with the stop record.'), who, nas, line, from];
    const ask = U.radius(m.kind === 'racct' ? h : host({ ...m, dir: 'out' }), { code: 4, id: 22, sport: 49212, dport: 1813, secret: m.key, attrs }); if (m.kind === 'racct') return ask.look('Acct-Status-Type');
    const f = ask.layers.flatMap(l => l.fields).find(x => x.n === 'Authenticator');
    return U.radius(h, { code: 5, id: 22, sport: 1813, dport: 49212, secret: m.key, reqAuth: ask.bytes.slice(f.o, f.o + 16) });
  }
  const make = (msgs, i, clear) => (msgs[i].radius ? radius(msgs[i], clear) : tacacs(msgs, i, clear));

  const api = { make, body, plain, pad, xor, misread, length, hexs, sid };
  if (node) module.exports = api; else root.AaaPackets = api;
})(typeof self !== 'undefined' ? self : this);
