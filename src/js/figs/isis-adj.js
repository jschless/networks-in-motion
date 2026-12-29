/* Which Hellos make an IS-IS adjacency, and at which level */
{
  const M = Isis, P = IsisPackets, RS = ['R1', 'R2'], other = { R1: 'R2', R2: 'R1' }, fig = Kit.mount('isis-adj', { read: true });
  if (fig) {
    const { $, player } = fig, s = { l1: '12', l2: '12', area: 'other', mtu: '1500', pad: 'on' }, ST = 1.5, ladder = new Kit.Ladder($('stage'), RS, fig.choose);
    const LV = { 1: 'level 1', 2: 'level 2', 12: 'both levels' };
    const load = at => {
      const m = M.adjacency({ ...s, ...P.sizes }), n = m.ev.length, T = n * ST + 0.9, word = x => x.split(',')[0];
      const lanes = RS.map(id => { const segs = []; m.ev.forEach((e, i) => { const l = segs[segs.length - 1], x = e.state[id], a = i ? (i + 0.6) * ST : 0; if (l && l.text === x) return; if (l) l.b = a; segs.push({ a, b: T, kind: word(x) === 'Up' ? 'done' : 'wait', text: x }); }); return { label: id, segs, ticks: m.ev.flatMap((e, i) => (e.to === id && !e.drop ? [(i + 0.6) * ST] : [])) }; });
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], st = pos - i >= 0.6 || p >= T || !i ? e.state : m.ev[i - 1].state, was = i ? m.ev[i - 1].state : st;
        const list = m.ev.map((x, k) => ({ key: String(k), x })).filter((o, k) => o.x.from && k <= pos).map(o => ({ key: o.key, text: o.x.label, sub: `${o.x.from} to ${o.x.to}${o.x.drop ? ', dropped' : ''}` })).reverse();
        let key; if (!playing) key = fig.packets(list, k => P.adj(m, m.ev[k]), JSON.stringify(s));
        ladder.update(m.ev, pos, key); fig.say(e.note, playing);
        const c = m.cfg, row = (name, f, bad) => ({ hot: bad, cells: [bad ? name + ' ≠' : name, f('R1'), f('R2')] }), have = r => st[r].split(', ')[1]?.replace('L1 L2', 'L1 and L2') || 'none';
        fig.table(Kit.table(['', 'R1', 'R2'], [{ hot: RS.some(r => word(st[r]) !== word(was[r])), cells: ['State', word(st.R1), word(st.R2)] }, row('Offers', r => LV[r === 'R1' ? s.l1 : s.l2], m.why === 'level'), row('Area', r => c[r].area, m.why === 'area'), row('MTU', r => c[r].mtu, m.giant || m.stuck), { cells: ['Has the other’s LSP', have('R1'), have('R2')] }]));
        const type = m.up.map(l => 'L' + l).join(''), giants = m.ev.filter((x, k) => k <= pos - 0.6 && x.to === 'R2' && x.drop && (m.giant || x.pkt.kind === 'lsp')).length;
        const one = r => Kit.cli(r, 'show isis neighbors', word(st[r]) === 'Down' ? [{ text: '(no neighbors)' }] : [{ text: 'System Id       Type Interface     IP Address      State Holdtime Circuit Id' }, { hot: word(st[r]) !== word(was[r]), text: `${other[r].padEnd(16)}${type.padEnd(5)}Gi0/1         10.0.12.${other[r][1].padEnd(8)}${word(st[r]).toUpperCase().padEnd(6)}27       01` }]);
        fig.cli(one('R1') + '\n\n' + one('R2') + (giants ? '\n\n' + Kit.cli('R2', 'show interfaces GigabitEthernet0/1 | include giants', [{ hot: true, text: `     0 runts, ${giants} giants, 0 throttles` }]) : ''));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
