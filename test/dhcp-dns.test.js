const test = require('node:test'), assert = require('node:assert');
const D = require('../src/js/dhcp-dns.js'), P = require('../src/js/dhcp-dns-packets.js'), T = require('./tshark.js');
const all = []; for (const ask of D.ASKS) for (const ttl of [60, 300, 3600]) for (const servers of ['one', 'two']) all.push(D.run({ ask, ttl, servers }, all.length * 40));
const get = (ask, x = {}) => D.run({ ask, ttl: 300, servers: 'one', ...x }), legs = m => m.ev.filter(e => e.from).map(e => `${e.from}>${e.to}`), said = m => m.ev.filter(e => e.to === 'PC').map(e => e.pc.got);

test('a cold lookup walks from the root, and only the host asks for recursion', () => {
  const m = get('first'); assert.deepEqual(legs(m), ['PC>DNS1', 'DNS1>Root', 'Root>DNS1', 'DNS1>.com', '.com>DNS1', 'DNS1>Auth', 'Auth>DNS1', 'DNS1>PC']); assert.equal(m.ev.at(-1).pc.ms, 91); assert.equal(m.ev.at(-1).cache.length, 3);
  for (const r of all) for (const { pkt: p } of r.ev.filter(e => e.pkt)) { const pc = p.from === 'PC' || p.to === 'PC'; assert.equal(p.rd, pc); assert.equal(!!p.aa, p.from === 'Auth'); assert.equal(!!p.ra, pc && p.resp); }
  const pick = m.ev.filter(e => e.pkt?.resp && e.from !== 'DNS1').map(e => [e.pkt.an.length, e.pkt.au.length, e.pkt.ad.length]); assert.deepEqual(pick, [[0, 1, 1], [0, 1, 1], [1, 0, 0]]);
});
test('an answer has the ID and port of its question', () => {
  for (const r of all) { const open = new Map(); for (const { pkt: p } of r.ev.filter(e => e.pkt)) { if (!p.resp) open.set(p.id, p); else { const q = open.get(p.id); assert.ok(q); assert.equal(q.sport, p.sport); assert.equal(q.from, p.to); assert.equal(q.to, p.from); } } }
});
test('the cache: hits count the TTL down, and an expired copy costs one question, not three', () => {
  for (const ttl of [60, 300, 3600]) { const m = get('again', { ttl }); assert.deepEqual(legs(m), ['PC>DNS1', 'DNS1>PC', 'PC>DNS1', 'DNS1>Auth', 'Auth>DNS1', 'DNS1>PC']); const a = m.ev.filter(e => e.to === 'PC').map(e => e.pkt.an[0].ttl); assert.deepEqual(a, [ttl - 20, ttl]); assert.ok(m.ev.find(e => /expires/.test(e.label)).t === ttl - 20); }
});
test('a changed record: old answer until the old TTL is over', () => {
  for (const ttl of [60, 300, 3600]) { const m = get('changed', { ttl }); assert.deepEqual(said(m), [D.OLD, D.NEW]); assert.equal(m.ev.find(e => e.to === 'PC').truth, D.NEW); }
});
test('NXDOMAIN is cached for the SOA’s time, and the new record waits for it', () => {
  for (const ttl of [60, 300, 3600]) {
    const m = get('missing', { ttl }); assert.deepEqual(said(m), ['NXDOMAIN', 'NXDOMAIN', D.APP]); assert.equal(legs(m).filter(x => x === 'DNS1>Auth').length, 2);
    const no = m.ev.filter(e => e.pkt?.rcode === 3).map(e => e.pkt); assert.deepEqual(no.map(p => [p.an.length, p.au[0].type, p.au[0].min]), [[0, 'SOA', ttl], [0, 'SOA', ttl], [0, 'SOA', ttl]]); assert.ok(no[2].au[0].ttl < ttl);
  }
});
test('silence and SERVFAIL', () => {
  const one = get('silent'); assert.ok(one.ev.filter(e => e.from).every(e => e.drop)); assert.deepEqual(one.ev.map(e => e.t), [0, 5, 10]); assert.equal(one.ev.at(-1).pc.got, 'no answer');
  const two = get('silent', { servers: 'two' }); assert.deepEqual(legs(two), ['PC>DNS1', 'PC>DNS2', 'DNS2>PC']); assert.equal(two.ev.at(-1).pc.got, D.OLD); assert.ok(Math.abs(two.ev.at(-1).t - 5.001) < 1e-6);
  const f = get('servfail'); assert.equal(legs(f).filter(x => x === 'DNS1>Auth').length, 3); assert.equal(f.ev.at(-1).pkt.rcode, 2); assert.ok(f.ev.at(-1).t < 5, 'before the host gives up');
});
test('narration is clean and the cache never holds an expired record', () => {
  for (const m of all) m.ev.forEach((e, i) => { assert.ok(!/undefined|NaN|null|  /.test(e.note), e.note); assert.ok(e.cache.every(r => r.left > 0)); if (i) assert.ok(e.t >= m.ev[i - 1].t - 1e-9); });
});
test('exact bytes: a query, and a compressed answer', () => {
  const dns = p => { const o = p.layers.find(l => l.name === 'DNS').fields[0].o; return Buffer.from(p.bytes.slice(o)).toString('hex'); }, ev = get('first').ev, name = '03777777076578616d706c6503636f6d00';
  assert.equal(dns(P.build(ev[0].pkt)).slice(4), '01000001000000000000' + name + '00010001');
  assert.equal(dns(P.build(ev[7].pkt)).slice(4), '81800001000100000000' + name + '00010001' + 'c00c' + '00010001' + '0000012c' + '0004' + 'cb007150');
});
test('packets', { skip: T.missing }, () => {
  const list = all.flatMap(m => m.ev.filter(e => e.pkt).map(e => P.build(e.pkt))); T.wellFormed(list);
  /* A host repeats a question that got no answer. That is what the figure shows. */
  const has = T.has(T.judge(list, { allow: ['retransmission'] }).toLowerCase());
  has(/www\.example\.com: type a, class in, addr 203\.0\.113\.80/); has(/com: type ns, class in, ns ns1\.tld\.example/); has(/example\.com: type ns, class in, ns ns1\.example\.com/); has(/ns1\.example\.com: type a, class in, addr 203\.0\.113\.53/);
  has(/reply code: no such name \(3\)/); has(/reply code: server failure \(2\)/); has(/minimum ttl: 300\b/); has(/serial number: 2026030201/); has(/udp payload size: 1232/); has(/admin\.example\.com/); has(/time to live: 280\b/);
});
