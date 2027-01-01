/* Summarization hides a flap */
{
  const { flap, NET } = Segment, { Topology } = Kit, fig = Kit.mount('sum', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2, s = { on: false, down: [], look: 'R5' };
    let f, flipped = null;
    const topo = new Topology($('stage'), { linkVerb: 'Take down', nodes: { R1: { x: 0.24, y: 0.52 }, R3: { x: 0.44, y: 0.52 }, R4: { x: 0.67, y: 0.52 }, R5: { x: 0.87, y: 0.52 } }, hosts: NET.map(n => ({ id: 'N' + n, x: 0.06, y: 0.2 + n * 0.215 })),
      zones: [{ id: '1', label: 'Area 1', x0: 0, x1: 0.44 }, { id: '0', label: 'Area 0', x0: 0.44, x1: 0.67 }, { id: '2', label: 'Area 2', x0: 0.67, x1: 1 }],
      links: [...NET.map(n => ({ id: `N${n}-R1`, a: 'N' + n, b: 'R1' })), { id: 'R1-R3', a: 'R1', b: 'R3' }, { id: 'R3-R4', a: 'R3', b: 'R4' }, { id: 'R4-R5', a: 'R4', b: 'R5' }],
      onNode: r => { if (r !== 'R1') s.look = r; player.show(); }, onLink: id => { if (id[0] === 'N') run(+id[1]); }, onPacket: fig.choose });
    const run = (n, at = 0) => { f = flap(s.on, s.down, n); flipped = n; load(at); if (at === 0) player.play(); };
    const load = at => {
      const n = flipped, out = f.hops.filter(h => h.area !== 1), quiet = n !== null && !out.length, last = n === null ? 0 : quiet ? 1 : 2, T = (last + 1) * ST, wentDown = n !== null && f.down.includes(n);
      const notes = n === null ? [s.on ? 'R3 now advertises one summary, 10.1.0.0/22. Click a link to a subnet and see how far the news travels.' : 'R3 advertises each of the four subnets separately. Take one down and see how far the news travels.'] : [
        `N${n} ${wentDown ? 'goes down' : 'comes back'}. R1 writes a new router LSA, and it floods through area 1.`,
        quiet ? `R3’s summary still covers ${4 - f.down.length} working subnet${f.down.length === 3 ? '' : 's'}, so it says nothing. Areas 0 and 2 never hear about it.${wentDown ? ` R5 still sends traffic for N${n} this way, and R3 drops it.` : ''}`
          : s.on ? (f.after.length ? 'The first subnet is back, so R3 advertises the summary again.' : 'That was the last one. The summary has nothing left to cover, so R3 withdraws it.') : wentDown ? 'R3 withdraws its type 3 by flooding it once more at its maximum age, 3600 seconds.' : 'R3 advertises the prefix again with a type 3.',
        `R4 does the same in area 2. Every router in the domain has changed its routing table because of N${n}.`];
      const arrive = { R1: 0, R3: 1, R4: 2, R5: 3 }, lanes = ['R1', 'R3', 'R4', 'R5'].map(r => { const hit = n !== null && (arrive[r] <= 1 || !quiet), a = Math.min(T - 0.01, arrive[r] * ST);
        return { label: r, segs: hit ? [{ a, b: T, kind: 'work', text: 'changed' }] : [{ a: 0, b: T, kind: 'done', text: 'unchanged' }], ticks: hit && arrive[r] ? [a] : [] }; });
      const draw = (p, playing) => {
        const i = Math.min(last, Math.floor(p / ST)), q = (p - i * ST) / ST, v = { links: {}, nodes: {}, moving: [], zones: n === null ? [] : ['1', ...(quiet || i < 1 ? [] : ['0']), ...(quiet || i < 2 ? [] : ['2'])] }, done = p >= T - 0.01;
        NET.forEach(k => (v.links[`N${k}-R1`] = { cut: f.down.includes(k) }));
        ['R1', 'R3', 'R4', 'R5'].forEach(r => { const hit = n !== null && (arrive[r] <= 1 || !quiet) && (p >= arrive[r] * ST || done); v.nodes[r] = { sel: r === s.look, tone: hit ? 'told' : 'done', badge: hit ? 'changed' : 'unchanged' }; });
        f.hops.forEach((h, k) => { if (h.step === i && q < 1 && !done) v.moving.push({ kind: 'slip', key: String(k), from: h.from, to: h.to, p: 0.15 + q * 0.7, text: 'Type ' + h.type, short: 'T' + h.type }); });
        topo.update(v); fig.say(notes[i], playing);
        const now = r => (done || i >= arrive[r] ? f.after : f.before), pre = l => (l.length ? l.join('\n') : 'none');
        fig.table(Kit.table(['Router', 'Routes to area 1'], ['R3', 'R4', 'R5'].map(r => ({ sel: r === s.look, cells: [r, r === 'R3' ? `${4 - f.down.length} subnets${s.on ? ', plus a summary to Null0' : ''}` : pre(now(r).map(x => x.replace('/24', ''))).replace(/\n/g, ', ')] }))));
        const L = s.look, cost = { R4: 30, R5: 40 }[L], via = { R4: '10.0.34.3', R5: '10.2.45.4' }[L];
        const up = NET.filter(k => !f.down.includes(k)).map(k => ({ text: `O        10.1.${k}.0/24 [110/20] via 10.1.13.1, 00:00:41, GigabitEthernet0/1` }));
        fig.cli(Kit.cli(L, 'show ip route ospf | include 10.1.[0-3]', L === 'R3' ? [...(s.on && f.after.length ? [{ hot: 1, text: 'O        10.1.0.0/22 is a summary, 00:00:41, Null0' }] : []), ...up] : now(L).map(x => ({ text: `O IA     ${x} [110/${cost}] via ${via}, 00:00:41, GigabitEthernet0/1` }))));
        if (!playing) fig.packets(f.hops.map((h, k) => ({ key: String(k), text: h.type === 1 ? 'LS Update, type 1' : `LS Update, type 3`, sub: `${h.from} to ${h.to}${h.prefix ? `, ${h.dead ? 'withdraws ' : ''}${h.prefix}` : ''}` })), k => Packets.flapHop(f.hops[k], f.down), [s.on, f.down, n].join('/'), f.hops.findIndex(h => h.step === i) >= 0 ? String(f.hops.findIndex(h => h.step === i)) : undefined);
      };
      player.load({ duration: T, stops: Array.from({ length: last + 2 }, (_, i) => i * ST), lanes, axis: Array.from({ length: last + 1 }, (_, i) => ({ t: i * ST, text: i ? 'hop ' + i : 'change' })), draw }, at === 'end' ? T : at);
      s.down = f.down;
    };
    fig.set((k, v) => { s.on = v === 'on'; run(null, 'end'); });
    run(2, 'end');
  }
}
