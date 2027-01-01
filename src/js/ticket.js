/* Tickets: a network, some possible causes, and the answer that each test gives for each of them. No DOM.
   A cause stays possible as long as it would have given the same answers as the ones the reader got.
   Ticket.make({ causes, tickets, tests, first, words }) is described in AUTHORING.md. */
(function (root) {
  function make({ causes, tickets, tests, first, words, fixMin = 5 }) {
    const ALL = Object.keys(causes), KEYS = Object.keys(tests);
    const answer = (test, cause) => ({ path: null, bad: false, ...tests[test].of(cause) });
    const at = x => KEYS.filter(k => tests[k].at === x);
    /* log: [{ test }] or [{ fix: cause }]. Once the right fix is in, the network is healthy. */
    function replay(cause, log) {
      let left = ALL, now = cause, t = 0; const steps = [];
      for (const e of log) {
        const cost = e.test ? tests[e.test].cost : fixMin, before = left; let r, solved = false;
        if (e.test) { r = answer(e.test, now); if (now) left = left.filter(c => answer(e.test, c).cls === r.cls); }
        else if (e.fix === now) { now = undefined; left = [e.fix]; solved = true; r = answer(first); }
        else { r = answer(first, now); left = left.filter(c => c !== e.fix); }
        steps.push({ ...r, ...e, a: t, b: t + cost, before, left, solved, done: !now }); t += cost;
      }
      return { steps, left, minutes: t, solved: !now };
    }
    /* The next test is the one that leaves the fewest causes on average. The cheaper one wins a tie. */
    function suggest(left, used = []) {
      let best = null;
      for (const k of KEYS) {
        if (used.includes(k)) continue;
        const n = {}; left.forEach(c => { const x = answer(k, c).cls; n[x] = (n[x] || 0) + 1; });
        const rest = Object.values(n).reduce((a, x) => a + x * x, 0) / left.length;
        if (rest < left.length - 1e-9 && (!best || rest < best.rest - 1e-9 || (Math.abs(rest - best.rest) < 1e-9 && tests[k].cost < tests[best.test].cost))) best = { test: k, rest };
      }
      return best;
    }
    function method(cause) {
      const log = [{ test: first }];
      for (;;) { const r = replay(cause, log), x = r.left.length > 1 && suggest(r.left, log.map(e => e.test)); if (!x) return log; log.push({ test: x.test }); }
    }
    /* half: false while you do it, true once the result is there. hide: don't say how many causes are left. */
    function note(steps, i, half, hide) {
      const s = steps[i];
      if (s.test) {
        if (!half) return tests[s.test].ask;
        const gone = s.before.length - s.left.length;
        return s.say + (s.done || hide ? '' : s.left.length === 1 && gone ? ' Only one cause is left.' : gone ? ` ${s.left.length} causes are left.` : ' It rules nothing out.');
      }
      if (!half) return `${causes[s.fix].fix}, and test again. That takes ${fixMin} minutes.`;
      if (!s.solved) return s.done ? `${words.works}, as before. This wasn’t broken, so undo the change.` : `${words.fails}. That wasn’t the cause, so undo this change before you try anything else.`;
      const n = steps.slice(0, i).filter(x => x.test).length, m = method(s.fix).length, k = s.before.length;
      return `${words.works}, after ${s.b} minutes and ${n} ${n === 1 ? 'test' : 'tests'}. ${k > 1 ? `But ${k} causes were still possible, so this was a lucky guess.` : `The suggested tests need ${m}.`} Confirm it with the user, then write down the cause.`;
    }
    /* Everything that would make a ticket unfair or broken. A chapter's test expects an empty list. */
    function audit() {
      const bad = [], states = [undefined, ...ALL], text = s => typeof s === 'string' && s.trim() && !/undefined|NaN|null|\[object/.test(s);
      if ([...tickets].sort().join() !== [...ALL].sort().join()) bad.push('tickets and causes are not the same list');
      if (!tests[first]) return [...bad, 'there is no first test'];
      for (const c of ALL) for (const k of ['short', 'text', 'fix']) if (!text(causes[c][k])) bad.push(`cause ${c} has no ${k}`);
      for (const k of ['works', 'fails']) if (!text(words[k]) || /[.]$/.test(words[k])) bad.push(`words.${k} must be a sentence without its period`);
      for (const k of KEYS) {
        const t = tests[k], by = {};
        for (const f of ['at', 'label', 'cmd', 'ask']) if (!text(t[f])) bad.push(`test ${k} has no ${f}`);
        if (!(Number.isInteger(t.cost) && t.cost >= 1 && t.cost <= 5)) bad.push(`test ${k} should cost 1 to 5 minutes`);
        for (const c of states) {
          const r = answer(k, c), same = JSON.stringify([r.say, r.out, r.res, r.path, r.bad]);
          for (const f of ['cls', 'say', 'res']) if (!text(r[f])) bad.push(`${k} for ${c || 'a healthy network'} has no ${f}`);
          if (!Array.isArray(r.out) || !r.out.length || !r.out.every(text)) bad.push(`${k} for ${c || 'a healthy network'} has no output`);
          if (r.res && r.res.length > 18) bad.push(`${k}: “${r.res}” is too long for a badge`);
          if (by[r.cls] && by[r.cls] !== same) bad.push(`${k} gives class ${r.cls} to answers that look different (${c})`);
          by[r.cls] = by[r.cls] || same;
        }
        const looks = Object.values(by); if (new Set(looks).size !== looks.length) bad.push(`${k} gives different classes to answers that look the same`);
        if (new Set(ALL.map(c => answer(k, c).cls)).size < 2) bad.push(`${k} gives the same answer for every cause, so it is no use`);
      }
      for (const c of ALL) {
        if (answer(first, c).cls === answer(first).cls) bad.push(`the user wouldn’t notice ${c}`);
        const log = method(c), r = replay(c, log); if (r.left.join() !== c) bad.push(`no test separates ${r.left.join(' and ')}`); else if (log.length > 6) bad.push(`${c} takes ${log.length} tests`);
        for (const k of KEYS) for (const d of ALL) for (const hide of [false, true]) { const { steps } = replay(c, [{ test: k }, { fix: d }, { fix: c }, { test: k }]); steps.forEach((_, i) => [false, true].forEach(h => { const s = note(steps, i, h, hide); if (!text(s)) bad.push(`broken sentence in ${c}, ${k}, ${d}: ${s}`); })); }
      }
      return [...new Set(bad)];
    }
    return { causes, ALL, tickets, tests, KEYS, first, words, fixMin, at, answer, replay, suggest, method, note, audit };
  }
  if (typeof module !== 'undefined') module.exports = { make }; else root.Ticket = { make };
})(typeof self !== 'undefined' ? self : this);
