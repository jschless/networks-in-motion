/* One AS with two exits. Every router in it uses the same decision as the first figure.
   Ours: R1 and R2, AS 65000, 203.0.113.0/24. S is behind X, AS 65030, 198.51.100.0/24. T is a customer of P2. */
(function (root) {
  const B = typeof module !== 'undefined' && module.exports ? require('./bgppath.js') : root.BgpPath;
  const OURS = '203.0.113.0/24', WORLD = '198.51.100.0/24';
  const RID = { R1: '10.0.0.1', R2: '10.0.0.2', P1: '10.255.0.1', P2: '10.255.0.2', X: '10.255.0.5' };
  const WIRE = { 'R1-P1': ['192.0.2.2', '192.0.2.1'], 'R2-P2': ['192.0.2.6', '192.0.2.5'], 'P2-X': ['192.0.2.9', '192.0.2.10'], 'P1-X': ['192.0.2.13', '192.0.2.14'], 'P1-P2': ['192.0.2.17', '192.0.2.18'], 'R1-R2': ['10.0.0.1', '10.0.0.2'] };
  const ends = (a, b) => WIRE[a + '-' + b] || [...WIRE[b + '-' + a]].reverse();
  const BASE = { to: 'two', pref: 'none', pre: '0', med: 'none', p2: 'cust' };
  /* A route that `id` sent to `to`. */
  const cand = (id, to, as, o) => ({ id, as, nh: true, weight: 0, lp: 100, origin: 'igp', med: null, ext: true, igp: 0, age: 100, rid: RID[id], peer: ends(id, to)[0], cluster: 0, ...o });
  const best = list => { const d = B.decide(list); return { list, best: d.best, by: d.by, pick: list.find(p => p.id === d.best) }; };

  function solve(s) {
    const two = s.to === 'two', P1 = 65010, P2 = two ? 65020 : 65010, n = +s.pre, cust = s.p2 === 'cust' ? 200 : 100, us = Array(n + 1).fill(65000);
    const m = s.med === 'set' ? [10, 100] : [null, null], r = {};
    /* Our prefix, on its way out into the world. P1 always has the direct route: nothing here makes it worse. */
    const d1 = cand('R1', 'P1', [65000], { lp: cust, med: m[0] }), d2 = cand('R2', 'P2', us, { lp: cust, med: m[1] });
    const from = (id, to, route, as) => (two ? cand(id, to, [as, ...route.as], { age: 50 }) : cand(id, to, route.as, { ext: false, igp: 10, lp: route.lp, med: route.med, age: 50 }));
    r.P2 = best([d2, from('P1', 'P2', d1, P1)]);
    r.P1 = best([d1, ...(r.P2.best === 'R2' ? [from('P2', 'P1', d2, P2)] : [])]);
    r.X = best([cand('P1', 'X', [P1, ...r.P1.pick.as], { age: 50 }), cand('P2', 'X', [P2, ...r.P2.pick.as], { age: 100 })]);
    /* The world's prefix, on its way in. */
    const w2 = cand('P2', 'R2', [P2, 65030], { lp: s.pref === 'lp' ? 200 : 100, weight: s.pref === 'weight' ? 200 : 0 }), w1 = cand('P1', 'R1', [P1, 65030]);
    const inside = (id, to, w) => cand(id, to, w.as, { ext: false, igp: 10, lp: w.lp, age: 50 });
    r.R2 = best([w2, inside('R1', 'R2', w1)]); r.R1 = best([w1, ...(r.R2.best === 'P2' ? [inside('R2', 'R1', w2)] : [])]);
    if (r.R1.best === 'R2') r.R2 = best([w2]);
    const toUs = p => (p === 'P1' ? ['P1', 'R1', 'H'] : r.P2.best === 'R2' ? ['P2', 'R2', 'R1', 'H'] : ['P2', 'P1', 'R1', 'H']);
    return { s, us, P1: P1, P2: P2, r, d1, d2, w1, w2, out: ['H', 'R1', ...(r.R1.best === 'P1' ? ['P1'] : ['R2', 'P2']), 'X', 'S'], inS: ['S', 'X', ...toUs(r.X.best)], inT: ['T', ...toUs('P2')] };
  }
  const link = path => (path.includes('R2') && path.includes('P2') && Math.abs(path.indexOf('R2') - path.indexOf('P2')) === 1 ? 2 : 1);
  const links = m => ({ out: link(m.out), inS: link(m.inS), inT: link(m.inT) });
  /* What a setting achieves: take it away and see what moves. */
  function effect(s, key) { const a = solve(s), b = solve({ ...s, [key]: BASE[key] }); return ['out', 'inS', 'inT'].filter(k => a[k].join() !== b[k].join()); }

  const X2 = s => { const a = solve(s), b = solve({ ...s, pre: '0', med: 'none' }), l = ['inS', 'inT'].filter(k => a[k].join() !== b[k].join()); return l.length ? l : null; };
  const times = as => (as.length > 1 ? `65000 ×${as.length}` : '65000');
  function story(s) {
    const m = solve(s), two = s.to === 'two', { r } = m, L = links(m), ev = [], add = (key, note, o = {}) => ev.push({ key, note, send: [], ...o });
    const tag = (as, med) => (med !== null ? `MED ${med}` : times(as)), say = (from, to, pfx, route, text) => ({ from, to, pfx, route, text });
    const mine = [say('R1', 'P1', OURS, m.d1, tag(m.d1.as, m.d1.med)), say('R2', 'P2', OURS, m.d2, m.us.length > 1 ? times(m.us) : tag(m.us, m.d2.med))];
    const extra = [+s.pre && `R2 adds our AS number ${m.us.length === 2 ? 'once' : 'three times'} more, so our path there is ${m.us.length} long`, s.med === 'set' && 'the MED is 10 on link 1 and 100 on link 2'].filter(Boolean).join(', and ');
    add('announce', `R1 and R2 announce ${OURS} to the providers. ${extra ? extra[0].toUpperCase() + extra.slice(1) + '.' : 'Both announcements look the same.'} This is the only influence we have on traffic coming in.`, { send: mine });
    const why = { lp: 'its local preference for customers, 200, comes before everything we sent', as: `our path over link 2 is ${m.us.length} long and the other one is ${r.P2.list[1].as.length}`, med: 'the MED is 10 there and 100 here, and both paths start with AS 65000', type: 'everything else ties and its own eBGP route beats iBGP', age: 'both paths are equally long and the direct one is older' }[r.P2.by];
    add('provider', `${two ? 'P2 hears us directly and through its peer P1' : 'P1 and P2 are one AS and tell each other'}. P2 uses ${r.P2.best === 'R2' ? 'link 2' : 'P1, so link 1'}: ${why}.`, { at: 'P2', send: [...(r.P2.best === 'R2' ? [say('P2', 'P1', OURS, r.P1.list[1], times(m.us))] : []), say('P1', 'P2', OURS, r.P2.list[1], '65000')] });
    const [x1, x2] = r.X.list;
    add('x', `X compares two offers, ${x1.as.length} AS numbers through P1 and ${x2.as.length} through P2. ${r.X.by === 'as' ? `The shorter one wins, so S comes in through ${r.X.best}.` : 'They tie, and nothing before age decides. The route from P2 is older, so X uses P2.'}`, { at: 'X', send: [say('P1', 'X', OURS, x1, x1.as.length + ' ASs'), say('P2', 'X', OURS, x2, x2.as.length + ' ASs')] });
    const LP = { none: 'Neither router changes anything, so both routes keep local preference 100.', lp: 'R2 gives everything from P2 local preference 200.', weight: 'R2 gives everything from P2 weight 200.' }[s.pref];
    add('learn', `Now the other direction. Both providers offer ${WORLD}, where S lives. ${LP}`, { at: 'R2', send: [say('P1', 'R1', WORLD, m.w1, 'S via P1'), say('P2', 'R2', WORLD, m.w2, 'S via P2')] });
    const inR2 = r.R1.list[1];
    add('inside', { none: 'R1 and R2 tell each other over iBGP. R1 has the same route from P1 and from R2, and eBGP beats iBGP. It uses the nearest exit, its own.', lp: 'R2 tells R1 over iBGP, and local preference 200 is in the message. R1 prefers it to its own exit. So does every other router in the AS.', weight: 'R2 tells R1 over iBGP, but weight isn’t in any BGP message. R1 sees two routes with local preference 100 and uses its own exit.' }[s.pref], { at: 'R1', send: [say('R2', 'R1', WORLD, inR2, `LP ${inR2.lp}`), ...(r.R1.best === 'P1' ? [say('R1', 'R2', WORLD, r.R2.list[1], 'LP 100')] : [])] });
    add('out', `H sends to S. The packet leaves over link ${L.out}. ${L.out === 2 ? 'R1 has a link to a provider and still hands the packet to R2.' : 'R1 decided that alone.'}`, { move: m.out, at: 'R1' });
    add('inS', `S answers. The packet comes in over link ${L.inS}${L.inS === L.out ? ', the same link this time' : ', not the one H used'}. X${r.X.best === 'P2' && r.P2.best !== 'R2' ? ' picked P2, and P2 carried it across to P1' : ' decided this, and we can only ask'}.`, { move: m.inS, at: 'X' });
    add('inT', `T is a customer of P2. Its packet comes in over link ${L.inT}${L.inT === 2 && +s.pre ? `. ${two && s.p2 === 'cust' ? 'Prepending didn’t move it, because P2 prefers its own customer before it counts AS numbers' : 'One extra AS number only made a tie at P2'}` : ', because P2 decides for it'}.`, { move: m.inT, at: 'P2' });
    const NAME = { out: 'outbound', inS: 'S inbound', inT: 'T inbound' }, tried = [['pref', s.pref === 'weight' ? 'Weight' : 'Local preference'], ['pre', 'Prepending'], ['med', 'MED']].filter(([k]) => s[k] !== BASE[k]).map(([k, n]) => ({ k, n, moved: effect(s, k) }));
    /* Two settings that ask for the same thing: taking away one changes nothing, taking away both does. */
    const pair = tried.filter(t => t.k !== 'pref'), both = pair.length === 2 && pair.every(t => !t.moved.length) && X2(s);
    if (both) pair.forEach(t => { t.shared = both; });
    add('end', `Out over link ${L.out}. In over link ${L.inS} from S and link ${L.inT} from T. ${tried.length ? tried.filter(t => !t.shared).map(t => `${t.n} moved ${t.moved.length ? t.moved.map(x => NAME[x]).join(' and ') : 'nothing'}.`).concat(both ? [`Prepending decided for ${both.map(x => NAME[x]).join(' and ')}, and MED alone would have done the same.`] : []).join(' ') : 'Nobody planned this. It is what the last steps of the decision left.'}`);
    let t = 0; ev.forEach(e => { e.a = t; t += e.move ? 3.6 : 2.4; e.b = t; });
    return { ...m, ev, links: L, tried, NAME, end: t };
  }
  const api = { OURS, WORLD, RID, ends, BASE, solve, links, effect, story };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BgpPathExits = api;
})(typeof self !== 'undefined' ? self : this);
