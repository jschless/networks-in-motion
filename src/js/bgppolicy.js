/* BGP policy. No drawing code.
   Net is a small BGP: import policy, best path, export policy, one message at a time.
   leak() is a customer between two providers. tag() is a community on its way through a provider. origin() is RPKI origin validation. */
(function (root) {
  const pfx = s => { const [a, n] = s.split('/'); return { a: a.split('.').reduce((x, y) => x * 256 + +y, 0), n: +n }; };
  const covers = (big, small) => { const b = pfx(big), s = pfx(small.includes('/') ? small : small + '/32'); return s.n >= b.n && Math.floor(s.a / 2 ** (32 - b.n)) === Math.floor(b.a / 2 ** (32 - b.n)); };
  const len = p => pfx(p).n;

  /* routers: { id: as }. sessions: [[a, b]]. inn(at, from, route) returns { ok, why, ...changes }. out(at, to, route) returns { ok, why, ...changes }.
     Best path, shortened to what these figures need: own route, local preference, AS path length, eBGP before iBGP, oldest. */
  function Net({ routers, sessions, inn, out }) {
    const ids = Object.keys(routers), own = {}, got = {}, sent = {}, peers = Object.fromEntries(ids.map(r => [r, []])), q = [], log = []; let n = 0;
    ids.forEach(r => { own[r] = {}; got[r] = {}; sent[r] = {}; });
    const ibgp = (a, b) => routers[a] === routers[b];
    const cands = (r, p) => [own[r][p], ...peers[r].map(x => got[r][x]?.[p])].filter(Boolean);
    const better = (a, b) => (!b.from) - (!a.from) || b.lp - a.lp || a.path.length - b.path.length || a.ibgp - b.ibgp || a.seq - b.seq;
    const best = (r, p) => cands(r, p).sort(better)[0] || null;
    const prefixes = () => [...new Set(ids.flatMap(r => [...Object.keys(own[r]), ...Object.values(got[r]).flatMap(Object.keys)]))];
    const offer = (r, to, p) => {
      const b = best(r, p); if (!b || b.from === to || (b.ibgp && ibgp(r, to))) return null;
      const edge = !ibgp(r, to);
      /* A community that a router puts on its own route is set on the way out, so it binds the receiver, not the sender. */
      if (b.from && (b.comm.includes('no-advertise') || (edge && b.comm.includes('no-export')))) return null;
      const v = out(r, to, b); if (!v.ok) return null;
      return { prefix: p, path: edge ? [...Array(1 + (v.prepend || 0)).fill(routers[r]), ...b.path] : b.path, comm: v.comm || b.comm, lp: edge ? null : b.lp, nh: edge ? r : b.nh };
    };
    const tell = (r, to, p) => {
      const now = offer(r, to, p), was = sent[r][to]?.[p], key = JSON.stringify(now); if (key === (was ?? 'null')) return;
      (sent[r][to] ||= {})[p] = key; q.push({ from: r, to, prefix: p, route: now });
    };
    const spread = (r, p) => peers[r].forEach(x => tell(r, x, p));
    const view = () => Object.fromEntries(ids.map(r => [r, Object.fromEntries(prefixes().filter(p => best(r, p)).map(p => [p, { ...best(r, p), all: cands(r, p).sort(better) }]))]));
    const net = {
      log, best, view, peers,
      originate(r, p, comm = []) { own[r][p] = { prefix: p, path: [], comm, lp: 100, nh: r, from: null, ibgp: false, seq: n++ }; spread(r, p); },
      up(a, b) { peers[a].push(b); peers[b].push(a); [a, b].forEach((r, i) => prefixes().sort((x, y) => !!own[r][y] - !!own[r][x]).forEach(p => tell(r, [b, a][i], p))); },
      down(a, b) { [[a, b], [b, a]].forEach(([r, x]) => { peers[r] = peers[r].filter(y => y !== x); const lost = Object.keys(got[r][x] || {}); delete got[r][x]; delete sent[r][x]; lost.forEach(p => spread(r, p)); }); for (let i = q.length; i--;) if ([a, b].includes(q[i].from) && [a, b].includes(q[i].to)) q.splice(i, 1); },
      /* What “clear … soft out” does: send it again, changed or not. */
      resend(r, to, p) { delete sent[r][to][p]; tell(r, to, p); },
      /* Delivers one message and says what became of it. */
      step() {
        const m = q.shift(); if (!m) return null; const { from, to, prefix, route } = m, table = (got[to][from] ||= {}), was = JSON.stringify(best(to, prefix)); let verdict;
        if (!route) { delete table[prefix]; verdict = { ok: true, why: 'withdrawn' }; }
        else if (!ibgp(from, to) && route.path.includes(routers[to])) { delete table[prefix]; verdict = { ok: false, why: 'loop' }; }
        else { verdict = inn(to, from, route); if (verdict.ok) { const old = table[prefix]; table[prefix] = { ...route, lp: verdict.lp ?? route.lp ?? 100, comm: verdict.comm || route.comm, nh: verdict.nh || route.nh, from, ibgp: ibgp(from, to), seq: old ? old.seq : n++ }; } else delete table[prefix]; }
        const changed = JSON.stringify(best(to, prefix)) !== was; if (changed) spread(to, prefix);
        const e = { ...m, verdict, changed, view: view() }; log.push(e); return e;
      },
      settle(limit = 500) { const at = log.length; while (net.step()) if (log.length > limit) throw new Error('never settles'); return log.slice(at); } };
    sessions.forEach(([a, b]) => net.up(a, b)); return net;
  }
  /* Longest match first, then hop by hop. end: 'there', 'dropped', 'none' or 'loop'. */
  function trace(view, start, ip) {
    const hops = [start]; let r = start;
    for (;;) {
      const p = Object.keys(view[r]).filter(x => covers(x, ip)).sort((a, b) => len(b) - len(a))[0], b = p && view[r][p];
      if (!b) return { hops, end: 'none' }; if (b.nh === 'discard') return { hops, end: 'dropped' }; if (!b.from) return { hops, end: 'there' };
      if (hops.includes(b.from)) return { hops: [...hops, b.from], end: 'loop' }; hops.push(r = b.from);
    }
  }

  /* ---- 1. A customer of two providers. P1 is the new one. ---- */
  const L = { AS: { A: 64501, B: 64502, C: 64500, P1: 64510, P2: 64511 }, NET: { A: '198.51.100.0/24', B: '203.0.113.0/24', C: '192.0.2.0/24' }, ALL: 1000000, FEW: 3, LIMIT: 100, DEMAND: 4, LINE: 1, LP: { customer: 200, peer: 100, provider: 100 } };
  const REL = { A: { P1: 'provider' }, B: { P2: 'provider' }, C: { P1: 'provider', P2: 'provider' }, P1: { A: 'customer', C: 'customer', P2: 'peer' }, P2: { B: 'customer', C: 'customer', P1: 'peer' } };
  /* The rule every figure and test leans on: own and customer routes go to everyone, all others only to customers. */
  const mayTell = (learnedFrom, tellTo) => learnedFrom === null || learnedFrom === 'customer' || tellTo === 'customer';
  /* o = { out: 'none' | 'hole' | 'list', inn: 'none' | 'list' | 'max' | 'rpki' }. A hole lets a few routes out. */
  function leak(o) {
    const open = o.out !== 'list', count = { none: L.ALL, hole: L.FEW, list: 0 }[o.out];
    const net = Net({ routers: L.AS, sessions: [['A', 'P1'], ['P1', 'P2'], ['P2', 'B'], ['C', 'P2']],
      inn: (at, from, r) => (at === 'P1' && from === 'C' && o.inn === 'list' && r.prefix !== L.NET.C ? { ok: false, why: 'list' } : { ok: true, why: at === 'P1' && from === 'C' && o.inn === 'rpki' ? 'valid' : 'accepted', lp: L.LP[REL[at][from]] }),
      out: (at, to, r) => ({ ok: (at === 'C' && to === 'P1' && open) || mayTell(r.from && REL[at][r.from], REL[at][to]) }) });
    ['A', 'B', 'C'].forEach(r => net.originate(r, L.NET[r])); net.settle();
    const steps = [], add = (kind, x = {}) => { const view = x.view || net.view(); steps.push({ kind, session: 'up', offered: 0, ...x, view, way: trace(view, 'A', '203.0.113.10'), back: trace(view, 'B', '198.51.100.10') }); };
    add('before', { session: 'down' }); net.up('P1', 'C');
    const log = []; for (let e; (e = net.step());) { log.push(e); if (o.inn === 'max' && e.from === 'C' && e.to === 'P1' && count + 1 > L.LIMIT && e.prefix === L.NET.B) { net.down('P1', 'C'); e.tripped = true; e.view = net.view(); e.verdict = { ok: false, why: 'limit' }; } }
    const pick = (from, to, p) => log.find(e => e.from === from && e.to === to && e.prefix === p && e.route);
    add('table', { m: pick('P1', 'C', L.NET.B), view: pick('P1', 'C', L.NET.B).view }); const mine = pick('C', 'P1', L.NET.C); add('own', { m: mine, offered: 1, view: mine.view });
    const bad = pick('C', 'P1', L.NET.B), base = { offered: 1 + count };
    if (!bad) { add('held', { offered: 1 }); add('traffic', { offered: 1 }); }
    else if (bad.tripped) { add('leaked', { ...base, m: bad, view: mine.view }); add('trip', { ...base, session: 'idle' }); add('traffic', { ...base, session: 'idle' }); }
    else if (!bad.verdict.ok) { add('refused', { ...base, m: bad }); add('traffic', base); }
    else { add('leaked', { ...base, m: bad, view: mine.view }); add('choose', { ...base, view: bad.view }); const a = pick('P1', 'A', L.NET.B), p = log.find(e => e.from === 'P1' && e.to === 'P2' && e.prefix === L.NET.B); add('spread', { ...base, m: a, view: a.view }); add('loop', { ...base, m: p, view: p.view }); add('traffic', base); }
    const end = steps[steps.length - 1]; const via = end.way.hops.includes('C');
    return { o, steps, log, count, via, lost: via ? 1 - L.LINE / L.DEMAND : 0, session: end.session, net };
  }

  /* ---- 2. What a community does on its way through a provider with two routers. ---- */
  const G = { AS: { PE1: 64510, PE2: 64510, T: 64511, C: 64500 }, NET: '192.0.2.0/24', HALF: '192.0.2.0/25', HOST: '192.0.2.10/32', LOW: '64510:80', MAX: 25, PREPEND: 3 };
  const TREL = { PE1: { C: 'customer' }, PE2: { T: 'peer' }, T: { C: 'customer', PE2: 'peer' }, C: { PE1: 'provider', T: 'provider' } };
  /* o = { ask: 'low' | 'prepend' | 'half' | 'hole', send: 'all' | 'noC' | 'noIn' } */
  function tag(o) {
    let extra = 0;
    const net = Net({ routers: G.AS, sessions: [['PE1', 'PE2'], ['PE2', 'T'], ['T', 'C'], ['PE1', 'C']],
      inn: (at, from, r) => {
        if (G.AS[at] === G.AS[from]) return { ok: true, why: 'accepted' };
        const c = r.comm;
        if (at === 'PE1' && c.includes('blackhole') && covers(G.NET, r.prefix)) return { ok: true, why: 'hole', lp: 200, nh: 'discard', comm: [...new Set([...c, 'no-export'])] };
        if (len(r.prefix) > G.MAX) return { ok: false, why: 'long' };
        return at === 'PE1' && c.includes(G.LOW) ? { ok: true, why: 'low', lp: 80 } : { ok: true, why: 'accepted', lp: TREL[at][from] === 'customer' ? 200 : 100 };
      },
      out: (at, to, r) => {
        const inside = G.AS[at] === G.AS[to], mute = (o.send === 'noC' && at === 'C') || (o.send === 'noIn' && inside);
        /* PE2 tells T about the customer’s own block, at most a /25, wherever it learned it. T and C follow the usual rule. */
        let ok = inside || (at === 'PE2' ? r.path[r.path.length - 1] === G.AS.C && r.from === 'PE1' && len(r.prefix) <= G.MAX : mayTell(r.from && TREL[at][r.from], TREL[at][to]));
        if (at === 'C' && to === 'T' && r.prefix !== G.NET) ok = false;
        const mine = at === 'C' && to === 'PE1' ? r.comm : at === 'C' ? [] : r.comm;
        return { ok, comm: mute ? [] : mine, prepend: at === 'C' && to === 'PE1' ? extra : 0 };
      } });
    net.originate('C', G.NET, o.ask === 'half' ? [G.LOW] : []); net.settle();
    const flows = { low: [['H', 'PE2', '192.0.2.10']], prepend: [['H', 'PE2', '192.0.2.10']], half: [['H', 'PE2', '192.0.2.10'], ['G', 'T', '192.0.2.10']], hole: [['H', 'PE2', '192.0.2.10'], ['H', 'PE2', '192.0.2.20']] }[o.ask];
    const prefix = { low: G.NET, prepend: G.NET, half: G.HALF, hole: G.HOST }[o.ask], steps = [];
    const add = (kind, m) => { const view = m ? m.view : net.view(); steps.push({ kind, m, view, ways: flows.map(([h, r, ip]) => { const w = trace(view, r, ip); return { src: h, ip, hops: [h, ...w.hops, ...(w.end === 'there' ? ['S'] : [])], end: w.end }; }) }); };
    add('before');
    if (o.ask === 'prepend') { extra = G.PREPEND; net.resend('C', 'PE1', G.NET); }
    else { net.originate('C', prefix, { low: [G.LOW], half: ['no-export'], hole: ['blackhole'] }[o.ask]); if (o.ask === 'low' && o.send === 'noC') net.resend('C', 'PE1', G.NET); }
    /* A message that nothing depends on isn’t shown: C hears its own routes back, and refuses them. */
    const log = net.settle().filter(e => e.prefix === prefix); log.filter(e => e.to !== 'C').forEach(e => add('message', e));
    add('after'); return { o, steps, log, prefix, flows, net };
  }

  /* ---- 3. RFC 6811: is this AS allowed to be the origin of this prefix? ---- */
  function validity(roas, prefix, origin) { const c = roas.filter(r => covers(r.prefix, prefix)); return !c.length ? 'not found' : c.some(r => r.as === origin && len(prefix) <= r.max) ? 'valid' : 'invalid'; }
  const O = { AS: { R1: 64510, N1: 64511, N2: 64508, C: 64500, Z: 64509 }, NET: '192.0.2.0/24', HALF: '192.0.2.0/25', IP: '192.0.2.10' };
  const OURS = { id: 'ours', prefix: O.NET, path: [64511, 64500], from: 'N1' };
  const TRIALS = [{ ...OURS, name: 'C’s /24', short: 'C /24' }, { id: 'same', prefix: O.NET, path: [64508, 64509], from: 'N2', name: 'The same /24 from another AS', short: 'other /24' }, { id: 'more', prefix: O.HALF, path: [64508, 64509], from: 'N2', name: 'A /25 from another AS', short: 'other /25' },
    { id: 'half', prefix: O.HALF, path: [64511, 64500], from: 'N1', name: 'C’s own /25', short: 'C /25' }, { id: 'forged', prefix: O.HALF, path: [64508, 64509, 64500], from: 'N2', name: 'A /25 that names C as its origin', short: 'named C' }];
  /* o = { roa: 'none' | '24' | '25', act: 'none' | 'low' | 'drop' }. Each trial stands alone beside C’s real /24. */
  function origin(o) {
    const roas = o.roa === 'none' ? [] : [{ prefix: O.NET, max: +o.roa, as: O.AS.C }];
    const judge = r => { const state = validity(roas, r.prefix, r.path[r.path.length - 1]), bad = state === 'invalid'; return { ...r, state, lp: bad && o.act === 'low' ? 50 : 100, dropped: bad && o.act === 'drop' }; };
    return { o, roas, trials: TRIALS.map(t => {
      const rows = [judge(OURS), ...(t.id === 'ours' ? [] : [judge(t)])], live = rows.filter(r => !r.dropped && covers(r.prefix, O.IP));
      const used = [...live].sort((a, b) => len(b.prefix) - len(a.prefix) || b.lp - a.lp || a.path.length - b.path.length || rows.indexOf(a) - rows.indexOf(b))[0], tie = rows.length === 2 && live.length === 2 && rows[0].prefix === rows[1].prefix && rows[0].lp === rows[1].lp && rows[0].path.length === rows[1].path.length;
      return { t, rows, me: rows[rows.length - 1], used, tie, right: used.path[used.path.length - 1] === O.AS.C && used.from === 'N1' };
    }) };
  }

  const api = { Net, trace, covers, len, mayTell, L, REL, leak, G, TREL, tag, O, OURS, TRIALS, validity, origin };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Bgppolicy = api;
})(typeof self !== 'undefined' ? self : this);
