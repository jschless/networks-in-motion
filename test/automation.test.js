const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const A = require('../src/js/automation.js');
const cross = o => Object.entries(o).reduce((all, [k, vs]) => all.flatMap(x => vs.map(v => ({ ...x, [k]: v }))), [{}]);
const IDEM = cross({ task: ['ntp', 'desc', 'acl'], how: ['script', 'compare', 'data'], words: ['stored', 'typed'] });
const FLEET = cross({ fault: ['none', 'reject', 'lock', 'route'], plan: ['all', 'four', 'canary'], check: ['none', 'login', 'service'], fail: ['on', 'stop', 'undo', 'timer'] });
const EEM = cross({ what: ['shut', 'pull'], applet: ['keep', 'bounce', 'limit'], fault: ['none', 'enable', 'labels', 'aaa'] });
const runs = o => A.idem({ words: 'stored', ...o }).ev.filter(e => e.end), says = o => runs(o).map(e => e.report).join(), right = o => runs(o).map(e => e.match).join();

test('IOS: list entries', () => {
  const T = A.TASKS.acl, e = (cfg, l) => A.enter('acl', cfg, l);
  assert.equal(e(T.before, T.want[1]).reply, A.DUP, 'a taken number is refused'); assert.equal(e(T.before, T.want[1]).cfg, T.before);
  assert.equal(e(T.before, T.want[2]).cfg, T.before, 'an entry that exists under another number changes nothing');
  assert.match(e(T.before, T.typed[1]).cfg.at(-1), /^30 permit/, 'without a number it goes to the end');
  assert.equal(e(T.before, 'no 20 deny ip any any log').cfg.length, 1);
});
/* These lists are what cisco.ios 11.7.1 produced for the same input: its line comparison, and ios_acls and ios_ntp_global with state replaced. */
test('the lines each tool sends', () => {
  const p = (task, how, words = 'stored') => A.plan({ task, how, words }, A.TASKS[task].before), w = A.TASKS.acl.want;
  assert.deepEqual(p('ntp', 'compare'), ['ntp server 10.0.9.12']); assert.deepEqual(p('acl', 'compare'), [w[1], w[2]]);
  assert.deepEqual(p('acl', 'compare', 'typed'), A.TASKS.acl.typed); assert.deepEqual(p('desc', 'compare', 'typed'), ['desc Uplink to R2']);
  assert.deepEqual(p('ntp', 'data'), ['ntp server 10.0.9.12', 'no ntp server 10.0.9.10']);
  assert.deepEqual(p('acl', 'data'), ['no 20 deny ip any any log', w[1], w[2]]);
});
test('reports against the truth', () => {
  for (const task of ['ntp', 'desc', 'acl']) { assert.equal(says({ task, how: 'data' }), 'changed,ok,changed'); assert.equal(right({ task, how: 'data' }), 'true,true,true'); assert.equal(says({ task, how: 'script' }), 'done,done,done'); assert.equal(says({ task, how: 'compare', words: 'typed' }), 'changed,changed,changed'); }
  assert.equal(says({ task: 'ntp', how: 'compare' }), 'changed,ok,ok'); assert.equal(right({ task: 'ntp', how: 'compare' }), 'false,false,false', 'green and wrong');
  assert.equal(says({ task: 'desc', how: 'compare' }), 'changed,ok,changed'); assert.equal(right({ task: 'desc', how: 'compare' }), 'true,true,true');
  assert.equal(right({ task: 'acl', how: 'compare' }), 'false,false,false'); assert.equal(right({ task: 'acl', how: 'compare', words: 'typed' }), 'false,false,false');
});
test('rollout: every run adds up', () => {
  for (const o of FLEET) {
    const m = A.fleet(o), c = m.end, tag = JSON.stringify(o);
    assert.equal(c.fresh + c.old + c.half, 12, tag); assert.equal(m.batches.flat().length, 12); assert.equal(m.ev.at(-1).kind, 'end');
    if (o.fault === 'none') assert.deepEqual([c.fresh, m.said], [12, 0], tag); if (o.fault !== 'lock') assert.equal(c.locked, 0); if (o.fault !== 'route') assert.equal(c.cut, 0);
    if (o.fail === 'timer' && !(o.fault === 'route' && o.check !== 'service')) assert.equal(c.cut + c.locked + c.half, 0, 'a timer leaves nothing broken ' + tag);
    m.ev.forEach(e => assert.ok(e.log <= m.log.length));
  }
});
test('rollout: which protection helps against what', () => {
  const f = (fault, plan, check, fail) => A.fleet({ fault, plan, check, fail }).end;
  assert.equal(f('lock', 'canary', 'login', 'undo').locked, 1, 'the server can’t undo what locked it out'); assert.equal(f('lock', 'canary', 'login', 'timer').locked, 0);
  assert.equal(f('lock', 'canary', 'none', 'undo').locked, 12); assert.equal(f('lock', 'all', 'login', 'stop').locked, 12); assert.equal(f('lock', 'four', 'login', 'on').locked, 4, 'a whole failed batch ends the run');
  assert.equal(f('route', 'canary', 'login', 'timer').cut, 12, 'a login test and a timer don’t see it'); assert.equal(f('route', 'canary', 'service', 'stop').cut, 1); assert.equal(f('route', 'canary', 'service', 'undo').cut, 0);
  assert.deepEqual(f('reject', 'canary', 'service', 'undo'), { fresh: 4, old: 8, half: 0, cut: 0, locked: 0 }, 'the first batch had no old software');
  /* The same as Ansible 2.22 with serial and one failing task: without any_errors_fatal the others go on, with it R9 to R12 are never reached. */
  assert.equal(f('reject', 'four', 'none', 'on').fresh, 10); assert.deepEqual([f('reject', 'four', 'none', 'stop').fresh, f('reject', 'four', 'none', 'stop').old], [7, 4]);
});
test('EEM: order, mode, authorization and loops', () => {
  const r = o => A.eem({ what: 'shut', applet: 'keep', fault: 'none', ...o });
  assert.equal(r({}).port, 'up'); assert.deepEqual([r({ what: 'pull' }).runs, r({ applet: 'bounce' }).runs], [0, 0], 'the pattern has to match');
  assert.deepEqual(A.actions({ applet: 'keep', fault: 'labels' }).map(a => a.label), ['10', '15', '20', '5']); assert.deepEqual(A.actions({ applet: 'bounce', fault: 'none' }).map(a => a.label), ['010', '020', '030', '040', '050']);
  for (const fault of ['enable', 'labels', 'aaa']) { const m = r({ fault }); assert.equal(m.runs, 1); assert.equal(m.port, 'admin down'); assert.equal(m.refused, fault === 'aaa' ? 4 : 3); }
  assert.equal(r({ what: 'pull', applet: 'bounce' }).runs, 3); assert.equal(r({ what: 'pull', applet: 'limit' }).runs, 1); assert.equal(r({ what: 'pull', applet: 'bounce', fault: 'aaa' }).runs, 1, 'no action, no loop');
});
test('narration is complete and short', () => {
  const all = [...IDEM.flatMap(o => A.idem(o).ev), ...FLEET.flatMap(o => A.fleet(o).ev), ...EEM.flatMap(o => A.eem(o).ev)];
  for (const e of all) { assert.ok(e.note && !/undefined|NaN|\[object|\s{2}/.test(e.note), e.note); assert.ok(e.note.split(/[.?] /).length <= 5, e.note); }
});
test('the page says what the model says', () => {
  const page = fs.readFileSync(path.join(__dirname, '../src/pages/automation.html'), 'utf8');
  for (const o of ['task', 'how', 'words']) for (const v of new Set(IDEM.map(x => x[o]))) assert.ok(page.includes(`name="automation-idem-${o}" id="automation-idem-${o}`) && page.includes(`value="${v}"`), v);
  for (const l of A.TASKS.ntp.want) assert.ok(page.includes(l));
});
