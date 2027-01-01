/* One packet read against one list, line by line and bit by bit */
{
  const X = Acls, fig = Kit.mount('acls-walk', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, ST = 2, stage = $('stage'), esc = Kit.esc, s = { pkt: 'ssh', order: X.START, pick: 'admin', cmd: [] }; let q = { ...X.PACKETS.ssh };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('role', 'group'); svg.setAttribute('aria-label', 'The access list. Select a line to move or remove it.'); svg.style.cssText = 'display:block;width:100%'; stage.append(svg);
    let w = 0, last = null;
    new ResizeObserver(() => { if (stage.clientWidth && stage.clientWidth !== w) { w = stage.clientWidth; if (last) paint(...last); } }).observe(stage);
    const mono = 'font-family:\'Atkinson Hyperlegible Mono\',Menlo,Consolas,monospace;';
    const choose = id => { s.pick = id; names(); player.show(); };
    for (const e of ['click', 'keydown']) svg.addEventListener(e, x => { const g = x.target.closest('[data-id]'); if (!g || (e === 'keydown' && x.key !== 'Enter' && x.key !== ' ')) return; x.preventDefault(); choose(g.dataset.id); });
    /* rows: [{ id, seq, text, mark, look: '' | 'now' | 'yes' | 'no' | 'off' }]. cmp: the line being compared, k: bits compared so far */
    function paint(rows, cmp, k) {
      last = [rows, cmp, k]; if (!w) return;
      const slim = w < 560, pad = slim ? 9 : 16, row = slim ? 38 : 27, held = document.activeElement?.closest?.('[data-id]')?.dataset.id; let y = 8, out = '';
      for (const r of rows) {
        const now = r.look === 'now', ink = now ? 'var(--bg)' : r.look === 'off' ? 'var(--soft)' : 'var(--ink)', on = r.id === s.pick, words = r.text.split(' '), cut = r.id ? 2 : 9;
        const head = slim ? words.slice(0, cut).join(' ') : r.text, tail = slim ? words.slice(cut).join(' ') : '', fs = slim ? Math.min(12, (w - 2 * pad - 38) / Math.max(1, tail.length) / 0.61) : Math.min(13.5, (w - 2 * pad - 150) / 56 / 0.61);
        out += `<g ${r.id ? `class="linkbox" role="button" tabindex="0" data-id="${r.id}" aria-pressed="${on}" aria-label="Select ${r.seq ? 'line ' + r.seq + ',' : 'unused line'} ${esc(r.text)}${r.mark ? ', ' + r.mark : ''}"` : ''}><rect x="${pad - 6}" y="${y}" width="${w - 2 * pad + 12}" height="${row - 3}" rx="3" style="fill:${now ? 'var(--ink)' : r.look === 'yes' ? 'var(--data-wash)' : 'transparent'};stroke:${on ? 'var(--ink)' : 'none'};stroke-width:2"/>`
          + `<text x="${pad}" y="${y + 16.5}" style="${mono}font-weight:700;font-size:${slim ? 12.5 : 13.5}px;fill:${ink}">${r.seq || (r.id ? '' : '')}</text><text x="${pad + 32}" y="${y + 16.5}" style="${mono}font-size:${slim ? 12.5 : fs}px;fill:${ink}">${esc(head)}</text>`
          + (tail ? `<text x="${pad + 32}" y="${y + 31}" style="${mono}font-size:${fs}px;fill:${ink}">${esc(tail)}</text>` : '')
          + `<text x="${w - pad}" y="${y + 16.5}" style="text-anchor:end;font-size:13px;fill:${ink}${r.look === 'yes' || now ? ';font-weight:700' : ''}">${esc(r.mark)}</text><line class="link" x1="${pad}" x2="${w - pad}" y1="${y + row - 4}" y2="${y + row - 4}" style="stroke-width:0"/></g>`;
        y += row;
      }
      /* The two address comparisons. The mask decides which bits count. */
      y += 6; const lab = slim ? 0 : 62, c = Math.min(18, (w - 2 * pad - lab) / 33.5), size = Math.min(14, c * 1.4), px = i => pad + lab + i * c + Math.floor(i / 8) * c * 0.5;
      const block = (title, a, [base, wild], from) => {
        out += `<line class="base" x1="${pad}" x2="${w - pad}" y1="${y}" y2="${y}"/><text x="${pad}" y="${y + 18}" style="font-weight:700;font-size:13.5px">${title}</text>`; y += 38;
        const A = X.bits(a), B = X.bits(base), M = X.bits(wild);
        [['packet', A], ['line', B], ['mask', M]].forEach(([n, str], j) => {
          if (!slim) out += `<text x="${pad}" y="${y}" style="font-size:13px;fill:var(--soft)">${n}</text>`;
          out += [...str].map((b, i) => { const seen = from + i < k, free = M[i] === '1', bad = !free && A[i] !== B[i], bg = !seen ? '' : j === 2 || free ? '' : bad ? 'var(--ink)' : 'var(--data-wash)', ink = seen && free ? 'var(--soft)' : seen && bad && j < 2 ? 'var(--bg)' : 'var(--ink)';
            return `${bg ? `<rect x="${px(i)}" y="${y - 13}" width="${c + 0.4}" height="17" style="fill:${bg}"/>` : ''}<text x="${px(i) + c / 2}" y="${y}" style="${mono}text-anchor:middle;font-size:${size}px;fill:${ink}">${seen && free && j < 2 ? '·' : b}</text>`; }).join(''); y += 17;
        }); y += 2;
      };
      if (cmp) { block(slim ? `Source against ${X.addr(cmp.src)}` : `Source ${q.src} against line ${cmp.seq}: ${X.addr(cmp.src)}`, q.src, cmp.src, 0); block(slim ? `Destination against ${X.addr(cmp.dst)}` : `Destination ${q.dst} against line ${cmp.seq}: ${X.addr(cmp.dst)}`, q.dst, cmp.dst, 32); }
      else { out += `<line class="base" x1="${pad}" x2="${w - pad}" y1="${y}" y2="${y}"/><text x="${pad}" y="${y + 18}" style="font-size:13.5px;fill:var(--soft)">No line is being compared.</text>`; y += 2 * (38 + 53); }
      svg.setAttribute('viewBox', `0 0 ${w} ${y}`); svg.style.height = y + 'px'; svg.innerHTML = out;
      if (held) svg.querySelector(`[data-id="${held}"]`)?.focus({ preventScroll: true });
    }
    const names = () => { const on = s.order.some(x => x[0] === s.pick), at = s.order.findIndex(x => x[0] === s.pick); $('toggle').textContent = on ? 'Remove' : 'Add at the end'; $('up').disabled = at < 1; $('down').disabled = at < 0 || at === s.order.length - 1; $('toggle').disabled = on && s.order.length === 1; for (const k of ['up', 'down', 'toggle']) $(k).style.opacity = $(k).disabled ? 0.45 : 1;
      $('who').textContent = `Selected: ${on ? `line ${s.order[at][1]}, ` : ''}${X.LINES[s.pick].act} ${{ web: 'HTTPS', nossh: 'SSH', admin: 'SSH from A', even: 'ping', est: 'established', nofrag: 'fragments', all: 'everything' }[s.pick]}`; };
    const load = where => {
      const list = X.build(s.order), m = X.notes(list, q), W = m.w, n = m.text.length, T = n * ST, shade = list.map((x, i) => X.shadow(list, i)), counts = X.counters(list), unused = Object.keys(X.LINES).filter(id => !s.order.some(x => x[0] === id));
      const lanes = list.map((l, j) => ({ label: String(l.seq), segs: j > W.tests.length - 1 ? [] : [{ a: (j + 1) * ST, b: j === W.index ? T : (j + 2) * ST, kind: j === W.index ? (l.act === 'permit' ? 'done' : 'gap') : 'loop', text: j === W.index ? l.act : 'no match' }] })).concat({ label: 'end', segs: W.index < 0 ? [{ a: (n - 1) * ST, b: T, kind: 'gap', text: 'implicit deny' }] : [] });
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST)), k = playing ? Math.floor(Math.min(1, (p - i * ST) / ST / 0.55) * 64) : 64, end = i === n - 1, j = Math.min(i - 1, W.tests.length - 1), cur = j >= 0 ? list[j] : null, t = j >= 0 ? W.tests[j] : null, busy = !end && k < 64;
        const rows = list.map((l, x) => ({ id: l.id, seq: l.seq, text: X.text(l), look: x === j && !end ? 'now' : x === W.index && end ? (W.act === 'permit' ? 'yes' : 'now') : '', mark: x > j ? (shade[x] ? 'never read' : '') : x === j && busy ? 'comparing' : W.tests[x].ok ? l.act : 'no match' }));
        rows.push({ seq: '', text: 'deny ip any any (implicit)', mark: end && W.index < 0 ? 'deny' : '', look: end && W.index < 0 ? 'now' : 'off' }, ...unused.map(id => ({ id, seq: '', text: X.text(X.LINES[id]), mark: 'not used', look: 'off' })));
        const missed = end && W.index < 0; paint(rows, missed ? null : cur, i ? (end ? 64 : k) : 0); fig.say(m.text[i], playing);
        fig.table((t && !missed ? `<h4>Packet against line ${cur.seq}</h4>` + Kit.table(['Field', 'Packet', 'Line wants'], t.parts.map(x => ({ hot: !x.ok && !busy, cells: [x.name, String(x.has), x.want + (busy ? '' : x.ok ? ', yes' : ', no')] }))) : `<h4>The packet</h4>` + Kit.table(['Field', 'Value'], [['Protocol', q.proto], ['Source', q.src], ['Destination', q.dst], ...(q.frag ? [['Ports', 'none, later fragment']] : q.proto === 'icmp' ? [['Type', 'echo request']] : [['Ports', `${q.sport} to ${q.dport}`], ['Flags', q.flags.join(', ')]])].map(x => ({ cells: x }))))
          + (shade.some(Boolean) ? '<h4 style="margin-top:12px">Lines that can’t do their job</h4>' + Kit.table(['Line', 'Why'], list.flatMap((l, x) => (shade[x] ? [{ cells: [String(l.seq), shade[x].all ? `line ${shade[x].by} takes everything first` : `line ${shade[x].by} takes all but later fragments`] }] : []))) : ''));
        const text = l => X.text(l).replace(/^deny /, 'deny   ');
        fig.cli((s.cmd.length ? s.cmd.map(c => (c[0] === ' ' ? `<b>R1(config-ext-nacl)#</b>${esc(c)}` : `<b>R1(config)#</b> ${esc(c)}`)).join('\n') + '\n\n' : '') + Kit.cli('R1', 'show ip access-lists SERVERS-OUT', [{ text: 'Extended IP access list SERVERS-OUT' }, ...list.map((l, x) => { const h = counts[x] + (end && x === W.index ? 1 : 0); return { hot: end && x === W.index, text: `    ${l.seq} ${text(l)}${h ? ` (${h} match${h > 1 ? 'es' : ''})` : ''}` }; })]));
        if (!playing) {
          const no = end && W.act === 'deny' && !q.frag;
          fig.packets([...(no ? [{ key: 'icmp', text: 'ICMP, type 3 code 13', sub: `R1 to ${q.src}` }] : []), { key: 'pkt', text: q.frag ? 'Later fragment' : q.proto === 'icmp' ? 'Echo request' : `TCP ${q.flags.join(', ')}`, sub: 'as R1 receives it' }], key => (key === 'icmp' ? AclsPackets.refused(q) : AclsPackets.asked(q)), JSON.stringify(q));
        }
      };
      player.load({ duration: T, stops: m.text.map((x, i) => i * ST).concat(T), lanes, axis: m.text.map((x, i) => ({ t: i * ST, text: i ? (i === n - 1 ? 'verdict' : String(i)) : 'start' })), draw }, where === 'match' ? Math.max(1, n - 2) * ST : where);
    };
    const fields = () => { $('src').value = q.src; $('port').value = q.dport ?? ''; $('port').disabled = !q.dport; };
    const go = () => { load(0); player.play(); };
    fig.set((k, v) => { if (k !== 'pkt') return; s.pkt = v; q = { ...X.PACKETS[v] }; fields(); go(); });
    $('src').onchange = () => { const v = $('src').value.trim(); if (X.valid(v)) q = { ...q, src: v }; fields(); go(); };
    $('port').onchange = () => { const v = Math.round(+$('port').value); if (q.dport && v > 0 && v < 65536) q = { ...q, dport: v }; fields(); go(); };
    for (const k of ['up', 'down', 'toggle']) $(k).onclick = () => { const e = X.edit(s.order, s.pick, k); if (e.cmd.length) { s.order = e.order; s.cmd = e.cmd; } names(); go(); };
    fields(); names(); load('match');
  }
}
