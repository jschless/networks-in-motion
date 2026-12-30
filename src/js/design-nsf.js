/* A switchover inside a virtual pair, seen from one OSPF neighbor. D is the pair and C1 the neighbor, on a point-to-point link.
   Times in milliseconds come from Design.V, so that this figure and the first one agree. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, { V, dur } = node ? require('./design.js') : root.Design;
  const WAYS = { sso: 'SSO only', nsf: 'SSO and NSF', nsr: 'SSO and NSR' }, FAULTS = ['none', 'helper', 'strict', 'bfd'], LOCAL = V.wait + V.spf + V.fib;
  const SWAP = V.sso, FIRST = SWAP + 10, NEXT = SWAP + V.hello, FULL = NEXT + V.lsa + V.hop, BACK = FULL + LOCAL, STRICT = 4000;

  function run(way, fault) {
    const ev = [], add = (t, from, label, pkt, state, route, note, x = {}) => ev.push({ t, from, to: from && (from === 'D' ? 'C1' : 'D'), label, pkt, state, route, note, ...x });
    let route = true;
    const bfd = fault === 'bfd', helped = way === 'nsf' && fault !== 'helper' && !bfd, strict = helped && fault === 'strict', silent = way === 'nsr' && !bfd;
    /* When the two talk again. With NSR, D’s first Hello lists C1 and C1 can start at once. Otherwise D waits for C1’s next Hello. */
    const at = way === 'nsr' ? SWAP : NEXT, full = at + V.lsa + V.hop;
    add(-2000, 'D', 'Hello, lists C1', { k: 'hello', seen: true }, { D: 'Full', C1: 'Full' }, true, 'D and C1 are fully adjacent. C1 sends traffic for the closets to D.');
    add(0, null, '', null, { D: 'no CPU', C1: 'Full' }, true, `The active member of D loses power. The other member keeps forwarding with the table it has, and ${bfd ? 'its ports to C1 are fine' : 'C1 has noticed nothing but one dark port'}.`);
    if (bfd) { route = false; add(V.bfd, null, '', null, { D: 'no CPU', C1: 'Down' }, false, 'BFD ran on the dead member’s CPU. C1 misses three packets in 150 ms, declares D dead and removes its routes, although D could still forward.'); }
    if (silent) {
      add(SWAP, 'D', 'Hello, lists C1', { k: 'hello', seen: true }, { D: 'Full', C1: 'Full' }, true, 'The standby takes over after a second. With NSR it already has a copy of the neighbors and the database, so its Hello lists C1 as if nothing had happened.');
      add(SWAP + 2000, 'C1', 'Hello, lists D', { k: 'hello', seen: true }, { D: 'Full', C1: 'Full' }, true, `C1 never learns that there was a switchover. It needs no special feature for this.${fault === 'helper' ? ' That helper mode is off makes no difference.' : ''}`);
      if (fault === 'strict') add(STRICT, 'C1', 'Router LSA', { k: 'lsu', who: 'C1', seq: 8, less: true }, { D: 'Full', C1: 'Full' }, true, 'A link behind C1 fails, and D gets the news like any other neighbor. There is no grace period that could end.');
      return done();
    }
    if (way === 'nsf') {
      add(SWAP, 'D', 'Grace-LSA', { k: 'grace' }, { D: 'Restart', C1: bfd ? 'Down' : fault === 'helper' ? 'Full' : 'Full, helper' }, route, bfd ? 'The standby takes over and asks for grace. C1 has already dropped the neighbor, so there is nothing left to keep.' : `The standby takes over after a second. Before its first Hello it sends a Grace-LSA: keep my routes for 120 seconds, I am restarting.${fault === 'helper' ? ' On C1, helper mode has been turned off.' : ' C1 agrees to help.'}`);
      if (!bfd) add(SWAP + 5, 'C1', 'LSAck', { k: 'gack' }, null, true, `C1 confirms the Grace-LSA, as it does every LSA.${fault === 'helper' ? ' That is no promise to help.' : ''}`);
    }
    if (way === 'nsr') {
      add(at, 'D', 'Hello, lists C1', { k: 'hello', seen: true }, { D: 'Full', C1: 'ExStart' }, false, 'D took over with all its OSPF state and thinks that nothing is wrong. C1 has forgotten D, so the two have to compare databases again. NSR can’t help against a neighbor that has hung up.');
    } else {
      const free = !helped;
      add(FIRST, 'D', 'Hello, lists nobody', { k: 'hello' }, { D: 'Down', C1: helped ? 'Full, helper' : 'Init' }, helped, helped ? 'The new control plane knows no neighbors, so its Hello lists none. Normally C1 would drop D now. As a helper, it keeps the adjacency and the routes.'
        : `The ${way === 'sso' ? 'standby has taken over after a second, but it' : 'new control plane'} knows no neighbors. C1 no longer finds itself in D’s Hello, ${bfd ? 'so the two start from the beginning' : 'drops the adjacency and removes every route through D'}.`); route = helped;
      if (strict) { add(STRICT, null, '', null, { D: 'Down', C1: 'Init' }, false, 'A link behind C1 fails during the restart. With strict LSA checking, C1 may not promise that D’s old table is still right, so it stops helping. The routes through D go.'); route = false; }
      add(NEXT, 'C1', 'Hello, lists D', { k: 'hello', seen: true }, { D: 'ExStart', C1: null }, route, `C1’s next regular Hello can take up to 10 seconds. D finds itself in it, so traffic works both ways.${route ? '' : ' Most of the outage is this wait.'}`);
    }
    const c = s => (route ? 'Full, helper' : s), seq = route ? 7 : 8, gone = !route;
    if (way === 'nsr') add(at + 1, 'C1', 'DBD, first', { k: 'dbd', who: 'C1', seq: 700, init: true }, { D: 'ExStart', C1: 'ExStart' }, false, 'C1 wants to start a new exchange. D didn’t expect that, so it falls back to the start as well.');
    add(at + 2, 'D', 'DBD, first', { k: 'dbd', who: 'D', seq: 5100, init: true }, { D: 'ExStart', C1: c('ExStart') }, route, 'D has the higher router ID, so it leads the exchange and chooses the sequence number.');
    add(at + 4, 'C1', 'DBD, C1’s list', { k: 'dbd', who: 'C1', seq: 5100, list: true, lsa: seq, less: strict, gone }, { D: 'Exchange', C1: c('Exchange') }, route, 'C1 lists the LSAs it holds. The one that D wrote before the switchover is among them.');
    add(at + 5, 'D', 'DBD, empty', { k: 'dbd', who: 'D', seq: 5101 }, { D: 'Exchange', C1: c('Exchange') }, route, 'D has nothing to offer. Its database started empty.');
    add(at + 6, 'C1', 'DBD, done', { k: 'dbd', who: 'C1', seq: 5101 }, { D: 'Loading', C1: c('Full') }, route, 'C1 confirms. The exchange is over, and D knows what it is missing.');
    add(at + 7, 'D', 'LS Request', { k: 'lsr', lsa: seq }, { D: 'Loading', C1: c('Full') }, route, 'D asks for both LSAs, its own old one as well.');
    add(at + 8, 'C1', 'LS Update', { k: 'lsu', who: 'both', seq, less: strict, gone }, { D: 'Full', C1: c('Full') }, route, 'C1 sends them. D has the whole map again.');
    if (route) add(at + 9, 'D', 'Grace-LSA, age 3600', { k: 'grace', flush: true }, { D: 'Full', C1: 'Full' }, true, 'D has run SPF and refreshed its forwarding table. It withdraws the Grace-LSA by sending it at the maximum age, and C1 stops helping.');
    add(full, 'D', 'Router LSA', { k: 'lsu', who: 'D', seq: 6 }, { D: 'Full', C1: 'Full' }, route, `D writes its router LSA again, with a higher sequence number than the old copy.${route ? ' It says the same as before, so nobody has to move traffic.' : ' C1 names D in its own again, waits 50 ms and runs SPF.'}`);
    if (!route) add(full + LOCAL, null, '', null, { D: 'Full', C1: 'Full' }, true, 'C1 has installed the routes again.');
    return done();

    function done() {
      ev.forEach((e, i) => { e.state = { ...(ev[i - 1]?.state || {}), ...Object.fromEntries(Object.entries(e.state || {}).filter(([, x]) => x)) }; });
      const a = ev.find(e => !e.route)?.t ?? null, b = a === null ? null : ev.find(e => e.t > a && e.route).t, out = a === null ? 0 : b - a, last = ev.at(-1);
      last.note += out ? ` Traffic was cut off for ${dur(out)}.` : ' C1 never lost its route.';
      return { way, fault, ev, from: a, to: b, out };
    }
  }
  const api = { WAYS, FAULTS, run, SWAP, NEXT, FULL, BACK };
  if (node) module.exports = api; else root.DesignNsf = api;
})(typeof self !== 'undefined' ? self : this);
