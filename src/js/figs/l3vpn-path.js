/* Two customers with the same addresses: their routes as VPNv4, then their packets with two labels */
{
  const { path, install, sent, transport, LO, N, NEXT, RT, CEAS } = L3vpn, fig = Kit.mount('l3vpn-path', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'none', look: 'PE1' };
    const links = [['A1', 'PE1'], ['B1', 'PE1'], ['PE1', 'P1'], ['P1', 'P2'], ['P2', 'PE2'], ['PE2', 'A2'], ['PE2', 'B2']].map(([a, b]) => ({ id: a + '-' + b, a, b })), id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const topo = new Kit.Topology($('stage'), { nodes: { A1: { x: 0.08, y: 0.4, up: 1 }, B1: { x: 0.08, y: 0.84 }, PE1: { x: 0.29, y: 0.7 }, P1: { x: 0.29, y: 0.3, up: 1 }, P2: { x: 0.71, y: 0.3, up: 1 }, PE2: { x: 0.71, y: 0.7 }, A2: { x: 0.92, y: 0.4, up: 1 }, B2: { x: 0.92, y: 0.84 } }, links, zones: [{ id: 'core', x0: 0.18, x1: 0.82, label: 'Provider, AS 65000' }], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const tag = p => (p.labels.length ? p.labels.map(l => l.label).join(' + ') : 'IP'), short = p => (p.labels.length ? p.labels.map(l => l.label).join('+') : 'IP');
    const load = at => {
      const m = path(s), n = m.steps.length, last = n - 1; let T = 0;
      for (const x of m.steps) { x.a = T; x.parts = x.msgs.length ? (x.stage === 1 && x.msgs[0].kind === 'vpn' ? 2 : 1) : 1; x.d = x.msgs.length ? (x.parts === 2 ? 6 : 2.6) : Math.max(2.2, x.hops.length * 0.9); T += x.d; }
      const lane = c => { const out = []; for (const x of m.steps) { const w = x.walks?.find(w => w.cust === c); if (!w) continue; const bad = !w.ok, l = out[out.length - 1], text = bad ? (w.why === 'arrives' ? 'wrong site' : w.why) : 'arrives', kind = bad ? 'gap' : 'path'; if (l && l.text === text && Math.abs(l.b - x.a) < 1e-6) l.b = x.a + x.d; else out.push({ a: x.a, b: x.a + x.d, kind, text }); } return out; };
      const lanes = [{ label: 'Routes', segs: m.steps.filter(x => x.msgs.length || x.stage < 3).map((x, i) => ({ a: x.a, b: x.a + x.d, kind: 'work', text: ['to PE2', 'VPNv4', 'to CEs'][i] })) }, { label: 'Cust. A', segs: lane('A') }, { label: 'Cust. B', segs: lane('B') }];
      const draw = (t, playing) => {
        let i = m.steps.findIndex(x => t < x.a + x.d - 1e-6); const over = i < 0; if (over) i = last;
        const x = m.steps[i], q = over ? 1 : Math.max(0, Math.min(1, (t - x.a) / x.d)), v = { links: {}, nodes: {}, moving: [], zones: [] };
        for (const l of links) v.links[l.id] = {}; for (const r in topo.nodes) v.nodes[r] = { sel: s.look === r };
        const badge = (r, text, tone = '') => (v.nodes[r] = { ...v.nodes[r], badge: text, tone });
        /* Routes */
        if (x.msgs.length) x.msgs.forEach((g, j) => {
          const u = x.parts === 2 ? q * 2 - j : q, k = g.way.length - 1; if (u <= 0 || u >= 1) return;
          const z = Math.min(k - 1e-6, u * k), h = Math.floor(z), W = { ce: ['10.2.0.0/16', '10.2/16'], pe: ['10.2.0.0/16', '10.2/16'], vpn: [`${g.cust === 'A' ? '65000:10' : '65000:20'}, label ${g.cust === 'A' ? 410 : 420}`, g.cust === 'A' ? 'A, 410' : 'B, 420'] }[g.kind];
          v.moving.push({ kind: 'slip', key: `m${i}.${j}`, text: W[0], short: W[1], from: g.way[h], to: g.way[h + 1], p: 0.26 + 0.48 * (z - h) });
        });
        if (x.stage === 0) badge('PE2', q > 0.8 ? 'A and B, 10.2/16' : '', 'told');
        if (x.stage === 1) { badge('PE2', 'two VRFs', 'told'); if (q >= 0.97) badge('PE1', '2 routes received', 'told'); }
        if (x.stage === 2) badge('PE1', m.got.A ? (m.got.A.cust === 'A' ? 'A and B import' : 'both import B') : m.got.B ? 'only B imports' : 'both refused', m.got.A || m.got.B ? 'told' : '');
        /* Packets. One trip may be spread over several steps. */
        let gone = [], cur = null, u = 1;
        if (x.walks && x.hops.length) { const k = x.hops.length, j = Math.min(k - 1, Math.floor(q * k + 1e-6)); cur = x.hops[j]; u = q >= 1 ? 1 : Math.max(0, Math.min(1, (q * k - j) / 0.85)); const all = x.walks[0].hops; gone = all.slice(0, all.indexOf(cur) + 1); }
        else if (x.dead) { gone = x.walks[0].hops; }
        const works = x.walks?.[0].ok, ACT = { push: g => ['push ' + tag(g.pkt), g.pkt], swap: g => ['swap to ' + g.pkt.labels[0].label], pop: () => ['pop'], vrf: g => [`${x.walks[0].hops[x.walks[0].hops.indexOf(g) - 1].pkt.labels[0].label} means ${g.to}`] };
        for (const g of gone) { v.links[id(g.from, g.to)] = { band: works, ...(g === cur ? {} : { cost: tag(g.pkt), short: short(g.pkt) }) }; if (ACT[g.op]) badge(g.from, ACT[g.op](g)[0], 'done'); }
        if (cur) v.moving.push({ kind: 'dot', key: `h${i}.${x.hops.indexOf(cur)}`, from: cur.from, to: cur.to, p: 0.2 + 0.58 * u });
        const done = !cur || (u >= 1 && x.hops.indexOf(cur) === x.hops.length - 1);
        if (x.dead && done) { v.moving.push({ kind: 'dot', lost: true, from: x.dead.at, to: x.dead.to, p: 0.25 }); badge(x.dead.at, 'no label'); }
        if (x.walks && !x.hops.length && !x.dead) badge(x.walks[0].at, 'no route');
        if (s.fault === 'typo' && x.walks?.[0].site === 2 && done) badge('A1', 'no way back');
        if (x.walks?.[0].why === 'arrives' && !works && done) badge(x.walks[0].at, 'wrong place');
        topo.update(v); fig.say(x.note, playing);

        /* State: what PE1's two VRFs hold, and what the packet carries. */
        const imported = x.stage >= 2, fresh = x.stage === 2, vr = m.n.vrf.PE1, rows = ['A', 'B'].map(c => { const r = imported && m.got[c]; return { hot: fresh, cells: [`CUST-${c}`, vr[c].imp[0], r ? `10.2.0.0/16, label ${r.label}` : imported ? 'nothing' : 'not yet'] }; });
        const pk = cur?.pkt || (x.dead && gone[gone.length - 1].pkt), offered = sent(m.n, 'PE2');
        fig.table('<h4>PE1, for site 2</h4>' + Kit.table(['VRF', 'Imports', 'Has'], rows) + (x.walks ? '<h4>On the wire</h4>' + Kit.table(['Packet', pk ? `${cur ? cur.from + ' to ' + cur.to : 'lost at ' + x.dead.at}` : 'never sent'], pk ? [{ hot: cur && ['push', 'swap', 'pop'].includes(cur.op), cells: ['Transport label', pk.labels.length > 1 ? pk.labels[0].label : 'none'] }, { hot: cur && ['push', 'vrf'].includes(cur.op), cells: ['VPN label', pk.labels.length ? pk.labels[pk.labels.length - 1].label : 'none'] }, { cells: ['Addresses', `${pk.src} to ${pk.dst}`] }] : [{ cells: ['Transport label', 'none'] }, { cells: ['VPN label', 'none'] }])
          : '<h4>What PE2 sends</h4>' + Kit.table(['Route', 'Target', 'Label'], offered.map(r => ({ hot: x.stage === 1, cells: [`${r.rd}:${r.prefix}`, x.stage ? r.rts[0] || 'missing' : 'not yet', x.stage ? r.label : 'not yet'] })))));

        /* Device output */
        const R = s.look, line = (text, hot) => ({ text, hot }), out = []; let cmd;
        if (R[0] !== 'P') {
          const c = R[0], site = +R[1], pe = site === 1 ? 'PE1' : 'PE2', has = site === 2 ? true : imported && !!m.got[c], net2 = `10.${3 - site}.0.0`; cmd = 'show ip route bgp | include ^B'; out.push(has ? line(`B        ${net2}/16 [20/0] via 10.9.${site}.1, 00:01:12`, fresh && site === 1) : line('(no BGP routes)', fresh));
          if (has && site === 1) { const as = m.got[c].as; out.push(line(''), line(`${R}# show ip bgp ${net2} | include 65`), line(`  65000 ${as}`, as !== CEAS[c + 2])); }
        } else if (R[1] === 'E') {
          const here = R === 'PE1'; cmd = 'show bgp vpnv4 unicast all labels'; out.push(line('   Network          Next Hop      In label/Out label'));
          for (const c of ['A', 'B']) { const r = here ? imported && m.got[c] : install(m.n, 'PE2', c), l = r && r.cust !== c; out.push(line(`Route Distinguisher: ${RT[c]} (CUST-${c})`)); const own = line(`   10.${here ? 1 : 2}.0.0/16      10.9.${here ? 1 : 2}.2        ${L3vpn.vpnLabel(R, c)}/nolabel`), oth = r && line(`   10.${here ? 2 : 1}.0.0/16      ${r.nh}      nolabel/${r.label}`, here && (fresh || l)); if (here) out.push(own, ...(oth ? [oth] : [])); else out.push(oth, own); }
          out.push(line(''), line(`${R}# show vrf detail | include VRF|RT:`)); for (const c of ['A', 'B']) { const w = m.n.vrf[R][c]; out.push(line(`VRF CUST-${c} (VRF Id = ${c === 'A' ? 2 : 3}); default RD ${w.rd}; default VPNID <not set>`), line(`    RT:${w.imp[0].padEnd(21)}  (import)`, w.imp[0] !== RT[c])); }
          if (here && x.stage >= 1 && (s.fault === 'typo' || s.fault === 'leak' || s.fault === 'community')) out.push(line(''), line('With debug bgp vpnv4 unicast updates in:'), ...offered.filter(r => !r.rts.some(z => ['A', 'B'].some(c => vr[c].imp.includes(z)))).map(r => line(`BGP(4): 10.255.0.4 rcvd ${r.rd}:${r.prefix}, label ${r.label} -- DENIED due to: extended community not supported;`, true)));
        } else {
          cmd = 'show mpls forwarding-table'; out.push(line('Local      Outgoing   Prefix           Outgoing   Next Hop'), line('Label      Label      or Tunnel Id     interface'));
          for (const d of ['PE1', 'PE2']) { const e = transport(m.n, R, d); out.push(line(`${String(100 * N[R] + N[d]).padEnd(11)}${(e.out === 'pop' ? 'Pop Label' : e.out === 'none' ? 'No Label' : String(e.out)).padEnd(11)}${(LO[d] + '/32').padEnd(17)}${(NEXT.PE1.indexOf(e.nh) > NEXT.PE1.indexOf(R) ? 'Gi0/1' : 'Gi0/0').padEnd(11)}10.0.${[N[R], N[e.nh]].sort().join('')}.${N[e.nh]}`, e.out === 'none' || (!!cur && cur.from === R && u < 1 && !!cur.pkt.labels.length && (d === 'PE2') === (x.walks[0].site === 1)))); }
          out.push(line(''), line(`${R}# show ip route 10.2.0.10`), line('% Subnet not in table'));
        }
        fig.cli(Kit.cli(R, cmd, out));
        if (!playing) {
          const items = []; m.steps.slice(0, i + 1).forEach((y, a) => { y.msgs.forEach((g, b) => items.push({ key: `m${a}.${b}`, text: g.kind === 'vpn' ? `VPNv4 update, ${g.cust}` : 'BGP update', sub: g.kind === 'vpn' ? 'PE2 to PE1, last link' : `${g.way[0]} to ${g.way[1]}` })); y.hops.forEach((g, b) => { if (a < i || b <= x.hops.indexOf(cur)) items.push({ key: `h${a}.${b}`, text: `${g.pkt.kind === 'reply' ? 'Reply' : 'Ping'}, ${tag(g.pkt)}`, sub: `${g.from} to ${g.to}` }); }); });
          fig.packets(items.reverse().slice(0, 14), key => { const [a, b] = key.slice(1).split('.').map(Number); return key[0] === 'm' ? L3vpnPackets.update(m.steps[a].msgs[b], m.n, s.fault) : L3vpnPackets.hop(m.steps[a].hops[b]); }, s.fault);
        }
      };
      player.load({ duration: T, stops: m.steps.map(x => x.a).concat(T), lanes, axis: m.steps.map((x, i) => ({ t: x.a, text: String(i + 1) })), draw }, at ? m.steps[at].a + m.steps[at].d * 0.4 : 0);
    };
    /* A new fault starts where the routes arrive at PE1. The steps before it are the same. */
    fig.set((k, v) => { s[k] = v; load(0); player.seek(v === 'community' ? player.m.stops[1] : player.m.stops[2]); player.play(); });
    load(4);
  }
}
