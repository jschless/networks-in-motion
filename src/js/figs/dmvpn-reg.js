/* S2 registers with its hub, as a ladder */
{
  const { TUN, PUB, HOLD, reg } = Dmvpn, fig = Kit.mount('dmvpn-reg', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'ok' }, ST = 1.6, ladder = new Kit.Ladder($('stage'), ['S2', 'HUB', 'S1'], fig.choose), end = a => '.' + a.split('.')[3];
    const load = at => {
      const m = reg(s.fault), n = m.ev.length, T = n * ST + 0.6, segs = f => { const out = []; m.ev.forEach((e, i) => { const [kind, text] = f(e), l = out[out.length - 1], a = i * ST, b = i === n - 1 ? T : (i + 1) * ST; if (l && l.text === text && l.kind === kind) l.b = b; else out.push({ a, b, kind, text }); }); return out; };
      const lanes = [{ label: 'S2', segs: segs(e => ['done', end(e.addr)]) }, { label: 'HUB', segs: segs(e => (e.map ? [e.map.nbma === e.addr ? 'done' : 'gap', end(e.map.nbma)] : ['wait', 'none'])) }];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], prev = m.ev[i - 1] || e, good = e.map && e.map.nbma === e.addr;
        let key; if (!playing) { const list = m.ev.map((x, j) => ({ x, j })).filter(o => o.x.pkt && o.j <= i).reverse().map(({ x, j }) => ({ key: String(j), text: DmvpnPackets.title(x.pkt), sub: `${x.from} to ${x.to}${x.drop ? ', lost' : ''}` })); key = fig.packets(list, k => DmvpnPackets.make(m.ev[k].pkt), s.fault); }
        ladder.update(m.ev, pos, key); fig.say(e.note, playing);
        const ch = (a, b) => i > 0 && a !== b, map = x => (x.map ? x.map.nbma : 'none');
        fig.table(Kit.table(['', 'Now'], [{ hot: ch(e.addr, prev.addr), cells: ['S2’s public address', e.addr] }, { hot: ch(map(e), map(prev)), cells: ['HUB’s mapping for S2', map(e)] }, { cells: ['HUB can reach S2', good ? 'yes' : 'no'] }, { cells: ['Tunnel key, HUB and S2', s.fault === 'key' ? '100 ≠ 200' : '100 and 100'] }, { cells: ['Unique flag', s.fault === 'move' ? 'off' : 'on'] }]) + `<p class="none">${e.t ? `About ${e.t} seconds after the start.` : 'At the start.'} Hold time ${HOLD} s.</p>`);
        const row = r => `    1 ${r[0].padEnd(15)} ${r[1].padStart(15)}    UP 00:10:00     D`;
        fig.cli(Kit.cli('HUB', 'show dmvpn | begin Peer', [{ text: '# Ent  Peer NBMA Addr Peer Tunnel Add State  UpDn Tm Attrb' }, { text: '----- --------------- --------------- ----- -------- -----' }, { text: row([PUB.S1, TUN.S1]) }, ...(e.map ? [{ hot: !good || ch(map(e), map(prev)), text: row([e.map.nbma, TUN.S2]).replace('00:10:00', '00:00:01') }] : [])])
          + '\n\n' + Kit.cli('S2', 'show logging | include NHRP', [e.log ? { hot: true, text: e.log } : { text: '' }]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: e.t + ' s' })).filter((a, i, l) => !i || a.text !== l[i - 1].text), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
