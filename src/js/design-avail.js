/* Expected minutes per year in which one user in a closet is cut off, by layer and by cause. Independent failures, constant rates. */
(function (root) {
  const YEAR = 8766, MIN = YEAR * 60, MTBF = 200000, FAILOVER = 10 / 60, RELOADS = 2, RELOAD = 5, SHARED = 0.05;
  const CAUSE = { alone: 'It fails and is replaced', both: 'Both fail by chance', shared: 'One fault takes both', over: 'Failovers', plan: 'Upgrades' };
  /* kind: one switch, two separate switches, or a virtual pair with one control plane. */
  function layer(kind, { repair, shared, plan }) {
    const u = repair / (MTBF + repair), x = { alone: 0, both: 0, shared: 0, over: 0, plan: 0 };
    if (kind === 'one') { x.alone = u * MIN; if (plan) x.plan = RELOADS * RELOAD; }
    else { const b = shared ? SHARED : 0; x.both = ((1 - b) * u) ** 2 * MIN; x.shared = b * u * MIN; x.over = (2 * YEAR / MTBF) * FAILOVER; if (plan && kind === 'virtual') x.plan = RELOADS * RELOAD; }
    return { kind, u, ...x, sum: Object.values(x).reduce((a, b) => a + b, 0) };
  }
  function build({ dist = 'two', repair = 4, shared = true, plan = false } = {}) {
    const o = { repair, shared, plan }, L = [{ id: 'access', name: 'Access switch', ...layer('one', o) }, { id: 'dist', name: 'Distribution', ...layer(dist, o) }, { id: 'core', name: 'Core', ...layer('two', o) }], sum = L.reduce((s, x) => s + x.sum, 0);
    return { layers: L, sum, part: 1 - sum / MIN, o: { ...o, dist } };
  }
  const pct = (a, n = 4) => `${(a * 100).toFixed(n)}%`, mins = m => (m === 0 ? '0' : m < 0.01 ? 'under 1 s' : m < 1 ? `${Math.round(m * 60)} s` : m < 120 ? `${+m.toFixed(1)} min` : `${(m / 60).toFixed(1)} h`);
  const big = x => Object.keys(CAUSE).reduce((a, b) => (x[b] > x[a] ? b : a));
  function say(m, id) {
    const x = m.layers.find(l => l.id === id), KIND = { one: 'one switch', two: 'two switches', virtual: 'a virtual pair' };
    if (id === 'access') return `The closet has one switch. It fails once in ${Math.round(MTBF / YEAR)} years on average and stays down for ${m.o.repair} hours, which is ${mins(x.alone)} a year.${m.o.plan ? ` Two upgrades add ${mins(x.plan)}.` : ''}`;
    if (x) return `The ${id === 'core' ? 'core' : 'distribution'} has ${KIND[x.kind]}: ${mins(x.sum)} a year. ${x.kind === 'one' ? 'That is as much as the closet, but everyone in the block pays it.' : x.plan ? 'Almost all of it is upgrades, because one reload takes both members.' : m.o.shared ? `Both failing by chance adds ${mins(x.both)}. Nearly all of it is the one fault in twenty that takes both.` : `Both failing by chance adds ${mins(x.both)}, so what is left is failover time.`}`;
    const top = m.layers.reduce((a, b) => (b.sum > a.sum ? b : a)), even = m.layers.filter(l => l.sum > 0.9 * top.sum).length > 1;
    return `Together: ${mins(m.sum)} a year, or ${pct(m.part)}. ${even ? 'The access switch and the distribution cost the same.' : `The access switch causes ${m.layers[0].sum / m.sum > 0.99 ? 'nearly all' : Math.round((100 * m.layers[0].sum) / m.sum) + '%'} of it, so a third core switch would change nothing.`}`;
  }
  const NINES = [0.999, 0.9999, 0.99999].map(a => ({ a, min: (1 - a) * MIN }));
  const api = { YEAR, MIN, MTBF, FAILOVER, RELOADS, RELOAD, SHARED, CAUSE, layer, build, pct, mins, big, say, NINES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DesignAvail = api;
})(typeof self !== 'undefined' ? self : this);
