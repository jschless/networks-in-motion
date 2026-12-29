const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/multicast.js'), P = require('../src/js/multicast-packets.js'), T = require('./tshark.js');
const RP = ['R2', 'R3', 'R6'], WHO = ['AB', 'A', 'B', 'none'], MODE = ['switch', 'stay', 'ssm'], FAULT = ['none', 'reach', 'mismatch', 'move', 'pim'], all = [], snoops = [];
for (const rp of RP) for (const who of WHO) for (const mode of MODE) for (const fault of FAULT) all.push(M.tree({ rp, who, mode, fault }));
for (const snoop of ['on', 'flood', 'off']) for (const querier of ['yes', 'no']) for (const other of ['none', 'same', 'mac']) snoops.push(M.snoop({ snoop, querier, other }));
const pick = (rp, who, mode, fault) => M.tree({ rp, who, mode, fault }), kinds = m => m.ev.map(e => (e.kind === 'join' || e.kind === 'prune' ? `${e.kind} ${e.what} ${e.from}>${e.to}` : e.kind));
/* Distances found another way, by trying every route without a repeat. */
const brute = (from, to, cost, seen = [from]) => (from === to ? 0 : Math.min(Infinity, ...M.LINKS.filter(l => l.includes(from)).map(l => (l[0] === from ? l[1] : l[0])).filter(x => !seen.includes(x)).map(x => cost(M.linkId(from, x)) + brute(x, to, cost, [...seen, x]))));

test('group MAC: 23 bits survive, so 32 groups share an address', () => {
  assert.equal(M.groupMac('239.1.1.1'), '01:00:5e:01:01:01'); assert.equal(M.groupMac('238.129.1.1'), '01:00:5e:01:01:01'); assert.equal(M.groupMac('224.0.0.13'), '01:00:5e:00:00:0d'); assert.notEqual(M.groupMac('239.2.1.1'), M.groupMac('239.1.1.1'));
  let n = 0; for (let a = 224; a < 240; a++) for (let b = 0; b < 256; b++) if (M.groupMac(`${a}.${b}.1.1`) === M.groupMac('239.1.1.1')) n++;
  assert.equal(n, 32);
});
test('unicast paths are shortest, and ties go to the higher neighbor address', () => {
  for (const back of [1, 100]) { const cost = id => (id === M.BACKUP ? back : 10); for (const to of M.ROUTERS) { const u = M.unicast(to, cost); for (const r of M.ROUTERS) { assert.equal(u.dist[r], brute(r, to, cost)); if (r !== to) assert.equal(u.dist[r], cost(M.linkId(r, u.next[r])) + u.dist[u.next[r]]); } } }
  assert.equal(M.unicast('R1', id => (id === M.BACKUP ? 100 : 10)).next.R6, 'R5');
});
test('without a fault, every receiver gets exactly one copy of every packet', () => {
  for (const m of all.filter(m => m.o.fault === 'none')) for (const e of m.ev.filter(e => e.kind === 'data')) for (const w of ['A', 'B']) assert.equal(e.data.got[w], m.who.includes(w) ? 1 : 0, JSON.stringify(m.o));
});
test('with any fault there are no loops, no duplicates and no copy for a host that didn’t ask', () => {
  for (const m of all) for (const e of m.ev.filter(e => e.kind === 'data')) {
    const native = e.data.hops.filter(h => !h.reg).map(h => h.from + h.to); assert.equal(new Set(native).size, native.length, 'no link carries a copy twice in one direction');
    for (const w of ['A', 'B']) assert.ok(e.data.got[w] <= (m.who.includes(w) ? 1 : 0), JSON.stringify(m.o));
    e.data.hops.forEach(h => { if (!h.reg && h.from !== 'S' && !(h.to in M.LAST)) assert.ok(m.pim(h.from, h.to), 'multicast never crosses a link without PIM'); assert.ok(h.ttl > 0); });
  }
});
test('forwarding follows the reverse path check', () => {
  for (const m of all) for (const e of m.ev.filter(e => e.kind === 'data')) for (const h of e.data.hops) if (h.end === 'rpf') { const x = e.after[h.to]; assert.ok(!x.sg || x.sg.iif !== h.from); }
    else if (!h.reg && h.from !== 'S' && !(h.to in M.LAST)) { const from = [m.rpfS(h.to), m.isRP(h.to) ? null : m.rpfRP(h.to)]; assert.ok(from.includes(h.from), 'only from the source side or the RP side'); }
});
test('with the switch, and with SSM, every working branch ends on the shortest unicast path', () => {
  for (const m of all.filter(m => m.o.fault === 'none' && m.o.mode !== 'stay')) { const cost = id => (id === M.BACKUP ? 100 : 10); for (const w of m.who) { assert.equal(m.links[w] * 10, brute('R1', M.LAST[w], cost)); assert.equal(m.final.on[w], 'source'); } assert.ok(m.final.hops.every(h => !h.end || h.end === 'host'), 'nothing wasted'); }
});
test('the default story, message by message', () => {
  assert.deepEqual(kinds(pick('R2', 'AB', 'switch', 'none')), ['hello', 'igmp', 'join star R4>R2', 'igmp', 'join star R5>R3', 'join star R3>R2', 'data', 'join sg R2>R1', 'data', 'stop', 'join sg R4>R2', 'join sg R5>R3', 'join sg R3>R1', 'data', 'prune rpt R3>R2', 'data', 'end']);
  assert.deepEqual(kinds(pick('R2', 'B', 'switch', 'none')).slice(-4), ['prune rpt R3>R2', 'prune sg R2>R1', 'data', 'end'], 'the RP leaves when nobody needs it');
  assert.deepEqual(kinds(pick('R2', 'none', 'switch', 'none')), ['hello', 'data', 'stop', 'data', 'end']);
  assert.ok(all.filter(m => m.ssm).every(m => m.ev.every(e => !['stop'].includes(e.kind) && e.what !== 'star' && e.what !== 'rpt' && !e.data?.reg)), 'SSM never uses the RP');
});
test('faults', () => {
  for (const rp of RP) for (const mode of ['switch', 'stay']) { for (const f of ['reach', 'mismatch']) assert.deepEqual(pick(rp, 'AB', mode, f).final.got, { A: 0, B: 0 }); assert.equal(pick(rp, 'AB', mode, 'reach').ev.filter(e => e.kind === 'join').length, 0); }
  for (const f of ['reach', 'mismatch']) assert.ok(pick('R2', 'AB', 'ssm', f).works, 'SSM doesn’t care about the RP');
  assert.deepEqual(pick('R2', 'AB', 'switch', 'move').final.got, { A: 1, B: 0 }); assert.deepEqual(pick('R2', 'AB', 'ssm', 'pim').final.got, { A: 1, B: 0 });
  const hid = pick('R2', 'AB', 'switch', 'pim'); assert.ok(hid.works); assert.equal(hid.final.on.B, 'shared'); assert.equal(hid.links.B, 3); assert.equal(hid.best.B, 2);
  const reg = pick('R3', 'AB', 'switch', 'pim'); assert.ok(reg.works && reg.final.reg, 'the Register never stops');
});
test('the RP can always stop the tunnel when it can join the source', () => {
  for (const m of all.filter(m => !m.ssm && m.o.fault === 'none')) assert.ok(!m.final.reg);
});
test('snooping: who gets what, and when it dies', () => {
  assert.equal(M.LIFE, 260);
  for (const m of snoops) for (let t = 0; t <= m.END; t += 1) for (const w of M.PC) {
    const s = m.state(w, t), after = t >= 8 + M.LIFE;
    if (t < m.start) { assert.equal(s, 'idle'); continue; }
    if (m.o.snoop === 'off') assert.ok(m.gets(t)[w]);
    if (m.o.snoop === 'on' && !m.Q && after && w === 'B') assert.equal(s, 'lost');
    if (m.wants[w] && (m.Q || !m.on || !after)) assert.notEqual(s, 'lost');
    if (w === 'C' && (m.Q || !after) && m.on) assert.equal(s, 'quiet');
    if (m.o.other === 'mac' && w === 'B' && m.gets(t).B && (m.Q || !after || !m.on)) assert.equal(s, 'both');
  }
});
test('narration is clean and short enough', () => {
  for (const t of [...all.flatMap(m => m.ev.map(e => e.note)), ...snoops.flatMap(m => m.notes.map(n => n.text))]) { assert.ok(!/undefined|NaN|null|\[object|\.\.| {2}/.test(t), t); assert.ok(t.split(' ').length < 75, t); }
});
test('packets', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  for (const m of all) for (const e of m.ev) P.step(m, e).forEach(x => put(x.make()));
  for (const m of snoops) { m.log.forEach(e => put(P.lanIgmp(e))); m.streams.forEach(g => put(P.lanData(g, 1))); }
  const list = [...seen.values()]; T.wellFormed(list);
  /* The Register checksum covers its first 8 bytes and nothing else. */
  const W = require('../src/js/wire.js'), reg = list.find(p => p.layers.some(l => l.name.startsWith('PIM') && l.sum === 'Register')), at = reg.layers.find(l => l.name.startsWith('PIM')).fields[0].o;
  assert.equal(W.sum16(reg.bytes.slice(at, at + 8)), 0); assert.notEqual(W.sum16(reg.bytes.slice(at)), 0);
  const text = T.judge(list), has = T.has(text);
  has(/Type: 0 \(Hello\)|= Type: Hello/i); has(/Holdtime[^\n]*105/i); has(/DR Priority[^\n]*1\b/i); has(/Holdtime[^\n]*210/i); has(/Upstream-neighbor: 10\.0\.24\.2/i); has(/239\.1\.1\.1\/32/); has(/10\.255\.0\.2\/32 \(SWR\)/); has(/10\.0\.1\.10\/32 \(S\)/); has(/10\.0\.1\.10\/32 \(SR\)/);
  has(/Register-Stop/i); has(/router alert/i); has(/membership report[^\n]*0x16/i); has(/membership query[^\n]*0x11/i); has(/membership report[^\n]*0x22/i); has(/Multicast Address: 232\.1\.1\.1/i); has(/Source Address: 10\.0\.1\.10/i); has(/Max Resp Time: 10(\.0)? sec/i); has(/01:00:5e:01:01:01/); has(/Destination Address: 238\.129\.1\.1/);
});
