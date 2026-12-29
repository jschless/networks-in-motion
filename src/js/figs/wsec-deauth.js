/* A goodbye that anybody can write, and the question that exposes it */
{
  const M = Wsec, P = WsecPackets, fig = Kit.mount('wsec-deauth', { read: true });
  if (fig) {
    const { $, player } = fig, s = { net: 'required', client: 'yes', event: 'forged' }, ST = 1.8, SHAPE = { Stranger: 'host', Phone: 'host', AP1: 'ap' };
    /* The stranger stands beside its victim, so that no message crosses the third line. */
    const box = () => $('stage').appendChild(document.createElement('div')), left = box(), right = box(), sides = [[left, new Kit.Ladder(left, ['Stranger', 'Phone', 'AP1'], fig.choose, SHAPE)], [right, new Kit.Ladder(right, ['Phone', 'AP1', 'Stranger'], fig.choose, SHAPE)]];
    const KIND = { Up: 'done', Down: 'gap', Asks: 'work' }, WORD = { off: 'Disabled', optional: 'Optional', required: 'Required' };
    const load = at => {
      sides.forEach(([d], i) => (d.hidden = i !== +(s.event === 'join')));
      const m = M.deauth(s), n = m.ev.length, T = n * ST + 0.6, first = { Phone: 'Down', AP1: 'Down' };
      const lanes = ['Phone', 'AP1'].map(id => { const segs = [{ a: 0, b: T, kind: 'wait', text: 'Joins' }]; m.ev.forEach((e, i) => { const x = e.state[id], a = (i + (e.from ? 0.6 : 0)) * ST, l = segs[segs.length - 1]; if (l.text === x || (l.text === 'Joins' && x === 'Down')) return; l.b = a; segs.push({ a, b: T, kind: KIND[x], text: x }); }); return { label: id, segs, ticks: m.ev.flatMap((e, i) => (e.to === id && !e.drop ? [(i + 0.6) * ST] : [])) }; });
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], before = i ? m.ev[i - 1].state : first, st = pos - i >= 0.6 || !e.from || p >= T ? e.state : before;
        let key; if (!playing) { const list = m.ev.map((x, k) => ({ x, k })).filter(o => o.x.from && o.k <= pos).reverse(); key = fig.packets(list.map(o => ({ key: String(o.k), text: o.x.label, sub: `${o.x.from} to ${o.x.to}${o.x.drop ? ', dropped' : ''}` })), k => P.managed(m, m.ev[k]), Object.values(s).join()); }
        sides[+(s.event === 'join')][1].update(m.ev, pos, key); fig.say(e.note, playing);
        const S = { Phone: { Up: 'Connected', Down: 'Not connected', Asks: 'Connected, checking' }, AP1: { Up: 'Has the session', Down: 'No session', Asks: 'Has the session, checking' } };
        fig.table(Kit.table(['', 'Phone', 'AP1'], [{ hot: st !== before, cells: ['Session', S.Phone[st.Phone], S.AP1[st.AP1]] }, { hot: m.refused, cells: ['Protected frames', m.can ? 'Can do it' : 'Can’t do it', WORD[s.net]] }, { cells: ['In this session', m.refused ? 'refused' : m.on ? 'on' : 'off', m.refused ? 'refused' : m.on ? 'on' : 'off'] }]));
        const known = st.AP1 !== 'Down';
        fig.cli(Kit.cli('WLC', 'show wlan name Corp | include PMF Support', [{ text: `PMF Support : ${WORD[s.net]}` }]) + '\n\n' + Kit.cli('WLC', 'show wireless client mac-address 0200.0000.0b0b detail | include 802.11w', [{ text: known ? `Protected Management Frame - 802.11w : ${m.on ? 'Yes' : 'No'}` : '(the controller has no such client now)', hot: known && !m.on }]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? Math.min(T, 3 * ST + 1.3) : 0);
    };
    fig.set((k, v) => { s[k] = v; load(); player.play(); });
    load('end');
  }
}
