/* Where the airtime of a frame goes, for four sizes of aggregate */
{
  const M = AirtimeBudget, fig = Kit.mount('airtime-budget', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, { esc, setHTML } = Kit, s = { rate: '1201', count: 1, size: 1500 }, ORDER = ['wait', 'pre', 'head', 'data', 'ack', 'end'];
    const FILL = { wait: 'var(--bg)', pre: 'var(--soft)', head: 'var(--data-wash)', data: 'var(--data)', ack: 'var(--ctl)' }, INK = { wait: 'var(--ink)', pre: 'var(--bg)', head: 'var(--ink)', data: 'var(--on-data)', ack: 'var(--on-ctl)' }, SHORT = { wait: 'Waiting', pre: 'Preamble', head: 'Headers', data: 'Data', ack: 'Ack' };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('role', 'img'); svg.style.cssText = 'display:block;width:100%'; $('stage').append(svg);
    let w = 0, now = null; const box = (x, y, len, id, h = 26) => `<rect x="${x.toFixed(1)}" y="${y}" width="${Math.max(1, len).toFixed(1)}" height="${h}" style="fill:${FILL[id]};stroke:var(--ink);stroke-width:1"/>`;
    const paint = () => {
      if (!w || !now) return; const { m, id } = now, pad = 4, W = w - 2 * pad; let x = pad, y = 6, out = '';
      for (const k of ORDER.slice(0, 5)) { const len = 24 + M.NAME[k].length * 7.4; if (x + len > w - pad) { x = pad; y += 24; } out += box(x, y, 14, k, 14) + `<text x="${x + 20}" y="${y + 12}">${M.NAME[k]}</text>`; x += len + 14; }
      y += 34;
      const label = [];
      for (const c of M.COUNTS) {
        const r = M.build({ ...s, want: c }), mine = c === s.count, X = t => pad + (t / r.T) * W, narrow = w < 480;
        out += `<text x="${pad}" y="${y + 12}" style="font-weight:${mine ? 800 : 400}">${r.n < c ? `${c}, but only ${r.n} fit` : `${c} packet${c > 1 ? 's' : ''}${narrow ? '' : ' in one frame'}`}</text><text x="${w - pad}" y="${y + 12}" text-anchor="end" style="font-weight:${mine ? 800 : 400}">${M.mb(r.get)} Mb/s${narrow ? '' : ' delivered'}</text>`;
        for (const p of r.parts) { const a = X(p.a), len = X(p.b) - a, t = SHORT[p.id]; out += box(a, y + 20, len, p.id); if (len > t.length * 7.6 + 10) out += `<text x="${(a + len / 2).toFixed(1)}" y="${y + 38}" text-anchor="middle" style="fill:${INK[p.id]};font-size:13px;font-weight:600">${t}</text>`; }
        if (mine) { const q = r.parts.find(p => p.id === id); if (q) { const a = X(q.a), len = Math.max(5, X(q.b) - a); out += `<rect x="${(a - 1).toFixed(1)}" y="${y + 17}" width="${(len + 2).toFixed(1)}" height="32" style="fill:none;stroke:var(--ink);stroke-width:4"/>`; } }
        label.push(`${r.n} packets: ${M.mb(r.get)} Mb/s, data uses ${M.pc(r.share)} of the time`); y += 66;
      }
      svg.setAttribute('viewBox', `0 0 ${w} ${y - 8}`); svg.style.height = y - 8 + 'px'; svg.setAttribute('aria-label', label.join('. ')); setHTML(svg, out);
    };
    new ResizeObserver(() => { const n = $('stage').clientWidth; if (n && n !== w) { w = n; paint(); } }).observe($('stage'));
    const load = at => {
      const m = M.build({ rate: s.rate, want: s.count, size: s.size }), US = m.T / 40, T = 40, words = id => M.say(m, id).split(' ').length;
      const draw = p => {
        const id = p >= T - 1e-6 ? 'end' : m.parts.findLast(x => x.a <= p * US + 1e-6).id; now = { m, id }; paint();
        fig.say(M.say(m, id), player.on);
        fig.table(Kit.table(['Part', 'Time', 'Share'], [...m.parts.map(x => ({ hot: x.id === id, cells: [M.NAME[x.id], M.us(x.len), M.pc(x.len / m.T)] })), { hot: id === 'end', cells: ['Everything', M.us(m.T), `${M.mb(m.get)} Mb/s`] }]));
        fig.cli(Kit.cli('WLC', 'show ap dot11 5ghz load-info', [{ text: 'AP Name   Channel Utilization (%)   Clients' }, { text: `AP1       ${String(Math.round(100 * m.busy)).padEnd(26)}1` }]));
      };
      const [wait, pre, head, data, ack] = m.parts.map(x => ({ a: x.a / US, b: x.b / US })), step = [50, 100, 200, 500, 1000].find(k => m.T / k <= 7) || 2000, axis = []; for (let x = 0; x < m.T; x += step) axis.push({ t: x / US, text: step >= 500 ? `${x / 1000} ms` : `${x} µs` });
      player.load({ duration: T, stops: [...m.parts.map(x => x.a / US), T], axis, draw,
        lanes: [{ label: 'AP1', segs: [{ ...wait, kind: 'hush', text: 'waits' }, { ...pre, kind: 'done', text: 'preamble' }, { a: head.a, b: data.b, kind: 'done', text: m.n > 1 ? `${m.n} packets` : 'packet' }] }, { label: 'Client', segs: [{ a: ack.a + 16 / US, b: ack.b, kind: 'work', text: '' }] }],
        /* Each part lasts as long as its sentence takes to read. */
        pace: p => { const x = m.parts.findLast(x => x.a <= p * US + 1e-6); return x.len / US / (0.6 + words(x.id) * 0.19); } }, at === 'open' ? T : 0);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = k === 'rate' ? v : +v; load(); player.play(); });
    load('open');
  }
}
