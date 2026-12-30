const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/sdaccess.js'), P = require('../src/js/sdaccess-packets.js'), W = require('../src/js/wire.js'), C = require('../src/js/wjoin-crypto.js'), T = require('./tshark.js');
const all = (o, k = Object.keys(o)) => (k.length ? o[k[0]].flatMap(v => all(o, k.slice(1)).map(r => ({ [k[0]]: v, ...r }))) : [{}]);
const finds = all({ to: ['printer', 'web', 'quiet'], seen: ['new', 'seen'], fault: ['none', 'center', 'cp', 'key'] }).map(M.find), roams = all({ what: ['normal', 'smr', 'dead'], to: ['edge', 'border'] }).map(M.roam), tags = all({ who: ['A', 'C', 'V'], app: ['print', 'ssh'], fault: ['none', 'src', 'dst', 'ise'] }).map(M.tags);
const find = o => M.find({ to: 'printer', seen: 'new', fault: 'none', ...o }), roam = o => M.roam({ what: 'normal', to: 'edge', ...o }), tag = o => M.tags({ who: 'A', app: 'print', fault: 'none', ...o });
const types = m => m.steps.flatMap(x => x.tracks.map(t => t.pkt.type));

test('an edge asks once in each direction and then uses its cache', () => {
  assert.deepEqual(types(find({})), ['register', 'register', 'notify', 'notify', 'request', 'reply', 'data', 'request', 'reply', 'data']);
  assert.deepEqual(types(find({ seen: 'seen' })), ['register', 'register', 'notify', 'notify', 'data', 'data']);
});
test('without the control plane node only known pairs talk, without the controller all do', () => {
  assert.equal(find({ fault: 'cp' }).stuck, 'ask'); assert.ok(find({ fault: 'cp', seen: 'seen' }).ok); assert.equal(find({ to: 'web', fault: 'cp' }).stuck, 'ask'); assert.ok(find({ to: 'web', fault: 'cp', seen: 'seen' }).ok);
  assert.ok(find({ fault: 'center' }).ok); assert.deepEqual(Object.values(M.works(['CP1'])), ['yes', 'no', 'no', 'yes']); assert.deepEqual(Object.values(M.works(['CC'])), ['yes', 'yes', 'yes', 'no']);
});
test('an address that nobody registered goes to the border and dies', () => {
  for (const m of [find({ fault: 'key' }), find({ to: 'quiet' })]) { assert.equal(m.stuck, 'border'); assert.equal(m.steps.at(-1).state.cache.E1.P.ttl, 1); assert.ok(!m.steps.at(-1).state.site.P); }
  assert.ok(find({ to: 'web', fault: 'key' }).ok); assert.equal(find({ to: 'quiet', seen: 'seen' }).s.seen, 'new', 'nobody has talked to a silent printer');
});
test('a negative reply covers as much as it can and no pool of the fabric', () => {
  assert.equal(M.hole('203.0.113.10'), '128.0.0.0/1'); assert.equal(M.hole('10.2.99.1'), '10.2.64.0/18'); assert.equal(M.hole('9.9.9.9'), '8.0.0.0/7');
});
test('a move: the sender asks again only after an SMR, and a subscriber doesn’t need one', () => {
  const a = roam({}), kinds = a.ev.filter(e => e.pkt).map(e => e.pkt.type); assert.deepEqual(kinds, ['register', 'notify', 'notify', 'smr', 'request', 'reply']); assert.ok(a.ok); assert.equal(a.lost, 1);
  const b = roam({ what: 'smr' }); assert.ok(!b.ok); assert.equal(b.ev.at(-1).belief.CP1, 'E2'); assert.equal(b.ev.at(-1).belief.E3, 'E1');
  for (const what of ['normal', 'smr', 'dead']) { const m = roam({ what, to: 'border' }); assert.ok(m.ok); assert.equal(m.lost, 0); assert.ok(!m.ev.some(e => e.label === 'SMR')); }
  const d = roam({ what: 'dead' }); assert.ok(d.ok && !d.ev.some(e => e.label === 'SMR'));
});
test('the last edge judges, by both groups', () => {
  const v = o => { const m = tag(o); return [m.ok, m.by]; };
  assert.deepEqual(v({}), [true, 'E2']); assert.deepEqual(v({ app: 'ssh' }), [false, 'E2']); assert.deepEqual(v({ who: 'C' }), [false, 'E2']); assert.deepEqual(v({ who: 'V' }), [false, 'F']);
  for (const fault of ['src', 'dst']) { assert.deepEqual(v({ who: 'C', fault }), [true, 'E2'], 'a missing tag opens the door'); assert.ok(tag({ who: 'C', fault }).wrong); assert.ok(!tag({ fault }).wrong); }
  for (const who of ['A', 'C', 'V']) for (const app of ['print', 'ssh']) assert.equal(tag({ who, app, fault: 'ise' }).ok, tag({ who, app }).ok, 'ISE isn’t in the path');
});
test('narration is clean', () => { for (const x of [...finds, ...tags].flatMap(m => m.steps).concat(roams.flatMap(m => m.ev))) { assert.ok(!/undefined|NaN|\[object|null/.test(x.note), x.note); assert.ok(x.note.split(/[.?:] /).length <= 4, x.note); } });

const seen = new Map(), put = p => (seen.set(p.bytes.join(), p), p);
for (const m of [...finds, ...tags]) for (const x of m.steps) for (const t of x.tracks) for (const l of t.legs) if (l) put(P.make(t.pkt, l));
for (const m of roams) for (const e of m.ev) if (e.from) put(e.data ? P.flow(m.T, e.to) : P.last(e.pkt));
const list = [...seen.values()], named = (n, i = 0) => list.filter(p => p.layers.some(l => l.name === n))[i];
test('our own bytes: the LISP headers and the group tag', () => {
  const v = P.make({ type: 'syn', who: 'C', port: 9100, vn: 'CAMPUS', sgt: 30 }, { from: 'E1', to: 'I1' }).bytes; assert.deepEqual(v.slice(42, 50), [0x88, 0, 0, 30, 0, 0x10, 0x03, 0]); assert.deepEqual(v.slice(36, 38), [0x12, 0xb5]); assert.deepEqual(v.slice(50, 56), [0xba, 0x25, 0xcd, 0xf4, 0xad, 0x38]);
  /* Type, flags and count. Then the nonce, key 1, length 20 and a hash over the message with the hash set to zero. */
  const r = P.make({ type: 'register', from: 'E1', h: 'A', n: 7 }, { from: 'E1', to: 'I1' }).bytes.slice(42), z = [...r]; z.fill(0, 16, 36); assert.deepEqual(r.slice(0, 4), [0x38, 0, 1, 1]); assert.deepEqual(r.slice(12, 16), [0, 1, 0, 20]); assert.deepEqual(r.slice(16, 36), C.hmac(C.chars(P.KEY), z)); assert.deepEqual(r.slice(36, 40), W.u32(1440));
  assert.notDeepEqual(P.make({ type: 'register', from: 'E1', h: 'A', n: 7, bad: true }, { from: 'E1', to: 'I1' }).bytes.slice(58, 78), r.slice(16, 36));
  /* The reply repeats the nonce and goes to the port that the inner UDP header of the request names. */
  const q = P.make({ type: 'request', from: 'E1', h: 'P', src: 'A', n: 9 }, { from: 'E1', to: 'I1' }).bytes, a = P.make({ type: 'reply', to: 'E1', h: 'P', n: 9, rloc: 'E2', eid: '10.2.30.15/32', ttl: 1440 }, { from: 'I1', to: 'E1' }).bytes;
  assert.equal(q[42], 0x80); assert.deepEqual(q.slice(74, 78), [0x10, 0, 0, 1]); assert.deepEqual(q.slice(78, 86), a.slice(46, 54)); assert.deepEqual(q.slice(66, 68), a.slice(36, 38));
  assert.equal(P.last({ type: 'smr', from: 'E1', to: 'E3', h: 'A', src: 'P', n: 3 }).bytes[42], 0x11);
});
test('packets', { skip: T.missing }, () => {
  T.wellFormed(list); const text = T.judge(list), has = T.has(text); assert.ok(named('LISP Map-Reply'));
  if (process.env.SHOW) require('fs').writeFileSync(process.env.SHOW, text);
  for (const re of [/Type: [^\n]*Map-Request/i, /Type: [^\n]*Map-Reply/i, /Type: [^\n]*Map-Register/i, /Type: [^\n]*Map-Notify/i, /Type: [^\n]*Encapsulated/i, /Instance ID: 4099\b/i, /10\.2\.30\.15\/32/, /128\.0\.0\.0\/1/, /10\.255\.2\.2\b/, /10\.255\.2\.11\b/, /Group Policy ID: 30\b/i, /Group Policy ID: 50\b/i, /Group Policy ID: 0\b/i, /VXLAN Network Identifier[^\n]*: 4099\b/i, /VXLAN Network Identifier[^\n]*: 4100\b/i, /cts:security-group-tag=001E-00/i, /TTL: 1440\b/i, /Destination Port: 9100\b/i, /Dest[a-z ]*Port: 4342\b/i, /Time to Live: 62\b/i]) has(re);
});
