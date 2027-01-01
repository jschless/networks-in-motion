/* The shared figure kit. Nothing in here knows about OSPF.
   Topology and Ladder are stages. Player is the transport plus the lanes every figure ends with. */
(function (root) {
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const lerp = (a, b, p) => a + (b - a) * p;
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, kids = '') => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    e.innerHTML = kids;
    return e;
  };
  const onSize = (node, fn) => {
    let w = 0;
    const ro = new ResizeObserver(() => { const n = node.clientWidth; if (n && n !== w) { w = n; fn(n); } });
    ro.observe(node);
  };

  /* Marks. A control-plane message is a labelled slip. A data packet is a dot. */
  const slip = (x, y, text, o = {}) => {
    const w = text.length * 7.4 + 12;
    return `<g transform="translate(${x} ${y})"${o.key ? ` data-key="${o.key}"` : ''} class="slip${o.hollow ? ' hollow' : ''}"><rect x="${-w / 2}" y="-10" width="${w}" height="20" rx="3"/><text y="4.5">${esc(text)}</text></g>`;
  };
  const dot = (x, y, key) => `<circle${key ? ` data-key="${key}"` : ''} class="dot" cx="${x}" cy="${y}" r="6"/>`;
  const cross = (x, y, r = 7) => `<path class="cross" d="M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}"/>`;

  /* Routers are circles, hosts are squares. Click a router to look inside it, click a link to act on it. */
  class Topology {
    constructor(host, { nodes, links, hosts = [], onNode, onLink, onPacket, zones = [], linkVerb = 'Select' }) {
      Object.assign(this, { host, nodes, links, hosts, onNode, onLink, onPacket, zones, linkVerb, view: null });
      this.svg = el('svg', { class: 'topo', role: 'group' });
      host.append(this.svg);
      /* Packets are redrawn every frame, so catch the press, not the click. */
      this.svg.addEventListener('pointerdown', e => { const m = e.target.closest('[data-key]'); if (m && this.onPacket) this.onPacket(m.dataset.key); });
      onSize(host, w => { this.w = w; this.build(); if (this.view) this.update(this.view); });
    }
    pos(id) { const n = this.nodes[id] || this.hosts.find(h => h.id === id); return { x: n.x * this.w, y: n.y * this.h }; }
    build() {
      const { w } = this, h = (this.h = Math.max(290, Math.min(400, w * 0.56))), r = (this.r = w < 480 ? 18 : 23);
      this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      this.svg.style.height = h + 'px';
      this.svg.innerHTML = '';
      this.L = {}; this.N = {}; this.barHTML = '';
      const layer = c => { const g = el('g', { class: c }); this.svg.append(g); return g; };
      this.Z = {};
      const zl = layer('zones');
      for (const z of this.zones) { const g = el('g', {}, `<rect x="${z.x0 * w + 2}" y="2" width="${(z.x1 - z.x0) * w - 4}" height="${h - 4}"/><text x="${((z.x0 + z.x1) / 2) * w}" y="22">${esc(z.label)}</text>`); zl.append(g); this.Z[z.id] = g; }
      const bands = layer('bands'), lines = layer('lines'), tags = layer('tags');
      this.bars = layer('bars');
      this.moving = layer('moving');
      const nodes = layer('nodes');
      for (const t of this.hosts) {
        const a = this.pos(t.id), b = this.pos(t.at || t.id);
        lines.append(el('line', { class: 'link', x1: a.x, y1: a.y, x2: b.x, y2: b.y }));
        nodes.append(el('g', { class: 'host', transform: `translate(${a.x} ${a.y})` }, `<rect x="-12" y="-12" width="24" height="24"/><text y="5">${esc(t.id)}</text>`));
      }
      for (const l of this.links) {
        const a = this.pos(l.a), b = this.pos(l.b), at = { x1: a.x, y1: a.y, x2: b.x, y2: b.y }, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const band = el('line', { class: 'hl', ...at });
        const g = this.onLink ? el('g', { class: 'linkbox', role: 'button', tabindex: 0 }) : el('g');
        const line = el('line', { class: 'link', ...at });
        if (this.onLink) g.append(el('line', { class: 'hit', ...at }));
        g.append(line);
        const tag = el('g', { class: 'cost', transform: `translate(${mx} ${my})` });
        bands.append(band); lines.append(g); tags.append(tag);
        if (this.onLink) g.addEventListener('click', () => this.onLink(l.id));
        if (this.onLink) g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.onLink(l.id); } });
        this.L[l.id] = { band, g, line, tag, mx, my, l };
      }
      for (const id in this.nodes) {
        const p = this.pos(id), up = this.nodes[id].up;
        const g = el('g', { class: 'node', role: 'button', tabindex: 0, transform: `translate(${p.x} ${p.y})` },
          (this.nodes[id].ap ? `<path class="halo" d="M0 ${-r - 12}L${r + 15} 0L0 ${r + 12}L${-r - 15} 0Z"/><path class="disc" d="M0 ${-r - 4}L${r + 7} 0L0 ${r + 4}L${-r - 7} 0Z"/>` : this.nodes[id].sw ? `<rect class="halo" x="${-r - 9}" y="${-r * 0.7 - 5}" width="${2 * r + 18}" height="${r * 1.4 + 10}" rx="5"/><rect class="disc" x="${-r - 4}" y="${-r * 0.7}" width="${2 * r + 8}" height="${r * 1.4}" rx="3"/>` : `<circle r="${r + 5}" class="halo"/><circle r="${r}" class="disc"/>`) + `<text y="5">${id}</text><text class="badge" y="${up ? -r - 11 : r + 21}"></text>`);
        g.addEventListener('click', () => this.onNode(id));
        g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.onNode(id); } });
        nodes.append(g);
        this.N[id] = { g, badge: g.querySelector('.badge') };
      }
    }
    linkId(a, b) { return this.L[a + '-' + b] ? a + '-' + b : b + '-' + a; }
    /* view: {links:{id:{cut,band,sel,cost}}, nodes:{id:{badge,tone,sel}}, moving:[{kind,from,to,p,text,hollow,lost}]} */
    update(view) {
      this.view = view;
      if (!this.L) return;
      for (const id in this.L) {
        const e = this.L[id], v = view.links[id] || {};
        e.band.classList.toggle('on', !!v.band);
        e.g.classList.toggle('sel', !!v.sel);
        e.line.classList.toggle('cut', !!v.cut);
        const key = v.cut ? 'x' : String((this.w < 480 && v.short) || (v.cost ?? ''));
        if (e.key !== key) {
          e.key = key;
          e.tag.innerHTML = v.cut ? cross(0, 0, 9) : !key ? '' : `<rect x="${-key.length * 4 - 6}" y="-10" width="${key.length * 8 + 12}" height="20"/><text y="5">${esc(key)}</text>`;
          if (this.onLink) e.g.setAttribute('aria-label', `${v.cut ? 'Restore' : this.linkVerb} link ${e.l.a} to ${e.l.b}, ${v.cut ? 'down' : 'cost ' + key}`);
        }
      }
      /* A blocked port is a choice, not a failure, so it is a solid bar across the link at that end. */
      const bars = Object.keys(this.L).flatMap(id => ((view.links[id] || {}).block || []).map(n => { const l = this.L[id].l, a = this.pos(n), b = this.pos(l.a === n ? l.b : l.a), d = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / d, uy = (b.y - a.y) / d, x = a.x + ux * (this.r + 17), y = a.y + uy * (this.r + 17);
        return `<line x1="${x - uy * 12}" y1="${y + ux * 12}" x2="${x + uy * 12}" y2="${y - ux * 12}"/>`; })).join('');
      if (this.barHTML !== bars) this.bars.innerHTML = this.barHTML = bars;
      for (const id in this.Z) this.Z[id].setAttribute('class', 'zone' + ((view.zones || []).includes(id) ? ' on' : ''));
      for (const id in this.N) {
        const e = this.N[id], v = view.nodes[id] || {};
        e.g.setAttribute('class', `node ${v.tone || ''} ${v.sel ? 'sel' : ''}`);
        if (e.badge.textContent !== (v.badge || '')) e.badge.textContent = v.badge || '';
        e.g.setAttribute('aria-label', `Look inside ${id}${v.badge ? ', ' + v.badge : ''}`);
      }
      const at = [];
      /* A packet with nowhere to go is a mistake in the figure. Leave it out, so that playback goes on, and say so. */
      const known = m => { const ok = [m.from, m.to].every(x => this.nodes[x] || this.hosts.some(h => h.id === x)); if (!ok) console.warn(`No such place: ${m.from} to ${m.to}`); return ok; };
      this.moving.innerHTML = (view.moving || []).filter(known).map(m => {
        const a = this.pos(m.from), b = this.pos(m.to), d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        let x = lerp(a.x, b.x, m.p), y = lerp(a.y, b.y, m.p);
        if (m.kind === 'slip') {
          x -= ((b.y - a.y) / d) * 13; y += ((b.x - a.x) / d) * 13;
          const text = this.w < 480 ? m.short || m.text : m.text;
          at.push([x, y, String(text).length * 4 + 14]);
          return slip(x, y, text, m);
        }
        return m.lost ? cross(x, y, 6) : dot(x, y, m.key);
      }).join('');
      /* A slip hides the link label it passes, so the two never overprint. A cross stays: it is a failure, not a label. */
      for (const id in this.L) { const e = this.L[id], hide = e.key !== 'x' && at.some(([x, y, w]) => Math.abs(x - e.mx) < w + String(e.key || '').length * 4 && Math.abs(y - e.my) < 20); e.tag.style.visibility = hide ? 'hidden' : ''; }
    }
  }

  /* Two or more parties, time running down the page. Hosts and servers in `boxes` are drawn as squares.
     `boxes` can also be a map from id to 'host', 'sw' (switch or controller) or 'ap'. */
  class Ladder {
    constructor(host, ids, onPacket, boxes = []) {
      this.host = host; this.ids = ids; this.shape = Array.isArray(boxes) ? Object.fromEntries(boxes.map(b => [b, 'host'])) : boxes;
      this.svg = el('svg', { class: 'ladder', role: 'img' });
      host.append(this.svg);
      this.svg.addEventListener('pointerdown', e => { const m = e.target.closest('[data-key]'); if (m) onPacket(m.dataset.key); });
      onSize(host, w => { this.w = w; if (this.args) this.update(...this.args); });
    }
    update(ev, pos, pick) {
      this.args = [ev, pos, pick];
      if (!this.w) return;
      const { w } = this, gap = 34, top = 44, h = top + Math.max(9, ev.length) * gap + 6, many = this.ids.length > 2, side = many ? Math.max(48, w * 0.1) : Math.max(76, w * 0.19);
      const xs = Object.fromEntries(this.ids.map((id, i) => [id, side + (i * (w - 2 * side)) / (this.ids.length - 1)])), [A] = this.ids;
      this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      this.svg.style.height = h + 'px';
      let out = '', prev = Object.fromEntries(this.ids.map(id => [id, '']));
      const n = Math.floor(pos), y = i => top + 12 + i * gap;
      for (const id of this.ids) out += `<line class="life" x1="${xs[id]}" x2="${xs[id]}" y1="${top}" y2="${h}"/>`;
      ev.forEach((e, i) => {
        if (i > n) return;
        const p = i < n ? 1 : Math.min(1, (pos - n) / 0.6);
        if (e.from) {
          const x0 = xs[e.from], x1 = lerp(x0, xs[e.to], (e.drop ? 0.93 : 1) * p), y0 = y(i), y1 = y0 + 13 * p, dir = x1 > x0 ? 1 : -1;
          out += `<g data-key="${i}" class="hop${String(i) === pick ? ' sel' : ''}${e.data ? ' data' : ''}"><line class="hit" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/><line class="msg" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/>`;
          if (p === 1) out += e.drop ? cross(x1, y1, 6) : `<path class="tip" d="M${x1} ${y1}l${-9 * dir} -6v10z"/>`;
          out += `<text class="say" x="${(xs[e.from] + xs[e.to]) / 2}" y="${y0 - 2}">${esc((w < 480 && e.short) || e.label)}</text></g>`;
        }
        if (p === 1) for (const id of this.ids) if ((e.state?.[id] ?? prev[id]) !== prev[id]) {
          const yy = y(i) + (e.from ? 13 : 0) + (many ? 12 : 0), left = id === A && !many;
          out += `<circle class="turn" cx="${xs[id]}" cy="${yy}" r="4.5"/><text class="st" x="${xs[id] + (left ? -11 : 11)}" y="${yy + 4.5}" text-anchor="${left ? 'end' : 'start'}">${esc(e.state[id])}</text>`;
          prev[id] = e.state[id];
        }
      });
      for (const id of this.ids) out += `<g class="node" transform="translate(${xs[id]} 24)">${this.shape[id] === 'ap' ? '<path class="disc" d="M0 -22L30 0L0 22L-30 0Z"/>' : this.shape[id] ? `<rect class="disc" x="${-Math.max(19, id.length * 4.4 + 8)}" y="-17" width="${2 * Math.max(19, id.length * 4.4 + 8)}" height="34"${this.shape[id] === 'sw' ? ' rx="6"' : ''}/>` : '<circle r="19" class="disc"/>'}<text y="5">${esc(id)}</text></g>`;
      this.svg.innerHTML = out;
      this.svg.setAttribute('aria-label', `Messages between ${this.ids.join(', ')} so far: ${ev.slice(0, n + 1).filter(e => e.from).map(e => `${e.from} sends ${e.label}${e.drop ? ' (dropped)' : ''}`).join('; ')}`);
    }
  }

  /* Transport and lanes. A model is {duration, stops:[t], lanes:[{label,segs:[{a,b,kind,text}],ticks:[t]}], axis:[{t,text}], draw(t, playing)}.
     Optional pace(t) slows playback where a short moment needs longer to read. The lanes stay to scale. */
  class Player {
    constructor(host, name) {
      this.host = host; this.t = 0; this.speed = 1; this.on = false;
      host.innerHTML = `<div class="keys"><button type="button" class="play" id="${name}-play">Play</button>
        <button type="button" id="${name}-back" aria-label="Previous step">Back</button><button type="button" id="${name}-next" aria-label="Next step">Step</button>
        <button type="button" id="${name}-speed" aria-label="Playback speed">1×</button></div>
        <div class="lanes"><svg aria-hidden="true"></svg><input type="range" id="${name}-scrub" min="0" step="0.01" aria-label="Position in time"></div>`;
      [this.bPlay, this.bBack, this.bNext, this.bSpeed] = host.querySelectorAll('button');
      this.svg = host.querySelector('svg'); this.range = host.querySelector('input');
      this.bPlay.onclick = () => (this.on ? this.pause() : this.play());
      this.bBack.onclick = () => { this.pause(); this.seek([...this.m.stops].reverse().find(s => s < this.t - 0.02) ?? 0); };
      this.bNext.onclick = () => { const s = this.m.stops.find(x => x > this.t + 0.02) ?? this.m.duration; calm.matches ? (this.pause(), this.seek(s)) : this.play(s); };
      this.bSpeed.onclick = () => { this.speed = { 1: 0.5, 0.5: 0.25, 0.25: 2, 2: 1 }[this.speed]; this.bSpeed.textContent = ({ 0.5: '½', 0.25: '¼' }[this.speed] || this.speed) + '×'; };
      this.range.oninput = () => { this.pause(); this.seek(+this.range.value); };
      onSize(host.querySelector('.lanes'), w => { this.w = w; if (this.m) this.lanes(); });
    }
    load(model, t = 0) { this.pause(); this.m = model; this.range.max = model.duration; if (this.w) this.lanes(); this.seek(t); }
    play(until) {
      if (calm.matches && until === undefined) { this.bNext.onclick(); return; }
      if (this.t >= this.m.duration - 0.01) this.t = 0;
      this.until = until ?? this.m.duration; this.on = true; this.bPlay.textContent = 'Pause';
      let last = performance.now();
      cancelAnimationFrame(this.raf);
      const tick = now => {
        if (!this.on) return;
        /* A figure that asks for reading time holds here until its sentence has been up long enough. */
        const real = Math.max(0, Math.min(100, now - last)) / 1000; this.shown = (this.shown || 0) + real * this.speed;
        if (this.hold > 0) { this.hold -= real * this.speed; last = now; this.raf = requestAnimationFrame(tick); return; }
        this.was = this.t;
        this.t = Math.min(this.until, this.t + (Math.max(0, Math.min(100, now - last)) / 1000) * this.speed * (this.m.pace ? this.m.pace(this.t) : 1)); last = now;
        if (this.t >= this.until) this.pause();
        this.show();
        if (this.on) this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    }
    pause() { this.on = false; this.hold = 0; cancelAnimationFrame(this.raf); this.bPlay.textContent = 'Play'; }
    seek(t) { this.t = Math.max(0, Math.min(this.m.duration, t)); this.show(); }
    x(t) { return this.pad + (t / this.m.duration) * (this.w - this.pad); }
    show() {
      this.range.value = this.t;
      if (this.head) { const x = this.x(this.t); this.head.setAttribute('transform', `translate(${x} 0)`); }
      this.m.draw(this.t, this.on);
    }
    lanes() {
      const { m, w } = this, row = 24, pad = (this.pad = 54), H = m.lanes.length * row + 26;
      this.host.style.setProperty('--pad', pad + 'px');
      let out = '';
      m.lanes.forEach((ln, i) => {
        const y = i * row;
        out += `<text class="lab" x="0" y="${y + 16}">${esc(ln.label)}</text><line class="base" x1="${pad}" x2="${w}" y1="${y + 12}" y2="${y + 12}"/>`;
        let words = '';
        for (const s of ln.segs) {
          const a = this.x(s.a), b = this.x(s.b);
          out += `<rect class="seg ${s.kind}" x="${a}" y="${y + 3}" width="${Math.max(2, b - a)}" height="18"/>`;
          if (s.text && b - a > s.text.length * 7 + 8) words += `<text class="segt ${s.kind}" x="${a + 6}" y="${y + 16.5}">${esc(s.text)}</text>`;
        }
        for (const t of ln.ticks || []) out += `<rect class="tick" x="${this.x(t) - 2.5}" y="${y + 3}" width="5" height="18"/>`;
        out += words;
      });
      let edge = -99;
      for (const a of m.axis) {
        const half = a.text.length * 3.6, x = Math.min(w - half, Math.max(pad + half, this.x(a.t)));
        if (x - half < edge + 10) continue;
        edge = x + half;
        out += `<line class="base" x1="${this.x(a.t)}" x2="${this.x(a.t)}" y1="${H - 26}" y2="${H - 20}"/><text class="ax" x="${x}" y="${H - 6}">${esc(a.text)}</text>`;
      }
      out += `<g class="head"><line y1="0" y2="${H - 24}"/><path d="M-6 0h12l-6 8z"/></g>`;
      this.svg.setAttribute('viewBox', `0 0 ${w} ${H}`); this.svg.style.height = H + 'px';
      this.svg.innerHTML = out; this.head = this.svg.querySelector('.head');
      this.head.setAttribute('transform', `translate(${this.x(this.t)} 0)`);
    }
  }

  /* The packet view: a list to pick from, the decoded fields, and the bytes. Point at either side and the other lights up. */
  class Inspector {
    constructor(host, name, onPick) {
      Object.assign(this, { host, onPick, flips: {}, field: null });
      host.innerHTML = `<div class="plist"><h4>Packets</h4><ul></ul></div><div class="ptree"></div><div class="pbytes"><div class="phead"><h4>Bytes</h4><button type="button" id="${name}-copy">Copy</button></div><pre></pre><p class="note"></p></div>`;
      [this.ul, this.tree, this.pre, this.note, this.copy] = ['ul', '.ptree', 'pre', '.note', 'button'].map(q => host.querySelector(q));
      this.ul.addEventListener('click', e => { const b = e.target.closest('button'); if (b) onPick(b.dataset.k); });
      const over = e => { const f = e.target.closest('[data-f]'); if (f && this.field !== +f.dataset.f) this.light(+f.dataset.f); };
      for (const n of [this.tree, this.pre]) { n.addEventListener('pointerover', over); n.addEventListener('click', over); n.addEventListener('focusin', over); }
      this.tree.addEventListener('toggle', e => { const d = e.target; if (d.dataset.n) this.flips[d.dataset.n] = d.open; }, true);
      this.copy.onclick = async () => { try { await navigator.clipboard.writeText(Wire.dump(this.packet.bytes)); this.copy.textContent = 'Copied'; } catch { this.copy.textContent = 'Copy blocked'; } setTimeout(() => (this.copy.textContent = 'Copy'), 1500); };
      onSize(this.pre, () => this.packet && this.hex());
    }
    /* items: [{key, text, sub}]. make() builds the packet only when the choice changes. */
    show(items, key, make, id = key) {
      const had = this.ul.contains(document.activeElement);
      setHTML(this.ul, items.map(i => `<li><button type="button" data-k="${esc(i.key)}" aria-pressed="${i.key === key}"><b>${esc(i.text)}</b><span>${esc(i.sub)}</span></button></li>`).join('') || '<li class="none">Nothing on the wire yet.</li>');
      if (had) this.ul.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true });
      if (id === this.id) return;
      this.id = id; this.packet = key === undefined ? null : make();
      if (!this.packet) { this.tree.innerHTML = ''; this.pre.textContent = ''; setHTML(this.note, ''); return; }
      let n = 0;
      this.fields = this.packet.layers.flatMap(l => l.fields);
      this.tree.innerHTML = this.packet.layers.map(l => `<details data-n="${esc(l.name)}" ${this.flips[l.name] ?? l.open ? 'open' : ''}><summary><b>${esc(l.name)}</b> ${esc(l.sum)}</summary>${l.fields.map(f => `<button type="button" class="fld" data-f="${n++}"><span>${esc(f.n)}</span><span>${esc(f.v)}</span></button>`).join('')}</details>`).join('');
      this.hex();
      const i = this.fields.findIndex(f => f.n === this.packet.focus);
      const d = this.tree.querySelector(`[data-f="${i}"]`)?.closest('details'); if (d) d.open = true;
      this.light(Math.max(0, i));
    }
    hex() {
      const per = this.pre.clientWidth < 440 ? 8 : 16, b = this.packet.bytes, own = [];
      this.fields.forEach((f, i) => { for (let k = 0; k < f.l; k++) own[f.o + k] = i; });
      this.pre.innerHTML = b.map((x, i) => (i % per ? '' : (i ? '\n' : '') + `<i>${i.toString(16).padStart(4, '0')}</i>`) + `<span data-f="${own[i]}">${x.toString(16).padStart(2, '0')}</span>`).join('');
      if (this.field !== null) this.light(this.field);
    }
    light(i) {
      this.field = i;
      for (const e of this.host.querySelectorAll('.lit')) e.classList.remove('lit');
      for (const e of this.host.querySelectorAll(`[data-f="${i}"]`)) e.classList.add('lit');
      const f = this.fields[i]; if (!f) return;
      setHTML(this.note, `<b>${esc(f.n)}</b>, ${f.l} byte${f.l > 1 ? 's' : ''}. ${esc(f.note)}`);
    }
  }

  const setHTML = (node, html) => { if (node._h !== html) { node._h = html; node.innerHTML = html; } };
  /* rows: [{cells:[text], hot, sel}] */
  const table = (head, rows) => `<table><thead><tr>${head.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r =>
    `<tr class="${r.hot ? 'hot' : ''} ${r.sel ? 'sel' : ''}">${r.cells.map((c, i) => (i ? `<td>${esc(c)}</td>` : `<th scope="row">${esc(c)}</th>`)).join('')}</tr>`).join('')}</tbody></table>`;
  const cli = (prompt, cmd, lines) => `<b>${esc(prompt)}#</b> ${esc(cmd)}\n${lines.map(l => (l.hot ? `<mark>${esc(l.text)}</mark>` : esc(l.text))).join('\n')}`;
  const choices = (host, onPick) => host.addEventListener('change', e => onPick(e.target.name, e.target.value));

  /* Every figure has the same parts in the same order. The page supplies <div class="body" id="NAME">. */
  const mount = (name, { wire = true, read = false, side = `<div class="side" id="${name}-table"></div>`, tall = false } = {}) => {
    const b = document.getElementById(name); if (!b) return null;
    b.innerHTML = `<div class="stage" id="${name}-stage"></div><p class="say" id="${name}-say"></p>${side}<div class="player" id="${name}-player"></div>${wire ? `<div class="wire" id="${name}-wire"></div>` : ''}<pre class="cli${tall ? ' tall' : ''}" id="${name}-cli" tabindex="0" aria-label="Device output"></pre>`;
    const $ = k => document.getElementById(`${name}-${k}`), player = new Player($('player'), name);
    const say = (text, playing) => {
      /* A running counter is one sentence whose numbers change. It doesn't hold the figure up each time. */
      const digits = x => x.replace(/\d+([.,]\d+)*/g, '#'), counts = read === 'counter' && digits($('say').textContent) === digits(text);
      if (read && !counts && $('say').textContent !== text) {
        const need = 0.4 + $('say').textContent.split(' ').length * 0.17;
        if (playing && player.on && $('say').textContent && player.shown < need) { player.hold = need - player.shown; player.t = player.was; return; }
        player.shown = 0;
      }
      $('say').setAttribute('aria-live', playing ? 'off' : 'polite'); setHTML($('say'), esc(text)); };
    /* A chosen packet stays open until time moves. */
    let pick = null, at = -1;
    const choose = k => { player.pause(); pick = String(k); at = player.t; player.show(); };
    const inspector = wire && new Inspector($('wire'), name, choose);
    const packets = (list, make, scope, fallback) => { if (Math.abs(player.t - at) > 1e-6) pick = null; const key = list.some(i => i.key === pick) ? pick : fallback ?? list[0]?.key; inspector.show(list, key, () => make(key), key && scope + '|' + key); return key; };
    return { $, player, say, choose, packets, table: h => setHTML($('table'), h), cli: h => setHTML($('cli'), h), set: fn => choices($('set'), (k, v) => fn(k.slice(name.length + 1), v)) };
  };

  root.Kit = { mount, esc, Topology, Ladder, Player, Inspector, setHTML, table, cli, choices };
})(self);
