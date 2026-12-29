/* A five-router, three-area network and every LSA in it. Every interface costs 10, every loopback 1.
   Area 1: R1, R2, R3 on one Ethernet segment, R3 is the DR. Area 0: R3-R4. Area 2: R4-R5.
   R1 redistributes 203.0.113.0/24. R5 redistributes 198.51.100.0/24. */
(function (root) {
  const RID = { R1: '1.1.1.1', R2: '2.2.2.2', R3: '3.3.3.3', R4: '4.4.4.4', R5: '5.5.5.5' };
  const NAME = Object.fromEntries(Object.entries(RID).map(([k, v]) => [v, k]));
  const M24 = '255.255.255.0', M32 = '255.255.255.255', ZERO = '0.0.0.0';
  const IN = { 1: ['R1', 'R2', 'R3'], 0: ['R3', 'R4'], 2: ['R4', 'R5'] };
  const lan = r => ({ t: 2, id: '10.1.0.3', data: '10.1.0.' + r[1], m: 10 });
  const p2p = (net, me, to) => [{ t: 1, id: RID[to], data: `${net}.${me[1]}`, m: 10 }, { t: 3, id: net + '.0', data: M24, m: 10 }];
  const loop = r => ({ t: 3, id: RID[r], data: M32, m: 1 });

  function lsdb(kind = 'normal') {
    const stub = kind === 'stub' || kind === 'tstub', nssa = kind === 'nssa', total = kind === 'tstub';
    const opt = a => (a !== 2 ? 2 : stub ? 0 : nssa ? 8 : 2), out = [];
    const add = (type, id, from, area, x = {}) => out.push({ key: [type, id, from, area].join('/'), type, id, adv: RID[from], from, area, opts: area === null ? 2 : opt(area), ...x });
    /* Type 1: one per router per area. */
    const ext5 = !stub;
    add(1, RID.R1, 'R1', 1, { asbr: true, links: [lan('R1'), loop('R1')] });
    add(1, RID.R2, 'R2', 1, { links: [lan('R2'), loop('R2')] });
    add(1, RID.R3, 'R3', 1, { abr: true, links: [lan('R3')] });
    add(1, RID.R3, 'R3', 0, { abr: true, links: [...p2p('10.0.34', 'R3', 'R4'), loop('R3')] });
    add(1, RID.R4, 'R4', 0, { abr: true, asbr: nssa, links: [...p2p('10.0.34', 'R4', 'R3'), loop('R4')] });
    add(1, RID.R4, 'R4', 2, { abr: true, asbr: nssa, links: p2p('10.2.45', 'R4', 'R5') });
    add(1, RID.R5, 'R5', 2, { asbr: ext5, links: [...p2p('10.2.45', 'R5', 'R4'), loop('R5')] });
    /* Type 2: one, from the DR. */
    add(2, '10.1.0.3', 'R3', 1, { mask: M24, routers: [RID.R3, RID.R1, RID.R2] });
    /* Type 3: each ABR re-advertises prefixes into the area that lacks them. */
    const sum = (from, area, list) => list.forEach(([id, mask, metric]) => add(3, id, from, area, { mask, metric }));
    const area1 = [['10.1.0.0', M24, 10], [RID.R1, M32, 11], [RID.R2, M32, 11]], area2 = [['10.2.45.0', M24, 10], [RID.R5, M32, 11]];
    const far = l => l.map(([i, m, c]) => [i, m, c + 10]);
    sum('R3', 0, area1); sum('R4', 0, area2);
    sum('R3', 1, [['10.0.34.0', M24, 10], [RID.R3, M32, 1], [RID.R4, M32, 11], ...far(area2)]);
    if (stub) sum('R4', 2, [[ZERO, ZERO, 1]]);
    if (!total) sum('R4', 2, [['10.0.34.0', M24, 10], [RID.R4, M32, 1], [RID.R3, M32, 11], ...far(area1)]);
    /* Type 4: how to reach an ASBR in another area. */
    const asbr = (target, from, area, metric) => add(4, RID[target], from, area, { mask: ZERO, metric });
    asbr('R1', 'R3', 0, 10);
    if (kind === 'normal') { asbr('R1', 'R4', 2, 20); asbr('R5', 'R4', 0, 10); asbr('R5', 'R3', 1, 20); }
    if (nssa) asbr('R4', 'R3', 1, 10);
    /* Types 5 and 7. */
    add(5, '203.0.113.0', 'R1', null, { mask: M24, metric: 20, fwd: ZERO });
    if (kind === 'normal') add(5, '198.51.100.0', 'R5', null, { mask: M24, metric: 20, fwd: ZERO });
    if (nssa) {
      add(7, '198.51.100.0', 'R5', 2, { mask: M24, metric: 20, fwd: RID.R5 });
      add(5, '198.51.100.0', 'R4', null, { mask: M24, metric: 20, fwd: RID.R5 });
    }
    return out;
  }

  /* Where one LSA goes. On the segment, updates go to the DR first and the DR repeats them. */
  function flood(L, kind) {
    const inArea = a => (L.area === null ? a !== 2 || kind === 'normal' : a === L.area);
    const ways = { R1: [['R3', 1]], R2: [['R3', 1]], R3: [['R1', 1], ['R2', 1], ['R4', 0]], R4: [['R3', 0], ['R5', 2]], R5: [['R4', 2]] };
    const at = { [L.from]: 0 }, hops = [], q = [L.from];
    while (q.length) { const r = q.shift();
      for (const [to, area] of ways[r]) if (at[to] === undefined && inArea(area)) { at[to] = at[r] + 1; hops.push({ from: r, to, area, step: at[r] }); q.push(to); } }
    return { at, hops, areas: [1, 0, 2].filter(inArea) };
  }
  /* What one router stores, grouped by area as its database is. Externals sit outside any area. */
  const held = (db, r, kind) => db.filter(L => (L.area === null ? flood(L, kind).at[r] !== undefined : IN[L.area].includes(r)));

  const api = { RID, NAME, IN, lsdb, flood, held };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Areas = api;
})(typeof self !== 'undefined' ? self : this);
