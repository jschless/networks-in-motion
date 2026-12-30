/* One change, sent three times by three kinds of tool */
{
  const { idem } = Automation, fig = Kit.mount('automation-idem', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, s = { task: 'ntp', how: 'compare', words: 'stored' }, ST = 1.8;
    const go = k => { player.pause(); player.seek((+k + 0.7) * ST); };
    const ladder = new Kit.Ladder($('stage'), ['CTL', 'R1', 'Ana'], go, { CTL: 'host', Ana: 'host' });
    const load = at => {
      const m = idem(s), { ev, T } = m, n = ev.length, D = n * ST + 0.6, mid = i => (i ? (i + 0.6) * ST : 0);
      const runs = (val, kind) => { const segs = []; ev.forEach((e, i) => { const v = val(e), l = segs[segs.length - 1]; if (l && l.v === v && !(e.end && val === tool)) return; if (l) l.b = mid(i); segs.push({ a: mid(i), b: D, v, kind: kind(v), text: v }); }); return segs; };
      const tool = e => e.report, truth = e => (e.match ? 'as you want it' : 'differs');
      const lanes = [{ label: 'Tool', segs: runs(tool, v => ({ ok: 'done', changed: 'work', 'not run': 'loop' }[v] || 'wait')) }, { label: 'Sent', segs: [], ticks: ev.flatMap((e, i) => (e.sends ? e.lines : []).map((_, k) => mid(i) - 0.5 + k * 0.22)) }, { label: 'R1', segs: runs(truth, v => (v === 'differs' ? 'gap' : 'done')) }];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), arrived = pos - i >= 0.6 || !i || p >= D - 1e-6, e = arrived ? ev[i] : ev[i - 1], fresh = arrived ? ev[i] : null;
        ladder.update(ev, pos); fig.say(ev[i].note, playing);
        const all = [...new Set([...T.want, ...e.cfg])].sort(), strip = l => l.replace(/^ntp server /, '').replace(/^description /, '').replace('permit tcp', 'permit').replace('0.0.0.255 ', '').replace(/ any eq 22$/, '').replace(' any any log', '');
        fig.table(Kit.table(['', 'You want', 'On R1'], all.map(l => ({ hot: T.want.includes(l) !== e.cfg.includes(l), cells: [strip(l), T.want.includes(l) ? 'yes' : 'no', e.cfg.includes(l) ? 'yes' : 'no'] })))
          + Kit.table(['', ''], [{ cells: ['The tool reports', e.report] }, { cells: ['Really', truth(e)] }, { cells: ['Lines sent so far', e.sentTotal] }]));
        const was = fresh ? fresh.was || e.cfg : e.cfg, line = l => ({ hot: !was.includes(l), text: (T.parent ? ' ' : '') + l });
        const cfg = Kit.cli('R1', T.show, [...(T.parent ? [{ text: T.parent }] : []), ...e.cfg.map(line)]);
        const last = [...ev.slice(0, i + 1)].reverse().find((x, k) => x.end && (k || arrived));
        const sent = last ? `Run ${last.run} sent:\n${last.lines.length ? [T.parent, ...last.lines].filter(Boolean).map((l, k) => Kit.esc((T.parent && k ? ' ' : '') + l) + (last.replies[k - (T.parent ? 1 : 0)] && (k || !T.parent) ? `\n<mark>${Kit.esc(last.replies[k - (T.parent ? 1 : 0)])}</mark>` : '')).join('\n') : 'nothing'}\n\n` : '';
        fig.cli(sent + cfg);
      };
      const axis = [1, 2, 3].map(r => ({ t: ev.findIndex(e => e.run === r) * ST, text: `Run ${r}` })); axis[2].t = (ev.findIndex(e => e.hand) + 1) * ST; axis.splice(2, 0, { t: ev.findIndex(e => e.hand) * ST, text: 'Ana' });
      player.load({ duration: D, stops: ev.map((e, i) => i * ST).concat(D), lanes, axis, draw }, at === 'open' ? (ev.findIndex(e => e.end && e.run === 2) + 0.95) * ST : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('open');
  }
}
