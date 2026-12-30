/* One switchover, three ways to restart OSPF, and what the neighbor makes of it */
{
  const M = DesignNsf, { dur } = Design, fig = Kit.mount('design-nsf', { read: true });
  if (fig) {
    const { $, player } = fig, s = { way: 'sso', fault: 'none' }, STEP = 2.6;
    const ladder = new Kit.Ladder($('stage'), ['D', 'C1'], fig.choose, { D: 'sw', C1: 'sw' }), clock = t => (t < 0 ? 'before' : t ? dur(t) : '0');
    const load = at => {
      const m = M.run(s.way, s.fault), ev = m.ev, n = ev.length, T = n * STEP, all = Object.fromEntries(Object.keys(M.WAYS).map(w => [w, M.run(w, s.fault).out]));
      const run = f => ev.reduce((o, e, i) => { const x = f(e), l = o.at(-1); if (l && l.text === x.text) l.b = (i + 1) * STEP; else o.push({ ...x, a: i * STEP, b: (i + 1) * STEP }); return o; }, []);
      const lanes = [{ label: 'D', segs: run(e => ({ text: e.state.D, kind: e.state.D === 'Full' ? 'done' : e.state.D === 'no CPU' ? 'gap' : 'wait' })) }, { label: 'C1', segs: run(e => ({ text: e.state.C1, kind: /^Full/.test(e.state.C1) ? 'done' : 'wait' })) }, { label: 'Route', segs: run(e => ({ text: e.route ? 'through D' : 'none', kind: e.route ? 'path' : 'gap' })) }];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / STEP), i = Math.floor(pos), e = ev[i], was = ev[Math.max(0, i - 1)]; let key;
        if (!playing) { const list = ev.map((o, k) => ({ o, k })).filter(x => x.k <= i && x.o.pkt).reverse(); key = fig.packets(list.map(({ o, k }) => ({ key: String(k), text: o.label, sub: `${o.from} to ${o.to}, ${clock(o.t)}` })), k => DesignPackets.make(ev[+k]), JSON.stringify(s)); }
        ladder.update(p >= T ? [...ev, {}] : ev, p >= T ? n : pos, key); fig.say(e.note, playing);
        fig.table(Kit.table(['Now', ''], [{ hot: e.state.C1 !== was.state.C1, cells: ['D, seen by C1', e.state.C1] }, { hot: e.state.D !== was.state.D, cells: ['C1, seen by D', e.state.D] }, { hot: e.route !== was.route, cells: ['C1’s route to the closets', e.route ? 'through D' : 'none'] }])
          + '<h4>Time without a route, with this fault</h4>' + Kit.table(['Method', 'Cut off for'], Object.entries(M.WAYS).map(([w, t]) => ({ sel: w === s.way, cells: [t, all[w] ? dur(all[w]) : 'nothing'] }))));
        const up = { Full: 'FULL', 'Full, helper': 'FULL', Init: 'INIT', ExStart: 'EXSTART', Exchange: 'EXCHANGE' }[e.state.C1], hot = e.state.C1 !== was.state.C1;
        fig.cli(Kit.cli('C1', 'show ip ospf neighbor', up ? [{ text: 'Neighbor ID     Pri   State           Dead Time   Address         Interface' }, { hot, text: `10.255.0.11       0   ${(up + '/  -').padEnd(16)}00:00:38    10.1.13.2       TenGigabitEthernet1/0/3` }] : [{ hot, text: '(no neighbors on this interface)' }])
          + '\n\n' + Kit.cli('C1', 'show ip route ospf | include 10.0.10.0', [e.route ? { hot: !was.route, text: `O        10.0.10.0/24 [110/2] via 10.1.13.2, ${was.route ? '01:12:40' : '00:00:01'}, TenGigabitEthernet1/0/3` } : { hot: was.route, text: '(no route)' }]));
      };
      player.load({ duration: T, stops: ev.map((e, i) => i * STEP).concat(T), lanes, axis: ev.map((e, i) => ({ t: i * STEP, text: clock(e.t) })).filter((x, i, l) => !i || x.text !== l[i - 1].text), draw }, at === 'open' ? ev.findIndex(e => !e.route) * STEP + STEP * 0.7 : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('open');
  }
}
