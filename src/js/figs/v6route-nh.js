/* An IPv6 route and its next hop, across an eBGP and an iBGP session */
{
  const V = V6route, fig = Kit.mount('v6route-nh', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { over: 'v4', nh: 'default', miss: 'none' }, ST = 1.6, ids = ['R1', 'R2', 'R3'], ladder = new Kit.Ladder($('stage'), ids, fig.choose);
    const up = a => a.toUpperCase();
    const load = at => {
      const m = V.bgp(s), pk = V6routePackets.bgp(m), n = m.ev.length, T = n * ST, idx = f => m.ev.findIndex(f), when = i => (i + 0.6) * ST;
      const u6 = idx(e => e.kind === 'u6'), i6 = idx(e => e.kind === 'i6'), u4 = idx(e => e.kind === 'u4'), i4 = idx(e => e.kind === 'i4'), est = 2, v4at = m.v4 ? u4 : 0;
      const lane = (label, i, good, text) => ({ label, segs: i < 0 ? [{ a: 0, b: T, kind: 'gap', text: 'no route' }] : [{ a: 0, b: when(i), kind: 'gap', text: 'no route' }, { a: when(i), b: T, kind: good ? 'done' : 'gap', text: good ? text : 'route, but unusable' }].filter(x => x.b > x.a) });
      const lanes = [lane('R3 v4', i4, true, 'works'), lane('R2 v6', u6 < 0 ? -1 : u6 + 1, m.r2, 'works'), lane('R3 v6', i6 < 0 ? -1 : i6 + 1, m.r3, 'works')];
      /* There is little room to the right of R3 on a phone. */
      const TINY = { 'v4 ok': 'v4', 'v6 ok': 'v6', 'v6 bad': 'bad', 'no route': 'none' }, slim = m.ev.map(x => ({ ...x, state: { ...x.state, R3: TINY[x.state.R3] || x.state.R3 } }));
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], settled = pos - i >= 0.6 || p >= T || i === 0, j = settled ? i : i - 1, done = k => k >= 0 && j >= k;
        let key; if (!playing) key = fig.packets(m.ev.map((x, k) => ({ x, k })).filter(o => pk[o.k] && o.k <= i).reverse().map(({ x, k }) => ({ key: String(k), text: x.label.replace(/^OPEN.*/, 'OPEN'), sub: `${x.from} to ${x.to}` })), k => pk[k], JSON.stringify(s));
        ladder.update($('stage').clientWidth < 480 ? slim : m.ev, pos, key); fig.say(e.note, playing);
        const has2 = done(u6), judged2 = done(u6 + 1) && u6 >= 0, has3 = done(i6), judged3 = i6 >= 0 && done(i6 + 1), nh = m.nh[0], fam = !m.act ? 'not agreed' : 'agreed';
        fig.table(Kit.table(['', 'IPv4', 'IPv6'], [{ cells: ['Runs over', m.v4 ? 'IPv4 session' : 'IPv4 session', m.v4 ? 'the same session' : 'IPv6 session'] }, { hot: j === est, cells: ['Family, R1 and R2', done(est) ? 'agreed' : '...', done(est) ? fam : '...'] },
          { hot: j === u6 || (j === u4 && m.v4), cells: ['Next hop at R2', done(v4at) ? '10.0.12.1' : 'no route', has2 ? nh : 'no route'] }, { hot: u6 >= 0 && j === u6 + 1, cells: ['R2 can use it', done(v4at) ? 'yes' : '...', !has2 ? (done(est) && !m.act ? 'no' : '...') : judged2 ? (m.r2 ? 'yes' : 'no') : '...'] },
          { hot: j === i6 || j === i4, cells: ['Next hop at R3', done(i4) ? '10.255.0.2' : 'no route', has3 ? m.nh3 : 'no route'] }, { hot: i6 >= 0 && j === i6 + 1, cells: ['R3 can use it', done(i4) ? 'yes' : '...', judged3 ? (m.r3 ? 'yes' : 'no') : done(i4) && i6 < 0 ? 'no' : '...'] }]));
        const L = (text, hot) => ({ text, hot }), HEAD = '     Network          Next Hop            Metric LocPrf Weight Path', row = (mark, hop, tail, hot) => { const a = ` ${mark}  ${up(V.N6).padEnd(17)}`, h = hop.startsWith('::ffff') ? '::FFFF:10.0.12.1' : up(hop); return h.length < 20 ? [L(a + h.padEnd(20) + tail, hot)] : [L(a + h, hot), L(' '.repeat(a.length + 20) + tail, hot)]; };
        const sum = (peer, as, cnt) => { const c = `4 ${String(as).padStart(9)}  00:12:41  ${cnt}`; return peer.length < 16 ? [L(peer.padEnd(16) + c)] : [L(peer), L(' '.repeat(16) + c)]; };
        const est2 = done(est), top = 'Neighbor        V        AS  Up/Down   State/PfxRcd';
        const a = Kit.cli('R2', 'show bgp ipv4 unicast summary | begin Neighbor', [L(top), ...(est2 ? sum('10.0.12.1', 65001, done(v4at) ? 1 : 0) : [L('10.0.12.1       4     65001  never     OpenSent')]), ...sum('10.255.0.3', 65002, 0)]);
        const b = Kit.cli('R2', 'show bgp ipv6 unicast summary | begin Neighbor', [L(top), ...(!m.act ? [] : est2 ? sum(m.v4 ? '10.0.12.1' : '2001:DB8:12::1', 65001, has2 ? 1 : 0) : [L(`${m.v4 ? '10.0.12.1' : '2001:DB8:12::1'}${m.v4 ? '     ' : ''}  4     65001  never     OpenSent`)]), ...sum('2001:DB8:FFFF::3', 65002, 0)]);
        const c = Kit.cli('R2', 'show bgp ipv6 unicast', has2 ? [L(HEAD), ...row(judged2 && m.r2 ? '*>' : '* ', nh, '     0             0 65001 i', judged2 && !m.r2)] : []);
        const d = Kit.cli('R3', 'show bgp ipv6 unicast', has3 ? [L(HEAD), ...row(judged3 && m.r3 ? '*>i' : '* i', m.nh3, '     0    100      0 65001 i', judged3 && !m.r3).map(x => ({ ...x, text: x.text.replace(/^( \*[> ]i)  /, '$1 ') }))] : []);
        /* The router that the story is about comes first. */
        fig.cli((has3 || (done(i4) && i6 < 0) ? [d, c, b, a] : [a, b, c, d]).join('\n\n'));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : Math.min(at, T));
    };
    const check = (k, v) => { const x = $('set').querySelector(`input[name="v6route-nh-${k}"][value="${v}"]`); if (x) x.checked = true; s[k] = v; };
    fig.set((k, v) => { s[k] = v; if (k === 'over' && v === 'v6' && s.miss === 'act') check('miss', 'none'); if (k === 'miss' && v === 'act') check('over', 'v4'); load(0); player.play(); });
    load(5.7 * ST);
  }
}
