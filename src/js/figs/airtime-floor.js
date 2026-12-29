/* One floor, one shared medium */
{
  const M = Airtime, R = Radio, P = RadioPackets, fig = Kit.mount('airtime-floor');
  if (fig) {
    const { $, player } = fig, US = 90, s = { power: 'high', ch: 36, width: 20, b: 'stairs' }; let places = {}, m, band;
    const floor = new Floor($('stage'), { size: M.FLOOR, walls: M.WALLS, onMove: (id, x, y) => { places[id] = { x, y }; if (id === 'B') for (const r of document.getElementsByName('airtime-floor-b')) r.checked = false; load(); } });
    band = new Band($('stage'), [36, 40, 44, 48]);
    const MAC = { AP1: '02:00:00:00:a1:36', AP2: '02:00:00:00:a2:36', A: '02:00:00:00:0a:0a', B: '02:00:00:00:0b:0b', C: '02:00:00:00:0c:0c' };
    const load = at => {
      m = M.build({ ...s, places: { B: M.PLACE[s.b], ...places } }); const T = m.T / US;
      const things = {}; for (const id in m.P) things[id] = { ...m.P[id], ap: id.startsWith('AP'), note: m.link[id] ? (m.link[id].rate ? `−${-m.link[id].signal} dBm` : 'no connection') : 'ch ' + (m.spans[id][0] === m.spans[id][1] ? m.spans[id][0] : m.spans[id].join('+')) };
      floor.set({ things });
      const lanes = ['AP1', 'AP2'].map(ap => {
        const segs = m.log.filter(x => x.kind === 'data' && x.from === ap).map(x => ({ a: x.a / US, b: Math.min(T, x.b / US), kind: x.lost ? 'gap' : 'done', text: x.lost ? `to ${x.to}, lost` : `to ${x.to}` }));
        if (m.hear) for (const x of m.log) if (x.kind === 'data' && x.from !== ap && !segs.some(g => g.a < x.b / US && x.a / US < g.b)) segs.push({ a: x.a / US, b: Math.min(T, x.b / US), kind: 'hush', text: 'waits' });
        return { label: ap, segs, ticks: m.log.filter(x => x.kind === 'ack' && x.to === ap && x.b < m.T).map(x => (x.a + x.b) / 2 / US) };
      });
      const stops = [...new Set([0, ...m.log.map(x => x.a / US), T])].sort((a, b) => a - b);
      const draw = (p, playing) => {
        const t = p >= T - 1e-6 ? m.T : p * US, on = m.log.filter(x => x.a <= t + 0.01 && t + 0.01 < x.b), live = t >= m.T ? [] : on;
        floor.update(live.map(x => ({ ...x, p: (t - x.a) / (x.kind === 'ack' ? 200 : 700) }))); 
        band.update(['AP1', 'AP2'].map(id => ({ id, span: m.spans[id], on: live.find(x => (M.OF[x.from] || x.from) === id)?.kind })));
        fig.say(M.say(m, t >= m.T ? t : t + 0.01), playing);
        fig.table(Kit.table(['Client', 'Rate', 'Share of time', 'Gets'], ['A', 'B', 'C'].map(c => { const l = m.link[c], z = m.share[c]; return { hot: live.some(x => x.to === c), cells: [`${c}, on ${l.ap}`, l.rate ? `${l.rate.mbps} Mb/s` : 'none', z ? `${Math.round(100 * z.time)}%` : '0%', `${M.f(z ? z.mbps : 0)} Mb/s`] }; })));
        const seen = m.log.filter(x => x.a <= t + 0.01).slice(-8).reverse(), key = x => `${x.from}${x.a}`;
        fig.packets(seen.map(x => ({ key: key(x), text: x.kind === 'ack' ? 'Acknowledgment' : x.retry ? 'Data, retry' : 'Data', sub: `${x.from} to ${x.to}${x.lost ? ', lost' : ''}` })), k => {
          const x = seen.find(x => key(x) === k), ap = x.kind === 'data' ? x.from : x.to, o = { ch: m.ch[ap], signal: m.sig(x.from, x.to), rate: x.rate };
          return x.kind === 'data' ? P.data({ ...o, bssid: MAC[ap], client: MAC[x.to], source: '02:00:00:00:00:01', seq: x.seq, retry: x.retry }) : P.ack({ ...o, to: MAC[ap] });
        }, JSON.stringify([s, places]));
        const busy = id => { let n = 0; for (const x of m.log) if (x.b <= m.T && ((M.OF[x.from] || x.from) === id || m.hear)) n += x.b - x.a; return Math.min(99, Math.round((100 * n) / m.T)); };
        fig.cli(Kit.cli('WLC', 'show ap dot11 5ghz load-info', [{ text: 'AP Name   Channel Utilization (%)   Clients' }, ...['AP1', 'AP2'].map(id => ({ text: `${id.padEnd(10)}${String(busy(id)).padEnd(26)}${Object.values(m.link).filter(l => l.ap === id && l.rate).length}` }))]));
      };
      const slow = m.log.find(x => x.kind === 'data' && x.to === 'B') || m.log[0];
      player.load({ duration: T, stops, lanes, axis: [0, 1, 2, 3, 4, 5].map(n => ({ t: (n * 1000) / US, text: `${n} ms` })), draw, pace: p => M.pace(m, p * US + 0.01, US) }, at === 'start' ? 0 : at === 'mid' ? (slow ? (slow.a + slow.b) / 2 / US : 0) : Math.min(player.t, T));
    };
    fig.set((k, v) => { s[k] = k === 'ch' || k === 'width' ? +v : v; if (k === 'b') delete places.B; load('start'); player.play(); });
    load('mid');
  }
}
