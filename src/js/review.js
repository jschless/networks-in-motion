/* Mixed review: which questions come, in which order, and what is left to read. No DOM. */
(function (root) {
  const ROUND = 10, GAP = 3;
  const shuffle = (a, rand) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const k = Math.floor(rand() * (i + 1)); [b[i], b[k]] = [b[k], b[i]]; } return b; };
  /* from: 'all', 'two' (needs two chapters), 'missed' or the number of a part. Returns indexes into the bank. */
  function pool(bank, from, missed = []) {
    return bank.questions.map((q, i) => i).filter(i => from === 'all' || (from === 'two' ? bank.questions[i].part < 0 : from === 'missed' ? missed.includes(bank.questions[i].q) : bank.questions[i].part === +from));
  }
  /* Questions from one chapter never follow each other if that can be avoided. A round of everything has two that need two chapters. */
  function draw(bank, from, missed, rand = Math.random) {
    let all = shuffle(pool(bank, from, missed), rand); const chapter = i => bank.questions[i].at[0][1], out = [];
    if (from === 'all') { const two = all.filter(i => bank.questions[i].part < 0).slice(0, 2), one = all.filter(i => bank.questions[i].part >= 0).slice(0, ROUND - two.length); all = shuffle([...two, ...one], rand); }
    while (out.length < ROUND && all.length) { let k = all.findIndex(i => !out.length || chapter(i) !== chapter(out[out.length - 1])); if (k < 0) k = 0; out.push(all.splice(k, 1)[0]); }
    return out;
  }
  const begin = deck => ({ deck, queue: deck.slice(), first: {}, tries: 0 });
  /* A wrong answer brings the question back after three others, or at the end if fewer are left. */
  function answer(r, right) {
    const [now, ...rest] = r.queue, queue = rest.slice(); if (!right) queue.splice(Math.min(GAP, queue.length), 0, now);
    return { ...r, queue, tries: r.tries + 1, first: now in r.first ? r.first : { ...r.first, [now]: right } };
  }
  const score = r => r.deck.filter(i => r.first[i]).length;
  const api = { ROUND, GAP, shuffle, pool, draw, begin, answer, score };
  if (typeof module !== 'undefined') module.exports = api; else root.Review = api;
})(typeof self !== 'undefined' ? self : this);
