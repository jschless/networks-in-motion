const { test } = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const L = require('../src/js/lossless.js'), P = require('../src/js/lossless-packets.js'), T = require('./tshark.js');
const HOW = Object.keys(L.HOWS), FLOW = ['burst', 'long'], ports = Object.fromEntries(FLOW.flatMap(flow => HOW.map(how => [how + flow, L.port({ how, flow })])));
const clean = n => { assert.ok(!/undefined|NaN|Infinity/.test(n), n); assert.ok(n.split(/[.?] /).length <= 4, n); };

test('numbers in the text', () => {
  assert.equal(Math.round(L.quantaUs(65535, 100)), 336); assert.equal(Math.round(L.quantaUs(65535, 400)), 84); assert.equal(L.quantaUs(65535, 10).toFixed(0), '3355');
  for (const [g, m, kb] of [[25, 3, 19], [100, 3, 23], [100, 100, 35], [400, 100, 83], [100, 10000, 1272]]) assert.equal(Math.round(L.headroom(g, m) / 1000), kb);
  for (const [p, w, x] of [[1e-4, 30, 100], [1e-3, 30, 97], [0.01, 30, 77], [1e-4, 300, 97], [1e-3, 300, 77], [0.01, 300, 25]]) assert.equal(Math.round(L.useful(p, w) * 100), x);
  assert.equal(Math.round((4.096 * 2 ** 14) / 1000), 67); assert.equal(Math.round((100e3 * 10) / 8 / L.MTU / 1000 * 1000), 31);
});
test('one lost packet: go-back-N repeats everything after it, selective repeat only the gap', () => {
  const sent = (by, lost) => L.loss({ by, lost }).sent;
  assert.deepEqual(['none', 'mid', 'last'].map(x => sent('roce', x)), [6, 10, 12]); assert.deepEqual(['none', 'mid', 'last'].map(x => sent('tcp', x)), [6, 7, 7]);
  for (const by of ['roce', 'tcp']) for (const lost of ['none', 'mid', 'last']) {
    const m = L.loss({ by, lost }); assert.equal(m.ev.at(-1).state.B, 'has all 6'); assert.equal(m.ev.filter(e => e.drop).length, lost === 'none' ? 0 : 1); m.ev.forEach(e => clean(e.note));
    assert.ok(m.ev.filter(e => e.pkt?.kind === 'nak').length <= 1, 'one NAK per gap');
  }
});
test('one port: what the switch does decides who is lost and who is paused', () => {
  for (const k in ports) {
    const m = ports[k]; m.notes.forEach(n => clean(n.text));
    assert.ok(m.hist.every(h => h.q >= 0 && Math.abs(h.q - h.ing.reduce((a, b) => a + b)) < 1e-6), 'the queue is the sum of its parts');
    if (m.C.pfc) assert.ok(m.peakIng <= L.XOFF + m.C.head); else assert.ok(Math.max(...m.hist.map(h => h.q)) <= L.LIMIT);
    for (const [i, x] of m.line.entries()) if (i) assert.ok(x.a >= m.line[i - 1].b - 1e-6, 'one frame at a time');
    assert.equal(m.drops.length > 0, m.how === 'drop' || m.how === 'thin', k); assert.equal(m.sum(m.END).pauses > 0, m.how !== 'drop', k);
  }
  /* What lands after the pause fits the headroom formula, without the frames that drain meanwhile. */
  assert.ok(ports.pfclong.peakIng - L.XOFF <= L.headroom(100, 100, L.FRAME));
  for (const how of ['pfc', 'ecn', 'late']) { const m = ports[how + 'burst']; assert.deepEqual(m.got, [32, 32, 32, 32]); assert.equal(m.twice, 0); assert.ok(m.allDone < 128 * L.SLOT + 1500, 'as fast as the port allows'); }
  assert.ok(ports.droplong.wasted > 0 && ports.droplong.twice > 0); assert.ok(L.S4.some((_, i) => ports.droplong.stuckAt(i)));
});
test('ECN slows the senders, unless PFC holds the queue below its threshold', () => {
  const e = ports.ecnlong, l = ports.latelong, last = Math.max(...e.log.filter(x => x.kind === 'pause').map(x => x.t));
  assert.ok(e.sum(e.END).marks > 0); assert.ok(last < 150000, 'pauses end early'); assert.ok(e.sum(e.END).pauses < l.sum(l.END).pauses / 2); assert.ok(e.sum(e.END).carried > 0.9 * l.sum(l.END).carried);
  assert.equal(l.sum(l.END).marks, 0); assert.ok(Math.max(...l.hist.map(h => h.q)) < l.C.kmin);
  for (let i = 0; i < 4; i++) { const c = e.log.filter(x => x.kind === 'cnp' && x.i === i); c.forEach((x, k) => k && assert.ok(x.t - c[k - 1].t >= 50000)); }
});
test('pauses spread backward, and only the named protection helps', () => {
  const run = (what, fix) => L.spread({ what, fix }), late = (m, f) => m.arrived(f, 120, 40);
  for (const what of ['slow', 'loop']) for (const fix of ['none', 'class', 'dog']) {
    const m = run(what, fix); m.notes.forEach(n => clean(n.text));
    for (const s of m.snaps) for (const k in s.held) assert.ok(s.held[k] >= 0 && s.held[k] <= L.OFF + 2, `${k} holds ${s.held[k]}`);
    assert.equal(late(m, 'E') > 0, fix !== 'none', what + fix); assert.equal(m.lost.length > 0, fix === 'dog');
    /* No frame vanishes: sent = arrived + dropped + waiting + on a link. */
    const end = m.snaps.at(-1), sent = m.flows.reduce((n, f) => n + m.sent(f.id), 0), wait = Object.values(end.held).reduce((a, b) => a + b, 0);
    assert.equal(sent, m.got.length + m.lost.length + wait);
  }
  const s = run('slow', 'none'), at = (a, b) => s.ev.find(e => e.kind === 'pause' && e.from === a && e.to === b).t;
  assert.ok(at('C', 'L3') < at('L3', 'S1') && at('L3', 'S1') < at('S1', 'L1') && at('S1', 'L1') < at('L1', 'E')); assert.equal(s.circle(120), null, 'a storm is not a deadlock');
  assert.ok(late(run('slow', 'dog'), 'A') === 0, 'frames for the broken receiver stay lost');
});
test('a short loop leaves a deadlock behind, and the watchdog opens it', () => {
  const m = L.spread({ what: 'loop', fix: 'none' }); for (let t = m.lock; t <= 120; t++) assert.deepEqual(m.circle(t).sort(), ['L2', 'S1']);
  assert.ok(m.lock < m.CONV); assert.equal(m.snaps[120].moves.length, 0);
  const d = L.spread({ what: 'loop', fix: 'dog' }); assert.equal(d.circle(120), null); for (const f of ['A', 'B', 'E']) assert.ok(d.arrived(f, 120, 20) > 5);
});
test('packets', { skip: T.missing }, () => {
  const ladders = ['roce', 'tcp'].flatMap(by => ['none', 'mid', 'last'].map(lost => L.loss({ by, lost }).ev.filter(e => e.pkt).map(P.one)));
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const k in ports) for (const kind of ['pause', 'resume', 'cnp', 'nak', 'drop', 'mark']) ports[k].log.filter(e => e.kind === kind).slice(0, 4).forEach(e => put(P.event(e)));
  [0, 1, 31].forEach(n => put(P.big(0, n, false)));
  for (const fix of ['none', 'class']) { const m = L.spread({ what: 'slow', fix }); m.ev.forEach(e => put(P.pause(e))); m.flows.forEach(f => put(P.flow(f.id, f.to, fix === 'class' && f.id === 'E'))); }
  const list = [...seen.values()]; T.wellFormed([...ladders.flat(), ...list]);
  /* Each ladder is a capture of its own. TCP's repeats and retransmissions are the subject here. */
  const text = [...ladders, list].map(x => T.judge(x, { allow: ['retransmission', 'Retransmission', 'Duplicate', 'Out-Of-Order', 'out-of-order', 'not captured'] })).join('\n'), has = T.has(text);
  has(/destination port: 4791/i); has(/opcode:.*write first/i); has(/opcode:.*write last/i); has(/opcode:.*acknowledge/i); has(/packet sequence number: 102\b/i); has(/syndrome: (96|0x60)/i); has(/dma length: 1536|length.*1536/i);
  has(/opcode:.*0x0101/i); has(/enable vector: 0x0008/i); has(/c3: 65535/i); has(/sack[^\n]*769-1537/i); has(/h2cdata/i); has(/\(3\)|congestion experienced/i); has(/codepoint:[^\n]*\(?26/i);
  /* Our own bytes: a CNP, a pause frame, and the invariant CRC, which Scapy computed the same way for this frame. */
  const cnp = P.notify(2).bytes; assert.equal(cnp.length, 74); assert.equal(cnp[42], 0x81); assert.equal(cnp[46], 0x40); assert.deepEqual(cnp.slice(-4), [0xcc, 0xba, 0x6e, 0xbd]);
  const f = P.pfc({ smac: '02:00:00:00:00:21' }).bytes; assert.equal(f.length, 60); assert.deepEqual(f.slice(0, 6), [1, 0x80, 0xc2, 0, 0, 1]); assert.deepEqual(f.slice(12, 18), [0x88, 8, 1, 1, 0, 8]); assert.deepEqual(f.slice(24, 26), [255, 255]);
  /* Routers change the TTL and switches the ECN bits, and the CRC stays valid. */
  const a = P.big(0, 1, false).bytes, b = P.big(0, 1, true).bytes; assert.notDeepEqual(a.slice(14, 26), b.slice(14, 26)); assert.deepEqual(a.slice(-4), b.slice(-4));
  assert.equal(a.length + 4, L.FRAME); const cut = P.cut(P.big(0, 1, false)); assert.deepEqual(cut.bytes, a.slice(0, cut.bytes.length)); T.wellFormed([cut]);
});
test('the page names only what exists', () => {
  const page = fs.readFileSync(path.join(__dirname, '../src/pages/lossless.html'), 'utf8');
  for (const id of ['lossless-loss', 'lossless-port', 'lossless-spread']) assert.ok(page.includes(`id="${id}"`)); assert.ok(!/—|!<\/p>/.test(page));
});
