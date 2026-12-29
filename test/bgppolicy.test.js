const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/bgppolicy.js'), PK = require('../src/js/bgppolicy-packets.js'), T = require('./tshark.js');
const OUT = ['none', 'hole', 'list'], INN = ['none', 'list', 'max', 'rpki'], ASK = ['low', 'prepend', 'half', 'hole'], SEND = ['all', 'noC', 'noIn'], ROA = ['none', '24', '25'], ACT = ['none', 'low', 'drop'];
const leaks = OUT.flatMap(out => INN.map(inn => M.leak({ out, inn }))), tags = ASK.flatMap(ask => SEND.map(send => M.tag({ ask, send }))), origins = ROA.flatMap(roa => ACT.map(act => M.origin({ roa, act })));
const tag = (ask, send = 'all') => tags.find(m => m.o.ask === ask && m.o.send === send), last = m => m.steps[m.steps.length - 1];

test('export rule: own and customer routes to everyone, the rest to customers', () => {
  for (const from of [null, 'customer']) for (const to of ['customer', 'peer', 'provider']) assert.ok(M.mayTell(from, to));
  for (const from of ['peer', 'provider']) { assert.ok(M.mayTell(from, 'customer')); assert.ok(!M.mayTell(from, 'peer')); assert.ok(!M.mayTell(from, 'provider')); }
});
test('only a prefix list on either side, or a limit that is exceeded, stops the leak', () => {
  for (const m of leaks) {
    const { out, inn } = m.o, stopped = out === 'list' || inn === 'list' || (inn === 'max' && out === 'none');
    assert.equal(m.via, !stopped, `${out} ${inn}`); assert.equal(m.lost, stopped ? 0 : 0.75); assert.equal(m.session, inn === 'max' && out === 'none' ? 'idle' : 'up');
    assert.deepEqual(last(m).way.hops, stopped ? ['A', 'P1', 'P2', 'B'] : ['A', 'P1', 'C', 'P2', 'B']); assert.deepEqual(last(m).back.hops, ['B', 'P2', 'P1', 'A']);
    const v = last(m).view; assert.equal(v.P1[M.L.NET.C].from, m.session === 'idle' ? 'P2' : 'C');
    if (!stopped) { const [best, other] = v.P1[M.L.NET.B].all; assert.ok(best.path.length > other.path.length && best.lp > other.lp); assert.deepEqual(v.A[M.L.NET.B].path, [64510, 64500, 64511, 64502]); assert.equal(m.steps.find(e => e.kind === 'loop').m.verdict.why, 'loop'); }
  }
});
test('a tag changes local preference in the provider, prepending doesn’t', () => {
  assert.deepEqual(last(tag('low')).ways[0].hops, ['H', 'PE2', 'T', 'C', 'S']); assert.deepEqual(last(tag('low', 'noIn')).ways[0].hops, ['H', 'PE2', 'T', 'C', 'S']);
  for (const m of [tag('low', 'noC'), tag('prepend')]) assert.deepEqual(last(m).ways[0].hops, ['H', 'PE2', 'PE1', 'C', 'S']);
  const pe1 = last(tag('low')).view.PE1['192.0.2.0/24']; assert.equal(pe1.from, 'PE2'); assert.equal(pe1.all[1].lp, 80); assert.equal(last(tag('prepend')).view.PE1['192.0.2.0/24'].path.length, 4);
});
test('no-export holds at the AS border and passes iBGP', () => {
  const good = last(tag('half')); assert.ok(good.view.PE2['192.0.2.0/25']); assert.ok(!good.view.T['192.0.2.0/25']); assert.deepEqual(good.ways[1].hops, ['G', 'T', 'C', 'S']);
  for (const send of ['noC', 'noIn']) assert.deepEqual(last(tag('half', send)).ways[1].hops, ['G', 'T', 'PE2', 'PE1', 'C', 'S']);
});
test('blackhole drops one host at the edge and is refused without its tag', () => {
  for (const send of ['all', 'noIn']) { const [a, b] = last(tag('hole', send)).ways; assert.deepEqual([a.end, a.hops], ['dropped', ['H', 'PE2']]); assert.equal(b.end, 'there'); assert.ok(!last(tag('hole', send)).view.T['192.0.2.10/32']); }
  const m = tag('hole', 'noC'); assert.equal(m.steps[1].m.verdict.why, 'long'); assert.equal(last(m).ways[0].end, 'there');
});
test('messages that aren’t shown change nothing', () => { for (const m of tags) for (const e of m.log) if (e.to === 'C') assert.ok(!e.changed); });
test('origin validation follows RFC 6811', () => {
  const roas = [{ prefix: '10.0.0.0/16', max: 20, as: 64500 }, { prefix: '10.0.0.0/16', max: 16, as: 64501 }], v = (p, as) => M.validity(roas, p, as);
  assert.equal(v('10.0.0.0/16', 64500), 'valid'); assert.equal(v('10.0.16.0/20', 64500), 'valid'); assert.equal(v('10.0.0.0/21', 64500), 'invalid'); assert.equal(v('10.0.0.0/16', 64501), 'valid'); assert.equal(v('10.0.0.0/17', 64501), 'invalid'); assert.equal(v('10.0.0.0/16', 64502), 'invalid'); assert.equal(v('10.1.0.0/16', 64500), 'not found'); assert.equal(v('10.0.0.0/8', 64500), 'not found');
  const wrong = (roa, act) => origins.find(m => m.o.roa === roa && m.o.act === act).trials.filter(t => !t.right).map(t => t.t.id);
  for (const act of ACT) assert.deepEqual(wrong('none', act), ['more', 'forged']);
  assert.deepEqual(wrong('24', 'low'), ['more', 'forged']); assert.deepEqual(wrong('24', 'drop'), []); assert.deepEqual(wrong('25', 'drop'), ['forged']);
});
test('packets', { skip: T.missing }, () => {
  let n = 100; const all = [];
  for (const m of [...leaks, ...tags]) for (const e of m.steps) if (e.m) all.push(PK.update(e.m, n++));
  for (const t of origins[0].trials) all.push(PK.update({ from: t.t.from, to: 'R1', prefix: t.t.prefix, route: { path: t.t.path, nh: t.t.from, comm: [] } }, n++));
  all.push(PK.limit('P1', 'C', 100, n++)); for (const m of [origins[0], origins[3], origins[6]]) all.push(PK.roa(m.roas, n++));
  all.push(PK.data('P1', 'C', '198.51.100.10', '203.0.113.10', 62, n++), PK.data('PE2', 'T', '198.51.100.10', '192.0.2.10', 63, n++), PK.data('R1', 'N2', '198.51.100.10', '192.0.2.10', 63, n++));
  T.wellFormed(all); const has = T.has(T.judge(all));
  for (const r of [/64510:80\b/, /NO_EXPORT/i, /BLACKHOLE|65535:666/i, /10\.66\.66\.66/, /192\.0\.2\.10\/32/, /192\.0\.2\.0\/25/, /Local preference: 80\b|LOCAL_PREF: 80\b/i, /64510 64500 64511 64502/, /64500 64500 64500 64500/, /Maximum Number of Prefixes Reached/i, /Max(imum)? length: 25\b/i, /AS number: 64500\b/i]) has(r);
});
