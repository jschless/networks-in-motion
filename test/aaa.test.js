const test = require('node:test'), assert = require('node:assert');
const A = require('../src/js/aaa.js'), P = require('../src/js/aaa-packets.js'), U = require('../src/js/auth.js'), T = require('./tshark.js');
const FAULTS = ['deny', 'none', 'pw', 'key', 'down'], every = [];
for (const who of ['ana', 'kim', 'rescue']) for (const list of ['tacloc', 'loctac', 'tac']) for (const author of ['off', 'tacloc', 'tac']) for (const line of ['vty', 'con', 'own'])
  for (const T1 of ['up', 'down', 'key']) for (const T2 of ['up', 'down', 'key']) every.push({ who, list, author, line, servers: { T1, T2 } });
const run = x => A.evaluate({ who: 'ana', ...x }), both = s => ({ T1: s, T2: s }), res = (m, phase = 'who') => m.steps.filter(s => s.phase === phase).map(s => `${s.id} ${s.res}`);

test('only silence moves on to the next method', () => {
  assert.deepEqual(res(run({ who: 'rescue', servers: both('up') })), ['T1 no', 'T2 not asked', 'Local not asked']);
  assert.deepEqual(res(run({ who: 'rescue', servers: both('down') })), ['T1 no answer', 'T2 no answer', 'Local yes']);
  assert.deepEqual(res(run({ servers: { T1: 'key', T2: 'up' } })), ['T1 unreadable', 'T2 yes', 'Local not asked']);
  assert.deepEqual(res(run({ servers: both('down') })), ['T1 no answer', 'T2 no answer', 'Local unknown']);
});
test('local first: an unknown name goes on, a wrong password doesn’t', () => {
  assert.equal(run({ list: 'loctac', servers: both('up') }).level, 15);
  assert.deepEqual(res(run({ who: 'kim', list: 'loctac', servers: both('up') })), ['Local no', 'T1 not asked', 'T2 not asked']);
});
test('lockouts', () => {
  assert.deepEqual(A.open({ list: 'tacloc', author: 'tacloc', line: 'vty', servers: both('down') }), ['rescue']);
  assert.deepEqual(A.open({ list: 'tacloc', author: 'tac', line: 'vty', servers: both('down') }), [], 'the second list has no way back');
  assert.deepEqual(A.open({ list: 'tac', author: 'tac', line: 'con', servers: both('key') }), []);
  assert.deepEqual(A.open({ list: 'tac', author: 'tac', line: 'own', servers: both('down') }), ['rescue'], 'the console list doesn’t need a server');
});
test('levels: exec authorization sets 15 on a VTY and is skipped on the console', () => {
  assert.equal(run({}).level, 15); assert.equal(run({ author: 'off' }).level, 1); assert.equal(run({ line: 'con' }).level, 1);
});
test('every evaluation: one method decides, dead servers cost the timeout, text is clean', () => {
  for (const o of every) {
    const m = A.evaluate(o);
    for (const p of ['who', 'may']) assert.ok(m.steps.filter(s => s.phase === p && s.decided).length < 2);
    assert.equal(m.ok, m.steps.filter(s => s.decided).every(s => s.res === 'yes') && m.steps.some(s => s.decided) && ['who', 'may'].every(p => !m.steps.some(s => s.phase === p) || m.steps.some(s => s.phase === p && s.decided)));
    m.steps.filter(s => s.res === 'no answer').forEach(s => assert.ok(Math.abs(s.b - s.a - A.WAIT) < 1e-6));
    assert.equal(m.ok, m.still.includes(o.who));
    m.notes.forEach(n => { assert.doesNotMatch(n.text, /undefined|NaN|  /); assert.ok(n.text.split(/[.?] /).length <= 4, n.text); });
  }
});
test('the exchange: three kinds of session, odd and even numbers, one question each', () => {
  const m = A.login({ proto: 'tac', fault: 'none' }), by = {};
  m.ev.filter(e => e.msg).forEach(e => (by[e.msg.sess] ||= []).push(e.msg));
  assert.deepEqual(Object.values(by).map(x => x.map(y => y.kind).join()), ['start,getpass,continue,pass', 'ask,yes', 'acct,ok', 'ask,yes', 'acct,ok', 'ask,yes', 'acct,ok']);
  for (const s of Object.values(by)) s.forEach((x, i) => { assert.equal(x.seq, i + 1); assert.equal(x.dir, i % 2 ? 'in' : 'out'); });
  assert.equal(new Set(m.ev.filter(e => e.msg).map(e => e.msg.conn)).size, 7);
  assert.equal(new Set(A.login({ proto: 'one', fault: 'none' }).ev.filter(e => e.msg).map(e => e.msg.conn)).size, 1);
  const no = A.login({ fault: 'deny' }); assert.equal(no.ev.at(-1).seen.log, '2 records', 'a refused command leaves no accounting record');
  assert.ok(!A.login({ proto: 'radius', fault: 'deny' }).ev.some(e => e.msg && /ask/.test(e.msg.kind)), 'RADIUS never asks about a command');
});
test('the pad is the MD5 chain of RFC 8907, and the wrong key gives nonsense', () => {
  const m = A.login({}).ev[3].msg, seed = [...Buffer.from(P.sid(1).toString(16).padStart(8, '0'), 'hex'), ...U.chars(A.KEY), 0xc0, 3], one = U.md5(seed);
  assert.deepEqual(P.pad(m, 20), [...one, ...U.md5([...seed, ...one])].slice(0, 20));
  const k = A.login({ fault: 'key' }).ev[1].msg, bad = P.misread(k); assert.equal(bad.length, P.length(k)); assert.notEqual(bad.sum, bad.length);
});
test('packets', { skip: T.missing }, () => {
  const good = new Map(), other = new Map();
  const put = (msgs, i) => { const a = P.make(msgs, i, true), b = P.make(msgs, i, false); assert.deepEqual(a.bytes, b.bytes, 'both views are the same packet'); T.wellFormed([a, b]); (msgs[i].other ? other : good).set(a.bytes.join(), a); };
  for (const proto of ['tac', 'one', 'radius']) for (const fault of FAULTS) { const msgs = A.login({ proto, fault }).ev.filter(e => e.msg).map(e => e.msg); msgs.forEach((x, i) => put(msgs, i)); }
  for (const o of every) { const w = A.evaluate(o).wire; w.forEach((x, i) => put(w, i)); }
  /* The list mixes separate captures that share addresses and ports. With sequence analysis on, Wireshark takes some for repeats and doesn't read them. */
  const alone = ['tcp.analyze_sequence_numbers:FALSE', 'tcp.desegment_tcp_streams:FALSE'];
  const text = T.judge([...good.values()], { prefs: [...alone, `tacplus.key:${A.KEY}`] }), has = T.has(text);
  assert.ok((text.match(/^TACACS\+/gm) || []).length >= [...good.values()].filter(p => p.layers.some(l => l.name.startsWith('TACACS'))).length, 'every message was read');
  has(/Dst Port: 49\b/); has(/Session ID: \d+/i); has(/User: ana\b/i); has(/Password: /); has(new RegExp(A.PW.ana)); has(new RegExp(A.PW.kim)); has(/Remote Address: 10\.0\.50\.20/i); has(/Port: tty2/i);
  has(/service=shell/); has(/cmd=show\b/); has(/cmd-arg=running-config/); has(/cmd=configure\b/); has(/cmd=configure terminal <cr>/); has(/priv-lvl=15/); has(/task_id=42/);
  has(/Status:.*(0x0?5\b|\b5\b).*/i); has(/Status:.*(0x10|\b16\b)/i); has(/Authentication failed/); has(/Single Connection: Set/i); has(/User-Name.*ana/); has(/shell:priv-lvl=15/); has(/Acct-Status-Type.*Start/);
  /* The other key: each side can read only what it sent itself. */
  for (const key of [A.OLD, A.KEY]) { const mine = [...other.values()].filter(p => (key === A.OLD) === p.layers.some(l => l.fields.some(f => f.n === 'Destination port' && f.v.startsWith('49,'))) && p.layers.some(l => l.name.startsWith('TACACS')));
    const t = T.judge(mine, { prefs: [...alone, `tacplus.key:${key}`] }), h = T.has(t); if (key === A.OLD) { h(/User: ana\b/i); h(/service=shell/); } else { h(/Status:.*(0x0?7\b|\b7\b)/i); h(/Status:.*(0x11|\b17\b)/i); } }
  T.judge([...other.values()].filter(p => p.layers.some(l => l.name === 'RADIUS')));
});
