/* The BGP decision on a set of paths. Each step keeps the paths that nobody left in the race beats.
   MED removes a path only if a comparable one is lower, so the result doesn't depend on order (RFC 4271, section 9.1.2.2).
   medOrder() is the other way: IOS without deterministic MED compares in pairs, newest first. */
(function (root) {
  const ORIGIN = ['igp', 'egp', 'incomplete'], OS = { ios: 'IOS XE', junos: 'Junos', eos: 'EOS' };
  const num = ip => ip.split('.').reduce((n, x) => n * 256 + +x, 0), nas = p => p.as[0];
  /* get: smaller wins. show: what the figure prints. */
  const STEP = {
    nh: { name: 'Next hop', get: p => (p.nh ? 0 : 1), show: p => (p.nh ? 'reachable' : 'no route') },
    weight: { name: 'Weight', get: p => -p.weight, show: p => String(p.weight) },
    pref: { name: 'Protocol preference', get: () => 170, show: () => '170' },
    lp: { name: 'Local preference', get: p => -p.lp, show: p => String(p.lp) },
    local: { name: 'Locally originated', get: () => 0, show: () => 'no' },
    as: { name: 'AS path length', get: p => p.as.length, show: p => String(p.as.length) },
    origin: { name: 'Origin', get: p => ORIGIN.indexOf(p.origin), show: p => p.origin },
    med: { name: 'MED', get: p => p.med ?? 0, show: p => (p.med === null ? 'none' : String(p.med)) },
    type: { name: 'eBGP over iBGP', get: p => (p.ext ? 0 : 1), show: p => (p.ext ? 'eBGP' : 'iBGP') },
    igp: { name: 'Metric to next hop', get: p => p.igp, show: p => String(p.igp) },
    age: { name: 'Oldest', get: p => -p.age, show: p => (p.age >= 24 ? `${Math.floor(p.age / 24)} d` : `${p.age} h`) },
    rid: { name: 'Router ID', get: p => num(p.rid), show: p => p.rid },
    cluster: { name: 'Cluster list length', get: p => p.cluster, show: p => String(p.cluster) },
    peer: { name: 'Neighbor address', get: p => num(p.peer), show: p => p.peer } };
  const ORDER = {
    ios: ['nh', 'weight', 'lp', 'local', 'as', 'origin', 'med', 'type', 'igp', 'age', 'rid', 'cluster', 'peer'],
    junos: ['nh', 'pref', 'lp', 'as', 'origin', 'med', 'local', 'type', 'igp', 'age', 'rid', 'cluster', 'peer'],
    eos: ['nh', 'weight', 'lp', 'as', 'origin', 'med', 'type', 'igp', 'age', 'rid', 'cluster', 'peer'] };
  /* med: 'same' (default), 'always', 'worst', 'both'. Junos has no setting for a missing MED, so it stays 0. */
  const medOf = (p, os, med) => (p.med === null && (med === 'worst' || med === 'both') && os !== 'junos' ? 4294967294 : p.med ?? 0);
  function beats(step, q, p, o) {
    if (step === 'med') return (o.med === 'always' || o.med === 'both' || nas(q) === nas(p)) && medOf(q, o.os, o.med) < medOf(p, o.os, o.med);
    /* IOS XE and Junos ask for age only between eBGP paths from different routers. EOS takes the first path received. */
    if (step === 'age' && (o.noAge || (o.os !== 'eos' && !(q.ext && p.ext && q.rid !== p.rid)))) return false;
    return STEP[step].get(q) < STEP[step].get(p);
  }
  function decide(paths, o = {}) {
    o = { os: 'ios', med: 'same', ...o }; let left = [...paths]; const steps = [];
    for (const id of ORDER[o.os]) {
      const before = left, after = left.filter(p => (id === 'nh' ? p.nh : !left.some(q => q !== p && beats(id, q, p, o))));
      steps.push({ id, before: before.map(p => p.id), after: after.map(p => p.id), out: before.filter(p => !after.includes(p)).map(p => p.id) });
      left = after; if (left.length < 2) break;
    }
    return { steps, best: left.length === 1 ? left[0].id : null, by: left.length === 1 ? steps[steps.length - 1].id : null };
  }

  /* Four paths to one prefix, as R1 in AS 65000 holds them. A and B come from the same AS. */
  const base = () => [
    { id: 'A', as: [65010, 65040], ext: true, rid: '10.0.0.11', peer: '10.0.1.6', age: 216, igp: 0 },
    { id: 'B', as: [65010, 65040], ext: true, rid: '10.0.0.12', peer: '10.0.1.2', age: 72, igp: 0 },
    { id: 'C', as: [65020, 65040], ext: false, rid: '10.0.0.2', peer: '10.0.0.2', age: 480, igp: 30 },
    { id: 'D', as: [65030, 65040], ext: false, rid: '10.0.0.3', peer: '10.0.0.3', age: 5, igp: 20 }].map(p => ({ nh: true, weight: 0, lp: 100, origin: 'igp', med: null, cluster: 0, ...p }));
  const long = (p, n) => { while (p.as.length < n) p.as.unshift(p.as[0]); while (p.as.length > n) p.as.shift(); };
  const START = {
    plain: () => {}, weight: P => { P.C.weight = 200; }, lp: P => { P.D.lp = 200; long(P.D, 5); }, nh: P => { P.D.lp = 200; long(P.D, 5); P.D.nh = false; },
    med: P => { P.B.med = 10; P.C.med = 20; P.D.med = 5; }, hot: P => { long(P.A, 4); long(P.B, 4); }, twin: P => { P.B.rid = P.A.rid; } };
  const start = name => { const l = base(); START[name](Object.fromEntries(l.map(p => [p.id, p]))); return l; };
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  /* One press on − or +. Returns false if this value isn't yours to change. */
  const EDIT = {
    nh: p => { p.nh = !p.nh; }, weight: (p, d) => { p.weight = clamp(p.weight + 100 * d, 0, 65500); }, lp: (p, d) => { p.lp = clamp(p.lp + 50 * d, 0, 1000); },
    as: (p, d) => long(p, clamp(p.as.length + d, 2, 9)), origin: (p, d) => { p.origin = ORIGIN[clamp(ORIGIN.indexOf(p.origin) + d, 0, 2)]; },
    med: (p, d) => { p.med = p.med === null ? (d > 0 ? 0 : null) : p.med + 5 * d < 0 ? null : p.med + 5 * d; },
    igp: (p, d) => (p.ext ? false : void (p.igp = clamp(p.igp + 10 * d, 10, 990))), age: (p, d) => { const L = [1, 5, 72, 216, 480, 720], i = L.indexOf(p.age); p.age = L[clamp(i + d, 0, 5)]; },
    rid: (p, d) => { p.rid = '10.0.0.' + clamp(+p.rid.split('.')[3] + d, 2, 30); }, cluster: (p, d) => (p.ext ? false : void (p.cluster = clamp(p.cluster + d, 0, 3))) };
  const edit = (p, step, d) => (EDIT[step] ? EDIT[step](p, d) !== false : false);
  const canEdit = (p, step) => edit(JSON.parse(JSON.stringify(p)), step, 1);

  /* Three paths that beat each other in a circle. A beats B on router ID, B beats C as eBGP, C beats A on MED. */
  const RING = [{ id: 'A', as: [65010, 65040], ext: true, med: 150, rid: '10.0.0.11', peer: '10.0.1.2', igp: 0 }, { id: 'B', as: [65020, 65040], ext: true, med: 200, rid: '10.0.0.12', peer: '10.0.1.6', igp: 0 },
    { id: 'C', as: [65010, 65040], ext: false, med: 100, rid: '10.0.0.3', peer: '10.0.0.3', igp: 10 }].map(p => ({ nh: true, weight: 0, lp: 100, origin: 'igp', cluster: 0, age: 1, ...p }));
  function medOrder({ first, mode }) {
    const ids = ['A', 'B', 'C'], i = ids.indexOf(first), came = [0, 1, 2].map(k => ids[(i + k) % 3]), list = [...came].reverse(), P = id => RING.find(p => p.id === id), rounds = [];
    const duel = (a, b, group) => { const d = decide([P(a), P(b)], { med: mode === 'always' ? 'always' : 'same', noAge: true }); rounds.push({ a, b, best: d.best, lost: d.best === a ? b : a, by: d.by, group }); return d.best; };
    let best;
    if (mode === 'det') { const g = list.filter(x => nas(P(x)) === 65010); best = duel(duel(g[0], g[1], 65010), 'B'); } else best = duel(duel(list[0], list[1]), list[2]);
    return { came, list, rounds, best };
  }
  const api = { ORIGIN, OS, STEP, ORDER, RING, decide, start, edit, canEdit, medOrder, medOf, nas };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BgpPath = api;
})(typeof self !== 'undefined' ? self : this);
