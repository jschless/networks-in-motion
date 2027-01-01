/* Traceroute: what a TTL of zero is good for */
{
  const F = Forwarding, fig = Kit.mount('fwd-ttl', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 1.5, s = { path: 'ok' }, ladder = new Kit.Ladder($('stage'), ['A', 'R1', 'R2', 'B'], fig.choose, ['A', 'B']);
    const WHAT = { probe: e => ({ label: `UDP, TTL ${e.ttl}`, short: `TTL ${e.ttl}` }), exceeded: () => ({ label: 'Time exceeded', short: 'Exceeded' }), port: () => ({ label: 'Port unreachable', short: 'No port' }) }, NAME = { probe: 'Probe', exceeded: 'Time exceeded', port: 'Port unreachable' };
    /* The ladder draws every message as control traffic. Probes are ordinary data, so give them the data color. */
    const tint = ev => $('stage').querySelectorAll('[data-key]').forEach(g => { if (ev[g.dataset.key].kind !== 'probe') return; g.querySelector('.msg').style.stroke = 'var(--data)'; g.querySelectorAll('.tip, .say').forEach(x => (x.style.fill = 'var(--data)')); });
    let now = null; new ResizeObserver(() => now && tint(now)).observe($('stage'));
    const load = at => {
      const raw = F.trace(s.path), ev = raw.map(e => ({ ...e, ...(WHAT[e.kind]?.(e) || {}) })), n = ev.length, T = n * ST;
      const lanes = [1, 2, 3].map(k => { const segs = []; ev.forEach((e, i) => { if (e.probe !== k) return; const w = e.kind === 'probe' ? ['path', 'probe'] : e.wait ? ['gap', 'silence'] : ['work', 'answer'], l = segs[segs.length - 1]; if (l && l.text === w[1]) l.b += ST; else segs.push({ a: i * ST, b: (i + 1) * ST, kind: w[0], text: w[1] }); }); const z = segs[segs.length - 1]; if (z.text === 'silence') z.b = T; else if (z.b < T) segs.push({ a: z.b, b: T, kind: 'done', text: 'printed' }); return { label: 'TTL ' + k, segs }; });
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = ev[i], was = ev[Math.max(0, i - 1)];
        now = ev; const list = ev.map((x, k) => ({ x, k })).filter(y => y.x.kind && y.k <= i).map(y => ({ key: String(y.k), text: y.x.kind === 'probe' ? 'Probe ' + y.x.probe : NAME[y.x.kind], sub: `${y.x.from} to ${y.x.to}, TTL ${y.x.ttl}` })).reverse();
        const key = playing ? undefined : fig.packets(list, k => ForwardingPackets.traced(raw[k]), s.path);
        ladder.update(ev, pos, key); tint(ev); fig.say(e.note, playing);
        const seen = [1, 2, 3].map(k => { const ans = ev.slice(0, i + 1).find(x => x.probe === k && (x.kind === 'exceeded' || x.kind === 'port')), quiet = ev.slice(0, i + 1).some(x => x.probe === k && x.wait), sent = ev.slice(0, i + 1).some(x => x.probe === k);
          const here = ans && e.out.length >= k; return { hot: e.out.length >= k && was.out.length < k, cells: [k, here ? ans.from : quiet ? 'nobody' : '', here ? ans.src : '', here ? NAME[ans.kind] : quiet ? 'timed out' : ans ? 'answer on its way' : sent ? 'probe on its way' : 'not sent yet'] }; });
        fig.table(Kit.table(['First TTL', 'Answered by', 'Address shown', 'Message'], seen));
        fig.cli(Kit.cli('A', `traceroute -n -q 1 ${F.IP.B}`, [{ text: `traceroute to ${F.IP.B} (${F.IP.B}), 30 hops max, 60 byte packets` }, ...e.out.map((text, k) => ({ text, hot: k >= was.out.length }))]).replace('#</b>', '$</b>'));
      };
      const stop = ev.findIndex(e => e.kind === 'exceeded' && e.from === 'R2');
      player.load({ duration: T, stops: ev.map((e, i) => i * ST).concat(T), lanes, axis: ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'open' ? (stop + 0.7) * ST : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('open');
  }
}
