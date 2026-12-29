const test = require('node:test'), assert = require('node:assert');
const D = require('../src/js/dmvpn.js'), P = require('../src/js/dmvpn-packets.js'), T = require('./tshark.js');
const runs = []; for (const phase of [1, 2, 3]) for (const routes of ['sum', 'hub', 'keep']) for (const miss of ['none', 'redirect', 'shortcut']) runs.push({ phase, routes, miss, m: D.first({ phase, routes, miss }) });
const hubs = []; for (const phase of [2, 3]) for (const n of [1, 2]) hubs.push({ phase, n, m: D.hub({ phase, hubs: n }) });
const regs = D.FAULTS.map(D.reg), kinds = m => m.ev.filter(e => e.pkt && e.pkt.kind !== 'data').map(e => e.pkt.kind);

test('EIGRP metrics over a tunnel with IOS defaults', () => { assert.equal(D.metric(100, 5500), 27008000); assert.equal(D.VIA_HUB, 256 * (100000 + 10001)); assert.ok(D.SUMMARY < D.VIA_HUB); });
test('who talks directly', () => {
  for (const { phase, routes, miss, m } of runs) {
    const want = phase === 1 ? 'hub' : routes === 'keep' ? 'direct' : phase === 3 && miss === 'none' ? 'direct' : 'hub', last = m.ev.at(-1);
    assert.equal(m.works, want, [phase, routes, miss].join()); assert.equal(last.cef.nbma === D.PUB.S2, want === 'direct');
    assert.ok(m.ev.find(e => e.pkt).path.includes('HUB'), 'the first ping always takes the detour'); assert.equal(last.path.includes('HUB'), want === 'hub');
    assert.equal(last.path.at(-1), 'B', 'every ping arrives');
  }
});
test('which messages flow', () => {
  const k = (phase, routes, miss = 'none') => kinds(D.first({ phase, routes, miss })).join();
  assert.equal(k(1, 'sum'), ''); assert.equal(k(2, 'sum'), ''); assert.equal(k(2, 'hub'), ''); assert.equal(k(2, 'keep'), 'req,req,rep');
  assert.equal(k(3, 'sum'), 'redirect,req,req,rep'); assert.equal(k(3, 'sum', 'redirect'), ''); assert.equal(k(3, 'sum', 'shortcut'), 'redirect');
  const p2 = D.first({ phase: 2, routes: 'keep' }), p3 = D.first({ phase: 3, routes: 'sum' }), over = D.first({ phase: 3, routes: 'hub' });
  assert.equal(p2.ev.find(e => e.pkt?.kind === 'req').pkt.want, D.TUN.S2, 'phase 2 asks for the next hop'); assert.equal(p3.ev.find(e => e.pkt?.kind === 'req').pkt.want, D.HOST.B, 'phase 3 asks for the destination');
  assert.deepEqual(p2.ev[0].rib, p2.ev.at(-1).rib, 'phase 2 leaves the routing table alone'); assert.equal(D.best(p3.ev.at(-1).rib).code, 'H'); assert.equal(D.best(over.ev.at(-1).rib).over, D.TUN.S2);
});
test('registration', () => {
  const by = f => D.reg(f).ev;
  assert.ok(by('ok').at(-1).map); for (const f of ['key', 'auth']) { assert.ok(by(f).every(e => !e.map)); assert.ok(!by(f).some(e => e.pkt?.kind === 'regrep')); assert.ok(by(f).at(-1).drop); }
  assert.ok(by('key').filter(e => e.pkt?.kind === 'regreq').every(e => e.drop)); assert.ok(by('auth').filter(e => e.pkt?.kind === 'regreq').every(e => !e.drop));
  const u = by('unique'), m = by('move'); assert.ok(u.some(e => e.pkt?.code === 14)); assert.ok(!m.some(e => e.pkt?.code));
  for (const ev of [u, m]) { assert.equal(ev.at(-1).map.nbma, D.NEW2); assert.ok(!ev.at(-1).drop); }
  assert.ok(u.find(e => e.map?.nbma === D.NEW2).t > D.HOLD && m.find(e => e.map?.nbma === D.NEW2).t < 60);
  for (const r of regs) r.ev.forEach((e, i) => assert.ok(!i || e.t >= r.ev[i - 1].t));
});
test('hub failure', () => {
  for (const { phase, n, m } of hubs) {
    const at = t => m.ev.filter(e => e.t <= t).at(-1);
    assert.ok(at(1).s2); assert.equal(at(16).s2, n === 2 || phase === 3); assert.equal(at(D.HOLD).s2, n === 2); assert.equal(at(D.HOLD).s3, n === 2); assert.ok(m.ev.some(e => e.lost));
    m.ev.forEach((e, i) => assert.ok(!i || e.t >= m.ev[i - 1].t));
  }
});
test('narration is clean and short', () => { for (const m of [...runs.map(r => r.m), ...regs, ...hubs.map(h => h.m)]) m.ev.forEach(e => { assert.ok(!/undefined|NaN|null|—/.test(e.note), e.note); assert.ok(e.note.split(/[.?] /).length <= 4, e.note); }); });
test('packets', { skip: T.missing }, () => {
  const seen = new Map(); for (const m of [...runs.map(r => r.m), ...regs, ...hubs.map(h => h.m)]) m.ev.filter(e => e.pkt).forEach(e => { const p = P.make(e.pkt); seen.set(p.bytes.join(), p); });
  const all = [...seen.values()]; T.wellFormed(all);
  const has = T.has(T.judge(all));
  has(/Protocol Type: .*0x2001/i); has(/Key: 0x0*64\b/i); has(/Key: 0x0*c8\b/i);
  for (const n of [1, 2, 3, 4, 8]) has(new RegExp(`NHRP Packet Type: .*\\b${n}\\b`, 'i'));
  has(/Extension Type: .*0x0*7\b/i); has(/Prefix Length: 24\b/i); has(/Prefix Length: 255\b/i); has(/Holding Time \(s\): 300\b/i); has(/Code: .*\b14\b/); has(/Client NBMA Address: 203\.0\.113\.12\b/i); has(/Client Protocol Address: 10\.0\.0\.12\b/i);
  has(/Destination Protocol Address: 10\.10\.2\.20\b/i); has(/Destination Protocol Address: 10\.0\.0\.12\b/i); has(/Source NBMA Address: 203\.0\.113\.77\b/i); has(/Traffic Code: .*0\b/i); has(/Hop Count: 254\b/i);
  const reg = unique => { const p = P.make({ kind: 'regreq', from: 'S2', to: 'HUB', id: 1, nbma: D.PUB.S2, unique, hop: 255 }), x = p.layers.flatMap(l => l.fields).find(y => y.n === 'Flags'); return p.bytes[x.o]; };
  assert.equal(reg(true), 0x80); assert.equal(reg(false), 0);
});
