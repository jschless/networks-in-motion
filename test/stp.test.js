const test = require('node:test'), assert = require('node:assert');
const S = require('../src/js/stp.js'), P = require('../src/js/stp-packets.js'), X = require('../src/js/switching.js'), T = require('./tshark.js');
const sets = [S.PRI, { S1: 32768, S2: 32768, S3: 32768, S4: 32768 }, { S1: 8192, S2: 4096, S3: 32768, S4: 32768 }, { S1: 32768, S2: 8192, S3: 4096, S4: 32768 }, { S1: 8192, S2: 32768, S3: 32768, S4: 4096 }];
const runs = pri => ['rstp', 'stp'].flatMap(m => ['cut', 'restore'].flatMap(e => S.LINKS.map(l => S.run(m, e, l.id, pri))));
/* Links that carry frames, and whether they close a loop. */
const loop = nodes => { const up = S.LINKS.filter(l => nodes[l.a].ports[l.b].state === 'forwarding' && nodes[l.b].ports[l.a].state === 'forwarding'), set = Object.fromEntries(S.SW.map(s => [s, s])), top = s => (set[s] === s ? s : top(set[s])); return up.some(l => { const a = top(l.a), b = top(l.b); set[a] = b; return a === b; }); };
const tag = r => `${r.mode} ${r.event} ${r.id}`;

test('the settled tree agrees with the election model', () => {
  for (const pri of sets) for (const l of [null, ...S.LINKS]) {
    const x = X.stp(pri, l?.id), bid = Object.fromEntries(S.SW.map(s => [s, [pri[s] + 1, S.MACS[s]]])), t = S.settle(S.SW, S.LINKS.filter(k => k !== l), bid, S.portNo);
    assert.equal(t.root, x.root); for (const s of S.SW) { assert.equal(t.nodes[s].cost, x.view[s].cost); for (const n in x.roles[s]) assert.equal(t.nodes[s].ports[n].role, x.roles[s][n]); }
  }
});
test('every cut and repair ends in the right tree, and no moment has a loop', () => {
  for (const pri of sets) for (const r of runs(pri)) {
    const end = r.steps.at(-1).nodes;
    for (const s of S.SW) { assert.equal(end[s].root, r.after.root, tag(r)); assert.equal(end[s].cost, r.after.nodes[s].cost, tag(r));
      for (const t in r.after.nodes[s].ports) { const p = end[s].ports[t], want = r.after.nodes[s].ports[t].role; assert.equal(p.role, want, `${tag(r)} ${s}-${t}`); assert.equal(p.state, want === 'alternate' ? (r.mode === 'rstp' ? 'discarding' : 'blocking') : 'forwarding', `${tag(r)} ${s}-${t}`); } }
    r.steps.forEach(x => assert.ok(!loop(x.nodes), `${tag(r)} at ${x.t}`));
  }
});
test('802.1D times: 30 s when the switch sees its own link fail, 49 s when it doesn’t, 28 s on repair', () => {
  const out = (m, e, l) => S.run(m, e, l).outage;
  assert.deepEqual(out('stp', 'cut', 'S1-S3'), [[0, 30]]); assert.deepEqual(out('stp', 'cut', 'S1-S2'), [[0, 49]]); assert.deepEqual(out('stp', 'restore', 'S1-S3'), [[2, 30]]);
  for (const l of ['S1-S4', 'S2-S3', 'S2-S4']) assert.deepEqual(out('stp', 'cut', l), []);
});
test('RSTP: the alternate port takes over with no message, and losing it changes nothing', () => {
  const r = S.run('rstp', 'cut', 'S1-S3'), at0 = r.steps.find(s => s.t === 0);
  assert.equal(at0.nodes.S3.ports.S2.role, 'root'); assert.equal(at0.nodes.S3.ports.S2.state, 'forwarding'); assert.ok(at0.msgs.every(m => m.tc && m.role === 'root'));
  assert.ok(S.run('rstp', 'cut', 'S2-S3').steps.every(s => !s.msgs.some(m => m.tc)));
  assert.ok(S.run('stp', 'cut', 'S2-S3').steps.some(s => s.msgs.some(m => m.type === 'tcn')), '802.1D reports it, because S2 lost a forwarding port');
  /* The indirect failure needs one proposal and agreement. */
  const k = S.run('rstp', 'cut', 'S1-S2').steps; assert.ok(k.some(s => s.msgs.some(m => m.from === 'S3' && m.to === 'S2' && m.proposal))); assert.ok(k.some(s => s.msgs.some(m => m.from === 'S2' && m.to === 'S3' && m.agreement)));
});
test('topology change: RSTP floods it everywhere, 802.1D takes a TCN to the root and shortens aging', () => {
  for (const l of ['S1-S2', 'S1-S3', 'S1-S4']) {
    const f = new Set(S.run('rstp', 'cut', l).steps.flatMap(s => s.facts.filter(x => ['tc', 'flush'].includes(x.kind)).map(x => x.sw))); assert.equal(f.size, 4, l);
    const c = S.run('stp', 'cut', l), tcn = c.steps.flatMap(s => s.msgs.filter(m => m.type === 'tcn')); assert.ok(tcn.some(m => m.to === 'S1')); c.steps.forEach(s => s.msgs.filter(m => m.type === 'tcn').forEach(m => assert.equal(s.nodes[m.from].rp, m.to)));
    S.SW.forEach(s => assert.equal(c.steps.at(-1).nodes[s].aging, 15, l + s));
  }
});
test('protection: what each guard does to each event', () => {
  const want = { rogue: { none: 'moved', root: 'safe', bpdu: 'safe', loop: 'moved', filter: 'blind' }, silent: { none: 'storm', root: 'storm', bpdu: 'storm', loop: 'safe', filter: 'storm' }, loop: { none: 'healed', root: 'healed', bpdu: 'safe', loop: 'healed', filter: 'storm' } };
  for (const e in want) for (const g in want[e]) { const r = S.guard(e, g), storms = r.steps.filter(s => s.kind === 'storm'); assert.equal(r.outcome, want[e][g], e + g);
    const last = r.steps.filter(s => ['storm', 'data', 'trip'].includes(s.kind)).at(-1); assert.equal(last.kind === 'storm', want[e][g] === 'storm', e + g);
    assert.equal(r.steps.at(-1).now.root, want[e][g] === 'moved' ? 'X' : 'S1'); assert.ok(e !== 'rogue' || !storms.length); }
  const m = S.guard('rogue', 'none').steps, t = m.find(s => s.trip).trip; assert.deepEqual(t.map(h => h.to), ['S3', 'S2'], 'core traffic goes through the access switch'); assert.equal(m.at(-1).now.ports.S2.S1.role, 'alternate');
  assert.deepEqual(S.guard('rogue', 'root').steps.find(s => s.trip).trip.map(h => h.to), ['S2']);
});
test('every BPDU is one Wireshark accepts', { skip: T.missing }, () => {
  const seen = new Map(), put = p => seen.set(p.bytes.join(), p);
  runs(S.PRI).forEach(r => r.steps.forEach(s => s.msgs.forEach(m => put(P.bpdu(m)))));
  for (const e of ['rogue', 'silent', 'loop']) for (const g of ['none', 'root', 'bpdu', 'loop', 'filter']) S.guard(e, g).steps.forEach(s => s.msgs.forEach(m => put(P.bpdu(m))));
  X.stp({ S1: 32768, S2: 32768, S3: 32768, S4: 32768 }).rounds.forEach(r => r.msgs.forEach(m => [true, false].forEach(k => put(P.election(m, k)))));
  put(P.arp()); const all = [...seen.values()]; T.wellFormed(all); const text = T.judge(all); console.log(all.length, 'frames');
  for (const s of ['BPDU Type: Topology Change Notification (0x80)', 'BPDU Type: Configuration (0x00)', 'BPDU Type: Rapid/Multiple Spanning Tree (0x02)', 'Port Role: Root (2)', 'Port Role: Designated (3)', 'Port Role: Alternate or Backup (1)', 'Topology Change Acknowledgment: Yes', 'Agreement: Yes', 'Proposal: Yes', 'Root Bridge Priority: 4096', 'Root Bridge System ID Extension: 1', 'Message Age: 1', 'Max Age: 20', 'Forward Delay: 15']) assert.ok(text.includes(s), s);
});
