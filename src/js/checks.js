/* Questions. Right answers and the reason for each are in the HTML. */
{
  document.querySelectorAll('.check').forEach(c => c.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    c.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
    c.querySelector('output').textContent = (b.dataset.ok !== undefined ? 'Correct. ' : 'Not quite. ') + b.dataset.why;
  }));
}
