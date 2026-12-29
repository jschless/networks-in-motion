/* LSA types and areas. Chapter 2 uses it with a normal area, chapter 4 with the area type as a control. */
{
  const { ROUTERS, LINKS, spf, cutLink, adjacency, RID, nodes, hosts, names, dur, routeLines } = OspfFig;
  const { Topology, Ladder, Player, Inspector, setHTML, table, cli, choices } = Kit;
  const $ = id => document.getElementById(id);
  const build = (name, look, key, kind) => {
    const fig = Kit.mount(name, { tall: true, side: `<div class="side"><h4 id="${name}-dbh"></h4><div class="db" id="${name}-db"></div></div>` });
    if (!fig) return;
    const { lsdb, flood, held, IN, RID: ID, NAME } = Areas, RS = Object.keys(ID), STEP = 1.5, SHORT = { 1: 'Router', 2: 'Network', 3: 'Summary', 4: 'ASBR sum.', 5: 'External', 7: 'NSSA ext.' };
    const s = { kind: 'normal', look: 'R5', key: null };
    const player = fig.player;
    let db, hopPick = null;
    const wire = new Inspector($((name + '-wire')), name, k => { player.pause(); hopPick = +k; player.show(); });
    const nodes = { R1: { x: 0.17, y: 0.27, up: 1 }, R2: { x: 0.17, y: 0.77 }, R3: { x: 0.4, y: 0.52 }, R4: { x: 0.64, y: 0.52 }, R5: { x: 0.84, y: 0.52 } };
    const links = [['R1', 'SW'], ['R2', 'SW'], ['SW', 'R3'], ['R3', 'R4'], ['R4', 'R5']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Topology($((name + '-stage')), { nodes, links, hosts: [{ id: 'SW', x: 0.27, y: 0.52 }, { id: 'X', at: 'R1', x: 0.05, y: 0.27 }, { id: 'Y', at: 'R5', x: 0.955, y: 0.52 }],
      zones: [{ id: '1', label: 'Area 1', x0: 0, x1: 0.4 }, { id: '0', label: 'Area 0', x0: 0.4, x1: 0.64 }, { id: '2', label: 'Area 2', x0: 0.64, x1: 1 }],
      onNode: id => { s.look = id; const mine = held(db, id, s.kind); if (!mine.some(L => L.key === s.key)) s.key = mine[0].key; load('end'); }, onPacket: k => { player.pause(); hopPick = +k; player.show(); } });
    const cidr = L => L.id + (L.mask === '255.255.255.0' ? '/24' : L.mask === '0.0.0.0' && L.type === 3 ? '/0' : '/32');
    const area = a => (a === null ? 'domain' : 'area ' + a);
    const says = L => ({
      1: () => `${L.from} lists its own links in area ${L.area}: ${L.links.map(k => ['', 'router ' + NAME[k.id], 'the shared segment', 'subnet ' + k.id][k.t]).join(', ')}.${L.abr ? ' The B flag marks it as an ABR.' : ''}${L.asbr ? ' The E flag marks it as an ASBR.' : ''}`,
      2: () => `R3 is the DR, so it speaks for the shared segment and lists the routers on it. Without this LSA, each of the three would have to list both of the others.`,
      3: () => (L.id === '0.0.0.0' ? 'R4 tells area 2 to send anything it doesn’t recognize to R4. A stub area needs this, because it never sees external routes.' : `${L.from} says it can reach ${cidr(L)} at cost ${L.metric}. It doesn’t say how, so routers in area ${L.area} can’t see the topology behind it.`),
      4: () => `${L.from} tells area ${L.area} how to reach ${NAME[L.id]}, which redistributes outside routes. Without it, a router in area ${L.area} would know the outside network but not where that ASBR is.`,
      5: () => (L.fwd !== '0.0.0.0' ? 'R4 has translated R5’s type 7 into a type 5 so the rest of the domain can use it. The forwarding address still points to R5.' : `${L.from} redistributes ${cidr(L)} from outside OSPF. ABRs pass this LSA along unchanged.`),
      7: () => 'R5 brings in an outside route, but an NSSA doesn’t allow type 5. It writes a type 7 instead and sets the P bit to ask the ABR to translate it.' })[L.type]();
    const ends = L => { const f = flood(L, s.kind);
      if (L.area !== null) { const edge = IN[L.area].filter(r => r === 'R3' || r === 'R4');
        return ` It stops at the edge of area ${L.area}.` + (L.type === 7 ? ' R4 writes a type 5 for the other areas.' : L.type < 3 ? ` ${names(edge)} pass${edge.length > 1 ? '' : 'es'} on only the prefixes, as type 3.` : ''); }
      return f.at.R5 !== undefined ? ' It reaches every router.' : ' It stops at R4, because area 2 doesn’t accept type 5.'; };
    const blocks = { 1: ['Router Link States', 'Area'], 2: ['Net Link States', 'Area'], 3: ['Summary Net Link States', 'Area'], 4: ['Summary ASB Link States', 'Area'], 7: ['Type-7 AS External Link States', 'Area'] };
    const dbText = () => { const mine = held(db, s.look, s.kind), out = [{ text: `            OSPF Router with ID (${ID[s.look]}) (Process ID 1)` }];
      const row = L => out.push({ hot: L.key === s.key, text: `${L.id.padEnd(16)}${L.adv.padEnd(16)}${String(300 + (flood(L, s.kind).at[s.look] || 0)).padEnd(12)}0x80000001 0x${Wire.checksum(L).toString(16).toUpperCase().padStart(6, '0')}${L.type === 1 ? ' ' + L.links.length : ''}` });
      const block = (title, l, one) => { if (!l.length) return; out.push({ text: '' }, { text: '                ' + title }, { text: '' }, { text: 'Link ID         ADV Router      Age         Seq#       Checksum' + (one ? ' Link count' : '') }); l.forEach(row); };
      for (const a of [0, 1, 2]) for (const t of [1, 2, 3, 4, 7]) block(`${blocks[t][0]} (Area ${a})`, mine.filter(L => L.area === a && L.type === t), t === 1);
      block('Type-5 AS External Link States', mine.filter(L => L.area === null));
      return cli(s.look, 'show ip ospf database', out); };
    const load = at => {
      hopPick = null;
      const L = db.find(x => x.key === s.key), f = flood(L, s.kind), T = (Math.max(...Object.values(f.at)) + 1) * STEP;
      const lanes = RS.map(r => ({ label: r, segs: f.at[r] === undefined ? [{ a: 0, b: T, kind: 'gap', text: 'never sees it' }] : [{ a: f.at[r] * STEP, b: T, kind: 'done', text: r === L.from ? 'writes it' : 'stores it' }], ticks: f.at[r] ? [f.at[r] * STEP] : [] }));
      const draw = (p, playing) => {
        const v = { links: {}, nodes: {}, moving: [], zones: f.areas.map(String) }, done = p >= T - 0.01;
        RS.forEach(r => { const got = f.at[r] !== undefined && p >= f.at[r] * STEP; v.nodes[r] = { sel: r === s.look, tone: got ? (r === L.from ? 'told' : 'done') : '', badge: r === L.from ? 'writes it' : got ? 'stores it' : done || f.at[r] === undefined ? 'never sees it' : '' }; });
        f.hops.forEach((h, i) => { let q = (p - h.step * STEP) / STEP; if (q < 0 || q >= 1) return;
          const seg = h.area === 1, a = seg ? (q < 0.5 ? h.from : 'SW') : h.from, b = seg ? (q < 0.5 ? 'SW' : h.to) : h.to; if (seg) q = (q % 0.5) * 2;
          v.moving.push({ kind: 'slip', key: String(i), from: a, to: b, p: 0.15 + q * 0.7, text: 'Type ' + L.type, short: 'T' + L.type }); });
        topo.update(v);
        $((name + '-say')).setAttribute('aria-live', playing ? 'off' : 'polite');
        setHTML($((name + '-say')), Kit.esc(says(L) + ends(L)));
        const list = f.hops.map((h, i) => ({ key: String(i), text: 'LS Update', sub: `${h.from} to ${h.to}, area ${h.area}${h.area === 1 && h.from !== 'R3' ? ', to the DR' : ''}` }));
        if (!playing) { const k = String(hopPick ?? Math.max(0, f.hops.findIndex(h => p < (h.step + 1) * STEP))); wire.show(list, k, () => Packets.areaHop(L, f.hops[k]), s.kind + s.key + k); }
      };
      $((name + '-dbh')).textContent = `${s.look}’s database, ${held(db, s.look, s.kind).length} LSAs`;
      const list = $((name + '-db')), top = list.scrollTop, had = list.contains(document.activeElement);
      list.innerHTML = held(db, s.look, s.kind).sort((a, b) => (a.area ?? 9) - (b.area ?? 9) || a.type - b.type).map(x => `<button type="button" data-k="${x.key}" aria-pressed="${x.key === s.key}"><b>${x.type}</b><span>${SHORT[x.type]}</span><span>${x.type < 3 || x.type === 4 ? x.id : cidr(x)}</span><span>${x.from}</span><span>${area(x.area)}</span></button>`).join('');
      list.scrollTop = top; const on = list.querySelector('[aria-pressed=true]'), y = on.offsetTop - list.offsetTop;
      if (y < list.scrollTop || y + on.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = y - 80;
      if (had) list.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true });
      setHTML($((name + '-cli')), dbText());
      player.load({ duration: T, stops: Array.from({ length: T / STEP + 1 }, (_, i) => i * STEP), lanes, axis: Array.from({ length: T / STEP }, (_, i) => ({ t: i * STEP, text: i ? `hop ${i}` : 'written' })), draw }, at === 'end' ? T : at);
    };
    $((name + '-db')).addEventListener('click', e => { const b = e.target.closest('button'); if (b) { s.key = b.dataset.k; load(0); player.play(); } });
    const setKind = k => { s.kind = k; db = lsdb(k); const mine = held(db, s.look, k); if (!mine.some(L => L.key === s.key)) s.key = (mine.find(L => L.type === 7) || mine.find(L => L.id === '0.0.0.0') || mine[0]).key; load('end'); };
    if ($(name + '-set')) choices($(name + '-set'), (n, v) => setKind(v));
    s.look = look; s.key = key; setKind(kind);
  };
  build('lsa', 'R2', '1/1.1.1.1/R1/1', 'normal');
  build('area', 'R5', '7/198.51.100.0/R5/2', 'nssa');
}
