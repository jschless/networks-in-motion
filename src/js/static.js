/* Static routes and route choice. No drawing code.
   rib(): sources offer one prefix, one gets in. next(): what a static route's next hop resolves to. float(): a floating static on a site with two uplinks. */
(function (root) {
  const PREFIX = '10.0.20.0/24', ORDER = ['ebgp', 'ospf', 'eigrp', 'static', 'connected'];
  const SRC = {
    connected: { name: 'Connected', node: 'R1', via: null, code: 'C', metric: 0 },
    static: { name: 'Static', node: 'R2', via: '10.0.12.2', n: 2, code: 'S', metric: 0 },
    ospf: { name: 'OSPF', node: 'R3', via: '10.0.13.3', n: 3, code: 'O', metric: 20 },
    eigrp: { name: 'EIGRP', node: 'R4', via: '10.0.14.4', n: 4, code: 'D', metric: 3072 },
    ebgp: { name: 'eBGP', node: 'R5', via: '10.0.15.5', n: 5, code: 'B', metric: 0 } };
  /* A missing source is one the platform doesn't run. */
  const VENDOR = {
    ios: { name: 'IOS XE', word: 'distance', dist: { connected: 0, static: 1, ebgp: 20, eigrp: 90, ospf: 110 } },
    junos: { name: 'Junos', word: 'preference', dist: { connected: 0, static: 5, ospf: 10, ebgp: 170 } },
    eos: { name: 'Arista EOS', word: 'distance', dist: { connected: 0, static: 1, ospf: 110, ebgp: 200 } } };
  const WAITS = { static: 'in the configuration', ospf: 'in the link-state database', eigrp: 'in the EIGRP topology table', ebgp: 'in the BGP table' };

  /* Lowest distance wins. Connected can't be beaten. On a tie IOS compares the default distances. Other platforms' tie rules aren't modeled. */
  function choose(vendor, list, dist) {
    if (!list.length) return { best: null, tie: [] };
    const low = Math.min(...list.map(s => dist[s])), top = list.filter(s => dist[s] === low);
    if (top.length === 1) return { best: top[0], tie: [] };
    if (top.includes('connected')) return { best: 'connected', tie: [] };
    if (vendor === 'ios') return { best: [...top].sort((a, b) => VENDOR.ios.dist[a] - VENDOR.ios.dist[b])[0], tie: top };
    return { best: null, tie: top };
  }
  /* o = { vendor, on: [source], dist: { source: number } } */
  function rib(o) {
    const V = VENDOR[o.vendor], w = V.word, dist = { ...V.dist, ...o.dist, connected: 0 }, has = s => V.dist[s] !== undefined, list = ORDER.filter(s => o.on.includes(s) && has(s)), ev = [];
    let offered = [], now = { best: null, tie: [] };
    const N = s => ({ static: 'the static route', connected: 'the connected route' }[s] || SRC[s].name), Cap = x => x.replace(/^the/, 'The'), copy = s => (s === 'static' || s === 'connected' ? N(s) : N(s) + '’s copy'), wait = s => (o.vendor === 'junos' ? 'in the same table, not marked active' : WAITS[s]);
    const from = s => (s === 'connected' ? `R1’s own interface in ${PREFIX} comes up` : s === 'static' ? `You configure a static route to ${PREFIX} through R2` : `${SRC[s].node} advertises ${PREFIX} in ${N(s)}`);
    const add = (src, kind, next, note) => { ev.push({ src, kind, was: now.best, best: next.best, tie: next.tie, offered: [...offered], note }); now = next; };
    for (const s of list) {
      offered = [...offered, s]; const was = now.best, next = choose(o.vendor, offered, dist), start = `${from(s)}, with ${w} ${dist[s]}. `;
      let end;
      if (next.tie.length && !next.best) end = `Now ${next.tie.map(N).join(' and ')} tie at ${dist[next.tie[0]]}. ${V.name} has its own rule for that, and this figure doesn’t model it. Avoid ties.`;
      else if (next.tie.includes(s) && next.tie.length > 1) end = `That is a tie between ${next.tie.map(N).join(' and ')}. IOS then compares their default distances, so ${N(next.best)} wins.`;
      else if (!was && next.best === s) end = offered.length === 1 ? 'Nobody else has offered this prefix yet, so it goes into the routing table.' : `It is lower than the others, so it goes into the routing table.`;
      else if (next.best === s) end = `That beats ${N(was)} at ${dist[was]}. R1 replaces the route, and ${copy(was)} waits ${wait(was)}.`;
      else end = `${Cap(N(next.best))} has ${dist[next.best]}, which is lower. The new route waits ${wait(s)}, and R1 doesn’t use it.`;
      add(s, 'offer', next, start + end);
    }
    if (now.best) {
      const gone = now.best; offered = offered.filter(s => s !== gone); const next = choose(o.vendor, offered, dist);
      add(gone, 'lost', next, `${gone === 'connected' ? 'R1’s interface goes down' : gone === 'static' ? 'The interface to R2 goes down, and the static route leaves with it' : `${SRC[gone].node} withdraws the route`}. ` + (next.best ? `${Cap(N(next.best))} was next in line with ${dist[next.best]}, so it goes in now.` : next.tie.length ? `${Cap(next.tie.map(N).join(' and '))} are left with the same ${w}, and this figure doesn’t model that tie.` : `Nobody else offers ${PREFIX}, so R1 falls back to a shorter prefix if one covers it, or drops the packet.`));
    }
    if (!ev.length) ev.push({ src: null, kind: 'none', was: null, best: null, tie: [], offered: [], note: `Nobody offers ${PREFIX}. Turn on a source.` });
    return { o, V, dist, has, ev, state: (s, e) => (!has(s) ? 'not on ' + V.name : e.best === s ? 'in use' : e.offered.includes(s) ? (e.tie.includes(s) && !e.best ? 'tie' : 'waits') : e.kind === 'lost' && e.src === s ? 'gone' : o.on.includes(s) ? 'not yet' : 'off') };
  }

  /* ---- Next hop, exit interface or both ---- */
  const DEST = '10.0.9.0/24', D1 = '10.0.9.10', D2 = '10.0.9.11';
  const FORM = {
    nh: { cmd: 'ip route 10.0.9.0 255.255.255.0 10.0.12.2', show: `${DEST} [1/0] via 10.0.12.2` },
    if: { cmd: 'ip route 10.0.9.0 255.255.255.0 GigabitEthernet0/1', show: `${DEST} is directly connected, GigabitEthernet0/1` },
    both: { cmd: 'ip route 10.0.9.0 255.255.255.0 GigabitEthernet0/1 10.0.12.2', show: `${DEST} [1/0] via 10.0.12.2, GigabitEthernet0/1` } };
  /* o = { form: 'nh' | 'if' | 'both', cond: 'ok' | 'proxy' | 'down' } */
  function next(o) {
    const { form } = o, down = o.cond === 'down', ev = [], arp = {}, known = {};
    const primary = !down || form === 'nh', via = !down ? 'R2' : form === 'nh' ? 'R4' : 'R3';
    const add = (kind, note, x = {}) => ev.push({ kind, note, ...x, arp: { ...arp }, known: { ...known } });
    if (down) add('fault', form === 'nh' ? 'Gi0/1 goes down, and 10.0.12.0/24 leaves the table. The static route names only the address 10.0.12.2, so R1 looks for another way to reach it.' : 'Gi0/1 goes down. The static route names that interface, so it leaves the table at once. The floating route through R3 takes its place.');
    [D1, D2].forEach((dst, i) => {
      const first = i === 0, seq = i + 1;
      if (form === 'if' && !down) known.hop = `${dst} itself`; else known.hop = { R2: '10.0.12.2', R3: '10.0.13.3', R4: '10.0.12.2' }[via];
      known.route = primary ? 'static, distance 1' : 'floating, distance 250'; known.port = form === 'nh' && first ? 'not known yet' : { R2: 'Gi0/1', R3: 'Gi0/2', R4: 'Gi0/3' }[via]; known.dst = dst;
      const last = primary ? (form === 'nh' ? 'The route gives a next hop, 10.0.12.2, but no interface.' : form === 'if' ? 'The route says that the whole subnet is directly attached to Gi0/1, so R1 will look for the destination itself on that wire.' : 'The route gives both the next hop and the interface, so one lookup is enough.') : 'The match is the floating route: Gi0/2, next hop 10.0.13.3.';
      add('look', first ? `A sends a packet to ${dst}. ${last}` : `A sends a packet to a second server, ${dst}. ${form === 'if' && !down ? 'R1 looks for this address on the wire as well.' : 'It matches the same route, with the same next hop.'}`);
      if (form === 'nh' && first) { known.port = down ? 'Gi0/3' : 'Gi0/1'; add('look2', down ? 'The second lookup finds 10.0.12.2 under the default route, 0.0.0.0/0 through R4. That counts as an answer, so the static route stays in the table and the floating route stays out.' : 'So R1 looks up the next hop as well. 10.0.12.2 is in the connected subnet 10.0.12.0/24, on Gi0/1. This is a recursive lookup.'); }
      const ask = down ? null : form === 'if' ? dst : '10.0.12.2';
      if (ask && !arp[ask]) {
        const mute = form === 'if' && o.cond === 'proxy';
        add('arpq', form === 'if' ? `R1 broadcasts an ARP request on Gi0/1 for ${ask}, an address that isn’t on this link.${mute ? ' R2 doesn’t run proxy ARP, so it ignores a question about somebody else’s address.' : ''}` : `R1 broadcasts an ARP request on Gi0/1 for its next hop, ${ask}.`, { from: 'R1', to: 'R2', ip: ask, dead: mute });
        if (mute) { arp[ask] = 'Incomplete'; add('drop', `Nobody answers, so R1 drops the packet. The route looks perfect, but the ARP table says Incomplete for ${ask}.`, { from: 'R1', to: 'R2', dst, seq, lost: true }); return; }
        arp[ask] = 'R2';
        add('arpr', form === 'if' ? `R2 has a route to ${ask} and runs proxy ARP, so it answers with its own MAC address. R1 believes that ${ask} is R2.${first ? '' : ' That is a second ARP entry, and every further destination will add another.'}` : `R2 answers for its own address. This one entry will serve every destination behind R2.`, { from: 'R2', to: 'R1', ip: ask });
      }
      add('send', `R1 sends the packet to ${via} in a frame for ${via}’s MAC address.${!first && !down && form !== 'if' ? ' No new ARP request was needed.' : ''}`, { from: 'R1', to: via, dst, seq });
      if (via === 'R4') add('drop', `R4 is the way to the Internet and has no route to ${dst}. It drops the packet. ${first ? 'R3 could have delivered it, but its route never got into the table.' : 'Name the interface as well as the next hop, and this can’t happen.'}`, { from: 'R4', to: 'net', dst, seq, lost: true });
      else add('send', `${via} is connected to ${DEST} and delivers the packet.${first ? '' : down ? ' The failover worked.' : form === 'if' ? ' It works, but R1 now depends on R2’s proxy ARP and on one cache entry per destination.' : ''}`, { from: via, to: 'B', dst, seq });
    });
    const works = !ev.some(e => e.lost);
    return { o, ev, works, via, primary, down };
  }

  /* ---- Floating static on two uplinks ---- */
  const FAULT = 4.4, FREQ = 5, FIRST = 2, TIMEOUT = 1, DOWN = 6, UP = 10, TX = 0.3, MULT = 3, TARGET = '10.0.99.1';
  const PATH = { R2: ['A', 'R1', 'S1', 'R2', 'R4', 'B'], R3: ['A', 'R1', 'R3', 'R4', 'B'] }, DEAD = { near: ['R1', 'S1'], far: ['S1', 'R2'], core: ['R2', 'R4'] };
  /* o = { fault: 'near' | 'far' | 'core', track: 'none' | 'bfd' | 'sla' | 'loose' }. loose: the probe isn't pinned to the primary path. */
  function float(o) {
    const sla = o.track === 'sla' || o.track === 'loose', loops = o.track === 'loose' && o.fault !== 'near', end = loops ? 46 : sla ? 26 : 16;
    const q = [], notes = [], routes = [], probes = [], track = [], pings = [], bfd = []; let n = 0, now = 0, rawUp = true, timer = null, trackUp = true, link = true;
    const at = (t, fn) => { q.push({ t, k: n++, fn }); q.sort((a, b) => a.t - b.t || a.k - b.k); };
    const say = text => { const l = notes[notes.length - 1]; if (l && Math.abs(l.t - now) < 0.01) l.text = text; else notes.push({ t: now, text }); };
    const via = () => routes[routes.length - 1].via, good = p => p === 'R3' || now < FAULT;
    const install = () => { const v = link && trackUp ? 'R2' : 'R3'; if (!routes.length || via() !== v) routes.push({ t: now, via: v }); };
    const mark = state => { if (track[track.length - 1]?.state !== state) track.push({ t: now, state }); };
    install(); mark('Up');
    const what = { none: 'Nothing watches the path.', bfd: 'R1 and R2 exchange BFD packets every 300 ms.', sla: `R1 pings ${TARGET}, beyond the provider, every ${FREQ} seconds over the primary path.`, loose: `R1 pings ${TARGET} every ${FREQ} seconds, but nothing pins the probe to the primary path.` }[o.track];
    say(`The default route goes through R2. The backup through R3 has distance 250 and waits in the configuration. ${what}`);

    at(FAULT, () => {
      if (o.fault === 'near') { link = false; install(); return say(`R1’s own link fails. The interface goes down, so the route that uses it leaves the table and the backup goes in. ${o.track === 'none' ? 'A plain floating static route handles this one well.' : 'R1 didn’t need tracking for that.'}`); }
      const where = o.fault === 'far' ? 'The link between S1 and R2 fails. R1’s own port stays up, because S1 is still there.' : 'The link between R2 and R4 fails, inside the provider’s network. R2 still answers R1.';
      say(where + ({ none: ' Nothing tells R1, so its route stays and every ping is lost.', bfd: o.fault === 'far' ? ' R2’s BFD packets stop arriving.' : ' BFD only checks R2, so it sees nothing wrong.' }[o.track] || ' The next probe will notice.'));
    });
    if (o.track === 'none' && o.fault !== 'near') at(9, () => say(`R1 still sends everything to R2. The interface is up and the ARP entry is still cached. ${o.fault === 'far' ? 'Even when that entry expires, the route stays, because a static route doesn’t check that its next hop answers.' : 'Its next hop even answers pings, so a quick check of the first hop finds nothing wrong.'}`));

    if (o.track === 'bfd') {
      let last = 0, up = true;
      const lastOf = t0 => t0 + TX * Math.floor((FAULT - t0) / TX), quiet = { R1: Infinity, R2: Infinity }; /* when each side gives up */
      if (o.fault === 'far') { quiet.R1 = +(lastOf(0.15) + TX * MULT).toFixed(3); quiet.R2 = +(lastOf(0) + TX * MULT).toFixed(3); }
      const from = (id, t0) => { for (let t = t0; t < end - 1; t = +(t + TX).toFixed(3)) at(t, () => { if ((id === 'R1' && !up) || now >= quiet[id] - 1e-6) return; const dead = now > FAULT && o.fault !== 'core', sent = !(id === 'R1' && !link); if (!sent) return; bfd.push({ t: now, from: id, state: 'Up', lost: dead }); if (id === 'R2' && !dead) last = now; }); };
      from('R1', 0); from('R2', 0.15);
      const dead = () => { up = false; trackUp = false; mark('Down'); install(); };
      if (o.fault === 'near') at(FAULT, dead);
      if (o.fault === 'far') {
        /* The detection time runs from the last packet that arrived. */
        at(quiet.R1, () => { dead(); say(`R1 last heard from R2 ${(now - last).toFixed(1)} seconds ago. Three packets are missing, so BFD goes down and takes the route with it. The backup goes in.`); });
        for (const id of ['R1', 'R2']) for (let t = quiet[id]; t < end - 1; t++) at(t, () => bfd.push({ t: now, from: id, state: 'Down', lost: true }));
      }
      if (o.fault === 'core') at(9, () => say('The BFD session is still Up, and correctly so: R1 and R2 can reach each other. BFD on this link can’t see past R2. You need a probe to something beyond the provider.'));
    }

    if (sla) {
      const result = ok => {
        if (ok === rawUp) return; rawUp = ok; const id = (timer = {});
        const back = trackUp === ok; /* the change was undone in time */
        if (back) { timer = null; return mark(ok ? 'Up' : 'Down'); }
        mark(ok ? 'Up soon' : 'Down soon');
        if (link) say(ok ? `A probe succeeds, but it took the backup path through R3 because the default route points there now. R1 believes that the primary has recovered and starts its ${UP}-second up delay.` : `The probe from ${TIMEOUT} second ago got no answer. The track object waits ${DOWN} seconds in case it was one lost packet. Pings are lost meanwhile.`);
        at(now + (ok ? UP : DOWN), () => {
          if (timer !== id) return; trackUp = ok; mark(ok ? 'Up' : 'Down'); const was = via(); install();
          if (via() !== was) say(ok ? `The delay is over and the track object goes up. The primary route returns, and it is as broken as before. Pings are lost again.` : `${pings.some(p => p.via === 'R3') ? 'The track object goes down again, and so the' : 'The track object goes down. The primary route leaves the table, and the'} backup through R3 goes in. Pings work again.`);
        });
      };
      const probe = () => { const p = o.track === 'loose' && link ? via() : 'R2', ok = good(p), x = { t: now, n: probes.length + 1, via: p, ok, sent: link }; probes.push(x); at(now + (ok ? 0.1 : TIMEOUT), () => result(ok)); };
      for (let t = FIRST; t < end - 1.5; t += FREQ) at(t, probe);
    }
    for (let t = 0.5; t < end - 2; t++) at(t, () => { const v = via(), ok = good(v), path = ok ? PATH[v] : PATH[v].slice(0, PATH[v].indexOf(DEAD[o.fault][1]) + 1); pings.push({ t: now, n: pings.length + 1, via: v, ok, path }); });
    while (q.length && q[0].t < end - 1) { const e = q.shift(); now = e.t; e.fn(); }
    now = end - 1; const lost = pings.filter(p => !p.ok).length, stuck = !pings[pings.length - 1].ok, s = `${lost} ping${lost === 1 ? ' was' : 's were'} lost`;
    say(loops ? `${s}, and the route will keep moving back and forth until someone repairs the link. Pin the probe to the primary path with a host route.` : stuck ? `${s}, and nothing here will ever change that. The backup link is fine and unused.` : lost ? `${s} before the backup took over. ${o.track === 'bfd' ? 'BFD needed about a second.' : `That is the wait for the next probe, its timeout and the ${DOWN}-second delay.${o.track === 'sla' ? ' Later probes still use the primary path, so they fail and the backup stays.' : ''}`}` : 'No pings were lost. A failure that takes the interface down is the easy case. Now move the failure farther away.');
    const look = (list, t) => { let v = list[0]; for (const x of list) if (x.t <= t + 1e-6) v = x; return v; };
    return { o, end, sla, loops, lost, stuck, notes, routes, probes, track, pings, bfd, via: t => look(routes, t).via, watch: t => look(track, t), note: t => look(notes, t).text, link: t => !(o.fault === 'near' && t >= FAULT), moved: t => routes.some(r => r.t > 0 && r.t <= t + 1e-6 && t - r.t < 2) };
  }

  const api = { PREFIX, ORDER, SRC, VENDOR, choose, rib, DEST, D1, D2, FORM, next, FAULT, FREQ, TIMEOUT, DOWN, UP, TX, MULT, TARGET, PATH, DEAD, float };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Statics = api;
})(typeof self !== 'undefined' ? self : this);
