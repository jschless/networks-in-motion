const test = require('node:test'), assert = require('node:assert');
const A = require('../src/js/apis.js'), P = require('../src/js/apis-packets.js'), T = require('./tshark.js');
const clean = t => { assert.ok(t && !/undefined|NaN|null|\[object/.test(t), t); assert.ok(!/\s$|  /.test(t), t); assert.ok(t.split(/[.?] (?=[A-Z0-9“])/).length <= 5, t); };
const rests = [], commits = [], streams = [];
for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) for (const target of ['port', 'loop']) for (const fault of ['none', 'pass', 'ctype', 'slash', 'typo', 'reader']) for (const fmt of ['json', 'xml']) rests.push(A.rest({ method, target, fault, fmt }));
for (const target of ['cand', 'run']) for (const lock of ['on', 'off']) for (const commit of ['plain', 'conf']) for (const fault of ['none', 'uplink', 'missing', 'bob', 'crash']) commits.push(A.commit({ target, lock, commit, fault }));
for (const how of A.HOWS) for (const what of ['flap', 'burst', 'dead', 'restart']) for (const who of ['in', 'out']) for (const fw of ['open', 'in']) streams.push(A.stream({ how, what, who, fw }));
const pick = (list, o) => list.find(m => Object.keys(o).every(k => m.o[k] === o[k])), text = p => Buffer.from(p.bytes).toString('latin1');

test('RESTCONF: the codes of RFC 8040', () => {
  const code = (method, target, fault = 'none') => pick(rests, { method, target, fault }).code;
  assert.deepEqual(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(m => code(m, 'port')), [200, 409, 204, 204, 204]);
  assert.deepEqual(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(m => code(m, 'loop')), [404, 201, 201, 404, 404]);
  for (const m of rests) {
    const { method, target, fault } = m.o, body = A.hasBody(method);
    if (fault === 'pass') assert.equal(m.code, 401);
    else if (fault === 'ctype' && body) assert.equal(m.code, 415);
    else if (fault === 'typo' && body) assert.equal(m.code, 400);
    else if (fault === 'slash' && target === 'port' && method !== 'POST') assert.equal(m.code, 404);
    else if (fault === 'reader' && method !== 'GET') assert.equal(m.code, 403);
    else assert.equal(m.code, code(method, target), 'a harmless fault changes nothing');
    if (m.at) assert.deepEqual(m.after, m.before, 'a refused request changes nothing');
    assert.equal(m.at === null, m.code < 300); m.ev.forEach(e => clean(e.note));
  }
});
test('RESTCONF: PUT replaces, PATCH merges, and only POST and DELETE differ the second time', () => {
  const r = method => pick(rests, { method, target: 'port', fault: 'none' });
  assert.equal(r('PUT').after.ip, undefined); assert.equal(r('PUT').after.enabled, true, 'the default comes back');
  assert.equal(r('PATCH').after.ip, '10.0.1.1'); assert.equal(r('PATCH').after.description, 'To branch 12'); assert.equal(r('DELETE').after, undefined); assert.deepEqual(r('GET').after, r('GET').before);
  const again = (method, target) => pick(rests, { method, target, fault: 'none' }).again;
  assert.equal(again('POST', 'loop'), 409); assert.equal(again('DELETE', 'port'), 404); assert.equal(again('PUT', 'loop'), 204); assert.equal(again('PUT', 'port'), 204); assert.equal(again('PATCH', 'port'), 204);
});
test('NETCONF: what protects against what', () => {
  const c = o => pick(commits, { target: 'cand', lock: 'on', commit: 'conf', fault: 'none', ...o }), end = m => m.ev.at(-1).st;
  assert.equal(end(c({})).run[A.PORTS[1]], 'off'); assert.ok(!end(c({})).trial);
  assert.ok(end(c({ fault: 'uplink' })).reach, 'the timer brings the uplink back'); assert.ok(!end(c({ fault: 'uplink', commit: 'plain' })).reach); assert.ok(!end(c({ fault: 'uplink', target: 'run' })).reach);
  assert.equal(end(c({ fault: 'bob' })).run[A.PORTS[1]], 'on'); assert.ok(c({ fault: 'bob' }).ev.some(e => e.label === 'lock-denied')); assert.equal(end(c({ fault: 'bob' })).run[A.PORTS[2]], 'on');
  assert.equal(end(c({ fault: 'bob', lock: 'off' })).run[A.PORTS[2]], 'off', 'the commit takes Bob’s edit along');
  assert.equal(end(c({ fault: 'crash', commit: 'plain' })).run[A.PORTS[1]], 'on'); assert.equal(end(c({ fault: 'crash', commit: 'plain', lock: 'off' })).run[A.PORTS[1]], 'off', 'the leftover edit goes live later'); assert.equal(end(c({ fault: 'crash' })).run[A.PORTS[1]], 'on', 'the end of the session undoes a trial');
  for (const m of commits) {
    m.ev.forEach((e, i) => { clean(e.note); if (e.pkt?.kind === 'edit' && m.o.target === 'cand') assert.deepEqual(e.st.run, i ? m.ev[i - 1].st.run : e.st.run, 'an edit of the candidate never touches running'); assert.ok(!('GigabitEthernet0/0/11' in e.st.run)); });
    if (m.o.lock === 'on' && m.o.target === 'cand') for (const e of m.ev) assert.ok(!(e.st.cand[A.PORTS[2]] === 'off' && e.st.cand[A.PORTS[1]] === 'off'), 'with locks, two edits never mix');
    const last = end(m); if (last.M !== 'frozen') assert.notEqual(last.lock, 'M', 'no lock outlives its session');
  }
});
test('streaming: who learns what, and when', () => {
  const v = (how, what, who = 'in', fw = 'open') => A.verdict(pick(streams, { how, what, who, fw }));
  assert.deepEqual(A.HOWS.map(h => v(h, 'flap')), ['never', 'never, but 70 Mb/s', 'at once', 'at once']);
  assert.deepEqual(A.HOWS.map(h => v(h, 'burst')), ['190 Mb/s of 1000', '640 Mb/s of 1000', 'never', 'never']);
  assert.deepEqual(A.HOWS.map(h => v(h, 'dead')), ['after 37 s', 'after 8 s', 'never', 'after 28 s']);
  assert.deepEqual(A.HOWS.map(h => v(h, 'restart')), ['after 27 s', 'after 16 s', 'after 16 s', 'after 16 s']);
  for (const m of streams) {
    assert.equal(m.blocked, m.o.fw === 'in' && (m.o.how === 'poll' || m.o.who === 'in')); m.ev.filter(e => e.note).forEach(e => clean(e.note));
    if (m.blocked) { assert.equal(m.known.at(-1).x, 'unknown'); assert.ok(m.ev.every(e => !e.from || e.stop)); }
    m.known.forEach((k, i) => { assert.ok(k.b > k.a || k.a === 0); if (i) assert.equal(k.a, m.known[i - 1].b); }); assert.equal(m.known.at(-1).b, A.END);
    m.ev.filter(e => e.from === 'R1').forEach(e => assert.ok(m.alive(e.t), 'a dead router says nothing')); m.ev.forEach((e, i) => assert.ok(!i || e.t >= m.ev[i - 1].t));
    m.rates.forEach(r => assert.equal(r.v, Math.round(((m.octets(r.b) - m.octets(r.a)) * 8) / (r.b - r.a) / 1e6)));
  }
});
/* Every tag closes in the right order. */
const wellFormedXml = s => { const open = []; for (const [, end, name, self] of s.matchAll(/<(\/?)([\w-]+)[^<>]*?(\/?)>/g)) { if (self) continue; if (end) assert.equal(open.pop(), name, s); else open.push(name); } assert.deepEqual(open, []); };
test('bodies: JSON parses, XML is well formed, lengths are right', () => {
  for (const m of rests) for (const id of ['ask', 'reply']) {
    const t = text(P.restPacket(m, id, 'plain')).slice(54), [head, body] = [t.slice(0, t.indexOf('\r\n\r\n')), t.slice(t.indexOf('\r\n\r\n') + 4)], n = /Content-Length: (\d+)/.exec(head);
    if (n) assert.equal(+n[1], body.length); else assert.equal(body, '');
    if (body) { if (m.o.fmt === 'json') JSON.parse(body); else wellFormedXml(body); }
    if (id === 'ask') assert.equal(Buffer.from(/Basic (\S+)/.exec(head)[1], 'base64').toString(), `${m.req.user}:${m.req.password}`);
  }
  for (const m of commits) for (const e of m.ev) if (e.pkt) for (const msg of P.xml(e.pkt)) wellFormedXml(msg.map(l => l[1]).join('\n'));
});
test('NETCONF 1.1 chunks have the right size, and both views are equally long', () => {
  for (const m of commits) m.ev.forEach((e, i) => { if (!e.pkt) return; const p = P.commitPacket(m, i, 'open'), t = text(p); assert.equal(p.bytes.length, P.commitPacket(m, i, 'sent').bytes.length); assert.equal((p.bytes.length - 54 - 20) % 16, 0);
    for (const c of t.matchAll(/\n#(\d+)\n/g)) assert.equal(t.slice(c.index + c[0].length + +c[1]).slice(0, 4), '\n##\n'); assert.equal(/\]\]>\]\]>/.test(t), e.pkt.kind === 'hello'); });
  for (const m of streams) m.ev.forEach((e, i) => { if (e.from) assert.equal(P.streamPacket(m, i, 'open').bytes.length, P.streamPacket(m, i, 'sent').bytes.length); });
});
/* A small protocol buffer reader, written from the encoding rules and not from the encoder. */
function proto(b) { const out = []; let i = 0; const v = () => { let x = 0n, s = 0n, c; do { c = b[i++]; x |= BigInt(c & 127) << s; s += 7n; } while (c & 128); return x; };
  while (i < b.length) { const k = Number(v()); if ((k & 7) === 0) out.push([k >> 3, v()]); else { assert.equal(k & 7, 2); const n = Number(v()); out.push([k >> 3, b.slice(i, i + n)]); i += n; assert.ok(i <= b.length); } } return out; }
const get = (b, ...path) => path.reduce((x, f) => proto(x).filter(y => y[0] === f)[0][1], b), str = b => Buffer.from(b).toString();
test('gNMI messages decode to what the figure says', () => {
  const sample = pick(streams, { how: 'sample', what: 'burst', who: 'in', fw: 'open' }), beat = pick(streams, { how: 'beat', what: 'flap', who: 'in', fw: 'open' });
  const sub = P.gnmiBytes(sample.ev.find(e => e.kind === 'sub'), 'sample'), list = proto(get(sub, 1)).filter(x => x[0] === 2); assert.equal(list.length, 2); assert.equal(get(list[0][1], 2), 2n); assert.equal(get(list[0][1], 3), 10000000000n); assert.equal(get(sub, 1, 8), 2n);
  const b = P.gnmiBytes(beat.ev.find(e => e.kind === 'sub'), 'beat'); assert.equal(get(b, 1, 2, 2), 1n); assert.equal(get(b, 1, 2, 5), 30000000000n);
  assert.deepEqual(proto(get(b, 1, 2, 1)).map(x => str(get(x[1], 1))), ['interfaces', 'interface', 'state', 'oper-status']);
  for (const m of streams) for (const e of m.ev) if (e.kind === 'upd') { const n = get(P.gnmiBytes(e, m.o.how), 1), ups = proto(n).filter(x => x[0] === 4); assert.equal(Number(get(n, 1) / 1000000n) / 1000, Date.UTC(2026, 2, 3, 10) / 1000 + e.t); assert.equal(str(get(ups[0][1], 3, 1)), e.state.toUpperCase()); assert.equal(ups.length, e.counter ? 2 : 1); if (e.counter) assert.equal(Number(get(ups[1][1], 3, 3)), e.octets); }
  assert.equal(get(P.gnmiBytes({ kind: 'sync' }, 'sample'), 3), 1n);
});
test('packets', { skip: T.missing }, () => {
  const opened = [], sealed = new Map(), plain = [], put = p => sealed.set(p.bytes.join(), p);
  for (const m of rests) { for (const id of ['ask', 'reply']) { opened.push(P.restPacket(m, id, 'open')); put(P.restPacket(m, id, 'sent')); plain.push(P.restPacket(m, id, 'plain')); assert.equal(P.restPacket(m, id, 'open').bytes.length, P.restPacket(m, id, 'sent').bytes.length); } put(P.restPacket(m, 'tls')); }
  for (const m of commits) if (m.o.target === 'cand' || m.o.commit === 'plain') m.ev.forEach((e, i) => { if (e.pkt) { opened.push(P.commitPacket(m, i, 'open')); put(P.commitPacket(m, i, 'sent')); } });
  for (const m of streams) if (!m.blocked) m.ev.forEach((e, i) => { if (e.from && !e.stop) { opened.push(P.streamPacket(m, i, 'open')); put(P.streamPacket(m, i, 'sent')); } }); else m.ev.forEach((e, i) => { if (e.kind === 'syn' && !e.n) opened.push(P.streamPacket(m, i, 'sent')); });
  /* The scenarios share their port numbers, so each packet is judged by itself. The next test checks the sequence numbers. */
  const alone = { prefs: ['tcp.analyze_sequence_numbers:FALSE'] }, list = [...sealed.values()]; T.wellFormed(list); T.wellFormed(opened); T.wellFormed(plain); for (const p of [...opened, ...list]) assert.ok(p.bytes.length <= 1514, 'fits in one frame');
  const has = T.has(T.judge(list, alone)); has(/port: 443/i); has(/port: 830/i); has(/port: 9339/i); has(/port: 57500/i); has(/application data/i);
  /* The same HTTP text on port 80, where Wireshark can read it. */
  const http = T.has(T.judge(plain, alone)); for (const c of [200, 201, 204, 400, 401, 403, 404, 409, 415]) http(new RegExp(`status code: ${c}`, 'i')); for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) http(new RegExp(`method: ${m}`, 'i')); http(/interface=GigabitEthernet0%2F0%2F1/); http(/ops:Rest-4me/);
});
test('NETCONF: the sequence numbers of a session go on without a gap', () => {
  const field = (p, n) => { const f = p.layers.flatMap(l => l.fields).find(x => x.n === n); return p.bytes.slice(f.o, f.o + f.l).reduce((a, b) => a * 256 + b, 0); };
  let checked = 0;
  for (const m of commits) { const next = {}; m.ev.forEach((e, i) => { if (!e.pkt) return; const p = P.commitPacket(m, i, 'sent'), ports = [field(p, 'Source port'), field(p, 'Destination port')].join(), seq = field(p, 'Sequence number'); if (ports in next) { assert.equal(seq, next[ports], `${JSON.stringify(m.o)} ${e.label}`); checked++; } next[ports] = seq + p.bytes.length - 54; }); }
  assert.ok(checked > 100);
});
