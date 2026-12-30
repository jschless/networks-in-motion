/* Two faults at once in the network of trouble.js. No DOM.
   The nearer fault hides the farther one: a test shows the first fault on its way that it can notice. */
(function (root) {
  const M = typeof module !== 'undefined' ? require('./trouble.js') : root.Trouble, { ALL, CAUSES, TESTS, FIX } = M;
  const ORDER = ['vlan', 'trunk', 'gw', 'back', 'route', 'dns', 'acl', 'mtu'], UNDO = 2;
  const PAIRS = [['trunk', 'dns'], ['route', 'acl'], ['dns', 'mtu'], ['back', 'acl']];
  const RULES = { open: 'the page opens', error: 'the error changed', test: 'any test changed' };
  /* Which of the faults a test notices. undefined means that it sees a healthy network. */
  const shown = (test, set) => ORDER.find(f => set.includes(f) && M.answer(test, f).cls !== M.answer(test).cls);
  const answer = (test, set) => M.answer(test, shown(test, set));
  function walk(pair, rule) {
    let now = [...pair], left = ALL, t = 0, used = [], over = false; const steps = [], fixed = [];
    const push = (e, cost, before = left) => { steps.push({ ...e, a: t, b: t + cost, before, left, fixed: [...fixed], down: now.length > 0 }); t += cost; };
    const run = test => { const seen = shown(test, now), r = answer(test, now), before = left; left = left.filter(c => M.answer(test, c).cls === r.cls); used.push(test); push({ kind: 'test', test, ...r, seen }, TESTS[test].cost, before); return r; };
    while (now.length && !over) {
      run('page');
      while (left.length > 1) run(M.suggest(left, used).test);
      const c = left[0], before = {}, was = answer('page', now).cls, proof = [...used].reverse().find(k => k !== 'page' && answer(k, now).cls !== M.answer(k).cls);
      if (proof) before.cls = answer(proof, now).cls; now = now.filter(f => f !== c); const page = answer('page', now), opens = !now.length, changed = page.cls !== was;
      push({ kind: 'fix', fix: c, ...page, opens, changed, seen: shown('page', now) }, FIX);
      if (opens) { fixed.push(c); steps.at(-1).fixed = [...fixed]; break; }
      let keep = rule === 'error' && changed;
      if (rule === 'test' && !proof) keep = changed;
      else if (rule === 'test') { const r = answer(proof, now); keep = changed || r.cls !== before.cls; push({ kind: 'proof', test: proof, ...r, keep, passes: r.cls === M.answer(proof).cls, same: r.cls === before.cls, seen: shown(proof, now) }, TESTS[proof].cost); }
      if (keep) { fixed.push(c); left = ALL.filter(x => !fixed.includes(x)); used = []; steps.at(-1).fixed = [...fixed]; steps.at(-1).fresh = true; }
      else { now.push(c); const before = left; left = []; const r = answer('page', now); push({ kind: 'undo', fix: c, ...r, seen: shown('page', now) }, UNDO, before); over = true; }
    }
    return { steps, minutes: t, solved: !now.length, fixed };
  }
  function note(s, half, rule) {
    if (s.kind === 'test') {
      if (!half) return TESTS[s.test].ask;
      const gone = s.before.length - s.left.length;
      return s.say + (s.left.length === 1 && gone ? ' If there is only one fault left, this is it.' : gone ? ` ${s.left.length} causes are left.` : '');
    }
    if (s.kind === 'fix') {
      if (!half) return `${CAUSES[s.fix].fix}, and open the page again. That takes ${FIX} minutes.`;
      if (s.opens) return s.fixed.length > 1 ? `The page opens. There were two faults, and the first one hid the second. Write down both.` : 'The page opens.';
      return s.changed ? 'The page still doesn’t open, but the error is a different one. Something has changed.' + (s.fresh ? ' So the fix stays, and you start a new list.' : '') : 'The page still doesn’t open, and the error is the same as before. It looks as if the fix did nothing.';
    }
    if (s.kind === 'proof') return half ? `${s.passes ? 'This test failed before the fix, and now it passes.' : s.same ? 'This test gives the same answer as before, but the page’s error has changed.' : 'This test still fails, but with another answer than before the fix.'} So the fix was right, and it stays. Something else is broken too. Start a new list without ${CAUSES[s.fixed.at(-1)].short === 'ACL' ? 'the ACL' : `“${CAUSES[s.fixed.at(-1)].short}”`}.` : 'Before you judge the fix, you repeat the test that led you to it.';
    return half ? `Your list is empty, and the page is still down. ${rule === 'error' ? 'The error was the same, so the fix seemed useless.' : 'You asked only whether the page opens.'} You had repaired one of two faults, and now it’s broken again.` : `You undo the change, because ${rule === 'error' ? 'the error hasn’t changed' : 'the page doesn’t open'}. That takes ${UNDO} minutes.`;
  }
  const api = { PAIRS, RULES, ORDER, UNDO, shown, answer, walk, note };
  if (typeof module !== 'undefined') module.exports = api; else root.TroublePair = api;
})(typeof self !== 'undefined' ? self : this);
