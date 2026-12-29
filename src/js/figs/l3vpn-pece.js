/* One customer AS at two sites: the own-AS check, AS override, allowas-in and site of origin */
{
  const { pece } = L3vpn, fig = Kit.mount('l3vpn-pece', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fix: 'none', soo: 'off', site: 'two' }, ST = 2.4, ladder = new Kit.Ladder($('stage'), ['A1', 'PE1', 'PE2', 'A2'], fig.choose);
    const load = at => {
      const m = pece(s), n = m.ev.length, T = n * ST, sentAt = m.ev.findIndex(e => e.pkt === 'pe' || (e.state?.PE1 === 'not sent')), pingAt = m.ev.findIndex(e => e.data), none = m.ev.findIndex(e => e.state?.A1 === 'no route');
      const bad = m.one && m.ok, tail = pingAt < 0 ? { a: none * ST, kind: 'gap', text: 'no route' } : { a: pingAt * ST, kind: bad ? 'loop' : 'path', text: bad ? 'detour' : m.one ? 'inside' : 'arrives' };
      const lanes = [{ label: 'Route', segs: [{ a: 0, b: sentAt * ST, kind: 'work', text: 'to PE1' }, m.stop ? { a: sentAt * ST, b: (sentAt + 1) * ST, kind: 'done', text: 'held back' } : { a: sentAt * ST, b: (sentAt + 1) * ST, kind: m.ok ? 'work' : 'gap', text: m.ok ? 'accepted' : 'refused' }] }, { label: 'Ping', segs: [{ ...tail, b: T }] }];
      const draw = (t, playing) => {
        const i = Math.min(n - 1, Math.floor(t / ST + 1e-6)), e = m.ev[i], end = t >= T - 1e-6, pos = end ? n : i + Math.min(0.999, (t / ST - i) * 0.9), seen = m.ev.map((o, k) => ({ o, k })).filter(z => z.k <= i && z.o.pkt).reverse();
        let key; if (!playing) key = fig.packets(seen.map(({ o, k }) => ({ key: String(k), text: { ce: 'BGP update', pe: 'BGP update', vpn: 'VPNv4 update' }[o.pkt] || 'Ping', sub: `${o.from} to ${o.to}` })), k => L3vpnPackets.pece(m.ev[+k], s), JSON.stringify(s));
        ladder.update(end ? [...m.ev, {}] : m.ev, pos, key); fig.say(e.note, playing);
        const got = i >= sentAt, v = !got ? 'waiting' : m.stop ? 'PE1 didn’t send it' : m.ok ? 'accepts it' : 'refuses it';
        fig.table('<h4>The route to 10.2.0.0/16</h4>' + Kit.table(['Where', 'AS path'], [{ hot: i === 0, cells: ['A2 sends', '65010'] }, { hot: i === 1, cells: ['PE1 has', i >= 1 ? '65010' : 'nothing yet'] }, { hot: i === sentAt, cells: ['PE1 sends to A1', !got ? 'nothing yet' : m.stop ? 'nothing' : m.path.join(' ')] }, { hot: i === sentAt, cells: ['A1, AS 65010', v] }])
          + (m.on ? '<h4>Site of origin</h4>' + Kit.table(['Port to', 'Mark'], [{ cells: ['A1', m.mark.A1] }, { cells: ['A2', m.mark.A2] }, { hot: i === 1, cells: ['The route', i >= 1 ? m.mark.A2 : 'none yet'] }]) : ''));
        const line = (text, hot) => ({ text, hot }), out = [];
        if (got && !m.stop && !m.ok) out.push(line('With debug ip bgp updates in:'), line(`BGP(0): 10.9.1.1 rcv UPDATE about 10.2.0.0/16 -- DENIED due to: AS-PATH contains our own AS;`, i === sentAt), line(''), line('A1# show ip bgp 10.2.0.0'), line('% Network not in table'));
        else if (got && m.ok) out.push(line('     Network          Next Hop            Metric LocPrf Weight Path'), line(` *>   10.2.0.0/16      10.9.1.1                               0 ${m.path.join(' ')} i`, i === sentAt));
        else out.push(line('(10.2.0.0/16 isn’t listed)'));
        const cmd = got && !m.stop && !m.ok ? 'terminal monitor' : 'show ip bgp | begin Network';
        if (m.one) out.push(line(''), line('A1# show ip route 10.2.0.10 | include Known|via'), line(got && m.ok ? '  Known via "bgp 65010", distance 20, metric 0' : '  Known via "ospf 1", distance 110, metric 2, type intra area', got && m.ok && i === sentAt));
        fig.cli(Kit.cli('A1', cmd, out));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'clash' ? (sentAt + 0.9) * ST : 0);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('clash');
  }
}
