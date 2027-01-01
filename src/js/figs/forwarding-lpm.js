/* Longest prefix match, bit by bit */
{
  const F = Forwarding, fig = Kit.mount('fwd-lpm', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, ST = 2, s = { dst: '10.1.5.77', from: 'both' }, stage = $('stage'), esc = Kit.esc;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('role', 'img'); svg.style.cssText = 'display:block;width:100%'; stage.append(svg);
    let w = 0, last = null;
    new ResizeObserver(() => { if (stage.clientWidth && stage.clientWidth !== w) { w = stage.clientWidth; if (last) paint(...last); } }).observe(stage);
    const mono = 'font-family:\'Atkinson Hyperlegible Mono\',Menlo,Consolas,monospace;text-anchor:middle;font-size:', wash = { done: 'var(--data-wash)', path: 'var(--path)' };
    /* rows: [{ r, state: 'todo' | 'now' | 'yes' | 'no' | 'win', k: bits compared so far, n: bits that agree }] */
    function paint(dst, rows) {
      last = [dst, rows]; if (!w) return;
      const pad = w < 480 ? 9 : 18, c = Math.min(20, (w - 2 * pad) / 33.5), size = Math.min(16, c * 1.45), row = w < 480 ? 47 : 62, x = i => pad + i * c + Math.floor(i / 8) * c * 0.5, h = 54 + rows.length * row;
      const cells = (str, y, look) => [...str].map((b, i) => { const l = look(i); return `${l.bg ? `<rect x="${x(i)}" y="${y - 14}" width="${c + 0.4}" height="19" style="fill:${l.bg}"/>` : ''}<text x="${x(i) + c / 2}" y="${y}" style="${mono}${size}px;fill:${l.ink || 'var(--ink)'}">${b}</text>`; }).join('');
      let out = `<text x="${pad}" y="20" style="font-weight:700">Packet to ${esc(dst)}</text>` + cells(F.bits(dst), 40, () => ({}));
      rows.forEach(({ r, state, k, n }, j) => {
        const y = 54 + j * row, str = F.bits(r.prefix), said = state === 'todo' ? '' : state === 'now' ? 'comparing' : state === 'no' ? `bit ${n + 1} differs` : (r.len ? `${r.len} bits match` : 'matches all') + (state === 'win' ? ', wins' : '');
        out += `<line class="base" x1="${pad}" x2="${w - pad}" y1="${y}" y2="${y}"/><text x="${pad}" y="${y + 18}" style="font-weight:700">${F.pfx(r)}</text><text x="${w - pad}" y="${y + 18}" style="text-anchor:end${state === 'win' ? ';font-weight:700' : ''}">${said}</text>`;
        out += cells(str.slice(0, r.len).padEnd(32, '·'), y + 38, i => (i >= r.len ? { ink: 'var(--soft)' } : state === 'todo' || i >= k ? {} : i < n ? { bg: state === 'win' ? wash.path : wash.done } : i === n ? { bg: 'var(--ink)', ink: 'var(--bg)' } : { ink: 'var(--soft)' }));
      });
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.style.height = h + 'px'; svg.innerHTML = out;
      svg.setAttribute('aria-label', `Destination ${dst} compared with ${rows.map(x => F.pfx(x.r) + ' ' + ({ todo: 'not yet compared', now: 'being compared', yes: 'matches', no: 'does not match', win: 'wins' }[x.state])).join(', ')}`);
    }
    const load = at => {
      const m = F.lookup(s.dst, s.from), n = m.notes.length, T = n * ST, name = r => F.pfx(r);
      const lanes = m.tests.map((t, j) => ({ label: '/' + t.r.len, segs: [{ a: 0, b: (j + 1) * ST, kind: 'wait', text: 'in table' }, { a: (j + 1) * ST, b: t.r === m.best ? (n - 1) * ST : T, kind: t.ok ? 'done' : 'gap', text: t.ok ? 'matches' : 'no match' }, ...(t.r === m.best ? [{ a: (n - 1) * ST, b: T, kind: 'path', text: 'wins' }] : [])] }));
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST)), q = playing ? Math.min(1, (p - i * ST) / ST / 0.6) : 1, end = i === n - 1;
        paint(s.dst, m.tests.map((t, j) => { const on = i === j + 1 && q < 1, seen = i > j; return { r: t.r, n: t.n, k: !seen ? 0 : on ? Math.floor(q * t.r.len) : 32, state: !seen ? 'todo' : on ? 'now' : end && t.r === m.best ? 'win' : t.ok ? 'yes' : 'no' }; }));
        fig.say(m.notes[i], playing);
        fig.table('<h4>Routes offered to R1</h4>' + Kit.table(['Prefix', 'From', '[AD/metric]', 'Result'], m.offers.map(o => { const j = m.tests.findIndex(t => t.r === o), t = m.tests[j], win = end && o === m.best;
          return { hot: win || (i === 0 && s.from !== 'none' && o.len === 24 && j >= 0), cells: [name(o), o.from, `[${o.ad}/${o.metric}]`, j < 0 ? 'not in table' : win ? 'wins' : i > j ? (t.ok ? 'matches' : 'no match') : 'in table'] }; })));
        const b = m.best;
        fig.cli(Kit.cli('R1', 'show ip route | include via|Null0', m.rib.map(r => ({ hot: end && r === b, text: `${r.code.padEnd(r.len ? 9 : 6)}${name(r)} ${r.via ? `[${r.ad}/${r.metric}] via ${r.via}${r.from === 'static' ? '' : ', 00:41:07'}${r.from === 'OSPF' ? ', ' + r.port : ''}` : 'is directly connected, Null0'}` })))
          + (end ? '\n\n' + Kit.cli('R1', 'show ip cef ' + s.dst, [{ text: name(b) }, { text: b.via ? `  nexthop ${b.via} ${b.port}` : '  attached to Null0' }]) : ''));
      };
      player.load({ duration: T, stops: m.notes.map((x, i) => i * ST).concat(T), lanes, axis: m.notes.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
