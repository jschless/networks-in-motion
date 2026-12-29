const test = require('node:test'), assert = require('node:assert');
const N = require('../src/js/nat.js'), P = require('../src/js/nat-packets.js'), T = require('./tshark.js');
const { IP, POOL, run, order, hairpin } = N, TYPES = ['static', 'pool', 'pat', 'fwd'], FAULTS = ['none', 'inside', 'acl', 'pool', 'route'], PROTOS = ['tcp', 'icmp', 'udp'];
const all = [];
for (const type of TYPES) { for (const fault of FAULTS) for (const proto of PROTOS) all.push(run({ type, fault, proto, who: 'in' })); all.push(run({ type, who: 'out' })); }
const ok = x => run({ type: 'pat', ...x }).sessions.map(s => !!s.ok), last = m => m.hops.at(-1).table;

test('port choice: keep a free port, else the first free one in the same range', () => {
  assert.equal(N.pickPort(50000, new Set()), 50000); assert.equal(N.pickPort(50000, new Set([50000])), 1024); assert.equal(N.pickPort(50000, new Set([50000, 1024])), 1025);
  assert.equal(N.pickPort(500, new Set([500])), 1); assert.equal(N.pickPort(600, new Set([600])), 512);
  assert.equal(N.pickPort(600, new Set(Array.from({ length: 512 }, (_, i) => 512 + i))), null);
});
test('which fault hurts which kind of NAT', () => {
  for (const proto of PROTOS) {
    for (const type of TYPES) { assert.deepEqual(ok({ type, proto }), [true, true]); assert.deepEqual(ok({ type, proto, fault: 'inside' }), [false, false]); }
    assert.deepEqual(ok({ type: 'static', proto, fault: 'acl' }), [true, true]); assert.deepEqual(ok({ type: 'pool', proto, fault: 'acl' }), [false, false]); assert.deepEqual(ok({ type: 'pat', proto, fault: 'acl' }), [false, false]);
    assert.deepEqual(ok({ type: 'pool', proto, fault: 'pool' }), [true, false]); assert.deepEqual(ok({ type: 'static', proto, fault: 'pool' }), [true, true]); assert.deepEqual(ok({ type: 'pat', proto, fault: 'pool' }), [true, true]);
    assert.deepEqual(ok({ type: 'pool', proto, fault: 'route' }), [false, false]); assert.deepEqual(ok({ type: 'static', proto, fault: 'route' }), [false, false]); assert.deepEqual(ok({ type: 'pat', proto, fault: 'route' }), [true, true]);
  }
});
test('the table', () => {
  assert.equal(last(run({ type: 'pat', fault: 'acl' })).length, 0); assert.equal(last(run({ type: 'pool', fault: 'route' })).length, 4, 'entries exist although nothing works');
  const b = last(run({ type: 'pat' }))[1]; assert.deepEqual([b.il, b.ilp, b.ig, b.igp, b.og, b.ogp], [IP.B, 50000, IP.OUT, 1024, IP.S, 80]);
  for (const m of all) { const f = last(m).filter(e => e.ol); assert.equal(new Set(f.map(e => [e.proto, e.ig, e.igp, e.og])).size, f.length, 'every answer has one owner'); }
});
test('sessions from outside need a static entry', () => {
  assert.ok(run({ type: 'static', who: 'out' }).sessions[0].ok); assert.ok(run({ type: 'fwd', who: 'out' }).sessions[0].ok);
  assert.ok(!run({ type: 'pool', who: 'out' }).sessions[0].ok); assert.ok(!run({ type: 'pat', who: 'out' }).sessions[0].ok);
  assert.ok(run({ type: 'fwd', who: 'out' }).hops.some(h => h.to === 'W')); assert.ok(run({ type: 'static', who: 'out' }).hops.some(h => h.to === 'A'));
});
test('the answer reaches the host as if nothing had changed', () => {
  for (const m of all) for (const s of m.sessions.filter(s => s.ok)) {
    const a = m.hops[s.a].p, z = m.hops[s.b - 1].p;
    assert.equal(z.dst, a.src); assert.equal(z.src, a.dst);
    if (z.quote) { assert.equal(z.quote.src, a.src); assert.equal(z.quote.sport, a.sport); } else { assert.equal(z.dport, a.sport); assert.equal(z.sport, a.dport); }
  }
  for (const m of all) if (!m.hops[0].at) for (const h of m.hops) if (['none', 'pool', 'route'].includes(m.o.fault ?? 'none') && [h.from, h.to].includes('ISP')) assert.ok(!(h.p.src + h.p.dst).includes('10.0.'), 'no private address outside');
});
test('an ACL sees the address on the wire at its interface', () => {
  for (const dir of ['out', 'in']) for (const iface of ['in', 'out']) for (const addr of ['private', 'public']) assert.equal(order({ dir, iface, addr }).ok, (iface === 'in') === (addr === 'private'), dir + iface + addr);
  assert.ok(order({ dir: 'out', iface: 'in', addr: 'private' }).seq.indexOf('Route') < order({ dir: 'out', iface: 'in', addr: 'private' }).seq.indexOf('NAT'));
  assert.ok(order({ dir: 'in', iface: 'in', addr: 'private' }).seq.indexOf('NAT') < order({ dir: 'in', iface: 'in', addr: 'private' }).seq.indexOf('Route'));
});
test('hairpin works only when A hears from the address it called', () => {
  for (const fix of ['none', 'dst', 'both', 'dns']) { const m = hairpin(fix), sa = m.hops.find(h => h.to === 'A' && h.p.what === 'SYN-ACK'); assert.equal(m.ok, !!sa && sa.p.src === m.hops[0].p.dst); assert.equal(m.ok, fix === 'both' || fix === 'dns'); }
});
test('changing an address changes the IP checksum and the TCP or UDP checksum, but not the ICMP one', () => {
  const p = run({ type: 'static' }).hops, d = P.compare(p[0].p, { ...p[1].p, ttl: 64 }), hot = d.filter(w => w.diff.some(Boolean)).map(w => w.name);
  assert.deepEqual(hot, ['TTL, sum', 'source', 'checksum']);
  const i = run({ type: 'static', proto: 'icmp' }).hops; assert.ok(!P.compare(i[0].p, i[1].p).at(-2).diff.some(Boolean));
});
test('narration is clean', () => { for (const h of [...all, ...['none', 'dst', 'both', 'dns'].map(hairpin)].flatMap(m => m.hops)) { assert.ok(h.note && !/undefined|NaN|null/.test(h.note)); assert.ok(h.note.split(/[.?] /).length <= 3 || h.note.startsWith('A connects'), h.note); } });
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = h => { const f = P.frame(h); seen.set(f.bytes.join(), f); };
  all.forEach(m => m.hops.forEach(put)); ['none', 'dst', 'both', 'dns'].forEach(f => hairpin(f).hops.forEach(put));
  const o = order({ dir: 'out', iface: 'in', addr: 'private' }), i = order({ dir: 'in', iface: 'in', addr: 'private' });
  [{ from: 'A', to: 'R1', p: o.p0 }, { from: 'R1', to: 'ISP', p: o.p1 }, { from: 'ISP', to: 'R1', p: i.p0 }, { from: 'R1', to: 'W', p: i.p1 }].forEach(put);
  /* Wireshark flags every RST. These are the refused sessions that the figures show. */
  const list = [...seen.values()]; T.wellFormed(list); const text = T.judge(list, { allow: ['Connection reset (RST)'] }).toLowerCase();
  /* The error as A gets it: the quoted packet has A's own address and port again, and both of its checksums are right. */
  const err = run({ type: 'pat', proto: 'udp' }).hops, forB = err.at(-1), e = T.judge([P.frame(forB)]).toLowerCase();
  assert.match(e, /type: 3\b[\s\S]*code: 3\b[\s\S]*source address: 10\.0\.1\.20\b[\s\S]*source port: 50000\b/);
  const orig = P.words(err[6].p), quoted = P.words(forB.p).slice(7); assert.deepEqual(quoted[6].bytes, orig[6].bytes, 'the quoted UDP checksum is the one that B wrote');
  for (const re of [/source port: 1024\b/, /destination port: 1024\b/, /identifier \(be\): 1024\b/, /source address: 203\.0\.113\.2\b/, /source address: 198\.51\.100\.11\b/, /destination port: 443\b/, /flags: 0x014/, /flags: 0x012/]) assert.match(text, re);
});
