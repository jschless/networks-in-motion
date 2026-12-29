/* Annotated configs. The chosen platform applies to every config in the book and is remembered. */
{
  const all = [...document.querySelectorAll('.cfg')], KEY = 'netbook-platform';
  const pick = os => all.forEach(c => { c.classList.add('live'); c.querySelectorAll('.panel').forEach(p => p.classList.toggle('on', p.dataset.os === os)); c.querySelectorAll('input').forEach(i => (i.checked = i.value === os)); });
  let start = null; try { start = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  pick(['ios', 'junos', 'eos'].includes(start) ? start : 'ios');
  all.forEach(c => {
    c.addEventListener('change', e => { const y = c.getBoundingClientRect().top; pick(e.target.value); scrollBy(0, c.getBoundingClientRect().top - y); try { localStorage.setItem(KEY, e.target.value); } catch { /* storage blocked */ } });
    const b = c.querySelector('.copy');
    b?.addEventListener('click', async () => {
      const text = [...c.querySelectorAll('.panel.on > .lines:first-of-type code')].map(x => x.textContent).join('\n') + '\n';
      try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { b.textContent = 'Copy failed'; }
      setTimeout(() => (b.textContent = 'Copy'), 1500);
    });
  });
}
