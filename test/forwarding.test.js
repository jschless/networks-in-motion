const test = require('node:test'), assert = require('node:assert');
const F = require('../src/js/forwarding.js'), P = require('../src/js/forwarding-packets.js'), T = require('./tshark.js');
const CASES = ['empty', 'full'].flatMap(cache => F.FAULTS.map(fault => ({ cache, fault }))), frames = t => t.steps.filter(s => s.frame).map(s => s.frame);
test('which faults break the ping', () => { for (const c of CASES) assert.equal(F.trip(c).ok, ['none', 'proxy'].includes(c.fault), JSON.stringify(c)); });
test('MAC addresses change on every link, IP addresses do not, TTL drops at each router', () => {
  for (const c of CASES) { const t = F.trip(c); for (let n = 1; n <= t.total; n++) for (const kind of ['ping', 'pong']) {
    const f = frames(t).filter(x => x.kind === kind && x.seq === n);
    f.forEach((x, i) => { assert.equal(x.ttl, 64 - i); assert.equal(x.src, f[0].src); assert.equal(x.dst, f[0].dst); assert.equal(x.smac, F.macOf(x.from, x.seg)); assert.equal(x.dmac, F.macOf(x.to, x.seg)); if (i) assert.ok(x.smac !== f[i - 1].smac && x.dmac !== f[i - 1].dmac); }); } }
});
test('full caches need no ARP, cold routers lose one ping each', () => {
  assert.equal(frames(F.trip({ cache: 'full' })).length, 6);
  const t = F.trip(); assert.deepEqual(t.steps.at(-1).ping, { 1: 'lost', 2: 'lost', 3: 'ok' });
  assert.equal(frames(t).filter(f => f.kind === 'request').length, 3);
});
test('ARP: replies come only from the owner or a proxy with a route elsewhere, and nobody uses an address they were not told', () => {
  for (const c of CASES) { const t = F.trip(c);
    frames(t).filter(f => f.kind === 'reply').forEach(f => assert.ok(F.ipOf(f.from, f.seg) === f.sip || (c.fault === 'proxy' && f.from === 'R1' && f.sip === F.IP.B)));
    t.steps.forEach(s => { if (['ping', 'pong'].includes(s.frame?.kind)) assert.ok(Object.values(s.arp[s.frame.from]).includes(s.frame.dmac)); }); }
  assert.equal(F.trip({ fault: 'proxy' }).steps.at(-1).arp.A[F.IP.B], F.MAC.R1.L);
  for (const fault of ['mask', 'gateway']) { const f = frames(F.trip({ fault })); assert.equal(f.length, 3); assert.ok(f.every(x => x.kind === 'request')); }
});
test('missing return route: B gets the ping, R2 answers B with unreachable', () => {
  const f = frames(F.trip({ cache: 'full', fault: 'return' })); assert.deepEqual(f.map(x => x.kind + x.from), ['pingA', 'pingR1', 'pingR2', 'pongB', 'unreachR2']);
});
test('longest prefix match agrees with integer masking, whatever the distance', () => {
  const mask = l => (l ? (0xffffffff << (32 - l)) >>> 0 : 0);
  for (const who of ['both', 'bgp', 'none']) { const { rib } = F.build(who); assert.equal(new Set(rib.map(F.pfx)).size, rib.length);
    for (let i = 0; i < 4000; i++) { const d = i < 5 ? F.DSTS[i] : [i % 3 ? 10 : i % 251, i % 5, i % 11, i % 256].join('.'), want = rib.filter(r => ((F.num(d) & mask(r.len)) >>> 0) === F.num(r.prefix)).sort((a, b) => b.len - a.len)[0]; assert.equal(F.lpm(rib, d), want); assert.equal(F.lookup(d, who).best, want); } }
  const win = (d, w) => { const b = F.lookup(d, w).best; return F.pfx(b) + ' ' + b.from; };
  assert.deepEqual(F.DSTS.map(d => win(d)), ['10.1.5.9/32 static', '10.1.5.0/24 OSPF', '10.1.0.0/16 OSPF', '10.0.0.0/8 static', '0.0.0.0/0 static']);
  assert.equal(win('10.1.5.77', 'bgp'), '10.1.5.0/24 iBGP'); assert.equal(win('10.1.5.77', 'none'), '10.1.0.0/16 OSPF');
  assert.equal(F.agree('10.1.5.77', '10.1.5.9', 32), 25);
});
test('traceroute', () => {
  const o = k => F.trace(k).at(-1).out.map(l => l.trim().split(/\s+/)[1]);
  assert.deepEqual(o('ok'), ['10.0.1.1', '10.0.12.2', '10.0.2.10']); assert.deepEqual(o('hide'), ['10.0.1.1', '*', '10.0.2.10']); assert.deepEqual(o('loop'), ['10.0.1.1', '10.0.12.2', '10.0.12.1']);
  for (const k of ['ok', 'hide', 'loop']) for (const e of F.trace(k)) if (e.kind) { assert.ok(e.ttl >= 1); if (e.kind === 'probe') assert.equal(!!e.drop, e.ttl === 1 && e.to !== 'B'); }
});
test('every packet passes Wireshark', { skip: T.missing }, () => {
  const all = [...CASES.flatMap(c => frames(F.trip(c)).map(P.frame)), ...['ok', 'hide', 'loop'].flatMap(k => F.trace(k).filter(e => e.kind).map(P.traced))];
  T.wellFormed(all); /* Proxy ARP gives B's address with R1's MAC address, and Wireshark is right to point that out. */
  const text = T.judge(all, { allow: ['Duplicate IP address configured (10.0.2.10)'] }).toLowerCase(); console.log(all.length, 'packets');
  for (const s of ['Time to Live: 62', 'Who has 10.0.1.254?', 'Type: 3 (Destination unreachable)', 'Code: 0 (Network unreachable)', 'Code: 3 (Port unreachable)', 'Type: 11 (Time-to-live exceeded)', 'Destination Port: 33434', 'Class Selector 6']) {
    /* Wireshark versions differ: 'Type: 3 (Name)' or 'Type: Name (3)'. */
    const t = s.toLowerCase(), other = t.replace(/: (\d+) \((.+)\)$/, ': $2 ($1)');
    assert.ok(text.includes(t) || text.includes(other) || s.startsWith('Who') && /10\.0\.1\.254/.test(text), `${s}. Wireshark says: ${[...new Set(text.match(/^ *(type|code): .*$/gm))].join('; ')}`);
  }
});
