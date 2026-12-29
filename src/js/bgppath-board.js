/* Paths fall through rows of a decision. One column per path, one row per step.
   A path that is out stops at a solid bar. The winner is yellow. Rows under the decision are pale: nobody looked at them. */
(function (root) {
  const { esc } = Kit, HEAD = 80, END = 28;
  class Board {
    /* row: the height of a row. onCell(path, row) when a value is picked. row is null for the head of a column. */
    constructor(stage, { cols, onCell, label, row = 31 }) {
      Object.assign(this, { cols, onCell, row });
      this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); this.svg.setAttribute('class', 'topo'); this.svg.setAttribute('role', 'group'); this.svg.setAttribute('aria-label', label); stage.append(this.svg);
      const pick = e => { const g = e.target.closest('[data-cell]'); if (!g) return false; const [c, r] = g.dataset.cell.split('.'); onCell(c, r || null); return true; };
      this.svg.addEventListener('click', pick); this.svg.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && pick(e)) e.preventDefault(); });
      let w = 0; new ResizeObserver(() => { const n = stage.clientWidth; if (n && n !== w) { w = this.w = n; if (this.view) this.update(this.view); } }).observe(stage);
    }
    /* view: { rows: [{ id, name, short, cells: { A: { text, short, sel, edit } } }], heads: { A: [line, line] }, now, stop: { A: row }, best, end }
       now: the row being looked at, −1 before the start. stop: the row where a path went out. end: the text under the deciding row. */
    update(view) {
      this.view = view; const { w, row: ROW } = this; if (!w) return;
      const tight = w < 520, L = tight ? 84 : 158, cw = (w - L - 6) / this.cols.length, { rows, now, best } = view, done = best !== undefined, H = HEAD + rows.length * ROW + END + 6;
      /* The line runs down the left of its column and the values stand beside it. */
      const x = i => L + cw * i + (tight ? 10 : 24), y = r => HEAD + r * ROW + (done && r > now ? END : 0), r = tight ? 15 : 18; let out = '', cells = '';
      this.cols.forEach((c, i) => {
        const at = view.stop[c], last = at ?? now, y1 = y(Math.max(-1, last)) + (last < 0 ? 24 : ROW - 5);
        if (done && best === c) out += `<line class="hl on" x1="${x(i)}" x2="${x(i)}" y1="${r + 6}" y2="${y(now) + ROW - 4}"/>`;
        out += `<line class="link" x1="${x(i)}" x2="${x(i)}" y1="${r}" y2="${done && best === c ? y(now) + ROW - 4 : y1}"/>`;
        if (at !== undefined) out += `<g class="bars"><line x1="${x(i) - 9}" x2="${x(i) + 9}" y1="${y1}" y2="${y1}"/></g>`;
        const [h1, h2] = view.heads[c];
        const cx = x(i) + (tight ? 7 : 0), tx = tight ? x(i) - 6 : x(i) - 18;
        cells += `<g class="node ${best === c ? 'done' : ''}" role="button" tabindex="0" data-cell="${c}" aria-label="Path ${c}, ${esc(h1)} ${esc(h2)}"><circle class="halo" cx="${cx}" cy="${r + 6}" r="${r + 4}"/><circle class="disc" cx="${cx}" cy="${r + 6}" r="${r}"/><text x="${cx}" y="${r + 11}">${c}</text><rect x="${tx - 1}" y="${2 * r + 10}" width="${Math.min(cw - 2, 66)}" height="32" style="fill:var(--wash)"/><text class="badge" x="${tx}" y="${2 * r + 22}" style="text-anchor:start">${esc(h1)}</text><text class="badge" x="${tx}" y="${2 * r + 37}" style="text-anchor:start">${esc(h2)}</text></g>`;
      });
      rows.forEach((row, k) => {
        const mid = y(k) + ROW / 2, cur = k === now, dim = k > now;
        out += `<line class="base" x1="0" x2="${w}" y1="${y(k)}" y2="${y(k)}"/>`;
        if (cur) out += `<rect x="0" y="${y(k) + 1}" width="${L - 6}" height="${ROW - 2}" style="fill:var(--ink)"/>`;
        out += `<text x="8" y="${mid + 5}" style="text-anchor:start;font-weight:${cur ? 700 : 400};fill:var(--${cur ? 'bg' : dim && done ? 'soft' : 'ink'})">${esc(tight ? row.short : row.name)}</text>`;
        this.cols.forEach((c, i) => {
          const v = row.cells[c]; if (!v) return; const text = String((tight && v.short) || v.text), gone = view.stop[c] !== undefined && view.stop[c] < k, tx = x(i) + (tight ? 11 : 16), tw = Math.min(cw - (tight ? 16 : 24), Math.max(26, text.length * (tight ? 7.2 : 7.8) + 6));
          const inner = `${v.sel ? `<rect x="${tx - 5}" y="${mid - 12}" width="${tw + 6}" height="24" rx="3" style="fill:none;stroke:var(--ink);stroke-width:2"/>` : ''}<text x="${tx}" y="${mid + 5}" style="text-anchor:start;font-size:${tight ? 13 : 14}px;font-weight:${!gone && k <= now ? 700 : 400};fill:var(--${gone || dim ? 'soft' : 'ink'})">${esc(text)}</text>`;
          cells += v.edit ? `<g class="node" role="button" tabindex="0" data-cell="${c}.${row.id}" aria-label="${esc(row.name)} of path ${c}: ${esc(v.text)}. Select to change" ${v.sel ? 'aria-pressed="true"' : ''}><rect class="halo" x="${tx - 6}" y="${mid - 13}" width="${tw + 8}" height="26" rx="4" style="pointer-events:all"/>${inner}</g>` : `<g>${inner}</g>`;
        });
      });
      if (done && view.end) out += `<line class="base" x1="0" x2="${w}" y1="${y(now) + ROW}" y2="${y(now) + ROW}"/><text x="8" y="${y(now) + ROW + 19}" style="text-anchor:start;font-weight:700">${esc(tight ? view.endShort || view.end : view.end)}</text>`;
      const html = out + cells; if (html === this.html) return;
      const held = this.svg.contains(document.activeElement) && document.activeElement.dataset.cell;
      this.html = html; this.svg.setAttribute('viewBox', `0 0 ${w} ${H}`); this.svg.style.height = H + 'px'; this.svg.innerHTML = html;
      if (held) this.svg.querySelector(`[data-cell="${held}"]`)?.focus({ preventScroll: true });
    }
  }
  root.BgpPathBoard = Board;
})(self);
