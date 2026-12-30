/* An EEM applet, from the log message to the command */
{
  const { eem } = Automation, fig = Kit.mount('automation-eem', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, s = { what: 'pull', applet: 'bounce', fault: 'none' }, ST = 1.5, ids = ['Gi0/1', 'Log', 'EEM', 'CLI'];
    const ladder = new Kit.Ladder($('stage'), ids, k => { player.pause(); player.seek((+k + 0.7) * ST); }, Object.fromEntries(ids.map(i => [i, 'sw'])));
    const load = at => {
      const m = eem(s), { ev, A, acts } = m, n = ev.length, D = n * ST + 0.3, mid = i => (i ? (i + 0.6) * ST : 0), port = [], run = [];
      ev.forEach((e, i) => { const l = port[port.length - 1]; if (!l || l.text !== e.port) { if (l) l.b = mid(i); port.push({ a: mid(i), b: D, text: e.port, kind: e.port === 'up' ? 'done' : 'gap' }); }
        const inRun = e.runs && !e.end && !(e.state.EEM === 'limited'), r = run[run.length - 1]; if (inRun && (!r || r.n !== e.runs)) { if (r && r.b === D) r.b = mid(i); run.push({ a: mid(i), b: D, n: e.runs, text: `run ${e.runs}`, kind: 'work' }); } else if (!inRun && r && r.b === D) r.b = mid(i) - (e.end ? 0.6 * ST : 0); });
      const lanes = [{ label: 'Gi0/1', segs: port }, { label: 'Applet', segs: run }, { label: 'Log', segs: [], ticks: ev.flatMap((e, i) => (e.from === 'Gi0/1' ? [mid(i)] : [])) }];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), arrived = pos - i >= 0.6 || !i || p >= D - 1e-6, e = arrived ? ev[i] : ev[i - 1], was = ev[Math.max(0, i - 1)];
        ladder.update(ev, pos); fig.say(ev[i].note, playing);
        const h = k => arrived && e[k] !== was[k];
        fig.table(Kit.table(['', 'Now'], [{ hot: h('port'), cells: ['Gi0/1', e.port] }, { hot: h('runs'), cells: [`Runs of ${A.name}`, e.runs] }, { hot: h('refused'), cells: ['Commands refused', e.refused] }, { cells: ['Rate limit', A.limit ? `${A.limit} s` : 'none'] }]));
        fig.cli(Kit.cli('R1', 'show logging | include Gigabit', m.log.length && e.log ? m.log.slice(0, e.log).map((text, k) => ({ text, hot: k >= was.log })) : [{ text: '(nothing yet)' }])
          + '\n\n' + Kit.cli('R1', 'show running-config | section event manager', [{ text: `event manager applet ${A.name}` }, { text: ` event syslog pattern "${A.pattern}"${A.limit ? ` ratelimit ${A.limit}` : ''}` }, ...acts.map((a, k) => ({ text: ` action ${a.label} cli command "${a.cmd}"`, hot: arrived && e.act === k }))]));
      };
      player.load({ duration: D, stops: ev.map((e, i) => i * ST).concat(D), lanes, axis: ev.map((e, i) => ({ t: i * ST, text: String(i) })), draw }, at === 'open' ? (ev.findIndex(e => e.state.EEM === 'run 2') + 0.95) * ST : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('open');
  }
}
