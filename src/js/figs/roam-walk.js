/* A phone walks past three APs. The plan shows where, the graph shows how loud each AP is at the phone. */
{
  const M = Roam, R = Radio, fig = Kit.mount('roam-walk', { read: true });
  if (fig) {
    const { $, player } = fig, FAST = 2, s = { client: 'sticky', power: 'high', gap: '30', help: 'none' }, NS = 'http://www.w3.org/2000/svg'; let places = {}, m;
    const floor = new Floor($('stage'), { size: M.FLOOR, walls: M.WALLS, onMove: (id, x, y) => {
      if (id === 'P') { const q = m.steps.find(q => q.x >= x) || m.steps[m.steps.length - 1]; player.pause(); player.seek(q.t / FAST); return; }
      places[id] = { x, y }; load(player.t); } });

    /* The graph: one line for each AP, the yellow band under the one in use, the phone's limit as dashes. */
    const g = document.createElementNS(NS, 'svg'); g.setAttribute('class', 'band5'); g.setAttribute('role', 'img'); $('stage').append(g);
    let W = 0, now = 0; const H = 214, TOP = 30, LOW = -90, HIGH = -50, Y = v => TOP + ((HIGH - Math.max(LOW, Math.min(HIGH, v))) / (HIGH - LOW)) * (H - TOP - 24), LEFT = 40, X = t => LEFT + (t / m.T) * (W - LEFT - 8);
    const line = (l, get) => l.map((q, i) => `${i ? 'L' : 'M'}${X(q.t).toFixed(1)} ${Y(get(q)).toFixed(1)}`).join('');
    const plain = () => {
      const every = m.steps.filter((q, i) => i % 3 === 0 || i === m.steps.length - 1), small = 'font-size:13px', halo = 'paint-order:stroke;stroke:var(--wash);stroke-width:5px;stroke-linejoin:round';
      const names = M.IDS.map((id, i) => { const l = every.filter(q => X(q.t) > LEFT + 20 && X(q.t) < W - 24), b = l.reduce((a, q) => { const mean = p => { const j = every.indexOf(p), k = every.slice(Math.max(0, j - 6), j + 7); return k.reduce((n, z) => n + z.s[id], 0) / k.length; }; const v = mean(q); return v > a.v ? { v, q } : a; }, { v: -999 }); return `<text x="${X(b.q.t)}" y="${Math.max(TOP + 2, Y(b.v) - 14)}" text-anchor="middle" style="font-weight:700;${halo}">${id}</text>`; }).join('');
      const lim = Y(m.client.look), dead = Y(R.SENSE);
      return `<text class="lab" x="8" y="17">Signal at the phone, dBm</text>` + [-50, -60, -70, -80, -90].map(v => `<line class="base" x1="${LEFT}" x2="${W - 8}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${LEFT - 6}" y="${Y(v) + 4}" text-anchor="end" style="${small};fill:var(--soft)">${M.dB(v)}</text>`).join('')
        + `<rect x="${LEFT}" y="${dead}" width="${W - LEFT - 8}" height="${Y(LOW) - dead}" style="fill:url(#hatch);opacity:.35"/>` + `<g class="on"></g>` + M.IDS.map(id => `<path d="${line(every, q => q.s[id])}" style="fill:none;stroke:var(--ink);stroke-width:1.6"/>`).join('')
        + `<line x1="${LEFT}" x2="${W - 8}" y1="${lim}" y2="${lim}" style="stroke:var(--ctl);stroke-width:2;stroke-dasharray:7 5"/>` + names + `<line x1="${W - 142}" x2="${W - 118}" y1="13" y2="13" style="stroke:var(--ctl);stroke-width:2;stroke-dasharray:7 5"/><text x="${W - 8}" y="17" text-anchor="end" style="${small};fill:var(--ctl);font-weight:600">looks below ${M.dB(m.client.look)}</text><text x="${W - 12}" y="${Y(LOW) - 4}" text-anchor="end" style="${small};${halo}">too weak</text><g class="now"></g>` + [0, 1, 2, 3, 4, 5, 6, 7, 8].map(n => n * 10).filter(t => t < m.T - 3 && (W > 480 || t % 20 === 0)).map(t => `<text class="ax" x="${X(t) + (t ? 0 : 8)}" y="${H - 5}">${t} s</text>`).join('');
    };
    const graph = t => {
      now = t; if (!W) return; g.setAttribute('viewBox', `0 0 ${W} ${H}`); g.style.height = H + 'px';
      if (g.of !== m || g.at !== W) { g.of = m; g.at = W; g.innerHTML = plain(); }
      let out = '', run = []; const past = m.steps.filter(q => q.t <= t + 1e-6), end = () => { if (run.length > 1) out += `<path d="${line(run, q => q.s[q.cur])}" style="fill:none;stroke:var(--path);stroke-width:11;stroke-linecap:round;stroke-linejoin:round"/>`; run = []; };
      for (const q of past) { if (run.length && run[0].cur !== q.cur) end(); if (q.cur) run.push(q); } end();
      g.querySelector('.on').innerHTML = out;
      g.querySelector('.now').innerHTML = m.log.filter(e => e.kind === 'roam' && e.t <= t).map(e => `<path d="M${X(e.t) - 5} ${TOP - 8}h10l-5 9z" style="fill:var(--ctl)"/>`).join('') + `<line x1="${X(t)}" x2="${X(t)}" y1="${TOP - 6}" y2="${Y(LOW)}" style="stroke:var(--ink);stroke-width:2"/>`;
      const q = m.at(t); g.setAttribute('aria-label', `Signal at the phone after ${Math.round(t)} seconds: ${M.IDS.map(id => `${id} ${M.dB(q.s[id])} dBm`).join(', ')}. ${q.cur ? `It uses ${q.cur}.` : 'It has no connection.'}`);
    };
    new ResizeObserver(() => { const n = $('stage').clientWidth; if (n && n !== W) { W = n; if (m) graph(now); } }).observe($('stage'));

    /* The phone moves in every frame, so only its own mark is touched. */
    const place = q => {
      const P = floor.view.things.P; P.x = q.x; P.y = M.PATH_Y; P.note = q.cur ? `${M.dB(q.s[q.cur])} dBm` : 'no signal';
      const e = floor.things.querySelector('[data-id="P"]'); if (!e) return; const k = floor.k, u = e.querySelector('.under'), half = P.note.length * 3.7 + 4;
      e.setAttribute('transform', `translate(${(P.x * k).toFixed(1)} ${(P.y * k).toFixed(1)})`); u.textContent = P.note; u.setAttribute('x', Math.max(half - P.x * k, Math.min(floor.w - half - P.x * k, 0)));
      e.setAttribute('aria-label', `P, the phone, ${P.note}. Arrow keys move it along the walk.`);
    };
    const load = at => {
      m = M.walk({ ...s, gap: +s.gap, places }); const T = m.T / FAST, things = {};
      for (const id of M.IDS) things[id] = { ...m.P[id], ap: true, note: `ch ${M.CHANNEL[id]}` };
      things.P = { x: m.x0, y: M.PATH_Y, dbm: M.PHONE, note: '' }; floor.set({ things });
      const segs = (get, kind, text) => { const out = []; for (const q of m.steps) { const v = get(q), l = out[out.length - 1]; if (l && l.v === v) l.b = q.t / FAST; else { if (l) l.b = q.t / FAST; out.push({ v, a: q.t / FAST, b: q.t / FAST, kind: kind(v), text: text(v) }); } } return out.filter(x => x.v !== null).map(x => ({ ...x, b: x.b - (x.b < T - 0.1 && x.kind === 'path' ? 0.12 : 0) })); }, mean = q => { const j = Math.round(q.t * 10), l = m.steps.slice(Math.max(0, j - 15), j + 16).filter(z => z.cur === q.cur); return l.reduce((n, z) => n + z.s[z.cur], 0) / l.length; };
      const lanes = [{ label: 'On', segs: segs(q => q.cur || 'none', v => (v === 'none' ? 'gap' : 'path'), v => (v === 'none' ? 'no call' : v)) },
        { label: 'Looks', segs: segs(q => (q.phase === 'scan' || q.phase === 'lost' ? 'looks' : null), () => 'wait', () => 'looks'), ticks: m.log.filter(e => e.kind === 'nag').map(e => e.t / FAST) },
        { label: 'Signal', segs: segs(q => (!q.cur ? null : mean(q) >= R.GOOD ? 'good' : 'weak'), v => (v === 'good' ? 'done' : 'loop'), v => v) }];
      const draw = (p, playing) => {
        const t = Math.min(m.T, p * FAST), q = m.at(t), e = m.event(t), i = m.log.indexOf(e), old = m.log[i - 1], fresh = t - e.t < 1.2, flow = (t * 0.2) % 1; place(q);
        const live = q.cur && !(q.phase === 'scan' && !m.k) ? [{ from: q.cur, to: 'P', kind: 'data', p: flow }] : [];
        if (q.phase === 'scan') for (const id of M.IDS) if (id !== q.cur) live.push({ from: 'P', to: id, kind: 'ack', p: flow });
        if (e.kind === 'roam' && fresh) live.splice(0, 9, { from: 'P', to: e.to, kind: 'ack', p: flow });
        if (e.kind === 'nag' && fresh) live.splice(0, 9, { from: q.cur, to: 'P', kind: 'ack', p: flow });
        if (live.some(x => x.from === 'P') && floor.k) floor.shape.P = floor.path(floor.view.things.P, R.SENSE);
        floor.update(live); graph(t); fig.say(e.text, playing);
        const rows = M.IDS.map(id => { const r = q.s[id] < R.SENSE ? null : R.best(q.s[id], 20), d = q.cur && id !== q.cur ? q.s[id] - q.s[q.cur] : null; return { hot: e.kind === 'roam' && fresh && id === e.to, sel: id === q.cur, cells: [id + (id === q.cur ? ', in use' : ''), `${M.dB(q.s[id])} dBm`, d === null ? '' : (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d) + ' dB', r ? `${r.mbps} Mb/s` : 'none'] }; });
        const past = m.log.filter(x => x.t <= t), roams = past.filter(x => x.kind === 'roam'), weak = m.steps.filter(z => z.t <= t && (!z.cur || z.s[z.cur] < R.GOOD)).length;
        fig.table(Kit.table(['AP', 'Signal', 'Against now', 'Rate'], rows) + `<p class="none">Roams so far: ${roams.length}. Time below −67 dBm: ${Math.round(weak / 10)} s. Dropped calls: ${past.filter(x => x.kind === 'lost').length}.</p>`);
        const list = past.flatMap((x, k) => RoamPackets.walk(m, x).map(y => ({ ...y, key: k + y.part }))).reverse().slice(0, 12);
        if (!playing) fig.packets(list, k => list.find(x => x.key === k).make(), JSON.stringify([s, places]));
        const clock = x => { const n = 7 + Math.floor(x); return `10:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; }, joins = past.filter(x => ['start', 'roam', 'join'].includes(x.kind)).reverse();
        fig.cli(Kit.cli('WLC1', 'show wireless client mac-address 0200.0000.0b0b mobility history', q.cur || joins.length ? [{ text: 'Recent association history (most recent on top):' }, { text: 'AP Name  Assoc Time  Mobility Role  Dot11 Roam Type' }, ...joins.slice(0, 6).map((x, n) => ({ hot: !n && x.kind !== 'start' && fresh, text: `${(x.kind === 'start' ? x.ap || m.steps[0].cur : x.to).padEnd(9)}${clock(x.t).padEnd(12)}${'Local'.padEnd(15)}${x.kind === 'roam' ? '802.11R' : 'N/A'}` }))] : []));
      };
      player.load({ duration: T, stops: [...new Set(m.log.map(e => e.t / FAST))], lanes, axis: [0, 10, 20, 30, 40, 50, 60, 70, 80].filter(t => t <= m.T).map(t => ({ t: t / FAST, text: `${t} s` })), draw }, at === 'pass' ? (m.log.find(e => e.kind === 'pass')?.t + 0.5 || 0) / FAST : Math.min(T, at));
    };
    fig.set((k, v) => { s[k] = v; if (k === 'gap') places = {}; load(0); player.play(); });
    load('pass');
  }
}
