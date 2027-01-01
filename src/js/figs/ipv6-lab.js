/* From MAC and prefix to address, group and multicast MAC */
{
  const { derive, parse, short, macBytes, macText } = Ipv6, fig = Kit.mount('ipv6-lab', { read: true });
  if (fig) {
    const { $, player } = fig, s = { how: 'eui', prefix: '2001:db8:10::', mac: '02:00:00:12:34:56' }, stage = $('stage'), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), ROW = 50;
    svg.setAttribute('role', 'img'); svg.style.display = 'block'; svg.style.width = '100%'; stage.append(svg);
    const PRE = ['2001:db8:10::', '2001:db8:20::', 'fd12:3456:789a:1::', 'fe80::'], MACS = ['02:00:00:12:34:56', '00:1a:2b:3c:4d:5e', '02:00:00:00:00:0a'];
    let m, w = 0, last = [0, -1], error = '';
    /* Text first, then boxes measured from it, so any font works. */
    const paint = (n, now) => {
      last = [n, now]; if (!w || !m) return; const size = Math.min(17, (w - 24) / 39 / 0.63), H = m.rows.length * ROW + 14;
      svg.setAttribute('viewBox', `0 0 ${w} ${H}`); svg.style.height = H + 'px';
      const x0 = Math.max(12, (w - 39 * size * 0.63) / 2);
      svg.innerHTML = m.rows.map((r, i) => (i > n ? '' : `<g><text x="${x0}" y="${i * ROW + 21}" style="font-size:13.5px;fill:var(--soft)">${Kit.esc(r.name)}</text><g class="b"></g><text class="v" x="${x0}" y="${i * ROW + 43}" xml:space="preserve" style="font:600 ${size}px 'Atkinson Hyperlegible Mono',Menlo,Consolas,monospace">${r.segs.map(([t, k]) => `<tspan${k === 'hot' ? ' style="fill:var(--bg)"' : ''}>${Kit.esc(t)}</tspan>`).join('')}</text></g>`)).join('');
      [...svg.children].forEach((g, i) => { let at = 0; const t = g.querySelector('.v'), out = []; m.rows[i].segs.forEach(([x, k]) => { if (k) { const a = t.getStartPositionOfChar(at).x, b = t.getEndPositionOfChar(at + x.length - 1).x, y = i * ROW + 43 - size; out.push(`<rect x="${a - 2}" y="${y}" width="${b - a + 4}" height="${size + 5}" style="${k === 'hot' ? 'fill:var(--ink)' : 'fill:none;stroke:var(--ink);stroke-width:1.5'}"/>`); } at += x.length; }); g.querySelector('.b').innerHTML = out.join(''); });
      svg.setAttribute('aria-label', m.rows.slice(0, n + 1).map(r => `${r.name}: ${r.segs.map(x => x[0]).join('')}`).join('; '));
    };
    new ResizeObserver(() => { if (stage.clientWidth && stage.clientWidth !== w) { w = stage.clientWidth; paint(...last); } }).observe(stage); document.fonts?.ready.then(() => paint(...last));
    const load = at => {
      m = derive(s); const n = m.rows.length, T = n * 1.6, g = n - 2, kinds = ['ID', 'Address', 'Group'];
      const lanes = [{ label: kinds[0], segs: [{ a: 0, b: (n - 4) * 1.6, kind: 'wait', text: 'interface ID' }] }, { label: 'Addr', segs: [{ a: (n - 4) * 1.6, b: g * 1.6, kind: 'done', text: 'address' }] }, { label: 'Group', segs: [{ a: g * 1.6, b: T, kind: 'work', text: 'who hears it' }] }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / 1.6 + 0.001)); paint(i, i); fig.say(error || m.rows[i].say, playing);
        const know = k => i >= k;
        fig.table(Kit.table(['Result', ''], [{ hot: i === n - 4, cells: ['In full', know(n - 4) ? m.full : 'not yet'] }, { hot: i === n - 3, cells: ['Address', know(n - 3) ? m.addr : 'not yet'] }, { hot: i === n - 2, cells: ['Solicited-node group', know(n - 2) ? m.group : 'not yet'] }, { hot: i === n - 1, cells: ['Multicast MAC', know(n - 1) ? m.mac : 'not yet'] }]).replace(/<td>/g, '<td style="overflow-wrap:anywhere">'));
        fig.cli(know(n - 2) ? Kit.cli('A', 'ip maddress show dev eth0', [{ text: '2:      eth0' }, { hot: i === n - 1, text: `        link  ${m.mac}` }, { text: '        link  33:33:00:00:00:01' }, { hot: i === n - 2, text: `        inet6 ${m.group}` }, { text: '        inet6 ff02::1' }]) : Kit.cli('A', 'ip link show dev eth0', [{ text: '2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500' }, { hot: s.how === 'eui' && !i, text: `    link/ether ${m.ownMac} brd ff:ff:ff:ff:ff:ff` }]));
        if (!playing) fig.packets(know(n - 2) ? [{ key: 'ns', text: 'Neighbor solicitation', sub: `R1 asks for ${m.addr}` }] : [], () => Ipv6Packets.ask(m.addr), m.addr, know(n - 2) ? 'ns' : undefined);
      };
      player.load({ duration: T, stops: [...m.rows.map((r, i) => i * 1.6), T], lanes, axis: m.rows.map((r, i) => ({ t: i * 1.6, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    const show = () => { $('prefix').value = s.prefix + '/64'; $('mac').value = s.mac; };
    const put = (k, v) => {
      const p = k === 'prefix' && parse(v.replace(/\/64\s*$/, '')), b = k === 'mac' && macBytes(v); error = '';
      if (k === 'prefix') { if (p && p[0] >> 8 !== 0xff && p.slice(0, 4).some(x => x) && !p.slice(4).some(x => x)) s.prefix = short(p); else error = `“${v}” isn’t a /64 prefix. Try 2001:db8:10::/64.`; }
      else if (k === 'mac') { if (b && !(b[0] & 1)) s.mac = macText(b); else error = b ? `${v} is a group address: the last bit of its first byte is set. An interface can’t have it.` : `“${v}” isn’t a MAC address. It needs 12 hex digits, such as 02:00:00:12:34:56.`; }
      else s[k] = v;
      if (error) { player.pause(); player.show(); error = ''; return; }
      show(); load(0); player.play();
    };
    fig.set(put); const next = (l, x) => l[(l.indexOf(x) + 1) % l.length];
    $('otherp').onclick = () => put('prefix', next(PRE, s.prefix)); $('otherm').onclick = () => put('mac', next(MACS, s.mac));
    show(); load('end');
  }
}
