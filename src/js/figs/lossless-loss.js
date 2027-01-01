/* One lost packet, and what it costs each transport */
{
  const M = Lossless, fig = Kit.mount('lossless-loss', { read: true });
  if (fig) {
    const { $, player } = fig, s = { by: 'roce', lost: 'mid' }, ST = 1.4, ladder = new Kit.Ladder($('stage'), ['A', 'B'], fig.choose, ['A', 'B']);
    const load = at => {
      const m = M.loss(s), ev = m.ev, n = ev.length, T = n * ST + 0.6, wait = ev.findIndex(e => !e.from && /waits/.test(e.state.B));
      const seg = f => ev.flatMap((e, i) => (f(e) ? [{ a: i * ST + 0.06, b: (i + 1) * ST - 0.06, kind: f(e), text: e.pkt?.n ? String(e.pkt.n) : '' }] : []));
      const lanes = [{ label: 'New', segs: seg(e => e.data && !e.pkt.again && (e.drop ? 'gap' : 'done')) }, { label: 'Again', segs: seg(e => e.data && e.pkt.again && 'done') }, { label: 'Replies', segs: seg(e => e.from === 'B' && 'work') }, ...(wait >= 0 ? [{ label: 'Waiting', segs: [{ a: wait * ST, b: (wait + 2) * ST, kind: 'loop', text: '67 ms' }] }] : [])];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = ev[i], seen = ev.slice(0, i + 1), was = ev[i - 1]?.state || {};
        const list = ev.map((x, k) => ({ x, k })).filter(o => o.x.pkt && o.k <= i).reverse().map(o => ({ key: String(o.k), text: o.x.label[0].toUpperCase() + o.x.label.slice(1), sub: `${o.x.from} to ${o.x.to}${o.x.drop ? ', lost' : ''}` }));
        let key; if (!playing) key = fig.packets(list, k => LosslessPackets.one(ev[+k]), s.by + s.lost);
        ladder.update(ev, pos, key); fig.say(e.note, playing);
        const d = seen.filter(x => x.data), again = d.filter(x => x.pkt.again).length, R = s.by === 'roce';
        fig.table(Kit.table(['', 'So far'], [{ cells: ['Packets sent by A', d.length] }, { hot: !!(e.data && e.pkt.again), cells: ['Sent again', again] }, { hot: e.state.B !== was.B, cells: ['B', e.state.B] }, { cells: ['Lost on the way', d.filter(x => x.drop).length] }])
          + '<h4>When it is over</h4>' + Kit.table(['', ''], [{ cells: ['Packets for 6 of data', m.sent] }, { cells: ['Extra time', m.wait] }]));
        const naks = seen.filter(x => x.pkt?.kind === 'nak').length, out = R ? seen.filter((x, k) => x.data && !x.drop && /refuses/.test(x.state.B)).length : 0, to = seen.some(x => /timed out/.test(x.state.A)) ? 1 : 0;
        const dup = R ? seen.filter(x => x.data && x.pkt.again && s.lost === 'last' && x.pkt.n < 6).length : 0, row = (k, v) => (v ? `<mark>${k}:${v}</mark>` : `${k}:0`);
        fig.cli(R ? `The card’s own counters, in /sys/class/infiniband/mlx5_0/ports/1/hw_counters\n\n<b>B$</b> grep . out_of_sequence duplicate_request\n${row('out_of_sequence', out)}\n${row('duplicate_request', dup)}\n\n<b>A$</b> grep . packet_seq_err local_ack_timeout_err\n${row('packet_seq_err', naks)}\n${row('local_ack_timeout_err', to)}`
          : `<b>A:~$</b> nstat -az TcpRetransSegs TcpExtTCPLossProbes\n${again ? `<mark>TcpRetransSegs        ${again}</mark>` : 'TcpRetransSegs        0'}\nTcpExtTCPLossProbes   ${again && s.lost === 'last' ? 1 : 0}`);
      };
      player.load({ duration: T, stops: ev.map((e, i) => i * ST).concat(T), lanes, axis: ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load('end');
  }
}
