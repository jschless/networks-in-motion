/* Hidden clients, with and without a reservation */
{
  const M = AirtimeHidden, fig = Kit.mount('airtime-hidden', { read: true });
  if (fig) {
    const { $, player } = fig, s = { protect: 'none', count: 1, b: 'behind' }; let places = {}, m;
    const floor = new Floor($('stage'), { size: M.FLOOR, walls: M.WALLS, onMove: (id, x, y) => { places[id] = { x, y }; if (id === 'B') for (const r of document.getElementsByName('airtime-hidden-b')) r.checked = false; load(); } });
    const NAME = { data: 'Data', rts: 'RTS', cts: 'CTS', ack: 'Acknowledgment' };
    const load = at => {
      m = M.build({ ...s, places: { B: M.PLACE[s.b], ...places } }); const US = m.T / 40, T = m.T / US, ids = ['A', 'B', 'AP1'];
      const things = {}; for (const id in m.P) things[id] = { ...m.P[id], ap: id === 'AP1', note: id === 'AP1' ? '' : m.link[id].rate ? `−${-m.link[id].signal} dBm` : 'no connection' };
      floor.set({ things });
      const lanes = ids.map(id => ({ label: id, segs: m.log.filter(x => x.from === id).map(x => ({ a: x.a / US, b: Math.min(T, x.b / US), kind: x.lost ? 'gap' : x.kind === 'data' ? 'done' : 'work', text: x.kind === 'data' ? (x.lost ? 'lost' : 'data') : '' })) }));
      const draw = (p, playing) => {
        const end = p >= T - 1e-6, t = end ? m.T : p * US + 0.01, live = end ? [] : m.log.filter(x => x.a <= t && t < x.b), seen = m.log.filter(x => x.a <= t).slice(-8).reverse();
        floor.update(live.map(x => ({ ...x, kind: x.kind === 'data' ? 'data' : 'ack', p: (t - x.a) / (x.kind === 'data' ? 700 : 200) })));
        fig.say(m.cues.findLast(c => c.t <= t).text, playing);
        fig.table(Kit.table(['Client', 'Rate', 'Packets failed', 'Gets'], ['A', 'B'].map(c => ({ hot: live.some(x => x.from === c), cells: [c, m.link[c].rate ? `${m.link[c].rate.mbps} Mb/s` : 'none', `${Math.round(100 * m.share[c].loss)}%`, `${M.f(m.share[c].mbps)} Mb/s`] })).concat({ cells: ['Both', '', '', `${M.f(m.share.A.mbps + m.share.B.mbps)} Mb/s`] })));
        fig.packets(seen.map(x => ({ key: x.from + x.a, text: x.kind === 'data' && x.retry ? 'Data, retry' : x.kind === 'ack' && x.n > 1 ? 'Block ack' : NAME[x.kind], sub: `${x.from === x.to ? `${x.from} to itself` : `${x.from} to ${x.to}`}${x.lost ? ', lost' : ''}` })), k => { const x = seen.find(x => x.from + x.a === k); return AirtimePackets.make(x, { signal: x.from === 'AP1' ? m.sig('AP1', x.to) : m.sig(x.from, 'AP1'), mbps: M.BASIC }); }, JSON.stringify([s, places]));
        fig.cli(Kit.cli('WLC', 'show ap dot11 5ghz load-info', [{ text: 'AP Name   Channel Utilization (%)   Clients' }, { text: `AP1       ${String(Math.round(100 * m.busy)).padEnd(26)}${['A', 'B'].filter(c => m.link[c].rate).length}` }]));
      };
      const step = m.count > 1 ? 2000 : 1000, axis = []; for (let x = 0; x < m.T; x += step) axis.push({ t: x / US, text: `${x / 1000} ms` });
      const hit = m.log.filter(x => x.kind === 'data')[1];
      player.load({ duration: T, stops: m.cues.map(c => c.t / US), lanes, axis, draw, pace: p => M.pace(m, p * US + 0.01, US) }, at === 'start' ? 0 : at === 'mid' ? (hit.a + 120) / US : Math.min(player.t, T));
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = k === 'count' ? +v : v; if (k === 'b') places = {}; load('start'); player.play(); });
    load('mid');
  }
}
