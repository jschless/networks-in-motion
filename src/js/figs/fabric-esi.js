/* One server on two leaves, with EVPN multihoming */
{
  const E = FabricEsi, P = FabricPackets, fig = Kit.mount('fabric-esi', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { watch: 'out', fault: 'none', look: 'L1' }, LS = ['L1', 'L2', 'L3'];
    const links = [['L1', 'S1'], ['L2', 'S1'], ['L3', 'S1'], ['L1', 'H'], ['L2', 'H'], ['L3', 'R']].map(([a, b]) => ({ id: `${a}-${b}`, a, b })), lid = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const topo = new Kit.Topology($('stage'), { nodes: { S1: { x: 0.5, y: 0.13, sw: 1, up: 1 }, L1: { x: 0.14, y: 0.5, sw: 1, up: 1 }, L2: { x: 0.5, y: 0.5, sw: 1 }, L3: { x: 0.86, y: 0.5, sw: 1, up: 1 } }, hosts: [{ id: 'H', x: 0.32, y: 0.88 }, { id: 'R', x: 0.86, y: 0.88 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const tail = x => '…' + x.slice(-4), name = l => { const k = l.pk; if (k.bgp) return `Type ${k.bgp.type} of ${k.bgp.from}${k.bgp.gone ? ' withdrawn' : k.bgp.per === 'es' ? ', segment' : k.bgp.per ? ', VNI' : ''}`; if (k.under) return 'Withdraw L1’s tunnel'; if (k.lacp) return 'LACPDU'; return `${k.arp ? `Broadcast of ${k.arp}` : `Conversation ${k.flow}`}${k.sl ? ', VXLAN' : ''}`; };
    const load = at => {
      const m = E.esi(s), T = m.T, scope = JSON.stringify([s.watch, s.fault]), msgs = P.messages(m);
      const role = (x, l) => { const mine = E.mates(x.t4, l); return !x.t4[l] ? null : E.forwarder(mine) === l ? 'forwarder' : 'not forwarder'; };
      const lane = fn => { const out = []; m.steps.forEach(x => { const [kind, text] = fn(x), l = out[out.length - 1]; if (!kind) return; if (l && l.text === text && l.b === x.t) l.b = x.t + x.d; else out.push({ a: x.t, b: x.t + x.d, kind, text }); }); return out; };
      const lost = x => x.legs.some(l => l.lost && l.pk.flow), end = x => x.legs.some(l => l.kind === 'dot' && l.pk.flow && l.to === 'H' && !l.lost);
      const lanes = [...['L1', 'L2'].map(l => ({ label: l, segs: lane(x => (x.down === 'leaf' && l === 'L1' ? ['gap', 'dead'] : !x.seg[l] ? ['gap', 'no port'] : role(x, l) === 'forwarder' ? ['work', 'forwarder'] : x.t4[l] ? ['wait', 'not forwarder'] : ['', ''])) })),
        ...(s.watch === 'in' || s.watch === 'out' ? [] : [{ label: 'L3 to H', segs: lane(x => (x.mac ? (x.hops.length ? ['path', x.hops.join(' and ')] : ['gap', 'nowhere']) : ['', ''])) }]),
        { label: 'H gets', segs: lane(x => (x.broke || lost(x) ? ['gap', end(x) ? 'half lost' : 'nothing'] : x.mac && x.down && !x.hops.length ? ['gap', 'nothing'] : end(x) ? ['done', 'all'] : x.got ? [x.got > 1 ? 'work' : 'done', x.got > 1 ? 'two copies' : 'one copy'] : x.own ? ['work', 'its own frame back'] : x.legs.some(l => l.pk.arp === 'H') ? ['done', 'nothing back'] : ['', ''])) }];
      const draw = (p, playing) => {
        let i = m.steps.findIndex(x => p < x.t + x.d - 1e-6); const fin = i < 0; if (fin) i = m.steps.length - 1;
        const x = m.steps[i], was = m.steps[i - 1], pos = fin ? 99 : Math.max(0, p - x.t) / 1.05, v = { links: {}, nodes: {}, moving: [] }, used = new Set(), dead = l => x.down === 'leaf' && l === 'L1';
        x.legs.forEach((l, j) => { if (l.kind === 'dot' && l.pk.flow && !l.lost && pos >= l.k) used.add(lid(l.from, l.to)); if (pos < l.k) return; const u = Math.min(1, (pos - l.k) / 0.9), last = l.k === x.n - 1;
          if (pos >= l.k + 1 && !l.lost && !last) return; if (fin && !l.lost) return;
          if (l.lost) v.moving.push({ kind: 'dot', lost: true, from: l.from, to: l.to, p: 0.36 });
          else v.moving.push({ kind: l.kind, key: `${i}.${j}`, from: l.from, to: l.to, p: (l.pk.bgp?.per === 'evi' ? 0.15 : 0.22) + 0.54 * u, text: l.text, short: l.short }); });
        links.forEach(l => (v.links[l.id] = { band: used.has(l.id), cut: (dead('L1') && l.id.startsWith('L1')) || (x.down === 'link' && l.id === 'L1-H'), block: x.bundle.L2 === 'left out' && l.id === 'L2-H' ? ['L2'] : [] }));
        for (const l of ['L1', 'L2']) { const r = role(x, l); v.nodes[l] = { sel: s.look === l, badge: dead(l) ? 'no power' : x.seg[l] && r ? (r === 'forwarder' ? 'DF' : '') : '', tone: r === 'forwarder' && !dead(l) ? 'told' : '' }; }
        v.nodes.L3 = { sel: s.look === 'L3', badge: x.mac ? `H: ${x.hops.join(', ') || 'nowhere'}` : '', tone: x.hops.length ? 'done' : '' }; v.nodes.S1 = { sel: s.look === 'S1' };
        topo.update(v); fig.say(x.note, playing);

        const o = was || { ...x, seg: {}, t4: {}, ad: {}, mac: null, hops: [], bundle: x.bundle }, chg = f => JSON.stringify(f(x)) !== JSON.stringify(f(o)), df = (y, l, vlan) => (!y.t4[l] ? 'no' : E.forwarder(E.mates(y.t4, l), vlan) === l ? 'yes' : 'no');
        const pair = (label, f) => ({ hot: chg(y => [f(y, 'L1'), f(y, 'L2')]), cells: [label, f(x, 'L1'), f(x, 'L2')] });
        fig.table(Kit.table(['', 'L1', 'L2'], [{ cells: ['Segment', tail(m.esiOf.L1), tail(m.esiOf.L2)] }, pair('Cable to H', (y, l) => y.bundle[l]), pair('Forwarder, VLAN 10', (y, l) => df(y, l, 10)), pair('Forwarder, VLAN 11', (y, l) => df(y, l, 11))])
          + '<h4>What L3 knows about H</h4>' + Kit.table(['', 'Now'], [{ hot: chg(y => y.ad), cells: ['Segments seen', [...new Set(Object.values(x.ad))].map(e => `${tail(e)} on ${Object.keys(x.ad).filter(l => x.ad[l] === e).sort().join(', ')}`).join('; ') || 'none'] }, { hot: chg(y => y.mac), cells: ['MAC address from', x.mac ? `${x.mac.from}, ${tail(x.mac.esi)}${x.mac.seq ? ', number 1' : ''}` : 'nobody yet'] }, { hot: chg(y => y.hops), cells: ['Sends to', x.hops.join(' and ') || (x.mac ? 'nowhere' : 'every leaf')] }]));

        const L = s.look, lines = []; let cmd = 'show bgp evpn instance';
        if (dead(L)) lines.push({ text: '(no answer)' });
        else if (L === 'L1' || L === 'L2') { const others = E.mates(x.t4, L), d = E.forwarder(others); lines.push({ text: 'EVPN instance: VLAN 10' }, { text: `  Route distinguisher: ${Fabric.LO(L)}:10` }, { text: '  Service interface: VLAN-based' }, { text: '  Local ethernet segment:' }, { text: `    ESI: ${m.esiOf[L]}` }, { text: '      Interface: Port-Channel10' }, { text: '      Mode: all-active' }, { hot: chg(y => !!y.seg[L]), text: `      State: ${x.seg[L] ? 'up' : 'down'}` }, { text: '      ES-Import RT: 11:22:33:44:55:66' }, ...(x.seg[L] && d ? [{ text: '      DF election algorithm: modulus' }, { hot: chg(y => E.forwarder(E.mates(y.t4, L))), text: `      Designated forwarder: ${E.VTEP[d]}` }, ...others.filter(l => l !== d).map(l => ({ text: `      Non-Designated forwarder: ${E.VTEP[l]}` }))] : [])); }
        else { cmd = 'show bgp evpn route-type auto-discovery'; lines.push({ text: '          Network                Next Hop              Path' }); for (const l of ['L1', 'L2']) if (x.ad[l]) for (const k of ['0 ', '']) lines.push({ hot: o.ad[l] !== x.ad[l], text: ` * >      RD: ${Fabric.LO(l)}:${k ? 10 : 1} auto-discovery ${k}${x.ad[l]}` }, { text: `                                 ${E.VTEP[l].padEnd(21)} ${L === 'S1' ? '' : '65100 '}${65000 + +l[1]} i` }); if (lines.length === 1) lines.push({ text: '(none)' }); }
        fig.cli(Kit.cli(L, cmd, lines));

        if (!playing) { const list = m.steps.slice(0, i + 1).flatMap((y, a) => y.legs.map((l, j) => ({ l, a, j })).filter(z => a < i || pos >= z.l.k).sort((c, d) => c.l.k - d.l.k)).reverse().slice(0, 30);
          const split = list.find(z => z.l.lost && z.l.pk.arp), wire = split && list.find(z => z.l.pk.sl && z.l.to === split.l.from && z.l.pk.arp === split.l.pk.arp);
          fig.packets(list.map(({ l, a, j }) => ({ key: `${a}.${j}`, text: name(l), sub: `${l.from} to ${l.to}${l.lost ? ', dropped' : ''}` })), k => { const [a, j] = k.split('.').map(Number), l = m.steps[a].legs[j], n = msgs.findIndex(z => z.key === k); return n >= 0 ? P.evpn(msgs, n, scope) : l.pk.lacp ? P.lacp(l.pk.lacp) : P.data(l); }, scope, wire && `${wire.a}.${wire.j}`); }
      };
      player.load({ duration: T, stops: m.steps.map(x => x.t).concat(T), lanes, axis: m.steps.map((x, i) => ({ t: x.t, text: String(i + 1) })), draw }, at === 'split' ? m.steps[2].t + 3.6 : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('split');
  }
}
