/* Spanning tree after the election: failover under RSTP and 802.1D, and the port protections. No drawing code.
   A vector is [root priority, root MAC, cost, bridge priority, bridge MAC, port]. The lower one is better.
   RSTP follows IEEE 802.1D-2004 clause 17. The classic timers follow IEEE 802.1D-1998 clause 8. */
(function (root) {
  const HELLO = 2, MAXAGE = 20, DELAY = 15, VLAN = 1;
  const cmp = (x, y) => { for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; };
  const link = (a, b, cost = 4) => ({ id: a + '-' + b, a, b, cost });
  const MACS = { S1: '02:00:00:00:00:0c', S2: '02:00:00:00:00:0b', S3: '02:00:00:00:00:01', S4: '02:00:00:00:00:0d', X: '02:00:00:00:00:99' };
  const SW = ['S1', 'S2', 'S3', 'S4'], LINKS = [link('S1', 'S2'), link('S1', 'S3'), link('S1', 'S4'), link('S2', 'S3'), link('S2', 'S4')];
  const PRI = { S1: 4096, S2: 8192, S3: 32768, S4: 32768 };
  const ends = (links, s) => links.filter(l => l.a === s || l.b === s).map(l => ({ to: l.a === s ? l.b : l.a, cost: l.cost, id: l.id }));
  const portNo = (links, s, to) => ends(links, s).findIndex(n => n.to === to) + 1;

  /* The tree that any correct election ends with. `num` numbers the ports, so that a cut doesn't renumber them. */
  function settle(ids, links, bid, num) {
    const best = ids.reduce((a, b) => (cmp(bid[a], bid[b]) < 0 ? a : b)), at = Object.fromEntries(ids.map(s => [s, { cost: s === best ? 0 : Infinity, rp: null, age: 0 }]));
    for (let i = 0; i < ids.length; i++) for (const s of ids) {
      if (s === best) continue;
      let key = null;
      for (const n of ends(links, s)) { const o = at[n.to]; if (o.cost === Infinity) continue; const k = [o.cost + n.cost, ...bid[n.to], num(n.to, s), num(s, n.to)]; if (!key || cmp(k, key) < 0) { key = k; at[s] = { cost: k[0], rp: n.to, age: o.age + 1 }; } }
    }
    const vec = (s, to) => [...bid[best], at[s].cost, ...bid[s], num(s, to)], nodes = {};
    for (const s of ids) { nodes[s] = { root: best, cost: at[s].cost, rp: at[s].rp, age: at[s].age, ports: {} };
      for (const n of ends(links, s)) { const mine = cmp(vec(s, n.to), vec(n.to, s)) < 0; nodes[s].ports[n.to] = { role: at[s].rp === n.to ? 'root' : mine ? 'designated' : 'alternate', info: mine ? null : vec(n.to, s) }; } }
    return { root: best, nodes, vec };
  }

  /* One event on one link, played out by four switches. mode: 'rstp' or 'stp'. */
  function run(mode, event, id, pri = PRI) {
    const bid = Object.fromEntries(SW.map(s => [s, [pri[s] + VLAN, MACS[s]]])), who = m => SW.find(s => MACS[s] === m), num = (s, to) => portNo(LINKS, s, to), cost = (s, to) => LINKS.find(l => (l.a === s && l.b === to) || (l.b === s && l.a === to)).cost;
    const [a, b] = id.split('-'), before = settle(SW, event === 'restore' ? LINKS.filter(l => l.id !== id) : LINKS, bid, num), rapid = mode === 'rstp', off = rapid ? 'discarding' : 'blocking';
    const N = {}, steps = [];
    for (const s of SW) { const v = before.nodes[s]; N[s] = { rootBid: bid[before.root], cost: v.cost, rp: v.rp, age: v.age, aging: 300, tcDet: false, tcUntil: -1, tcFlag: false, ports: {} };
      for (const { to } of ends(LINKS, s)) { const p = v.ports[to]; N[s].ports[to] = p ? { up: true, role: p.role, state: p.role === 'alternate' ? off : 'forwarding', info: p.info, infoAge: p.info ? before.nodes[to].age : 0, expire: p.info ? MAXAGE - before.nodes[to].age : null, fwdAt: null, agreed: p.role === 'designated' } : { up: false, role: 'disabled', state: 'down', info: null }; } }
    const vec = (s, to) => [...N[s].rootBid, N[s].cost, ...bid[s], num(s, to)];
    const snap = () => Object.fromEntries(SW.map(s => [s, { root: who(N[s].rootBid[1]), cost: N[s].cost, rp: N[s].rp, aging: N[s].aging, ports: Object.fromEntries(Object.entries(N[s].ports).map(([t, p]) => [t, { role: p.role, state: p.state }])) }]));
    const bpdu = (s, to, f = {}) => { const p = N[s].ports[to]; return { from: s, to, type: rapid ? 'rst' : 'config', vec: vec(s, to), role: p.role, age: N[s].age, learning: p.state === 'learning' || p.state === 'forwarding', forwarding: p.state === 'forwarding', ...f }; };
    const open = (s, t) => N[s].ports[t]?.state === 'forwarding' && N[t].ports[s]?.state === 'forwarding';
    const path = () => { const from = { S3: null }, q = ['S3']; while (q.length) { const s = q.shift(); for (const t in N[s].ports) if (open(s, t) && !(t in from)) { from[t] = s; q.push(t); } } if (!('S2' in from)) return null; const p = ['S2']; while (from[p[0]]) p.unshift(from[p[0]]); return p; };
    const add = (t, facts, msgs) => steps.push({ t, facts, msgs, nodes: snap(), path: path() });
    let facts = [];
    const say = (sw, kind, x = {}) => facts.push({ sw, kind, ...x });

    /* Choose the root port and every role from what the ports have heard. */
    function select(s) {
      const n = N[s], old = { rp: n.rp, root: n.rootBid[1], cost: n.cost }, was = Object.fromEntries(Object.keys(n.ports).map(t => [t, { role: n.ports[t].role, vec: vec(s, t) }]));
      let key = [...bid[s], 0, ...bid[s], 0, 0], pick = { rootBid: bid[s], cost: 0, rp: null, age: 0 };
      for (const t in n.ports) { const p = n.ports[t]; if (!p.up || !p.info || p.info[4] === bid[s][1]) continue;
        const k = [p.info[0], p.info[1], p.info[2] + cost(s, t), ...p.info.slice(3), num(s, t)]; if (cmp(k, key) < 0) { key = k; pick = { rootBid: p.info.slice(0, 2), cost: k[2], rp: t, age: p.infoAge + 1 }; } }
      Object.assign(n, pick);
      for (const t in n.ports) { const p = n.ports[t]; if (!p.up) continue;
        p.role = t === n.rp ? 'root' : p.info && cmp(p.info, vec(s, t)) < 0 ? 'alternate' : 'designated';
        if (p.role === 'designated') { p.info = null; p.expire = null; } }
      if (n.rootBid[1] !== old.root) say(s, n.rp ? 'root' : 'claims', { root: who(n.rootBid[1]), was: who(old.root) });
      return { old, was };
    }

    /* ---- RSTP. One round of messages is one step. ---- */
    function rstp(s, inbox) {
      const n = N[s], reply = new Set(), agree = new Set(); let tcIn = [];
      for (const m of inbox) { const p = n.ports[m.from];
        if (m.agreement && p.role === 'designated') p.agreed = true;
        if (m.role === 'designated') {
          const same = p.info && cmp(p.info.slice(3), m.vec.slice(3)) === 0, better = cmp(m.vec, p.info || vec(s, m.from)) < 0;
          if (same || better) { if (same && !better && cmp(m.vec, p.info)) say(s, 'accepts', { from: m.from }); p.info = m.vec; p.infoAge = m.age; } else if (p.role === 'designated') reply.add(m.from);
          if (m.proposal) p.proposed = true; }
        if (m.tc) tcIn.push(m.from); }
      const { old, was } = select(s), fresh = [];
      for (const t in n.ports) { const p = n.ports[t]; if (!p.up) continue;
        const moved = was[t].role !== p.role;
        if (p.role === 'alternate') { if (p.state !== 'discarding') say(s, 'blocks', { to: t }); p.state = 'discarding'; p.agreed = false; }
        if (p.role === 'designated') { if (moved || cmp(vec(s, t), was[t].vec) > 0) p.agreed = false;
          if (t === old.rp && p.state === 'forwarding') { p.state = 'discarding'; say(s, 'sync', { to: t }); } } }
      const rp = n.rp && n.ports[n.rp];
      if (rp?.proposed) for (const t in n.ports) { const p = n.ports[t]; if (p.role === 'designated' && p.state === 'forwarding' && !p.agreed) { p.state = 'discarding'; say(s, 'sync', { to: t }); } }
      for (const t in n.ports) { const p = n.ports[t]; if (p.up && p.proposed) { if (p.role === 'root' || p.role === 'alternate') { agree.add(t); say(s, 'agrees', { to: t, role: p.role }); } p.proposed = false; } }
      if (rp && rp.state !== 'forwarding') { rp.state = 'forwarding'; fresh.push(n.rp); say(s, was[n.rp].role === 'alternate' ? 'alt-root' : 'new-root', { to: n.rp }); }
      for (const t in n.ports) { const p = n.ports[t]; if (p.role === 'designated' && p.agreed && p.state !== 'forwarding') { p.state = 'forwarding'; fresh.push(t); say(s, 'agreed', { to: t }); } }
      const on = t => ['root', 'designated'].includes(n.ports[t].role) && n.ports[t].state === 'forwarding', tc = new Set();
      tcIn = tcIn.filter(on);
      if (fresh.length) { say(s, 'tc', { via: fresh }); Object.keys(n.ports).filter(on).forEach(t => tc.add(t)); }
      else if (tcIn.length) { say(s, 'flush', { from: tcIn }); tcIn.forEach(f => Object.keys(n.ports).filter(t => t !== f && on(t)).forEach(t => tc.add(t))); }
      const out = [];
      for (const t in n.ports) { const p = n.ports[t]; if (!p.up) continue;
        const f = { ...(tc.has(t) && { tc: true }), ...(agree.has(t) && { agreement: true }) }, v = vec(s, t);
        if (p.role !== 'designated') { p.asked = null; if (f.tc || f.agreement) out.push(bpdu(s, t, f)); continue; }
        const ask = p.state === 'discarding' && !p.agreed, news = was[t].role !== 'designated' || cmp(v, was[t].vec) !== 0;
        if (ask) f.proposal = true;
        if (f.tc || news || (reply.has(t) && !ask) || (ask && p.asked !== v.join())) { p.asked = ask ? v.join() : null; out.push(bpdu(s, t, f)); } }
      return out;
    }

    /* ---- 802.1D. Time is in seconds, and the last hello went out just before zero. ---- */
    const begin = (s, to, t) => { const p = N[s].ports[to]; if (p.state === 'blocking') { p.state = 'listening'; p.fwdAt = t + DELAY; say(s, 'listening', { to, role: p.role }); } };
    function detect(s, t, out) { const n = N[s];
      if (n.rp === null) { if (n.aging === 300) say(s, 'root-tc'); n.tcUntil = t + MAXAGE + DELAY; n.tcFlag = true; n.aging = DELAY; }
      else if (!n.tcDet) { n.tcDet = true; say(s, 'tcn', { to: n.rp }); out.push({ from: s, to: n.rp, type: 'tcn', vec: vec(s, n.rp), age: 0 }); } }
    function classic(s, t, out) {
      const { old, was } = select(s), n = N[s]; let lost = false;
      for (const to in n.ports) { const p = n.ports[to]; if (!p.up) continue;
        if (p.role === 'alternate') { if (p.state !== 'blocking') { lost ||= p.state === 'forwarding' || p.state === 'learning'; p.state = 'blocking'; p.fwdAt = null; say(s, 'blocks', { to }); } }
        else begin(s, to, t); }
      if (old.rp !== null && n.rp === null) n.tcDet = false;
      if (old.rp === null && n.rp !== null) { n.tcUntil = -1; if (n.tcFlag) lost = true; n.tcFlag = false; }
      if (lost) detect(s, t, out);
      return was;
    }
    const configs = (s, only) => Object.keys(N[s].ports).filter(t => N[s].ports[t].up && N[s].ports[t].role === 'designated' && (!only || only.has(t))).map(t => { const m = bpdu(s, t, { tc: N[s].tcFlag }); if (N[s].ports[t].tca) { m.tca = true; N[s].ports[t].tca = false; } return m; });
    function hear(s, inbox, t) {
      const n = N[s], out = [], reply = new Set(); let relay = false;
      for (const m of inbox) { const p = n.ports[m.from];
        if (m.type === 'tcn') { if (p.role === 'designated') { p.tca = true; reply.add(m.from); say(s, 'acks', { from: m.from }); detect(s, t, out); } continue; }
        if (cmp(m.vec, p.info || vec(s, m.from)) <= 0) { p.info = m.vec; p.infoAge = m.age; p.expire = t + MAXAGE - m.age; const r = n.rootBid[1]; classic(s, t, out);
          if (m.from === n.rp) { relay = true; if (m.tca) n.tcDet = false; n.tcFlag = !!m.tc; const g = m.tc ? DELAY : 300; if (g < n.aging) say(s, 'ages'); n.aging = g; } }
        else if (p.role === 'designated') reply.add(m.from);
        else if (p.role === 'alternate') say(s, 'ignores', { from: m.from }); }
      if (relay) out.push(...configs(s)); else if (reply.size) out.push(...configs(s, reply));
      return out;
    }

    /* A normal moment first. */
    const hellos = () => SW.flatMap(s => Object.keys(N[s].ports).filter(t => N[s].ports[t].role === 'designated').map(t => bpdu(s, t)));
    add(null, [{ kind: 'normal' }], hellos());
    const up = event === 'restore', flip = [[a, b], [b, a]], usedCut = before && (() => { const p = steps[0].path; return !up && p && p.some((x, i) => i && [p[i - 1] + '-' + x, x + '-' + p[i - 1]].includes(id)); })();
    const wasFwd = {}; for (const [s, t] of flip) { const p = N[s].ports[t]; wasFwd[s] = p.state === 'forwarding'; Object.assign(p, up ? { up: true, role: 'designated', state: off, info: null, agreed: false, expire: null } : { up: false, role: 'disabled', state: 'down', info: null, agreed: false, expire: null, fwdAt: null }); }
    const outage = []; let dark = null;
    const watch = t => { const ok = !!path(); if (!ok && dark === null) dark = t; if (ok && dark !== null) { outage.push([dark, t]); dark = null; } };
    say(null, up ? 'up' : 'down', { a, b });
    if (rapid) {
      let msgs = flip.flatMap(([s]) => rstp(s, [])), i = 0; add(0, facts, msgs); watch(0);
      while (msgs.length && i++ < 40) { facts = []; const box = msgs; msgs = SW.flatMap(s => { const mine = box.filter(m => m.to === s && N[s].ports[m.from].up); return mine.length ? rstp(s, mine) : []; }); add(i, facts, msgs); watch(i); }
    } else {
      let msgs = [];
      for (const [s, t] of flip) { classic(s, 0, msgs); if (wasFwd[s]) detect(s, 0, msgs); }
      const rounds = t => { let quiet = null; for (let r = 0; ; r++) { const loud = facts.some(f => !['ignores', 'ages'].includes(f.kind)) || msgs.some(m => m.type === 'tcn' || m.tca) || (msgs.length && facts.some(f => f.kind === 'ages'));
        /* A hello that is about to change something is worth seeing. */
        if (loud && quiet && facts.some(f => ['root', 'blocks', 'listening'].includes(f.kind))) steps.push(quiet);
        quiet = !loud && msgs.length ? { t, facts: [{ kind: 'hello' }], msgs, nodes: snap(), path: path() } : null;
        if (loud) add(t, facts, msgs); watch(t); facts = []; if (!msgs.length || r > 30) break; const box = msgs; msgs = SW.flatMap(s => { const mine = box.filter(m => m.to === s && N[s].ports[m.from].up); return mine.length ? hear(s, mine, t) : []; }); } };
      const claim = t => SW.filter(s => N[s].rp === null).flatMap(s => configs(s));
      if (facts.some(f => f.kind === 'claims')) msgs.push(...claim(0).filter(m => m.from === facts.find(f => f.kind === 'claims').sw));
      rounds(0);
      for (let t = 0.5; t <= 75; t += 0.5) { msgs = []; facts = [];
        for (const s of SW) { const gone = Object.keys(N[s].ports).filter(p => N[s].ports[p].expire !== null && N[s].ports[p].expire !== undefined && t >= N[s].ports[p].expire);
          for (const p of gone) { N[s].ports[p].info = null; N[s].ports[p].expire = null; say(s, 'expired', { to: p }); } if (gone.length) classic(s, t, msgs);
          for (const p in N[s].ports) { const q = N[s].ports[p]; if (q.up && q.fwdAt !== null && q.fwdAt !== undefined && t >= q.fwdAt) { if (q.state === 'listening') { q.state = 'learning'; q.fwdAt = t + DELAY; say(s, 'learning', { to: p }); } else { q.state = 'forwarding'; q.fwdAt = null; say(s, 'forwards', { to: p }); detect(s, t, msgs); } } }
          if (N[s].rp === null && N[s].tcFlag && t >= N[s].tcUntil) { N[s].tcFlag = false; N[s].aging = 300; } }
        if (t % HELLO === 0) msgs.push(...claim(t));
        rounds(t); }
    }
    steps.push({ ...steps[steps.length - 1], facts: [{ kind: 'done' }], msgs: [] });
    if (dark !== null) outage.push([dark, null]);
    const after = settle(SW, up ? LINKS : LINKS.filter(l => l.id !== id), bid, num);
    return { mode, event, id, steps, before, after, outage, lost: usedCut || outage.length > 0, bid };
  }

  /* ---- Protection. S3 is the access switch. X and Y appear on its access ports. ---- */
  const GSW = ['S1', 'S2', 'S3'], GPORT = { S1: { S2: 1, S3: 2 }, S2: { S1: 1, S3: 2 }, S3: { S1: 1, S2: 2, X: 3, Y: 4 }, X: { S3: 1, Y: 2 }, Y: { S3: 1, X: 2 } };
  const CORE = [link('S1', 'S2'), link('S1', 'S3'), link('S2', 'S3')], GPRI = { S1: 4096, S2: 8192, S3: 32768, X: 0 };
  /* One frame from a host on S3, over directed ways. Returns the copies crossing at each step. */
  function flood(ways, at, max = 8) {
    const steps = []; let live = [{ at, from: null }];
    while (live.length && steps.length < max) { const hops = live.flatMap(f => ways.filter(([a, b]) => a === f.at && b !== f.from).map(([a, b]) => ({ from: a, to: b }))); if (!hops.length) break; steps.push(hops); live = hops.map(h => ({ at: h.to, from: h.from })); }
    return { steps, endless: steps.length === max };
  }
  function guard(event, protect) {
    const num = (s, t) => GPORT[s][t], bid = Object.fromEntries([...GSW, 'X'].map(s => [s, [GPRI[s] + VLAN, MACS[s]]]));
    const base = settle(GSW, CORE, bid, num), steps = [], links = [...CORE, ...(event === 'rogue' ? [link('S3', 'X')] : event === 'loop' ? [link('S3', 'X'), link('S3', 'Y'), link('X', 'Y')] : [])];
    const ports = tree => { const p = {}; for (const s of GSW) { p[s] = {}; for (const t in tree.nodes[s].ports) { const r = tree.nodes[s].ports[t].role; p[s][t] = { role: r, state: r === 'alternate' ? 'blocking' : 'forwarding' }; } } return p; };
    const now = { root: 'S1', ports: ports(base), costs: Object.fromEntries(GSW.map(s => [s, base.nodes[s].cost])), dead: [] };
    if (event === 'loop') now.ports.S3.X = { role: 'designated', state: 'forwarding' }, now.ports.S3.Y = { role: 'designated', state: 'forwarding' };
    if (event === 'rogue') now.dead = ['S3-X'];
    if (event === 'loop') now.dead = ['X-Y'];
    const fwd = (a, b) => (now.ports[a]?.[b]?.state ?? 'forwarding') === 'forwarding';
    const ways = () => links.filter(l => !now.dead.includes(l.id)).flatMap(l => (fwd(l.a, l.b) && fwd(l.b, l.a) ? [[l.a, l.b], [l.b, l.a]] : [])).filter(([a, b]) => !(event === 'silent' && now.oneway && a === 'S2' && b === 'S3'));
    const add = (kind, x = {}) => steps.push({ kind, msgs: [], hops: [], log: [], ...x, t: x.t ?? null, now: JSON.parse(JSON.stringify(now)) });
    const V = (tree, s, t) => tree.vec(s, t), msg = (from, to, vec, age, x = {}) => ({ from, to, type: event === 'silent' ? 'config' : 'rst', vec, role: 'designated', age, learning: true, forwarding: true, ...x });
    const storm = (t, times = 5) => { const f = flood(ways(), 'S3'); f.steps.slice(0, f.endless ? times : 9).forEach((h, i) => add(f.endless ? 'storm' : 'data', { hops: h, i, t })); return f; };
    const calm = () => GSW.flatMap(s => Object.keys(base.nodes[s].ports).filter(t => base.nodes[s].ports[t].role === 'designated').map(t => msg(s, t, V(base, s, t), base.nodes[s].age)));
    let outcome;
    if (event === 'rogue') {
      add('start', { msgs: calm() }); now.dead = []; now.ports.S3.X = { role: 'designated', state: 'forwarding' };
      const hi = msg('X', 'S3', [...bid.X, 0, ...bid.X, 1], 0); hi.forwarding = hi.learning = false; hi.proposal = true;
      add('claims', { msgs: [hi] });
      if (protect === 'root') { now.ports.S3.X = { role: 'designated', state: 'root-inconsistent' }; add('rootguard', { log: ['%SPANTREE-2-ROOTGUARD_BLOCK: Root guard blocking port GigabitEthernet0/3 on VLAN0001.'] }); outcome = 'safe'; }
      else if (protect === 'bpdu') { now.ports.S3.X = { role: 'disabled', state: 'err-disabled' }; now.dead = ['S3-X']; add('bpduguard', { log: ['%SPANTREE-2-BLOCK_BPDUGUARD: Received BPDU on port Gi0/3 with BPDU Guard enabled. Disabling port.', '%PM-4-ERR_DISABLE: bpduguard error detected on Gi0/3, putting Gi0/3 in err-disable state'] }); outcome = 'safe'; }
      else if (protect === 'filter') { add('filtered'); outcome = 'blind'; }
      else {
        const t2 = settle([...GSW, 'X'], links, bid, num), all = ports(t2);
        const spread = (s, to) => { const f = msg(s, to, V(t2, s, to), t2.nodes[s].age); return f; };
        now.root = 'X'; now.costs = Object.fromEntries(GSW.map(s => [s, t2.nodes[s].cost]));
        const s3 = { S3: t2.nodes.S3.cost, S1: 0, S2: 4 }; const full = now.costs; now.costs = s3; now.heard = { S1: 'S1', S2: 'S1', S3: 'X' };
        now.ports.S3.X = { role: 'root', state: 'forwarding' }; now.ports.S3.S1 = { role: 'designated', state: 'discarding' }; now.ports.S3.S2 = { role: 'designated', state: 'discarding' };
        add('accepts', { msgs: ['S1', 'S2'].map(t => ({ ...spread('S3', t), proposal: true, learning: false, forwarding: false })) });
        now.costs = full; now.heard = null; now.ports = all; add('moved'); outcome = 'moved';
      }
      const f = flood(ways(), 'S1'), trip = []; { const from = { S1: null }, q = ['S1'], w = ways(); while (q.length) { const s = q.shift(); for (const [a, b] of w) if (a === s && !(b in from)) { from[b] = a; q.push(b); } } let x = 'S2'; while (from[x]) { trip.unshift({ from: from[x], to: x }); x = from[x]; } }
      trip.forEach((h, i) => add('trip', { hops: [h], i, trip }));
    }
    if (event === 'silent') {
      const said = msg('S2', 'S3', V(base, 'S2', 'S3'), 1);
      add('start', { msgs: [said] }); now.oneway = true; add('silent', { t: 0, msgs: [{ ...said, lost: true }] });
      if (protect === 'loop') { now.ports.S3.S2 = { role: 'alternate', state: 'loop-inconsistent' }; add('loopguard', { t: 19, log: ['%SPANTREE-2-LOOPGUARD_BLOCK: Loop guard blocking port GigabitEthernet0/2 on VLAN0001.'] }); storm(19); outcome = 'safe'; }
      else { const own = () => { const p = now.ports.S3.S2.state; return msg('S3', 'S2', V(base, 'S3', 'S2'), 1, { learning: p !== 'listening', forwarding: p === 'forwarding' }); };
        now.ports.S3.S2 = { role: 'designated', state: 'listening' }; add('listening', { t: 19 }); now.ports.S3.S2.state = 'learning'; add('learning', { t: 34, msgs: [own()] }); now.ports.S3.S2.state = 'forwarding'; add('opens', { t: 49, msgs: [own()] }); storm(49); outcome = 'storm'; }
    }
    if (event === 'loop') {
      add('start', { msgs: calm() }); now.dead = []; add('patched'); storm(null, 3);
      if (protect === 'filter') { add('nobpdu'); storm(null, 4); outcome = 'storm'; }
      else {
        const v3 = V(settle([...GSW], CORE, bid, num), 'S3', 'S1').slice(0, 5), one = [...v3, 3], two = [...v3, 4], ride = (path, vec) => path.map((x, i) => (i ? msg(path[i - 1], x, vec, 1, { src: 'S3' }) : null)).filter(Boolean), r1 = ride(['S3', 'X', 'Y', 'S3'], one), r2 = ride(['S3', 'Y', 'X', 'S3'], two);
        for (let i = 0; i < 3; i++) add('echo', { msgs: [r1[i], r2[i]], i });
        if (protect === 'bpdu') { now.ports.S3.X = now.ports.S3.Y = { role: 'disabled', state: 'err-disabled' }; now.dead = ['S3-X', 'S3-Y']; add('bothdown', { log: [3, 4].flatMap(p => [`%SPANTREE-2-BLOCK_BPDUGUARD: Received BPDU on port Gi0/${p} with BPDU Guard enabled. Disabling port.`, `%PM-4-ERR_DISABLE: bpduguard error detected on Gi0/${p}, putting Gi0/${p} in err-disable state`]) }); outcome = 'safe'; }
        else { now.ports.S3.Y = { role: 'backup', state: 'blocking' }; add('backup'); outcome = 'healed'; }
        storm(null);
      }
    }
    add('end', { outcome });
    return { steps, links, outcome, base, bid };
  }

  /* `show spanning-tree vlan 1` from a snapshot of one switch. */
  const dotted = m => m.replace(/:/g, '').replace(/(.{4})(?=.)/g, '$1.'), STS = { forwarding: 'FWD', discarding: 'BLK', blocking: 'BLK', listening: 'LIS', learning: 'LRN' }, ROLE = { root: 'Root', designated: 'Desg', alternate: 'Altn', backup: 'Back' };
  function show({ proto, rootBid, cost, rp, bid, aging = 300, ports }) {
    const time = '             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec', pr = bid[0] - VLAN;
    return ['VLAN0001', `  Spanning tree enabled protocol ${proto === 'rstp' ? 'rstp' : 'ieee'}`, `  Root ID    Priority    ${rootBid[0]}`, `             Address     ${dotted(rootBid[1])}`,
      ...(rp ? [`             Cost        ${cost}`, `             Port        ${rp} (GigabitEthernet0/${rp})`] : ['             This bridge is the root']), time, '',
      `  Bridge ID  Priority    ${bid[0]}  (priority ${pr} sys-id-ext ${VLAN})`, `             Address     ${dotted(bid[1])}`, time, `             Aging Time  ${aging} sec`, '',
      'Interface           Role Sts Cost      Prio.Nbr Type', '------------------- ---- --- --------- -------- --------------------------------',
      ...ports.filter(p => STS[p.state] && ROLE[p.role]).map(p => ({ hot: p.hot, text: `${('Gi0/' + p.n).padEnd(20)}${ROLE[p.role]} ${STS[p.state].padEnd(4)}4         ${('128.' + p.n).padEnd(8)} P2p${p.edge ? ' Edge' : ''}` }))].map(x => (typeof x === 'string' ? { text: x } : x));
  }
  const api = { SW, LINKS, PRI, MACS, GSW, GPORT, VLAN, cmp, settle, run, guard, flood, show, portNo: (s, t) => portNo(LINKS, s, t) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Stp = api;
})(typeof self !== 'undefined' ? self : this);
