const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const D = require('../src/js/design.js'), N = require('../src/js/design-nsf.js'), A = require('../src/js/design-avail.js'), P = require('../src/js/design-packets.js'), T = require('./tshark.js');
const V = D.V, KINDS = Object.keys(D.DESIGNS), PARTS = [...D.LINKS.map(l => l.id), ...D.CAN], go = (design, neu, o = {}) => D.run({ design, old: [], neu, silent: false, tuned: false, ...o });
const all = []; for (const design of KINDS) for (const silent of [false, true]) for (const tuned of [false, true]) { for (const neu of [...PARTS, 'up']) for (const old of [[], ...PARTS.filter(x => x !== neu).map(x => [x])]) all.push(go(design, neu, { old, silent, tuned })); }
const clean = t => { assert.ok(!/undefined|NaN|null|\[object/.test(t), t); assert.ok(t.split(/[.?] /).length <= 6, t); };

test('one failure: the outage is the sum of the mechanisms the page names', () => {
  const back = (d, n, o) => go(d, n, o).back, quick = V.detect + V.install, first = V.detect + V.wait + V.spf + V.fib;
  assert.deepEqual([quick, first], [20, 82]);
  assert.equal(back('l2', 'A1-D1'), quick); assert.equal(back('stack', 'A1-D1'), quick); assert.equal(back('l3', 'A1-D1'), first);
  assert.equal(back('l2', 'D1'), V.hsrp); assert.equal(back('l2', 'D1', { tuned: true }), 800); assert.equal(back('l3', 'D1'), quick);
  assert.equal(back('l2', 'D1-D2'), V.detect + V.shake); assert.equal(go('l3', 'D1-D2').worst, 0);
  assert.equal(back('stack', 'D1'), 11082); assert.equal(back('stack', 'D1', { tuned: true }), quick); assert.equal(back('stack', 'D2'), quick, 'losing the standby is no switchover');
  assert.equal(go('stack', 'D1').worst, 192); assert.equal(go('l2', 'D1').cut.find(c => c.a === 20).A1, 96); assert.equal(go('l2', 'D1').cut[0].A2, 48);
  assert.equal(back('stack', 'up'), 300000); assert.equal(go('stack', 'up').worst, 192); assert.equal(back('l3', 'up'), quick);
});
test('lit ports: only timers help', () => {
  const back = (d, n, o) => go(d, n, { silent: true, ...o }).back;
  assert.equal(back('l3', 'D1'), 40072); assert.equal(back('l3', 'D1', { tuned: true }), 222); assert.equal(back('stack', 'D1'), 90000); assert.equal(back('stack', 'D1', { tuned: true }), 3000);
  assert.equal(back('l2', 'A1-D1'), 6010); assert.equal(back('l2', 'A1-D1', { tuned: true }), 6010, 'nothing tunes spanning tree here');
  const m = go('l2', 'A1-D1', { old: ['D1-D2'], silent: true }); assert.equal(m.forever, 48); assert.ok(m.svi(m.now, 'D1', 'A1')); assert.match(m.steps.at(-1).note, /lit and dead/);
  assert.equal(go('l2', 'A1-D1', { old: ['D1-D2'] }).forever, 0, 'with a dark port, D1 withdraws the subnet');
});
test('in the end, users are cut off only if no path is left, or a port lies', () => {
  for (const m of all) { const { neu, silent, design } = m.cfg, lies = silent && design === 'l2' && neu.includes('-');
    if (neu === 'up') { assert.equal(m.forever, m.before); continue; }
    const want = D.CLOSETS.filter(c => m.now.has(c) || !D.reach(m.now, c)).length * D.USERS;
    if (lies && m.forever !== want) assert.ok(m.svi(m.now, 'D1', neu.slice(0, 2)) || m.svi(m.now, 'D2', neu.slice(0, 2)));
    else assert.equal(m.forever, want, JSON.stringify(m.cfg)); }
});
test('every run: time moves forward, every change of users belongs to a mechanism, the sentences are clean', () => {
  for (const m of all) {
    m.steps.forEach((s, i) => { clean(s.note); assert.ok(!i || s.t >= m.steps[i - 1].t); });
    const at = new Set([0, m.svl ? V.sso : 0, ...m.mech.map(x => x.t)]); m.cut.forEach(c => assert.ok(at.has(c.a), `${JSON.stringify(m.cfg)} ${c.a}`));
    /* Nothing changes between two mechanisms either. */
    for (const c of m.cut) if (Number.isFinite(c.b)) assert.equal(m.total(m.look((c.a + c.b) / 2)), c.lost);
    for (const c of D.CLOSETS) for (const t of [-1, 0, 25, 5000, 1e6]) for (const way of ['up', 'down']) { const w = m.look(t)[c][way]; assert.ok(Math.abs(w.reduce((s, x) => s + x.p, 0) - 1) < 1e-9); w.filter(x => x.ok).forEach(x => assert.equal(x.path.at(-1), way === 'up' ? 'DC' : c)); }
  }
});
test('spanning tree leaves no loop, and blocks the closet’s port', () => {
  for (const c of D.CLOSETS) { const t = D.tree(new Set(), c); assert.equal(t.links.size, 2); assert.deepEqual(t.blocked, [D.linkId(c, D.PREF[c][1])]); }
  for (const m of all.filter(m => m.cfg.design === 'l2')) for (const c of D.CLOSETS) { const t = D.tree(m.now, c), n = Object.keys(t.comp).length, roots = new Set(Object.values(t.comp)).size; assert.equal(t.links.size, n - roots); }
});
test('switchover: who keeps the route', () => {
  const out = (w, f) => N.run(w, f).out; assert.deepEqual(['none', 'helper', 'strict', 'bfd'].map(f => out('nsf', f)), [0, 10072, 7082, 10932]);
  assert.equal(out('sso', 'none'), 10072); assert.deepEqual(['none', 'helper', 'strict', 'bfd'].map(f => out('nsr', f)), [0, 0, 0, 932]);
  assert.equal(N.BACK, D.run({ design: 'stack', old: [], neu: 'D1' }).back, 'both figures agree');
  for (const w of Object.keys(N.WAYS)) for (const f of N.FAULTS) { const m = N.run(w, f); m.ev.forEach((e, i) => { clean(e.note); assert.ok(!i || e.t >= m.ev[i - 1].t); assert.ok(e.state.D && e.state.C1); }); assert.equal(m.ev.at(-1).state.C1, 'Full'); }
});
test('availability: series, parallel and the numbers on the page', () => {
  const u = 4 / 200004, one = A.layer('one', { repair: 4 }), two = A.layer('two', { repair: 4 }); assert.ok(Math.abs(one.sum - u * A.MIN) < 1e-9); assert.ok(Math.abs(two.both - u * u * A.MIN) < 1e-9);
  assert.equal(A.mins(one.sum), '10.5 min'); assert.ok(two.both * 60 < 0.1); assert.ok(Math.abs(A.layer('one', { repair: 24 }).sum / one.sum - 6) < 0.01);
  assert.deepEqual(A.NINES.map(n => +n.min.toFixed(1)), [526, 52.6, 5.3]); assert.equal(Math.floor((A.NINES[2].min * 60) / 10), 31); assert.equal((0.999 * (1 - 0.001 ** 2)).toFixed(6), '0.998999');
  for (const dist of ['one', 'two', 'virtual']) for (const repair of [4, 24]) for (const shared of [true, false]) for (const plan of [true, false]) { const m = A.build({ dist, repair, shared, plan }); ['access', 'dist', 'core', 'end'].forEach(i => clean(A.say(m, i))); assert.ok(m.part < 1 - A.layer('one', { repair }).u); }
});
test('the page states the model’s times', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/pages/design.html'), 'utf8');
  for (const [name, v] of [['10 + 10 ms', V.detect === 10 && V.install === 10], ['5 + 5 per hop + 50 + 2 + 20 ms', [V.lsa, V.hop, V.wait, V.spf, V.fib].join() === '5,5,50,2,20'], ['<td>6 s</td>', V.bpdu === 6000], ['10 s, tuned 800 ms', V.hsrp === 10000 && V.hsrpT === 800], ['<td>40 s</td>', V.dead === 40000], ['<td>150 ms</td>', V.bfd === 150], ['90 s slow, 3 s fast', V.lacp === 90000 && V.lacpT === 3000], ['<td>1 s</td>', V.sso === 1000], ['back to 222 ms and 3 seconds', true]]) { assert.ok(html.includes(name), name); assert.ok(v, name); }
  /* Joining k distribution pairs to each other takes four links for each two pairs. */
  assert.deepEqual([3, 5].map(k => 4 * (k * (k - 1)) / 2), [12, 40]);
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(); for (const w of Object.keys(N.WAYS)) for (const f of N.FAULTS) N.run(w, f).ev.filter(e => e.pkt).forEach(e => { const p = P.make(e); seen.set(p.bytes.join(), p); });
  const list = [...seen.values()]; T.wellFormed(list); const text = T.judge(list), has = T.has(text);
  has(/LS Type: .*(9|opaque)/i); has(/Grace Period/i); has(/\b120\b/); has(/Restart Reason/i); has(/Restart Reason: .*3/i); has(/LS Age[^\n]*3600/i); has(/Grace-LSA/i); has(/10\.255\.0\.11/);
  assert.ok(!/checksum.*incorrect/i.test(text));
  /* The Grace-LSA, byte by byte: type 9, opaque type 3, length 36, then period 120 and reason 3. */
  const b = P.grace(false).bytes.slice(14 + 20 + 24 + 4); assert.equal(b.length, 36); assert.equal(b[3], 9); assert.equal(b[4], 3); assert.deepEqual(b.slice(18), [0, 36, 0, 1, 0, 4, 0, 0, 0, 120, 0, 2, 0, 1, 3, 0, 0, 0]);
});
