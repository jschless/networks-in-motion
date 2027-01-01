/* Which route wins */
{
  const { OFFERS, prefer } = Segment, { Topology } = Kit, fig = Kit.mount('pref', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, ST = 2, off = new Set(), ys = [0.12, 0.31, 0.5, 0.69, 0.88], nodes = { R1: { x: 0.13, y: 0.5 } };
    OFFERS.forEach((o, i) => (nodes[o.r] = { x: 0.6, y: ys[i], side: 1 }));
    const topo = new Topology($('stage'), { nodes, hosts: [{ id: 'D', x: 0.94, y: 0.5 }], tall: 1, linkVerb: 'Withdraw route on', onNode: r => r !== 'R1' && flip(r), onLink: id => flip(id.split('-')[1] === 'D' ? id.split('-')[0] : id.split('-')[1]),
      links: OFFERS.flatMap(o => [{ id: 'R1-' + o.r, a: 'R1', b: o.r }, { id: o.r + '-D', a: o.r, b: 'D' }]) });
    const flip = r => { off.has(r) ? off.delete(r) : off.add(r); load(0); player.play(); };
    const names = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);
    const load = at => {
      const w = prefer([...off]), ext = OFFERS.find(o => o.r === w.win[0])?.rank === 3, steps = [];
      if (!w.live.length) steps.push({ note: 'Every offer is withdrawn, so R1 has no route to 10.9.9.0/24.', out: {} });
      else {
        steps.push({ note: `R1 has ${w.live.length} offer${w.live.length > 1 ? 's' : ''} for 10.9.9.0/24.`, out: {} });
        const pick = f => Object.fromEntries(Object.entries(w.why).filter(([, y]) => f.includes(y))), t = OFFERS.find(o => o.r === w.byType[0]);
        steps.push({ note: `Type is compared first. The best type here is ${t.name}, from ${names(w.byType)}. Cost doesn’t matter yet, however low it is.`, out: pick(['worse type']) });
        if (w.byType.length > 1) { steps.push({ note: 'Both have the same external metric, so cost can’t separate them.', out: pick(['worse type', 'higher cost']) }); steps.push({ note: 'The last tie-breaker for E2 is the internal cost to reach the ASBR. R5 is at 10 and R6 is at 50.', out: w.why }); }
        const o = OFFERS.find(x => x.r === w.win[0]);
        steps.push({ note: `R1 installs the route through ${o.r} at cost ${o.cost}.${ext ? ' The cost shown is only the external metric. E2 leaves out the internal part.' : ''} Withdraw it to see what is next.`, out: w.why, win: o.r });
      }
      const T = steps.length * ST, lanes = OFFERS.map(o => { const n = steps.findIndex(x => x.out[o.r]), wn = steps.findIndex(x => x.win === o.r);
        return { label: o.r, segs: off.has(o.r) ? [{ a: 0, b: T, kind: 'gap', text: 'withdrawn' }] : wn >= 0 ? [{ a: 0, b: wn * ST, kind: 'wait', text: 'candidate' }, { a: wn * ST, b: T, kind: 'path', text: 'installed' }] : [{ a: 0, b: n * ST, kind: 'wait', text: 'candidate' }] }; });
      const draw = (p, playing) => {
        const st = steps[Math.min(steps.length - 1, Math.floor(p / ST))], v = { links: {}, nodes: { R1: { badge: '' } }, moving: [] };
        OFFERS.forEach(o => { const no = off.has(o.r), win = st.win === o.r; v.links['R1-' + o.r] = { cut: no, cost: o.type, band: win }; v.links[o.r + '-D'] = { cut: no, band: win }; v.nodes[o.r] = { tone: win ? 'done' : no || st.out[o.r] ? '' : 'told' }; });
        topo.update(v); fig.say(st.note, playing);
        fig.table(Kit.table(['Via', 'Type', 'Cost', 'Result'], OFFERS.map(o => ({ hot: st.win === o.r, cells: [o.r, o.type, o.cost, off.has(o.r) ? 'withdrawn' : st.win === o.r ? 'installed' : st.out[o.r] || 'candidate'] }))));
        const o = OFFERS.find(x => x.r === st.win);
        fig.cli(Kit.cli('R1', 'show ip route ospf | include 10.9.9.0', [o ? { hot: 1, text: `${o.type.padEnd(9)}10.9.9.0 [110/${o.cost}] via 10.0.1${o.r[1]}.${o.r[1]}, 00:00:00, GigabitEthernet0/${o.r[1] - 1}` } : { text: '(no route yet)' }]));
      };
      player.load({ duration: T, stops: steps.map((x, i) => i * ST).concat(T), lanes, axis: steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    load('end');
  }
}
