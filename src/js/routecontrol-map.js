/* A route map as a program: prefix lists with ge and le, entries in order, first match decides, implicit deny. No drawing code. */
(function (root) {
  const num = ip => ip.split('.').reduce((a, x) => a * 256 + +x, 0), cut = (n, len) => Math.floor(n / 2 ** (32 - len)), parse = p => { const [a, l] = p.split('/'); return { net: num(a), len: +l }; };
  /* One prefix list line. The address must lie inside the line's prefix. The length must be equal, or in the range that ge and le open. */
  const range = l => { const { len } = parse(l.prefix); return l.ge || l.le ? [l.ge || len, l.le || 32] : [len, len]; };
  const lineHits = (l, prefix) => { const a = parse(l.prefix), b = parse(prefix), [lo, hi] = range(l); return b.len >= a.len && cut(b.net, a.len) === cut(a.net, a.len) && b.len >= lo && b.len <= hi; };
  const inside = (l, prefix) => { const a = parse(l.prefix), b = parse(prefix); return b.len >= a.len && cut(b.net, a.len) === cut(a.net, a.len); };
  const listTest = (list, prefix) => { const l = list.find(x => lineHits(x, prefix)); return l ? { act: l.act, seq: l.seq } : { act: 'deny', seq: null }; };
  const lineText = l => `${l.act} ${l.prefix}${l.ge ? ' ge ' + l.ge : ''}${l.le ? ' le ' + l.le : ''}`;

  const ROUTES = [{ p: '10.2.1.0/24', tag: 0, about: 'a site' }, { p: '10.2.9.0/24', tag: 0, about: 'the guest network' }, { p: '10.2.1.128/25', tag: 0, about: 'half of a site' }, { p: '10.2.0.0/16', tag: 0, about: 'the whole block' }, { p: '10.2.7.0/24', tag: 110, about: 'a route that came from OSPF' }, { p: '0.0.0.0/0', tag: 0, about: 'the default route' }];
  const SIZES = { exact: {}, le24: { le: 24 }, ge24: { ge: 24 }, le32: { le: 32 } }, ENTRIES = { tag: { act: 'deny', tag: 110 }, sites: { act: 'permit', list: 'SITES', set: 'tag 90, metric 50' }, dflt: { act: 'permit', list: 'DEFAULT', set: 'tag 90' }, rest: { act: 'permit', set: 'tag 90' } };
  function build({ order = ['tag', 'sites', 'dflt'], acts = {}, size = 'le24', wide = false } = {}) {
    const lists = { SITES: [{ seq: 5, act: 'deny', prefix: '10.2.9.0/24' }, { seq: 10, act: 'permit', prefix: '10.2.0.0/16', ...SIZES[size] }], DEFAULT: [{ seq: 5, act: 'permit', prefix: '0.0.0.0/0', ...(wide ? { le: 32 } : {}) }] };
    return { lists, entries: order.map((id, i) => ({ id, seq: (i + 1) * 10, ...ENTRIES[id], ...(acts[id] ? { act: acts[id] } : {}) })) };
  }
  /* tests: one per entry tried, with the reason. seq null: nothing matched, and the implicit deny decides. */
  function walk(map, r) {
    const tests = [];
    for (const e of map.entries) {
      let ok = true, why = 'no match clause, so everything matches';
      if (e.tag !== undefined) { ok = r.tag === e.tag; why = `tag is ${r.tag}`; }
      if (e.list) { const list = map.lists[e.list], t = listTest(list, r.p), l = list.find(x => x.seq === t.seq), near = list.find(x => x.act === 'permit' && inside(x, r.p)); ok = t.act === 'permit'; why = ok ? `${e.list} line ${t.seq} permits it` : t.seq ? `${e.list} line ${t.seq} denies it: ${lineText(l).replace('deny ', '')}` : near ? `it is inside ${near.prefix}, but a /${parse(r.p).len} has the wrong length` : `not in ${e.list}`; tests.push({ seq: e.seq, id: e.id, ok, why, inner: !ok && !!t.seq, len: !ok && !t.seq && !!near }); } else tests.push({ seq: e.seq, id: e.id, ok, why });
      if (ok) return { tests, seq: e.seq, id: e.id, act: e.act, set: e.act === 'permit' ? e.set : null };
    }
    return { tests, seq: null, id: null, act: 'deny', set: null };
  }
  function note(map, r) {
    const w = walk(map, r), n = w.tests, last = n[n.length - 1], e = map.entries.find(x => x.seq === w.seq), missed = n.filter(t => !t.ok), odd = missed.find(t => t.inner) || missed.find(t => t.len), name = `${r.p}, ${r.about},`;
    const slip = !odd ? '' : odd.inner ? ` Entry ${odd.seq} doesn’t apply, because a deny inside a prefix list only means “not this one”.` : ` Entry ${odd.seq} doesn’t apply: ${odd.why}.`;
    if (!e) return `${name} matches no entry.${slip} The invisible deny at the end drops it.`;
    const because = e.list ? last.why : e.tag !== undefined ? `its ${last.why}` : 'that entry has no match clause and takes everything';
    return `${name} stops at entry ${e.seq}: ${because}. ${w.act === 'permit' ? `It goes into OSPF with ${w.set.replace(', metric', ' and metric')}.` : 'The entry says deny, so it isn’t redistributed.'}${slip}`;
  }
  const api = { ROUTES, SIZES, ENTRIES, lineHits, listTest, lineText, build, walk, note };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RoutecontrolMap = api;
})(typeof self !== 'undefined' ? self : this);
