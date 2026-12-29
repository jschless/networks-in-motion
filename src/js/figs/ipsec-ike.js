/* IKEv2 as a ladder, then ESP */
{
  const { negotiate, packet, KEYS } = Ipsec, fig = Kit.mount('ipsec-ike', { read: true });
  if (fig) {
    const { $, player } = fig, s = { path: 'nat', fault: 'none' }, ST = 1.6, RS = ['R1', 'R2'], ladder = new Kit.Ladder($('stage'), RS, k => fig.choose(k)), KIND = { 'All up': 'done', 'IKE up': 'work', 'Keys': 'work', Refused: 'gap', 'Gave up': 'gap' };
    const load = at => {
      const m = negotiate(s), n = m.ev.length, T = n * ST + 0.6;
      const lanes = RS.map(r => { const segs = []; m.ev.forEach((e, i) => { const x = e.state[r], l = segs[segs.length - 1]; if (l && l.text === x) return; const a = i ? (i + 0.6) * ST : 0; if (l) l.b = a; segs.push({ a, b: T, kind: KIND[x] || 'wait', text: x }); }); return { label: r, segs, ticks: m.ev.flatMap((e, i) => (e.to === r && !e.drop && !e.data ? [(i + 0.6) * ST] : [])) }; });
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], was = m.ev[i - 1] || e, now = pos - i >= 0.6 || p >= T || !i ? e : was, st = now.state, inf = now.info;
        let key; if (!playing) {
          const list = []; m.ev.forEach((x, k) => { if (!x.msg || k > i) return; const w = x.msg, far = !x.drop; const cross = `${x.from} to ${x.to}`;
            list.unshift({ key: String(k), text: x.label, sub: `${cross}${x.drop ? ', lost' : m.nat ? `, leaving ${x.from}` : ''}` });
            if (w.sealed) list.unshift({ key: k + 'o', text: `${x.label}, opened`, sub: 'as the two ends see it' });
            if (m.nat && far) list.unshift({ key: k + 'n', text: `${x.label}, after NAT`, sub: `arriving at ${x.to}` }); });
          const last = list.length ? String(Math.max(...list.map(x => parseInt(x.key)))) : undefined, e2 = last && m.ev[last];
          key = fig.packets(list, k => packet(m.ev[parseInt(k)], k.endsWith('n') ? 1 : 0, k.endsWith('o')), s.path + s.fault, e2 && e2.msg.sealed && !e2.data ? last + 'o' : last);
        }
        ladder.update(m.ev, pos, key && String(parseInt(key))); fig.say(e.note, playing);
        const cell = (k, a, b) => { const f = (r, x = now) => (x.info[r][k] ? (a === '#' ? String(x.info[r][k]) : a) : b), old = r => f(r, was); return { hot: now !== was && RS.some(r => f(r) !== old(r)), f }; };
        const rows = [['Secret keys', 'keys', 'yes', 'none'], ['Knows the other', 'proven', 'yes', 'no'], ['IKE association', 'ike', 'up', 'none'], ['ESP associations', 'child', 'one each way', 'none'], ['ESP packets sent', 'sent', '#', '0'], ['ESP received', 'got', '#', '0']].map(([name, k, a, b]) => { const c = cell(k, a, b); return { hot: c.hot, cells: [name, c.f('R1'), c.f('R2')] }; });
        const k35 = m.ev.findIndex(x => x.msg?.body?.ex === 35), have = inf.R1.keys && inf.R2.keys;
        fig.table(Kit.table(['', 'R1', 'R2'], rows) + (have ? '<h4>Keys that both have now</h4>' + Kit.table(['Name', 'Role'], [...KEYS.map(cells => ({ cells })), ...(inf.R1.child ? [{ hot: now !== was && !was.info.R1.child, cells: ['Two ESP keys', 'one per direction'] }] : [])]) : '<p class="none">No keys yet.</p>'));
        const one = r => { const R1 = r === 'R1', done = inf[r].ike, port = m.nat && k35 > 0 && (i > k35 || (i === k35 && (R1 || now === e))) && (R1 || !m.ev[k35].drop) ? 4500 : 500, mine = R1 ? m.me : '198.51.100.2', far = R1 ? '198.51.100.2' : '203.0.113.1', fp = R1 ? port : m.nat ? Ipsec.NAT[port] : port;
          const live = done || (st[r] !== 'Idle' && st[r] !== 'Refused' && st[r] !== 'Gave up');
          const sa = live ? [{ text: 'Tunnel-id Local                 Remote                fvrf/ivrf  Status' }, { hot: now !== was && done !== was.info[r].ike, text: `1         ${`${mine}/${port}`.padEnd(22)}${`${far}/${fp}`.padEnd(22)}none/none  ${done ? 'READY' : 'IN-NEG'}` }] : [{ text: '(no associations)' }];
          return Kit.cli(r, 'show crypto ikev2 sa', sa) + (done ? '\n' + Kit.cli(r, 'show crypto ipsec sa | include pkts encaps|pkts decaps', inf[r].child ? [{ text: `    #pkts encaps: ${inf[r].sent || 0}, #pkts encrypt: ${inf[r].sent || 0}, #pkts digest: ${inf[r].sent || 0}` }, { hot: s.fault === 'esp' && !m.nat && i === n - 1, text: `    #pkts decaps: ${inf[r].got || 0}, #pkts decrypt: ${inf[r].got || 0}, #pkts verify: ${inf[r].got || 0}` }] : [{ text: '    #pkts encaps: 0, #pkts encrypt: 0, #pkts digest: 0' }, { text: '    #pkts decaps: 0, #pkts decrypt: 0, #pkts verify: 0' }]) : ''); };
        fig.cli(one('R1') + '\n\n' + one('R2'));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(ST * 3.99);
  }
}
