const test = require('node:test'), assert = require('node:assert');
const Q = require('../src/js/qos.js'), P = require('../src/js/qos-packets.js'), T = require('./tshark.js');
const HOW = ['fifo', 'weighted', 'prio', 'limit'], LOAD = ['two', 'six', 'cam'], near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
const runs = HOW.flatMap(how => LOAD.map(load => Q.queue({ how, load }))), run = (how, load) => runs.find(m => m.how === how && m.load === load);
const trains = ['drop', 'mark', 'shape'].flatMap(act => [3000, 6000, 15000].flatMap(depth => ['bursts', 'flood'].map(flow => Q.bucket({ act, depth, flow }))));
const paths = ['phone', 'pc'].flatMap(who => ['trust', 'reset', 'rule'].flatMap(edge => ['keep', 'zero', 'fix'].map(isp => Q.path({ who, edge, isp }))));

test('port: no packet is invented, lost silently or sent twice, and every queue keeps its order', () => {
  for (const m of runs) {
    for (const t of [0, 31, 77.7, 150, 240]) for (const c of ['voice', 'app', 'bulk', 'cam']) {
      const s = m.stats(c, t), q = m.rows.reduce((n, r) => n + m.queued(r, t).filter(p => p.cls === c).length, 0), w = m.wire(t)?.cls === c ? 1 : 0;
      assert.equal(s.in, s.out + s.lost + q + w, `${m.how} ${m.load} ${c} at ${t}`);
    }
    for (const row of m.rows) { const sent = m.pk.filter(p => p.row === row && p.end); sent.forEach((p, i) => i && assert.ok(p.start >= sent[i - 1].end - 1e-9, 'first in, first out within a queue')); }
    assert.ok(m.pk.every(p => !p.drop || p.end === undefined));
    for (let t = 0; t < m.end; t += 0.5) for (const r of m.rows) assert.ok(m.queued(r, t).length <= Q.QMAX);
  }
});
test('port: one frame at a time at line rate, and never idle while something waits', () => {
  for (const m of runs) {
    const sent = m.pk.filter(p => p.end).sort((a, b) => a.start - b.start);
    sent.forEach((p, i) => {
      near(p.end - p.start, (p.size * 8) / 2000); assert.ok(p.start >= p.t - 1e-9);
      const free = i ? sent[i - 1].end : 0; assert.ok(p.start >= free - 1e-9);
      const first = Math.min(...sent.slice(i).map(x => x.t)); near(p.start, Math.max(free, first), 1e-6);
    });
  }
  near(1518 / Q.LINK, 6.07, 0.01); near((218 * 8) / 20, 87.2);
});
test('scheduler: shares hold while every weighted queue is busy', () => {
  /* With the camera in EF, all three queues are busy from 45 ms on. The application needs less than 40%, so it gets all it asks for and the rest is shared 1 to 2. */
  const m = run('weighted', 'cam'), by = q => m.pk.filter(p => p.q === q && p.start >= 45 && p.end).reduce((n, p) => n + p.size, 0);
  assert.equal(m.stats('app', 240).lost, 0); near(by('bulk') / by('ef'), 2, 0.4);
});
test('scheduler: priority always goes first and never interrupts a frame', () => {
  for (const load of LOAD) for (const how of ['prio', 'limit']) { const m = run(how, load);
    for (const p of m.pk) if (p.q !== 'ef' && p.end) assert.ok(!m.pk.some(v => v.row === 'ef' && v.t < p.start - 1e-9 && v.start > p.start), 'an EF packet was passed over');
    if (load !== 'cam') for (const v of m.pk) if (v.cls === 'voice' && v.end) assert.ok(m.wait(v) <= (1518 + (v.ahead + 1) * 218) / Q.LINK + 1e-6); }
});
test('limit: 400 kb/s and the burst, and only when it is configured', () => {
  for (const load of LOAD) {
    const m = run('limit', load), ef = m.pk.filter(p => p.q === 'ef' && !p.drop && p.t >= 31);
    ef.forEach((a, i) => { for (let j = i; j < ef.length; j++) assert.ok(ef.slice(i, j + 1).reduce((n, p) => n + p.size, 0) <= Q.BURST + (ef[j].t - a.t) * Q.LIMIT + 218 * 2, `${load} from ${a.t}`); });
    assert.ok(run('prio', load).pk.every(p => p.drop !== 'limit'));
  }
  assert.equal(run('limit', 'two').stats('voice', 240).lost, 0, 'two calls fit'); assert.ok(run('limit', 'six').stats('voice', 240).limit > 0, 'six calls don’t');
});
test('what each choice does to the calls', () => {
  const v = (how, load) => run(how, load).stats('voice', 240);
  assert.ok(v('fifo', 'two').lost > 0 && v('fifo', 'two').worst > 50); assert.ok(v('weighted', 'two').worst < 15); assert.ok(v('prio', 'two').worst < v('weighted', 'two').worst); assert.ok(v('prio', 'two').jitter < v('weighted', 'two').jitter);
  const m = run('prio', 'cam'); assert.ok(!m.pk.some(p => p.q !== 'ef' && p.start > 40), 'starvation: nothing else is sent'); for (let t = 40; t < 240; t += 0.5) assert.ok(m.queued('ef', t).length || m.wire(t)?.q === 'ef');
  assert.equal(run('limit', 'cam').stats('app', 240).lost, 0); assert.ok(v('weighted', 'cam').lost > 0, 'its own class can hurt voice');
});
test('bucket: tokens stay in range and refill at the rate', () => {
  for (const m of trains) {
    m.pts.forEach((p, i) => { assert.ok(p.v > -1e-3 && p.v <= m.depth + 1e-6); if (i) { const a = m.pts[i - 1]; assert.ok(p.t >= a.t - 1e-9); if (p.t > a.t + 1e-9) assert.ok(Math.abs(p.v - Math.min(m.depth, a.v + (p.t - a.t) * Q.CIR)) < 1e-3); else assert.ok(Math.abs(a.v - p.v) < 1e-3 || Math.abs(a.v - p.v - Q.SIZE) < 1e-3); } });
    const ok = m.pk.filter(p => p.out !== undefined && !p.marked);
    ok.forEach((a, i) => { for (let j = i; j < ok.length; j++) assert.ok((j - i + 1) * Q.SIZE <= m.depth + (ok[j].out - a.out) * Q.CIR + 0.01, 'never more than burst plus rate times time'); });
    for (const t of [0, 5, 20, 38]) { const s = m.sum(t); assert.equal(s.in, s.green + s.marked + s.drop + s.wait); }
  }
});
test('bucket: a policer never delays, a shaper keeps the order, re-marking drops nothing', () => {
  const get = (act, depth, flow) => trains.find(m => m.act === act && m.depth === depth && m.flow === flow);
  for (const m of trains) {
    if (m.act !== 'shape') assert.ok(m.pk.every(p => p.drop || p.out === p.t)); if (m.act === 'mark') assert.ok(m.pk.every(p => !p.drop));
    if (m.act === 'shape') { const o = m.pk.filter(p => p.out !== undefined); o.forEach((p, i) => i && assert.ok(p.out > o[i - 1].out)); for (let t = 0; t < 38; t += 0.3) assert.ok(m.waiting(t).length <= Q.HOLD); }
  }
  assert.equal(get('drop', 6000, 'bursts').sum(38).drop, 12); assert.equal(get('drop', 15000, 'bursts').sum(38).drop, 0); assert.equal(get('shape', 6000, 'bursts').sum(38).drop, 0); assert.ok(get('shape', 6000, 'flood').sum(38).drop > 0);
});
test('marks: the tag ends at a router, the DSCP doesn’t', () => {
  for (const m of paths) {
    const by = x => m.ev.find(e => e.from === x); assert.equal(by('R1').vlan, 0); assert.equal(by('ISP').vlan, 0); assert.equal(by('SW1').dscp, by('R1').dscp, 'R1 leaves the DSCP alone');
    m.ev.filter(e => e.from).forEach(e => { if (e.vlan) assert.equal(e.pcp, e.dscp >> 3); if (e.queue) assert.equal(e.queue === 'priority', e.dscp === 46); });
    if (m.who === 'pc' && m.edge !== 'trust') assert.equal(m.hits, 0);
  }
  const hits = (who, edge, isp) => paths.find(m => m.who === who && m.edge === edge && m.isp === isp).hits;
  assert.equal(hits('phone', 'trust', 'keep'), 5); assert.equal(hits('phone', 'trust', 'zero'), 2); assert.equal(hits('phone', 'rule', 'fix'), 4); assert.equal(hits('phone', 'reset', 'keep'), 0); assert.equal(hits('pc', 'trust', 'keep'), 5);
});
test('WRED numbers in the text', () => {
  const a = x => Q.wred(x, 30, 40, 0.1), b = x => Q.wred(x, 20, 40, 0.1);
  assert.deepEqual([15, 30, 35, 40].map(a), [0, 0, 0.05, 1]); near(b(30), 0.05); near(b(35), 0.075); assert.equal(b(40), 1); assert.equal(b(15), 0);
});
test('narration is clean and short', () => {
  for (const m of [...runs, ...trains]) m.notes.forEach((n, i) => { assert.ok(!/undefined|NaN|Infinity/.test(n.text), n.text); assert.ok(n.text.split(/[.?] /).length <= 4, n.text); if (i) assert.ok(n.t > m.notes[i - 1].t, `${m.how || m.act} ${n.t}`); });
  for (const m of paths) m.ev.forEach(e => assert.ok(e.note && !/undefined/.test(e.note)));
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p), some = (m, c) => m.pk.filter(p => p.cls === c).slice(0, 3);
  for (const m of runs) for (const c of ['voice', 'app', 'bulk', 'cam']) some(m, c).forEach(p => put(P.frame(p)));
  const mk = trains.find(m => m.act === 'mark' && m.depth === 3000); mk.pk.slice(0, 5).forEach(p => put(P.train(p)));
  for (const m of paths) m.ev.forEach((e, i) => e.from && put(P.hop(m, i)));
  const all = [...seen.values()]; T.wellFormed(all);
  /* What the page calls 218, 518, 1,518 and 1,500 bytes includes four bytes of FCS. */
  const len = p => p.wire || p.bytes.length, f = c => runs[2].pk.find(p => p.cls === c); for (const c of ['voice', 'app', 'bulk']) assert.equal(len(P.frame(f(c))) + 4, Q.CLS[c].size); assert.equal(len(P.frame(run('fifo', 'cam').pk.find(p => p.cls === 'cam'))) + 4, 1518); assert.equal(len(P.train(mk.pk[0])) + 4, 1500);
  /* The same frame is shown on each link of the path, which Wireshark calls a retransmission. */
  const has = T.has(T.judge(all, { allow: ['retransmission', 'Previous segment'] }));
  for (const d of [46, 26, 30, 0]) has(new RegExp(`Differentiated Services Codepoint: [^\\n]*\\(?\\b${d}\\b`, 'i'));
  has(/\bID: 20\b/); has(/\bID: 40\b/); has(/Priority: [^\n]*\b5\b/i); has(/Priority: [^\n]*\b0\b/i); has(/Total Length: 200\b/i); has(/Total Length: 1500\b/i); has(/Total Length: 500\b/i);
  assert.equal(P.hop(paths[0], 0).bytes[14] >> 5, 5); assert.equal(P.hop(paths[0], 2).bytes[15], 184);
});
