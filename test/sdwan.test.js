const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs');
const S = require('../src/js/sdwan.js'), P = require('../src/js/sdwan-packets.js'), T = require('./tshark.js');
const FAULTS = ['none', 'udp', 'org', 'clock', 'list'], POL = ['mesh', 'hub'], COL = ['open', 'restrict'], FAIL = ['none', 'mpls', 'split', 'ctl'];
const overlays = POL.flatMap(policy => COL.flatMap(color => FAIL.map(fail => S.overlay({ policy, color, fail }))));
const SLA = ['dead', 'loss', 'slow', 'blip', 'both'].flatMap(fault => Object.keys(S.TIMERS).flatMap(timers => ['any', 'backup', 'strict'].map(miss => ({ o: { fault, timers, miss }, m: S.aware({ fault, timers, miss }) }))));

test('joining: every fault stops at its own check, and only a clean run reaches OMP', () => {
  assert.deepEqual(S.PORTS, [12346, 12366, 12386, 12406, 12426]);
  const end = f => S.join(f).ev.at(-1);
  assert.deepEqual(end('none').conn, { VAL: '', MGR: 'up', CTL: 'up' }); assert.equal(end('none').omp, 'yes');
  for (const [f, error, side] of [['udp', 'DCONFAIL', 'local'], ['org', 'CTORGNMMIS', 'local'], ['clock', 'CRTVERFL', 'local'], ['list', 'BIDNTVRFD', 'remote']]) { const e = end(f); assert.equal(e.error, error); assert.equal(e.side, side); assert.equal(e.omp, 'no'); assert.equal(e.conn.CTL, ''); }
  assert.ok(S.join('udp').ev.every(e => e.drop));
});
test('the overlay: routes need a tunnel, and only equal colors connect here', () => {
  for (const m of overlays) for (const e of m.ev) {
    e.tun.filter(t => t.up).forEach(t => assert.equal(t.local, t.remote));
    assert.equal(e.tun.length, m.color === 'open' ? 4 : 2);
    e.omp.forEach(o => assert.equal(o.ok, e.tun.some(t => t.up && t.remote === o.color)));
    if (m.hub) e.omp.forEach(o => assert.equal(o.peer, 'HUB'));
    if (e.data && !e.data.lost) assert.equal(e.data.path.at(-1), 'B');
  }
});
test('failures: who loses traffic', () => {
  const last = (policy, fail) => S.overlay({ policy, fail }).ev.at(-1).data;
  assert.deepEqual(last('mesh', 'mpls').path, ['A', 'E1', 'INET', 'E2', 'B']);
  assert.deepEqual(last('hub', 'mpls').path, ['A', 'E1', 'MPLS', 'HUB', 'INET', 'E2', 'B']);
  assert.ok(last('mesh', 'split').lost); assert.deepEqual(last('hub', 'split').path, ['A', 'E1', 'INET', 'HUB', 'MPLS', 'E2', 'B']);
  for (const p of POL) { const m = S.overlay({ policy: p, fail: 'ctl' }), dead = m.ev.filter(e => e.ctl !== 'up' && e.data); assert.ok(dead.slice(0, -1).every(e => !e.data.lost), 'traffic outlives the Controller'); assert.ok(dead.at(-1).data.lost); assert.equal(m.ev.at(-1).omp.length, 0); }
});
test('SLA: when voice leaves and when it returns', () => {
  const t = (fault, timers) => { const m = S.aware({ fault, timers }); return [m.move, m.back]; };
  assert.deepEqual(t('loss', '600x6'), [1200, 4200]); assert.deepEqual(t('loss', '120x5'), [240, 720]); assert.deepEqual(t('slow', '600x6'), [3000, 4200]); assert.deepEqual(t('slow', '120x5'), [480, 720]);
  for (const k in S.TIMERS) assert.equal(S.aware({ fault: 'dead', timers: k }).move, 7);
  assert.equal(t('blip', '600x6')[0], null); assert.equal(t('blip', '120x5')[0], null); assert.deepEqual(t('blip', '10x6'), [10, 70]);
  const bad = (c, n) => (n % 20 === 0 ? 'lost' : null), one = S.measure('mpls', 1, [600, 6], bad); assert.equal(one.lost, 30); assert.equal(one.sent, 3600); assert.equal(one.loss.toFixed(2), '0.83'); assert.equal(S.measure('mpls', 2, [600, 6], bad).loss.toFixed(2), '1.67');
  const end = miss => S.aware({ fault: 'both', miss }).ev.find(e => e.poll === 2).voice; assert.equal(end('any'), 'any'); assert.equal(end('backup'), 'inet'); assert.equal(end('strict'), 'drop');
  for (const { m } of SLA) for (let i = 1; i < m.ev.length; i++) assert.ok(m.ev[i].t >= m.ev[i - 1].t);
});
test('narration is clean and short, and the page agrees with the model', () => {
  const notes = [...FAULTS.flatMap(f => S.join(f).ev), ...overlays.flatMap(m => m.ev), ...SLA.flatMap(x => x.m.ev)].map(e => e.note);
  notes.forEach(n => { assert.ok(n && !/undefined|NaN|—|!/.test(n), n); assert.ok(n.split(/[.?] /).length <= 5, n); });
  const page = fs.readFileSync(__dirname + '/../src/pages/sdwan.html', 'utf8'); for (const x of ['20 minutes', 'stays for 50', '4 and 8 minutes', '1.67%', '0.83%', '30 of 3,600']) assert.ok(page.includes(x), x);
});
const list = () => {
  const out = [P.server(), P.hello(12346, true)];
  for (const f of FAULTS) for (const e of S.join(f).ev) if (e.pkt) { const [k, ...a] = e.pkt; if (k === 'hello') out.push(P.hello(a[0])); if (k === 'sealed') out.push(P.sealed(...a)); }
  out.push(P.sealed('CTL', 'E1', 13, 420, 'OMP'), P.sealed('E2', 'CTL', 11, 360, 'OMP'));
  for (const kind of ['ping', 'voice']) { out.push(P.lan(kind, 'A', 'E1', 6, 64), P.lan(kind, 'E2', 'B', 6, 62)); for (const c of S.COLORS) for (const [x, y, h] of [['E1', 'E2', 0], ['E1', 'HUB', 0], ['HUB', 'E2', 1]]) out.push(P.data(kind, x, y, c, 6, h, false)); }
  for (const c of S.COLORS) out.push(P.bfd('E1', 'E2', c, 40), P.bfd('HUB', 'E1', c, 41));
  return out;
};
test('sealed and opened tunnel packets have the same size, label and outer mark', () => {
  const opened = [];
  for (const kind of ['ping', 'voice']) for (const c of S.COLORS) for (const [x, y, h] of [['E1', 'E2', 0], ['E1', 'HUB', 0], ['HUB', 'E2', 1]]) { const a = P.data(kind, x, y, c, 9, h, false), b = P.data(kind, x, y, c, 9, h, true); assert.equal(a.bytes.length, b.bytes.length); opened.push(b); }
  T.wellFormed(opened);
  const p = P.data('voice', 'E1', 'E2', 'mpls', 9, 0, true); assert.equal(p.bytes[15], 0xb8); assert.equal(p.bytes[15 + 20 + 8 + 16 + 4], 0xb8, 'the inner DSCP');
  assert.equal((p.bytes[58] << 12) | (p.bytes[59] << 4) | (p.bytes[60] >> 4), P.LABEL.E2); assert.equal(p.bytes.at(-17), 137);
  assert.equal(P.bfd('E1', 'E2', 'mpls', 1).bytes[15], 0xc0);
});
test('packets', { skip: T.missing }, () => {
  const all = [...new Map(list().map(p => [p.bytes.join(), p])).values()]; T.wellFormed(all);
  const text = T.judge(all), has = T.has(text);
  has(/Handshake Type: Client Hello|Handshake Type: 1\b/i); has(/Handshake Type: Server Hello|Handshake Type: 2\b/i); has(/0xc030/i); has(/12426/); has(/20346/); has(/203\.0\.113\.10/); has(/Epoch: 1\b/i); has(/10\.90\.2\.2/); has(/EF PHB|DSCP: EF|DSCP: 46/i);
});
