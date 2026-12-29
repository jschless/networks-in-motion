const test = require('node:test'), assert = require('node:assert'), T = require('./tshark.js');
const M = require('../src/js/intervlan.js'), P = require('../src/js/intervlan-packets.js');
const WAYS = Object.keys(M.WAYS), runs = WAYS.flatMap(way => [false, true].map(learned => ({ way, learned, ...M.ping(way, { learned }) })));
const wire = r => r.steps.filter(s => !s.end), pings = (r, k) => wire(r).filter(s => s.frame.kind === k);
test('the frame path is continuous, and each packet arrives', () => {
  for (const r of runs) for (const [k, a, b] of [['ping', 'A', 'B'], ['pong', 'B', 'A']]) { const p = pings(r, k); assert.equal(p[0].from, a); assert.equal(p.at(-1).to, b); p.slice(1).forEach((s, i) => assert.equal(s.from, p[i].to)); }
});
test('routing lowers the TTL by one and rewrites both MACs, switching changes neither, and the IP addresses never change', () => {
  for (const r of runs) for (const k of ['ping', 'pong']) { const p = pings(r, k);
    p.forEach((s, i) => { assert.equal(s.frame.src, p[0].frame.src); assert.equal(s.frame.dst, p[0].frame.dst); if (!i) return; const a = p[i - 1].frame, b = s.frame;
      if (s.from === r.gw) { assert.equal(b.ttl, a.ttl - 1); assert.notEqual(b.smac, a.smac); assert.notEqual(b.dmac, a.dmac); assert.notEqual(a.vlan, b.vlan); } else assert.deepEqual([b.ttl, b.smac, b.dmac, b.vlan], [a.ttl, a.smac, a.dmac, a.vlan]); });
    assert.equal(p.filter(s => s.from === r.gw).length, 1); }
});
test('a host sends to its own gateway’s MAC, and the gateway sends from the MAC of the outgoing VLAN', () => {
  for (const r of runs) for (const s of wire(r)) { const f = s.frame, W = M.WAYS[r.way]; if (f.kind === 'request') continue; if (M.HOST[s.from]) assert.equal(f.dmac, W[f.vlan].mac); if (s.from === r.gw) assert.equal(f.smac, W[f.vlan].mac); }
});
test('tags appear on the trunk only, and match the VLAN', () => { for (const r of runs) for (const s of wire(r)) assert.equal(s.tag, r.way === 'stick' && [s.from, s.to].includes('R1') ? s.frame.vlan : null); });
test('the one trunk carries each packet twice, the legs carry it once each, and an SVI needs no trip', () => {
  const seen = w => pings(runs.find(r => r.way === w), 'ping').filter(s => [s.from, s.to].includes('R1')).map(s => s.frame.vlan);
  assert.deepEqual(seen('stick'), [10, 20]); assert.deepEqual(seen('legs'), [10, 20]); assert.deepEqual(seen('svi'), []);
  assert.equal(M.crossings(runs.find(r => r.way === 'stick').steps, 'R1'), 4); assert.equal(M.crossings(runs.find(r => r.way === 'svi').steps, 'D1'), 0);
  assert.equal(M.WAYS.stick[10].mac, M.WAYS.stick[20].mac); assert.equal(M.WAYS.stick[10].port, M.WAYS.stick[20].port);
});
test('ARP: only when needed, and B never asks for a gateway it has just heard from', () => {
  for (const r of runs) { assert.equal(wire(r).filter(s => s.frame.kind === 'request' && M.HOST[s.from]).length, r.learned ? 0 : 1); assert.ok(!wire(r).some(s => s.frame.kind === 'request' && s.from === 'B')); const e = r.steps.at(-1); assert.equal(Object.keys(e.arp).length, 4); assert.equal(Object.keys(e.mac).length, r.way === 'svi' ? 2 : 4); }
});

test('layer 2 design: D1 is root and one uplink of each access switch blocks', () => { const t = M.tree(null); assert.equal(t.root, 'D1'); assert.deepEqual(t.blocked, [['A1', 'D2'], ['A2', 'D2']]); });
const FAILS = [...M.LINKS.map(l => l.id), 'D1', 'D2'];
test('the tree is loop-free and connected after every failure', () => {
  for (const f of [null, ...FAILS]) { const t = M.tree(f), up = Object.keys(t.roles), links = M.LINKS.filter(l => l.a !== 'C1' && !M.hits(f, l.a, l.b)); assert.equal(links.length - t.blocked.length, up.length - 1);
    links.forEach(l => assert.equal([t.roles[l.a][l.b], t.roles[l.b][l.a]].filter(x => x === 'designated').length, 1)); }
});
test('every single failure ends with both directions working and no lost flow', () => {
  for (const d of ['l2', 'l3']) for (const f of FAILS) { const e = M.fail(d, f).at(-1); for (const u of [...e.up, ...e.down]) { assert.equal(u.lost, -1, d + f); assert.ok(u.path.length <= 4); u.path.slice(1).forEach((b, i) => assert.ok(!M.hits(f, u.path[i], b))); } }
});
test('who repairs what', () => {
  const tags = (d, f) => M.fail(d, f).map(s => s.tag).slice(2, -1).join();
  assert.equal(tags('l2', 'A1-D1'), 'STP'); assert.equal(tags('l2', 'D1'), 'STP,OSPF,HSRP'); assert.equal(tags('l2', 'C1-D1'), 'OSPF'); assert.equal(tags('l2', 'D1-D2'), 'STP');
  assert.equal(tags('l3', 'A1-D1'), 'local,OSPF'); assert.equal(tags('l3', 'D1'), 'local');
  assert.equal(M.fail('l2', 'A1-D1').at(-1).active, 'D1'); assert.deepEqual(M.fail('l2', 'A1-D1').at(-1).up[0].path, ['A1', 'D2', 'D1', 'C1']); assert.equal(M.fail('l2', 'D1').at(-1).active, 'D2');
  const lost = (d, f) => M.fail(d, f)[1].up.filter(u => u.lost >= 0).length; assert.equal(lost('l2', 'A1-D1'), 2); assert.equal(lost('l3', 'A1-D1'), 1); assert.equal(lost('l2', 'A1-D2'), 0);
});
test('after convergence each step agrees with a fresh calculation', () => { for (const f of FAILS) { const e = M.fail('l2', f).at(-1); assert.deepEqual(e.t.blocked, M.tree(f).blocked); } });
test('SVI autostate: all five conditions, and the state each failure shows', () => {
  const K = ['exists', 'admin', 'link', 'carries', 'stp'];
  for (let i = 0; i < 32; i++) { const o = Object.fromEntries(K.map((k, j) => [k, !!((i >> j) & 1)])); assert.equal(M.svi(o).up, i === 31); assert.equal(M.svi(o).protocol, i === 31 ? 'up' : 'down'); }
  assert.equal(M.svi({ admin: false }).status, 'administratively down'); assert.equal(M.svi({ exists: false }).status, 'down'); for (const k of ['link', 'carries', 'stp']) assert.equal(M.svi({ [k]: false }).status, 'up');
});

const all = runs.flatMap(r => wire(r).map(P.hop));
test('packets: every byte explained', () => T.wellFormed(all));
test('packets: Wireshark agrees', { skip: T.missing && 'tshark not installed' }, () => {
  /* Each design is its own network. In one capture, Wireshark would rightly report one gateway address with two MACs. */
  const text = WAYS.map(w => T.judge(runs.filter(r => r.way === w).flatMap(r => wire(r).map(P.hop)))).join('\n'); for (const w of ['ID: 10', 'ID: 20', 'Time to Live: 63', 'Time to Live: 64', 'Sender IP address: 10.0.20.1', 'Target IP address: 10.0.10.1', 'Dst: 02:00:00:00:d1:10']) assert.ok(text.includes(w), w);
  console.log(all.length, 'packets');
});
