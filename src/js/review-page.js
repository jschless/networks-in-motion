/* The review page. Missed questions are remembered in this browser, if it allows that. */
{
  const card = document.getElementById('review-card');
  if (card) {
    const set = document.getElementById('review-set'), esc = Kit.esc, KEY = 'networks-in-motion-missed', preview = !!document.querySelector('.page');
    let missed = []; try { const x = JSON.parse(localStorage.getItem(KEY)); if (Array.isArray(x)) missed = x; } catch (e) { /* no storage here */ }
    const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(missed)); } catch (e) { /* no storage here */ } };
    const link = ([text, page, where]) => `<a href="${preview ? '#' + where : page + '.html' + (where === page ? '' : '#' + where)}">${esc(text)}</a>`;
    let from = 'all', round, order, picked;
    const options = [['all', 'Everything'], ['two', 'Two chapters at once'], ...Object.entries(BANK.parts), ['missed', 'Missed before']];
    set.insertAdjacentHTML('beforeend', `<fieldset><legend>Questions from</legend><div class="seg-ctl">${options.map(([v, t]) => `<label><input type="radio" name="review-from" id="review-from-${v}" value="${v}"${v === from ? ' checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div></fieldset>`);
    const start = () => { round = Review.begin(Review.draw(BANK, from, missed)); ask(); };
    const ask = () => {
      picked = null; if (!round.deck.length) { card.innerHTML = '<h3>Nothing here yet</h3><p>Questions that you answer wrong are collected here and leave when you get them right.</p>'; return; }
      if (!round.queue.length) return end();
      const i = round.queue[0], q = BANK.questions[i], again = i in round.first, done = Object.keys(round.first).length; order = Review.shuffle(q.a, Math.random);
      card.innerHTML = `<p class="count">${again ? 'Once more' : `Question ${done + 1} of ${round.deck.length}`}</p><h3 tabindex="-1">${esc(q.q)}</h3><div>${order.map((a, k) => `<button type="button" data-a="${k}">${esc(a[0])}</button>`).join('')}</div><output></output>`;
    };
    const tell = k => {
      const i = round.queue[0], q = BANK.questions[i], a = order[k], right = order.find(x => x[2]); picked = k; const fresh = !(i in round.first); round = Review.answer(round, !!a[2]);
      /* Right after reading the answer doesn't count: only a first try in a round clears a question. */
      if (fresh || !a[2]) { missed = missed.filter(x => x !== q.q); if (!a[2]) missed.push(q.q); keep(); }
      card.querySelectorAll('[data-a]').forEach((b, n) => { b.setAttribute('aria-pressed', n === k); b.disabled = true; });
      card.querySelector('output').innerHTML = `<p><b>${a[2] ? 'Correct.' : 'Not quite.'}</b> ${esc(a[1])}</p>${a[2] ? '' : `<p><b>${esc(right[0])}.</b> ${esc(right[1])}</p>`}<p>Read more: ${q.at.map(link).join(' and ')}</p>`;
      card.insertAdjacentHTML('beforeend', `<button type="button" id="review-next">${round.queue.length ? 'Next question' : 'See the result'}</button>`); document.getElementById('review-next').focus({ preventScroll: true });
    };
    const end = () => {
      const bad = round.deck.filter(i => !round.first[i]), n = round.deck.length;
      card.innerHTML = `<h3 tabindex="-1">${Review.score(round)} of ${n} right at the first try</h3>${bad.length ? `<p>These are worth another look. They wait under “Missed before” until you get them right at the first try.</p><ul>${bad.map(i => `<li>${esc(BANK.questions[i].q)}<br>Read: ${BANK.questions[i].at.map(link).join(' and ')}</li>`).join('')}</ul>` : '<p>Nothing to repeat from this round.</p>'}<button type="button" id="review-again">Ten more</button>`;
    };
    card.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.a !== undefined) { if (picked === null) tell(+b.dataset.a); return; }
      if (b.id === 'review-again') start(); else ask();
      card.querySelector('h3')?.focus({ preventScroll: true }); if (card.getBoundingClientRect().top < 0) card.scrollIntoView();
    });
    set.addEventListener('change', e => { from = e.target.value; start(); });
    start();
  }
}
