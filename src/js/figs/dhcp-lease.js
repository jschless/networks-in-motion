/* One lease over 16 hours */
{
  const { H, END, OUR, lease, span, word } = Dhcp, fig = Kit.mount('dhcp-lease', { read: true });
  if (fig) {
    const { $, player } = fig, s = { dies: '2', down: '5.25', renew: 'open', partner: 'no' }, KIND = { Bound: 'done', Renewing: 'wait', Rebinding: 'work', 'No address': 'gap' }, SHORT = { Renewing: 'Renew', Rebinding: 'Rebind', 'No address': 'None' };
    const topo = Object.fromEntries(['no', 'yes'].map(p => { const box = document.createElement('div'); $('stage').append(box);
      return [p, { box, t: new Kit.Topology(box, { nodes: { R1: { x: 0.45, y: 0.5, up: 1 } }, hosts: [{ id: 'PC', x: 0.1, y: 0.5 }, { id: 'S1', x: 0.9, y: p === 'yes' ? 0.2 : 0.5 }, ...(p === 'yes' ? [{ id: 'S2', x: 0.9, y: 0.8 }] : [])],
        links: [{ id: 'PC-R1', a: 'PC', b: 'R1' }, { id: 'R1-S1', a: 'R1', b: 'S1' }, ...(p === 'yes' ? [{ id: 'R1-S2', a: 'R1', b: 'S2' }] : [])], onNode: () => {}, onPacket: fig.choose }) }]; }));
    const clock = t => { const x = 8 * 60 + Math.round(t / 60), h = Math.floor(x / 60) % 24, d = 2 + Math.floor(x / 1440); return `Mar 0${d} 2026 ${String(h % 12 || 12).padStart(2, '0')}:${String(x % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
    const load = at => {
      const m = lease(s), T = END / H, h = x => Math.min(T, x / H), other = s.partner === 'yes';
      for (const p in topo) topo[p].box.style.display = p === s.partner ? '' : 'none';
      /* Give each exchange as much time on screen as there is before the next one. Skip those that are too close together. */
      m.ex.forEach((x, i) => { const gap = ((m.ex[i + 1]?.t ?? Infinity) - x.t) / H; x.hop = Math.min(0.32, (gap * 0.9) / x.legs.length); x.show = x.hop >= 0.1; });
      const on = () => [{ a: 0, b: h(m.off), kind: 'done', text: 'up' }, ...(m.off < END ? [{ a: h(m.off), b: h(m.back), kind: 'gap', text: 'off' }] : []), ...(m.back < END ? [{ a: h(m.back), b: T, kind: 'done', text: 'up' }] : [])];
      const addr = m.seg.filter(x => x.state === 'No address');
      const lanes = [{ label: 'PC', segs: m.seg.map(x => ({ a: h(x.a), b: h(x.b), kind: KIND[x.state], text: SHORT[x.state] || x.state })) }, { label: 'Asks', segs: [], ticks: m.ex.map(x => h(x.t)) }, { label: 'Works', segs: [{ a: 0, b: addr.length ? h(addr[0].a) : T, kind: 'done', text: OUR }, ...addr.flatMap(x => [{ a: h(x.a), b: h(x.b), kind: 'gap', text: 'none' }, ...(x.b < END ? [{ a: h(x.b), b: T, kind: 'done', text: OUR }] : [])])] }, { label: 'S1', segs: on() }];
      const draw = (q, playing) => {
        const t = q * H, st = m.state(t), L = m.term(t), own = st !== 'No address', gone = m.ex.filter(x => x.t <= t + 1e-6), i = gone.length - 1, x = gone[i], moving = [], s1 = m.up('S1', t);
        if (x && x.show && q < T) { const u = (q - x.t / H) / x.hop, k = Math.floor(u), l = x.legs[k]; if (l) { const p = u - k; moving.push({ kind: 'slip', key: `${i}.${k}`, from: l.from, to: l.to, p: 0.33 + p * (l.lost ? 0.3 : 0.36), text: word(l.type), short: word(l.type), hollow: l.lost }); } }
        topo[s.partner].t.update({ links: { 'PC-R1': { band: own, cost: own ? OUR : 'no address', short: own ? '.21' : 'none' }, 'R1-S1': { cut: !s1, band: own && s1 }, 'R1-S2': { band: own && !s1 } }, nodes: { R1: { badge: 'gateway, relay' } }, moving });
        fig.say(m.note(t), playing);
        const near = v => Math.abs(t - v) < 0.25 * H && t >= v - 1, left = Math.max(0, L.end - t);
        fig.table(Kit.table(['', 'Now'], [{ hot: m.seg.some(g => g.a > 0 && near(g.a)), cells: ['PC’s state', st] }, { cells: ['Address', own ? OUR : 'none'] }, { hot: L.a > 0 && near(L.a), cells: ['Lease left', own ? span(left) : 'expired'] }, { cells: ['Asks', { Bound: `${L.srv}, at T1`, Renewing: `${L.srv}, unicast`, Rebinding: 'any server, broadcast', 'No address': 'any server, Discover' }[st]] }])
          + '<h4>This lease</h4>' + Kit.table(['', 'Hours on the axis'], [{ hot: near(L.t1), cells: ['T1, renew at 50%', span(L.t1)] }, { hot: near(L.t2), cells: ['T2, rebind at 87.5%', span(L.t2)] }, { hot: near(L.end), cells: ['Ends', span(L.end)] }]));
        const book = id => Kit.cli(id, 'show ip dhcp binding', id === 'S1' && !s1 ? [{ text: '(powered off)' }] : [{ text: 'IP address          Client-ID/              Lease expiration        Type' }, { text: '                    Hardware address/' }, { text: '                    User name' }, ...(own ? [{ hot: L.a > 0 && near(L.a), text: `${OUR.padEnd(20)}0102.0000.0000.0a       ${clock(L.end)}    Automatic` }] : [])]);
        fig.cli(`${book('S1')}${other ? '\n\n' + book('S2') : ''}`);
        if (!playing) {
          const list = gone.slice(-3).reverse().flatMap((x, j) => x.legs.map((l, k) => ({ key: `${i - j}.${k}`, text: word(l.type), sub: `${l.from} to ${l.to}, ${span(x.t)}${l.lost ? ', lost' : ''}` })));
          fig.packets(list, k => { const [a, b] = k.split('.').map(Number); return DhcpPackets.build(m.ex[a].legs[b].pkt); }, JSON.stringify(s), list[0]?.key);
        }
      };
      const axis = []; for (let v = 0; v <= T; v += 2) axis.push({ t: v, text: v ? v + ' h' : '0' });
      player.load({ duration: T, stops: [...m.notes.map(n => n.t / H), T], lanes, axis, draw }, at);
    };
    const check = (k, v) => { const e = $('set').querySelector(`input[name="dhcp-lease-${k}"][value="${v}"]`); if (e) e.checked = true; s[k] = v; };
    fig.set((k, v) => { s[k] = v; if (k === 'down' && s.dies === 'never') check('dies', '2'); load(0); player.play(); });
    load(7.52);
  }
}
