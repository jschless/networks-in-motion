const test = require('node:test'), assert = require('node:assert');
const B = require('../src/js/bgppath.js'), X = require('../src/js/bgppath-exits.js'), P = require('../src/js/bgppath-packets.js'), T = require('./tshark.js');
const run = (name, o, change = () => {}) => { const l = B.start(name); change(Object.fromEntries(l.map(p => [p.id, p]))); const d = B.decide(l, o); return [d.best, d.by]; };
const is = (got, best, by) => assert.deepEqual(got, [best, by]);

test('the starting points, on all three platforms', () => {
  for (const os of ['ios', 'junos', 'eos']) {
    is(run('plain', { os }), 'A', 'age'); is(run('lp', { os }), 'D', 'lp'); is(run('nh', { os }), 'A', 'age'); is(run('hot', { os }), 'D', 'igp');
    is(run('weight', { os }), os === 'junos' ? 'A' : 'C', os === 'junos' ? 'age' : 'weight');
    is(run('twin', { os }), os === 'eos' ? 'A' : 'B', os === 'eos' ? 'age' : 'peer');
  }
});
test('each step decides only if everything before it ties', () => {
  is(run('plain', {}, p => { p.B.origin = 'incomplete'; }), 'A', 'type'); is(run('plain', {}, p => { p.A.origin = 'egp'; p.C.origin = p.D.origin = 'incomplete'; }), 'B', 'origin');
  is(run('plain', {}, p => { p.A.rid = '10.0.0.9'; p.B.rid = '10.0.0.8'; }), 'A', 'age'); is(run('hot', {}, p => { p.C.igp = 20; }), 'C', 'rid');
  is(run('hot', {}, p => { p.C.igp = 20; p.C.rid = p.D.rid; p.C.cluster = 1; }), 'D', 'cluster');
  is(run('plain', {}, p => { for (const k in p) p[k].nh = false; }), null, null);
});
test('MED: one neighbor AS, always, and missing', () => {
  is(run('med', {}), 'A', 'type'); is(run('med', { med: 'worst' }), 'B', 'type'); is(run('med', { med: 'always' }), 'A', 'med'); is(run('med', { med: 'both' }), 'D', 'med');
  is(run('med', { med: 'worst', os: 'junos' }), 'A', 'type');
});
test('the order of the steps', () => {
  const at = (os, id) => B.ORDER[os].indexOf(id);
  assert.ok(at('ios', 'local') < at('ios', 'as')); assert.ok(at('junos', 'local') > at('junos', 'med') && at('junos', 'local') < at('junos', 'type')); assert.equal(at('junos', 'weight'), -1);
  for (const os in B.ORDER) { assert.equal(B.ORDER[os][0], 'nh'); assert.ok(['lp', 'as', 'origin', 'med', 'type', 'igp', 'age', 'rid', 'cluster', 'peer'].every((x, i, l) => !i || at(os, l[i - 1]) < at(os, x))); }
});
test('removing by group equals deterministic MED: the order of the list never matters', () => {
  let seed = 7; const r = n => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 2000; i++) {
    const l = B.start('plain').map(p => ({ ...p, as: r(2) ? p.as : [65010, 65040], med: [null, 5, 10][r(3)], ext: !!r(2), igp: r(2) * 10 })), o = { os: ['ios', 'junos', 'eos'][r(3)], med: ['same', 'always', 'worst', 'both'][r(4)] };
    const a = B.decide(l, o), b = B.decide([...l].reverse(), o); assert.equal(a.best, b.best); assert.ok(a.best);
    if (o.med === 'same') { const g = {}; l.forEach(p => (g[p.as[0]] = [...(g[p.as[0]] || []), p])); const heads = Object.values(g).map(x => l.find(p => p.id === B.decide(x, o).best)); assert.equal(B.decide(heads, o).best, a.best, 'best of the group winners'); }
  }
});
test('pairs in order of arrival: the oldest wins the circle, and two settings end it', () => {
  for (const first of ['A', 'B', 'C']) { assert.equal(B.medOrder({ first, mode: 'plain' }).best, first); assert.equal(B.medOrder({ first, mode: 'det' }).best, 'B'); assert.equal(B.medOrder({ first, mode: 'always' }).best, 'C'); }
});
test('editing stays inside the limits', () => {
  const [a, , c] = B.start('plain'); assert.equal(B.canEdit(a, 'igp'), false); assert.equal(B.canEdit(c, 'igp'), true); assert.equal(B.canEdit(a, 'peer'), false);
  B.edit(a, 'med', 1); assert.equal(a.med, 0); B.edit(a, 'med', -1); assert.equal(a.med, null); for (let i = 0; i < 20; i++) B.edit(a, 'as', -1); assert.equal(a.as.length, 2); B.edit(a, 'as', 1); assert.deepEqual(a.as, [65010, 65010, 65040]);
});

const all = []; for (const to of ['two', 'one']) for (const pref of ['none', 'lp', 'weight']) for (const pre of ['0', '1', '3']) for (const med of ['none', 'set']) for (const p2 of ['cust', 'flat']) all.push({ to, pref, pre, med, p2 });
const L = s => { const l = X.links(X.solve({ ...X.BASE, ...s })); return [l.out, l.inS, l.inT].join(''); };
test('two exits: what moves and what doesn’t', () => {
  assert.equal(L({}), '122'); assert.equal(L({ pref: 'lp' }), '222'); assert.equal(L({ pref: 'weight' }), '122');
  assert.equal(L({ pre: '3' }), '112', 'a customer of P2 stays'); assert.equal(L({ pre: '1', p2: 'flat' }), '112'); assert.equal(L({ pre: '3', p2: 'flat' }), '111');
  assert.equal(L({ med: 'set' }), '122', 'two providers never compare it'); assert.equal(L({ med: 'set', to: 'one' }), '111'); assert.equal(L({ pre: '1', to: 'one' }), '111');
});
test('outbound settings never move inbound traffic, and the other way around', () => {
  for (const s of all) {
    assert.ok(X.effect(s, 'pref').every(k => k === 'out')); assert.ok(!X.effect(s, 'pre').includes('out')); assert.ok(!X.effect(s, 'med').includes('out'));
    const m = X.story(s); for (const p of [m.out, m.inS, m.inT]) assert.equal(new Set(p).size, p.length, 'no loop'); assert.ok(!/undefined|NaN/.test(JSON.stringify(m.ev.map(e => e.note))));
  }
});

test('packets', { skip: T.missing }, () => {
  const pk = new Map(), put = p => pk.set(p.bytes.slice(14).join(), p);
  for (const n of ['plain', 'weight', 'lp', 'nh', 'med', 'hot', 'twin']) B.start(n).forEach(p => put(P.path(p, 'med')));
  put(P.path({ ...B.start('plain')[2], cluster: 2, origin: 'incomplete' }, 'cluster')); put(P.path({ ...B.start('plain')[0], origin: 'egp' }, 'origin'));
  for (const s of all) X.story(s).ev.forEach(e => e.send.forEach(m => put(P.hop(m))));
  const list = [...pk.values()]; T.wellFormed(list);
  /* Many of these are alternatives, not one conversation, so Wireshark sees them one at a time. */
  const text = list.map(p => T.judge([p], { allow: ['Time To Live'] })).join('\n'), has = T.has(text);
  for (const r of [/MULTI_EXIT_DISC: 100\b|Multiple exit discriminator: 100\b/i, /LOCAL_PREF: 200\b|Local preference: 200\b/i, /65000 65000 65000 65000/, /65020 65040/, /203\.0\.113\.0\/24/, /198\.51\.100\.0\/24/, /10\.0\.0\.102/, /INCOMPLETE/i, /Time to Live: 1\b/i]) has(r);
  const lp = p => p.layers.some(l => l.fields.some(f => f.n === 'LOCAL_PREF'));
  assert.ok(!lp(P.path(B.start('plain')[0]))); assert.ok(lp(P.path(B.start('plain')[2])));
});
