/* Wireless stages. Floor is a plan in metres with coverage outlines. Band is the strip of channels under it.
   The marks keep their meaning: teal is data, magenta is control, a cross is a loss. Channels are named, never coloured. */
(function (root) {
  const { esc } = Kit, NS = 'http://www.w3.org/2000/svg', R = Radio;
  const svgIn = (host, cls) => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('class', cls); host.append(s); return s; };
  const sized = (host, fn) => { let w = 0; new ResizeObserver(() => { const n = host.clientWidth; if (n && n !== w) { w = n; fn(n); } }).observe(host); };
  let count = 0;

  /* `over` is an empty group between the walls and the marks, for a figure's own drawing. Multiply metres by `k`.
     An AP is a diamond, a client is a square. Both can be dragged, or moved with the arrow keys. */
  class Floor {
    constructor(host, { size, walls, onMove }) {
      Object.assign(this, { size, walls, onMove, id: 'floor' + ++count });
      this.svg = svgIn(host, 'floor'); this.svg.setAttribute('role', 'group');
      this.svg.innerHTML = `<clipPath id="${this.id}"><rect/></clipPath><g clip-path="url(#${this.id})"><g class="heard"></g><g class="edge"></g></g><g class="walls"></g><g class="over"></g><g class="beam"></g><g class="things"></g>`;
      [this.heard, this.edge, this.wallG, this.over, this.beam, this.things] = ['heard', 'edge', 'walls', 'over', 'beam', 'things'].map(c => this.svg.querySelector('.' + c));
      const go = (id, x, y) => onMove(id, Math.max(1.5, Math.min(size.w - 1.5, Math.round(x * 2) / 2)), Math.max(1.5, Math.min(size.h - 1.5, Math.round(y * 2) / 2)));
      let held = null;
      this.svg.addEventListener('pointerdown', e => { const g = e.target.closest('[data-id]'); if (!g) return; held = g.dataset.id; this.svg.setPointerCapture(e.pointerId); g.focus({ preventScroll: true }); e.preventDefault(); });
      this.svg.addEventListener('pointermove', e => { if (!held) return; const b = this.svg.getBoundingClientRect(); go(held, (e.clientX - b.left) / this.k, (e.clientY - b.top) / this.k); });
      for (const t of ['pointerup', 'pointercancel']) this.svg.addEventListener(t, () => (held = null));
      this.svg.addEventListener('keydown', e => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], g = e.target.closest('[data-id]'); if (!d || !g) return; e.preventDefault(); const p = this.view.things[g.dataset.id]; go(g.dataset.id, p.x + d[0], p.y + d[1]); });
      sized(host, w => { this.w = w; this.k = w / size.w; if (this.view) { const v = this.view, l = this.live; this.view = null; this.set(v); this.update(l); } });
    }
    path(from, level) { return 'M' + R.contour(from, level, this.walls).map(p => `${(p.x * this.k).toFixed(1)} ${(p.y * this.k).toFixed(1)}`).join('L') + 'Z'; }
    /* view: {things: {id: {x, y, dbm, ap, note, name}}}. Call it when something moved. */
    set(view) {
      this.view = view; if (!this.k) return;
      const { k, size } = this, H = size.h * k, X = n => (n * k).toFixed(1), T = view.things;
      this.svg.setAttribute('viewBox', `0 0 ${this.w} ${H}`); this.svg.style.height = H + 'px';
      const c = this.svg.querySelector('clipPath rect'); c.setAttribute('width', this.w); c.setAttribute('height', H);
      this.wallG.innerHTML = `<rect x="1.5" y="1.5" width="${this.w - 3}" height="${H - 3}"/>` + this.walls.map(w => `<line class="${w.db >= 8 ? 'thick' : ''}" x1="${X(w.x1)}" y1="${X(w.y1)}" x2="${X(w.x2)}" y2="${X(w.y2)}"/>`).join('');
      this.shape = {}; let edges = '';
      for (const id in T) { this.shape[id] = this.path(T[id], R.SENSE); if (T[id].ap) edges += `<path class="good" d="${this.path(T[id], R.GOOD)}"/>`; }
      this.edge.innerHTML = edges;
      const focus = document.activeElement?.closest?.('.floor') === this.svg ? document.activeElement.dataset.id : null, r = this.w < 480 ? 11 : 14, d = this.w < 480 ? 21 : 27;
      this.things.innerHTML = Object.entries(T).map(([id, o]) => { const t = o.ap && this.w < 480 ? { ...o, note: '' } : o, below = t.y * k + r + 20 < H, y = below ? (t.ap ? d + 15 : r + 16) : -(t.ap ? d + 7 : r + 7), half = String(t.note || '').length * 3.7 + 4, x = Math.max(half - t.x * k, Math.min(this.w - half - t.x * k, 0));
        return `<g class="${t.ap ? 'ap' : 'host'}" data-id="${id}" tabindex="0" role="button" aria-label="${esc(`${id}, ${t.note || ''}. Arrow keys move it.`)}" transform="translate(${X(t.x)} ${X(t.y)})"><circle class="grip" r="24"/>${t.ap ? `<path class="disc" d="M0 ${-d}L${d} 0L0 ${d}L${-d} 0Z"/>` : `<rect x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}"/>`}<text y="5">${esc(id)}</text><text class="under" x="${x}" y="${y}">${esc(t.note || '')}</text></g>`; }).join('');
      if (focus) this.things.querySelector(`[data-id="${focus}"]`)?.focus({ preventScroll: true });
    }
    /* live: [{from, to, kind: 'data' | 'ack', lost, p}]. The filled area is everywhere that the sender is heard. */
    update(live = []) {
      this.live = live; if (!this.k || !this.view) return;
      const T = this.view.things, k = this.k;
      Kit.setHTML(this.heard, live.map(x => `<path class="${x.kind}" d="${this.shape[x.from]}"/>`).join(''));
      this.beam.innerHTML = live.map(x => { const a = T[x.from], b = T[x.to], n = 4; let dots = '';
        for (let i = 0; i < n; i++) { const q = ((i / n + x.p * 3) % 1) * 0.94 + 0.03; dots += `<circle class="${x.kind}" cx="${(a.x + (b.x - a.x) * q) * k}" cy="${(a.y + (b.y - a.y) * q) * k}" r="5"/>`; }
        const l = Math.hypot(b.x - a.x, b.y - a.y) || 1, cx = (b.x - ((b.x - a.x) / l) * Math.min(4.5, l / 2)) * k, cy = (b.y - ((b.y - a.y) / l) * Math.min(4.5, l / 2)) * k;
        return `<line class="${x.kind}" x1="${a.x * k}" y1="${a.y * k}" x2="${b.x * k}" y2="${b.y * k}"/>${dots}${x.lost ? `<path class="cross" d="M${cx - 8} ${cy - 8}l16 16m0 -16l-16 16"/>` : ''}`; }).join('');
    }
  }

  /* Channels from left to right. One row for each AP, so an overlap is a box above a box.
     list: 20 MHz channel numbers, and spans name the lowest and highest. Or {lo, hi, marks: [{at, text}]} in MHz, and spans are MHz too. */
  class Band {
    constructor(host, list) { this.list = list; this.svg = svgIn(host, 'band5'); this.svg.setAttribute('role', 'img'); sized(host, w => { this.w = w; if (this.args) this.update(...this.args); }); }
    /* rows: [{id, span: [low, high], on: 'data' | 'ack' | undefined}] */
    update(rows) {
      this.args = [rows]; if (!this.w) return;
      const pad = 54, w = this.w, L = this.list, free = !Array.isArray(L), cw = free ? 0 : (w - pad - 8) / L.length, H = 26 + rows.length * 28 + 6, x = c => (free ? pad + ((c - L.lo) / (L.hi - L.lo)) * (w - pad - 8) : pad + L.indexOf(c) * cw);
      this.svg.setAttribute('viewBox', `0 0 ${w} ${H}`); this.svg.style.height = H + 'px';
      this.svg.setAttribute('aria-label', rows.map(r => `${r.id} uses ${Array.isArray(this.list) ? 'channel ' + (r.span[0] === r.span[1] ? r.span[0] : r.span.join(' and ')) : r.span.join(' to ') + ' MHz'}`).join('. '));
      Kit.setHTML(this.svg, `<text class="lab" x="8" y="18">Channel</text>` + (free ? L.marks.map(m => `<text class="ch" x="${x(m.at)}" y="18">${esc(m.text)}</text><line class="base" x1="${x(m.at)}" x2="${x(m.at)}" y1="26" y2="${H - 4}"/>`) : L.map(c => `<text class="ch" x="${x(c) + cw / 2 + (this.list.indexOf(c) ? 0 : 6)}" y="18">${c}</text><line class="base" x1="${x(c)}" x2="${x(c)}" y1="26" y2="${H - 4}"/>`)).join('') + `<line class="base" x1="${w - 8}" x2="${w - 8}" y1="26" y2="${H - 4}"/>` +
        rows.map((r, i) => { const y = 28 + i * 28, a = x(r.span[0]), b = x(r.span[1]) + cw; return `<text class="lab" x="8" y="${y + 17}">${esc(r.id)}</text><path class="use ${r.on || ''}" d="M${a + 2} ${y + 23}L${a + 9} ${y + 1}H${b - 9}L${b - 2} ${y + 23}Z"/>`; }).join(''));
    }
  }
  root.Floor = Floor; root.Band = Band;
})(self);
