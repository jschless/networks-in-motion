/* A leaf and spine fabric with eBGP underneath.
   cut(): eight flows from one leaf, hashed over the spines, and what one failure does to them.
   plan(): one prefix spreads through the fabric round by round, under different AS number plans.
   Rules: RFC 4271 (an AS path with one's own AS is refused), RFC 7938 (AS numbers in a fabric), RFC 2992 (ECMP with a hash). */
(function (root) {
  const LEAVES = ['L1', 'L2', 'L3', 'L4'], SP = ['S1', 'S2', 'S3', 'S4'], num = x => +x[1], and = xs => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
  const LO = x => `10.255.0.${num(x) + (x[0] === 'S' ? 100 : 0)}`, NET = l => `10.1.${num(l)}.0/24`;
  /* Link L2–S3 is 10.0.3.2/31: the spine picks the third number, and the leaf has the even address. */
  const IP = (me, peer) => { const l = me[0] === 'L' ? me : peer, s = l === me ? peer : me; return `10.0.${num(s)}.${2 * num(l) - (me === l ? 2 : 1)}`; };
  const PORT = (me, peer) => `Te1/1/${num(peer)}`, AS = { spine: 65100, leaf: l => 65000 + num(l) };

  /* ---- Figure 1 ---- */
  const CAP = 100, RATE = 25, WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'], Cap = s => s[0].toUpperCase() + s.slice(1);
  const SPORT = [53420, 60549, 53617, 54311, 50060, 57799, 58642, 50788];
  const FLOWS = SPORT.map((sport, i) => { const to = LEAVES[1 + (i % 3)]; return { n: i + 1, src: `10.1.1.${11 + i}`, dst: `10.1.${num(to)}.${21 + i}`, sport, dport: 443, to }; });
  /* FNV-1a over addresses, protocol and ports. An invented hash: real ones differ by chip and are mostly unpublished. */
  const hash = s => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  const key = f => (hash(`${f.src} ${f.dst} 6 ${f.sport} ${f.dport}`) >>> 11) % 65536, pick = (f, list) => list[key(f) % list.length];
  const WAIT = { light: { s: 0, text: 'milliseconds' }, bfd: { s: 0.9, text: '0.9 seconds' }, hold: { s: 180, text: 'up to 180 seconds' } };
  /* What is broken: links as 'L1-S1' and nodes. */
  const BROKEN = { none: { links: [], node: null }, near: { links: ['L1-S1'], node: null }, far: { links: ['L3-S1'], node: null }, spine: { links: [], node: 'S1' }, leaf: { links: [], node: 'L3' } };
  const works = (b, l, s) => !b.links.includes(`${l}-${s}`) && b.node !== l && b.node !== s;
  /* The next hops for leaf `to`, as the switch `at` has them once everyone knows what is broken. */
  const hops = (b, n, at, to) => { const up = SP.slice(0, n); return at[0] === 'S' ? (works(b, to, at) ? [to] : []) : up.filter(s => works(b, at, s) && works(b, to, s)); };

  /* s: { n: 2 | 4, fail: 'none' | 'near' | 'far' | 'spine' | 'leaf', found: 'light' | 'bfd' | 'hold' } */
  function cut(s) {
    const n = +s.n, b = BROKEN[s.fail], ok = BROKEN.none, up = SP.slice(0, n);
    const place = (known, real) => { const list = FLOWS.map(f => { const via = pick(f, hops(known, n, 'L1', f.to)); return { ...f, via, lost: !via || !works(real, 'L1', via) || !works(real, f.to, via) }; });
      const load = Object.fromEntries(up.map(x => [x, list.filter(f => f.via === x && works(real, 'L1', x)).length * RATE]));
      list.forEach(f => (f.got = f.lost ? 0 : RATE * Math.min(1, CAP / load[f.via]))); return { list, load, got: list.reduce((a, f) => a + f.got, 0), uplink: up.filter(x => works(known, 'L1', x)).length * CAP }; };
    const before = place(ok, ok), steps = [], G = x => `${Math.round(x)} Gb/s`, full = p => up.filter(x => p.load[x] > CAP);
    const spread = p => and(up.filter(x => p.load[x]).map(x => `${p.load[x]} on ${x}`));
    const tight = p => (full(p).length ? ` ${and(full(p))} ${full(p).length > 1 ? 'are' : 'is'} over its 100 Gb/s, so the flows together get ${G(p.got)}.` : '');
    const add = (phase, note, p, o = {}) => steps.push({ phase, note, ...p, known: ok, real: ok, slips: [], ...o });
    if (s.fail === 'none') {
      const f = before.list[0];
      add('one', `L1 knows ${WORDS[n]} equally good ways to ${f.to}. For flow 1 it hashes both addresses, the protocol and both ports, and the result picks ${f.via}. Every packet of this flow goes the same way, so none overtakes another.`, { ...before, list: before.list.map(x => ({ ...x, idle: x.n > 1 })) });
      add('all', `All eight flows are placed the same way. They want 25 Gb/s each, which makes ${spread(before)}. The hash doesn’t look at load, so the spread is rarely even.${tight(before)}`, before);
    } else {
      const what = { near: 'L1–S1', far: 'S1–L3', spine: 'S1', leaf: 'L3' }[s.fail], mid = place(ok, b), after = place(b, b), lost = mid.list.filter(f => f.lost), many = k => (k === 1 ? 'one flow' : `${WORDS[k]} flows`);
      const moved = after.list.filter((f, i) => f.via && f.via !== before.list[i].via), healthy = moved.filter(f => !mid.list[f.n - 1].lost), link = s.fail === 'near' || s.fail === 'far';
      add('before', `L1 sends eight flows of 25 Gb/s over ${WORDS[n]} spines: ${spread(before)}.${tight(before)}`, before);
      const dark = s.found === 'light';
      add('fails', `${link ? `The cable ${what} ${dark ? 'is pulled. Both ports go down' : 'stops passing traffic, but both lights stay on. Neither switch notices'}.` : `${what} ${dark ? 'loses power, and every port that faced it goes down' : 'hangs, and its ports stay up. No neighbor notices'}.`} ${lost.length ? `${Cap(many(lost.length))} ${s.fail === 'near' ? `that L1 hashed to S1 ${lost.length > 1 ? 'are' : 'is'}` : s.fail === 'far' ? `to L3 through S1 ${lost.length > 1 ? 'are' : 'is'}` : s.fail === 'spine' ? `through S1 ${lost.length > 1 ? 'are' : 'is'}` : `to L3 ${lost.length > 1 ? 'are' : 'is'}`} lost${dark ? ' for a moment' : ''}.` : ''}`, mid, { real: b });
      const how = { light: 'The port going down ends the BGP session at once.', bfd: 'After three missed BFD packets, 0.9 seconds, the BGP session ends.', hold: 'Only BGP’s hold timer is left, and it takes up to 180 seconds.' }[s.found];
      const slips = s.fail === 'near' ? LEAVES.filter(l => l !== 'L1').map(l => ({ from: 'S1', to: l, net: 'L1' })) : s.fail === 'far' ? LEAVES.filter(l => l !== 'L3').map(l => ({ from: 'S1', to: l, net: 'L3' })) : s.fail === 'leaf' ? up.flatMap(x => LEAVES.filter(l => l !== 'L3').map(l => ({ from: x, to: l, net: 'L3' }))) : [];
      const tell = { near: 'L1 removes S1 by itself. S1 withdraws L1’s subnet from the other leaves, so the way back changes too.', far: 'L1’s own ports are fine, so L1 can’t see this. It depends on S1 to withdraw L3’s subnet.', spine: 'Each leaf removes S1 by itself. Nobody has to tell anyone anything.', leaf: 'The spines withdraw L3’s subnet from every other leaf.' }[s.fail];
      add('found', `${how} ${tell}`, mid, { real: b, slips, telling: true });
      const end = s.fail === 'leaf' ? `L1 has no route to L3 left. ${Cap(many(lost.length))} can’t be saved, because those servers had one leaf. The other ${WORDS[8 - lost.length]} never noticed.`
        : s.fail === 'far' ? `L1 still uses S1 for L2 and L4, but not for L3. ${moved.length ? `${Cap(many(moved.length))} moved.` : ''} Now the uplinks carry ${spread(after)}.${tight(after)}`
          : `L1 has ${WORDS[n - 1]} uplink${n > 2 ? 's' : ''} left, ${after.uplink} Gb/s for 200. It hashes again over ${WORDS[n - 1]}${healthy.length ? `, and ${many(healthy.length)} that had been fine moved too` : ''}. Now: ${spread(after)}.${tight(after)}`;
      add('after', end, after, { real: b, known: b, moved: moved.map(f => f.n) });
      return { s, n, up, steps, before, mid, after, lost: lost.length, moved: moved.length, healthy: healthy.length };
    }
    return { s, n, up, steps, before, lost: 0 };
  }

  /* ---- Figure 2. s: { plan: 'shared' | 'own' | 'same' | 'allow', multi: 'one' | 'max' | 'relax', event: 'none' | 'link' | 'leaf' } ---- */
  const FIVE = ['L1', 'L2', 'L3', 'S1', 'S2'], peers = x => (x[0] === 'L' ? ['S1', 'S2'] : ['L1', 'L2', 'L3']);
  const asOf = (plan, x) => (x[0] === 'S' ? (plan === 'own' ? 65100 + num(x) : 65100) : plan === 'same' || plan === 'allow' ? 65000 : 65000 + num(x));
  function spread(s) {
    const as = x => asOf(s.plan, x), allow = x => (s.plan === 'allow' && x[0] === 'L' ? 1 : 0), rid = x => num(x) + (x[0] === 'S' ? 100 : 0);
    const held = Object.fromEntries(FIVE.map(x => [x, {}])), sent = Object.fromEntries(FIVE.map(x => [x, {}])), dead = new Set(), rounds = [], gone = new Set();
    const up = (a, b) => !gone.has(a) && !gone.has(b) && !dead.has(`${a}-${b}`) && !dead.has(`${b}-${a}`);
    const paths = x => Object.entries(held[x]).filter(([, r]) => !r.refused).map(([from, r]) => ({ from, path: r.path })).sort((a, b) => a.path.length - b.path.length || rid(a.from) - rid(b.from));
    const best = x => (x === 'L3' ? { path: [], from: null } : paths(x)[0] || null);
    /* The best path goes to every neighbor except the one it came from. A neighbor that had a path and gets none receives a withdrawal. */
    const say = x => { if (gone.has(x)) return []; const b = best(x), out = []; for (const p of peers(x)) { if (!up(x, p)) continue; const path = b && b.from !== p ? [as(x), ...b.path] : null, old = sent[x][p] || null; if (JSON.stringify(path) === JSON.stringify(old)) continue; sent[x][p] = path; out.push({ from: x, to: p, path }); } return out; };
    const snap = () => Object.fromEntries(FIVE.map(x => [x, Object.entries(held[x]).map(([from, r]) => ({ from, ...r })).sort((a, b) => rid(a.from) - rid(b.from))]));
    const settle = phase => { let msgs = FIVE.flatMap(say); while (msgs.length) { msgs.forEach(m => { if (m.path) { m.refused = m.path.filter(a => a === as(m.to)).length > allow(m.to); held[m.to][m.from] = { path: m.path, refused: m.refused }; } else delete held[m.to][m.from]; }); rounds.push({ phase, msgs, held: snap() }); if (rounds.length > 40) throw new Error('no end'); msgs = FIVE.flatMap(say); } };
    settle('up'); const steady = snap(), before = rounds.length;
    if (s.event === 'link') { dead.add('L3-S2'); delete held.S2.L3; delete sent.S2.L3; delete sent.L3.S2; }
    if (s.event === 'leaf') { gone.add('L3'); for (const p of ['S1', 'S2']) { delete held[p].L3; delete sent[p].L3; } }
    const shock = snap(); if (s.event !== 'none') settle('event');
    /* Which of the paths a switch puts into its routing table. */
    const used = (list, multi = s.multi) => { const c = list.filter(r => !r.refused).sort((a, b) => a.path.length - b.path.length || rid(a.from) - rid(b.from)); if (!c.length) return []; if (multi === 'one') return [c[0].from]; return c.filter(r => r.path.length === c[0].path.length && (multi === 'relax' || r.path.join() === c[0].path.join())).map(r => r.from); };
    /* The multipath setting applies to the leaves. A spine has one direct path and uses one. */
    const inUse = (held, x) => used(held[x], x[0] === 'S' ? 'one' : s.multi);
    return { s, as, inUse, rounds, before, steady, shock, final: rounds.length ? rounds[rounds.length - 1].held : steady, used, up, msgs: rounds.reduce((a, r) => a + r.msgs.length, 0), late: rounds.slice(before).reduce((a, r) => a + r.msgs.length, 0) };
  }
  /* The run as steps with a sentence each: every round, the traffic in between, and what is left at the end. */
  function story(s) {
    const m = spread(s), { plan, multi, event } = s, own = plan === 'own', same = plan === 'same', steps = [], n = m.rounds.length - m.before;
    const add = (note, o) => steps.push({ note, msgs: [], held: m.steady, ...o });
    const UP = [{ shared: 'L3 announces its loopback to both spines. The AS path has one entry, L3’s own 65003.', own: 'L3 announces its loopback to both spines. The AS path has one entry, L3’s own 65003.', same: 'L3 announces its loopback to both spines. The AS path says 65000, the number that L1 and L2 have as well.', allow: 'L3 announces its loopback to both spines. The AS path says 65000, the number that L1 and L2 have as well.' },
      { shared: 'Each spine puts its own number in front and passes the route on. Both say 65100, so L1 and L2 receive two identical paths.', own: 'S1 puts 65101 in front and S2 puts 65102. L1 and L2 now hold two paths of the same length, but with different numbers in them.', same: 'L1 finds its own 65000 in the path and takes it for a loop. It refuses both paths, and so does L2. No session goes down and no error appears.', allow: 'L1 would normally refuse a path with its own 65000 in it. The allowas-in setting lets one pass, so L1 and L2 accept both paths.' },
      { shared: 'L1 and L2 pass their best path on to S2, as eBGP does. S2 finds 65100 in it and refuses it. No path through a leaf ever gets into a spine.', own: 'L1 and L2 pass their best path on to S2. It doesn’t contain 65102, so S2 keeps both as spares. Nobody planned a route that goes down to a leaf and up again, but there it is.', allow: 'L1 and L2 pass their best path on to S2. S2 finds 65100 in it and refuses it, because the spines still check.' }];
    m.rounds.slice(0, m.before).forEach((r, i) => add(UP[i][plan], { ...r, kind: 'up' }));
    const via = m.used(m.steady.L1);
    add(same ? 'L1 has no route to L3 and drops the traffic itself. Every session is up and the spines know every loopback, yet no two leaves can reach each other.'
      : multi === 'one' ? 'Without a multipath setting, IOS XE installs one best path. L1 sends everything through S1, and its uplink to S2 stays empty.'
      : multi === 'max' ? (own ? 'maximum-paths is set, and L1 still uses S1 alone. The two paths are equally long, but IOS XE wants them to be identical before it shares the load.' : 'The two paths are identical, so maximum-paths is enough. L1 sends over both spines.')
        : own ? 'With as-path relax, the same length is enough. L1 sends over both spines.' : 'L1 sends over both spines. The relax setting wasn’t needed, because the two paths are identical anyway.', { kind: 'use', via, flow: via.length ? via.map(x => ['L1', x, 'L3']) : [['L1']] });
    if (event !== 'none') {
      const link = event === 'link';
      add(link ? `The cable between L3 and S2 breaks. ${own ? 'S2 still holds the spares from L1 and L2, so it takes the one through L1.' : 'S2 has no other path, because it never accepted one from a leaf.'}` : `L3 loses power, and both spines see their ports go down. ${own ? 'S1 has no path left. S2 still believes in its spares, although both end at the dead L3.' : 'Neither spine has another path.'}`, { kind: 'shock', held: m.shock, down: event });
      const LATE = link ? { shared: ['S2 withdraws the route from L1 and L2. Both go on with S1.'], allow: ['S2 withdraws the route from L1 and L2. Both go on with S1.'], same: ['S2 withdraws a route that L1 and L2 had refused.'], own: ['S2 withdraws the route from L1, because its new path goes through L1. It offers L2 the long way: S2, L1, S1, L3.'] }[plan]
        : { shared: ['Both spines withdraw the route from L1 and L2.', 'L1 and L2 pass the withdrawal on to S2. It had refused their path, so nothing changes there.'], allow: ['Both spines withdraw the route from L1 and L2.', 'L1 and L2 pass the withdrawal on to S2. It had refused their path, so nothing changes there.'], same: ['The spines withdraw a route that L1 and L2 had refused.'],
          own: ['S1 withdraws the route. S2 withdraws it from L1, but offers L2 a spare with four AS numbers. The network is gone, and its route still travels.', 'L2 believes S2 and tells S1, with five AS numbers by now. S1 finds its own number and refuses. Meanwhile L1 and L2 take back what they had told S2.', 'S2 has run out of spares. Only now does it withdraw the route from L2.', 'L2 takes back what it had told S1. The last trace of L3 is gone.'] }[plan];
      m.rounds.slice(m.before).forEach((r, i) => add(LATE[i], { ...r, kind: 'late', down: event }));
      const end = m.used(m.final.L1), count = `${Cap(WORDS[n])} round${n > 1 ? 's' : ''} and ${WORDS[m.late]} messages`;
      add(same ? `L1 and L2 never had a route to L3, so nothing changes for them.` : link ? (own ? 'L1 uses S1. But whatever reaches S2 for L3, from a border switch for example, now goes down to L1 and up to S1. A leaf carries traffic between spines, on uplinks that nobody sized for it.' : `${count}, and it is over. L1 uses S1, and S2 has no route to L3. The spines never use a leaf as a detour.`)
        : own ? `${count} for one dead leaf. This is path hunting: BGP tries every longer path before it gives up, and more leaves and spines mean more of them.` : `${count}, and every switch agrees that L3 is gone.`,
      { kind: 'end', held: m.final, down: event, via: end, flow: same ? [['L1']] : link ? (own ? [['S2', 'L1', 'S1', 'L3']] : end.map(x => ['L1', x, 'L3'])) : [['L1']] });
    }
    return { ...m, steps, n };
  }
  const api = { story, LEAVES, SP, FIVE, LO, NET, IP, PORT, AS, CAP, RATE, FLOWS, WAIT, BROKEN, WORDS, Cap, and, key, pick, works, hops, cut, asOf, peers, spread };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Fabric = api;
})(typeof self !== 'undefined' ? self : this);
