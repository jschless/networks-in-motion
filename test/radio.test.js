const test = require('node:test'), assert = require('node:assert');
const R = require('../src/js/radio.js'), A = require('../src/js/airtime.js'), P = require('../src/js/radio-packets.js'), T = require('./tshark.js');
const all = []; for (const power of ['high', 'low']) for (const ch of [36, 40, 44]) for (const width of [20, 40]) for (const p in A.PLACE) all.push({ power, ch, width, p, m: A.build({ power, ch, width, places: { B: A.PLACE[p] } }) });
const get = (power, ch, width, p) => all.find(x => x.power === power && x.ch === ch && x.width === width && x.p === p).m;

test('path loss: 20 dB per tenfold power, 30 dB per tenfold distance, walls add', () => {
  const o = { x: 0, y: 0, dbm: 17 }, at = x => ({ x, y: 0 }), wall = { x1: 5, y1: -1, x2: 5, y2: 1, db: 10 };
  assert.equal(R.rssi(o, at(1)), -30); assert.equal(R.rssi(o, at(10)), -60); assert.equal(R.rssi(o, at(10), [wall]), -70); assert.equal(R.rssi(o, at(4), [wall]), -48);
  for (const p of R.contour(o, -67, [])) assert.ok(Math.abs(o.dbm - R.loss(o, p) + 67) < 0.1);
});
test('frame times match the standard’s arithmetic', () => {
  assert.equal(R.dataTime({ mbps: 6.5 }), 40 + 4 * Math.ceil((22 + 8 * 1560) / 26));
  assert.deepEqual([6, 12, 24].map(m => R.ackTime({ mbps: m })), [44, 32, 28]);
  assert.equal(R.AIFS, 43);
});
test('two APs that hear each other overlap only if they start in the same slot', () => {
  for (const { m } of all.filter(x => x.m.hear)) { const d = m.log.filter(x => x.kind === 'data'); for (const x of d) for (const y of d) if (x.from !== y.from && x.a < y.b && y.a < x.b) assert.equal(x.a, y.a); }
});
test('one radio never does two things at once, and an acknowledgment follows only a good frame', () => {
  for (const { m } of all) { for (const id of ['AP1', 'AP2']) { const l = m.log.filter(x => x.from === id || x.to === id); for (let i = 1; i < l.length; i++) assert.ok(l[i].a >= l[i - 1].b + (l[i].kind === 'ack' ? 16 : 43)); }
    for (const x of m.log) if (x.kind === 'ack') { const d = m.log.find(y => y.kind === 'data' && y.b === x.a - 16 && y.to === x.from); assert.ok(d && !d.lost); } }
});
test('what the figure teaches', () => {
  const slow = get('high', 44, 20, 'stairs').share, fast = get('high', 44, 20, 'near').share;
  assert.ok(Math.abs(slow.A.mbps - slow.B.mbps) < 0.5, 'turns by frame give equal speed'); assert.ok(fast.A.mbps > 1.8 * slow.A.mbps, 'the slow client drags A down');
  assert.ok(get('high', 44, 20, 'near').share.C.mbps > 1.7 * get('high', 36, 20, 'near').share.C.mbps, 'an own channel');
  assert.ok(get('high', 40, 40, 'near').same && !get('high', 40, 20, 'near').same, '40 MHz joins 36 and 40');
  const quiet = get('low', 36, 20, 'near'); assert.ok(quiet.same && !quiet.hear && quiet.log.every(x => !x.lost), 'less power lets both use one channel');
  assert.equal(get('high', 36, 20, 'behind').link.B.rate, null);
});
test('narration always has something to say, with no gaps in the numbers', () => { for (const { m } of all) for (let t = 0; t <= m.T; t += 7) { const s = A.say(m, t); assert.ok(s.length > 20 && !/undefined|NaN|null/.test(s), s); } });
test('playback leaves time to read', () => {
  for (const { m } of all) { let t = 0, s = 0; while (t < m.T && s < 200) { const k = A.pace(m, t, 90); assert.ok(k > 0 && k <= 1); t += 90 * k * 0.02; s += 0.02; } assert.ok(s > 50 && s < 130, `${s} seconds`); }
});
test('Wireshark reads every frame', { skip: T.missing }, () => {
  const o = { ch: 36, signal: -63, bssid: '02:00:00:00:a1:36', client: '02:00:00:00:0b:0b', source: '02:00:00:00:00:01', seq: 100 }, list = [];
  for (const w of [20, 40]) R.RATE[w].forEach((mbps, mcs) => { const rate = { mbps, mcs, width: w }; list.push(P.data({ ...o, rate, retry: mcs % 2 }), P.ack({ ...o, rate, to: o.bssid })); });
  T.wellFormed(list); const text = T.judge(list, { link: 127, prefs: ['wlan.check_checksum:TRUE'] }), has = T.has(text);
  has(/Data Rate: 6\.5 Mb\/s/); has(/Data Rate: 180\.0 Mb\/s/); has(/Data Rate: 24\.0 Mb\/s/); has(/Antenna signal: -63 dBm/); has(/Channel frequency: 5180/); has(/Acknowledgement/); has(/Duration: 60 microseconds/); has(/Retry: Frame is being retransmitted/); has(/Protected flag: Data is protected/); has(/Sequence number: 100/);
  assert.equal((text.match(/FCS Status: Good/g) || []).length, 19);
});
