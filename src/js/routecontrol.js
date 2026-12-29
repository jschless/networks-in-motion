/* One prefix, two routing domains, two borders. A small discrete event simulation of what each router believes about X.
   OSPF floods and installs. EIGRP runs DUAL: feasibility condition, queries and replies. The borders redistribute whatever their
   routing table holds, which is the rule that makes the trouble. No drawing code. */
(function (root) {
  const X = '10.2.50.0/24', RS = ['R1', 'B1', 'B2', 'R2', 'R3'], BORDERS = ['B1', 'B2'], ENBRS = { R2: ['B1', 'B2', 'R3'], B1: ['R2'], B2: ['R2'], R3: ['R2'] };
  const TAG = { eigrp: 90, ospf: 110 }, FIXES = ['none', 'tags', 'half', 'prefix', 'distance', 'both'], WAIT = { eigrp: 10, flood: 10, spf: 50, rib: 1, again: 5000 }, TTL = 64;
  /* Vector metrics: bandwidth in kbit/s, delay in tens of microseconds. The seeds are what `redistribute ... metric` sets. */
  const SEED = { good: { bw: 1000000, dly: 1 }, bad: { bw: 10000, dly: 1000 } }, ORIGIN = { ext: { bw: 100000, dly: 100 }, int: { bw: 1000000, dly: 1 } }, LINK = { bw: 1000000, dly: 1 };
  const metric = v => 256 * (Math.floor(1e7 / v.bw) + v.dly), over = v => ({ ...v, bw: Math.min(v.bw, LINK.bw), dly: v.dly + LINK.dly, hops: (v.hops || 0) + 1 }), n0 = n => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

  const HOW = { none: '', tags: ', with rules that write and refuse tags', half: ', with rules that write and refuse tags', prefix: ', with a prefix list each way', distance: ', and distance 180 for external OSPF routes', both: ', with tag rules, and distance 180 for external OSPF routes' };
  function run(o) {
    const s = { origin: 'ext', seed: 'good', fix: 'none', ...o }, W = { ...WAIT, ...o.wait }, q = [], steps = [], OSPF_AD = s.fix === 'distance' || s.fix === 'both' ? 180 : 110;
    let now = 0, order = 0, alive = true, batch = null, carried = [];
    const E = Object.fromEntries(Object.keys(ENBRS).map(r => [r, { nb: {}, local: null, fd: Infinity, succ: null, wait: null, owe: null, told: {} }])), lsdb = { R1: {}, B1: {}, B2: {} }, rib = Object.fromEntries(RS.map(r => [r, null])), on = { B1: false, B2: false }, own = { B1: null, B2: null }, flushed = { B1: -1e9, B2: -1e9 }, seqNo = { B1: 0, B2: 0 };
    const at = (d, fn) => { q.push({ t: now + d, n: order++, fn }); };
    /* A soft sentence is worth reading only beside a harder one. A step with nothing else to say hands its messages to the next step. */
    const say = (text, soft) => { batch.notes.push(text); if (!soft) batch.hard = true; };
    const snap = () => JSON.parse(JSON.stringify({ rib, alive, on, topo: Object.fromEntries(Object.entries(E).map(([r, e]) => [r, { nb: e.nb, local: e.local, active: !!e.wait, succ: e.succ, fd: e.fd === Infinity ? null : e.fd }])), lsdb }));
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    /* Which policy lets a route across at this border? */
    const guarded = r => s.fix === 'tags' || s.fix === 'both' || s.fix === 'half' && r === 'B1';
    const toOspf = (r, info) => !(guarded(r) && info.tag === TAG.ospf);
    const toEigrp = (r, lsa) => !(guarded(r) && lsa.tag === TAG.eigrp) && s.fix !== 'prefix';

    /* OSPF: an ASBR never uses its own external LSA to reach the prefix. */
    function flood(from, to, lsa) {
      at(W.flood, () => {
        batch.moves.push({ kind: lsa.flush ? 'flush' : 'lsa', from, to, lsa }); const had = lsdb[to][lsa.adv];
        if (lsa.flush) delete lsdb[to][lsa.adv]; else lsdb[to][lsa.adv] = lsa;
        if (to === 'R1') flood('R1', lsa.adv === 'B1' ? 'B2' : 'B1', lsa);
        if (!lsa.flush || had) say(lsa.flush ? `${to} hears that ${lsa.adv}’s LSA for X is withdrawn${to === 'R1' ? ', and floods the news on' : ''}.` : `${lsa.adv}’s external LSA for X reaches ${to}${lsa.tag ? `, with tag ${lsa.tag}` : ''}.${to === 'R1' ? ' R1 floods it on.' : ''}`, lsa.flush || lsa.adv === 'B2');
        at(W.spf, () => choose(to, true));
      });
    }
    function originate(r) {
      if (now - flushed[r] < W.again) { say(`${r} has X from EIGRP again and would announce it to OSPF, but it has only just withdrawn that LSA. It has to wait.`); at(flushed[r] + W.again - now, () => { if (rib[r]?.src === 'eigrp' && !own[r]) originate(r); }); return; }
      own[r] = { adv: r, seq: ++seqNo[r], tag: guarded(r) ? TAG.eigrp : 0 }; lsdb[r][r] = own[r]; flood(r, 'R1', own[r]);
    }
    const flush = r => { const l = own[r]; own[r] = null; delete lsdb[r][r]; flushed[r] = now; flood(r, 'R1', { ...l, flush: true }); };

    /* The routing table: the lowest distance wins, whatever the metrics say. */
    function choose(r, spf, quiet) {
      const c = []; if (r === 'R3' && alive) c.push(s.origin === 'ext' ? { src: 'static', ad: 1, via: 'X', metric: 0 } : { src: 'connected', ad: 0, via: 'X', metric: 0 });
      const e = E[r]; if (e && e.best && e.succ !== 'local') c.push({ src: 'eigrp', ad: e.best.ext ? 170 : 90, via: e.succ, metric: metric(e.best.v), tag: e.best.tag });
      if (lsdb[r]) { const l = Object.values(lsdb[r]).filter(x => x.adv !== r).sort((a, b) => (a.adv < b.adv ? -1 : 1)); if (l.length) c.push({ src: 'ospf', ad: r === 'R1' ? 110 : OSPF_AD, via: r === 'R1' ? l[0].adv : 'R1', metric: 20, tag: l[0].tag, adv: l.map(x => x.adv) }); }
      const was = rib[r], best = c.sort((a, b) => a.ad - b.ad)[0] || null, lost = c[1];
      if (same(was, best)) { if (spf && BORDERS.includes(r) && lost) say(`${r} now has X from both protocols and stays with EIGRP, because ${best.ad} is lower than ${lost.ad}.`); return; } rib[r] = best; batch.changed.push(r);
      const N = { ospf: 'OSPF', eigrp: 'EIGRP' };
      if (!best) { if (!quiet) say(`${r} removes X from its routing table.`); }
      else if (!was || was.src !== best.src) say(!was || !BORDERS.includes(r) ? `${r} installs X through ${best.via}, distance ${best.ad}.` : lost ? `${r} now has X from both protocols. ${N[best.src]} has the lower distance, ${best.ad} against ${lost.ad}, so ${r} points to ${best.via}.` : `${r} falls back to the ${N[best.src]} copy, distance ${best.ad}, and points to ${best.via}.`);
      else if (was.via !== best.via) say(`${r} now points to ${best.via}.`);
      if (on[r]) at(W.rib, () => border(r));
    }
    /* Redistribution takes what is in the routing table, and only that. */
    function border(r) {
      const b = rib[r], e = E[r];
      if (b?.src === 'eigrp') { if (e.local) { e.local = null; decide(r); } if (toOspf(r, e.best)) { if (!own[r]) { if (now - flushed[r] >= W.again) say(`${r} redistributes X from EIGRP into OSPF${guarded(r) ? ' and writes tag 90 on it' : ''}.`); originate(r); } } else { if (own[r]) flush(r); say(`${r} sees tag 110 on X. It came from OSPF, so ${r} doesn’t send it back.`); } return; }
      if (own[r]) { say(`${r} has no EIGRP route for X in its table any more, so it withdraws its LSA.`); flush(r); }
      if (b?.src === 'ospf') { const l = lsdb[r][b.adv[0]]; if (toEigrp(r, l)) { if (!e.local) { e.local = { v: SEED[s.seed], ext: true, orig: r, tag: guarded(r) ? TAG.ospf : 0 }; say(`${r} redistributes the OSPF copy back into EIGRP with its configured metric, ${n0(metric(SEED[s.seed]))}.`); decide(r); } } else say(s.fix === 'prefix' ? `${r}’s prefix list allows only OSPF’s own subnets into EIGRP. X isn’t one of them, so it stops here.` : `${r} sees tag 90: X came from EIGRP. It refuses to send it back.`); }
      else if (e.local) { e.local = null; decide(r); }
    }

    /* EIGRP */
    const send = (from, to, type, info) => { const m = { kind: type, from, to, info, last: info || E[from].last }; E[from].told[to] = info; at(W.eigrp, () => { if (info || type !== 'update') batch.moves.push(m); hear(to, from, type, info); }); };
    const options = r => { const e = E[r]; return Object.entries(e.nb).filter(([, i]) => i && i.orig !== r).map(([n, i]) => ({ n, i, rd: metric(i.v), d: metric(over(i.v)) })).sort((a, b) => a.d - b.d); };
    function hear(r, from, type, info) {
      const e = E[r]; e.nb[from] = info;
      if (type === 'update' && info && e.local && r === 'R3') say(`${from} tells R3 that it has a way to X too, metric ${n0(metric(info.v))}. R3 keeps its own route and remembers the offer.`);
      if (type === 'query') { if (e.wait) { send(r, from, 'reply', null); return; } say(`${from} asks ${r} for another way to X.`, true); }
      if (e.wait) { if (type === 'reply') { e.wait = e.wait.filter(x => x !== from); say(info ? `${from} answers ${r}: I can reach X, metric ${n0(metric(info.v))}.` : `${from} answers ${r}: no route.`, !info); if (!e.wait.length) { e.wait = null; settle(r); } } return; }
      decide(r, type === 'query' ? from : null);
    }
    function decide(r, asker = null) {
      const e = E[r]; if (e.wait) return;
      if (e.local) { take(r, 'local', e.local, metric(e.local.v)); if (asker) send(r, asker, 'reply', e.local); return; }
      const best = options(r)[0];
      if (best && best.rd < e.fd) { take(r, best.n, { ...best.i, v: over(best.i.v) }, best.d, best.rd); if (asker) send(r, asker, 'reply', e.best); return; }
      if (!e.best && !best) { if (asker) send(r, asker, 'reply', null); return; }
      const ask = ENBRS[r].filter(n => n !== asker); e.owe = asker; e.succ = null; e.best = null; const had = rib[r]; choose(r, false, ask.length);
      if (!ask.length) { settle(r); return; }
      e.wait = ask; say(`${had && !rib[r] ? `${r} loses X. ` : ''}No other route on ${r} passes the feasibility condition, so it queries ${ask.join(' and ')}.`); ask.forEach(n => send(r, n, 'query', null));
    }
    function settle(r) {
      const e = E[r], best = options(r)[0], asker = e.owe; e.owe = null; e.fd = Infinity;
      if (e.local) { take(r, 'local', e.local, metric(e.local.v)); if (asker) send(r, asker, 'reply', e.local); return; }
      if (best) take(r, best.n, { ...best.i, v: over(best.i.v) }, best.d, best.rd); else { e.best = null; e.succ = null; choose(r); }
      if (asker) send(r, asker, 'reply', asker === e.succ ? null : e.best || null);
    }
    function take(r, succ, info, d, rd) {
      const e = E[r], old = e.succ, m0 = e.best && metric(e.best.v), fd0 = e.fd; e.fd = Math.min(e.fd, d); if (old === succ && same(e.best, info)) return;
      e.succ = succ; e.best = e.last = info;
      if (old && succ !== 'local' && old !== succ && m0 !== undefined) say(old === 'local' ? `${r} still has the offer from ${succ}. ${succ}’s metric, ${n0(rd)}, is below ${r}’s best so far, ${n0(fd0)}, so it passes as loop-free.` : `${r} compares metrics: ${n0(d)} through ${succ} beats ${n0(m0)} through ${old}. ${succ}’s own ${n0(rd)} is below ${r}’s best so far, ${n0(fd0)}, so it passes as loop-free.`);
      choose(r);
      /* A route goes to every neighbor except the one it points to. That one gets poison, if it had heard anything else. */
      ENBRS[r].forEach(n => { if (n === succ) { if (e.told[n]) send(r, n, 'update', null); } else if (!same(e.told[n], info)) send(r, n, 'update', info); });
    }

    /* Where a packet from H ends up, following the tables as they are now. */
    function trace() { const hops = ['H', 'B2'], seen = new Set(); let r = 'B2'; for (let ttl = TTL; ;) { if (--ttl === 0) return { hops, end: 'ttl', loop: [...new Set(hops.slice(1))] }; const b = rib[r]; if (!b) return { hops, end: 'none', at: r }; hops.push(b.via); if (b.via === 'X') return { hops, end: alive ? 'ok' : 'dead' }; seen.add(r); r = b.via; } }
    const reaches = r => { const seen = new Set(); while (rib[r]) { if (rib[r].via === 'X') return true; if (seen.has(r)) return false; seen.add(r); r = rib[r].via; } return false; };
    const open = kind => (batch = { kind, t: now, moves: [], notes: [], changed: [] });
    const close = () => { if (!batch.hard) { carried.push(...batch.moves); return; } const moves = [...carried, ...batch.moves]; carried = []; steps.push({ ...batch, moves, state: snap(), way: trace(), good: Object.fromEntries(RS.map(r => [r, reaches(r)])) }); };
    const settleAll = (limit = 1e9) => { while (q.length) { q.sort((a, b) => a.t - b.t || a.n - b.n); if (q[0].t > limit) return; const e = q.shift(); now = e.t; open('event'); e.fn(); close(); if (steps.length > 400) throw new Error('no end'); } };
    const act = (t, kind, fn) => { settleAll(t); now = Math.max(now, t); open(kind); fn(); close(); settleAll(t + 9000); };
    const list = a => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a.at(-1) : a[0]);
    const probe = () => {
      open('probe'); const w = trace(), via = w.hops.slice(1).filter(x => x !== 'X'), left = RS.filter(r => rib[r]);
      say(w.end === 'ok' ? (via.length > 3 ? `H sends a packet to X. It arrives, but it passes ${list(via)}: ${via.length} routers where 3 would do.` : `H sends a packet to X. It passes ${list(via)} and arrives.`)
        : w.end === 'none' ? `H sends a packet to X. ${w.at} has no route and drops it at once. For a dead prefix, that is the right answer.`
          : alive ? `H sends a packet to X. ${list(w.loop)} hand it around in a circle, because each points to the next. Router number ${TTL}, ${via.at(-1)}, lowers the TTL to zero and drops it. X is alive all the time.`
            : `X no longer exists, and ${left.length === 5 ? 'all five routers' : list(left)} still have a route to it. H’s packet circles until its TTL runs out. No timer will clean this up, because each router still hears about X from the next one.`);
      close();
    };

    /* EIGRP is up and quiet before the story starts. */
    open('start'); const info = { v: ORIGIN[s.origin], ext: s.origin === 'ext', orig: s.origin === 'ext' ? 'R3' : null, tag: 0 }; E.R3.local = info; E.R3.succ = 'local'; E.R3.best = E.R3.last = info; E.R3.fd = metric(info.v); choose('R3'); send('R3', 'R2', 'update', info); E.R3.told.R2 = info; settleAll(); steps.length = 0;
    now = 1000; open('start'); say(s.origin === 'ext' ? 'R3 has a static route to X and redistributes it into EIGRP. Both borders learn it as an external route, distance 170. Neither one redistributes yet.' : 'X is a subnet on R3 that runs EIGRP. Both borders learn it as an internal route, distance 90. Neither one redistributes yet.'); close(); probe();
    act(20000, 'B1', () => { say(`B1 gets redistribution in both directions${HOW[s.fix]}.`); on.B1 = true; border('B1'); });
    act(40000, 'B2', () => { say(s.fix === 'half' ? 'B2 gets redistribution too, but nobody copies the tag rules.' : 'B2 gets the same commands, as a second way across.'); on.B2 = true; border('B2'); }); probe();
    const mid = { way: trace(), rib: JSON.parse(JSON.stringify(rib)) };
    act(60000, 'dead', () => { alive = false; say('X goes down, and R3’s own route to it is gone.'); E.R3.local = null; choose('R3', false, true); decide('R3'); });
    const quiet = !q.length;
    if (carried.length) { open('event'); say('The last answers say no route, and the search ends.'); close(); } probe();
    const ghosts = RS.filter(r => rib[r]);
    return { o: s, steps, mid, ghosts, quiet, end: { way: trace(), rib } };
  }
  const api = { X, RS, BORDERS, FIXES, SEED, TAG, TTL, WAIT, metric, n0, run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Routecontrol = api;
})(typeof self !== 'undefined' ? self : this);
