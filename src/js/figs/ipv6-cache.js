/* One neighbor cache entry */
{
  const { cache, BADDR } = Ipv6, fig = Kit.mount('ipv6-cache', { read: true });
  if (fig) {
    const { $, player } = fig, s = { event: 'die', traffic: 'udp' }, ST = 1.6, IOS = { INCOMPLETE: 'INCMP', REACHABLE: 'REACH', '': 'gone' };
    /* The kit draws every ladder message in magenta. Data is teal, so it is recolored after each redraw. */
    class Ladder extends Kit.Ladder { update(ev, ...a) { super.update(ev, ...a); ev.forEach((e, i) => { if (!e.data) return; const g = this.svg.querySelector(`[data-key="${i}"]`); if (!g) return; g.querySelectorAll('.msg').forEach(x => (x.style.stroke = 'var(--data)')); g.querySelectorAll('.tip,.say').forEach(x => (x.style.fill = 'var(--data)')); }); } }
    const ladder = new Ladder($('stage'), ['A', 'B'], fig.choose, ['A', 'B']);
    const STATES = [['INCOMPLETE', 'Asked the group, no answer yet', 'An answer, or 3 tries'], ['REACHABLE', 'Proof in the last 30 s', '30 s without proof'], ['STALE', 'No recent proof, still used', 'A packet is sent'], ['DELAY', 'Sent, hoping for proof', 'Proof, or 5 s'], ['PROBE', 'Asks B directly, 1 s apart', 'An answer, or 3 tries']];
    const load = at => {
      const m = cache(s), n = m.ev.length, T = n * ST + 0.9, when = i => (i ? (i + (m.ev[i].from ? 0.6 : 0)) * ST : 0), ev = m.ev.map(e => ({ ...e, state: { A: IOS[e.entry] ?? e.entry, ...(m.dead !== undefined && e.t >= m.dead ? { B: 'off' } : {}) } })), segs = [];
      m.ev.forEach((e, i) => { const l = segs[segs.length - 1]; if (l && l.key === e.entry) return; if (l) l.b = when(i); segs.push({ a: when(i), b: T, key: e.entry, kind: { REACHABLE: 'done', STALE: 'wait', DELAY: 'wait', INCOMPLETE: 'work', PROBE: 'work', '': 'gap' }[e.entry], text: IOS[e.entry] ?? e.entry }); });
      const lanes = [{ label: 'Entry', segs }], di = m.ev.findIndex(e => m.dead !== undefined && e.t === m.dead); lanes.push({ label: 'B', segs: di < 0 ? [{ a: 0, b: T, kind: 'done', text: 'up' }] : [{ a: 0, b: di * ST, kind: 'done', text: 'up' }, { a: di * ST, b: T, kind: 'gap', text: 'off' }] });
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], done = !e.from || pos - i >= 0.6 || p >= T, cur = done ? e : m.ev[i - 1] || { entry: 'INCOMPLETE', mac: '' };
        const list = m.ev.map((x, k) => ({ key: String(k), x })).filter((o, k) => o.x.pkt && k <= pos).map(({ key, x }) => ({ key, text: { ns: 'Neighbor solicitation', na: 'Neighbor advertisement' }[x.pkt.type] || x.label, sub: `${x.t} s, ${x.from} to ${x.pkt.dst.startsWith('ff') ? 'group' : x.to}${x.drop ? ', lost' : ''}` })).reverse();
        let key; if (!playing) key = fig.packets(list, k => Ipv6Packets.packet(m.ev[k].pkt), s.event + s.traffic, list[0]?.key);
        ladder.update(ev, pos, key); fig.say(e.note, playing);
        fig.table(Kit.table(['State', 'Means', 'Leaves on'], STATES.map(r => ({ hot: r[0] === cur.entry, cells: r }))) + `<p class="none">${e.t} seconds after the first packet. ${cur.entry ? '' : 'A has no entry for B. '}Data packets sent: ${e.sent}. Lost: ${e.lost}.</p>`);
        fig.cli(Kit.cli('A', 'ip -6 neighbor show dev eth0', cur.entry ? [{ hot: done && e.was !== e.entry, text: `${BADDR} ${cur.mac ? `lladdr ${cur.mac} ` : ''}${cur.entry}` }] : [{ text: '' }]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: e.t + ' s' })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
