const test = require('node:test'), assert = require('node:assert');
const { make } = require('../src/js/ticket.js'), Old = require('../src/js/trouble.js');
/* The network of the Troubleshooting chapter, in the form that the shared engine wants. */
const tests = Object.fromEntries(Object.entries(Old.TESTS).map(([k, t]) => [k, { ...t, of: f => { const [cls, say, out] = t.of(f); return { cls, say, out, res: cls, bad: cls === 'bad' }; } }]));
const spec = { causes: Old.CAUSES, tickets: Old.TICKETS, tests, first: 'page', words: { works: 'The page opens', fails: 'The page still doesn’t open' } };
test('the shared engine agrees with the chapter it came from', () => {
  const M = make(spec);
  for (const c of Old.ALL) { assert.deepEqual(M.method(c), Old.method(c)); const log = [...M.method(c), { fix: c }]; assert.deepEqual(M.replay(c, log).left, Old.replay(c, log).left); assert.equal(M.replay(c, log).minutes, Old.replay(c, log).minutes); }
  assert.deepEqual(M.audit(), []);
});
test('the audit finds unfair tickets', () => {
  const broken = (k, of) => make({ ...spec, tests: { ...tests, [k]: { ...tests[k], of } } }).audit().join('\n');
  assert.match(broken('gate', f => ({ cls: 'x', say: 'Same.', out: [f || 'fine'], res: 'x' })), /look different/);
  assert.match(broken('gate', () => ({ cls: 'x', say: 'Same.', out: ['same'], res: 'x' })), /no use/);
  assert.match(broken('page', f => (f === 'acl' ? tests.page.of() : tests.page.of(f))), /wouldn’t notice acl/);
});
