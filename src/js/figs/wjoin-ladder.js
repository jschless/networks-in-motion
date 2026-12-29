/* The whole join as a ladder. The header shows the controlled port as the link between the client and the AP. */
{
  const { join, SSID, MAC } = Wjoin, fig = Kit.mount('wjoin-ladder', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'pass' }, ST = 1.5, ids = ['Phone', 'AP1', 'WLC', 'DHCP'], ladder = new Kit.Ladder($('stage'), ids, fig.choose, { Phone: 'host', Scanner: 'host', AP1: 'ap', WLC: 'sw', DHCP: 'host' });
    let port = 'none'; const plain = ladder.update;
    ladder.update = (...a) => { plain.apply(ladder, a); if (!ladder.w) return; const w = ladder.w, side = Math.max(48, w * 0.1), x0 = side + ladder.ids[0].length * 4.4 + 9, x1 = side + (w - 2 * side) / 3 - 31;
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'), line = (c, st = '') => `<line class="${c}" x1="${x0}" x2="${x1}" y1="24" y2="24" style="${st}"/>`;
      g.innerHTML = port === 'none' ? '' : (port === 'open' ? line('', 'stroke:var(--path);stroke-width:18') : '') + line('link') + (port === 'open' ? '' : `<g class="bars"><line x1="${x1 - 7}" x2="${x1 - 7}" y1="12" y2="36"/></g>`);
      ladder.svg.insertBefore(g, ladder.svg.firstChild);
      /* Labels of the long arrows cross the lifeline of AP1, so they get an edge in the color of the ground. */
      for (const l of ladder.svg.querySelectorAll('.say')) l.style.cssText = 'paint-order:stroke;stroke:var(--wash);stroke-width:5px;stroke-linejoin:round'; };
    const STATE = { 1: '1, nothing yet', 2: '2, authenticated', 3: '3, associated, port blocked', 4: '4, associated, port open' };
    const load = at => {
      const m = join(s), n = m.ev.length, T = n * ST + 0.9, view = [...m.ev, ...(n < 9 ? [{}] : [])]; ladder.ids = [m.me, ...ids.slice(1)];
      const segs = (get, kind) => { const out = []; m.ev.forEach((e, i) => { const a = i ? (i + (e.from ? 0.6 : 0)) * ST : 0, text = get(e.s), k = kind(text, e.s), l = out[out.length - 1]; if (l && l.text === text && l.kind === k) return; if (l) l.b = a; out.push({ a, b: T, kind: k, text }); }); return out; };
      const lanes = [{ label: 'Step', segs: segs(x => x.step, (x, z) => (z.fail ? 'gap' : 'wait')) }, { label: 'Port', segs: segs(x => x.port, x => (x === 'open' ? 'done' : 'wait')).filter(x => x.text !== 'none') }, { label: 'WLC', segs: segs(x => x.wlc, x => (/refused|deleted/.test(x) ? 'gap' : x === 'Run' ? 'done' : 'wait')).filter(x => x.text !== 'not known') }];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], c = pos - i >= (e.from ? 0.6 : 0) || p >= T || !i ? e : m.ev[i - 1], was = i ? m.ev[i - 1].s : c.s, x = c.s, hot = k => c === e && x[k] !== was[k];
        port = x.port;
        const list = m.ev.map((y, k) => ({ key: String(k), y })).filter((o, k) => o.y.pkt && k <= pos).map(o => ({ key: o.key, text: o.y.data ? 'Encrypted data' : o.y.label, sub: `${o.y.data ? `${o.y.label}, ` : ''}${o.y.from} to ${o.y.to}${o.y.drop ? ', no answer' : ''}` })).reverse();
        let key; if (!playing) key = fig.packets(list, k => WjoinPackets.build(m, +k), s.fault, list[0]?.key);
        ladder.update(view, pos, key); fig.say(e.note, playing);
        fig.table(Kit.table([m.me, 'Now'], [{ hot: hot('state'), cells: ['802.11 state', STATE[x.state]] }, { hot: hot('keys'), cells: ['Keys', x.keys] }, { hot: hot('ip'), cells: ['Address', x.ip] }, { hot: hot('wlc'), cells: ['WLC says', x.wlc] }, { hot: hot('user'), cells: ['Its owner sees', x.user] }]) + `<p class="none">${c.t < 1 ? 'Less than a second' : `About ${Math.round(c.t)} second${Math.round(c.t) === 1 ? '' : 's'}`} after the start.</p>`);
        const known = !/not known|refused|deleted/.test(x.wlc), why = { pass: 'CO_CLIENT_DELETE_REASON_KEY_XCHNG_TIMEOUT', dhcp: 'CO_CLIENT_DELETE_REASON_IPLEARN_CONNECT_TIMEOUT' }[s.fault];
        fig.cli(Kit.cli('WLC', 'show wireless client summary', [{ text: `Number of Clients: ${known ? 1 : 0}` }, ...(known ? [{ text: '' }, { text: 'MAC Address    AP Name   Type ID  State            Protocol' }, { text: '-'.repeat(60) }, { hot: hot('wlc'), text: `0200.0000.000a AP1       WLAN 10  ${x.wlc.padEnd(16)} 11ac` }] : [])])
          + '\n\n' + Kit.cli('WLC', 'show wireless stats client delete reasons | include TIMEOUT', [{ text: x.wlc === 'deleted' ? `${why}   1` : 'no client deleted so far', hot: hot('wlc') && x.wlc === 'deleted' }]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
