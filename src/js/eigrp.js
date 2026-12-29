/* EIGRP. No drawing code.
   Sim is DUAL for one destination, message by message: passive and active states, queries, replies, the stuck-in-active timer, stubs and summaries.
   dual() plays the last of a list of changes. reach() plays one failure behind a hub. share() is metric, feasibility and variance for three paths. */
(function (root) {
  const INF = Infinity, list = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]), num = d => (d === INF ? 'unreachable' : String(d));

  /* links: [{ id, a, b, cost }]. The destination N is a link whose end is 'N'. quiet: links [from, to] on which a summary hides N.
     stubs are never queried and never pass N on. silent routers acknowledge queries but don't answer them. */
  class Sim {
    constructor({ nodes, links, latency = () => 1, stubs = [], hide = [], silent = [], sia = 0 }) {
      Object.assign(this, { ids: nodes, latency, stubs: new Set(stubs), hide: new Set(hide.map(x => x.join('>'))), silent: new Set(silent), sia });
      this.L = Object.fromEntries(links.map(l => [l.id, { ...l, down: false, epoch: 0 }])); this.q = []; this.k = 0; this.now = 0; this.acts = []; this.log = []; this.fifo = {}; this.watch = null;
      this.R = Object.fromEntries(nodes.map(id => [id, { id, D: INF, FD: INF, RD: INF, s: null, gone: false, o: null, hops: 0, n: {} }]));
      for (const l of links) for (const [j, k] of [[l.a, l.b], [l.b, l.a]]) if (this.R[j]) this.R[j].n[k] = { link: l.id, rd: k === 'N' ? 0 : INF, hops: k === 'N' ? -1 : 0, up: true, wait: false, owe: false, told: INF, sia: 0, pend: false };
      for (const id of nodes) if (this.R[id].n.N) this.input(this.R[id], 'link', 'N');
    }
    /* Timers run before messages that arrive at the same moment. */
    at(t, fn, late = 1) { this.q.push({ t: Math.round(t * 1e6) / 1e6, k: late * 1e9 + this.k++, fn }); }
    /* Runs until nothing is left to do, or until time t. */
    run(until = INF) {
      while (this.q.length) {
        let i = 0; this.q.forEach((e, j) => { const b = this.q[i]; if (e.t < b.t || (e.t === b.t && e.k < b.k)) i = j; });
        if (this.q[i].t > until) return; const [e] = this.q.splice(i, 1); this.now = e.t; e.fn(); this.watch?.(this);
      }
    }
    cost(j, k) { return this.L[j.n[k].link].cost; }
    via(j, k) { const x = j.n[k]; return x.up ? x.rd + this.cost(j, k) : INF; }
    act(what, node, x = {}) { this.acts.push({ t: this.now, what, node, ...x }); }
    send(j, k, type, d, extra = {}) {
      const x = j.n[k], link = this.L[x.link], epoch = link.epoch, key = j.id + k, t = Math.max(this.now + this.latency(j.id, k), this.fifo[key] || 0), m = { type, from: j.id, to: k, d, hops: j.hops, t: this.now, at: t, n: this.log.length + 1, ...extra };
      this.fifo[key] = t; x.told = d; this.log.push(m); this.at(t, () => { if (link.epoch === epoch) this.hear(this.R[k], j.id, m); });
    }
    /* A router reports infinity to the neighbor it uses. A stub reports only its own networks, and a summary hides N. */
    report(j, k) { return k === j.s || this.stubs.has(j.id) || this.hide.has(j.id + '>' + k) ? INF : j.RD; }
    peers(j) { return Object.keys(j.n).filter(k => k !== 'N' && j.n[k].up); }
    update(j) { for (const k of this.peers(j)) if (!j.n[k].wait && !j.n[k].owe && j.n[k].told !== this.report(j, k)) this.send(j, k, 'update', this.report(j, k)); }
    reply(j, k) { j.n[k].owe = false; this.act('reply', j.id, { to: k, d: this.report(j, k) }); this.send(j, k, 'reply', this.report(j, k)); }

    hear(j, k, m) {
      const x = j.n[k];
      if (this.silent.has(j.id) && (m.type === 'query' || m.type === 'siaq')) return this.act('ignore', j.id, { from: k, type: m.type });
      if (m.type === 'siaq') { if (!x.owe) return; this.act('siar', j.id, { to: k, for: this.peers(j).filter(i => j.n[i].wait) }); return this.send(j, k, 'siar', m.d); }
      if (m.type === 'siar') { x.pend = false; return this.act('alive', j.id, { from: k }); }
      x.rd = m.d; x.hops = m.hops; if (m.type === 'reply') { x.wait = x.pend = false; } if (m.type === 'query') x.owe = true;
      this.input(j, m.type, k);
    }
    /* The feasibility condition. The nearest neighbor must report less than the feasible distance. Being nearest isn't enough. */
    pick(j) {
      const all = Object.keys(j.n).filter(k => j.n[k].up), min = Math.min(INF, ...all.map(k => this.via(j, k))); if (min === INF) return null;
      const ok = all.filter(k => this.via(j, k) === min && j.n[k].rd < j.FD); return ok.length ? { k: ok.includes(j.s) ? j.s : ok[0], d: min } : null;
    }
    settle(j, p, fresh) { j.gone = false; j.s = p ? p.k : null; j.D = p ? p.d : INF; j.hops = p ? j.n[p.k].hops + 1 : 0; j.FD = fresh ? j.D : Math.min(j.FD, j.D); j.RD = j.D; }

    input(j, type, k) {
      const x = j.n[k], old = { s: j.s, D: j.D, FD: j.FD };
      if (j.o !== null) {
        /* Active: the successor, the feasible distance and the reported distance are frozen until every reply is in. */
        const own = k === j.s && !j.gone;
        if (type === 'query') { if (own) { j.o = 2; this.act('defer', j.id, { from: k }); } else this.reply(j, k); }
        else if (own && this.via(j, k) > j.D) j.o = j.o === 1 ? 0 : j.o === 3 ? 2 : j.o;
        if (own) { j.D = this.via(j, k); j.gone = !x.up; }
        if (type === 'reply') this.act('got', j.id, { from: k, d: x.rd, left: this.peers(j).filter(i => j.n[i].wait) });
        if (!this.waiting(j)) this.last(j); return;
      }
      const p = this.pick(j);
      if (p) {
        this.settle(j, p); const asked = type === 'query';
        if (old.s === null) this.act('gain', j.id, { via: j.s, d: j.D }); else if (old.s !== j.s) this.act('switch', j.id, { was: old.s, lost: !j.n[old.s].up || j.n[old.s].rd === INF, via: j.s, rd: j.n[j.s].rd, fd: old.FD, d: j.D, asked }); else if (old.D !== j.D) this.act('metric', j.id, { via: j.s, d: j.D });
        if (x.owe) this.reply(j, k); this.update(j); return;
      }
      if (j.s === null) { if (x.owe) { this.act('blank', j.id, { to: k }); this.reply(j, k); } return; }
      this.activate(j, type === 'query' && k === j.s ? 3 : 1, k); if (x.owe && k !== j.s && j.o !== null) this.reply(j, k);
    }
    waiting(j) { return this.peers(j).some(k => j.n[k].wait); }
    activate(j, o, by) {
      if (j.o === null || !j.gone) j.gone = !j.n[j.s].up; const fd = j.FD, d = j.gone ? INF : this.via(j, j.s), near = Object.keys(j.n).filter(k => k !== j.s && j.n[k].up && j.n[k].rd < INF).sort((a, b) => this.via(j, a) - this.via(j, b))[0];
      j.o = o; j.D = j.FD = j.RD = d; const ask = this.silent.has(j.id) ? [] : this.peers(j).filter(k => k !== j.s && !this.stubs.has(k)), skip = this.peers(j).filter(k => k !== j.s && this.stubs.has(k));
      this.act('active', j.id, { o, by, fd, ask, skip, was: j.s, lost: d === INF, spare: Object.keys(j.n).find(k => k !== j.s && j.n[k].up && j.n[k].rd < fd), near: near && { k: near, rd: j.n[near].rd } });
      for (const k of ask) { const x = j.n[k]; x.wait = true; x.sia = 0; x.pend = false; this.send(j, k, 'query', j.RD); }
      if (!ask.length) return this.last(j);
      if (this.sia) { const mark = (j.timer = {}), tick = () => { if (j.timer !== mark || j.o === null) return; this.late(j); if (j.timer === mark && j.o !== null) this.at(this.now + this.sia, tick, 0); }; this.at(this.now + this.sia, tick, 0); }
    }
    /* Half the active time has passed. Ask who is late whether they are alive, and drop who didn't answer that. */
    late(j) {
      for (const k of this.peers(j).filter(k => j.n[k].wait)) { const x = j.n[k];
        if (x.pend || x.sia === 3) { this.act('stuck', j.id, { with: k }); this.reset(j.id, k); } else { x.sia++; x.pend = true; this.act('siaq', j.id, { to: k, n: x.sia }); const told = x.told; this.send(j, k, 'siaq', j.RD); x.told = told; } }
      if (!this.waiting(j)) this.last(j);
    }
    last(j) {
      if (j.o === 0 || j.o === 2) {
        const p = this.pick(j); if (!p) { const o = j.o === 0 ? 1 : 3; this.act('again', j.id); return this.activate(j, o, null); }
        this.done(j, p, false);
      } else { j.FD = INF; this.done(j, this.pick(j), true); }
    }
    done(j, p, fresh) {
      j.o = null; j.timer = null; this.settle(j, p, fresh); this.act('passive', j.id, { via: j.s, d: j.D });
      for (const k of this.peers(j)) if (j.n[k].owe) this.reply(j, k); this.update(j);
    }
    drop(id, k) { const j = this.R[id], x = j?.n[k]; if (!x) return; Object.assign(x, { up: false, rd: INF, wait: false, owe: false, pend: false, told: INF }); }
    /* Both ends lose the neighbor. The link itself stays. */
    reset(a, b) { const l = this.L[this.R[a].n[b].link]; l.epoch++; l.reset = true; this.drop(a, b); this.drop(b, a); if (this.R[b].s === a || this.R[b].o !== null) this.input(this.R[b], 'link', a); }
    cut(id) { const l = this.L[id]; if (l.down) return; l.down = true; l.epoch++; this.act('cut', null, { id }); this.drop(l.a, l.b); this.drop(l.b, l.a); for (const [a, b] of [[l.a, l.b], [l.b, l.a]]) if (this.R[a]) this.input(this.R[a], 'link', b); }
    restore(id) { const l = this.L[id]; if (!l.down) return; l.down = false; this.act('restore', null, { id });
      for (const [a, b] of [[l.a, l.b], [l.b, l.a]]) if (this.R[a]) { this.R[a].n[b].up = true; if (b === 'N') { this.R[a].n[b].rd = 0; this.input(this.R[a], 'link', 'N'); } }
      for (const a of [l.a, l.b]) if (this.R[a] && this.R[a].o === null) this.update(this.R[a]); else if (this.R[a] && this.R[a].s !== null && l.b !== 'N') { const b = l.a === a ? l.b : l.a; this.send(this.R[a], b, 'update', this.report(this.R[a], b)); } }
    price(id, cost) { const l = this.L[id]; if (l.cost === cost) return; this.act('price', null, { id, cost, was: l.cost }); l.cost = cost; if (l.down) return; for (const [a, b] of [[l.a, l.b], [l.b, l.a]]) if (this.R[a]) this.input(this.R[a], 'link', b); }
    /* Everything a figure needs to show one moment. */
    snap() { return { links: Object.fromEntries(Object.values(this.L).map(l => [l.id, { cost: l.cost, down: l.down, reset: !!l.reset }])), R: Object.fromEntries(this.ids.map(id => { const j = this.R[id]; return [id, { id, D: j.D, FD: j.FD, RD: j.RD, s: j.s, o: j.o, n: Object.fromEntries(Object.entries(j.n).map(([k, x]) => [k, { ...x, total: this.via(j, k), cost: this.cost(j, k) }])) }]; })) }; }
  }
  /* Neighbors that carry traffic: the frozen successor while active, otherwise every feasible neighbor at the best distance. */
  const used = r => (r.o !== null ? (r.s && r.D < INF ? [r.s] : []) : Object.keys(r.n).filter(k => r.s && r.n[k].up && r.n[k].total === r.D && r.n[k].rd < r.FD));
  /* The path from a router to N, or null if it breaks. */
  const path = (snap, from) => { const out = [from]; for (let at = from; at !== 'N';) { const [k] = snap.R[at] ? used(snap.R[at]).sort((a, b) => (a === snap.R[at].s ? -1 : b === snap.R[at].s ? 1 : 0)) : []; if (!k || out.includes(k)) return null; out.push(k); at = k; } return out; };
  const verdict = (r, k) => { const x = r.n[k]; if (!x.up) return 'gone'; if (x.wait) return 'asked, waiting'; if (x.rd === INF) return 'no route'; if (used(r).includes(k)) return 'successor'; if (r.o !== null) return 'can’t be used yet'; return x.rd < r.FD ? 'feasible successor' : x.rd === r.FD ? `no, ${x.rd} equals ${r.FD}` : `no, ${x.rd} is over ${r.FD}`; };

  /* Plays fn on a settled network and cuts the run into steps, one for each moment at which something happened. */
  function record(sim, fn) {
    sim.run(); const t0 = sim.now, first = sim.snap(), from = sim.log.length; sim.acts = []; const steps = [];
    const group = () => { const acts = sim.acts; sim.acts = []; const msgs = sim.log.slice(steps.reduce((n, s) => n + s.msgs.length, from)); const snap = sim.snap(), last = steps[steps.length - 1]; if (acts.length || msgs.length || !last) steps.push({ t: sim.now - t0, acts, msgs, snap }); else last.snap = snap; };
    fn(sim); while (sim.q.length) { const next = Math.min(...sim.q.map(e => e.t)); if (next > sim.now + 1e-9) group(); sim.run(next); } group();
    return { first, steps };
  }

  /* ---- Figure 1: five routers. Costs are delays in tens of microseconds, all links run at 1 Gb/s. ---- */
  const BASE = [['R1', 'R2', 10], ['R1', 'R3', 20], ['R1', 'R5', 10], ['R2', 'R4', 10], ['R3', 'R4', 10], ['R3', 'R5', 15], ['R5', 'R4', 40], ['R4', 'N', 10]].map(([a, b, cost]) => ({ id: a + '-' + b, a, b, cost }));
  const PRESET = { ready: [{ id: 'R1-R2', cut: true }], ask: [{ id: 'R3-R4', cost: 20 }, { id: 'R1-R2', cut: true }], gone: [{ id: 'R4-N', cut: true }] };
  const metric = d => (d === INF ? 4294967295 : 256 * (10 + d));
  const apply = (sim, c) => (c.cut ? sim.cut(c.id) : c.up ? sim.restore(c.id) : sim.price(c.id, c.cost));
  function dual(changes) {
    const sim = new Sim({ nodes: ['R1', 'R2', 'R3', 'R4', 'R5'], links: BASE });
    changes.slice(0, -1).forEach(c => { sim.run(); apply(sim, c); });
    const m = record(sim, x => changes.length && apply(x, changes[changes.length - 1])), start = m.first.R.R1;
    const back = Object.keys(start.n).filter(k => verdict(start, k) === 'feasible successor');
    const open = { t: -1, acts: [], msgs: [], snap: m.first, note: start.s ? `R1 reaches N through ${start.s} at distance ${start.D}. Its feasible distance is ${start.FD}. ` + (back.length ? `${list(back)} ${back.length > 1 ? 'each report' : 'reports'} less than that, so ${back.length > 1 ? 'they are feasible successors' : 'it is a feasible successor'}: a backup that can’t lead back to R1.` : 'No other neighbor reports less than that, so R1 has no proven backup.') : 'R1 has no route to N.' };
    if (!changes.length) return { steps: [open], asked: 0 };
    m.steps.forEach(s => (s.note = tell(s))); const end = m.steps[m.steps.length - 1].snap, r = end.R.R1, asked = m.steps.reduce((n, s) => n + s.msgs.filter(x => x.type === 'query').length, 0);
    const close = { t: m.steps[m.steps.length - 1].t + 1, acts: [], msgs: [], snap: end, note: `All quiet, after ${asked ? `${asked} ${asked === 1 ? 'query' : 'queries'}` : 'no queries at all'}. ` + (r.s ? `R1 uses ${list(used(r))} at distance ${r.D}. ` + (r.FD < r.D ? `Its feasible distance is still ${r.FD}, the lowest since the route was last active.` : `Its feasible distance is ${r.FD}.`) : 'R1 has no route to N.') };
    return { steps: [open, ...m.steps, close], asked };
  }
  function tell(s) {
    const out = [], A = s.acts, minor = [];
    for (const a of A) {
      const r = a.node, replied = A.find(b => b.what === 'reply' && b.node === r), turn = A.find(b => b.what === 'active' && b.ask.length && b.node === r), got = A.find(b => b.what === 'got' && b.node === r), done = A.find(b => b.what === 'passive' && b.node === r);
      if (a.what === 'cut') out.push([9, `The link ${a.id.replace('-', '–')} fails.`]);
      if (a.what === 'restore') out.push([9, `The link ${a.id.replace('-', '–')} is back, and the two ends exchange their routes.`]);
      if (a.what === 'price') out.push([9, `The delay of ${a.id.replace('-', '–')} goes from ${a.was} to ${a.cost}.`]);
      if (a.what === 'switch' && !turn) out.push([8, a.lost ? `${r} loses its path through ${a.was}, but ${a.via === 'N' ? 'N is directly connected' : `${a.via} reports ${a.rd}, less than ${r}’s feasible distance of ${a.fd}`}. ${r} switches at once, without a query${replied ? `, and answers ${replied.to} with ${num(replied.d)}` : ''}.` : `${r} moves from ${a.was} to ${a.via}, which is now nearer: distance ${a.d}.`]);
      if (a.what === 'active' && a.ask.length) {
        if (a.by === null) { out.push([8, `${r} has its replies, but its own path got worse while it waited. It asks ${list(a.ask)} again.`]); continue; }
        if (done && A.indexOf(done) < A.indexOf(a)) { out.push([6, `${r} has its replies, but the path they offered is already gone. It goes active again and queries ${list(a.ask)}.`]); continue; }
        const both = A.find(b => b.what === 'switch' && b.node === r && b.was !== a.was), why = a.near ? `${a.spare ? `${a.spare} is a feasible successor, but ${a.near.k} looks nearer and` : a.near.k} reports ${a.near.rd}, which isn’t less than ${r}’s feasible distance of ${a.fd}` : `no other neighbor of ${r} has a route to offer`;
        out.push([a.o === 3 ? 6 : 8, a.o === 3 ? `${r} ${both ? `loses ${both.was} and ${a.was} together` : `depended on ${a.was}`}, and ${why}. It goes active too and queries ${list(a.ask)}.` : a.near ? `${why[0].toUpperCase() + why.slice(1)}. ${r} can’t rule out a loop, so it goes active and queries ${list(a.ask)}.` : `${r}’s path ${a.lost ? 'is gone' : 'got worse'} and no other neighbor has a route to offer. It goes active and queries ${list(a.ask)}.`]);
      }
      if (a.what === 'passive' && !(turn && A.indexOf(turn) > A.indexOf(a))) { const quick = A.some(b => b.what === 'active' && b.node === r && !b.ask.length), told = replied ? ` It answers ${replied.to}: ${num(replied.d)}.` : ''; out.push([7, quick ? `${r} has nobody else to ask${a.via ? `, but still has ${a.via}.` : ' and loses the route.'}${told}` : a.via ? `${r} has every reply and may choose freely. It goes passive through ${a.via} at distance ${a.d}.${told}` : `${r} has every reply, and nobody has a path. It drops the route.${told}`]); }
      if (a.what === 'reply' && !done && !A.some(b => b.node === r && b.what === 'switch')) { const x = s.snap.R[r]; out.push([4, x.o !== null ? `${r} is active itself and answers ${a.to}: ${num(a.d)}.` : a.d === INF ? `${r} has no route and tells ${a.to} so.` : `${r} doesn’t depend on ${a.to}, so it answers at once: ${a.d}.`]); }
      if (a.what === 'defer') out.push([4, `${r} is already active, so ${a.from} has to wait for its reply.`]);
      if (a.what === 'got' && !done && got === a && a.left.length) out.push([3, `${r} still waits for ${list(a.left)}.`]);
      if (a.what === 'metric' || a.what === 'gain') minor.push(r);
    }
    out.sort((a, b) => b[0] - a[0]); const lines = [], rest = new Set(), m = [...new Set(minor)]; let words = 0;
    /* A moment with many events gets the main ones, and names the others. */
    for (const t of new Set(out.map(x => x[1]))) { const w = t.split(' ').length; if (!lines.length || (!rest.size && words + w <= 50)) { lines.push(t); words += w; } else if (!t.includes('still waits')) rest.add(t.split(/[ ’]/)[0]); else break; }
    const left = [...rest].filter(x => !lines.some(t => t.startsWith(x)));
    if (left.length) lines.push(`${list(left)} ${left.length > 1 ? 'have' : 'has'} queries to deal with too.`); else if (m.length && lines.length < 3) lines.push(`${list(m)} ${m.length > 1 ? 'learn' : 'learns'} the new distance.`);
    if (!lines.length) lines.push('Updates arrive, and no router has to change its path.');
    return lines.join(' ');
  }

  /* ---- Figure 2: a hub, a second hub, three branch routers. Real seconds. ---- */
  const HUB = { nodes: ['HQ1', 'HQ2', 'DC', 'S1', 'S2', 'X'], links: [['HQ1', 'DC', 10], ['HQ2', 'DC', 30], ['HQ1', 'HQ2', 10], ['HQ1', 'S1', 10], ['HQ1', 'S2', 10], ['S2', 'X', 10], ['DC', 'N', 10]].map(([a, b, cost]) => ({ id: a + '-' + b, a, b, cost })) };
  const SIA = 90, WIRE = 0.01, clock = t => (t < 1 ? (t < WIRE / 2 ? '0' : `${Math.round(t * 1000)} ms`) : `${Math.floor(t / 60)}:${String(Math.floor(t % 60 + 1e-6)).padStart(2, '0')}`);
  function reach({ shield, silent }) {
    const sim = new Sim({ ...HUB, latency: () => WIRE, sia: SIA, silent: silent === 'none' ? [] : [silent], stubs: shield === 'stub' ? ['S1', 'S2', 'X'] : [], hide: shield === 'summary' ? [['HQ1', 'S1'], ['HQ1', 'S2']] : [] });
    const m = record(sim, x => x.cut('HQ1-DC')), all = m.steps.flatMap(s => s.msgs), asked = HUB.nodes.filter(id => all.some(x => x.type === 'query' && x.to === id)), back = m.steps.find(s => s.snap.R.HQ1.o === null), out = back.t, lost = m.steps.flatMap(s => s.acts).find(a => a.what === 'stuck');
    const intro = { none: 'S1 and S2 are ordinary EIGRP routers.', summary: 'HQ1 sends S1 and S2 only the summary 10.0.0.0/8, so they have no entry for N.', stub: 'S1, S2 and X have told their neighbors that they are stubs.' }[shield];
    const open = { t: 0, acts: [], msgs: [], snap: m.first, note: `HQ1 reaches N through DC. HQ2 uses HQ1 at the moment, so it can’t be HQ1’s feasible successor. ${intro}` };
    m.steps.forEach(s => (s.note = explain(s, { shield, silent })));
    const n = asked.length, close = { t: m.steps[m.steps.length - 1].t, acts: [], msgs: [], snap: m.steps[m.steps.length - 1].snap, end: true, note: `HQ1 had no route to N for ${out < 1 ? `about ${clock(out)}` : `${Math.round(out)} seconds`}, and the query reached ${n} router${n > 1 ? 's' : ''}: ${list(asked)}. ` + (lost ? `${lost.node} dropped ${lost.with}, a router that had nothing to do with the failure.` : { none: silent === 'none' ? 'Everyone answered, so the query’s long reach did no harm this time.' : '', summary: 'X was never asked.', stub: 'No branch router was asked.' }[shield]) };
    return { steps: [open, ...m.steps, close], out, asked, lost, back: m.steps.indexOf(back) + 1 };
  }
  function explain(s, { shield }) {
    const A = s.acts, f = (what, node) => A.find(a => a.what === what && (!node || a.node === node)), say = [];
    if (f('cut')) { const a = f('active', 'HQ1'); say.push(`The link to DC fails. HQ1 has no feasible successor, so it goes active and queries ${list(a.ask)}.` + (a.skip.length ? ` It skips ${list(a.skip)}, because a stub never offers a way around.` : '')); }
    const h = f('switch', 'HQ2'); if (h) say.push(`HQ2 has a feasible successor in DC and answers at once with distance ${h.d}.`);
    const alone = A.filter(a => a.what === 'passive' && a.node !== 'HQ1' && A.some(b => b.what === 'active' && b.node === a.node && !b.ask.length)), quick = alone.filter(a => A.some(b => b.what === 'reply' && b.node === a.node)).map(a => a.node), blank = A.filter(a => a.what === 'blank').map(a => a.node);
    const relay = f('active', 'S2'), on = relay && relay.ask.length; if (quick.length) say.push(`${list(quick)} ${quick.length > 1 ? 'have' : 'has'} nobody else to ask, so ${quick.length > 1 ? 'they answer' : 'it answers'} “unreachable”.`); if (on) say.push('S2 has another neighbor, so it goes active as well and passes the question on to X.');
    if (blank.length) say.push(`${list(blank)} ${blank.length > 1 ? 'have' : 'has'} no entry for N, so ${blank.length > 1 ? 'they answer' : 'it answers'} “unreachable” at once and ${blank.length > 1 ? 'pass' : 'passes'} nothing on.`);
    const ig = A.filter(a => a.what === 'ignore'); ig.forEach(a => say.push(a.type === 'query' ? `${a.node} acknowledges the query but never answers it.` : `${a.node} acknowledges the SIA-Query too, and says nothing more.`));
    const got = A.filter(a => a.what === 'got' && a.node === 'HQ1' && !f('passive', 'HQ1')).pop(); if (got) { const good = s.snap.R.HQ1.n.HQ2; if (A.some(a => a.what === 'got' && a.from === 'HQ2')) say.push(`HQ1 now holds HQ2’s good path at distance ${good.total}, but it may not use it. DUAL needs every reply, and ${list(got.left)} still owe${got.left.length > 1 ? '' : 's'} one.`); }
    A.filter(a => a.what === 'siaq').forEach(a => say.push(a.n === 1 ? `Half the active time has passed. ${a.node} sends ${a.to} an SIA-Query: are you still working on it?` : `${a.node} is due to ask ${a.to} again.`));
    A.filter(a => a.what === 'siar').forEach(a => say.push(`${a.node} sends an SIA-Reply: still active, waiting for ${list(a.for)}. That saves its own adjacency.`));
    if (f('alive')) say.push('HQ1 keeps S2 and waits another 90 seconds.');
    A.filter(a => a.what === 'stuck').forEach(a => say.push(`${a.node} gives up on ${a.with}: stuck in active. It resets the neighbor and loses every route through it, but no longer has to wait. ` + (a.node === 'S2' ? 'S2 can answer HQ1 at last.' : '')));
    const p = f('passive', 'HQ1'); if (p) say.push(f('stuck', 'HQ1') ? `HQ1 goes passive through ${p.via} at last.` : `HQ1 has every reply. It goes passive through ${p.via} at distance ${p.d}.`);
    const gain = [...A.filter(a => a.what === 'gain' || a.what === 'metric'), ...alone.filter(a => a.via && !quick.includes(a.node))].map(a => a.node), gone = alone.filter(a => !a.via && !quick.includes(a.node) && !(a.node === 'S2' && f('stuck'))).map(a => a.node); if (gone.length) say.push(`${list(gone)} loses its route too.`); if (gain.length) say.push(`${list(gain)} ${gain.length > 1 ? 'learn' : 'learns'} the new distance from an ordinary update.`);
    return say.slice(0, 4).map(x => x.trim()).join(' ') || (shield === 'summary' ? 'HQ1 has nothing new to tell its branches: the summary hasn’t changed.' : 'The last updates arrive. Nobody has to change anything.');
  }

  /* ---- Figure 3: one source, three paths. Classic metric, K1 = K3 = 1. ---- */
  const classic = (kbps, delay) => 256 * (Math.floor(1e7 / Math.min(...kbps)) + delay.reduce((a, b) => a + b, 0));
  const LAN = { bw: 1000, delay: 1 }, PATHS = ['R2', 'R3', 'R4'];
  const LINKS = { 'R1-R2': { bw: 100, delay: 10 }, 'R1-R3': { bw: 50, delay: 10 }, 'R1-R4': { bw: 100, delay: 10 }, 'R2-R5': { bw: 1000, delay: 1 }, 'R3-R5': { bw: 1000, delay: 1 }, 'R4-R5': { bw: 100, delay: 15 } };
  function share(links, variance) {
    const over = legs => classic([...legs.map(x => links[x].bw), LAN.bw].map(x => x * 1000), [...legs.map(x => links[x].delay), LAN.delay]);
    const rows = PATHS.map(k => ({ k, bw: Math.min(links['R1-' + k].bw, links[k + '-R5'].bw, LAN.bw), delay: links['R1-' + k].delay + links[k + '-R5'].delay + LAN.delay, rd: over([k + '-R5']), metric: over(['R1-' + k, k + '-R5']) }));
    /* A neighbor whose own best path leads through R1 has nothing to offer R1. */
    for (const r of rows) { const others = rows.filter(o => o !== r).sort((a, b) => a.metric - b.metric)[0].k; r.back = over(['R1-' + r.k, 'R1-' + others, others + '-R5']) < r.rd; }
    const min = Math.min(...rows.filter(r => !r.back).map(r => r.metric)), best = rows.find(r => !r.back && r.metric === min);
    for (const r of rows) { r.best = r === best; r.safe = !r.back && r.rd < min; r.near = r.metric === min || r.metric < variance * min; r.on = r.safe && r.near; }
    const total = rows.reduce((n, r) => n + (r.on ? 1 / r.metric : 0), 0); rows.forEach(r => (r.part = r.on ? 1 / r.metric / total : 0));
    const on = rows.filter(r => r.on), pct = r => Math.round(r.part * 100), times = r => (r.metric / min).toFixed(2), no = rows.filter(r => !r.safe), extra = rows.filter(r => r.safe && r.metric > min), slow = r => `${r.bw} Mb/s`;
    const notes = [
      `The metric adds the slowest link on the path to the sum of all delays. Through ${best.k} that is ${slow(best)} and ${best.delay * 10} µs, which gives ${best.metric}.`,
      `${best.k} is nearest, so R1’s feasible distance is ${min}. With variance ${variance}, other paths must stay below ${variance} × ${min} = ${variance * min}.`,
      (no.length ? no.map(r => (r.back ? `${r.k} reaches N through R1 itself, so it reports no route and can’t be a backup.` : `${r.k} reports ${r.rd}, not less than ${min}, so it fails the feasibility condition, although its path is only ${times(r)} times as long as the best.`)).join(' ') : `All three neighbors report less than ${min}, so none of them can lead back to R1.`),
      variance === 1 ? (on.length > 1 ? `Variance 1 allows only equal metrics. ${list(on.map(r => r.k))} are equal, so R1 uses them all.` : `Variance 1 allows only equal metrics, so R1 uses ${best.k} alone.${extra.length ? ` ${list(extra.map(r => r.k))} ${extra.length > 1 ? 'stay feasible successors' : 'stays a feasible successor'}.` : ''}`)
        : (extra.length ? extra.map(r => `${r.k} is feasible, and its metric is ${times(r)} times the best. ${r.on ? `Variance ${variance} lets it in.` : `Variance ${variance} isn’t enough.`}`).join(' ') : 'No other path is feasible, so variance has nothing to work with.') + (no.length && extra.length ? ` ${list(no.map(r => r.k))} ${no.length > 1 ? 'stay' : 'stays'} out at any variance.` : ''),
      on.length > 1 ? `R1 shares flows in inverse proportion to the metric: about ${list(on.map(r => `${pct(r)}% through ${r.k}`))}. Each flow stays on one path.` : `All traffic goes through ${best.k}.` ];
    return { rows, fd: min, limit: variance * min, best: best.k, variance, on: on.map(r => r.k), notes };
  }

  /* ---- Addresses and device output ---- */
  const N = '10.9.0.0/24', NO = { R1: 1, R2: 2, R3: 3, R4: 4, R5: 5, HQ1: 1, HQ2: 2, DC: 3, S1: 11, S2: 12, X: 13 }, WAN = { 'HQ1-S1': '10.1.1', 'HQ1-S2': '10.1.2', 'S2-X': '10.1.3' };
  const addr = (id, k) => { const w = WAN[id + '-' + k] ? [WAN[id + '-' + k], 1] : WAN[k + '-' + id] ? [WAN[k + '-' + id], 2] : null; if (w) return w.join('.'); const [a, b] = [NO[id], NO[k]].sort((x, y) => x - y); return `10.0.${a}${b}.${NO[id]}`; };
  const port = (r, k) => 'GigabitEthernet0/' + (k === 'N' ? 0 : Object.keys(r.n).filter(x => x !== 'N').indexOf(k) + 1);
  const ORIGIN = ['Local origin', 'Local origin', 'Multiple Origins', 'Successor Origin'], shown = d => (d === INF ? 'Infinity' : String(metric(d)));
  /* show ip eigrp topology all-links, for one router at one moment */
  function topology(r, seconds = 0) {
    const id = `10.255.0.${NO[r.id]}`, out = [`EIGRP-IPv4 Topology Table for AS(100)/ID(${id})`], live = Object.keys(r.n).filter(k => r.n[k].up).sort((a, b) => r.n[a].total - r.n[b].total), know = live.filter(k => r.n[k].rd < INF), via = k => (k === 'N' ? `        via Connected, ${port(r, k)}` : `        via ${addr(k, r.id)} (${shown(r.n[k].total)}/${shown(r.n[k].rd)}), ${port(r, k)}`);
    const flag = (k, text) => (r.n[k].wait ? text.replace(', Gig', ', r, Gig') : text);
    if (r.o !== null) {
      const wait = live.filter(k => r.n[k].wait);
      return [...out.map(text => ({ text })), { hot: true, text: `A ${N}, ${used(r).length} successors, FD is ${r.FD === INF ? 'Inaccessible' : metric(r.FD)}, Q` }, { text: `    ${wait.length} replies, active ${`00:0${clock(Math.max(1, seconds))}`.replace(/^00:0(\d+) ms|^00:00$/, '00:00:00')}, query-origin: ${ORIGIN[r.o]}` }, ...know.map(k => ({ text: flag(k, via(k)) })), ...(wait.some(k => r.n[k].rd === INF) ? [{ text: '      Remaining replies:' }] : []), ...wait.filter(k => r.n[k].rd === INF).map(k => ({ text: `         via ${addr(k, r.id)}, r, ${port(r, k)}` }))];
    }
    if (r.s === null) return [...out.map(text => ({ text })), { text: `(no entry for ${N})` }];
    return [...out.map(text => ({ text })), { text: `P ${N}, ${used(r).length} successors, FD is ${metric(r.FD)}` }, ...know.map(k => ({ text: via(k) }))];
  }
  const api = { INF, Sim, BASE, PRESET, HUB, SIA, WIRE, LINKS, LAN, PATHS, used, path, verdict, metric, dual, reach, classic, share, N, NO, addr, port, topology, list, num, clock };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Eigrp = api;
})(typeof self !== 'undefined' ? self : this);
