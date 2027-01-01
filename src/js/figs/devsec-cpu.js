/* The CPU and the buckets in front of it */
{
  const D = Devsec, fig = Kit.mount('devsec-cpu', { read: 'counter', tall: true });
  if (fig) {
    const { $, player } = fig, SC = 6, s = { policy: 'none', flood: 'ping', pick: 'routing', rates: {} }, stage = $('stage'), esc = Kit.esc, num = n => Math.round(n).toLocaleString('en-US');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('role', 'group'); svg.setAttribute('aria-label', 'Four kinds of traffic on their way to the CPU of R1, and transit traffic that passes below'); svg.style.cssText = 'display:block;width:100%'; stage.append(svg);
    let w = 0, last = null, m;
    new ResizeObserver(() => { if (stage.clientWidth && stage.clientWidth !== w) { w = stage.clientWidth; if (last) paint(...last); } }).observe(stage);
    const pick = c => { s.pick = c; label(); player.show(); };
    svg.addEventListener('pointerdown', e => { const k = e.target.closest('[data-key]'); if (k) return fig.choose(k.dataset.key); const g = e.target.closest('[data-c]'); if (g) pick(g.dataset.c); });
    svg.addEventListener('keydown', e => { const g = e.target.closest('[data-c]'); if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(g.dataset.c); } });
    const cross = (x, y, r) => `<path class="cross" d="M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}"/>`;
    /* A flood shows more marks than a trickle, on a logarithmic scale. */
    const many = r => (r <= 0 ? 0 : Math.max(1, Math.min(6, Math.round(Math.log10(r) * 1.4))));
    const seen = t => { const on = t >= D.FLOOD[0] && t < D.FLOOD[1]; return { routing: m.ev.some(e => e.kind === 'change' && e.t <= t) && m.at(t).wait ? 'lsu' : 'hello', mgmt: 'ssh', icmp: on && s.flood === 'ping' ? 'ping' : null, default: on && s.flood === 'ttl' ? 'ttl' : m.o.policy === 'forgot' ? 'hello' : null }; };
    function paint(t, p) {
      last = [t, p]; if (!w) return;
      const slim = w < 560, pad = slim ? 10 : 18, box = slim ? 76 : 120, x0 = pad, x1 = w - pad - box, bx = x0 + (x1 - x0) * 0.42, bw = slim ? 62 : 84, row = slim ? 74 : 66, top = 10, H = top + 4 * row, st = m.at(t), on = m.P && t >= D.APPLY, what = seen(t), held = document.activeElement?.closest?.('[data-c]')?.dataset.c; let out = '';
      D.CLASSES.forEach((c, i) => {
        const y = top + i * row, r = m.rate(t, c), ly = y + (slim ? 54 : 46), lost = on && !m.P.count ? r.over : 0, tail = r.tail, got = r.off - lost - tail, name = D.NAME[c], kind = what[c];
        const drops = lost + tail, sum = `${num(r.off)} in, ${num(Math.max(0, got))} reach the CPU${on && m.P.count && r.over ? `, ${num(r.over)} over the rate` : ''}`;
        out += `<g ${m.P ? `class="linkbox" role="button" tabindex="0" data-c="${c}" aria-pressed="${s.pick === c}" aria-label="Choose class ${name}, ${sum}"` : ''}><rect x="${x0 - 6}" y="${y + 1}" width="${x1 - x0 - 4}" height="${row - 5}" rx="3" style="fill:transparent;stroke:${m.P && s.pick === c ? 'var(--ink)' : 'none'};stroke-width:1.5"/>`
          + `<text x="${x0}" y="${y + 18}" style="font-weight:700">${name}</text><text x="${slim ? x0 : x1 - 18}" y="${y + (slim ? 35 : 18)}" style="font-size:13px;${slim ? '' : 'text-anchor:end;'}fill:var(--soft)">${slim ? `${num(r.off)} in, ${num(Math.max(0, got))} arrive` : sum}</text>`
          + `<line class="base" x1="${x0}" x2="${x1}" y1="${ly}" y2="${ly}" style="stroke-width:2"/>`;
        if (m.P) {
          const [rate, burst] = m.rates[c], lvl = burst ? st.level[c] / burst : 0, h = 24, dead = !rate;
          out += `<rect x="${bx}" y="${ly - h / 2}" width="${bw}" height="${h}" style="fill:var(--bg);stroke:${on ? 'var(--ctl)' : 'var(--soft)'};stroke-width:2${on ? '' : ';stroke-dasharray:4 3'}"/>` + (dead ? '' : `<rect x="${bx + 1}" y="${ly - h / 2 + 1 + (h - 2) * (1 - lvl)}" width="${bw - 2}" height="${(h - 2) * lvl}" style="fill:var(--ctl-wash)"/>`)
            + `<text x="${bx + bw / 2}" y="${ly + 4.5}" style="text-anchor:middle;font-size:12.5px;font-weight:600">${dead ? 'drop all' : `${Math.floor(st.level[c] + 1e-6)} of ${burst}`}</text>`;
        }
        if (drops > 0) { const X = lost ? bx - 11 : x1 - 9; out += cross(X, ly, 6); out += `<text x="${slim ? x1 - (lost ? 12 : 20) : lost ? bx + bw + 8 : x1 - 20}" y="${ly - 11}" style="font-size:12.5px;text-anchor:${lost && !slim ? 'start' : 'end'}">${num(drops)} lost</text>`; }
        if (kind) {
          const mark = (x, k) => (kind === 'ping' || kind === 'ttl' ? `<circle class="dot" data-key="${kind}" cx="${x}" cy="${ly}" r="5"/>` : `<g class="slip" data-key="${kind}"><rect x="${x - 7}" y="${ly - 5}" width="14" height="10" rx="2"/></g>`), end = m.P ? bx - 8 : x1 - 6, a = many(r.off), b = many(got);
          for (let k = 0; k < a; k++) { const u = (p * 0.55 + k / a) % 1; if (!m.P || x0 + u * (end - x0) < bx - (lost ? 24 : 8)) out += mark(x0 + 6 + u * (end - x0 - 6 - (tail && !m.P ? 20 : 0)), k); }
          if (m.P) for (let k = 0; k < b; k++) { const u = (p * 0.55 + k / b) % 1, a0 = bx + bw + 10; out += mark(a0 + u * (x1 - 8 - a0 - (tail ? 14 : 0)), k); }
        }
        out += '</g>';
      });
      const load = m.load(t), hot = load >= 90, by = top + 2, bh = H - top - 8, qy = by + bh - 30, qh = bh - 92, f = st.q / D.QUEUE;
      out += `<rect x="${x1}" y="${by}" width="${box}" height="${bh}" rx="4" style="fill:var(--bg);stroke:var(--ink);stroke-width:2.5"/><text x="${x1 + box / 2}" y="${by + 22}" style="text-anchor:middle;font-weight:700">CPU</text>`
        + `<rect x="${x1 + 8}" y="${by + 31}" width="${box - 16}" height="24" style="fill:${hot ? 'var(--ink)' : 'transparent'}"/><text x="${x1 + box / 2}" y="${by + 49}" style="text-anchor:middle;font-weight:700;font-size:17px;fill:${hot ? 'var(--bg)' : 'var(--ink)'}">${load}%</text>`
        + `<rect x="${x1 + 14}" y="${qy - qh}" width="${box - 28}" height="${qh}" style="fill:none;stroke:var(--ctl);stroke-width:1.5"/><rect x="${x1 + 15}" y="${qy - qh * f}" width="${box - 30}" height="${Math.max(0, qh * f - 1)}" style="fill:var(--ctl)"/>`
        + `<text x="${x1 + box / 2}" y="${qy + 17}" style="text-anchor:middle;font-size:12.5px">${slim ? `queue ${st.q}` : `queue ${st.q} of ${D.QUEUE}`}</text>`;
      const on2 = s.flood === 'transit' && t >= D.FLOOD[0] && t < D.FLOOD[1], ty = H + 38, n = on2 ? 16 : 9;
      out += `<text x="${x0}" y="${H + 18}" style="font-weight:700">${slim ? 'Transit, in hardware' : 'Transit, forwarded by the hardware'}</text><text x="${w - pad}" y="${H + 18}" style="text-anchor:end;font-size:13px;fill:var(--soft)">${num(D.TRANSIT + (on2 ? D.FLOW : 0))} per s</text><line class="link" x1="${x0}" x2="${w - pad}" y1="${ty}" y2="${ty}"/>`;
      for (let k = 0; k < n; k++) out += `<circle class="dot" data-key="transit" cx="${x0 + ((p * 0.4 + k / n) % 1) * (w - 2 * pad)}" cy="${ty}" r="5"/>`;
      const h = ty + 18; svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.style.height = h + 'px'; svg.innerHTML = out;
      if (held) svg.querySelector(`[data-c="${held}"]`)?.focus({ preventScroll: true });
    }
    const label = () => { const P = D.POLICY[s.policy], [r] = P ? m.rates[s.pick] : [0]; $('who').textContent = P ? `${D.NAME[s.pick]}: packets per second` : 'No policy, so no rates'; $('rate').value = P ? r : ''; for (const k of ['rate', 'less', 'more']) { $(k).disabled = !P; $(k).style.opacity = P ? 1 : 0.45; } };
    const KIND = { hello: ['OSPF Hello', '10.0.12.2 to all OSPF routers'], lsu: ['OSPF update', '10.0.12.2 to all OSPF routers'], ssh: ['SSH, encrypted', '10.0.9.50 to R1'], ping: ['Ping to R1', '198.51.100.7 to R1'], ttl: ['TTL runs out', 'to a host behind R1'], transit: ['Transit', 'to a host behind R1'] };
    const load = at => {
      m = D.cpu(s); label(); const T = D.END / SC, seg = (list, kinds) => list.map(x => ({ a: x.a / SC, b: x.b / SC, kind: kinds[x.text], text: x.text }));
      const lanes = [{ label: 'Flood', segs: s.flood === 'none' ? [] : [{ a: D.FLOOD[0] / SC, b: D.FLOOD[1] / SC, kind: 'loop', text: { ping: 'pings to R1', ttl: 'TTL runs out at R1', transit: 'through R1' }[s.flood] }] }, { label: 'CPU', segs: seg(m.hot, { full: 'work', ok: 'done' }) }, { label: 'OSPF', segs: seg(m.states, { Full: 'done', Down: 'gap', Loading: 'wait' }) }, { label: 'SSH', segs: seg(m.sessions, { responsive: 'done', slow: 'wait', frozen: 'gap' }) }];
      const draw = (p, playing) => {
        const t = p * SC, st = m.at(t), what = seen(t), e = m.ev.filter(x => x.t <= t).pop(), ses = m.session(t), left = Math.floor(Math.max(0, D.DEAD - (t - st.heard)) + 1e-6), on = m.P && t >= D.APPLY;
        paint(t, p); fig.say(D.story(m, t), playing);
        fig.table(Kit.table(['On R1', 'Now'], [{ hot: st.state !== 'Full', cells: ['OSPF to R2', st.state === 'Down' ? 'Down' : `${st.state}, dead in ${left} s`] }, { cells: ['OSPF updates waiting', String(st.wait)] }, { hot: ses.word !== 'responsive', cells: ['SSH session', `${ses.word}, ${Math.round(ses.share * 100)}% get through`] }])
          + (m.P ? '<h4 style="margin-top:12px">Policy COPP</h4>' + Kit.table(['Class', 'Rate', 'Burst', 'Over'], D.CLASSES.map(c => ({ sel: c === s.pick, cells: [D.MAP[c].replace('COPP-', ''), m.rates[c][0] || 'drop', m.rates[c][1] || '', num(st.n[c].over)] }))) : ''));
        const logs = m.ev.filter(x => x.t <= t && (x.kind === 'down' || x.kind === 'full')).map(x => ({ hot: t - x.t < 8, text: `%OSPF-5-ADJCHG: Process 1, Nbr 10.0.255.2 on GigabitEthernet0/0/0 from ${x.kind === 'down' ? `${m.at(x.t - 0.3).state.toUpperCase()} to DOWN, Neighbor Down: Dead timer expired` : 'LOADING to FULL, Loading Done'}` }));
        const nei = Kit.cli('R1', 'show ip ospf neighbor', st.state === 'Down' ? [{ text: '' }] : [{ text: 'Neighbor ID     Pri   State           Dead Time   Address         Interface' }, { text: `10.0.255.2        1   ${(st.state === 'Full' ? 'FULL/DR' : 'LOADING/DR').padEnd(16)}00:00:${String(Math.floor(Math.min(39, left))).padStart(2, '0')}    10.0.12.2       GigabitEthernet0/0/0` }]);
        const pm = !on ? Kit.cli('R1', 'show policy-map control-plane input', [{ text: '' }]) : Kit.cli('R1', 'show policy-map control-plane input', [{ text: ' Control Plane' }, { text: '' }, { text: '  Service-policy input: COPP' }, ...D.CLASSES.flatMap(c => { const n = st.n[c], pre = n.off - n.pass - n.over, [r, b] = m.rates[c], hot = m.rate(t, c).over > 0;
          return [{ text: '' }, { text: `    Class-map: ${D.MAP[c]} (match-${c === 'default' ? 'any' : 'all'})` }, { text: `      ${n.off - pre} packets, ${n.bytes + n.overBytes} bytes` }, { text: `      Match: ${c === 'default' ? 'any' : 'access-group name ' + D.MAP[c]}` }, ...(r ? [{ text: '      police:' }, { text: `          rate ${r} pps, burst ${b} packets` }, { text: `        conformed ${n.pass} packets, ${n.bytes} bytes; actions:` }, { text: '          transmit' }, { hot, text: `        exceeded ${n.over} packets, ${n.overBytes} bytes; actions:` }, { text: `          ${m.P.count ? 'transmit' : 'drop'}` }] : [{ hot, text: '      drop' }])]; })]);
        fig.cli([logs.map(l => (l.hot ? `<mark>${esc(l.text)}</mark>` : esc(l.text))).join('\n'), nei, pm].filter(Boolean).join('\n\n'));
        if (!playing) { const keys = [...new Set([...Object.values(what).filter(Boolean), 'hello', 'transit'])]; fig.packets(keys.map(k => ({ key: k, text: KIND[k][0], sub: k === 'transit' ? 'stays in hardware' : `${m.P ? D.MAP[D.classOf(k, s.policy)].replace('COPP-', 'class ') : KIND[k][1]}` })), k => DevsecPackets.cpu(k), 'cpu', what.icmp || what.default || what.routing); }
      };
      const marks = [0, D.APPLY, ...(s.flood === 'none' ? [] : [D.FLOOD[0] + 3]), ...m.ev.map(e => e.t), ...(s.flood === 'none' ? [] : [D.FLOOD[1] + 4]), D.END].sort((a, b) => a - b).filter((x, i, a) => !i || x - a[i - 1] > 0.5);
      player.load({ duration: T, stops: marks.map(x => x / SC), lanes, axis: [0, 20, 40, 60, 80, 100, 120].map(x => ({ t: x / SC, text: x + ' s' })), draw }, at / SC);
    };
    const go = () => { load(0); player.play(); };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; if (k === 'policy') s.rates = {}; if (k === 'policy' && v === 'forgot') s.pick = 'default'; if (k === 'policy' && v === 'low') s.pick = 'routing'; go(); });
    const set = n => { if (!m.P) return; s.rates = { ...s.rates, [s.pick]: Math.max(1, Math.min(20000, Math.round(n) || 1)) }; load(player.t * SC); };
    $('rate').onchange = () => set(+$('rate').value); $('less').onclick = () => set(m.rates[s.pick][0] / 2); $('more').onclick = () => set((m.rates[s.pick][0] || 0.5) * 2);
    load(34);
  }
}
