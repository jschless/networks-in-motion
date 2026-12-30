const test = require('node:test'), assert = require('node:assert');
const S = require('../src/js/static-track.js'), P = require('../src/js/static-packets.js'), T = require('./tshark.js');
const all = []; for (const fault of S.FAULTS) for (const every of [5, 10, 60]) for (const timeout of [1, 5]) for (const by of ['reach', 'state']) for (const down of [0, 6, 15]) for (const up of [0, 10]) all.push(S.run({ fault, every, timeout, by, down, up }));
const get = x => S.run({ fault: 'beyond', every: 5, timeout: 1, by: 'reach', down: 6, up: 10, ...x }), vias = m => m.routes.map(r => r.via), near = (a, b, why) => assert.ok(Math.abs(a - b) < 0.05, `${why || ''} ${a} is not ${b}`);

test('a real fault: loss is the wait for the next probe, plus timeout, plus down delay', () => {
  for (const m of all.filter(m => m.breaks)) { near(m.windows[0].b - m.windows[0].a, m.every - 1 + m.timeout + m.down, JSON.stringify(m.o)); assert.ok(m.windows[0].b - m.windows[0].a <= m.worst); }
  assert.equal(get({}).loss, 11); assert.equal(get({}).worst, 12); assert.equal(get({ every: 60, timeout: 5, down: 0 }).worst, 65); assert.equal(get({ fault: 'hop' }).loss, get({}).loss);
});
test('pinned: out once and back once, and the return loses nothing', () => {
  for (const m of all.filter(m => m.breaks && !m.loop)) { assert.deepEqual(vias(m), ['R2', 'R3', 'R2']); assert.equal(m.windows.length, 1); assert.ok(m.routes[2].t > m.fixed); assert.ok(m.probes.every(p => p.via === 'R2')); const good = m.probes.find(p => p.t > m.fixed); near(m.routes[2].t, good.t + S.RTT + m.up); }
});
test('not pinned: the route flaps, because the probe follows it', () => {
  for (const m of all.filter(m => m.loop)) { assert.deepEqual(vias(m), ['R2', 'R3', 'R2', 'R3', 'R2']); assert.ok(m.probes.every(p => p.via === m.via(p.t) || m.routes.some(r => Math.abs(r.t - p.t) < 0.01))); assert.ok(m.cycle.lost > 0 && m.cycle.lost < m.cycle.len); }
  const m = get({ fault: 'loop' }); near(m.cycle.len, 25); near(m.cycle.lost, 12);
});
test('one lost probe moves the route only if the delay ends before the next answer', () => {
  for (const m of all.filter(m => m.o.fault === 'lost')) { assert.equal(m.loss, 0); assert.equal(m.moves, m.timeout + m.down > m.every + S.RTT ? 0 : 1, JSON.stringify(m.o)); }
  assert.equal(get({ fault: 'lost' }).moves, 0); assert.equal(get({ fault: 'lost', every: 10 }).moves, 1);
});
test('a silent target moves traffic for nothing', () => { for (const m of all.filter(m => m.o.fault === 'target')) { assert.equal(m.loss, 0); assert.equal(m.moves, 1); } });
test('a slow answer: reachability accepts it, state doesn’t', () => { for (const m of all.filter(m => m.o.fault === 'slow')) { assert.equal(m.loss, 0); assert.equal(m.moves, m.o.by === 'state' ? 1 : 0); } });
test('every run: pings match the path, lanes stay in order, narration is clean', () => {
  for (const m of all) {
    m.pings.forEach(p => assert.equal(p.ok, !(m.breaks && p.via === 'R2' && m.bad(p.t)))); near(m.lostBy(m.end), m.loss);
    for (const l of [m.routes, m.track, m.notes, m.probes]) l.forEach((x, i) => { assert.ok(x.t < m.end); if (i) assert.ok(x.t >= l[i - 1].t); });
    m.notes.forEach(n => { assert.ok(!/undefined|NaN|null|  /.test(n.text), n.text); assert.ok(n.text.split(/[.?] /).length <= 5, n.text); });
  }
  assert.equal(S.sweep(get({}).o).filter(x => x.on).length, 2);
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const m of all) { m.probes.forEach(p => { put(P.probe(p)); if (p.ok || p.dies === 'reply') put(P.probe(p, true)); }); m.pings.forEach(p => { put(P.ping(p, 0)); put(P.ping(p, 1)); }); }
  const list = [...seen.values()]; T.wellFormed(list); const has = T.has(T.judge(list).toLowerCase());
  has(/type: 8 \(/); has(/type: 0 \(/); has(/10\.0\.99\.1\b/); has(/10\.0\.9\.10\b/);
});
