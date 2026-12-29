const test = require('node:test'), assert = require('node:assert');
const R = require('../src/js/radio.js'), M = require('../src/js/rf.js'), P = require('../src/js/rf-packets.js'), T = require('./tshark.js');
const links = [], plans = [];
for (const band of [2.4, 5, 6]) for (const power of [11, 14, 17, 20, 23]) for (const ant of ['built', 'big', 'cable']) for (const floor of ['quiet', 'loud']) for (const dir of ['down', 'up']) for (const x of [11.5, 17, 22, 40, 48, 58]) links.push(M.link({ band, power, ant, floor, dir, x }));
for (const power of [8, 14, 20]) { for (const set of ['three', 'four', 'one']) plans.push(M.plan({ band: 2.4, set, power })); for (const width of [20, 40, 80]) { for (const set of ['no', 'dfs']) plans.push(M.plan({ band: 5, set, width, power })); plans.push(M.plan({ band: 6, width, power })); } }

test('3 dB is a factor of two and 10 dB a factor of ten', () => {
  assert.deepEqual([3, 6, 10, 20, -3, -10, 0].map(M.times), ['× 2', '× 4', '× 10', '× 100', '÷ 2', '÷ 10', '× 1']);
  assert.deepEqual([0, 10, 17, 20, 23, -30, -60].map(M.watts), ['1 mW', '10 mW', '50 mW', '100 mW', '200 mW', '1 µW', '1 nW']);
});
test('the steps of a link add up, and agree with the shared radio model', () => {
  for (const v of links) {
    assert.equal(v.ev.reduce((n, e) => n + e.db, v.m.tx), v.m.rx); for (const e of v.ev) assert.equal(e.was + e.db, e.level);
    const shared = v.down.eirp - R.loss({ ...M.AP, first: v.first }, { x: v.x, y: 6 }, M.WALLS); assert.ok(Math.abs(shared - v.down.at) <= 0.5, `${shared} ${v.down.at}`);
    assert.equal(v.down.rx - v.up.rx, v.power - M.PHONE, 'losses and antennas are the same both ways, so only the power differs');
  }
});
test('EIRP is power minus cable plus antenna', () => { assert.equal(M.link({ power: 17, ant: 'cable' }).down.eirp, 20); assert.equal(M.link({ power: 17, ant: 'built' }).down.eirp, 20); assert.equal(M.link({ power: 17, ant: 'big' }).down.eirp, 23); });
test('a rate needs its SNR, and noise costs as much as distance', () => {
  assert.equal(M.rate(12), null); assert.equal(M.rate(13).mbps, 6.5); assert.equal(M.rate(99).mcs, 8); assert.equal(M.rate(99, 40).mcs, 9);
  for (let s = -95; s < -30; s++) assert.equal(M.rate(s + 95)?.mbps, R.pick(s, 20)?.mbps, 'the same as the airtime chapter when it is quiet');
  const a = M.link(), b = M.link({ floor: 'loud' }); assert.equal(a.m.rx, b.m.rx); assert.equal(a.m.snr - b.m.snr, 10);
  assert.deepEqual([20, 40, 80].map(M.noise), [-95, -92, -89]);
});
test('a loud AP makes a network that you see and can’t join', () => { const v = M.link({ band: 2.4, power: 23, x: 58 }); assert.ok(v.down.rate && !v.up.rate); assert.match(M.sayLink(v, v.ev.length - 1), /can’t join/); });
test('the transmit mask and what leaks', () => {
  assert.deepEqual([0, 9, 11, 20, 30].map(M.mask), [0, 0, -20, -28, -40]);
  assert.ok(M.leak(5) < 2); assert.ok(Math.abs(M.leak(15) - 6.3) < 0.3); assert.ok(M.leak(20) > 20); assert.ok(M.leak(25) > 27); assert.ok(Math.abs(M.leak(40, 40) - M.leak(20)) < 0.01);
});
test('channel lists', () => {
  const n = (b, o) => M.channels(b, o).length; assert.deepEqual([20, 40, 80].map(width => n(5, { width })), [9, 4, 2]); assert.deepEqual([20, 40, 80].map(width => n(5, { width, set: 'dfs' })), [25, 12, 6]);
  assert.deepEqual(M.channels(5, { width: 80, set: 'dfs' }).map(c => (c.mhz - 5000) / 5), [42, 58, 106, 122, 138, 155]);
  assert.deepEqual(M.channels(6, { width: 80 }).map(c => (c.mhz - 5950) / 5), [7, 23, 39, 55, 71, 87]); assert.deepEqual(M.channels(6, { width: 80 }).map(c => c.ch), [5, 21, 37, 53, 69, 85]);
});
test('what the floor teaches', () => {
  const get = (band, set, width, power) => plans.find(v => v.band === band && v.set === set && v.W === width && v.power === power);
  assert.ok(get(2.4, 'three', 20, 20).carry > 1.4 * get(2.4, 'four', 20, 20).carry, 'four overlapping channels carry less than three clean ones');
  assert.ok(get(5, 'no', 80, 14).together > get(5, 'no', 80, 20).together, 'less power, more reuse'); assert.equal(get(2.4, 'one', 20, 20).together, 2);
  assert.ok(get(5, 'no', 40, 20).carry > get(5, 'no', 80, 20).carry, 'too wide without DFS'); assert.ok(get(5, 'dfs', 80, 20).carry > get(5, 'dfs', 40, 20).carry);
  const loud = get(5, 'no', 20, 20); assert.ok(loud.good > loud.back); assert.equal(get(5, 'no', 20, 14).good, get(5, 'no', 20, 14).back);
});
test('neighboring APs that hold back share a channel or hear a lot of energy', () => { for (const v of plans) for (const p of Object.values(v.pairs)) { if (p.kind === 'waits') assert.ok(p.off === 0 && p.signal >= -82); if (p.kind === 'energy') assert.ok(p.off && p.got >= -62); if (p.kind === 'noise') assert.ok(p.off && p.got < -62 && p.got > v.N); } });
test('narration has no gaps', () => { const ok = s => assert.ok(s.length > 20 && !/undefined|NaN|null|--|\+-/.test(s), s); for (const v of links) v.ev.forEach((e, i) => ok(M.sayLink(v, i))); for (const v of plans) for (let i = 0; i < 7; i++) ok(M.sayPlan(v, i)); });
test('Wireshark reads every frame', { skip: T.missing }, () => {
  const list = [];
  for (const v of plans) for (const id of M.IDS) list.push(P.beacon({ ap: id, band: v.band, chan: v.c[id], power: v.power, signal: -61 }));
  for (const chan of [1, 5, 11].map(M.two4)) list.push(P.beacon({ ap: 'AP2', band: 2.4, chan, power: 14, signal: -70, noise: -95 }));
  for (const v of links.filter(v => v.x === 22)) { list.push(P.beacon({ ap: 'AP1', band: v.band, chan: M.linkChannel(v.band), power: v.power, signal: v.down.rx, noise: v.N })); if (v.dir === 'up') list.push(P.probe({ band: v.band, ch: v.ch, signal: v.up.rx, noise: v.N })); }
  T.wellFormed(list); const text = T.judge(list, { link: 127, prefs: ['wlan.check_checksum:TRUE'] }), has = T.has(text);
  has(/Antenna signal: -61 dBm/); has(/Antenna noise: -85 dBm/); has(/Antenna noise: -95 dBm/); has(/Channel frequency: 2437/); has(/Channel frequency: 5180/); has(/Channel frequency: 6135/);
  has(/SSID.*Office/); has(/Country.*US/); has(/Transmit Power: 17/i); has(/Primary Channel: 100/i); has(/Primary Channel: 37/i); has(/Channel Center.*: 39/i); has(/Channel Center.*: 42/i); has(/Secondary Channel Offset.*0x1/i); has(/Reduced Neighbor Report/i); has(/Operating Class: 133/i); has(/DS Parameter.*11/i); has(/HE Operation/i); has(/Current Channel: 5/i);
  assert.equal((text.match(/FCS Status: Good/g) || []).length, list.length);
});
