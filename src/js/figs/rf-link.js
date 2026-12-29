/* One link, dB by dB. A corridor drawn to scale, and under it the level at every place along the way. */
{
  const M = Rf, P = RfPackets, fig = Kit.mount('rf-link', { read: true });
  if (fig) {
    const { $, player } = fig, s = { band: 5, power: 17, ant: 'built', floor: 'quiet', dir: 'down', x: 22 }, ST = 2; let v, now = null;
    const floor = new Floor($('stage'), { size: M.HALL, walls: M.WALLS, onMove: (id, x) => { if (id !== 'B') return; s.x = Math.max(M.AP.x + 1.5, Math.min(58, x)); load(player.t); } });
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'band5'); svg.setAttribute('role', 'img'); $('stage').append(svg);

    /* The level against the place. Steps inside the AP happen left of its antenna. */
    const TOP = 32, LOW = -112, H = 280;
    const chart = (i, f) => {
      const W = svg.parentNode.clientWidth; if (!W) return; const k = W / M.HALL.w, X = m => m * k, Y = d => 12 + ((TOP - d) / (TOP - LOW)) * (H - 16), up = v.m.up, sx = up ? v.x : M.AP.x, sg = up ? -1 : 1, pts = [];
      const put = (x, d) => pts.push(`${X(x).toFixed(1)} ${Y(d).toFixed(1)}`), IN = { radio: 2, cable: 5.5 };
      let marks = '';
      v.ev.forEach((e, n) => { if (n > i || ['noise', 'rate', 'both'].includes(e.id)) return; const p = n < i ? 1 : f;
        if (e.id === 'radio') { if (up) put(sx, e.level); else { put(1, e.level); put(1 + (v.a.cable ? 4.5 : 9) * p, e.level); } }
        else if (e.id === 'cable') { if (up) { put(5.5, e.was); put(5.5, e.was + e.db * p); put(5.5 - 4.5 * p, e.was + e.db * p); } else { put(5.5, e.was + e.db * p); put(5.5 + 4.5 * p, e.was + e.db * p); } }
        else if (e.id === 'antenna') { put(M.AP.x, e.was + e.db * p); if (up && p === 1) put(v.a.cable ? 5.5 : 1, e.level); }
        else { const end = e.from + (e.to - e.from) * p, st = m => M.first(v, m); for (let q = 0; q <= 14; q++) { const m = e.from + ((end - e.from) * q) / 14; put(sx + sg * m, e.was - (st(m) - st(e.from))); } if (e.wall && p === 1) put(sx + sg * e.to, e.level); } });
      const last = pts[pts.length - 1].split(' ').map(Number), done = v.ev[i].id, show = ['noise', 'rate', 'both'].includes(done), rx = up ? 1.6 : v.x, small = W < 480;
      if (show) { const a = Y(v.m.rx), b = Y(v.N), x = X(rx) + (up ? 0 : 12); marks = `<path d="M${x - 5} ${a}h10M${x} ${a}V${b}M${x - 5} ${b}h10" style="stroke:var(--ink);stroke-width:2.5;fill:none"/><text class="lab" x="${x + 9}" y="${(a + b) / 2 + 5}" style="paint-order:stroke;stroke:var(--wash);stroke-width:5px">${v.m.snr < 0 ? 'below the noise' : `SNR ${v.m.snr} dB`}</text>`; if (x + 100 > W) marks = marks.replace(`x="${x + 9}"`, `x="${x - 9}" text-anchor="end"`); }
      const lv = v.ev[i].level, flip = last[0] > W - 80;
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.height = H + 'px'; svg.setAttribute('aria-label', `Signal level along the way. Now ${lv} dBm, with noise at ${v.N} dBm.`);
      Kit.setHTML(svg, [20, 0, -20, -40, -60, -80].map(d => `<line class="base" x1="0" x2="${W}" y1="${Y(d)}" y2="${Y(d)}"/><text x="${W - 6}" y="${Y(d) - 4}" text-anchor="end" style="font-size:13px;fill:var(--soft)">${M.num(d)}${small ? '' : ' dBm'}</text>`).join('')
        + v.walls.concat(M.WALLS.filter(w => w.x1 >= v.x)).map(w => `<line class="base" x1="${X(w.x1)}" x2="${X(w.x1)}" y1="0" y2="${H}" style="stroke-width:${w.db > 5 ? 5 : 2}"/>`).join('')
        + `<rect x="0" y="${Y(v.N)}" width="${W}" height="${H - Y(v.N)}" fill="url(#hatch)" style="stroke:var(--ink)"/><text class="lab" x="${W / 2}" y="${Y(v.N) + 16}" text-anchor="middle" style="paint-order:stroke;stroke:var(--wash);stroke-width:6px">Noise ${M.dbm(v.N)}</text>`
        + `<path d="M${pts.join('L')}" style="fill:none;stroke:var(--ctl);stroke-width:3.5;stroke-linejoin:round"/>` + marks
        + `<circle cx="${last[0]}" cy="${last[1]}" r="6" style="fill:var(--ctl);stroke:var(--bg);stroke-width:1.5"/>` + (show && v.m.snr < 12 ? '' : `<text class="lab" x="${last[0] + (flip ? -10 : 10)}" y="${last[1] - 9}" text-anchor="${flip ? 'end' : 'start'}" style="paint-order:stroke;stroke:var(--wash);stroke-width:5px">${n1(lv, i, f)}</text>`));
    };
    const n1 = (lv, i, f) => M.dbm(Math.round(f < 1 ? v.ev[i].was + v.ev[i].db * f : lv));
    new ResizeObserver(() => now && chart(...now)).observe($('stage'));

    const load = at => {
      v = M.link(s); const n = v.ev.length, T = n * ST, m = v.m, name = up => (up ? 'B' : 'AP1'), AIR = ['first', 'wall', 'arrive'];
      floor.set({ things: { AP1: { ...M.AP, dbm: v.down.eirp, first: v.first, ap: true, note: `${v.down.eirp} dBm EIRP` }, B: { x: v.x, y: 6, dbm: M.PHONE, first: v.first, note: `phone, ${M.PHONE} dBm` } } });
      const a = v.ev.findIndex(e => AIR.includes(e.id)), b = v.ev.findIndex(e => e.id === 'arrive') + 1, z = v.ev.findIndex(e => e.id === 'noise'), seg = (label, list) => ({ label, segs: list.map(([x, y, text, kind]) => ({ a: x * ST, b: y * ST, text, kind })) });
      const inTx = [0, a, (m.up ? 'Phone B' : 'AP1') + (a > 1 ? ' and antenna' : ''), 'wait'], lanes = [seg('Step', [inTx, [a, b, 'through the air', 'work'], ...(z > b ? [[b, z, 'antenna', 'wait']] : []), [z, n, 'at the receiver', 'wait']])];
      const row = { radio: `${m.up ? 'Phone' : 'AP1’s'} radio`, cable: 'Cable', antenna: 'AP1’s antenna', first: 'First meter' };
      const draw = (t, playing) => {
        const i = Math.min(n - 1, Math.floor(t / ST + 1e-6)), f = t >= T ? 1 : Math.min(1, (t / ST - i) / 0.6), e = v.ev[i], air = AIR.includes(e.id);
        now = [i, f]; chart(i, f);
        floor.update(i < a ? [] : [{ from: name(m.up), to: name(!m.up), kind: 'ack', lost: i >= z && !m.rate, p: air ? t * 0.12 : 0.1 }]);
        fig.say(M.sayLink(v, i), playing);
        const rows = []; let dist = 0, wall = 0;
        v.ev.forEach((x, k) => { if (k > i) return; if (row[x.id]) rows.push({ hot: k === i, cells: [row[x.id], x.id === 'radio' ? M.dbm(x.level) : M.gain(x.db), x.id === 'radio' ? M.watts(x.level) : M.times(x.db)] });
          if (x.id === 'wall' || x.id === 'arrive') { dist -= x.path; wall -= x.wall || 0; if (x.id === 'arrive' || k === i || !v.ev[k + 1] || k + 1 > i) { rows.push({ hot: k === i, cells: [`Distance, ${x.to} m`, M.gain(dist), M.times(dist)] }); if (wall) rows.push({ hot: k === i && x.id === 'wall', cells: ['Walls', M.gain(wall), M.times(wall)] }); } } });
        rows.push({ cells: [i >= z - 1 ? `At ${m.to === 'AP1' ? 'AP1' : 'the phone'}` : 'Left so far', M.dbm(e.level), M.watts(e.level)], sel: true });
        if (i >= z) rows.push({ hot: e.id === 'noise', cells: ['SNR', `${M.num(m.snr)} dB`, m.snr < 0 ? 'under the noise' : M.times(m.snr) + ' noise'] });
        if (i > z) rows.push({ hot: e.id === 'rate', cells: ['Rate', m.rate ? `MCS ${m.rate.mcs}` : 'none', m.rate ? `${m.rate.mbps} Mb/s` : '0 Mb/s'] });
        fig.table(Kit.table(['Step', 'In dB', 'The same as'], rows));
        const list = [], got = up => (up ? v.up : v.down).rate, add = up => got(up) && list.push(up ? { key: 'probe', text: 'Probe request', sub: `phone to AP1, ${M.dbm(v.up.rx)}` } : { key: 'beacon', text: 'Beacon', sub: `AP1 to phone, ${M.dbm(v.down.rx)}` });
        if (i === n - 1) add(!m.up); if (i >= z - 1) add(m.up);
        if (!playing) fig.packets(list, k => (k === 'beacon' ? P.beacon({ ap: 'AP1', band: v.band, chan: M.linkChannel(v.band), power: v.power, signal: v.down.rx, noise: v.N }) : P.probe({ band: v.band, ch: v.ch, signal: v.up.rx, noise: v.N })), JSON.stringify(s));
        const u = v.up, joined = u.rate && v.down.rate;
        fig.cli(joined ? Kit.cli('WLC', 'show wireless client mac-address 0200.0000.0b0b detail', [{ text: 'AP Name: AP1' }, { text: `Channel : ${v.ch}` }, { text: `  Radio Signal Strength Indicator : ${u.rx} dBm`, hot: e.id === 'both' }, { text: `  Signal to Noise Ratio : ${u.snr} dB`, hot: e.id === 'both' }]) : Kit.cli('WLC', 'show wireless client summary', [{ text: 'Number of Clients: 0', hot: e.id === 'both' }]));
      };
      player.load({ duration: T, stops: v.ev.map((e, i) => i * ST).concat(T), lanes, axis: v.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'noise' ? z * ST + ST * 0.7 : at === 'start' ? 0 : Math.min(at, T));
    };
    fig.set((k, x) => { s[k] = k === 'band' || k === 'power' ? +x : x; load('start'); player.play(); });
    load('noise');
  }
}
