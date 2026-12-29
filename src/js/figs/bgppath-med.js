/* The same three paths, compared in pairs in the order they arrived */
{
  const B = BgpPath, fig = Kit.mount('bgppath-med', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, s = { first: 'A', mode: 'plain' }, IDS = ['A', 'B', 'C'], ST = 2.6, P = id => B.RING.find(p => p.id === id);
    let load; const board = new BgpPathBoard($('stage'), { cols: IDS, row: 62, label: 'Three paths and the comparisons between them', onCell: () => {} });
    const show = (id, by) => ({ med: `MED ${P(id).med}`, type: P(id).ext ? 'eBGP' : 'iBGP', rid: P(id).rid }[by]), BY = { med: 'the lower MED', type: 'eBGP over iBGP', rid: 'the lower router ID' };
    load = at => {
      const m = B.medOrder(s), T = 4 * ST, [r1, r2] = m.rounds, stopAt = { [r1.lost]: 1, [r2.lost]: 2 };
      const line = (r, i) => { const same = P(r.a).as[0] === P(r.b).as[0], how = s.mode === 'det' ? (i ? 'Then the winner of the group meets the other AS' : 'First, the paths from AS 65010 among themselves') : i ? 'The winner meets the oldest path' : 'The newest path meets the next one';
        return `${how}: ${r.a} against ${r.b}. ${same ? 'They come from the same AS, so MED counts.' : s.mode === 'always' ? 'They come from different ASs, but always-compare-med counts MED anyway.' : 'They come from different ASs, so MED is skipped.'} ${r.best} wins through ${BY[r.by]}.`; };
      const end = { plain: `${m.best} is best. It is the path that arrived first. Pick another oldest path above, and another one wins, with the same three routes.`, det: 'B is best, whatever arrived first. With deterministic MED, the best path of each AS is found first. C beats A inside AS 65010, so A never meets B.', always: 'C is best, whatever arrived first. It has the lowest MED of all. But this compares numbers that two different ASs invented.' }[s.mode];
      const lanes = IDS.map(id => ({ label: id, segs: [{ a: 0, b: stopAt[id] ? (stopAt[id] + 0.6) * ST : T, kind: id === m.best ? 'path' : 'done', text: id === m.best ? 'best path' : 'still in' }] }));
      const draw = (t, playing) => {
        const i = Math.min(3, Math.floor(t / ST + 1e-6)), fin = i === 3, now = Math.min(2, i), stop = {}; IDS.forEach(id => { if (stopAt[id] <= now) stop[id] = stopAt[id]; });
        const ORD = ['first', 'second', 'last'], pair = (r, k) => ({ id: 'r' + k, name: s.mode === 'det' ? (k ? 'Then across ASs' : 'Within AS 65010') : k ? 'Second comparison' : 'First comparison', short: s.mode === 'det' ? (k ? 'Across' : 'In 65010') : k ? 'Second' : 'First', cells: k < now ? { [r.a]: { text: show(r.a, r.by) }, [r.b]: { text: show(r.b, r.by) } } : {} });
        board.update({ now, stop, best: fin ? m.best : undefined, end: 'Decided.', heads: Object.fromEntries(B.RING.map(p => [p.id, ['AS ' + p.as[0], p.ext ? 'eBGP' : 'iBGP']])), rows: [{ id: 'came', name: 'Arrived', short: 'Arrived', cells: Object.fromEntries(IDS.map(id => [id, { text: ORD[m.came.indexOf(id)] }])) }, pair(r1, 0), pair(r2, 1)] });
        fig.say(fin ? end : i === 0 ? `R1 lists its paths newest first: ${m.list.join(', ')}. ${s.mode === 'det' ? 'With deterministic MED, it sorts them by neighbor AS before it compares.' : 'It compares the first two, then the winner with the next one.'}` : line(m.rounds[i - 1], i - 1), playing);
        fig.table(Kit.table(['Path', 'From', 'MED', 'Router ID'], IDS.map(id => ({ sel: !fin && i > 0 && [m.rounds[i - 1].a, m.rounds[i - 1].b].includes(id), hot: fin && id === m.best, cells: [id, `AS ${P(id).as[0]}, ${P(id).ext ? 'eBGP' : 'iBGP'}`, String(P(id).med), P(id).rid] }))) + `<h4>Oldest path, then the winner</h4>` + Kit.table(['Oldest', 'Best'], IDS.map(f => ({ sel: f === s.first, cells: [f, B.medOrder({ ...s, first: f }).best] }))));
        fig.cli(Kit.cli('R1', 'show bgp ipv4 unicast 203.0.113.0/24', [{ text: 'BGP routing table entry for 203.0.113.0/24' }, { text: `Paths: (3 available, ${fin ? `best #${m.list.indexOf(m.best) + 1}` : 'no best path'}, table default)` }, ...m.list.flatMap(id => { const p = P(id), b = fin && id === m.best; return [{ text: `  ${p.as.join(' ')}` }, { text: `    ${p.peer}${p.ext ? '' : ` (metric ${p.igp})`} from ${p.peer} (${p.rid})` }, { hot: b, text: `      Origin IGP, metric ${p.med}, localpref 100, valid, ${p.ext ? 'external' : 'internal'}${b ? ', best' : ''}` }]; })]));
      };
      player.load({ duration: T, stops: [0, ST, 2 * ST, 3 * ST, T], lanes, axis: ['list', '1st', '2nd', 'best'].map((text, i) => ({ t: i * ST, text })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load('end');
  }
}
