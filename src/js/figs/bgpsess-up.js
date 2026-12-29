/* Two routers bring a BGP session up, or fail at one of the checks on the way */
{
  const S = BgpSess, fig = Kit.mount('bgpsess-up', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, STEP = 1.5, stage = $('stage'), RS = ['R1', 'R2'], KIND = { Established: 'done', Idle: 'gap', 'no BGP': 'gap' };
    /* The case with a router in between needs a third column. Only one of the two ladders is shown. */
    const box = n => { const d = document.createElement('div'); stage.append(d); return { d, ladder: new Kit.Ladder(d, n, fig.choose) }; }, two = box(RS), three = box(['R1', 'X', 'R2']);
    const load = (fault, at) => {
      const m = S.up(fault), pk = BgpSessPackets.up(m), n = m.ev.length, T = n * STEP, L = m.far ? three : two;
      two.d.hidden = m.far; three.d.hidden = !m.far;
      const lanes = RS.map(r => { const segs = []; m.ev.forEach((e, i) => { const a = i ? (i + 0.6) * STEP : 0, l = segs[segs.length - 1], text = e.state[r]; if (l && l.text === text) return; if (l) l.b = a; segs.push({ a, b: T, text, kind: (i && KIND[text]) || 'wait' }); }); return { label: r, segs }; });
      const tcp = m.ev.findIndex(e => e.kind === 'ack'), shut = m.ev.findIndex(e => e.kind === 'notif'); lanes.push({ label: 'TCP', segs: [{ a: 0, b: tcp < 0 ? T : (tcp + 0.6) * STEP, kind: 'gap', text: 'no connection' }, ...(tcp < 0 ? [] : [{ a: (tcp + 0.6) * STEP, b: shut < 0 ? T : (shut + 0.6) * STEP, kind: 'done', text: 'connected' }]), ...(shut < 0 ? [] : [{ a: (shut + 0.6) * STEP, b: T, kind: 'gap', text: 'closed' }])] });
      /* The longest state doesn’t fit beside the ladder on a phone. */
      const slim = m.ev.map(x => ({ ...x, state: Object.fromEntries(Object.entries(x.state).map(([r, v]) => [r, v.replace('OpenConfirm', 'OpenConf').replace('Established', 'Estab').replace('Active', m.far ? 'Act.' : 'Active')])) }));
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / STEP), i = Math.floor(pos), e = m.ev[i], settled = pos - i >= 0.6 || p >= T || i === 0, j = settled ? i : i - 1, st = m.ev[j].state, was = m.ev[Math.max(0, j - 1)].state;
        let key; if (!playing) key = fig.packets(m.ev.map((x, k) => ({ x, k })).filter(o => o.x.from && o.k <= i).reverse().map(({ x, k }) => ({ key: String(k), text: x.short, sub: `${x.from} to ${x.to}${x.drop ? ', dropped' : ''}` })), k => pk[k], fault);
        L.ladder.update(stage.clientWidth < 480 ? slim : m.ev, pos, key); fig.say(e.note, playing);
        const c = m.c, row = (name, f, bad) => ({ hot: bad, cells: [name, f('R1'), f('R2')] }), nb = (r, v) => (c[r].bgp ? v : 'none');
        fig.table(Kit.table(['', 'R1', 'R2'], [row('State', r => st[r]), row('Own AS', r => nb(r, c[r].as), fault === 'as'), row('Expects AS', r => nb(r, c[r].expect), fault === 'as'), row('Neighbor', r => nb(r, c[r].peer), fault === 'refuse' || m.far || fault.startsWith('source')), row('Sends from', r => nb(r, c[r].src), fault.startsWith('source')),
          row('Route to it', r => (c[r].route ? (m.far ? 'yes, two links' : 'yes') : 'none'), fault === 'route'), row('Password', r => (c[r].pass ? `“${c[r].pass}”` : 'none'), fault === 'pass'), row('Hold time', r => nb(r, `${c[r].hold} s`))]));
        const seen = m.ev.slice(0, j + 1), one = r => {
          const o = r === 'R1' ? 'R2' : 'R1', log = seen.flatMap((x, k) => (x.log[r] ? [{ text: x.log[r], hot: k === j }] : []));
          if (!c[r].bgp) return Kit.cli(r, 'show ip bgp summary', [{ text: '% BGP not active' }]);
          const B = ['open', 'ka', 'notif', 'update'], cnt = f => seen.filter(x => B.includes(x.kind) && x.from === f).length, up = st[r] === 'Established', pfx = seen.some(x => x.kind === 'update' && x.from === o) ? 1 : 0;
          return Kit.cli(r, 'show ip bgp summary', [{ text: 'Neighbor        V        AS MsgRcvd MsgSent  Up/Down  State/PfxRcd' }, { hot: st[r] !== was[r], text: `${c[r].peer.padEnd(16)}4 ${String(c[r].expect).padStart(9)} ${String(cnt(o)).padStart(7)} ${String(cnt(r)).padStart(7)}  ${(up ? '00:00:01' : 'never').padEnd(8)} ${up ? pfx : st[r]}` }])
            + `\n\n<b>Log of ${r}</b>\n` + (log.length ? log.map(l => (l.hot ? `<mark>${Kit.esc(l.text)}</mark>` : Kit.esc(l.text))).join('\n') : 'nothing about this session');
        };
        fig.cli(one('R1') + '\n\n' + one('R2'));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * STEP).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * STEP, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { load(v, 0); player.play(); });
    load('as', 6.7 * STEP);
  }
}
