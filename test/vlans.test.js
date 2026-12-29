const test = require('node:test'), assert = require('node:assert'), T = require('./tshark.js'), V = require('../src/js/vlans.js');
const runs = [];
for (const S1 of [10, 20, 999]) for (const S2 of [10, 20, 999]) for (const tagNative of [false, true]) for (const send of ['normal', 'double']) runs.push(V.native({ natives: { S1, S2 }, tagNative, send }));
const by = (S1, S2, tagNative, send) => runs.find(r => r.natives.S1 === S1 && r.natives.S2 === S2 && r.tagNative === tagNative && r.send === send);
const hops = r => r.steps.flatMap(s => s.hops), trunk = r => hops(r).filter(h => h.from[0] === 'S' && h.to[0] === 'S');

test('a double tag hops only when the attacker’s VLAN is untagged on the first switch', () => {
  for (const r of runs.filter(r => r.send === 'double')) {
    const { S1, S2 } = r.natives;
    assert.equal(r.hopped, S1 === 10 && !r.tagNative, JSON.stringify(r.natives));
    /* The only way back is a mismatch that joins the two VLANs. */
    assert.equal(r.back, r.hopped && S2 === 20);
    assert.deepEqual(trunk(r)[0].tags, r.hopped ? [20] : [10, 20]);
    assert.equal(hops(r).some(h => h.to === 'D' && h.frame.kind === 'attack'), r.hopped);
    if (!r.hopped) assert.deepEqual(hops(r).find(h => h.to === 'B').tags, [20], 'the inner tag survives as payload');
  }
});
test('VLAN 10 works when both ends treat it the same way, and leaks into the far native VLAN when they don’t', () => {
  for (const r of runs.filter(r => r.send === 'normal')) {
    const { S1, S2 } = r.natives;
    assert.equal(r.ok, r.tagNative || (S1 === 10) === (S2 === 10), JSON.stringify(r.natives));
    for (const h of trunk(r)) assert.deepEqual(h.tags, r.natives[h.from] === 10 && !r.tagNative ? [] : [10]);
  }
  assert.ok(hops(by(10, 20, false, 'normal')).some(h => h.to === 'D'), 'the request reaches D in VLAN 20');
  assert.ok(hops(by(20, 10, false, 'normal')).some(h => h.to === 'C' && h.frame.kind === 'reply'), 'the reply reaches C');
  assert.equal(by(10, 999, false, 'normal').steps.at(-2).did.S2, 'drops');
});
test('hosts get no tag, the unused VLAN reaches nobody, and MAC entries name the VLAN the switch chose', () => {
  for (const r of runs) {
    for (const h of hops(r)) if (V.HOSTS[h.to] && h.frame.kind !== 'attack') assert.deepEqual(h.tags, []);
    for (const s of r.steps) for (const sw of ['S1', 'S2']) for (const e of Object.values(s.tables[sw])) assert.ok(V.ALLOWED.includes(e.vlan));
    assert.ok(r.steps.every(s => s.note && s.trail.length));
  }
  assert.deepEqual(Object.values(by(10, 10, false, 'double').steps.at(-1).tables.S2).filter(e => e.who === 'A').map(e => [e.vlan, e.port]), [[20, 'Gi0/24']]);
});
const all = runs.flatMap(r => hops(r).map(h => V.packet(h)));
test('every byte is explained once', () => T.wellFormed(all));
test('Wireshark reads the tags the figure shows', { skip: T.missing && 'tshark not installed' }, () => {
  const parts = T.judge(all).split(/^Frame \d+/m).slice(1), sent = runs.flatMap(hops);
  assert.equal(parts.length, sent.length);
  parts.forEach((t, i) => assert.deepEqual([...t.matchAll(/^802\.1Q Virtual LAN, PRI: 0, DEI: 0, ID: (\d+)/gm)].map(m => +m[1]), sent[i].tags));
  sent.forEach((h, i) => { const p = parts[i]; assert.ok(all[i].bytes.length >= 60); if (h.frame.kind === 'attack') assert.match(p, /Src: 10\.0\.20\.66, Dst: 10\.0\.20\.4/); else assert.match(p, h.frame.kind === 'reply' ? /Opcode: reply/ : /Opcode: request/); });
  console.log(all.length, 'frames,', sent.filter(h => h.tags.length === 2).length, 'with two tags');
});
