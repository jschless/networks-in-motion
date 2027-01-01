/* One NTP exchange, and what it can't see */
{
  const M = Monitoring, fig = Kit.mount('monitoring-ntp', { read: true });
  if (fig) {
    const { player } = fig, s = { err: 40, out: 10, back: 90, server: 'good', auth: 'off' }, SCALE = 0.04;
    const ladder = new Kit.Ladder(fig.$('stage'), ['R1', 'NTP'], fig.choose, ['NTP']);
    const load = at => {
      const m = M.ntp(s), n = m.ev.length; let T = 0;
      /* The travel time on the timeline is to scale. Everything else gets a pause to read. */
      m.ev.forEach(e => { e.p = T; e.run = e.from ? e.ms * SCALE : 0; T += e.run + (e.from ? 0.7 : 1); });
      const stops = m.ev.map(e => e.p + e.run + 0.35).concat(T), msgs = m.ev.filter(e => e.from), leg = to => msgs.filter(e => e.to === to).map(e => ({ a: e.p, b: e.p + e.run, kind: 'work', text: `${e.ms} ms` }));
      const errs = []; m.ev.forEach(e => { const l = errs[errs.length - 1], text = M.wrongBy(e.err); if (l && l.text === text) { l.b = T; return; } if (l) l.b = e.p; errs.push({ a: e.p, b: T, kind: e.err ? 'gap' : 'done', text }); });
      const lanes = [{ label: 'Out', segs: leg('NTP') }, { label: 'Back', segs: leg('R1') }, { label: 'R1 is', segs: errs }];
      const draw = (p, playing) => {
        let i = 0; m.ev.forEach((e, k) => { if (e.p <= p + 1e-9) i = k; }); const e = m.ev[i], q = p - e.p, there = !e.from || q >= e.run - 1e-9;
        const pos = i + (e.from ? there ? 0.61 : (q / e.run) * 0.6 : 0.61), done = k => k < i || (k === i && there), has = m.ev.filter((x, k) => done(k));
        const list = m.ev.map((x, k) => ({ x, k })).filter(o => o.x.pkt && o.k <= i).map(o => ({ key: String(o.k), text: o.x.label, sub: `${o.x.from} to ${o.x.to}, poll ${o.x.round + 1}` }));
        let key; if (!playing) key = fig.packets(list, k => MonitoringPackets.ntp(m, +k), JSON.stringify(s), list[list.length - 1]?.key);
        ladder.update(m.ev, Math.min(n - 0.001, pos), key); fig.say(e.note, playing);
        const r = m.rounds[e.round], cnt = has.filter(x => x.round === e.round).length, known = [cnt > 0, cnt > 1, cnt > 2, cnt > 3], all = known[3];
        const near = (e.fix || e.done ? e.t : e.t + (there && e.from ? e.ms : 0)), hot = k => cnt === k + 1 && !e.fix && !e.done;
        fig.table(Kit.table([`Poll ${e.round + 1}`, 'Time', 'Whose clock'], r.t.map((v, k) => ({ hot: hot(k), cells: ['T' + (k + 1), known[k] ? M.clock(v / 1000, 1) : '', k === 1 || k === 2 ? 'NTP' : 'R1'] })))
          + '<h4>What R1 computes</h4>' + Kit.table(['', 'Result'], [{ cells: ['Delay', all ? `${r.delay} ms` : ''] }, { hot: all && m.why !== 'auth' && m.why !== 'unsynced' && (e.fix || e.done), cells: ['Offset', all ? (m.why === 'auth' || m.why === 'unsynced' ? 'not used' : M.span(r.offset) + (r.offset < 0 ? ', R1 ahead' : r.offset > 0 ? ', R1 behind' : '')) : ''] }])
          + '<h4>What only this page knows</h4>' + Kit.table(['', 'Value'], [{ cells: ['True time', M.clock(near / 1000, 1)] }, { hot: !!e.fix, cells: ['R1’s clock', M.wrongBy(e.err)] }]));
        const synced = m.ev.some((x, k) => x.fix && k <= i), f = m.rounds.filter((x, k) => m.ev.some((y, j) => j <= i && y.round === k && (y.fix || y.done))).pop(), use = f && !m.why, seen = f && m.why !== 'auth' && m.why !== 'unsynced', st = m.why === 'unsynced' || !seen ? 16 : 2;
        const cell = (v, w) => String(v).padStart(w), days = near + e.err;
        fig.cli(Kit.cli('R1', 'show ntp associations', [{ text: '  address         ref clock       st   when   poll reach  delay   offset     disp' },
          { hot: !!e.fix, text: `${use ? '*' : ' '}~${M.IP.NTP.padEnd(16)}${(seen ? '192.0.2.123' : '.INIT.').padEnd(15)}${cell(st, 3)}${cell(seen ? 1 : '-', 7)}${cell(64, 7)}${cell(seen ? (f.n === 2 ? 3 : 1) : 0, 6)}${cell(seen ? f.delay.toFixed(3) : '0.000', 8)}${cell(seen ? f.offset.toFixed(3) : '0.000', 13)}${cell(seen ? '1.250' : '15937.', 9)}` }, { text: ' * sys.peer, # selected, + candidate, - outlyer, x falseticker, ~ configured' }])
          + '\n\n' + Kit.cli('R1', 'show clock', [{ hot: !!e.fix, text: `${synced ? '' : '*'}${M.clock(days / 1000, 1)} UTC Tue Mar 3 2026` }]));
      };
      const second = m.ev.find(e => e.round === 1), axis = [{ t: 0, text: 'Poll 1' }]; if (second) axis.push({ t: second.p, text: 'Poll 2, 64 s later' });
      player.load({ duration: T, stops, lanes, axis, draw }, at === undefined ? 0 : stops[at]);
    };
    fig.set((k, v) => { s[k] = isNaN(+v) ? v : +v; load(); player.play(); });
    load(4);
  }
}
