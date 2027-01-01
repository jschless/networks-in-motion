const test = require('node:test'), assert = require('node:assert'), { execFileSync } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const R = require('../src/js/review.js'), out = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
execFileSync('python3', [path.join(__dirname, '../build.py'), '--only', 'review', '--out', out]);
const BANK = new Function(fs.readFileSync(path.join(out, 'js/bank.js'), 'utf8') + 'return BANK')(); fs.rmSync(out, { recursive: true });
const seeded = s => () => (s = (s * 16807) % 2147483647) / 2147483647;
test('the bank', () => {
  assert.ok(BANK.questions.length > 195, String(BANK.questions.length)); assert.equal(new Set(BANK.questions.map(q => q.q)).size, BANK.questions.length);
  for (const q of BANK.questions) { assert.ok(q.a.length >= 3 && q.a.filter(a => a[2]).length === 1, q.q); assert.ok(!/<|\[\[|&\w+;|undefined/.test(q.q + q.a.flat().join()), q.q); q.a.forEach(a => assert.ok(a[1].length > 10, q.q)); }
});
test('rounds', () => {
  const at = i => BANK.questions[i].at[0][1];
  for (let s = 1; s < 200; s++) { const d = R.draw(BANK, 'all', [], seeded(s)); assert.equal(d.length, 10); assert.equal(new Set(d).size, 10); assert.equal(d.filter(i => BANK.questions[i].part < 0).length, 2); }
  let pairs = 0; for (let s = 1; s < 200; s++) { const d = R.draw(BANK, 'all', [], seeded(s)); d.slice(1).forEach((x, k) => (pairs += at(x) === at(d[k]))); } assert.ok(pairs < 20, String(pairs));
  for (const p of Object.keys(BANK.parts)) assert.ok(R.draw(BANK, p, [], seeded(7)).every(i => BANK.questions[i].part === +p)); assert.deepEqual(R.draw(BANK, 'missed', []), []); assert.equal(R.draw(BANK, 'missed', [BANK.questions[5].q])[0], 5);
});
test('a missed question comes back until it is right, and only the first try counts', () => {
  let r = R.begin([1, 2, 3, 4, 5]); r = R.answer(r, false); assert.deepEqual(r.queue, [2, 3, 4, 1, 5]); for (let k = 0; k < 3; k++) r = R.answer(r, true); r = R.answer(r, true); assert.deepEqual(r.queue, [5]); r = R.answer(r, false); assert.deepEqual(r.queue, [5]); r = R.answer(r, true); assert.deepEqual(r.queue, []); assert.equal(R.score(r), 3); assert.equal(r.tries, 7);
});
