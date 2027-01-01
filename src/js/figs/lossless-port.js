/* Four senders, one port: memory by incoming port, and the queue over time */
{
  const M = Lossless, { num, r1, S4 } = M, fig = Kit.mount('lossless-port', { read: true });
  if (fig) {
    const { $, player } = fig, s = { how: 'pfc', flow: 'burst' }, NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('role', 'img'); svg.style.cssText = 'display:block;width:100%'; $('stage').append(svg);
    svg.addEventListener('pointerdown', e => { const k = e.target.closest('[data-key]'); if (k) fig.choose(k.dataset.key); });
    const cross = (x, y, r = 5) => `<path class="cross" d="M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}"/>`;
    const text = (x, y, t, o = '') => `<text x="${x}" y="${y}" style="${o}">${t}</text>`;
    let m, W = 0, now = null;
    const paint = () => {
      if (now === null || !W) return; const t = now, narrow = W < 480, lv = m.level(t), C = m.C, pf = C.pfc, top = 34, row = narrow ? 38 : 50, x0 = 46, x1 = W - (narrow ? 96 : 130), max = pf ? M.XOFF + 25000 : 125000, X = b => x0 + (Math.min(b, max) / max) * (x1 - x0); let o = '';
      o += text(8, 20, narrow ? 'Switch memory, by sender' : 'Memory in the switch, by the port on which the frames came in', 'font-weight:600');
      S4.forEach((id, i) => {
        const y = top + i * row, paused = m.isPaused(i, t), stuck = m.stuckAt(i) !== null && m.stuckAt(i) <= t, done = m.doneAt(i) !== null && m.doneAt(i) <= t, rate = m.rate(i, t), fresh = m.drops.filter(d => d.i === i && d.t <= t + 1e-6 && t - d.t < (m.flow === 'burst' ? 1500 : 5000)).length;
        o += `<rect x="6" y="${y}" width="30" height="24" style="fill:var(--ink)"/>` + text(21, y + 17, id, 'text-anchor:middle;fill:var(--bg);font-weight:700');
        if (pf) o += `<rect x="${X(M.XOFF)}" y="${y}" width="${X(M.XOFF + C.head) - X(M.XOFF)}" height="24" style="fill:var(--ctl-wash)"/>`;
        o += `<rect x="${x0}" y="${y}" width="${X(pf ? M.XOFF + C.head : max) - x0}" height="24" style="fill:none;stroke:var(--rule);stroke-width:1.5"/><rect x="${x0}" y="${y + 3}" width="${X(lv.ing[i]) - x0}" height="18" style="fill:var(--data)"/>`;
        if (pf) o += `<line x1="${X(M.XOFF)}" x2="${X(M.XOFF)}" y1="${y - 3}" y2="${y + 27}" style="stroke:var(--ctl);stroke-width:2.5"/>`;
        if (paused) o += `<line x1="41" x2="41" y1="${y - 2}" y2="${y + 26}" style="stroke:var(--ink);stroke-width:5"/>`;
        if (fresh) o += cross(Math.min(x1 - 12, X(pf ? M.XOFF + C.head : max) + 12), y + 12);
        o += text(x1 + 8, y + 17, stuck ? 'timer runs' : done ? 'done' : paused ? 'paused' : `${Math.round(rate)} Gb/s`, paused || stuck ? 'font-weight:700' : '');
      });
      const ly = top + 4 * row + 6; if (pf) o += text(X(M.XOFF), ly + 4, narrow ? 'pause at 50 KB' : `pause at 50 KB, then ${C.head / 1000} KB of headroom`, `text-anchor:${narrow ? 'middle' : 'end'};font-size:13px`);
      /* The queue over time */
      const cx = 50, cw = W - cx - 10, cy = ly + 42, ch = narrow ? 104 : 190, TM = m.END, mx = 300000, PX = v => cx + (v / TM) * cw, PY = v => cy + ch - (v / mx) * ch;
      o += text(8, cy - 16, narrow ? 'Waiting for the port to H' : 'Everything that waits for the port to H, over time', 'font-weight:600');
      for (const v of [0, 100000, 200000, 300000]) o += `<line class="base" x1="${cx}" x2="${W - 10}" y1="${PY(v)}" y2="${PY(v)}"/>` + text(cx - 6, PY(v) + 4.5, v ? v / 1000 : '0 KB', 'text-anchor:end;font-size:13px;fill:var(--soft)');
      const line = (v, label) => `<line x1="${cx}" x2="${W - 10}" y1="${PY(v)}" y2="${PY(v)}" style="stroke:var(--ink);stroke-width:1.5;stroke-dasharray:3 4"/>` + text(W - 10, PY(v) - 5, label, 'text-anchor:end;font-size:13px;paint-order:stroke;stroke:var(--wash);stroke-width:4px');
      let d = '', last = -1; for (const h of m.hist) { if (h.t > t) break; const px = PX(h.t); if (px - last < 0.7) continue; last = px; d += `${d ? 'L' : 'M'}${px.toFixed(1)} ${PY(h.q).toFixed(1)}`; } d += `L${PX(t).toFixed(1)} ${PY(lv.q).toFixed(1)}`;
      if (d[0] === 'L') d = 'M' + d.slice(1);
      o += `<path d="${d}" style="fill:none;stroke:var(--data);stroke-width:2"/>`;
      if (!pf) o += line(M.LIMIT, 'queue limit, 200 KB'); if (C.kmin) o += line(C.kmin, `ECN from ${C.kmin / 1000} KB`);
      const spots = []; for (const x of m.drops) if (x.t <= t && (!spots.length || PX(x.t) - spots[spots.length - 1] > 8)) spots.push(PX(x.t)); spots.forEach(x => { o += cross(x, cy + 5, 3.5); });
      const H = cy + ch + 14; svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.height = H + 'px'; svg.innerHTML = o;
      svg.setAttribute('aria-label', `${num(lv.q / 1000)} KB wait for the port to H. ${S4.map((id, i) => `${id}: ${num(lv.ing[i] / 1000)} KB${m.isPaused(i, t) ? ', paused' : ''}`).join('. ')}.`);
    };
    new ResizeObserver(() => { const w = $('stage').clientWidth; if (w && w !== W) { W = w; paint(); } }).observe($('stage'));
    const join = (segs, gap) => segs.reduce((o, x) => { const l = o[o.length - 1]; if (l && x.a - l.b < gap && x.kind === l.kind) l.b = Math.max(l.b, x.b); else o.push({ ...x }); return o; }, []);
    const load = at => {
      m = M.port(s); const B = s.flow === 'burst', SC = m.END / 24, T = 24;
      const state = i => { const o = []; let a = 0; const end = Math.min(m.stuckAt(i) ?? m.END, m.END), fin = m.doneAt(i) ?? m.END; for (const p of m.pauses[i]) { if (p.a > fin) break; o.push({ a, b: p.a, kind: 'done' }); o.push({ a: p.a, b: Math.min(p.b, m.END), kind: 'wait' }); a = p.b; } o.push({ a, b: Math.min(end, fin), kind: 'done' }); if (m.stuckAt(i) !== null) o.push({ a: m.stuckAt(i), b: m.END, kind: 'loop', text: 'timer' }); return o.filter(x => x.b > x.a).map(x => ({ ...x, a: x.a / SC, b: x.b / SC, text: x.text || (x.kind === 'wait' && B ? 'pause' : '') })); };
      const lanes = [...S4.map((id, i) => ({ label: id, segs: state(i) })), m.C.pfc && s.how !== 'thin' ? { label: 'Marked', segs: join(m.log.filter(e => e.kind === 'mark').map(e => ({ a: e.t / SC, b: (e.t + M.SLOT) / SC, kind: 'work', text: '' })), 0.15) } : { label: 'Lost', segs: join(m.drops.map(d => ({ a: d.t / SC, b: (d.t + M.SLOT) / SC, kind: 'gap', text: '' })), 0.1) }];
      const draw = (q, playing) => {
        const t = q >= T - 1e-6 ? m.END : q * SC, x = m.sum(t), lv = m.level(t); now = t; paint(); fig.say(M.noteAt(m.notes, t), playing);
        fig.table(Kit.table(['So far', ''], [{ cells: ['Waiting now', `${num(lv.q / 1000)} KB`] }, { cells: ['A new frame would wait', `${r1(lv.q / 12500)} µs`] }, { cells: ['Frames sent to H', x.carried] }, { hot: x.drops > 0, cells: ['Frames dropped', x.drops] }, ...(m.C.pfc ? [{ hot: x.pauses > 0, cells: ['Pauses', x.pauses] }] : []), ...(m.C.kmin ? [{ hot: x.marks > 0, cells: ['Frames marked', x.marks] }, { cells: ['CNPs from H', x.cnps] }] : [])])
          + '<h4>Senders</h4>' + Kit.table(['', 'State', 'Memory used'], S4.map((id, i) => ({ hot: m.isPaused(i, t), cells: [id, m.stuckAt(i) !== null && m.stuckAt(i) <= t ? 'waits for its timer' : m.doneAt(i) !== null && m.doneAt(i) <= t ? 'done' : m.isPaused(i, t) ? 'paused' : 'may send', `${num(lv.ing[i] / 1000)} KB`] }))));
        const L = '============================================================', pad = (a, b) => String(a).padEnd(b);
        fig.cli(Kit.cli('SW1', 'show interface priority-flow-control', [{ text: L }, { text: 'Port               Mode Oper(VL bmap)  RxPPP      TxPPP' }, { text: L }, ...S4.map((id, i) => ({ hot: x.by[i].tx > 0, text: `Ethernet1/${i + 1}        ${m.C.pfc ? 'On   On  (8)       ' : 'Off  Off           '} ${pad(0, 10)} ${x.by[i].tx}` })), { text: `Ethernet1/5        ${m.C.pfc ? 'On   On  (8)       ' : 'Off  Off           '} ${pad(0, 10)} 0` }])
          + `\n\n` + Kit.cli('SW1', 'show queuing interface ethernet 1/5 | include "Drop|Mark"', [{ hot: x.drops > 0, text: `  Tail-drop or headroom drop packets   ${x.drops}` }, { hot: x.marks > 0, text: `  ECN marked packets                   ${x.marks}` }]));
        if (!playing) {
          const word = { pause: 'PFC pause', resume: 'PFC resume', cnp: 'CNP', nak: 'NAK', drop: 'Data, dropped', mark: 'Data, marked' }, who = e => ({ pause: `SW1 to ${S4[e.i]}`, resume: `SW1 to ${S4[e.i]}`, cnp: `H to ${S4[e.i]}`, nak: `H to ${S4[e.i]}` }[e.kind] || `${S4[e.i]}, frame ${e.n + 1}`), seen = m.log.map((e, i) => ({ e, i })).filter(z => word[z.e.kind] && z.e.t <= t + 1e-6);
          /* The latest of each kind first, so that a flood of one kind doesn't hide the others. */
          const some = ['pause', 'resume', 'cnp', 'nak', 'drop', 'mark'].flatMap(k => seen.filter(z => z.e.kind === k).slice(-3)).sort((a, b) => b.e.t - a.e.t), wire = m.line.filter(l => l.a <= t + 1e-6).slice(-1);
          const list = [...some.map(z => ({ key: 'e' + z.i, text: word[z.e.kind], sub: `${who(z.e)}, ${r1(z.e.t / 1000)} µs` })), ...wire.map(l => ({ key: `d${l.i}.${l.n}.${l.ce ? 1 : 0}`, text: 'Data, to H', sub: `${S4[l.i]}, frame ${l.n + 1}` }))], ctl = some.find(z => z.e.kind === 'pause' || z.e.kind === 'nak');
          fig.packets(list, k => { if (k[0] === 'e') return LosslessPackets.cut(LosslessPackets.event(m.log[+k.slice(1)])); const [i, n, ce] = k.slice(1).split('.').map(Number); return LosslessPackets.cut(LosslessPackets.big(i, n, !!ce)); }, JSON.stringify(s), ctl ? 'e' + ctl.i : undefined);
        }
      };
      /* The first microseconds decide everything, so playback is slower there. The lanes stay to scale. */
      const pace = q => { const t = q * SC; return t < 9000 ? (B ? 0.35 : 0.1) : 1; };
      player.load({ duration: T, stops: [...new Set(m.notes.map(n => Math.min(T, n.t / SC)))].concat(T), lanes, axis: (B ? [0, 10, 20, 30, 40, 50] : [0, 50, 100, 150, 200, 250, 300]).map(v => ({ t: (v * 1000) / SC, text: `${v} µs` })), draw, pace }, Math.min(at / SC, T));
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(8400);
  }
}
