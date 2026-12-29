/* Two reflectors and what they refuse from each other, message by message */
{
  const I = Ibgp, fig = Kit.mount('ibgp-rr', { read: true });
  if (fig) {
    const { $, player } = fig, s = { id: 'same', fault: 'none' }, ST = 1.9, IDS = ['C1', 'RR1', 'RR2', 'C2'], ladder = new Kit.Ladder($('stage'), IDS, fig.choose);
    const load = at => {
      const m = I.redundant(s), n = m.ev.length, T = n * ST, KIND = x => (x === 'off' ? 'gap' : 'done');
      /* Text beside RR1 and C1 would run into the labels of the long arrows. The table has their state. */
      const rows = m.ev.map(e => ({ ...e, state: { RR2: e.state.RR2.replace('via ', ''), C2: e.state.C2.replace('via ', ''), ...(e.state.RR1 === 'off' ? { RR1: 'off' } : {}) } }));
      const lanes = IDS.map(id => { const segs = [{ a: 0, b: T, text: id === 'C1' ? 'via ISP' : 'none', kind: id === 'C1' ? 'done' : 'wait' }]; m.ev.forEach((e, i) => { const a = (i + (e.from ? 0.6 : 0)) * ST, l = segs[segs.length - 1]; const x = e.state[id]; if (l && l.text === x) return; if (l) l.b = a; segs.push({ a, b: T, text: x, kind: x === 'none' ? 'gap' : KIND(x) }); }); return { label: id, segs }; });
      lanes.push({ label: 'Refused', segs: m.ev.map((e, i) => ({ e, i })).filter(o => o.e.drop).map(({ i }) => ({ a: i * ST + 0.3, b: (i + 1) * ST - 0.3, kind: 'gap', text: '' })) });
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos + 1e-6), done = p >= T - 1e-6 || pos - i >= 0.6 || !m.ev[i].from, e = m.ev[i], st = done ? e : m.ev[i - 1] || { snap: Object.fromEntries(IDS.map(x => [x, { paths: [], best: null }])), show: Object.fromEntries(IDS.map(x => [x, ['% Network not in table']])), refused: [], state: {} }, was = m.ev[i - 1] || st;
        const list = m.ev.map((x, k) => ({ x, k })).filter(o => o.x.pkt && o.k <= i).reverse().map(({ x, k }) => ({ key: String(k), text: x.pkt.path ? 'UPDATE' : 'UPDATE, withdraw', sub: `${x.from} to ${x.to}${x.drop ? ', refused' : ''}` }));
        let key; if (!playing) key = fig.packets(list, k => IbgpPackets.update(m.net, m.ev[+k].pkt, JSON.stringify(s)), JSON.stringify(s));
        ladder.update(rows, pos, key); fig.say(e.note, playing);
        const name = x => (x === '10.255.0.100' ? '.100' : I.NAME[x]), txt = q => (q.ebgp ? 'from the ISP' : `from ${q.from}, list ${q.list.length ? q.list.map(name).join(', ') : 'empty'}`), gone = id => (e.state[id] === 'off' ? 'off' : 'none');
        fig.table(Kit.table(['Router', 'Best path', 'Spare'], IDS.map(id => { const { paths, best } = st.snap[id]; const spare = paths.filter(q => q.from !== best?.from); return { hot: done && i > 0 && JSON.stringify(paths) !== JSON.stringify(was.snap[id].paths), cells: [id, best ? txt(best) : gone(id), spare.map(txt).join('; ') || 'none'] }; }))
          + '<h4>Refused so far</h4>' + (st.refused.length ? Kit.table(['Copy', 'Rule'], st.refused.map((x, k) => ({ hot: k === 0 && e.drop && done, cells: [`${x.from} to ${x.to}`, x.rule === 'originator' ? `ORIGINATOR_ID is ${x.to}` : `CLUSTER_LIST has ${x.to}’s ID`] }))) : '<p class="none">Nothing yet.</p>'));
        const log = []; if (e.drop && done) log.push(`BGP(0): ${m.net.R[e.from].rid} rcv UPDATE about ${I.PREFIX} -- DENIED due to: ${e.pkt.refused === 'originator' ? 'ORIGINATOR is us;' : 'reflected from the same cluster;'}`);
        const out = id => Kit.cli(id, `show ip bgp ${I.PREFIX.split('/')[0]}`, st.show[id].map(text => ({ text, hot: /Originator|not in table/.test(text) })));
        fig.cli((log.length ? `<b>${e.to}</b>, with debug ip bgp updates in\n<mark>${log[0]}</mark>\n\n` : '') + out('RR2') + '\n\n' + out('C2'));
      };
      const stops = m.ev.map((e, i) => i * ST).concat(T);
      player.load({ duration: T, stops, lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'clash' ? 3.8 * ST : at === 'fault' && s.fault !== 'none' ? Math.max(0, m.steady - 1) * ST : 0);
    };
    /* A new fault starts from the finished picture. A new cluster ID starts from the beginning. */
    fig.set((k, v) => { s[k] = v; load(k === 'fault' ? 'fault' : 0); player.play(); });
    load('clash');
  }
}
