/* How an edge finds another edge: register, ask, tunnel */
{
  const { RLOC, HOST, POOLS, find, works } = Sdaccess, fig = Kit.mount('sdaccess-find', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { to: 'printer', seen: 'new', fault: 'none', look: 'E1' }, line = text => ({ text }), time = m => (m === 1440 ? '23:59:57' : `00:${String(m - 1).padStart(2, '0')}:57`);
    const links = [['I1', 'CP1'], ['I1', 'E1'], ['I1', 'E2'], ['I1', 'B1'], ['I1', 'CC'], ['E1', 'A'], ['E2', 'P'], ['B1', 'X']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { CP1: { x: 0.5, y: 0.17, sw: 1, up: 1 }, I1: { x: 0.5, y: 0.5, sw: 1 }, E1: { x: 0.2, y: 0.62, sw: 1 }, E2: { x: 0.8, y: 0.62, sw: 1 }, B1: { x: 0.84, y: 0.27, sw: 1, up: 1 } }, hosts: [{ id: 'CC', x: 0.14, y: 0.17 }, { id: 'A', x: 0.2, y: 0.93 }, { id: 'P', x: 0.8, y: 0.93 }, { id: 'X', x: 0.96, y: 0.52 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const NAME = { register: 'Map-Register', notify: 'Map-Notify', request: 'Map-Request', reply: 'Map-Reply' };
    const o = { topo, links, model: () => { const m = find(s); if (m.s.seen !== s.seen) check('seen', m.s.seen); return m; }, scope: () => JSON.stringify([s.to, s.seen, s.fault]),
      label: (p, l) => (p.type === 'data' ? `${p.reply ? 'Ping reply' : 'Ping'}${HOST[l.from] || HOST[l.to] ? '' : ', VNI 4099'}` : `${NAME[p.type]}, ${p.h}`),
      lanes: (m, T) => [{ label: 'LISP', segs: SdaccessWalk.bars(m.steps, x => (x.phase === 'register' ? ['register', 'work'] : x.phase === 'ask' ? [x.stuck ? 'no answer' : 'ask', x.stuck ? 'gap' : 'work'] : null)) }, { label: 'Data', segs: SdaccessWalk.bars(m.steps, x => (x.phase === 'data' ? (x.stuck ? ['lost', 'gap'] : ['tunnel', 'path']) : null)) }, ...(s.fault === 'center' || s.fault === 'cp' ? [{ label: 'Fault', segs: SdaccessWalk.bars(m.steps, x => (x.state.off.length ? [`${x.state.off[0]} off`, 'gap'] : null)) }] : [])],
      paint: (v, x, was, done) => {
        const { site, cache, off } = x.state, know = e => Object.keys(cache[e]).length;
        v.links['I1-CP1'].cut = off.includes('CP1'); v.links['I1-CC'].cut = off.includes('CC');
        v.nodes = { CP1: { badge: off.includes('CP1') ? 'off' : `knows ${Object.keys(site).sort().join(' and ')}`, tone: off.includes('CP1') ? '' : 'done' }, I1: { badge: 'routes only' }, E1: { badge: '', tone: know('E1') ? 'done' : '' }, E2: { tone: know('E2') ? 'done' : '' }, B1: { badge: 'border', tone: know('B1') ? 'done' : '' } };
        for (const k in v.nodes) v.nodes[k].sel = s.look === k;
      },
      side: (x, was, done) => {
        const { cache, off } = x.state, old = done && was ? was.state.cache : cache, w = works(off), rows = [];
        for (const e of ['E1', 'E2', 'B1']) for (const h in cache[e]) { const c = cache[e][h]; rows.push({ hot: !old[e][h], cells: [`${e}: ${c.eid}`, c.neg ? 'not here, use B1' : `${RLOC[c.rloc]}, ${c.rloc}`, c.ttl === 1440 ? '24 hours' : c.ttl === 1 ? '1 minute' : `${c.ttl} minutes`] }); }
        return Kit.table(['Map cache', 'Behind', 'Keeps it for'], rows.length ? rows : [{ cells: ['empty on every edge', '', ''] }]) + '<h4>What works now</h4>' + Kit.table(['', 'Now'], Object.keys(w).map(k => ({ hot: w[k] === 'no', cells: [k, w[k]] })));
      },
      cli: (x, was) => {
        const R = s.look, { site, cache, off } = x.state, old = was ? was.state : { site: {}, cache: { E1: {}, E2: {}, B1: {} } };
        if (R === 'I1') return Kit.cli('I1', `show ip route ${HOST[s.to === 'web' ? 'X' : 'P'].ip}`, [line(s.to === 'web' ? '% Network not in table' : '% Network not in table')]) + '\n\n' + Kit.cli('I1', `show ip route ${RLOC.E2}`, [line(`Routing entry for ${RLOC.E2}/32`), line('  Known via "isis", distance 115, metric 20, type level-2')]);
        if (R === 'CP1') return Kit.cli('CP1', 'show lisp site', off.includes('CP1') ? [line('(powered off)')] : [line('# = Some registrations are sourced by reliable transport'), line(''), line('Site Name      Last      Up     Who Last             Inst     EID Prefix'), line('               Register         Registered           ID'), ...POOLS.flatMap((p, i) => { const h = i ? 'P' : 'A', e = site[h]; return [line(`${i ? '              ' : 'campus        '} never     no     --                   4099     ${p}`), ...(e ? [{ hot: !old.site[h], text: `               00:00:04  yes#   ${(RLOC[e] + ':4342').padEnd(21)}4099     ${HOST[h].ip}/32` }] : [])]; })]);
        const list = Object.values(cache[R]), rows = list.flatMap(c => [{ hot: !Object.values(old.cache[R]).some(z => z.eid === c.eid), text: `${c.eid}, uptime: 00:00:03, expires: ${time(c.ttl)}, via map-reply, ${c.neg ? 'forward-native' : 'complete'}` }, ...(c.neg ? [line('  Encapsulating to proxy ETR')] : [line('  Locator      Uptime    State  Pri/Wgt     Encap-IID'), line(`  ${RLOC[c.rloc].padEnd(12)} 00:00:03  up      10/10        -`)])]);
        return Kit.cli(R, 'show lisp instance-id 4099 ipv4 map-cache', [line(`LISP IPv4 Mapping Cache for LISP 0 EID-table vrf CAMPUS (IID 4099), ${list.length + 1} entries`), line(''), line('0.0.0.0/0, uptime: 3w2d, expires: never, via static-send-map-request'), line('  Negative cache entry, action: send-map-request'), ...rows]);
      } };
    const check = (k, v) => { $('set').querySelector(`input[name="sdaccess-find-${k}"][value="${v}"]`).checked = true; s[k] = v; };
    /* Nobody can have talked to a printer that CP1 doesn't know, so asking for that clears the cause. */
    fig.set((k, v) => { s[k] = v; if (k === 'seen' && v === 'seen') { if (s.to === 'quiet') check('to', 'printer'); if (s.fault === 'key' && s.to === 'printer') check('fault', 'none'); } SdaccessWalk.load(fig, o); player.play(); });
    SdaccessWalk.load(fig, o, { step: 4, part: 0.55 });
  }
}
