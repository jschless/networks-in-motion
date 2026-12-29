const test = require('node:test'), assert = require('node:assert');
const R = require('../src/js/radio.js'), M = require('../src/js/roam.js'), P = require('../src/js/roam-packets.js'), T = require('./tshark.js');
const walks = []; for (const client in M.CLIENT) for (const power in M.POWER) for (const gap of [20, 30, 40]) for (const help of ['none', 'k', 'kv']) walks.push({ client, power, gap, help, m: M.walk({ client, power, gap, help }) });
const get = o => { const q = { client: 'normal', power: 'high', gap: 30, help: 'none', ...o }; return walks.find(w => Object.keys(q).every(k => w[k] === q[k])).m; };
const gaps = []; for (const how in M.METHOD) for (const where of ['new', 'back', 'group']) for (const server of ['lan', 'wan']) gaps.push(M.gap({ how, where, server }));

test('a phone moves by itself only below its limit and only for a better AP', () => {
  for (const { m } of walks) for (const e of m.log.filter(e => e.kind === 'roam' && !e.asked)) {
    const s = m.at(e.t).s; assert.ok(s[e.to] - s[e.from] >= m.client.better, e.text);
    const look = m.log.filter(x => x.kind === 'look' && x.t <= e.t); if (look.length) assert.ok(m.steps.some(q => q.t <= e.t && q.cur === e.from && q.s[e.from] < m.client.look));
  }
});
test('the network can only suggest', () => {
  for (const w of walks) { const l = w.m.log; if (w.help !== 'kv') assert.ok(!l.some(e => e.kind === 'nag')); if (w.client === 'deaf') assert.ok(!l.some(e => e.asked)); for (const e of l.filter(e => e.kind === 'nag')) { const n = l[l.indexOf(e) + 1]; assert.ok(w.client === 'deaf' ? ['no', 'lost'].includes(n.kind) : n.asked || n.kind === 'lost', n.text); assert.ok(e.signal <= -78); } }
  assert.ok(get({ client: 'deaf', help: 'kv' }).log.some(e => e.kind === 'no')); assert.ok(get({ client: 'sticky', help: 'kv' }).log.some(e => e.asked));
});
test('the phone is never on an AP it can’t hear, and gets no rate without one', () => { for (const { m } of walks) for (const q of m.steps) { if (!q.cur) assert.equal(q.rate, 0); else assert.ok(q.s[q.cur] >= R.SENSE || q === m.steps[0], `${q.cur} at ${q.s[q.cur]}`); } });
test('what the walk teaches', () => {
  const avg = o => get(o).sum.avg, weak = o => get(o).sum.weak;
  assert.ok(avg({}) > avg({ client: 'sticky' }) + 10); assert.ok(get({ client: 'sticky' }).sum.miss * 2 > weak({ client: 'sticky' }), 'sticky is a roaming problem');
  assert.ok(avg({ client: 'sticky', help: 'kv' }) > avg({ client: 'sticky' })); assert.equal(avg({ client: 'deaf', help: 'kv' }), avg({ client: 'deaf', help: 'k' }));
  for (const gap of [20, 30, 40]) assert.ok(weak({ gap, power: 'mid' }) > weak({ gap }), 'less power, less signal');
  const hole = get({ power: 'low', gap: 40 }); assert.ok(hole.sum.drops > 1 && hole.sum.miss * 2 < hole.sum.weak, 'a coverage problem');
  assert.ok(get({ client: 'nervous', help: 'k' }).sum.back >= 6 && get({ help: 'k' }).sum.back === 0, 'hysteresis stops the bouncing');
  assert.ok(M.CHANNELS * M.DWELL > 2 && M.CHANNELS * M.DWELL < 3, 'almost three seconds');
});
test('which method finds a key', () => {
  assert.deepEqual(gaps.filter(g => g.ok && g.server === 'lan').map(g => `${g.how} ${g.where}`), ['cache back', 'okc new', 'okc back', 'ft new', 'ft back']);
  for (const g of gaps) { const names = g.ev.map(e => e.pkt); assert.equal(names.includes('rad3'), !g.ok); assert.equal(names.includes('key1'), !(g.ok && g.how === 'ft')); assert.equal(g.lost, Math.round(g.ms / 20)); for (let i = 1; i < g.ev.length; i++) assert.ok(g.ev[i].a >= g.ev[i - 1].b); }
  const ms = (how, where = 'new', server = 'lan') => gaps.find(g => g.how === how && g.where === where && g.server === server).ms;
  assert.ok(ms('ft') < ms('okc') && ms('okc') <= 50 && ms('okc') < ms('full') / 4); assert.equal(ms('okc'), ms('okc', 'new', 'wan')); assert.equal(ms('ft', 'group'), ms('full')); assert.ok(ms('full', 'new', 'wan') > 3 * ms('full'));
});
test('messages on the air add up', () => {
  for (const g of gaps) { const direct = g.ev.filter(e => !e.data && [e.from, e.to].includes('Phone') && ![e.from, e.to].includes('AS')).length; assert.equal(g.air, g.ok ? direct : direct + 16); assert.equal(g.trips, g.ok ? 0 : 9); }
  assert.deepEqual(['ft', 'okc'].map(h => gaps.find(g => g.how === h && g.ok).air), [4, 8]);
});
test('layer 2, layer 3 and guest moves', () => {
  const end = o => M.move(o).ev.at(-1).s;
  assert.deepEqual(end({ kind: 'same' }).role, { WLC2: 'Local' }); assert.ok(!end({ kind: 'same' }).path.includes('WLC1'));
  assert.deepEqual(end({ kind: 'other' }).role, { WLC1: 'Export Anchor', WLC2: 'Export Foreign' }); assert.deepEqual(end({ kind: 'other' }).path, ['P', 'AP2', 'WLC2', 'WLC1', 'S1']);
  assert.deepEqual(end({ kind: 'guest' }).path, ['P', 'AP2', 'WLC2', 'GA']); assert.equal(end({ kind: 'other', tunnel: 'down' }).works, false); assert.equal(end({ kind: 'same', tunnel: 'down' }).works, true);
});
test('every sentence is whole', () => { const all = [...walks.flatMap(w => w.m.log.map(e => e.text)), ...gaps.flatMap(g => g.ev.map(e => e.note)), ...['same', 'other', 'guest'].flatMap(kind => ['up', 'down'].flatMap(tunnel => M.move({ kind, tunnel }).ev.map(e => e.note)))]; for (const s of all) assert.ok(s.length > 20 && /[.]$/.test(s.trim()) && !/undefined|NaN|null|\b1 (roams|packets|calls)/.test(s), s); });
test('Wireshark reads every frame', { skip: T.missing }, () => {
  const seen = new Map(); for (const { m } of walks) for (const e of m.log) for (const x of P.walk(m, e)) { const p = x.make(); seen.set(p.bytes.join(), p); }
  const air = [...seen.values(), ...Object.keys(P.MAKE).filter(k => !P.wired(k)).map(k => P.MAKE[k]())], wire = Object.keys(P.MAKE).filter(P.wired).map(k => P.MAKE[k]());
  T.wellFormed([...air, ...wire]);
  const text = T.judge(air, { link: 127, prefs: ['wlan.check_checksum:TRUE'] }), has = T.has(text);
  has(/Neighbor Report/i); has(/BSS Transition Management Request/i); has(/BSS Transition (Management )?.*Status.*\b1\b/i); has(/Channel Number: 44/i); has(/Mobility Domain Identifier: 0x2f14/i); has(/Fast BSS Transition/i); has(/Current AP: .*a1:24/i); has(/PMKID List/i); has(/Beacon Interval/i); has(/776c6331/i); for (let n = 1; n <= 4; n++) has(new RegExp(`Message number: ${n}`));
  assert.equal((text.match(/FCS Status: Good/g) || []).length, air.length);
  const w = T.has(T.judge(wire)); w(/Access-Accept/i); w(/MS-MPPE-Recv-Key/i); w(/Called-Station-Id.*Corp/i); w(/NAS-Port-Type.*19/i);
});
