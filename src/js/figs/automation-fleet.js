/* One change over twelve routers, batch by batch */
{
  const { FLEET, OLDER, fleet, count } = Automation, fig = Kit.mount('automation-fleet', { read: true, wire: false }), NS = 'http://www.w3.org/2000/svg';
  /* Twelve routers, always four to a row, with a frame around each batch. */
  class Fleet {
    constructor(host, onPick) {
      this.svg = document.createElementNS(NS, 'svg'); this.svg.setAttribute('class', 'topo'); this.svg.setAttribute('role', 'group'); host.append(this.svg); this.onPick = onPick;
      const pick = e => { const g = e.target.closest('[data-d]'); if (g) onPick(g.dataset.d); };
      this.svg.addEventListener('click', pick); this.svg.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e); } });
      new ResizeObserver(() => { const w = host.clientWidth; if (w && w !== this.w) { this.w = w; this.build(); if (this.args) this.update(...this.args); } }).observe(host);
    }
    build() {
      const { w } = this; this.r = w < 480 ? 18 : 23; this.top = 78; this.row = w < 480 ? 88 : 98; const h = this.top + 3 * this.row + 4;
      this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`); this.svg.style.height = h + 'px';
      this.svg.innerHTML = `<g class="zones"></g><g class="host" transform="translate(${w / 2} 22)"><rect x="-26" y="-14" width="52" height="28"/><text y="5">CTL</text></g><g class="nodes">${FLEET.map((d, i) => { const [x, y] = this.at(i); return `<g class="node" data-d="${d}" role="button" tabindex="0" transform="translate(${x} ${y})"><circle class="halo" r="${this.r + 5}"/><circle class="disc" r="${this.r}"/><text y="5">${d}</text><g class="mark"></g><text class="badge" y="${this.r + 21}"></text></g>`; }).join('')}</g><g class="moving"></g>`;
      this.G = Object.fromEntries([...this.svg.querySelectorAll('.node')].map(g => [g.dataset.d, g])); this.frames = '';
    }
    at(i) { return [((i % 4) + 0.5) * (this.w / 4), this.top + Math.floor(i / 4) * this.row + 40]; }
    update(m, e, p, sel) {
      this.args = [m, e, p, sel]; if (!this.G) return;
      const { w, row, top } = this, cw = w / 4; let i = 0;
      const boxes = m.batches.map(B => { const a = i, b = (i += B.length) - 1, r0 = Math.floor(a / 4), r1 = Math.floor(b / 4); return { x: (a % 4) * cw + 3, y: top + r0 * row + 2, w: ((b % 4) - (a % 4) + 1) * cw - 6, h: (r1 - r0 + 1) * row - 6 }; });
      const html = boxes.map((b, k) => `<g class="zone${e.batch === k + 1 && e.kind !== 'end' ? ' on' : ''}"><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="4"/></g>`).join('');
      if (this.frames !== html) this.svg.querySelector('.zones').innerHTML = this.frames = html;
      for (const d of FLEET) {
        const v = e.dev[d], g = this.G[d], busy = e.touch.includes(d) && p < 1, bad = !v.login || !v.users, text = v.cfg === 'half' ? 'half' : !v.login ? 'no login' : !v.users ? 'cut off' : v.cfg;
        g.setAttribute('class', `node ${busy ? 'told' : v.cfg === 'new' && !bad ? 'done' : ''} ${sel === d ? 'sel' : ''}`);
        g.querySelector('.disc').setAttribute('stroke-dasharray', v.cfg === 'half' ? '6 5' : 'none');
        g.querySelector('.badge').textContent = text; g.setAttribute('aria-label', `Look inside ${d}, ${text}`);
        const c = this.r * 0.95; g.querySelector('.mark').innerHTML = bad ? `<path class="cross" d="M${c - 6} ${-c - 6}l12 12m0 -12l-12 12"/>` : '';
      }
      const label = { change: 'change', check: 'login', confirm: 'confirm', undo: 'old config' }[e.kind] && (e.kind === 'check' && m.o.check === 'service' ? 'login + test' : { change: 'change', check: 'login', confirm: 'confirm', undo: 'old config' }[e.kind]), mv = this.svg.querySelector('.moving');
      if (!label || p >= 1 || (e.kind === 'undo' && m.o.fail === 'timer')) { mv.innerHTML = ''; return; }
      const b = boxes[e.batch - 1], tx = b.x + b.w / 2, ty = b.y + 4, x = w / 2 + (tx - w / 2) * p, y = 46 + (ty - 46) * p, half = label.length * 3.7 + 6, xx = Math.max(half + 2, Math.min(w - half - 2, x));
      mv.innerHTML = `<g class="slip" transform="translate(${xx} ${y})"><rect x="${-half}" y="-10" width="${half * 2}" height="20" rx="3"/><text y="4.5">${label}</text></g>`;
    }
  }
  if (fig) {
    const { $, player } = fig, s = { fault: 'lock', plan: 'canary', check: 'login', fail: 'undo', look: 'R1' }, ST = 2.4;
    const stage = new Fleet($('stage'), d => { s.look = d; player.show(); });
    const load = at => {
      const m = fleet(s), { ev } = m, n = ev.length, D = n * ST;
      const lane = (f, kind) => { const segs = []; ev.forEach((e, i) => { const a = i ? (i + (e.kind === 'end' ? 0 : 0.7)) * ST : 0, v = f(e), l = segs[segs.length - 1]; if (l && l.text === v) return; if (l) l.b = a; segs.push({ a, b: D, text: v, kind: kind(v) }); }); return segs; };
      const lanes = [{ label: 'Step', segs: ev.map((e, i) => ({ a: i * ST, b: (i + 1) * ST, text: { start: '', end: 'end' }[e.kind] ?? `${e.kind} ${e.batch}`, kind: { change: 'work', undo: 'wait', start: 'loop', end: 'loop' }[e.kind] || 'wait' })) },
        { label: 'Users', segs: lane(e => { const c = count(e.dev).cut; return c ? `${c} cut off` : 'served'; }, v => (v === 'served' ? 'done' : 'gap')) }, { label: 'Login', segs: lane(e => { const c = count(e.dev).locked; return c ? `${c} locked out` : 'works'; }, v => (v === 'works' ? 'done' : 'gap')) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), u = p >= D - 1e-6 ? 1 : Math.min(1, (p / ST - i) / 0.7), e = ev[i], done = u >= 1 || !i || e.kind === 'end', dev = done ? e.dev : ev[i - 1].dev, was = i ? ev[i - 1].dev : e.dev, c = count(dev), b = count(was), v = dev[s.look];
        stage.update(m, { ...e, dev }, u, s.look); fig.say(e.note, playing);
        const row = (t, k) => ({ hot: done && c[k] !== b[k], cells: [t, c[k]] });
        fig.table(Kit.table(['Of 12 routers', 'Now'], [row('New configuration', 'fresh'), row('Old configuration', 'old'), row('Half configured', 'half'), row('Users cut off', 'cut'), row('Login refused', 'locked'), { cells: ['Failed, says the tool', FLEET.filter(d => dev[d].failed).length] }]));
        const L = v.cfg === 'old' ? [] : ['ntp server 10.0.9.12', ' access-class MGMT-SRC in vrf-also', ...(v.cfg === 'half' ? [] : [' neighbor 10.0.255.1 route-map SITE-OUT out'])];
        const lines = m.log.slice(0, done ? e.log : i ? ev[i - 1].log : 0);
        fig.cli(Kit.cli('CTL', 'cat rollout.log', lines.length ? lines.map(text => ({ text, hot: /FAILED/.test(text) })) : [{ text: '(empty)' }])
          + '\n\n' + Kit.cli(s.look, 'show running-config | include 10.0.9.12|MGMT-SRC in|SITE-OUT', [...L.map(text => ({ text, hot: was[s.look].cfg !== v.cfg })), ...(L.length ? [] : [{ text: '(no match: the old configuration)' }]), ...(OLDER.includes(s.look) && v.cfg === 'half' ? [{ text: '(the route map line was refused)' }] : []), ...(!v.login ? [{ text: '(seen on the console: SSH from CTL is refused)' }] : [])]));
      };
      player.load({ duration: D, stops: ev.map((e, i) => i * ST).concat(D), lanes, axis: ev.map((e, i) => ({ t: i * ST, text: String(i) })), draw }, at === 'open' ? (ev.findIndex(e => e.kind === 'undo') + 0.95) * ST : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('open');
  }
}
