/* Turns the events of the API figures into packets: RESTCONF in TLS, NETCONF in SSH, gNMI in gRPC in TLS.
   Every message exists twice with the same size: as sent, and opened, which is what the two ends see. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire, A = node ? require('./apis.js') : root.Apis, { u16, u32 } = W;
  const M = node ? require('./monitoring.js') : root.Monitoring, MP = node ? require('./monitoring-packets.js') : root.MonitoringPackets;
  const IP = { M: M.IP.M, R1: M.IP.R1, Bob: '10.0.9.50' }, MAC = { M: '02:00:00:00:00:4d', R1: '02:00:00:00:10:02', Bob: '02:00:00:00:00:0b' };
  const chars = s => Array.from(new TextEncoder().encode(s)), way = (a, b) => ({ smac: MAC[a], dmac: MAC[b], src: IP[a], dst: IP[b], ...(a === 'R1' ? { ttl: 255 } : { ttl: 63 }) });
  const filler = (n, seed) => Array.from({ length: n }, (_, i) => (Math.imul(i * 7 + seed * 131 + 17, 2654435761) >>> 13) & 255);
  const sizeOf = body => { const q = new W.Packet(); body(q); return q.bytes.length; }, b64 = s => { const T = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', b = chars(s); let o = ''; for (let i = 0; i < b.length; i += 3) { const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0); o += T[n >> 18] + T[(n >> 12) & 63] + (i + 1 < b.length ? T[(n >> 6) & 63] : '=') + (i + 2 < b.length ? T[n & 63] : '='); } return o; };
  /* Lines of text, each one a field: [name, text, why]. */
  const lines = (p, list, nl) => list.forEach(([n, t, why]) => p.f(n, t.trim() || '(empty)', chars(t + nl), why));

  /* One TLS 1.3 record. The content type inside and the tag add 17 bytes. */
  const tls = (p, open, body, seed) => {
    const n = sizeOf(body) + 17; p.layer('TLS record', open ? `opened, ${n} bytes` : `encrypted, ${n} bytes`, !open);
    p.f('Record type', '23, application data', [23], 'All that TLS 1.3 shows about its content. Even the end of a connection looks like this.'); p.f('Version', '0x0303', [3, 3], 'Says 1.2 for the sake of old middleboxes. The real version was agreed on in the handshake.'); p.f('Record length', n, u16(n), 'Somebody on the path can still see how much is sent and when.');
    if (!open) return p.f('Encrypted data', `${n} bytes`, filler(n, seed), 'The URL, the password and the data are all in here. Choose “Opened” to see what the two ends see.');
    body(p); p.layer('End of the TLS record', '17 bytes'); p.f('Real content type', 23, [23], 'Hidden inside the encryption.'); p.f('Tag', '16 bytes', filler(16, seed + 1), 'Proves that nobody changed the record.');
  };
  /* One SSH packet with AES-GCM, which leaves only the length readable. */
  const ssh = (p, open, body, seed) => {
    const n = sizeOf(body), data = 9 + n, pad = (k => (k < 4 ? k + 16 : k))(16 - ((data + 1) % 16)), len = 1 + data + pad;
    p.layer('SSH packet', open ? `opened, ${len} bytes` : `encrypted, ${len} bytes`, !open); p.f('Packet length', len, u32(len), 'Readable with AES-GCM, because the receiver has to know where the packet ends. Other ciphers hide it.');
    if (!open) { p.f('Encrypted data', `${len} bytes`, filler(len, seed), 'The operation and the configuration are in here. Choose “Opened” to see what the two ends see.'); return p.f('Tag', '16 bytes', filler(16, seed + 1), 'A changed packet ends the session.'); }
    p.f('Padding length', pad, [pad], 'Fills the packet up to a multiple of 16 bytes.'); p.f('Message', '94, channel data', [94], 'SSH carries any stream of bytes. NETCONF is the subsystem that the client asked for when it opened the channel.'); p.f('Channel', 0, u32(0), 'One SSH connection can carry several channels.'); p.f('Data length', n, u32(n), 'Bytes of NETCONF that follow.');
    body(p); p.layer('End of the SSH packet', `${pad + 16} bytes`); p.f('Padding', `${pad} bytes`, filler(pad, seed + 2), 'Random bytes.'); p.f('Tag', '16 bytes', filler(16, seed + 1), 'A changed packet ends the session.');
  };
  const syn = (from, to, port, name, sport, why) => W.tcp(way(from, to), { sport, dport: port, name, seq: 1000, flags: ['SYN'], mss: 1460, open: true }, p => { p.layers[p.layers.length - 1].fields.find(f => f.n === 'Destination port').note = why; }).look('Destination port');

  /* ---- RESTCONF ---- */
  const JTYPE = { ethernetCsmacd: 'iana-if-type:ethernetCsmacd', softwareLoopback: 'iana-if-type:softwareLoopback' }, NS = 'urn:ietf:params:xml:ns:yang:';
  const WHAT = { name: 'The key of the list. It must be the same as in the URL.', description: 'A leaf: one name, one value.', descripton: 'Misspelled. The model has no such leaf, so R1 has to refuse. A command line would answer “Invalid input”, and a scraper might miss it.', type: 'The model demands a type for every interface. The value comes from another module, iana-if-type, so its name goes along.', enabled: 'True means “no shutdown”. It is true unless you say otherwise.', ip: 'The address. It lives in the module ietf-ip, which adds it to the interface.', mask: 'The mask as a leaf of its own.' };
  /* The same entry as lines of JSON or XML. */
  function data(x, fmt) {
    const keys = Object.keys(x).filter(k => k !== 'ip' && k !== 'mask'), out = [], add = (n, t, w) => out.push([n, t, w]);
    if (fmt === 'json') {
      add('Open', '{"ietf-interfaces:interface":[{', 'JSON names the module at the top and wherever it changes. A list is an array, even with one entry.');
      keys.forEach((k, i) => add(k, ` "${k}":${k === 'enabled' ? x[k] : `"${k === 'type' ? JTYPE[x[k]] : x[k]}"`}${i < keys.length - 1 || x.ip ? ',' : ''}`, WHAT[k]));
      if (x.ip) { add('ipv4', ' "ietf-ip:ipv4":{"address":[{', 'Another module adds this container, so its name is in front.'); add('ip', `  "ip":"${x.ip}",`, WHAT.ip); add('netmask', `  "netmask":"${x.mask}"`, WHAT.mask); add('Close ipv4', ' }]}', 'The end of the address list and of the container.'); }
      add('Close', '}]}', 'The end of the entry, the list and the message.');
    } else {
      add('Open', `<interface xmlns="${NS}ietf-interfaces">`, 'XML uses the module’s namespace where JSON uses its name. The wrong namespace means the wrong model, whatever the element is called.');
      keys.forEach(k => add(k, k === 'type' ? ` <type xmlns:t="${NS}iana-if-type">t:${x[k]}</type>` : ` <${k}>${x[k]}</${k}>`, WHAT[k]));
      if (x.ip) { add('ipv4', ` <ipv4 xmlns="${NS}ietf-ip"><address>`, 'Another module adds this container, so it has its own namespace.'); add('ip', `  <ip>${x.ip}</ip>`, WHAT.ip); add('netmask', `  <netmask>${x.mask}</netmask>`, WHAT.mask); add('Close ipv4', ' </address></ipv4>', 'The end of the address and of the container.'); }
      add('Close', '</interface>', 'The end of the entry.');
    }
    return out;
  }
  const errors = (r, fmt) => { const type = r.at === 'Login' || r.at === 'Rights' ? 'protocol' : 'application', W1 = 'Which part of the software complains: transport, rpc, protocol or application.', W2 = 'The machine-readable reason, from a fixed list that NETCONF uses too. Let your program read this, not the text.', W3 = 'For people. The wording differs between vendors and releases.';
    return fmt === 'json' ? [['Open', '{"ietf-restconf:errors":{"error":[{', 'Errors have a model too, ietf-restconf.'], ['error-type', ` "error-type":"${type}",`, W1], ['error-tag', ` "error-tag":"${r.tag}",`, W2], ['error-message', ` "error-message":"${r.text}"`, W3], ['Close', '}]}}', 'The end of the message.']]
      : [['Open', `<errors xmlns="${NS}ietf-restconf"><error>`, 'Errors have a model too, ietf-restconf.'], ['error-type', ` <error-type>${type}</error-type>`, W1], ['error-tag', ` <error-tag>${r.tag}</error-tag>`, W2], ['error-message', ` <error-message>${r.text}</error-message>`, W3], ['Close', '</error></errors>', 'The end of the message.']]; };
  const length = l => l.reduce((n, x) => n + chars(x[1]).length + 1, 0);
  function ask(r) {
    const q = r.req, fmt = r.o.fmt, body = q.body ? data(q.body, fmt) : [], VERB = { GET: 'GET reads and never changes anything.', POST: 'POST creates an entry in the list that the URL names. It fails if the entry exists.', PUT: 'PUT creates or replaces. Whatever the body doesn’t mention is gone afterward.', PATCH: 'PATCH merges. Whatever the body doesn’t mention stays.', DELETE: 'DELETE removes the entry and everything below it.' };
    const path = q.url.slice(A.LIST.length), head = [['Method', q.method + ' ', VERB[q.method]], ['URL, fixed part', '/restconf/data/', 'The root, then the datastore. Ask /.well-known/host-meta if you don’t know the root.'], ['URL, module and container', 'ietf-interfaces:interfaces', 'The name of the YANG module, a colon, and the container at the top of it.']];
    if (path) head.push(['URL, list and key', path, r.at === 'URL' ? 'The slashes inside the name aren’t encoded, so R1 reads them as separators. It should say 0%2F0%2F1.' : path.includes('%2F') ? 'The list, an equals sign and the key. %2F is a slash inside the name. A plain slash would start a new part of the path.' : 'The list, an equals sign and the key.']);
    return p => {
      p.layer('HTTP request', `${q.method} ${path.slice(1) || 'interfaces'}`, true); head.forEach(([n, t, why]) => p.f(n, t.trim(), chars(t), why)); p.f('HTTP version', 'HTTP/1.1', chars(' HTTP/1.1\r\n'), 'The end of the request line.');
      lines(p, [['Host', `Host: ${IP.R1}`, 'The device.'], ['Authorization', `Authorization: Basic ${b64(q.user + ':' + q.password)}`, `The user ${q.user} and the password, only written in base64. Without TLS, anybody on the path could read it. The password here is invented${r.o.fault === 'pass' ? ', and wrong' : ''}.`]], '\r\n');
      if (body.length) lines(p, [['Content-Type', `Content-Type: ${q.ctype}`, r.o.fault === 'ctype' ? 'This is only JSON in general. RESTCONF wants to hear that the JSON follows a YANG model: application/yang-data+json.' : 'The format of the body: data that follows a YANG model.']], '\r\n');
      lines(p, [['Accept', `Accept: application/yang-data+${fmt}`, 'The format that M wants in the answer. If R1 can’t deliver it, the code is 406.'], ...(body.length ? [['Content-Length', `Content-Length: ${length(body)}`, 'Bytes in the body.']] : [])], '\r\n'); p.f('Empty line', '', [13, 10], 'The end of the headers.');
      if (body.length) { p.layer(`Body, ${fmt.toUpperCase()}`, `${length(body)} bytes`, true); lines(p, body, '\n'); }
    };
  }
  const askLook = r => ({ pass: 'Authorization', ctype: r.req.body ? 'Content-Type' : 'Method', slash: r.at === 'URL' ? 'URL, list and key' : 'Method', typo: r.req.body ? 'descripton' : 'Method', reader: 'Authorization', none: 'Method' }[r.o.fault]);
  function reply(r) {
    const fmt = r.o.fmt, body = r.at ? (r.tag && r.code !== 403 ? errors(r, fmt) : []) : r.code === 200 ? data(r.after, fmt) : [];
    const kind = { 2: 'The first digit is 2, so it worked.', 4: 'The first digit is 4, so the request is wrong. Sending it again won’t help.' }[String(r.code)[0]];
    return p => {
      p.layer('HTTP response', `${r.code} ${A.REASON[r.code]}`, true); p.f('Status code', `${r.code} ${A.REASON[r.code]}`, chars(`HTTP/1.1 ${r.code} ${A.REASON[r.code]}\r\n`), `${kind} ${r.at ? `The check that failed was ${r.at}.` : { 200: 'The data follows.', 201: 'Something new exists.', 204: 'There is nothing to send back.' }[r.code]}`);
      if (r.code === 401) lines(p, [['WWW-Authenticate', 'WWW-Authenticate: Basic realm="restconf"', 'How R1 wants you to log in.']], '\r\n');
      if (r.code === 201) lines(p, [['Location', `Location: https://${IP.R1}${A.LIST}/interface=${encodeURIComponent(r.t.name)}`, 'The address of the new entry. Use it for the next request.']], '\r\n');
      if (body.length) lines(p, [['Content-Type', `Content-Type: application/yang-data+${fmt}`, 'The format that M asked for.']], '\r\n');
      if (r.code !== 204) lines(p, [['Content-Length', `Content-Length: ${length(body)}`, 'Bytes in the body.']], '\r\n'); p.f('Empty line', '', [13, 10], 'The end of the headers.');
      if (body.length) { p.layer(`Body, ${fmt.toUpperCase()}`, `${length(body)} bytes`, true); lines(p, body, '\n'); }
    };
  }
  const FAULTS = ['none', 'pass', 'ctype', 'slash', 'typo', 'reader'], METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
  const restPort = o => 50000 + METHODS.indexOf(o.method) * 24 + (o.target === 'loop' ? 12 : 0) + FAULTS.indexOf(o.fault) * 2 + (o.fmt === 'xml' ? 1 : 0);
  /* view: 'open', 'sent' or, for the tests, 'plain': the same text on port 80, where Wireshark can read it. */
  function restPacket(r, id, view) {
    const sport = restPort(r.o), plain = view === 'plain', port = plain ? 80 : 443, body = id === 'ask' ? ask(r) : reply(r), up = id === 'ask', q = sizeOf(ask(r)) + (plain ? 0 : 22);
    if (id === 'tls') return syn('M', 'R1', 443, 'HTTPS', sport, 'RESTCONF uses ordinary HTTPS. If the port is closed, the interface isn’t turned on, or an access list is in the way.');
    /* The TLS handshake before this point is counted as 517 bytes one way and 1,800 the other. */
    const seg = up ? { sport, dport: port, name: plain ? 'HTTP' : 'HTTPS', seq: 1518, ack: 6801 } : { sport: port, dport: sport, seq: 6801, ack: 1518 + q };
    return W.tcp(up ? way('M', 'R1') : way('R1', 'M'), { ...seg, flags: ['PSH', 'ACK'] }, p => (plain ? body(p) : tls(p, view === 'open', body, sport + (up ? 0 : 500)))).look(view === 'sent' ? 'Encrypted data' : up ? askLook(r) : 'Status code');
  }

  /* ---- NETCONF ---- */
  const BASE = 'urn:ietf:params:xml:ns:netconf:base:1.0', CAP = 'urn:ietf:params:netconf:';
  const rpc = (id, inner) => [['rpc', `<rpc message-id="${id}" xmlns="${BASE}">`, 'A request. The answer repeats the number, so a client can send several requests without waiting.'], ...inner, ['End of rpc', '</rpc>', 'The end of the request.']];
  const answerTo = (id, inner) => [['rpc-reply', `<rpc-reply message-id="${id}" xmlns="${BASE}">`, 'The answer to the request with the same number.'], ...inner, ['End of rpc-reply', '</rpc-reply>', 'The end of the answer.']];
  const target = s => ['target', ` <target><${s}/></target>`, s === 'candidate' ? 'The draft. Nothing here affects the network until a commit.' : 'The configuration in use. The change counts at once.'];
  const editXml = (store, port) => [['edit-config', '<edit-config>', 'Changes a part of a configuration.'], target(store), ['config', ' <config>', 'The data. The default operation is merge: what you don’t mention stays, as with PATCH.'], ['interfaces', `  <interfaces xmlns="${NS}ietf-interfaces">`, 'The container at the top of the model, with the module’s namespace.'], ['interface', '   <interface>', 'An entry of the list.'],
    ['name', `    <name>${port}</name>`, port === A.PORTS[0] ? 'Typed wrong. This is the uplink, and nothing in the message can tell R1 that you meant 0/0/1.' : port === 'GigabitEthernet0/0/11' ? 'Typed wrong. Merge creates an entry that doesn’t exist, so this starts a new interface.' : 'The key. Merge looks for this entry, and would create it if it weren’t there.'],
    ['enabled', '    <enabled>false</enabled>', 'The one leaf that changes. False is the model’s word for “shutdown”.'], ['End of the data', '   </interface></interfaces>', 'Every element is closed. A message that isn’t well-formed is refused as a whole.'], ['End of edit-config', ' </config></edit-config>', 'The end of the operation.']];
  const lockXml = (store, un) => [[un ? 'unlock' : 'lock', `<${un ? 'un' : ''}lock>`, un ? 'Gives the lock back.' : 'Nobody else may change this configuration while the session has the lock, neither over NETCONF nor in another way.'], target(store), [`End of ${un ? 'unlock' : 'lock'}`, `</${un ? 'un' : ''}lock>`, 'The end of the operation.']];
  /* The messages in one packet, each a list of lines. */
  function xml(k) {
    if (k.kind === 'hello') { const caps = k.server ? ['base:1.1', 'capability:candidate:1.0', 'capability:confirmed-commit:1.1', 'capability:validate:1.1', 'capability:rollback-on-error:1.0'] : ['base:1.1'], why = { 'base:1.1': 'The version of the protocol. If both say 1.1, messages are sent in chunks from here on.', 'capability:candidate:1.0': 'R1 has a candidate. Without this line, you can only write to running.', 'capability:confirmed-commit:1.1': 'R1 can take a commit back by itself.', 'capability:validate:1.1': 'R1 can check a configuration without using it.', 'capability:rollback-on-error:1.0': 'If one part of an edit fails, R1 can undo the other parts.' };
      return [[['hello', `<hello xmlns="${BASE}">`, 'The first message in each direction. Both sides send it without waiting.'], ['Open capabilities', '<capabilities>', 'What this side can do. A real device also lists its YANG modules, often hundreds.'], ...caps.map(c => [c.split(':').slice(-2)[0] === 'base' ? 'base' : c.split(':')[1], ` <capability>${CAP}${c}</capability>`, why[c]]), ['Close capabilities', '</capabilities>', 'The end of the list.'], ...(k.server ? [['session-id', `<session-id>${A.SID.M}</session-id>`, 'Only the server sends it. It appears in error messages, and kill-session needs it.']] : []), ['End of hello', '</hello>', 'The end of the message.']]]; }
    if (k.kind === 'ok') return (k.two ? [k.id - 1, k.id] : [k.id]).map(id => answerTo(id, [['ok', '<ok/>', 'Done, and there is no data to return. You get this or an rpc-error, never both and never prose.']]));
    if (k.kind === 'error') return [answerTo(k.id, [['rpc-error', '<rpc-error>', 'The request failed.'], ['error-type', ` <error-type>${k.holder ? 'protocol' : 'application'}</error-type>`, 'Which part of the software complains.'], ['error-tag', ` <error-tag>${k.tag}</error-tag>`, k.holder ? 'Somebody else has the lock.' : 'The machine-readable reason. Vendors pick different tags for a missing leaf.'], ['error-severity', ' <error-severity>error</error-severity>', 'It can also be a warning.'], ['error-message', ` <error-message>${k.holder ? 'the configuration database is locked' : `interface ${k.port}: type is not configured`}</error-message>`, 'For people. The wording differs between vendors.'],
      ...(k.holder ? [['error-info', ` <error-info><session-id>${k.holder}</session-id></error-info>`, 'Who has it. Zero means that it isn’t a NETCONF session, for example somebody at the command line.']] : []), ['End of rpc-error', '</rpc-error>', 'The end of the error.']])];
    if (k.kind === 'lock') return [rpc(k.id, lockXml(k.store))];
    if (k.kind === 'edit') return [...(k.lock ? [rpc(k.id - 1, lockXml(k.store))] : []), rpc(k.id, editXml(k.store, k.port))];
    if (k.kind === 'validate') return [rpc(k.id, [['validate', '<validate>', 'Check the whole configuration against the model.'], ['source', ` <source><${k.store}/></source>`, 'What to check.'], ['End of validate', '</validate>', 'The end of the operation.']])];
    if (k.kind === 'commit') return [rpc(k.id, k.conf ? [['commit', '<commit>', 'Turns the candidate into the running configuration.'], ['confirmed', ' <confirmed/>', 'On trial. R1 goes back unless a second commit follows.'], ['confirm-timeout', ` <confirm-timeout>${A.WAIT}</confirm-timeout>`, 'Seconds. Without this line, the standard says 600. Junos uses 10 minutes at the command line too.'], ['End of commit', '</commit>', 'The end of the operation.']] : [['commit', '<commit/>', 'Turns the candidate into the running configuration. After a confirmed commit, this is the confirmation.']])];
    if (k.kind === 'discard') return [rpc(k.id, [['discard-changes', '<discard-changes/>', 'Makes the candidate a copy of running again.']])];
    return [...(k.unlock ? [rpc(k.id, lockXml(k.store, true))] : []), rpc(k.id + (k.unlock ? 1 : 0), [['close-session', '<close-session/>', 'A clean end. R1 finishes what it is doing and releases all locks.']])];
  }
  function netconfBody(k) {
    const old = k.kind === 'hello';
    return p => xml(k).forEach((m, i) => {
      p.layer(`NETCONF ${m[0][0]}`, m[1][0] === 'Open capabilities' ? (k.server ? 'R1’s capabilities' : 'M’s capabilities') : m.length > 8 ? 'edit-config' : m[1][0], true); const n = length(m);
      if (!old) p.f('Chunk header', `${n} bytes follow`, chars(`\n#${n}\n`), 'Version 1.1 says how long each piece is, so nothing in the data can look like the end of the message.');
      lines(p, m, '\n'); p.f('End of message', old ? ']]>]]>' : '##', chars(old ? ']]>]]>' : '\n##\n'), old ? 'Version 1.0 ends each message like this, and a hello always does. If you test by hand and nothing happens, you forgot these six characters.' : 'No more chunks.');
    });
  }
  const commitPort = o => 51000 + ['none', 'uplink', 'missing', 'bob', 'crash'].indexOf(o.fault) * 8 + (o.target === 'cand' ? 4 : 0) + (o.lock === 'on' ? 2 : 0) + (o.commit === 'conf' ? 1 : 0);
  const LOOK = { hello: 'base', ok: 'ok', error: 'error-tag', lock: 'target', validate: 'validate', commit: 'commit', discard: 'discard-changes', close: 'close-session', edit: 'name' };
  /* Event i of a session. Sequence numbers come from the packets before it. */
  function commitPacket(m, i, view) {
    const e = m.ev[i], who = e.from === 'Bob' || e.to === 'Bob' ? 'Bob' : 'M', sport = commitPort(m.o) + (who === 'Bob' ? 500 : 0), size = x => { const q = new W.Packet(); ssh(q, false, netconfBody(x.pkt), 1); return q.bytes.length; };
    let up = 4000, back = 7000; for (const x of m.ev.slice(0, i)) if (x.pkt) { if (x.from === who) up += size(x); else if (x.to === who) back += size(x); }
    const out = e.from !== 'R1', seg = out ? { sport, dport: 830, name: 'NETCONF over SSH', seq: up, ack: back } : { sport: 830, dport: sport, seq: back, ack: up }, look = e.pkt.kind === 'hello' && e.pkt.server ? 'candidate' : e.pkt.conf ? 'confirmed' : LOOK[e.pkt.kind];
    return W.tcp(out ? way(who, 'R1') : way('R1', who), { ...seg, flags: ['PSH', 'ACK'] }, p => ssh(p, view === 'open', netconfBody(e.pkt), sport * 3 + i)).look(view === 'open' ? look : 'Encrypted data');
  }

  /* ---- gNMI: protocol buffers, a gRPC header, an HTTP/2 DATA frame ---- */
  const varint = n => { let x = BigInt(n); const o = []; do { const b = Number(x & 127n); x >>= 7n; o.push(x ? b | 128 : b); } while (x); return o; };
  const num = (f, n) => [f * 8, ...varint(n)], sub = (f, b) => [f * 8 + 2, ...varint(b.length), ...b], str = (f, s) => sub(f, chars(s)), elem = (name, key) => sub(3, [...str(1, name), ...(key ? sub(2, [...str(1, key[0]), ...str(2, key[1])]) : [])]);
  const PORT = 'GigabitEthernet0/0/1', NS_EPOCH = t => BigInt(M.EPOCH) * 1000000000n + BigInt(Math.round(t * 1000)) * 1000000n;
  const PREFIX = [...elem('interfaces'), ...elem('interface', ['name', PORT]), ...elem('state')], STATUS = elem('oper-status'), COUNTER = [...elem('counters'), ...elem('out-octets')];
  /* Each field: [name, shown, bytes, why]. A nested message is written as its header first, then its fields. */
  function gnmi(e, how) {
    const wrap = (n, tag, inner, why) => { const len = inner.reduce((a, x) => a + x[2].length, 0); return [[n, `${len} bytes`, [tag * 8 + 2, ...varint(len)], why], ...inner]; };
    if (e.kind === 'sync') return [['Sync response', 'true', num(3, 1), 'R1 has sent the current value of everything that M asked for. What comes now is news.']];
    if (e.kind === 'sub') { const path = (p, i) => wrap(`Subscription ${i}`, 2, [[`Path ${i}`, '/interfaces/interface[name=' + PORT + ']/state/' + p[0], sub(1, [...PREFIX, ...p[1]]), 'A path through the OpenConfig model, one element at a time. Without a name in brackets, it means all interfaces.'], ...(how === 'sample' ? [[`Mode ${i}`, '2, SAMPLE', num(2, 2), 'Send it at a fixed interval.'], [`Sample interval ${i}`, '10,000,000,000 ns', num(3, 10000000000n), 'In nanoseconds, so 10 seconds. Zero means as fast as the device can.']] : [[`Mode ${i}`, '1, ON_CHANGE', num(2, 1), 'Send it only when it changes. Good for a state, useless for a counter.'], ...(how === 'beat' ? [[`Heartbeat interval ${i}`, '30,000,000,000 ns', num(5, 30000000000n), 'Repeat the value every 30 seconds even if nothing changed. Then silence means that something is wrong.']] : [])])], 'One path, with a mode of its own.');
      const inner = [...path(['oper-status', STATUS], 1), ...(how === 'sample' ? path(['counters/out-octets', COUNTER], 2) : []), ['List mode', 'STREAM', [], ''], ['Encoding', '2, PROTO', num(8, 2), 'Native protocol buffer values. JSON_IETF, number 4, is the other common choice. Not every device offers both.']].filter(x => x[2].length);
      return wrap('Subscribe', 1, inner, 'A SubscribeRequest with a list of paths. The mode of the list is STREAM. That is value zero, and protocol buffers don’t send zeros.'); }
    const T = NS_EPOCH(e.t), up = (n, path, val, show, why) => wrap(`Update ${n}`, 4, [[`Path ${n}`, show[0], sub(1, path), 'The rest of the path, after the prefix.'], [`Value ${n}`, show[1], sub(3, val), why]], 'One path and its value. A Notification can hold many.');
    return wrap('Update message', 1, [['Timestamp', `${T} ns`, num(1, T), 'When R1 read the value, in nanoseconds since 1970. It is R1’s clock, so a delay on the way doesn’t falsify a rate.'], ['Prefix', '/interfaces/interface[name=' + PORT + ']/state', sub(2, PREFIX), 'The common beginning of all paths in this message. The interface is a name, not an ifIndex that can change after a reload.'],
      ...up(1, STATUS, str(1, e.state.toUpperCase()), ['oper-status', e.state.toUpperCase()], 'A word from the model, not a number that you have to look up.'), ...(e.counter ? up(2, COUNTER, num(3, e.octets), ['counters/out-octets', M.num(e.octets)], 'Bytes sent, still a running total as with SNMP. The collector computes the rate.') : [])], 'A SubscribeResponse with one Notification.');
  }
  const gnmiBytes = (e, how) => gnmi(e, how).flatMap(x => x[2]);
  const gnmiBody = (e, how) => p => { const f = gnmi(e, how), n = f.reduce((a, x) => a + x[2].length, 0);
    p.layer('HTTP/2 frame', 'data, stream 1'); p.f('Frame length', n + 5, [((n + 5) >> 16) & 255, ...u16((n + 5) & 65535)], 'Without this header of 9 bytes.'); p.f('Frame type', '0, DATA', [0], 'The headers of the call went ahead in a frame of their own.'); p.f('Frame flags', 'none', [0], 'The stream stays open. That is what makes it a stream.'); p.f('Stream', 1, u32(1), 'One connection can carry many calls side by side.');
    p.layer('gRPC message', `${n} bytes`); p.f('Compressed', 'no', [0], 'One byte in front of every message.'); p.f('Message length', n, u32(n), 'Then the length, so the receiver knows where the message ends.');
    p.layer({ sub: 'gNMI SubscribeRequest', sync: 'gNMI SubscribeResponse', upd: 'gNMI SubscribeResponse' }[e.kind], e.kind === 'upd' ? e.state.toUpperCase() : e.label, true); f.forEach(([a, b, c, d]) => p.f(a, b, c, d + (a === 'Subscribe' || a === 'Update message' ? ' Each field starts with its number from the .proto file. The names aren’t sent.' : ''))); };
  const portOf = (o, n) => 53000 + A.HOWS.indexOf(o.how) * 40 + ['flap', 'burst', 'dead', 'restart'].indexOf(o.what) * 10 + (o.who === 'out' ? 5 : 0) + n;
  function streamPacket(m, i, view) {
    const e = m.ev[i], { o } = m;
    if (e.kind === 'get' || e.kind === 'resp') return MP.poll({ t: e.kind === 'get' ? Math.floor(e.t) : e.t - 1, last: -86400, oper: e.oper || 1, val: e.octets || 0, ...(e.oper === 2 ? { last: A.CUT } : m.o.what === 'flap' && e.t > A.FLAP[1] ? { last: A.FLAP[1] } : {}) }, 64, e.kind === 'resp');
    const inbound = o.who === 'in', dev = inbound ? 9339 : 57500, sess = m.ev.slice(0, i + 1).filter(x => x.kind === 'syn' && !x.stop).length, sport = portOf(o, e.kind === 'syn' ? (e.stop ? 3 : e.n) : sess - 1);
    if (e.kind === 'syn') { const p = syn(inbound ? 'M' : 'R1', inbound ? 'R1' : 'M', dev, inbound ? 'gNMI' : 'telemetry', sport, inbound ? 'gNMI’s registered port. EOS listens on 6030 unless you change it. A firewall has to let this in toward every router.' : 'The collector’s port, 57500 in this example. The firewall sees an ordinary connection from the inside out.'); return p; }
    /* Bytes that this connection has carried so far. */
    const len = x => { const q = new W.Packet(); tls(q, false, gnmiBody(x, o.how), 1); return q.bytes.length; }; let start = i; while (start >= 0 && !(m.ev[start].kind === 'syn' && !m.ev[start].stop)) start--;
    let mine = 9000, theirs = 3000; for (const x of m.ev.slice(start, i)) { if (x.kind === 'upd' || x.kind === 'sync') mine += len(x); if (x.kind === 'sub') theirs += len(x); }
    const fromR = e.from === 'R1', seg = { sport: fromR === inbound ? dev : sport, dport: fromR === inbound ? sport : dev, name: fromR === inbound ? '' : inbound ? 'gNMI' : 'telemetry', seq: fromR ? mine : theirs, ack: fromR ? theirs : mine };
    return W.tcp(way(e.from, e.to), { ...seg, flags: ['PSH', 'ACK'] }, p => tls(p, view === 'open', gnmiBody(e, o.how), sport * 7 + i)).look(view === 'open' ? { sub: 'Mode 1', sync: 'Sync response', upd: e.counter ? 'Value 2' : 'Value 1' }[e.kind] : 'Encrypted data');
  }
  const api = { IP, data, xml, gnmiBytes, restPacket, commitPacket, streamPacket, restPort };
  if (node) module.exports = api; else root.ApisPackets = api;
})(typeof self !== 'undefined' ? self : this);
