/* A slow port, frame by frame */
{
  const M = Qos, { CLS, r1 } = M, fig = Kit.mount('qos-queue', { read: true });
  if (fig) {
    const { $, player } = fig, s = { how: 'fifo', load: 'two' }, SC = 8, T = M.END / SC, NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('role', 'img'); svg.style.cssText = 'display:block;width:100%'; $('stage').append(svg);
    svg.addEventListener('pointerdown', e => { const k = e.target.closest('[data-key]'); if (k) fig.choose(k.dataset.key); });
    const LOOK = { voice: ['var(--data)', 'var(--on-data)'], app: ['var(--data-wash)', 'var(--ink)'], bulk: ['var(--bg)', 'var(--ink)'], cam: ['var(--bg)', 'var(--ink)'] }, REL = { voice: 0.55, app: 0.62, bulk: 1, cam: 1 };
    const block = (p, x, y, w, h = 24) => `<g data-key="${p.id}" style="cursor:pointer"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" style="fill:${LOOK[p.cls][0]};stroke:var(--data);stroke-width:1.5"/><text x="${x + w / 2}" y="${y + h / 2 + 4.5}" style="text-anchor:middle;font-size:${w < 13 ? 11 : 13}px;font-weight:700;fill:${LOOK[p.cls][1]}">${CLS[p.cls].letter}</text></g>`;
    const cross = (x, y, r = 5) => `<path class="cross" d="M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}"/>`;
    let m, W = 0, view = null; const mode = () => s.how === 'prio' || s.how === 'limit';
    const title = row => ({ all: 'One queue for everything', ef: mode() ? (s.how === 'limit' ? 'Priority queue for EF, limit 400 kb/s' : 'Priority queue for EF, no limit') : 'Queue for EF, 20%', app: `Queue for the application${mode() ? '' : ', 40%'}`, bulk: `Queue for the rest${mode() ? '' : ', 40%'}` }[row]);
    const paint = () => {
      if (!view || !W) return; const { t, pick } = view, narrow = W < 480, wire = narrow ? 58 : 96, x1 = W - wire - 22, unit = Math.min(30, (x1 - 10) / (M.QMAX + 0.6)), top = 30, gap = 76, H0 = top + 3 * gap + 6, CH = 112, H = H0 + CH + 40; let o = '';
      m.rows.forEach((row, i) => {
        const y = top + (m.rows.length === 1 ? 1 : i) * gap, q = m.queued(row, t); let x = x1;
        o += `<text x="8" y="${y - 7}">${title(row)}</text><rect x="${x1 - unit * M.QMAX - 4}" y="${y - 2}" width="${unit * M.QMAX + 6}" height="28" style="fill:none;stroke:var(--rule);stroke-width:1.5"/>`;
        for (const p of q) { const w = unit * (narrow ? Math.max(0.8, REL[p.cls]) : REL[p.cls]) - 2; x -= w + 2; o += block(p, x, y, w); }
        const gone = m.pk.filter(p => p.drop && p.q === (row === 'all' ? p.q : row) && p.t <= t + 1e-9 && t - p.t < 6), kinds = [...new Set(gone.map(p => p.cls))];
        if (gone.length) { const words = kinds.map(c => `${gone.filter(p => p.cls === c).length} ${CLS[c].letter}`).join(', ') + ' dropped'; o += cross(14, y + 39) + `<text x="26" y="${y + 44}" style="font-weight:700">${words}</text>`; }
        o += `<path d="M${x1 + 4} ${y + 12}L${W - wire - 6} ${top + gap + 12}" style="stroke:var(--ink);stroke-width:2;fill:none"/>`;
      });
      const on = m.wire(t), wy = top + gap, wx = W - wire - 6;
      o += `<rect x="${wx}" y="${wy - 6}" width="${wire}" height="36" style="fill:var(--bg);stroke:var(--ink);stroke-width:2.5"/><text x="${wx + wire / 2}" y="${wy + 47}" style="text-anchor:middle">2 Mb/s</text>`;
      if (on) o += `<rect x="${wx + 3}" y="${wy - 3}" width="${(wire - 6) * (t - on.start) / (on.end - on.start)}" height="30" style="fill:var(--data-wash)"/><g data-key="${on.id}" style="cursor:pointer"><rect x="${wx}" y="${wy - 6}" width="${wire}" height="36" style="fill:transparent"/><text x="${wx + wire / 2}" y="${wy + 17}" style="text-anchor:middle;font-weight:700">${narrow ? CLS[on.cls].letter : CLS[on.cls].name}</text></g>`;
      /* The wait of every voice packet, by the time it arrived. */
      const cx = 44, cw = W - cx - 10, cy = H0 + 26, X = v => cx + (v / M.END) * cw, Y = v => cy + CH - 26 - (Math.min(v, 180) / 180) * (CH - 26);
      o += `<text x="8" y="${H0 + 12}" style="font-weight:600">How long each voice packet needed to get out</text>`;
      for (const v of [0, 50, 100, 150]) o += `<line class="base" x1="${cx}" x2="${W - 10}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${cx - 6}" y="${Y(v) + 4.5}" style="text-anchor:end;font-size:13px;fill:var(--soft)">${v || '0 ms'}</text>`;
      for (const p of m.pk) if (p.cls === 'voice' && p.t <= t + 1e-9) { if (p.drop) o += cross(X(p.t), Y(4), 4); else if (p.end <= t + 1e-9) o += `<circle cx="${X(p.t)}" cy="${Y(m.wait(p))}" r="3.5" style="fill:var(--data)"/>`; }
      o += `<text x="${cx}" y="${cy + CH - 8}" style="font-size:13px;fill:var(--soft)">by time of arrival, a cross is a lost packet</text>`;
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.height = H + 'px'; svg.innerHTML = o;
      svg.setAttribute('aria-label', `${on ? CLS[on.cls].name + ' on the wire. ' : ''}` + m.rows.map(r => `${title(r)}: ${m.queued(r, t).length} waiting`).join('. ')); void pick;
    };
    new ResizeObserver(() => { const w = $('stage').clientWidth; if (w && w !== W) { W = w; paint(); } }).observe($('stage'));
    const load = at => {
      m = M.queue(s); const on = ['voice', 'app', 'bulk', ...(s.load === 'cam' ? ['cam'] : [])], LAB = { voice: 'Voice', app: 'App', bulk: 'Backup', cam: 'Camera' };
      const drops = []; m.pk.filter(p => p.drop).forEach(p => { const l = drops[drops.length - 1]; if (l && p.t - l.b < 3) l.b = p.t + 1.5; else drops.push({ a: p.t, b: p.t + 1.5 }); });
      const lanes = [...on.map(c => ({ label: LAB[c], segs: m.pk.filter(p => p.cls === c && p.start < M.END).map(p => ({ a: p.start / SC, b: Math.min(M.END, p.end) / SC - 0.02, kind: 'done', text: '' })) })), { label: 'Lost', segs: drops.map(d => ({ a: d.a / SC, b: Math.min(M.END, d.b) / SC, kind: 'gap', text: '' })) }];
      const draw = (q, playing) => {
        const t = q >= T - 1e-6 ? M.END : q * SC, wire = m.wire(t); let key;
        if (!playing) {
          const wait = m.rows.flatMap(r => m.queued(r, t)), gone = m.pk.filter(p => p.drop && p.t <= t + 1e-9).slice(-6).reverse(), sent = m.pk.filter(p => p.end <= t + 1e-9).sort((a, b) => b.end - a.end).slice(0, 4), name = p => `${CLS[p.cls].name}${p.cls === 'voice' ? `, call ${p.flow}` : ''}`;
          const list = [...(wire ? [[wire, 'on the wire']] : []), ...gone.map(p => [p, `dropped, ${p.drop === 'limit' ? 'over the limit' : 'queue full'}`]), ...sent.map(p => [p, `sent after ${r1(m.wait(p))} ms`]), ...wait.map(p => [p, 'waiting'])];
          key = fig.packets(list.map(([p, sub]) => ({ key: String(p.id), text: name(p), sub: `${CLS[p.cls].mark}, ${sub}` })), k => QosPackets.frame(m.pk[+k]), JSON.stringify(s));
        }
        view = { t, pick: key }; paint(); fig.say(m.note(t), playing);
        const st = Object.fromEntries(on.map(c => [c, m.stats(c, t)])), v = st.voice, low = t > 60 && on.some(c => c !== 'voice' && !m.pk.some(p => p.cls === c && p.end <= t && p.end > t - 60));
        fig.table(Kit.table(['Traffic', 'Arrived', 'Sent', 'Lost', 'Longest wait'], on.map(c => ({ hot: c === 'voice' && (v.lost > 0 || v.worst > 30), cells: [CLS[c].name, st[c].in, st[c].out, st[c].lost, st[c].out ? `${r1(st[c].worst)} ms` : 'none sent'] })))
          + `<h4>The calls so far</h4>` + Kit.table(['', 'Now', 'Usual target'], [{ cells: ['Loss', v.in ? `${Math.round((100 * v.lost) / v.in)}%` : '0%', 'under 1%'] }, { cells: ['Jitter', `${r1(v.jitter)} ms`, 'under 30 ms'] }]) + (low ? '<p class="none">At least one class has sent nothing for 60 ms.</p>' : ''));
        const L = text => ({ text }), pkts = c => m.pk.filter(p => p.q === c && p.t <= t + 1e-9), bytes = a => a.reduce((n, p) => n + p.size, 0), lost = (c, why) => pkts(c).filter(p => p.drop === why).length;
        if (s.how === 'fifo') { const d = on.reduce((n, c) => n + st[c].lost, 0); fig.cli(Kit.cli('R1', 'show interfaces GigabitEthernet0/0/1 | include queue|Queue', [{ hot: d > 0, text: `  Input queue: 0/375/0/0 (size/max/drops/flushes); Total output drops: ${d}` }, L('  Queueing strategy: fifo'), L(`  Output queue: ${m.queued('all', t).length}/${M.QMAX} (size/max)`)])); }
        else fig.cli(Kit.cli('R1', 'show policy-map interface GigabitEthernet0/0/1 output', [['ef', 'VOICE'], ['app', 'APP'], ['bulk', 'class-default']].flatMap(([c, n]) => [L(`  Class-map: ${n} (match-any)`), L(`    ${pkts(c).length} packets, ${bytes(pkts(c))} bytes`),
          ...(c === 'ef' && mode() ? [{ hot: lost('ef', 'limit') > 0, text: s.how === 'limit' ? `    Priority: 20% (400 kbps), burst bytes ${M.BURST}, b/w exceed drops: ${lost('ef', 'limit')}` : '    Priority: Strict' }] : mode() ? [] : [L(`    bandwidth ${c === 'ef' ? 20 : 40}% (${c === 'ef' ? 400 : 800} kbps)`)]),
          { hot: lost(c, 'full') > 0, text: `    (queue depth/total drops/no-buffer drops) ${m.queued(c, t).length}/${lost(c, 'full') + lost(c, 'limit')}/0` }])));
      };
      player.load({ duration: T, stops: m.notes.map(n => n.t / SC), lanes, axis: [0, 40, 80, 120, 160, 200, 240].map(v => ({ t: v / SC, text: `${v} ms` })), draw }, Math.min(at / SC, T));
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(103.4);
  }
}
