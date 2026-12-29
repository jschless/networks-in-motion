/* DR election on a shared segment, area summarization, and route preference. */
(function (root) {
  const RS = ['R1', 'R2', 'R3', 'R4'];
  const top = (ids, pri) => ids.filter(r => pri[r] > 0).sort((a, b) => pri[b] - pri[a] || b.localeCompare(a))[0] || null;
  /* RFC 2328 9.4: choose the BDR first, promote it if there is no DR, then choose the BDR again. Sitting officers keep their jobs. */
  function elect(alive, pri, now) {
    let dr = alive.includes(now.dr) ? now.dr : null, bdr = alive.includes(now.bdr) && now.bdr !== dr ? now.bdr : null;
    bdr = bdr || top(alive.filter(r => r !== dr), pri);
    const promoted = !dr && bdr;
    if (promoted) { dr = bdr; bdr = top(alive.filter(r => r !== dr), pri); }
    return { dr, bdr, promoted };
  }
  const pairState = (a, b, s) => (s.settled && [s.dr, s.bdr].some(x => x && (x === a || x === b)) ? 'Full' : '2-Way');

  function election(scene, pri) {
    const ev = [], none = { dr: null, bdr: null };
    const add = (note, alive, s, settled, hello = alive) => ev.push({ note, alive: [...alive], dr: s.dr, bdr: s.bdr, settled, hello: [...hello] });
    const why = (r, ids) => (ids.some(x => x !== r && pri[x] === pri[r]) && !ids.some(x => pri[x] > pri[r]) ? `${r} ties on priority and has the highest router ID` : `${r} has the highest priority`);
    const wrap = (alive, s) => { const n = alive.length, off = alive.filter(r => r !== s.dr && r !== s.bdr);
      let full = 0; alive.forEach((a, i) => alive.slice(i + 1).forEach(b => { if (pairState(a, b, { ...s, settled: true }) === 'Full') full++; }));
      return s.dr ? `Everyone is Full with the DR${s.bdr ? ' and BDR' : ''}${off.length > 1 ? `, and ${off.join(' and ')} stay in 2-Way with each other. That is healthy` : ''}. This segment needs ${full} adjacencies instead of ${(n * (n - 1)) / 2}.` : 'Every priority is 0, so nobody can be DR. All of them stay in 2-Way and no routes are exchanged.'; };
    if (scene === 'late') {
      const first = ['R1', 'R2', 'R3'], s = elect(first, pri, none);
      add('R1, R2 and R3 are already running. R4 is still off.', first, s, true);
      add('R4 boots and sends a Hello with no DR in it. It listens before it claims anything.', RS, s, true, ['R4']);
      const s2 = elect(RS, pri, s), would = elect(RS, pri, none).dr === 'R4' && s.dr !== null;
      add(s.dr ? `The Hellos R4 hears already name ${s.dr} as DR${s.bdr ? ` and ${s.bdr} as BDR` : ''}. ${would ? 'R4 would have won a fresh election, but an election never removes a sitting DR.' : 'R4 accepts them.'}` : 'Nobody on the segment is DR yet, so R4 joins an open election.', RS, s2, true);
      add(wrap(RS, s2), RS, s2, true);
    } else {
      const s = elect(RS, pri, none);
      if (scene === 'boot') {
        add('All four start together. Their Hellos name no DR, so each waits 40 seconds to hear whether one exists.', RS, none, false);
        if (s.dr) add(`The wait ends. ${why(s.dr, RS)}, so it is chosen as BDR. There is no DR, so it is promoted at once.`, RS, { dr: s.dr, bdr: null }, false);
        if (s.bdr) add(`The election runs again for the empty BDR seat. ${why(s.bdr, RS.filter(r => r !== s.dr))} among the rest.`, RS, s, false);
        add(wrap(RS, s), RS, s, true);
      } else if (!s.dr) add(wrap(RS, s), RS, s, true);
      else {
        const left = RS.filter(r => r !== s.dr), s2 = elect(left, pri, s);
        add(`${s.dr} is DR${s.bdr ? ` and ${s.bdr} is BDR` : ''}.`, RS, s, true);
        add(`${s.dr} loses power. The switch keeps everyone else’s interface up, so nobody notices until the 40 second dead timer runs out.`, left, s, true);
        add(s2.dr ? `${s2.dr} was already Full with everyone, so it takes over as DR without a new exchange.${s2.bdr ? ` ${s2.bdr} is elected BDR.` : ''}` : 'Nobody else is eligible. The segment has no DR.', left, s2, true);
        const s3 = elect(RS, pri, s2);
        add(s2.dr ? `${s.dr} comes back. Its priority hasn’t changed, but the seats are taken, so it returns as ${s3.bdr === s.dr ? 'BDR' : 'an ordinary router'}.` : `${s.dr} comes back and wins again.`, RS, s3, true);
      }
    }
    return ev;
  }

  /* Summarization. N0 to N3 are 10.1.0.0/24 to 10.1.3.0/24 behind R1. The chain is R1 (area 1) R3 (area 0) R4 (area 2) R5. */
  const NET = [0, 1, 2, 3];
  function prefixes(on, down) { const up = NET.filter(n => !down.includes(n)); return on ? (up.length ? ['10.1.0.0/22'] : []) : up.map(n => `10.1.${n}.0/24`); }
  function flap(on, downBefore, flip) {
    const down = flip === null ? downBefore : downBefore.includes(flip) ? downBefore.filter(n => n !== flip) : [...downBefore, flip];
    const a = prefixes(on, downBefore), b = prefixes(on, down), hops = [];
    if (flip !== null) {
      hops.push({ step: 0, from: 'R1', to: 'R3', area: 1, type: 1 });
      const gone = a.filter(p => !b.includes(p)), fresh = b.filter(p => !a.includes(p));
      [...gone.map(p => [p, true]), ...fresh.map(p => [p, false])].forEach(([prefix, dead]) => hops.push({ step: 1, from: 'R3', to: 'R4', area: 0, type: 3, prefix, dead, metric: 20 }, { step: 2, from: 'R4', to: 'R5', area: 2, type: 3, prefix, dead, metric: 30 }));
    }
    return { down, before: a, after: b, hops };
  }

  /* Five offers for one prefix. Type first, then cost, then distance to the ASBR. */
  const OFFERS = [
    { r: 'R2', type: 'O', rank: 0, cost: 100, link: 10, name: 'intra-area' }, { r: 'R3', type: 'O IA', rank: 1, cost: 30, link: 10, name: 'inter-area' },
    { r: 'R4', type: 'O E1', rank: 2, cost: 30, link: 10, name: 'external type 1' }, { r: 'R5', type: 'O E2', rank: 3, cost: 20, link: 10, name: 'external type 2' }, { r: 'R6', type: 'O E2', rank: 3, cost: 20, link: 50, name: 'external type 2' }];
  function prefer(off) {
    const live = OFFERS.filter(o => !off.includes(o.r)), why = {};
    if (!live.length) return { win: [], why, live };
    const keep = (l, f, text) => { const m = Math.min(...l.map(f)); l.filter(o => f(o) > m).forEach(o => (why[o.r] = text(o))); return l.filter(o => f(o) === m); };
    const one = keep(live, o => o.rank, () => 'worse type'), two = keep(one, o => o.cost, () => 'higher cost');
    const win = two[0].rank === 3 ? keep(two, o => o.link, () => 'ASBR is farther') : two;
    return { win: win.map(o => o.r), why, live, byType: one.map(o => o.r) };
  }
  const api = { RS, elect, election, pairState, NET, prefixes, flap, OFFERS, prefer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Segment = api;
})(typeof self !== 'undefined' ? self : this);
