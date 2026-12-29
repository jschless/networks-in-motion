/* Routes fall through a route map until an entry takes them */
{
  const M = RoutecontrolMap, fig = Kit.mount('routecontrol-map', { wire: false, read: true, tall: true });
  if (fig) {
    const { $, player } = fig, esc = Kit.esc, ST = 2.4, stage = $('stage'), s = { size: 'le24', dflt: 'exact', rest: 'off', order: ['tag', 'sites', 'dflt'], acts: {}, pick: 'sites' };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('role', 'group'); svg.setAttribute('aria-label', 'The route map. Select an entry to move or change it.'); svg.style.cssText = 'display:block;width:100%'; stage.append(svg);
    const mono = 'font-family:\'Atkinson Hyperlegible Mono\',Menlo,Consolas,monospace;'; let w = 0, last = null;
    new ResizeObserver(() => { if (stage.clientWidth && stage.clientWidth !== w) { w = stage.clientWidth; if (last) paint(...last); } }).observe(stage);
    const choose = id => { s.pick = id; names(); player.show(); };
    for (const e of ['click', 'keydown']) svg.addEventListener(e, x => { const g = x.target.closest('[data-id]'); if (!g || (e === 'keydown' && x.key !== 'Enter' && x.key !== ' ')) return; x.preventDefault(); choose(g.dataset.id); });
    const clause = e => (e.tag !== undefined ? `match tag ${e.tag}` : e.list ? `match prefix-list ${e.list}` : 'no match clause');
    /* Every route ends in the row of the entry that took it. p: how far the current route has fallen, 0 to 1. */
    function paint(map, walks, i, p) {
      last = [map, walks, i, p]; if (!w) return;
      const slim = w < 560, pad = 10, cw = slim ? 116 : 118, left = slim ? 34 : 270, per = Math.max(1, Math.floor((w - left - pad) / cw)), held = document.activeElement?.closest?.('[data-id]')?.dataset.id, rows = [...map.entries, { id: null }], total = rows.map(e => walks.filter(x => x.seq === (e.seq ?? null)).length);
      let y = 34, out = `<text x="${slim ? pad : left}" y="20" style="font-size:13px;fill:var(--soft)">${slim ? 'Routes stay where they are decided' : 'Routes decided here'}</text>`; const mid = [], xr = pad + 8;
      rows.forEach((e, k) => {
        const lines = Math.max(1, Math.ceil(total[k] / per)), h = slim ? 44 + lines * 28 : Math.max(54, 12 + lines * 28), on = e.id === s.pick && e.id, now = i >= 0 && walks[i].seq === (e.seq ?? null) && p >= 1, text = pad + 24;
        out += `<g ${e.id ? `class="linkbox" role="button" tabindex="0" data-id="${e.id}" aria-pressed="${!!on}" aria-label="Select entry ${e.seq}, ${e.act}, ${esc(clause(e))}"` : ''}><rect x="${pad + 16}" y="${y}" width="${w - 2 * pad - 16}" height="${h - 5}" rx="3" style="fill:${now ? 'var(--wash)' : 'transparent'};stroke:${on ? 'var(--ink)' : 'var(--rule)'};stroke-width:${on ? 2.5 : 1}"/>`
          + `<text x="${text}" y="${y + 19}" style="font-weight:700;font-size:15px${e.id ? '' : ';fill:var(--soft)'}">${e.id ? `${e.act} ${e.seq}` : 'end: implicit deny'}</text><text x="${slim && e.id ? text + 82 : text}" y="${y + (slim ? 19 : 38)}" style="${mono}font-size:${slim ? 12 : 13}px;fill:${e.id ? 'var(--ink)' : 'var(--soft)'}">${e.id ? esc(clause(e)) : slim ? '' : 'never shown by any command'}</text>`;
        let c = 0; walks.forEach((x, j) => { if (x.seq !== (e.seq ?? null)) return; const cx = left + (c % per) * cw, cy = y + (slim ? 32 : 8) + Math.floor(c / per) * 28; c++; if (j > i || (j === i && p < 1)) return; const ok = x.act === 'permit';
          out += `<rect x="${cx}" y="${cy}" width="${cw - 8}" height="23" rx="3" style="${j === i ? 'fill:var(--ink);stroke:var(--ink)' : ok ? 'fill:var(--data-wash);stroke:var(--data)' : 'fill:var(--bg);stroke:var(--soft);stroke-dasharray:4 3'};stroke-width:1.5"/><text x="${cx + 6}" y="${cy + 16}" style="${mono}font-size:12px;${j === i ? 'fill:var(--bg)' : ''}${ok ? '' : ';text-decoration:line-through'}">${esc(M.ROUTES[j].p)}</text>`; });
        out += '</g>'; mid.push(y + h / 2 - 2); y += h;
      });
      out += `<line x1="${xr}" x2="${xr}" y1="30" y2="${y - 12}" class="base" style="stroke-width:2"/>`;
      if (i >= 0) { const stop = rows.findIndex(e => (e.seq ?? null) === walks[i].seq), pos = Math.min(1, p) * (stop + 1), k = Math.floor(pos), a = k ? mid[k - 1] : 24, b = mid[Math.min(stop, k)], yy = a + (b - a) * (pos - k); for (let k2 = 0; k2 < stop && k2 < pos - 0.5; k2++) if (!slim || total[k2] < 3) out += `<text x="${w - pad - 6}" y="${mid[k2] + (slim ? 23 : 20)}" style="font-size:12.5px;text-anchor:end;fill:var(--soft)">no match</text>`; out += `<circle cx="${xr}" cy="${yy}" r="7.5" style="fill:var(--ctl);stroke:var(--bg);stroke-width:1.5"/>`; }
      svg.setAttribute('viewBox', `0 0 ${w} ${y + 4}`); svg.style.height = y + 4 + 'px'; svg.innerHTML = out; if (held) svg.querySelector(`[data-id="${held}"]`)?.focus({ preventScroll: true });
    }
    const config = () => M.build({ order: s.order, acts: s.acts, size: s.size, wide: s.dflt === 'le32' });
    const names = () => { const k = s.order.indexOf(s.pick), e = config().entries[k]; $('who').textContent = `Selected: ${e.act} ${e.seq}, ${clause(e)}`; $('up').disabled = k < 1; $('down').disabled = k === s.order.length - 1; for (const x of ['up', 'down']) $(x).style.opacity = $(x).disabled ? 0.45 : 1; $('flip').textContent = e.act === 'permit' ? 'Change to deny' : 'Change to permit'; };
    const load = at => {
      const map = config(), walks = M.ROUTES.map(r => M.walk(map, r)), n = walks.length + 1, T = n * ST, short = p => (p === '0.0.0.0/0' ? '0/0' : p.replace(/^10\.2/, '')), segs = f => walks.map((x, i) => ({ a: (i + 1) * ST, b: (i + 2) * ST, ...f(x, M.ROUTES[i]) }));
      const lanes = [{ label: 'Route', segs: segs((x, r) => ({ kind: 'wait', text: short(r.p) })) }, { label: 'Entry', segs: segs(x => ({ kind: 'done', text: x.seq ? String(x.seq) : 'end' })) }, { label: 'Result', segs: segs(x => ({ kind: x.act === 'permit' ? 'done' : 'gap', text: x.act })) }];
      const draw = (t, playing) => {
        const i = Math.min(n - 1, Math.floor(t / ST + 1e-6)) - 1, p = !playing ? 1 : Math.min(1, ((t / ST) % 1) / 0.55); paint(map, walks, i, p);
        fig.say(i < 0 ? 'Six routes from the EIGRP side want to go into OSPF. Each one starts at the first entry and falls until an entry matches it. That entry decides, and nothing below it is read.' : M.note(map, M.ROUTES[i]), playing);
        const pre = l => map.lists[l].map(x => ({ cells: [`${l} ${x.seq}`, M.lineText(x)] }));
        fig.table(i < 0 ? '<h4>The prefix lists</h4>' + Kit.table(['Line', 'Says'], [...pre('SITES'), ...pre('DEFAULT')]) : `<h4>${esc(M.ROUTES[i].p)}, tag ${M.ROUTES[i].tag}</h4>` + Kit.table(['Entry', 'Matches', 'Because'], [...walks[i].tests.map(x => ({ hot: x.ok, cells: [String(x.seq), x.ok ? 'yes' : 'no', x.why] })), ...(walks[i].seq ? [] : [{ hot: true, cells: ['end', 'always', 'implicit deny'] }])]));
        const L = []; map.entries.forEach(e => { L.push({ hot: i >= 0 && walks[i].seq === e.seq, text: `route-map EIGRP-TO-OSPF, ${e.act}, sequence ${e.seq}` }, { text: '  Match clauses:' }); if (e.tag !== undefined) L.push({ text: `    tag ${e.tag}` }); if (e.list) L.push({ text: `    ip address prefix-lists: ${e.list}` }); L.push({ text: '  Set clauses:' }); if (e.set) e.set.split(', ').reverse().forEach(x => L.push({ text: `    ${x}` })); });
        fig.cli(Kit.cli('B1', 'show route-map EIGRP-TO-OSPF', L) + '\n\n' + Kit.cli('B1', 'show ip prefix-list', Object.entries(map.lists).flatMap(([k, l]) => [{ text: `ip prefix-list ${k}: ${l.length} entries` }, ...l.map(x => ({ text: `   seq ${x.seq} ${M.lineText(x)}` }))])));
      };
      player.load({ duration: T, stops: [...Array(n).keys()].map(i => i * ST).concat(T), lanes, axis: [{ t: 0, text: 'start' }, ...walks.map((x, i) => ({ t: (i + 1) * ST, text: String(i + 1) }))], draw }, at * ST);
    };
    const go = () => { load(0); player.play(); };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; if (k === 'rest') { s.order = s.order.filter(x => x !== 'rest'); if (v === 'on') s.order.push('rest'); else if (s.pick === 'rest') s.pick = 'sites'; } names(); go(); });
    const move = d => { const k = s.order.indexOf(s.pick), j = k + d; if (j < 0 || j >= s.order.length) return; [s.order[k], s.order[j]] = [s.order[j], s.order[k]]; names(); go(); };
    $('up').onclick = () => move(-1); $('down').onclick = () => move(1); $('flip').onclick = () => { const e = config().entries.find(x => x.id === s.pick); s.acts[s.pick] = e.act === 'permit' ? 'deny' : 'permit'; names(); go(); };
    names(); load(2);
  }
}
