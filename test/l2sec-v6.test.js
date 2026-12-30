const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/l2sec-v6.js'), P = require('../src/js/l2sec-v6-packets.js'), T = require('./tshark.js');
const all = []; for (const net of ['v6', 'v4', 'uplink']) for (const event of ['none', 'ra', 'dhcp', 'na', 'ip']) for (let b = 0; b < 16; b++) { const o = { net, event, ra: !!(b & 1), dhcp: !!(b & 2), nd: !!(b & 4), src: !!(b & 8) }; if (net === 'v4' && M.NEEDS6.includes(event) || net === 'uplink' && !o.ra && !o.dhcp) continue; all.push(M.first(o)); }
const run = (event, on = [], net = 'v6') => all.find(m => m.o.event === event && m.o.net === net && M.CHECKS.every(c => m.o[c] === on.includes(c))), total = m => M.CHECKS.reduce((s, c) => s + m.end.drops[c], 0), CURE = { ra: 'ra', dhcp: 'dhcp', na: 'nd', ip: 'src' };
test('each check stops one thing and nothing else', () => {
  for (const m of all.filter(x => x.o.net === 'v6')) {
    const cure = CURE[m.o.event], stopped = m.steps.some(s => s.kind === 'rogue' && s.dropAt); assert.equal(stopped, !!cure && m.o[cure], JSON.stringify(m.o)); assert.equal(total(m), stopped ? 1 : 0, 'honest traffic is never dropped');
    if (stopped) assert.equal(m.steps.find(s => s.by).by, cure);
    assert.equal(m.end.A.state, stopped || ['none', 'ip'].includes(m.o.event) ? 'online' : m.o.event === 'dhcp' ? 'DNS from X' : 'via X');
    const told = m.steps.find(s => s.verdicts); if (told) assert.deepEqual(told.verdicts.filter(v => v.sees).map(v => v.c), [cure]);
  }
});
test('a network without IPv6 still needs the guards', () => {
  const m = run('ra', [], 'v4'); assert.equal(m.end.A.gwBy, 'X'); assert.ok(m.end.A.ips.every(i => i.startsWith('2001:db8:bad:')));
  assert.equal(run('ra', ['ra'], 'v4').end.A.gw, null); assert.equal(run('dhcp', [], 'v4').end.A.dnsBy, 'X'); assert.equal(run('dhcp', ['dhcp'], 'v4').end.A.dns, null); assert.throws(() => M.first({ event: 'na', net: 'v4' }));
});
test('the host policy on the router’s port', () => {
  const a = run('none', ['ra'], 'uplink').end.A, b = run('none', ['dhcp'], 'uplink').end.A, c = run('none', ['ra', 'dhcp'], 'uplink').end.A;
  assert.equal(a.gw, null); assert.deepEqual(a.ips, [M.IP.A]); assert.equal(b.gw, M.R1LL); assert.deepEqual(b.ips, []); assert.equal(c.gw, null); assert.deepEqual(c.ips, []);
});
test('the table', () => {
  for (const m of all) { assert.equal(m.end.table.length > 0, m.o.nd || m.o.src); const ips = m.end.table.map(b => b.ip); assert.equal(new Set(ips).size, ips.length); }
  assert.equal(run('na', ['nd']).end.table.find(b => b.ip === M.R1LL).who, 'R1');
  /* An address that nobody has yet is learned, and an unknown source isn't let through. */
  assert.ok(M.PASS.nd({ type: 'na', target: 'fe80::9', smac: M.MAC.X }, M.PORT.X, [], [])); assert.ok(!M.PASS.src({ type: 'ping', src: 'fe80::9' }, M.PORT.X, [], []));
});
test('narration is clean and short', () => { for (const m of all) for (const s of m.steps) { assert.ok(!/undefined|NaN|null/.test(s.text), s.text); assert.ok(s.text.split(/[.?:] /).length <= 5, s.text); } });
test('packets', { skip: T.missing }, () => {
  const ra = P.build(run('ra').steps.find(s => s.kind === 'rogue').pkt); assert.equal(ra.layers.find(l => l.fields.some(f => f.n === ra.focus)).name, 'ICMPv6', 'the panel opens on type 134');
  const seen = new Map(); for (const m of all) m.steps.forEach(s => { if (s.pkt) { const p = P.build(s.pkt); seen.set(p.bytes.join(), p); } });
  const list = [...seen.values()]; T.wellFormed(list); const has = T.has(T.judge(list));
  has(/type: 134\b|\(134\)/i); has(/type: 133\b|\(133\)/i); has(/type: 136\b|\(136\)/i); has(/router lifetime[^\n]*1800/i); has(/prefix: 2001:db8:bad::/i); has(/prefix: 2001:db8:10::/i); has(/target address: fe80::1\b/i); has(/message type: 7\b|reply \(7\)/i); has(/rapid commit/i); has(/2001:db8:10::1005/); has(/2001:db8:10::10ad/); has(/files\.example\.com/); has(/preference[^\n]*(high|1)/i);
});
