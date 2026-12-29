const test = require('node:test'), assert = require('node:assert');
const S = require('../src/js/static.js'), P = require('../src/js/static-packets.js'), T = require('./tshark.js');
const rib = (vendor, on, dist = {}) => S.rib({ vendor, on, dist }), final = m => m.ev.filter(e => e.kind !== 'lost').at(-1).best;
const FORMS = ['nh', 'if', 'both'], CONDS = ['ok', 'proxy', 'down'], FAULTS = ['near', 'far', 'core'], TRACKS = ['none', 'bfd', 'sla', 'loose'];
const clean = t => { assert.ok(t && !/undefined|NaN|null/.test(t), t); assert.ok(t.split(/[.?] /).length <= 4, t); };
const subsets = S.ORDER.reduce((a, s) => a.concat(a.map(x => [...x, s])), [[]]);

test('defaults: BGP beats OSPF on IOS only', () => {
  assert.equal(final(rib('ios', ['ospf', 'ebgp'])), 'ebgp'); assert.equal(final(rib('junos', ['ospf', 'ebgp'])), 'ospf'); assert.equal(final(rib('eos', ['ospf', 'ebgp'])), 'ospf');
  assert.equal(final(rib('ios', ['ospf', 'eigrp'])), 'eigrp', 'the metric of 20 against 3072 doesn’t matter');
});
test('every mix of sources: the lowest distance is installed, and the next lowest follows it', () => {
  for (const v of ['ios', 'junos', 'eos']) for (const on of subsets) {
    const m = rib(v, on), d = m.dist, list = on.filter(m.has).sort((a, b) => d[a] - d[b]);
    m.ev.forEach(e => { clean(e.note); if (e.best) assert.ok(e.offered.every(x => d[x] >= d[e.best])); });
    if (!list.length) { assert.equal(m.ev[0].kind, 'none'); continue; }
    assert.equal(final(m), list[0]); assert.equal(m.ev.at(-1).kind, 'lost'); assert.equal(m.ev.at(-1).best, list[1] || null);
  }
});
test('edited distances: a floating static waits, connected can’t be beaten, ties', () => {
  assert.equal(final(rib('ios', ['static', 'ospf'], { static: 250 })), 'ospf'); assert.equal(rib('ios', ['static', 'ospf'], { static: 250 }).ev.at(-1).best, 'static');
  assert.equal(final(rib('ios', S.ORDER, { static: 1, connected: 200 })), 'connected');
  assert.equal(final(rib('ios', ['ospf', 'eigrp'], { eigrp: 110 })), 'eigrp', 'IOS falls back to the default distances');
  const t = rib('eos', ['static', 'ospf'], { static: 110 }); assert.equal(final(t), null); assert.match(t.ev[1].note, /doesn’t model/);
});
test('next hop, interface or both', () => {
  const run = (form, cond) => S.next({ form, cond }), asks = m => m.ev.filter(e => e.kind === 'arpq').map(e => e.ip);
  assert.deepEqual(asks(run('nh', 'ok')), ['10.0.12.2']); assert.deepEqual(asks(run('both', 'proxy')), ['10.0.12.2']); assert.deepEqual(asks(run('if', 'ok')), [S.D1, S.D2]);
  assert.ok(run('nh', 'ok').ev.some(e => e.kind === 'look2')); assert.ok(!run('both', 'ok').ev.some(e => e.kind === 'look2'));
  for (const form of FORMS) for (const cond of CONDS) { const m = run(form, cond), bad = (form === 'if' && cond === 'proxy') || (form === 'nh' && cond === 'down'); assert.equal(m.works, !bad, form + cond); m.ev.forEach(e => clean(e.note)); }
  assert.equal(run('nh', 'down').via, 'R4'); assert.equal(run('both', 'down').via, 'R3'); assert.equal(run('if', 'down').via, 'R3');
});
test('tracking: each kind sees as far as it looks', () => {
  const run = (fault, track) => S.float({ fault, track });
  for (const t of TRACKS) { const m = run('near', t); assert.equal(m.lost, 0); assert.deepEqual(m.routes.map(r => r.via), ['R2', 'R3']); }
  for (const f of ['far', 'core']) assert.ok(run(f, 'none').stuck);
  assert.ok(run('core', 'bfd').stuck); assert.equal(run('core', 'bfd').watch(15).state, 'Up');
  const b = run('far', 'bfd'), lastIn = b.bfd.filter(x => x.from === 'R2' && !x.lost).at(-1).t; assert.ok(Math.abs(b.routes[1].t - lastIn - S.TX * S.MULT) < 1e-6, 'detection time counts from the last packet received'); assert.equal(b.lost, 1);
  for (const id of ['R1', 'R2']) { const own = b.bfd.filter(x => x.from === id), i = own.findIndex(x => x.state === 'Down'); assert.ok(own.slice(0, i).every(x => x.state === 'Up') && own.slice(i).every(x => x.state === 'Down'), 'each side goes down once'); }
  for (const f of ['far', 'core']) {
    const m = run(f, 'sla'); assert.equal(m.routes.length, 2); assert.equal(m.routes[1].t, 7 + S.TIMEOUT + S.DOWN); assert.ok(!m.stuck); assert.ok(m.probes.every(p => p.via === 'R2'));
    const l = run(f, 'loose'); assert.deepEqual(l.routes.map(r => r.via), ['R2', 'R3', 'R2', 'R3'], 'an unpinned probe makes the route flap'); assert.ok(l.lost > m.lost);
  }
});
test('every run: a ping arrives exactly when its path is whole, and narration is clean', () => {
  for (const fault of FAULTS) for (const track of TRACKS) { const m = S.float({ fault, track }); m.pings.forEach(p => { assert.equal(p.ok, p.via === 'R3' || p.t < S.FAULT); assert.equal(p.ok, p.path.at(-1) === 'B'); assert.equal(p.via, m.via(p.t)); }); m.notes.forEach(n => clean(n.text)); }
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const form of FORMS) for (const cond of CONDS) S.next({ form, cond }).ev.filter(e => ['arpq', 'arpr', 'send'].includes(e.kind)).forEach(e => put(P.next(e)));
  for (const fault of FAULTS) for (const track of TRACKS) { const m = S.float({ fault, track }); m.bfd.forEach(b => put(P.bfd(b))); m.probes.filter(p => p.sent).forEach(p => { put(P.probe(p)); if (p.ok) put(P.probe(p, true)); }); m.pings.forEach(p => { put(P.ping(p, 0)); put(P.ping(p, 1)); }); }
  const all = [...seen.values()]; T.wellFormed(all);
  /* The figures cover separate networks in one capture: proxy ARP answers for addresses that other frames show elsewhere. */
  const text = T.judge(all, { allow: ['Duplicate IP address configured'] }).toLowerCase(), has = re => assert.match(text, re);
  has(/destination port: 3784[\s\S]*?bfd control[\s\S]*?message length: 24\b[\s\S]*?my discriminator: 0x0*1\b[\s\S]*?your discriminator: 0x0*7\b[\s\S]*?300 ?ms/);
  has(/session state: up \(0x3\)/); has(/session state: down \(0x1\)/); has(/control detection time expired \(0x01\)/); has(/your discriminator: 0x0+\b/); has(/1000 ?ms/);
  has(/target ip address: 10\.0\.9\.11/); has(/sender mac address: [^\n]*02:00:00:00:12:02[^\n]*\n\s*sender ip address: 10\.0\.9\.10/); has(/type: 0 \(echo \(ping\) reply\)/); has(/destination address: 10\.0\.99\.1|destination: 10\.0\.99\.1/);
});
