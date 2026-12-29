/* One packet train through a token bucket */
{
  const M = Qos, { num, r1 } = M, fig = Kit.mount('qos-bucket', { read: true });
  if (fig) {
    const { $, player } = fig, s = { act: 'drop', depth: 6000, flow: 'bursts' }, SC = 2, T = M.BEND / SC, NS = 'http://www.w3.org/2000/svg', FLY = 0.9;
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('role', 'img'); svg.style.cssText = 'display:block;width:100%'; $('stage').append(svg);
    svg.addEventListener('pointerdown', e => { const k = e.target.closest('[data-key]'); if (k) fig.choose(k.dataset.key); });
    const cross = (x, y, r = 6) => `<path class="cross" d="M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}"/>`;
    const box = (p, x, y, hollow) => `<g data-key="${p.id}" style="cursor:pointer"><rect x="${x - bw / 2}" y="${y - 11}" width="${bw}" height="22" rx="2" style="fill:${hollow ? 'var(--bg)' : 'var(--data)'};stroke:var(--data);stroke-width:2"/><text x="${x}" y="${y + 4.5}" style="text-anchor:middle;font-size:${bw < 20 ? 11 : 12.5}px;font-weight:700;fill:${hollow ? 'var(--ink)' : 'var(--on-data)'}">${p.id + 1}</text></g>`;
    let m, W = 0, now = null, bw = 24;
    const paint = () => {
      if (now === null || !W) return; const t = now, narrow = W < 480; bw = narrow ? 16 : 24; const mid = W / 2, tw = narrow ? 84 : 120, th = 116, ty = 40, base = ty + th, y = 178, lv = m.level(t); let o = '';
      /* The bucket */
      const h = (lv / m.depth) * th;
      o += `<text x="${mid}" y="20" style="text-anchor:middle;font-weight:600">${num(lv)} of ${num(m.depth)} bytes</text><rect x="${mid - tw / 2}" y="${base - h}" width="${tw}" height="${h}" style="fill:var(--ink);opacity:.22"/>`;
      for (let b = 1500; b < m.depth; b += 1500) o += `<line x1="${mid - tw / 2}" x2="${mid - tw / 2 + 14}" y1="${base - (b / m.depth) * th}" y2="${base - (b / m.depth) * th}" style="stroke:var(--ink);stroke-width:1.5"/>`;
      o += `<path d="M${mid - tw / 2} ${ty}V${base}H${mid + tw / 2}V${ty}" style="fill:none;stroke:var(--ink);stroke-width:3"/><text x="${mid}" y="${base - 8}" style="text-anchor:middle">tokens</text>`;
      /* The line under it */
      o += `<line x1="8" x2="${W - 8}" y1="${y + 14}" y2="${y + 14}" style="stroke:var(--rule);stroke-width:2"/><text x="8" y="${narrow ? 146 : 150}">in, 100 Mb/s</text><text x="${W - 8}" y="${narrow ? 146 : 150}" style="text-anchor:end">out</text>`;
      const q = m.waiting(t).sort((a, b) => a.id - b.id), step = narrow ? 15 : 26;
      if (m.act === 'shape') o += `<text x="8" y="${y + 34}">${q.length ? `${q.length} waiting` : 'nothing waiting'}</text>`;
      for (const p of m.pk) if (p.t > t && p.t - t < FLY) o += box(p, mid - 30 - ((p.t - t) / FLY) * (mid - 45), y);
      [...q].reverse().forEach((p, i) => { o += box(p, mid - (q.length - 1 - i) * step, y); });
      for (const p of m.pk) if (p.out <= t && t - p.out < FLY) o += box(p, mid + 20 + ((t - p.out) / FLY) * (mid - 40), y, p.marked);
      const gone = m.pk.filter(p => p.drop && p.t <= t && t - p.t < 2.2);
      if (gone.length) o += cross(mid - 2, y + 30) + `<text x="${mid + 12}" y="${y + 35}" style="font-weight:700">${gone.length === 1 ? `packet ${gone[0].id + 1}` : `${gone.length} packets`} dropped</text>`;
      /* The level over time */
      const cx = 52, cw = W - cx - 10, top = y + 74, ch = 78, X = v => cx + (v / M.BEND) * cw, Y = v => top + ch - (v / m.depth) * ch, pts = m.pts.filter(p => p.t <= t + 1e-9);
      o += `<text x="8" y="${top - 14}" style="font-weight:600">Tokens in the bucket over time</text>`;
      for (const v of [0, m.depth / 2, m.depth]) o += `<line class="base" x1="${cx}" x2="${W - 10}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${cx - 6}" y="${Y(v) + 4.5}" style="text-anchor:end;font-size:13px;fill:var(--soft)">${num(v)}</text>`;
      o += `<line x1="${cx}" x2="${W - 10}" y1="${Y(1500)}" y2="${Y(1500)}" style="stroke:var(--ink);stroke-width:1;stroke-dasharray:2 4"/><polyline points="${[...pts, { t, v: lv }].map(p => `${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ')}" style="fill:none;stroke:var(--ink);stroke-width:2"/><text x="${cx}" y="${top + ch + 20}" style="font-size:13px;fill:var(--soft)">dotted: 1,500, enough for one packet</text>`;
      const H = top + ch + 30; svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.height = H + 'px'; svg.innerHTML = o; svg.setAttribute('aria-label', `The bucket holds ${num(lv)} of ${num(m.depth)} bytes. ${q.length} packets waiting.`);
    };
    new ResizeObserver(() => { const w = $('stage').clientWidth; if (w && w !== W) { W = w; paint(); } }).observe($('stage'));
    const load = at => {
      m = M.bucket({ ...s, depth: +s.depth }); const D = 0.24, seg = (list, f, kind) => list.map(p => ({ a: f(p) / SC, b: (f(p) + (s.flow === 'bursts' && f(p) === p.t ? 0.1 : D)) / SC, kind, text: '' }));
      const waits = []; if (s.act === 'shape') m.pk.filter(p => !p.drop && (p.out ?? M.BEND) > p.t + 0.01).forEach(p => { const l = waits[waits.length - 1], b = Math.min(M.BEND, p.out ?? M.BEND); if (l && p.t <= l.b * SC + 1e-6) l.b = b / SC; else waits.push({ a: p.t / SC, b: b / SC, kind: 'hush', text: 'queue in use' }); });
      const lanes = [{ label: 'In', segs: seg(m.pk, p => p.t, 'done') }, { label: s.act === 'mark' ? 'AF31' : 'Out', segs: seg(m.pk.filter(p => p.out <= M.BEND && !p.marked), p => p.out, 'done') }, ...(s.act === 'mark' ? [{ label: 'AF33', segs: seg(m.pk.filter(p => p.marked), p => p.out, 'done') }] : []), ...(s.act === 'shape' ? [{ label: 'Queue', segs: waits }] : []), ...(s.act === 'mark' ? [] : [{ label: 'Lost', segs: seg(m.pk.filter(p => p.drop), p => p.t, 'gap') }])];
      const draw = (q, playing) => {
        const t = q >= T - 1e-6 ? M.BEND : q * SC, x = m.sum(t); now = t; paint(); fig.say(m.note(t), playing);
        const S = s.act === 'shape';
        fig.table(Kit.table(['Packets so far', ''], [{ cells: ['Arrived', x.in] }, { cells: [s.act === 'mark' ? 'Passed as AF31' : 'Passed', x.green] }, ...(s.act === 'mark' ? [{ hot: x.marked > 0, cells: ['Passed as AF33', x.marked] }] : []), ...(S ? [{ hot: x.wait > 0, cells: ['Waiting', x.wait] }] : []), { hot: x.drop > 0, cells: ['Dropped', x.drop] }, ...(S ? [{ cells: ['Longest wait', `${r1(x.worst)} ms`] }] : [])]));
        const L = text => ({ text }), mk = s.act === 'mark', ex = mk ? x.marked : x.drop;
        fig.cli(Kit.cli('R1', `show policy-map interface GigabitEthernet0/0/1 ${S ? 'output' : 'input'}`, S ? [L('  Class-map: class-default (match-any)'), L('    Queueing'), L(`    queue limit ${M.HOLD} packets`), { hot: x.wait > 0 || x.drop > 0, text: `    (queue depth/total drops/no-buffer drops) ${x.wait}/${x.drop}/0` }, L(`    shape (average) cir 10000000, bc ${m.depth * 8}, be 0`), L('    target shape rate 10000000')]
          : [L('  Class-map: APP (match-any)'), L('    police:'), L(`        cir 10000000 bps, bc ${m.depth} bytes`), L(`      conformed ${x.green} packets, ${x.green * M.SIZE} bytes; actions:`), L('        transmit'), { hot: ex > 0, text: `      exceeded ${ex} packets, ${ex * M.SIZE} bytes; actions:` }, L(mk ? '        set-dscp-transmit af33' : '        drop')]));
        if (!playing) {
          const say = p => (p.drop ? 'dropped' : p.out > t + 1e-9 || p.out === undefined ? 'waiting' : p.marked ? 'passed as AF33' : p.out > p.t + 0.01 ? `sent after ${r1(p.out - p.t)} ms` : 'passed'), seen = m.pk.filter(p => p.t <= t + 1e-9).slice(-16).reverse();
          fig.packets(seen.map(p => ({ key: String(p.id), text: `Packet ${p.id + 1}`, sub: say(p) })), k => QosPackets.train(m.pk[+k]), JSON.stringify(s), String((seen.find(p => p.marked) || seen[0] || {}).id ?? ''));
        }
      };
      /* A burst lasts one millisecond, so playback slows down there. The lanes stay to scale. */
      const pace = q => { const t = q * SC; return s.flow === 'bursts' && [2, 14, 26].some(b => t >= b - 0.5 && t < b + 1.1) ? 0.22 : t >= 2 && t < 12 && s.act === 'shape' ? 0.6 : 1; };
      player.load({ duration: T, stops: m.notes.map(n => Math.min(T, n.t / SC)), lanes, axis: [0, 10, 20, 30].map(v => ({ t: v / SC, text: `${v} ms` })), draw, pace }, Math.min(at / SC, T));
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(2.7);
  }
}
