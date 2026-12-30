/* Minutes per year, layer by layer: what a user in the closet can expect */
{
  const M = DesignAvail, fig = Kit.mount('design-avail', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, s = { dist: 'two', repair: 4, shared: 'on', plan: 'off' }, IDS = ['access', 'dist', 'core', 'end'], GROUP = [['alone', 'Repair of one switch'], ['shared', 'One fault takes both'], ['plan', 'Upgrades'], ['rest', 'Failover, or both by chance']];
    const FILL = { alone: 'var(--soft)', shared: 'var(--ink)', plan: 'var(--rule)', rest: 'var(--bg)' }, val = (x, g) => (g === 'rest' ? x.both + x.over : x[g]);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('role', 'img'); svg.style.cssText = 'display:block;width:100%'; $('stage').append(svg);
    let w = 0, now = null; const rect = (x, y, len, h, g) => `<rect x="${x.toFixed(1)}" y="${y}" width="${Math.max(1.5, len).toFixed(1)}" height="${h}" style="fill:${FILL[g]};stroke:var(--ink);stroke-width:1.5"/>`;
    const paint = () => {
      if (!w || !now) return; const { m, id } = now, pad = 4, W = w - 2 * pad, top = Math.max(...m.layers.map(l => l.sum)); let x = pad, y = 6, out = '';
      for (const [g, t] of GROUP) { const len = 24 + t.length * 7.4; if (x + len > w - pad && x > pad) { x = pad; y += 24; } out += rect(x, y, 14, 14, g) + `<text x="${x + 20}" y="${y + 12}">${t}</text>`; x += len + 14; }
      y += 38; const seen = id === 'end' ? 3 : IDS.indexOf(id) + 1;
      m.layers.forEach((l, i) => { const on = l.id === id, dim = i >= seen; out += `<text x="${pad}" y="${y + 13}" style="font-weight:${on ? 800 : 400}">${l.name}: ${{ one: 'one switch', two: 'two switches', virtual: 'a virtual pair' }[l.kind]}</text>`;
        if (!dim) { out += `<text x="${w - pad}" y="${y + 13}" text-anchor="end" style="font-weight:800">${M.mins(l.sum)}</text>`; let a = pad; for (const [g] of GROUP) { const len = (val(l, g) / top) * W; if (len > 0.4) { out += rect(a, y + 22, len, 26, g); a += len; } } if (on) out += `<rect x="${pad - 2}" y="${y + 19}" width="${Math.max(8, a - pad + 4).toFixed(1)}" height="32" style="fill:none;stroke:var(--ink);stroke-width:4"/>`; }
        y += 68; });
      svg.setAttribute('viewBox', `0 0 ${w} ${y - 8}`); svg.style.height = y - 8 + 'px'; svg.setAttribute('aria-label', m.layers.slice(0, seen).map(l => `${l.name}: ${M.mins(l.sum)} a year`).join('. ')); Kit.setHTML(svg, out);
    };
    new ResizeObserver(() => { const n = $('stage').clientWidth; if (n && n !== w) { w = n; paint(); } }).observe($('stage'));
    const load = at => {
      const m = M.build({ dist: s.dist, repair: +s.repair, shared: s.shared === 'on', plan: s.plan === 'on' }), ST = 5, T = 4 * ST;
      const draw = p => {
        const id = IDS[Math.min(3, Math.floor(p / ST + 1e-6))], seen = id === 'end' ? 3 : IDS.indexOf(id) + 1; now = { m, id }; paint(); fig.say(M.say(m, id), player.on);
        const cell = (l, i, f) => (i < seen ? f(l) : '');
        fig.table(Kit.table(['Per year', 'Access', 'Distr.', 'Core'], [...Object.entries(M.CAUSE).map(([k, t]) => ({ cells: [t, ...m.layers.map((l, i) => cell(l, i, z => M.mins(z[k])))] })), { hot: id === 'end', cells: ['Sum', ...m.layers.map((l, i) => cell(l, i, z => M.mins(z.sum)))] }])
          + `<p class="none">${id === 'end' ? `All three: ${M.mins(m.sum)} a year, ${M.pct(m.part)} available.` : 'The total comes in the last step.'}</p>`);
        const u = m.layers[0].u; fig.cli(Kit.esc(`MTBF             ${M.MTBF.toLocaleString('en-US')} hours per switch (an example)\nMTTR             ${m.o.repair} hours\nOne switch       MTBF / (MTBF + MTTR) = ${M.pct(1 - u, 5)}\nTwo, by chance   1 − (1 − ${(1 - u).toFixed(7)})² = ${M.pct(1 - u * u, 8)}\nIn a row         ${m.layers.map(l => (1 - l.sum / M.MIN).toFixed(6)).join(' × ')} = ${M.pct(m.part)}`));
      };
      player.load({ duration: T, stops: [0, ST, 2 * ST, 3 * ST, T], lanes: [{ label: 'Adding', segs: ['access', 'distribution', 'core', 'the total'].map((text, i) => ({ a: i * ST, b: (i + 1) * ST, kind: 'done', text })) }], axis: [], draw }, at);
    };
    $('cli').setAttribute('aria-label', 'The calculation');
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(17);
  }
}
