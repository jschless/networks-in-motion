/* A MAC address moves to another leaf, and a number decides which route is newer */
{
  const { VM, VTEP, move } = Evpn, fig = Kit.mount('evpn-move', { read: true });
  if (fig) {
    const { $, player } = fig, s = { what: 'move', seq: 'on' }, ST = 1.9, IDS = ['L1', 'L2', 'L3'], ladder = new Kit.Ladder($('stage'), IDS, fig.choose, { L1: 'sw', L2: 'sw', L3: 'sw' });
    const load = at => {
      const m = move(s), n = m.ev.length, T = n * ST, msgs = m.ev.filter(e => e.pkt && !e.pkt.data), scope = JSON.stringify([s.what, s.seq]);
      const lanes = IDS.map(l => { const kind = x => (x === 'port' ? 'done' : 'wait'), first = l === 'L1' ? 'port' : 'none', segs = [{ a: 0, b: T, kind: kind(first), text: first }]; m.ev.forEach((e, i) => { const x = e.state[l], g = segs[segs.length - 1]; if (g.text === x) return; g.b = (i + (e.from ? 0.6 : 0)) * ST; segs.push({ a: g.b, b: T, kind: kind(x), text: x }); }); return { label: l, segs: segs.filter(g => g.b > g.a && g.text !== 'none') }; });
      const data = m.ev.map((e, i) => ({ e, i })).filter(o => o.e.data); lanes.push({ label: 'Frames', segs: data.map(({ e, i }) => ({ a: i * ST, b: (i + 1) * ST, kind: e.drop ? 'gap' : 'path', text: e.drop ? 'lost' : 'ok' })) });
      const rows = m.ev.map(({ state, ...e }) => ({ ...e, state: state.L3 === 'none' ? {} : { L3: state.L3 } }));
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos + 1e-6), e = m.ev[i], done = p >= T - 1e-6 || pos - i >= 0.6 || !e.from, c = done ? e : m.ev[i - 1] || { held: {}, state: { L1: 'port', L2: 'none', L3: 'none' } }, was = m.ev[i - 1] || { held: {}, state: {} };
        let key; if (!playing) key = fig.packets(m.ev.map((x, k) => ({ x, k })).filter(o => o.x.pkt && o.k <= i).reverse().map(({ x, k }) => ({ key: String(k), text: x.data ? 'Frame for M, VNI 10010' : x.pkt.gone ? 'UPDATE, withdraw' : `Type 2${x.pkt.route.seq ? `, sequence ${x.pkt.route.seq}` : ''}`, sub: x.data ? `L3 to ${x.to}${x.drop ? ', lost' : ''}` : `route of ${x.from}, to ${x.to}` })), k => { const x = m.ev[+k]; return x.data ? EvpnPackets.toVm(x.pkt.at) : EvpnPackets.bgp(msgs.map(EvpnPackets.moved), msgs.indexOf(x), scope); }, scope);
        ladder.update(rows, pos, key); fig.say(e.note, playing);
        const rs = Object.values(c.held), at3 = c.state.L3.slice(3), old = was.held;
        fig.table(Kit.table(['L3’s routes for M', 'Sequence', 'Used'], rs.length ? rs.map(r => ({ hot: done && JSON.stringify(old[r.from]) !== JSON.stringify(r), cells: [`from ${r.from}, ${VTEP[r.from]}`, r.seq || '0, not sent', r.from === at3 ? 'yes' : 'no'] })) : [{ cells: ['none', '', ''] }])
          + '<h4>Where each leaf thinks M is</h4>' + Kit.table(['Leaf', 'M is'], IDS.map(l => ({ hot: done && i > 0 && c.state[l] !== was.state[l], cells: [l, { port: 'on its own port', none: 'unknown' }[c.state[l]] || 'behind ' + c.state[l].slice(3)] }))));
        fig.cli(Kit.cli('L3', 'show l2route evpn mac', [{ text: '  EVI       ETag  Prod    Mac Address         Next Hop(s) Seq Number' }, { text: '----- ---------- ------ -------------- ------------------- ----------' }, ...rs.filter(r => r.from === at3).map(r => ({ hot: true, text: `   10          0    BGP 0200.0000.0d0d ${('V:10010 ' + VTEP[r.from]).padStart(19)} ${String(r.seq).padStart(10)}` }))]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'open' ? 5.8 * ST : 0);
    };
    fig.set((k, v) => { s[k] = v; load(); player.play(); });
    load('open');
  }
}
