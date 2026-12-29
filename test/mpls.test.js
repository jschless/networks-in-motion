const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/mpls.js'), P = require('../src/js/mpls-packets.js'), T = require('./tshark.js');
const pick = (o, i = 0) => { const k = Object.keys(o); return i === k.length ? [{}] : o[k[i]].flatMap(v => pick(o, i + 1).map(r => ({ [k[i]]: v, ...r }))); };
const trips = pick({ send: ['ping', 'big', 'trace'], last: ['imp', 'exp'], ttl: ['copy', 'hide'], mtu: ['1500', '1512'] }), recs = pick({ fault: ['none', 'off', 'pw'], sync: ['off', 'on'], detour: ['up', 'down'] });
const labels = h => h.map(x => x.pkt.labels[0]?.label ?? 'ip'), trip = o => M.trip({ send: 'ping', last: 'imp', ttl: 'copy', mtu: '1500', ...o });

test('push, swap, pop one hop early, and explicit null', () => {
  const fwd = (o, back) => labels(M.forward(M.full(o), M.ping(1, 84, back), back ? 'B' : 'A').hops);
  assert.deepEqual(fwd({}), ['ip', 204, 304, 'ip', 'ip']); assert.deepEqual(fwd({}, true), ['ip', 301, 201, 'ip', 'ip']); assert.deepEqual(fwd({ exp: true }), ['ip', 204, 304, 0, 'ip']);
});
test('TTL falls by one per router when it is copied, and hides the core when it isn’t', () => {
  const last = o => { const h = M.forward(M.full(o), M.ping(1), 'A').hops; return h[h.length - 1].pkt.ttl; };
  for (const exp of [false, true]) { assert.equal(last({ exp }), 60); assert.equal(last({ exp, prop: false }), 62); }
  assert.deepEqual(trip({ send: 'trace' }).rows.map(r => [r.who, r.label, r.links]), [['PE1', null, 2], ['P1', 204, 8], ['P2', 304, 8], ['PE2', null, 8], ['B', null, 10]]);
  assert.deepEqual(trip({ send: 'trace', ttl: 'hide' }).rows.map(r => r.who), ['PE1', 'PE2', 'B']);
  assert.equal(trip({ send: 'trace', last: 'exp' }).rows[3].label, 0);
});
test('a core router’s error goes to the far PE first', () => { const s = trip({ send: 'trace' }).steps[3].hops; assert.deepEqual(s.map(h => h.to), ['P2', 'PE2', 'P2', 'P1', 'PE1', 'A']); });
test('a label makes a full packet too big', () => {
  const f = M.forward(M.full(), M.ping(1, 1500), 'A'); assert.equal(f.end, 'toobig'); assert.equal(f.fits, 1496);
  assert.equal(M.forward(M.full(), M.ping(1, 1496), 'A').end, 'delivered'); assert.equal(M.forward(M.full({ mtu: 1512 }), M.ping(1, 1500), 'A').end, 'delivered');
});
test('the core has no customer routes', () => { for (const r of ['P1', 'P2', 'P3']) assert.equal(M.lookup(r, M.HOST.B), null); });

const fate = (o, i) => { const m = M.recover(o), s = m.steps[i < 0 ? m.steps.length + i : i]; return [s.out.end, s.back.end, s.lo.end].map(x => (x === 'delivered' ? 1 : 0)).join(''); };
test('OSPF ahead of LDP loses customer traffic, but not the ping between loopbacks', () => {
  assert.equal(fate({ fault: 'none', sync: 'off', detour: 'up' }, 0), '111');
  for (const i of [1, 2, 3, 4]) assert.equal(fate({ fault: 'none', sync: 'off', detour: 'up' }, i), '001');
  assert.equal(fate({ fault: 'none', sync: 'off', detour: 'up' }, 5), '101'); assert.equal(fate({ fault: 'none', sync: 'off', detour: 'up' }, -1), '111');
  for (const fault of ['off', 'pw']) { assert.equal(fate({ fault, sync: 'off', detour: 'up' }, -1), '001'); assert.equal(fate({ fault, sync: 'on', detour: 'up' }, -1), '111'); assert.equal(fate({ fault, sync: 'on', detour: 'down' }, -1), '001'); }
  const s = M.recover({ fault: 'none', sync: 'off', detour: 'up' }).steps[1]; assert.equal(s.out.at, 'P2'); assert.equal(s.back.at, 'P1');
});
test('synchronization with a detour never loses a packet', () => { for (const fault of ['none', 'off', 'pw']) for (const x of M.recover({ fault, sync: 'on', detour: 'up' }).steps) assert.ok(x.out.end === 'delivered' && x.back.end === 'delivered'); });
test('P2 opens the session because its address is higher', () => { const s = M.recover({ fault: 'none', sync: 'on', detour: 'up' }).steps[3]; assert.deepEqual(s.msgs.map(m => m.type + m.from), ['synP2', 'synackP1', 'ackP2']); assert.deepEqual(s.msgs[0].hops.map(h => h.to), ['P3', 'P1']); });
test('narration is complete', () => { for (const t of [...trips.map(M.trip), ...recs.map(M.recover)]) for (const s of t.steps) assert.ok(s.note && !/undefined|NaN|null/.test(s.note.replace(/(im|ex)plicit null/g, '')), s.note); });

const conv = o => { const all = M.recover(o).steps.flatMap(s => s.msgs); return all.map((m, i) => P.ldp(m, all.slice(0, i).filter(x => !x.lost))); };
test('packets', { skip: T.missing }, () => {
  /* Judge each group alone, because the same sequence numbers return in every scenario. */
  const seen = new Set(), data = [...trips.flatMap(s => M.trip(s).steps.flatMap(x => x.hops)), ...recs.flatMap(s => M.recover(s).steps.flatMap(x => x.out.hops))].map(P.hop).filter(p => { const k = p.bytes.join(); return !seen.has(k) && seen.add(k); });
  T.wellFormed(data); const flat = T.judge(data);
  /* A SYN that is sent again has the same bytes, so one is enough. */
  const once = l => l.filter((p, i) => l.findIndex(q => q.bytes.join() === p.bytes.join()) === i), talks = recs.map(o => once(conv(o))); let text = ''; for (const c of talks) { T.wellFormed(c); if (c.length) text += T.judge(c); }
  const a = T.has(flat), b = T.has(text);
  for (const r of [/MPLS Label: 204\b|Label: 204\b/i, /Label: 304\b/i, /Label: 0\b/i, /Bottom of label stack: (1|true)/i, /Time-to-live exceeded/i, /MTU of next hop: 1496/i, /Port unreachable/i, /Total Length: 1500\b/i, /Total Length: 1496\b/i, /Label: 204, /i]) a(r);
  for (const r of [/Transport Address: 10\.255\.0\.3/i, /Hold Time: 15\b/i, /KeepAlive Time: 180\b/i, /LSR ID: 10\.255\.0\.2/i, /Generic Label: (0x0*130\b|304\b)/i, /Generic Label: (0x0*3\b|3\b)/i, /10\.255\.0\.4/, /Address 1: 10\.255\.0\.3|10\.0\.23\.3/i, /Label Mapping Message/i]) b(r);
  assert.doesNotMatch(text, /retransmission|out-of-order|previous segment/i);
});
