const test = require('node:test'), assert = require('node:assert'), crypto = require('node:crypto');
const I = require('../src/js/ise.js'), P = require('../src/js/ise-packets.js'), T = require('./tshark.js');
const ACTS = ['reauth', 'bounce', 'kill'], CH = ['vlan', 'acl'];
const flows = ACTS.flatMap(act => CH.flatMap(change => I.FAULTS.map(fault => I.flow({ act, change, fault }))));

test('first match wins, and every list ends in a default', () => {
  const p = I.start();
  const got = q => Object.fromEntries(Object.keys(I.DEVICES).map(k => [k, I.walk(q, k).result]));
  assert.deepEqual(got(p), { laptop: 'laptop', phone: 'staff', printer: 'guest', unknown: 'guest', contractor: 'contractor' });
  const q = I.edit(p, 'printers', 'up');
  assert.equal(I.walk(q, 'printer').rule, 'printers'); assert.equal(I.walk(q, 'unknown').rule, 'anymac');
  for (const k in I.DEVICES) assert.ok(I.right(I.walk(q, k)), k);
  assert.ok(!I.reached(p).has('printers')); assert.ok(I.reached(q).has('printers'));
  /* A broad rule at the top takes everybody who logged in. */
  let b = I.edit(q, 'passed', 'toggle'); for (let i = 0; i < 6; i++) b = I.edit(b, 'passed', 'up');
  assert.equal(b.authz[0], 'passed'); assert.deepEqual(got(b), { laptop: 'staff', phone: 'staff', printer: 'staff', unknown: 'guest', contractor: 'staff' });
  /* Every walk stops at its first match in each list. */
  for (const k in I.DEVICES) for (const x of ['set', 'authc', 'authz']) { const s = I.walk(b, k).steps.filter(y => y.kind === x); assert.equal(s.filter(y => y.ok).length, 1); assert.ok(s[s.length - 1].ok); }
});
test('the default stays last and on', () => {
  let p = I.start(); p = I.edit(p, 'authzdef', 'up'); p = I.edit(p, 'authzdef', 'toggle'); p = I.edit(p, 'passed', 'down');
  assert.deepEqual(p, I.start());
  p = I.edit(p, 'anymac', 'toggle'); assert.equal(I.walk(p, 'unknown').answer, 'reject'); assert.equal(I.walk(p, 'unknown').rule, 'authzdef');
  p = I.edit(I.start(), 'campus', 'toggle'); const w = I.walk(p, 'laptop'); assert.equal(w.answer, 'reject'); assert.ok(!w.steps.some(s => s.kind === 'authc' || s.kind === 'store'));
  p = I.edit(I.start(), 'pass', 'toggle'); assert.equal(I.walk(p, 'phone').why, 'authc');
});
test('login outcomes: failed rejects, no answer drops, not found follows the option', () => {
  const p = I.start(), w = (k, o) => I.walk(p, k, o);
  assert.equal(w('phone', { fault: 'cred' }).answer, 'reject'); assert.equal(w('laptop', { fault: 'cred' }).answer, 'reject'); assert.equal(w('phone', { fault: 'down' }).answer, 'drop');
  assert.equal(w('laptop', { fault: 'down' }).answer, 'accept'); assert.equal(w('printer', { fault: 'down' }).answer, 'accept');
  assert.equal(w('unknown', { missing: 'continue' }).answer, 'accept'); assert.equal(w('unknown', { missing: 'reject' }).answer, 'reject'); assert.equal(w('unknown', { missing: 'drop' }).answer, 'drop'); assert.equal(w('printer', { missing: 'reject' }).answer, 'accept');
  /* An access rule is read only after a pass or a continue. */
  for (const k in I.DEVICES) for (const fault of ['none', 'cred', 'down']) for (const missing of ['continue', 'reject', 'drop']) { const x = w(k, { fault, missing }); assert.equal(x.steps.some(s => s.kind === 'authz'), x.state === 'passed' || x.state === 'not found' && missing === 'continue'); }
});
test('profiling adds certainty, needs the minimum, and can be fooled', () => {
  const last = (t, p) => I.learn(t, p).pop();
  assert.equal(last('printer', 'radius').profile, 'Unknown'); assert.equal(last('printer', 'dhcp').profile, 'Printer'); assert.equal(last('phone', 'dhcp').profile, 'IP phone');
  assert.equal(last('copy', 'dhcp').profile, 'Unknown'); assert.equal(last('copy', 'web').profile, 'Windows PC'); assert.equal(last('better', 'scan').profile, 'Printer');
  assert.equal(last('printer', 'scan').all.find(x => x.name === 'Printer').cf, 70);
  for (const t in I.THINGS) for (const x of I.learn(t, 'scan')) if (x.profile !== 'Unknown') { const b = x.all.find(y => y.name === x.profile); assert.ok(b.cf >= b.min); }
  /* The flow figure uses the same numbers. */
  const m = I.flow(); assert.equal(m.ev[0].know.cf, last('printer', 'radius').all[0].cf); assert.equal(m.ev[4].know.cf, last('printer', 'dhcp').all[0].cf);
});
test('a change arrives, or it doesn’t', () => {
  const f = o => I.flow(o), end = m => m.ev[m.ev.length - 1];
  assert.ok(I.works(f({ act: 'bounce', change: 'vlan' }))); for (const act of ACTS) assert.ok(I.works(f({ act, change: 'acl' })), act);
  for (const act of ['reauth', 'kill']) { const m = f({ act, change: 'vlan' }); assert.ok(!I.works(m)); assert.equal(end(m).sw.vlan, 40); assert.equal(end(m).ip, I.OLD); }
  for (const act of ACTS) for (const change of CH) for (const fault of I.FAULTS.slice(1)) { const m = f({ act, change, fault }); assert.ok(!I.works(m)); assert.deepEqual([end(m).sw.vlan, end(m).sw.dacl], [m.first.vlan, m.first.dacl]); assert.equal(m.ev.some(e => e.pkt?.kind === 'nak'), fault === 'session'); }
  for (const m of flows) { m.ev.forEach((e, i) => assert.ok(!i || e.t >= m.ev[i - 1].t)); assert.ok(m.ev.every(e => e.note)); }
});
test('hashes of a change of authorization follow RFC 5176', () => {
  const p = P.coa({ act: 'reauth', id: 60, port: 1700 }), b = Buffer.from(p.bytes.slice(42)), z = Buffer.alloc(16), md = (...x) => crypto.createHash('md5').update(Buffer.concat(x)).digest('hex');
  const good = k => md(b.subarray(0, 4), z, b.subarray(20), Buffer.from(k)) === b.subarray(4, 20).toString('hex');
  assert.ok(good(P.COA)); assert.ok(!good(P.WRONG)); assert.ok(!good(P.SECRET));
  /* Message-Authenticator is the last attribute, computed with itself and the authenticator set to zero. */
  const mac = b.subarray(-16).toString('hex'), clear = Buffer.concat([b.subarray(0, 4), z, b.subarray(20, -16), z]); assert.equal(crypto.createHmac('md5', P.COA).update(clear).digest('hex'), mac);
  const m = I.flow({ act: 'reauth' }), ack = Buffer.from(P.build(m, m.ev.find(e => e.pkt.kind === 'ack')).bytes.slice(42)); assert.equal(md(ack.subarray(0, 4), b.subarray(4, 20), ack.subarray(20), Buffer.from(P.COA)), ack.subarray(4, 20).toString('hex'));
  const w = Buffer.from(P.coa({ act: 'reauth', id: 60, port: 1700, bad: 1 }).bytes.slice(42)); assert.equal(md(w.subarray(0, 4), z, w.subarray(20), Buffer.from(P.WRONG)), w.subarray(4, 20).toString('hex'));
});
test('every packet is well formed', { skip: T.missing }, () => {
  const p = I.start(), good = I.edit(p, 'printers', 'up'), all = flows.flatMap(m => m.ev.map(e => P.build(m, e)));
  for (const k in I.DEVICES) for (const q of [p, good]) for (const o of [{}, { fault: 'cred' }, { missing: 'reject' }]) { const w = I.walk(q, k, o); all.push(P.asked(w)); if (w.answer !== 'drop') all.push(P.answered(w)); }
  assert.ok(all.every(Boolean)); T.wellFormed(all);
  const has = T.has(T.judge(all).toLowerCase());
  has(/code: .*coa-request/); has(/code: .*coa-ack/); has(/code: .*coa-nak/); has(/code: .*disconnect-request/); has(/code: .*disconnect-ack/); has(/code: .*disconnect-nak/); has(/error-cause.*503|session context not found/); has(/dst port: 1700|destination port: 1700/); has(/dst port: 3799|destination port: 3799/);
  has(/subscriber:command=reauthenticate/); has(/subscriber:command=bounce-host-port/); has(/url-redirect-acl=nac-redirect/); has(/tunnel-private-group-id.*40/); has(/call.check/); has(/exampleprinter 4200/); has(/prn-2f-01/); has(/10\.0\.40\.21/); has(/identity: maria/); has(/security-group-tag=000a-00/); has(/relay agent ip address: 10\.0\.90\.1/);
});
