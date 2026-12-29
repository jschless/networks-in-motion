/* Five announcements, one ROA, one policy */
{
  const { O, origin } = Bgppolicy, PK = BgppolicyPackets, K = BgppolicyFig, fig = Kit.mount('bgppolicy-origin', { read: true });
  if (fig) {
    const { $, player } = fig, s = { roa: '24', act: 'low' };
    const links = [['V', 'R1'], ['U', 'R1'], ['R1', 'N1'], ['R1', 'N2'], ['N1', 'C'], ['N2', 'Z']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.34, y: 0.52 }, N1: { x: 0.64, y: 0.26, up: 1 }, N2: { x: 0.64, y: 0.78 }, C: { x: 0.9, y: 0.26, up: 1 }, Z: { x: 0.9, y: 0.78 } }, hosts: [{ id: 'V', x: 0.12, y: 0.2 }, { id: 'U', x: 0.08, y: 0.76 }], links, onNode: () => {}, onPacket: fig.choose });
    const tieText = ' Both paths are two ASs long, so a tiebreaker decides. R1 keeps the older route, which is C’s. Another router may choose the other one.';
    const say = x => {
      const none = s.roa === 'none', { me, tie } = x, bad = me.state === 'invalid';
      switch (x.t.id) {
        case 'ours': return `R1 gets C’s route from N1, with the path 64511 64500. The origin is the last number, 64500. ${none ? 'No ROA covers this prefix, so its state is not found. Many honest routes look like this, so R1 has to accept them.' : 'That is the AS in the ROA, and the length fits, so the route is valid.'}`;
        case 'same': return `N2 sends the same /24 with another origin, AS 64509. ${none ? 'Nothing covers it: not found, just like C’s own route.' + tieText : 'The ROA names only 64500, so the route is invalid. ' + { drop: 'R1 refuses it.', low: 'R1 accepts it with local preference 50. C’s route has 100 and wins.', none: 'R1 only marks it.' + tieText }[s.act]}`;
        case 'more': return `Now AS 64509 appears as the origin of a /25 inside C’s block. ${none ? 'That is not found as well, so R1 uses it. A /25 beats a /24, and U’s packets go to the wrong AS.' : 'Invalid, because the origin is wrong. ' + { drop: 'R1 refuses it, and U’s packets still reach C.', low: 'R1 accepts it with local preference 50, but that number is only compared with other routes to the same /25. There are none. A /25 beats a /24, and U’s packets go to the wrong AS.', none: 'R1 only marks it and uses it. A /25 beats a /24, and U’s packets go to the wrong AS.' }[s.act]}`;
        case 'half': return `C announces a /25 itself, to steer its traffic. The origin is right. ${none ? 'Without a ROA the state is not found, and R1 uses the route.' : bad ? `But C’s ROA stops at /24, so C’s own route is invalid. ${s.act === 'drop' ? 'R1 refuses it. U’s packets still arrive over the /24, so C notices only that its steering does nothing.' : 'R1 uses it anyway. A network that drops invalid routes wouldn’t.'}` : 'The ROA allows a /25, so the route is valid.'}`;
        case 'forged': return `N2 passes on a /25 whose path ends in 64500, although C never sent it. ${none ? 'Not found again, and R1 uses it. U’s packets go to the wrong AS.' : bad ? `The origin looks right, but a /25 is longer than the ROA allows: invalid. ${s.act === 'drop' ? 'R1 refuses it. The tight length made the difference.' : 'R1 uses it all the same, because nothing else covers it more exactly. U’s packets go to the wrong AS.'}` : 'The origin looks right, and the ROA allows a /25: valid. Validation reads only the last number of the path and can’t tell that somebody else wrote it. U’s packets go to the wrong AS.'}`;
      }
    };
    const load = at => {
      const m = origin(s), first = s.roa === 'none' ? 'C hasn’t made a ROA. V, the validator, tells R1 which AS may announce which prefix, but it has nothing about 192.0.2.0/24.' : `C has made a ROA. V, the validator, has checked its signature and sends R1 the result: AS 64500 may announce 192.0.2.0/24, ${s.roa === '24' ? 'and nothing longer' : 'and anything inside it up to a /25'}.`;
      const notes = [first, ...m.trials.map(say)], tl = K.steps(notes), n = notes.length, X = i => m.trials[i - 1], right = x => !x || x.right, way = x => ({ hops: ['U', 'R1', ...(right(x) ? ['N1', 'C'] : ['N2', 'Z'])], end: 'there' });
      const lanes = [{ label: 'Route', segs: tl.segs(i => (i ? { kind: 'wait', text: X(i).t.short } : null)) }, { label: 'State', segs: tl.segs(i => { const x = X(i); return x && { kind: { valid: 'done', invalid: 'gap', 'not found': 'loop' }[x.me.state], text: x.me.state }; }) },
        { label: 'R1', segs: tl.segs(i => { const x = X(i); return x && { kind: x.me.dropped ? 'gap' : 'done', text: x.me.dropped ? 'refused' : `accepted, ${x.me.lp}` }; }) }, { label: 'From U', segs: tl.segs(i => (right(X(i)) ? { kind: 'path', text: 'to C' } : { kind: 'gap', text: 'to Z' })) }];
      const msg = x => ({ from: x.t.from, to: 'R1', prefix: x.t.prefix, route: { path: x.t.path, nh: x.t.from, comm: [] } });
      const draw = (t, playing) => {
        const { i, q } = tl.where(t), x = X(i), v = { links: {}, nodes: {}, moving: [] }, w = way(x), used = new Set(w.hops.slice(1).map((h, k) => links.find(l => l.id === `${w.hops[k]}-${h}` ).id));
        links.forEach(l => (v.links[l.id] = { band: used.has(l.id) }));
        for (const r of ['N1', 'N2', 'C', 'Z']) v.nodes[r] = { badge: `AS ${O.AS[r]}` }; v.nodes.R1 = { badge: x ? (x.me.dropped ? 'refused' : x.me.state) : 'AS 64510', tone: 'told' };
        v.moving.push(...K.stream(t, z => way(X(tl.where(z).i)), 'd'));
        if (!x) v.moving.push({ kind: 'slip', key: 'm0', from: 'V', to: 'R1', p: 0.35 + 0.3 * q, text: m.roas.length ? `/24 to /${s.roa}, 64500` : 'no ROA', short: m.roas.length ? 'ROA' : 'none' });
        else v.moving.push({ kind: 'slip', key: 'm' + i, from: x.t.from, to: 'R1', p: 0.25 + 0.4 * q, text: x.t.prefix, short: x.t.prefix.slice(-3), hollow: x.me.dropped && q >= 1 });
        topo.update(v); fig.say(notes[i], playing);
        const rows = x ? x.rows : [];
        fig.table('<h4>What R1 got from V</h4>' + Kit.table(['Prefix', 'Up to', 'Origin'], m.roas.length ? m.roas.map(r => ({ hot: !i, cells: [r.prefix, '/' + r.max, `AS ${r.as}`] })) : [{ hot: !i, cells: ['nothing', '–', '–'] }])
          + '<h4 style="margin-top:12px">Routes that could carry 192.0.2.10</h4>' + Kit.table(['Route', 'Origin', 'State', 'R1'], rows.map(r => ({ hot: r === x.me, cells: [`${r.prefix.slice(-3)} from ${r.from}`, r.path[r.path.length - 1], r.state, r === x.used ? 'used' : r.dropped ? 'refused' : 'not used'] }))));
        const live = rows.filter(r => !r.dropped).sort((a, b) => a.prefix.localeCompare(b.prefix) || (b === x.used) - (a === x.used)), best = r => r === x.used || live.every(o => o === r || o.prefix !== r.prefix);
        fig.cli(Kit.cli('R1', 'show bgp ipv4 unicast rpki table', [{ text: 'Network              Maxlen  Origin-AS  Source  Neighbor' }, ...m.roas.map(r => ({ hot: !i, text: `${r.prefix.padEnd(21)}${String(r.max).padEnd(8)}${r.as}      0       ${PK.addr('V', 'R1')}/323` }))])
          + '\n\n' + Kit.cli('R1', 'show bgp ipv4 unicast', [{ text: 'RPKI validation codes: V valid, I invalid, N Not found' }, { text: '' }, { text: '     Network          Next Hop     LocPrf  Path' }, ...live.map(r => ({ hot: r === x.me, text: `${{ valid: 'V', invalid: 'I', 'not found': 'N' }[r.state]}*${best(r) ? '>' : ' '}  ${r.prefix.padEnd(17)}${PK.addr(r.from, 'R1').padEnd(13)}${String(r.lp).padStart(6)}  ${r.path.join(' ')} i` }))]));
        if (!playing) {
          const [a, b] = w.hops.slice(1), list = m.trials.slice(0, i).map((z, k) => ({ key: 'm' + (k + 1), text: `UPDATE ${z.t.prefix}`, sub: `${z.t.from} to R1, ${z.me.state}` })).reverse();
          fig.packets([...list, { key: 'm0', text: 'What the ROA says', sub: 'V to R1' }, { key: 'd', text: 'Packet for 192.0.2.10', sub: `${a} to ${b}` }], k => (k === 'd' ? PK.data(a, b, '198.51.100.10', O.IP, 63) : k === 'm0' ? PK.roa(m.roas) : PK.update(msg(X(+k.slice(1))), +k.slice(1))), JSON.stringify([s.roa, s.act, b]), 'm' + i);
        }
      };
      player.load({ duration: tl.T, stops: tl.stops, lanes, axis: notes.map((_, i) => ({ t: tl.at[i], text: String(i + 1) })), draw }, at === 'more' ? tl.at[3] + 3 : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load('more');
  }
}
