/* How a leaf finds a host in its own segment: by flooding, or from BGP */
{
  const { LEAVES, LO, VTEP, HOST, AS, learn } = Evpn, fig = Kit.mount('evpn-learn', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { mode: 'evpn', sup: 'on', b: 'known', fault: 'none', look: 'L1' };
    const links = ['S1', 'S2'].flatMap(a => LEAVES.map(b => ({ id: a + '-' + b, a, b }))).concat([['L1', 'A'], ['L2', 'B'], ['L3', 'C']].map(([a, b]) => ({ id: a + '-' + b, a, b }))), id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const topo = new Kit.Topology($('stage'), { nodes: { S1: { x: 0.33, y: 0.15, sw: 1, up: 1 }, S2: { x: 0.67, y: 0.15, sw: 1, up: 1 }, L1: { x: 0.14, y: 0.58, sw: 1 }, L2: { x: 0.5, y: 0.58, sw: 1 }, L3: { x: 0.86, y: 0.58, sw: 1 } }, hosts: [{ id: 'A', x: 0.14, y: 0.92 }, { id: 'B', x: 0.5, y: 0.92 }, { id: 'C', x: 0.86, y: 0.92 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const cisco = m => m.replace(/:/g, '').replace(/(.{4})(?=.)/g, '$1.'), big = m => m.replace(/:/g, '').toUpperCase(), name = t => (t.route ? `Type ${t.route.type}, ${t.route.type === 3 ? t.route.from : t.route.host}` : t.pk.kind === 'arp' ? `ARP ${t.pk.op === 1 ? 'request' : 'reply'}` : t.pk.reply ? 'Ping reply' : 'Ping');
    const load = at => {
      const m = learn(s), n = m.steps.length, evpn = s.mode === 'evpn', T0 = []; let T = 0;
      m.steps.forEach(x => { x.legs = Math.max(1, ...x.tracks.map(t => t.legs.length + (t.die ? 0.6 : 0))); x.d = Math.max(1.8, 0.75 * x.legs); x.a = T; T0.push(T); T += x.d; });
      const flat = m.steps.flatMap((x, i) => x.tracks.flatMap((t, j) => t.legs.map((l, k) => ({ l, t, i, j, k })).filter(o => o.l))), bgp = flat.filter(o => o.t.route).sort((a, b) => a.i - b.i || a.k - b.k), msgs = bgp.map(o => ({ ...o.l, route: o.t.route })), scope = JSON.stringify([s.mode, s.sup, s.b, s.fault]);
      const seg = (key, kind) => { const out = []; m.steps.forEach(x => { const v = x[key]; if (!v) return; const l = out[out.length - 1], bad = v === 'no reply' || v === 'answer lost', e = { a: x.a, b: x.a + x.d, kind: bad ? 'gap' : kind, text: v }; if (l && l.text === v && l.b === x.a) l.b = e.b; else out.push(e); }); return out; };
      const lanes = [{ label: 'BGP', segs: m.steps.filter(x => x.ctl).map(x => ({ a: x.a, b: x.a + x.d, kind: 'work', text: `type ${x.tracks[0].route.type}` })) }, { label: 'ARP', segs: seg('arp', 'done') }, { label: 'Ping', segs: seg('ping', 'path') }, { label: 'Result', segs: [{ a: 0, b: m.ok ? T0[n - 1] : T - 1.8 * 0.5, kind: 'wait', text: 'pending' }, m.ok ? { a: T0[n - 1], b: T, kind: 'done', text: 'works' } : { a: T - 0.9, b: T, kind: 'gap', text: 'fails' }] }];
      const draw = (t, playing) => {
        let i = m.steps.findIndex(x => t < x.a + x.d - 1e-6); const end = i < 0; if (end) i = n - 1;
        const x = m.steps[i], q = end ? 1 : Math.max(0, (t - x.a) / x.d), pos = Math.min(x.legs, (q / 0.9) * x.legs), v = { links: {}, nodes: {}, moving: [], zones: [] }, st = x.state, was = (m.steps[i - 1] || { state: { leaf: Object.fromEntries(LEAVES.map(l => [l, { flood: [], mac: {}, arp: {}, dead: [] }])), rib: [], copies: 0 } }).state;
        const done = pos >= x.legs - 0.3 || !x.tracks.length, now = done ? st : was, used = new Set();
        x.tracks.forEach((t, j) => t.legs.forEach((l, k) => {
          if (l && t.kind === 'dot' && pos >= k) used.add(id(l.from, l.to));
          if (!l || pos < k || (pos >= k + 1 && !(k === t.legs.length - 1 && !t.die && done && k + 1 >= x.legs))) return;
          const p = Math.min(1, (pos - k) / 0.9);
          v.moving.push({ kind: t.kind, key: `${i}.${j}.${k}`, from: l.from, to: l.to, p: 0.2 + 0.56 * p, text: t.text, short: t.short });
        }));
        x.tracks.forEach(t => { if (t.die && pos >= t.legs.length) v.moving.push({ kind: 'dot', lost: true, from: t.die.at, to: t.die.to, p: 0.32 }); });
        for (const l of links) { v.links[l.id] = { band: used.has(l.id) }; if (l.b.length === 1) v.links[l.id].cost = `VNI ${m.cfg[l.a].vni}`; }
        for (const l of LEAVES) v.nodes[l] = { sel: s.look === l, tone: evpn && now.leaf[l].flood.length + now.leaf[l].dead.length ? 'done' : '' };
        for (const r of ['S1', 'S2']) v.nodes[r] = { sel: s.look === r, badge: evpn ? 'reflector' : 'routes only', tone: '' };
        topo.update(v); fig.say(x.note, playing);

        const R = LEAVES.includes(s.look) ? s.look : 'L1', L = now.leaf[R], P = was.leaf[R], how = { port: 'its own port', bgp: 'BGP', tunnel: 'the outer header' };
        fig.table(Kit.table([`${R} knows`, 'Where', 'Learned from'], [{ hot: done && L.flood.join() !== P.flood.join(), cells: ['Broadcasts go to', L.flood.join(', ') || 'nobody', evpn ? 'type 3 routes' : 'typed by hand'] }, ...['A', 'B', 'C'].filter(h => L.mac[h]).map(h => ({ hot: done && !P.mac[h], cells: [`${h}, ${HOST[h].ip}`, L.mac[h].at === 'port' ? 'here' : L.mac[h].at, how[L.mac[h].how]] })), ...[...new Set(L.dead.map(d => d.from))].map(l => ({ cells: [`Routes from ${l}`, 'unusable', `no route to ${VTEP[l]}`] }))])
          + `<p class="none">Tunneled frames so far: ${now.copies}. BGP routes: ${now.rib.length}.</p>`);
        const row = (r, seen) => { const l = r.from, rd = `${LO[l]}:10`; return [{ text: ` *>i  ${r.type === 3 ? `[3][${rd}][0][32][${VTEP[l]}]/17` : `[2][${rd}][0][48][${big(HOST[r.host].mac)}][32][${HOST[r.host].ip}]/24`}`, hot: !seen }, { text: `                      ${VTEP[l]}               0    100      0 ?` }]; };
        const S = !LEAVES.includes(s.look); let out;
        if (S) out = evpn ? ['show bgp l2vpn evpn', [{ text: '     Network          Next Hop            Metric LocPrf Weight Path' }, ...now.rib.flatMap(r => row(r, was.rib.some(o => o.from === r.from && o.type === r.type && o.host === r.host)))]] : ['show bgp l2vpn evpn summary', [{ text: '% BGP not active' }]];
        else { const peers = [...new Set([...L.flood, ...Object.values(L.mac).map(x => x.at).filter(x => x !== 'port')])].sort(); out = evpn ? ['show l2vpn evpn mac vlan 10', [{ text: 'MAC Address    EVI   VLAN  ESI                      Ether Tag  Next Hop(s)' }, { text: '-------------- ----- ----- ------------------------ ---------- ---------------' }, ...Object.keys(L.mac).sort().map(h => ({ hot: !P.mac[h], text: `${cisco(HOST[h].mac)} 10    10    0000.0000.0000.0000.0000 0          ${L.mac[h].at === 'port' ? 'Gi1/0/1:10' : VTEP[L.mac[h].at]}` })), { text: '' }, { text: `${R}# show nve peers` }, { text: 'Interface  VNI      Type Peer-IP          State' }, ...peers.map(p => ({ text: `nve1       ${m.cfg[R].vni}    L2CP ${VTEP[p].padEnd(16)} UP` }))]]
          : ['show mac address-table vlan 10', [{ text: 'Vlan    Mac Address       Type        Ports' }, { text: '----    -----------       --------    -----' }, ...Object.keys(L.mac).sort().map(h => ({ hot: !P.mac[h], text: `  10    ${cisco(HOST[h].mac)}    DYNAMIC     ${L.mac[h].at === 'port' ? 'Gi1/0/1' : `nve1, ${VTEP[L.mac[h].at]}`}` }))]]; }
        fig.cli(Kit.cli(s.look, ...out));

        if (!playing) fig.packets(flat.filter(o => o.i < i || (o.i === i && (pos >= o.k || !x.tracks.length))).reverse().slice(0, 24).map(o => ({ key: `${o.i}.${o.j}.${o.k}`, text: name(o.t) + (o.l.vx ? `, VNI ${o.l.vni}` : ''), sub: `${o.l.from} to ${o.l.to}` })), key => { const [a, b, c] = key.split('.').map(Number), o = flat.find(o => o.i === a && o.j === b && o.k === c); return o.t.route ? EvpnPackets.bgp(msgs, bgp.indexOf(o), scope) : EvpnPackets.data(o.l, o.t.pk); }, scope);
      };
      player.load({ duration: T, stops: T0.concat(T), lanes, axis: T0.map((t, i) => ({ t, text: String(i + 1) })), draw }, at === 'open' ? T0[4] + m.steps[4].d * 0.42 : 0);
    };
    const check = (k, v) => { $('set').querySelector(`input[name="evpn-learn-${k}"][value="${v}"]`).checked = true; s[k] = v; };
    /* Suppression and route targets exist only with EVPN, so choosing them switches it on. */
    fig.set((k, v) => { s[k] = v; if (k === 'sup' || (k === 'fault' && v === 'rt')) check('mode', 'evpn'); load(); player.play(); });
    load('open');
  }
}
