/* One ping between two VNIs. The table follows the headers from hop to hop. */
{
  const { VTEP, IRB, NETS, GW, RMAC, L3VNI, OVER, irb } = Evpn, fig = Kit.mount('evpn-irb', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { how: 'sym', vlans: 'own', fault: 'none', look: 'L1' };
    const links = [['A', 'L1'], ['L1', 'S1'], ['L1', 'S2'], ['S1', 'L2'], ['S2', 'L2'], ['L2', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b })), id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const topo = new Kit.Topology($('stage'), { nodes: { L1: { x: 0.27, y: 0.72, sw: 1 }, S1: { x: 0.36, y: 0.22, sw: 1, up: 1 }, S2: { x: 0.64, y: 0.22, sw: 1, up: 1 }, L2: { x: 0.73, y: 0.72, sw: 1 } }, hosts: [{ id: 'A', x: 0.06, y: 0.72 }, { id: 'B', x: 0.94, y: 0.72 }], links, onNode: x => { s.look = x[0] === 'L' ? x : s.look; player.show(); }, onPacket: fig.choose });
    const label = t => (t.route ? 'Type 2, B' : t.pk.kind === 'arp' ? `ARP ${t.pk.op === 1 ? 'request' : 'reply'}` : t.pk.reply ? 'Reply' : 'Ping');
    const who = mac => ({ [GW]: 'gateway', [RMAC.L1]: 'L1’s router MAC', [RMAC.L2]: 'L2’s router MAC', [IRB.A.mac]: 'A', [IRB.B.mac]: 'B' }[mac]);
    const load = at => {
      const m = irb(s), n = m.steps.length, T0 = []; let T = 0;
      m.steps.forEach(x => { x.legs = Math.max(1, ...x.tracks.map(t => t.legs.length + (t.die ? 0.6 : 0))); x.d = Math.max(1.8, 0.95 * x.legs); x.a = T; T0.push(T); T += x.d; });
      const flat = m.steps.flatMap((x, i) => x.tracks.flatMap((t, j) => t.legs.map((l, k) => ({ l, t, i, j, k })).filter(o => o.l))), pings = flat.filter(o => o.t.pk?.kind === 'ping'), msgs = EvpnPackets.routes(m), before = msgs.length - flat.filter(o => o.t.route).length, bgp = flat.filter(o => o.t.route), scope = JSON.stringify([m.s.how, m.s.vlans, m.s.fault]);
      const vni = [], trip = []; m.steps.forEach(x => { const t = x.tracks.find(t => t.pk?.kind === 'ping'), l = t && t.legs.find(l => l && l.vx); vni.push({ a: x.a, b: x.a + x.d, kind: l ? 'path' : t && t.die ? 'gap' : t || x.tracks.some(t => t.pk) ? 'done' : 'work', text: l ? String(l.vni) : t && t.die ? 'lost' : t ? 'plain' : x.tracks.some(t => t.pk) ? 'ARP' : 'type 2' }); const p = trip[trip.length - 1], text = x.way === 'out' ? 'to B' : 'to A'; if (p && p.text === text) p.b = x.a + x.d; else trip.push({ a: x.a, b: x.a + x.d, kind: 'done', text }); });
      const draw = (t, playing) => {
        let i = m.steps.findIndex(x => t < x.a + x.d - 1e-6); const end = i < 0; if (end) i = n - 1;
        const x = m.steps[i], q = end ? 1 : Math.max(0, (t - x.a) / x.d), pos = Math.min(x.legs, (q / 0.9) * x.legs), v = { links: {}, nodes: {}, moving: [], zones: [] }, st = x.state;
        const first = m.steps.findIndex(y => y.way === x.way), band = new Set(flat.filter(o => o.t.pk && o.i >= first && (o.i < i || (o.i === i && pos >= o.k)) && o.t.pk.kind === 'ping').map(o => id(o.l.from, o.l.to)));
        links.forEach(l => (v.links[l.id] = { band: band.has(l.id) }));
        x.tracks.forEach((t, j) => { t.legs.forEach((l, k) => { if (!l || pos < k || (pos >= k + 1 && !(k === t.legs.length - 1 && !t.die && k + 1 >= x.legs))) return; v.moving.push({ kind: t.kind, key: `${i}.${j}.${k}`, from: l.from, to: l.to, p: 0.2 + 0.56 * Math.min(1, (pos - k) / 0.9), text: t.text, short: t.short }); }); if (t.die && pos >= t.legs.length) v.moving.push({ kind: 'dot', lost: true, from: t.die.at, to: t.die.to, p: 0.32 }); });
        for (const l of ['L1', 'L2']) v.nodes[l] = { sel: s.look === l, badge: 'VLAN ' + m.has[l].map(h => (h === 'A' ? 10 : 20)).join(', '), tone: m.l3[l] ? 'done' : '' };
        for (const r of ['S1', 'S2']) v.nodes[r] = { badge: m.s.fault === 'mtu' ? 'MTU 1500' : '' };
        topo.update(v); fig.say(x.note, playing);

        const here = pings.filter(o => o.i < i || (o.i === i && pos >= o.k)), cur = here[here.length - 1] || pings[0], old = here[here.length - 2], f = o => { const { l, t: { pk } } = o; return { Hop: `${l.from} to ${l.to}`, 'Outer addresses': l.vx ? `${VTEP[l.sl]} to ${VTEP[l.dl]}` : 'none', VNI: l.vx ? `${l.vni}${l.vni === L3VNI ? ', the VRF' : ', a VLAN'}` : 'none', 'Inner destination MAC': who(pk.dmac), 'Inner source MAC': who(pk.smac), 'Inner TTL': pk.ttl, 'IP packet on the link': `${pk.size + (l.vx ? OVER : 0)} bytes` }; }, a = f(cur), b = old && old.t.pk.reply === cur.t.pk.reply ? f(old) : null;
        fig.table(Kit.table([cur.t.pk.reply ? 'Reply' : 'Ping', 'Right now'], Object.keys(a).map(k => ({ hot: !!b && k !== 'Hop' && String(a[k]) !== String(b[k]), cells: [k, a[k]] }))));

        const R = s.look, rows = st.rows[R], was = i ? m.steps[i - 1].state.rows[R] : rows, dst = R === 'L1' ? 'B' : 'A', use = rows.find(r => r.net === `${IRB[dst].ip}/32`) || rows.find(r => r.net === NETS[dst]), core = m.s.how === 'sym';
        const out = [{ text: 'Routing Table: RED' }, ...rows.sort((a, b) => (a.net < b.net ? -1 : 1)).map(r => ({ hot: r === use || !was.some(w => w.net === r.net), text: r.code === 'C' ? `C        ${r.net} is directly connected, ${r.text}` : `B        ${r.net} [200/0] via ${r.via}, Vlan900` })), ...(use ? [] : [{ hot: true, text: `(no route to ${IRB[dst].ip})` }]), { text: '' }, { text: `${R}# show nve vni` }, { text: 'Interface  VNI        VNI state  Mode  VLAN  cfg vrf' }, ...m.has[R].map(h => ({ text: `nve1       ${Evpn.VNI[h]}      Up         L2CP  ${h === 'A' ? 10 : 20}    CLI` })), ...(m.l3[R] ? [{ text: `nve1       ${L3VNI}      Up         L3CP  900   CLI RED` }] : core ? [{ hot: true, text: `(VNI ${L3VNI} is missing)` }] : [])];
        fig.cli(Kit.cli(R, 'show ip route vrf RED', out));

        if (!playing) {
          const list = flat.filter(o => o.i < i || (o.i === i && pos >= o.k)).reverse().map(o => ({ key: `${o.i}.${o.j}.${o.k}`, text: label(o.t) + (o.l.vx ? `, VNI ${o.l.vni}` : ''), sub: `${o.l.from} to ${o.l.to}` })), old = msgs.slice(0, before).map((r, k) => ({ key: `r${k}`, text: `Type 2, ${r.route.host}`, sub: `${r.from} to ${r.to}, earlier` })).filter(r => / S1 to|^S1 to/.test(r.sub));
          fig.packets([...list, ...old], key => { if (key[0] === 'r') return EvpnPackets.bgp(msgs, +key.slice(1), scope).look(m.s.how === 'sym' ? 'Router’s MAC' : 'Route target'); const [a, b, c] = key.split('.').map(Number), o = flat.find(o => o.i === a && o.j === b && o.k === c); return o.t.route ? EvpnPackets.bgp(msgs, before + bgp.indexOf(o), scope) : EvpnPackets.data(o.l, o.t.pk, IRB); }, scope);
        }
      };
      player.load({ duration: T, stops: T0.concat(T), lanes: [{ label: 'Carrier', segs: vni }, { label: 'Trip', segs: trip }], axis: T0.map((t, i) => ({ t, text: String(i + 1) })), draw }, at === 'open' ? T0[1] + m.steps[1].d * 0.3 : 0);
    };
    const check = (k, v) => { $('set').querySelector(`input[name="evpn-irb-${k}"][value="${v}"]`).checked = true; s[k] = v; };
    /* The missing L3 VNI is a fault of the symmetric design with separate VLANs. Leaving that design clears it. */
    fig.set((k, v) => { s[k] = v; if (k === 'fault' && v === 'l3vni') { check('how', 'sym'); check('vlans', 'own'); } else if (s.fault === 'l3vni' && k !== 'fault') check('fault', 'none'); load(); player.play(); });
    load('open');
  }
}
