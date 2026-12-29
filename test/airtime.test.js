const test = require('node:test'), assert = require('node:assert'), T = require('./tshark.js');
const R = require('../src/js/radio.js'), A = require('../src/js/airtime.js'), H = require('../src/js/airtime-hidden.js'), P = require('../src/js/airtime-packets.js'), B = require('../src/js/airtime-budget.js');
const all = []; for (const count of [1, 8]) for (const protect of ['none', 'rts', 'self']) for (const b in H.PLACE) all.push({ count, protect, b, m: H.build({ count, protect, places: { B: H.PLACE[b] } }) });
const get = (count, protect, b) => all.find(x => x.count === count && x.protect === protect && x.b === b).m, sum = m => m.share.A.mbps + m.share.B.mbps;

test('the clients are hidden behind the concrete and both reach the AP', () => {
  const m = get(1, 'none', 'behind'); assert.ok(!m.hear && m.sig('A', 'B') < R.SENSE); for (const c of ['A', 'B']) assert.ok(m.sig(c, 'AP1') >= R.SENSE && m.sig('AP1', c) >= R.SENSE); assert.ok(get(1, 'none', 'near').hear);
});
test('control frame times and reservations follow the standard’s arithmetic', () => {
  assert.equal(H.RTS, 20 + 4 * Math.ceil((22 + 160) / 24)); assert.equal(H.CTS, 44); assert.equal(H.ctlTime(14, 24), R.ackTime({ mbps: 24 })); assert.equal(H.dataTime({ mbps: 26 }, 1), R.dataTime({ mbps: 26 }));
  for (const { m } of all) for (const x of m.all.slice(0, 400)) {
    const D = H.dataTime(x.rate, x.n), K = H.ackTime(x.rate, x.n);
    assert.equal(x.dur, x.kind === 'ack' ? 0 : x.kind === 'data' ? 16 + K : x.kind === 'cts' ? 32 + D + K : 48 + H.CTS + D + K); assert.ok(D <= H.MAX);
  }
});
test('every answer follows its question after one short gap', () => {
  for (const { m } of all) for (const x of m.all) {
    if (x.kind === 'ack') assert.ok(m.all.some(d => d.kind === 'data' && d.from === x.to && d.b === x.a - 16 && d.got.length === x.got.length && d.got.length));
    if (x.kind === 'cts' && x.from === 'AP1') assert.ok(m.all.some(r => r.kind === 'rts' && r.from === x.to && r.b === x.a - 16 && !r.lost));
    if (x.a > 4e4) break;
  }
});
test('a client that read a CTS from the AP stays quiet until the exchange is over', () => {
  for (const c of [1, 8]) { const l = get(c, 'rts', 'behind').all.slice(0, 3000); for (const x of l) if (x.kind === 'cts' && !x.clash.length) { const o = x.to === 'A' ? 'B' : 'A'; assert.ok(!l.some(y => y.from === o && y.a >= x.b && y.a < x.b + x.dur)); } }
});
test('clients that hear each other overlap only when they start in the same slot', () => {
  for (const { m, b } of all) if (b === 'near') { const l = m.all.filter(x => x.from !== 'AP1').slice(0, 1500); for (let i = 1; i < l.length; i++) if (l[i].from !== l[i - 1].from && l[i].a < l[i - 1].b) { const first = x => { let k = l.indexOf(x); while (k > 0 && l[k - 1].from === x.from && x.a - l[k - 1].b <= 16) k--; return l[k].a; }; assert.ok(Math.abs(l[i].a - l[i - 1].a) === 0 || first(l[i]) === first(l[i - 1])); } }
});
test('what the hidden client figure teaches', () => {
  assert.ok(sum(get(1, 'rts', 'behind')) > 1.3 * sum(get(1, 'none', 'behind'))); assert.ok(sum(get(8, 'rts', 'behind')) > 5 * sum(get(8, 'none', 'behind')), 'long frames lose most');
  assert.ok(sum(get(1, 'self', 'behind')) <= sum(get(1, 'none', 'behind')), 'CTS-to-self does not help'); assert.ok(sum(get(1, 'rts', 'near')) < sum(get(1, 'none', 'near')) - 1.5, 'RTS costs with single packets');
  assert.ok(sum(get(8, 'rts', 'near')) > sum(get(8, 'none', 'near')), 'and pays with long frames');
  assert.ok(Math.abs(sum(get(1, 'none', 'near')) - 17) < 1 && Math.abs(sum(get(1, 'rts', 'near')) - 15) < 1); for (const p of ['none', 'rts']) assert.ok(Math.abs(get(1, p, 'behind').busy - 0.78) < 0.02);
  for (const { m } of all) assert.ok(Math.abs(m.share.A.mbps - m.share.B.mbps) < 0.2 * sum(m) + 0.1, 'neither client is favored');
});
test('narration has no gaps, also when a client is dragged away, and playback leaves time to read', () => {
  const far = [{ A: { x: 2, y: 42 } }, { A: { x: 2, y: 42 }, B: { x: 78, y: 42 } }, { B: { x: 41, y: 11 } }, { B: { x: 50, y: 12 } }], more = far.flatMap(places => ['none', 'rts', 'self'].flatMap(protect => [1, 8].map(count => ({ m: H.build({ places, protect, count }) }))));
  for (const { m } of [...all, ...more]) for (const c of m.cues) assert.ok(c.text.length > 15 && !/undefined|NaN|null/.test(c.text), c.text);
  for (const { m } of all) { const us = m.T / 40; let t = 0, s = 0; while (t < m.T && s < 200) { const k = H.pace(m, t, us); assert.ok(k > 0 && k <= 1); t += us * k * 0.02; s += 0.02; } assert.ok(s > 35 && s < 125, `${s} seconds`); }
});
test('the parts of a frame add up', () => {
  for (const rate in B.RATES) for (const size of [200, 1500]) for (const want of B.COUNTS) { const m = B.build({ rate, want, size }); assert.ok(m.parts.every(p => p.len > 0)); assert.ok(Math.abs(m.parts.reduce((n, p) => n + p.len, 0) - m.T) < 1e-6); assert.ok(m.get < m.r.mbps); assert.ok(m.n === 1 || m.parts[1].len + m.parts[2].len + m.parts[3].len <= B.MAX); for (const p of [...m.parts.map(x => x.id), 'end']) assert.ok(!/undefined|NaN/.test(B.say(m, p))); }
  for (const r of ['6.5', '78']) assert.equal(40 + B.field(B.RATES[r], 1, 1500), R.dataTime(B.RATES[r]));
  assert.ok(Math.abs(B.RATES[1201].bits / B.RATES[1201].sym - 1201) < 0.1 && Math.abs(B.RATES[433].bits / B.RATES[433].sym - 433.3) < 0.1);
});
test('numbers in the text', () => {
  assert.equal(Math.round(B.build({ rate: '1201' }).get), 55); assert.equal(Math.round(B.build({ rate: '433' }).get), 52); assert.equal(B.build({ rate: '6.5', want: 64 }).n, 2); assert.ok(B.build({ rate: '6.5' }).share > 0.85);
  assert.deepEqual([6, 12, 24].map(r => H.ctlTime(300, r)), [424, 224, 124]); assert.equal(192 + 300 * 8, 2592);
  const m = A.build({ ch: 44 }), solo = c => { const l = R.contend({ send: { AP1: [{ to: c, rate: m.link[c].rate }] }, hears: () => true, clash: () => false, until: 1e6 }); return R.share(l.log, 1e6)[c].mbps / 2; };
  assert.ok(Math.abs(m.share.A.mbps - 7.5) < 0.1 && Math.abs(m.share.B.mbps - 7.5) < 0.1); assert.ok(Math.abs(solo('A') - 14) < 0.5 && Math.abs(solo('B') - 5) < 0.3);
});
test('Wireshark reads every frame', { skip: T.missing }, () => {
  const list = [], seen = new Set();
  for (const { m } of all) for (const x of m.log) { const k = [x.kind, x.from, x.to, x.n, x.retry, x.got?.length].join(); if (seen.has(k + m.protect)) continue; seen.add(k + m.protect); list.push(P.make(x, { signal: -74, mbps: H.BASIC })); }
  list.push(P.make({ kind: 'ack', from: 'AP1', to: 'A', rate: { mbps: 26, mcs: 3, width: 20 }, seqs: [100, 101, 102, 103, 104, 105, 106, 107], got: [100, 101, 107] }, { signal: -74 }));
  T.wellFormed(list); const text = T.judge(list, { link: 127, prefs: ['wlan.check_checksum:TRUE'] }), has = T.has(text);
  has(/Request-to-send/i); has(/Clear-to-send/i); has(/802\.11 Block Ack/i); has(/Duration: 644 microseconds/i); has(/Duration: 584 microseconds/i); has(/Duration: 4008 microseconds/i); has(/Retry: Frame is being retransmitted/i); has(/Block Ack Bitmap: 8300000000000000/i); has(/Starting Sequence Number: 100/i); has(/To DS: 1/i);
  assert.ok(!/FCS Status: Bad/i.test(text));
});
