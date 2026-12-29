const test = require('node:test'), assert = require('node:assert'), crypto = require('node:crypto');
const M = require('../src/js/monitoring.js'), P = require('../src/js/monitoring-packets.js'), T = require('./tshark.js');
const ntps = [], incidents = [], caches = [], clean = t => { assert.ok(t && !/undefined|NaN|Infinity|\[object/.test(t), t); assert.ok(!/\s$|  /.test(t), t); assert.ok(t.split(/[.?] (?=[A-Z0-9“])/).length <= 4, t); };
for (const err of [0, 40, -3000, -1217000]) for (const out of [10, 30, 90]) for (const back of [10, 30, 90]) for (const server of ['good', 'none', 'wrong']) for (const auth of ['off', 'match', 'differ']) ntps.push(M.ntp({ err, out, back, server, auth }));
for (const what of ['flap', 'flood']) for (const poll of [30, 60, 300]) for (const bits of [32, 64]) for (const lost of ['none', 'trap', 'inform']) for (const clock of ['right', 'slow']) incidents.push(M.incident({ what, poll, bits, lost, clock }));
for (const active of [60, 1800]) for (const sample of [1, 1000]) for (const collector of ['ready', 'restart']) caches.push(M.flows({ active, sample, collector }));
const inc = o => incidents.find(m => Object.keys(o).every(k => m.o[k] === o[k]));

test('NTP: offset, delay and what asymmetry leaves', () => {
  /* The example in RFC 5905 terms: client 5 behind, 3 out, 1 in the server, 3 back. */
  assert.deepEqual(M.measure([0, 8, 9, 7]), { offset: 5, delay: 6 });
  for (const m of ntps) { const { err, out, back, server, auth } = m.o, s = server === 'wrong' ? M.BAD : 0, r = m.rounds[0];
    assert.equal(r.offset, s - err + (out - back) / 2); assert.equal(r.delay, out + back);
    if (auth === 'differ') assert.equal(m.why, 'auth'); else if (server === 'none') assert.equal(m.why, 'unsynced'); else if (Math.abs(r.offset) > 1e6) assert.equal(m.why, 'panic'); else assert.equal(m.why, null);
    if (m.why) { assert.equal(m.left, err); assert.equal(m.rounds.length, 1); } else { assert.equal(m.left, s + (out - back) / 2); assert.equal(m.rounds[1].offset, 0); }
    m.ev.forEach(e => clean(e.note)); }
});
test('SHA-1 agrees with the library', () => { for (const s of ['', 'abc', 'x'.repeat(56), 'y'.repeat(200)]) assert.equal(Buffer.from(P.sha1([...Buffer.from(s)])).toString('hex'), crypto.createHash('sha1').update(s).digest('hex')); });
test('PRI and BER', () => {
  assert.equal(M.pri(23, 3), 187); assert.equal(M.pri(23, 5), 189); assert.equal(M.pri(0, 0), 0);
  assert.equal(Buffer.from(P.oid('1.3.6.1.4.1.9.2636')).toString('hex'), '2b0601040109944c'); assert.deepEqual(P.tlv(4, Array(200).fill(0)).slice(0, 3), [4, 0x81, 200]);
});
test('polling: averages, wraps, and what falls between two polls', () => {
  const rate = (o, t) => inc(o).ev.find(e => e.kind === 'poll' && e.t === t);
  const b32 = { what: 'flood', bits: 32 }, b64 = { what: 'flood', bits: 64 };
  assert.equal(rate({ ...b64, poll: 60 }, 240).rate, 980); assert.ok(rate({ ...b32, poll: 60 }, 240).wrong); assert.equal(rate({ ...b32, poll: 60 }, 240).rate, Math.round(((980e6 / 8) * 60 - 2 ** 32) * 8 / 60 / 1e6));
  assert.equal(rate({ ...b32, poll: 30 }, 240).rate, 980); assert.equal(rate({ ...b64, poll: 300 }, 300).rate, Math.round(80 + (900 * 115) / 300));
  for (const m of incidents) for (const e of m.ev.filter(e => e.kind === 'poll' && e.rate !== undefined)) { const real = m.octets(e.t) - m.octets(e.t - m.o.poll); assert.equal(e.wrong, m.o.bits === 32 && real >= 2 ** 32); if (m.flap) assert.equal(e.oper, 1, 'no poll sees the outage'); }
});
test('who reports what', () => {
  for (const m of incidents) {
    const got = k => m.ev.filter(e => e.kind === k && !e.lost), all = [...got('syslog'), ...got('trap'), ...got('inform')];
    if (!m.flap) { assert.equal(all.length, 0, 'a flood logs nothing'); assert.ok(m.ev.some(e => e.kind === 'flow' && !e.lost && e.recs[0].who === 'C')); }
    else { assert.equal(got('syslog').some(e => e.s === 'down'), m.o.lost === 'none'); assert.equal([...got('trap'), ...got('inform')].some(e => e.s === 'down'), m.o.lost !== 'trap'); }
    const flows = m.ev.filter(e => e.kind === 'flow'); flows.forEach((e, i) => assert.equal(e.seq, 8120 + i));
    /* Every byte that went out is in exactly one record, up to the last export. */
    const sum = who => flows.flatMap(e => e.recs).filter(r => r.who === who).reduce((n, r) => n + r.bytes, 0);
    if (!m.flap) assert.equal(sum('C'), 112.5e6 * (M.F1 - M.F0));
    m.ev.forEach(e => clean(e.note)); assert.ok(Math.abs(m.time.time(m.time.at(200)) - 200) < 1e-6);
  }
});
test('flow cache: timers, sampling and templates', () => {
  for (const m of caches) {
    const { active, sample, collector } = m.o, out = m.ev.filter(e => e.kind === 'flow'), of = id => out.filter(e => e.f.id === id);
    const pk = id => of(id).reduce((n, e) => n + e.recs[0].pkts, 0);
    assert.equal(pk('backup'), 200000 / sample); assert.equal(pk('web'), sample === 1 ? 40 : 0); assert.equal(pk('dns'), sample === 1 ? 1 : 0);
    assert.equal(of('backup').length, active === 60 ? 4 : 1); assert.equal(of('backup').at(-1).t, 220, '15 s after the last packet');
    assert.equal(out.filter(e => !e.ok).length, collector === 'restart' && active === 60 ? 1 : 0);
    assert.equal(m.entries(230).length, 0); m.ev.forEach(e => clean(e.note));
  }
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => { const k = p.bytes.join(); if (!seen.has(k)) seen.set(k, p); };
  for (const m of incidents) m.ev.filter(e => !['real', 'end'].includes(e.kind)).forEach(e => { put(P.report(m, e, 0)); if (['poll', 'inform'].includes(e.kind)) put(P.report(m, e, 1)); });
  for (const m of ntps) m.ev.forEach((e, i) => e.pkt && put(P.ntp(m, i)));
  for (const m of caches) m.ev.filter(e => ['data', 'template', 'flow'].includes(e.kind)).forEach(e => put(P.flow(e, e.ok)));
  const list = [...seen.values()]; T.wellFormed(list);
  /* The list mixes separate captures from one exporter, so the export sequence jumps between them. */
  const text = T.judge(list, { allow: ['Unexpected flow sequence'] }).toLowerCase(), has = re => assert.match(text, re);
  has(/leap indicator: unknown \(clock unsynchronized\) \(3\)/); has(/reference id: 192\.0\.2\.123/); has(/transmit timestamp: mar  3, 2026 10:00:10\.040000000 utc/); has(/origin timestamp: mar  3, 2026 10:00:10\.040000000 utc/); has(/key id: 00000001/);
  has(/facility: local7.*\(23\)/); has(/level: err.*\(3\)/); has(/level: notice.*\(5\)/);
  has(/community: watch-ro/); has(/data: snmpv2-trap/); has(/data: informrequest/); has(/data: get-request/); has(/1\.3\.6\.1\.6\.3\.1\.1\.5\.3/); has(/1\.3\.6\.1\.2\.1\.31\.1\.1\.1\.10\.2/); has(/counter64/); has(/counter32/);
  has(/template \(id = 256, count = 12\)/); has(/srcaddr: 10\.0\.3\.66/); has(/octets: 6750000000/); has(/outputint: 2/); has(/duration: 60\.000000000 seconds/); has(/www\.example\.com/);
  assert.ok(!/no template found/.test(text));
});
