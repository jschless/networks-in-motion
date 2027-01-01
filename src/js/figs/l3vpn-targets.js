/* Four VRFs that the reader edits: route distinguisher, import and export targets */
{
  const { PRESET, PES, RTS, ID, targets, rdOf, net } = L3vpn, fig = Kit.mount('l3vpn-targets', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { vrfs: PRESET.hub(), look: 'PE2', rr: false }, ST = [2.6, 2.6, 2.6, 5.4], T = ST.reduce((a, b) => a + b), START = ST.map((_, i) => ST.slice(0, i).reduce((a, b) => a + b, 0));
    const links = PES.map(p => ({ id: p + '-RR', a: p, b: 'RR' })), NAME = { A: 'CUST-A', B: 'CUST-B', S: 'SERVICES' };
    const topo = new Kit.Topology($('stage'), { nodes: { RR: { x: 0.5, y: 0.5 }, PE1: { x: 0.17, y: 0.24, up: 1 }, PE2: { x: 0.83, y: 0.24, up: 1 }, PE3: { x: 0.17, y: 0.76 }, PE4: { x: 0.83, y: 0.76 } }, links, onNode: x => { s.rr = x === 'RR'; if (!s.rr) s.look = x; panel(); s.rr ? player.show() : again(false); }, onPacket: fig.choose });
    const buttons = [...$('set').querySelectorAll('button[data-t]')], radio = (k, v) => { const e = $('set').querySelector(`input[name="l3vpn-targets-${k}"][value="${v}"]`); if (e) e.checked = true; };
    const panel = () => { const v = s.vrfs[s.look]; $('who').textContent = `Distinguisher on ${s.look}`; $('imp').textContent = `${s.look} imports`; $('exp').textContent = `${s.look} exports`; $('set').querySelectorAll('input[name="l3vpn-targets-rd"]').forEach(e => (e.checked = +e.value === v.rd)); buttons.forEach(b => { const on = v[b.dataset.t].includes(b.textContent); b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', `${s.look} ${b.dataset.t === 'imp' ? 'imports' : 'exports'} ${b.textContent}`); }); };
    const WORD = { yes: 'yes', no: 'no', 'one way': '1-way', wrong: 'wrong', 'lost reply': '1-way', same: 'same' };
    const load = at => {
      const m = targets(s.vrfs, s.look), v0 = s.vrfs[s.look], others = PES.filter(p => p !== s.look), R = m.reach[s.look], slot = ST[3] / 3;
      const lanes = [{ label: 'Routes', segs: ['export', 'reflect', 'import'].map((text, i) => ({ a: START[i], b: START[i] + ST[i], kind: 'work', text })) }, { label: 'Pings', segs: others.map((y, i) => ({ a: START[3] + i * slot, b: START[3] + (i + 1) * slot, kind: R[y].how === 'yes' ? 'path' : R[y].how === 'same' ? 'done' : 'gap', text: y })) }];
      const draw = (t, playing) => {
        let i = 0; START.forEach((a, k) => { if (t >= a - 1e-6) i = k; }); const q = t >= T - 1e-6 ? 1 : Math.max(0, t - START[i]) / ST[i], v = { links: {}, nodes: {}, moving: [] };
        for (const l of links) v.links[l.id] = {};
        for (const p of PES) { const c = s.vrfs[p]; v.nodes[p] = { sel: !s.rr && s.look === p, badge: `${c.role || 'cust. ' + c.cust}, ${net(c.site).replace('.0.0', '')}`, tone: i >= 2 && m.table[s.look].some(r => r.pe === p) ? 'done' : '' }; }
        v.nodes.RR = { sel: s.rr, badge: i >= 1 ? `${m.kept.length} of 4 routes` : '', tone: 'told' };
        const sl = r => ({ kind: 'slip', text: `${r.rd}:${net(s.vrfs[r.pe].site).replace('.0.0', '')}`, short: `${r.rd.split(':')[1]}:${net(s.vrfs[r.pe].site).replace('.0.0/16', '')}` });
        if (i === 0 && q < 1) m.all.forEach(r => v.moving.push({ ...sl(r), key: 'e' + r.pe, from: r.pe, to: 'RR', p: 0.27 + 0.38 * q }));
        const rcv = m.kept.filter(r => r.pe !== s.look);
        if (i === 1 && q < 1) { m.hidden.forEach(r => v.moving.push({ kind: 'dot', lost: true, from: r.pe, to: 'RR', p: 0.32 })); if (rcv.length) { const k = Math.min(rcv.length - 1, Math.floor(q * rcv.length)); v.moving.push({ ...sl(rcv[k]), key: 'r' + rcv[k].pe, from: 'RR', to: s.look, p: 0.3 + 0.18 * (q * rcv.length - k) }); } }
        if (i === 3) {
          const k = Math.min(2, Math.floor(q * 3)), y = others[k], h = R[y], u = q >= 1 ? 1 : q * 3 - k, to = h.to;
          if (h.how === 'yes') { v.links[s.look + '-RR'].band = v.links[to + '-RR'].band = true; }
          if (h.how === 'no') v.moving.push({ kind: 'dot', lost: true, from: s.look, to: 'RR', p: 0.3 });
          else if (h.how !== 'same') { const way = [s.look, 'RR', to, ...(h.back ? ['RR', h.back] : [])], z = Math.min(way.length - 1 - 1e-6, u * 1.1 * (way.length - 1)), g = Math.floor(z); if (u < 0.92) v.moving.push({ kind: 'dot', from: way[g], to: way[g + 1], p: 0.2 + 0.6 * (z - g) }); if (h.how !== 'yes' && u > 0.6) v.moving.push(h.how === 'wrong' || h.how === 'one way' ? { kind: 'dot', lost: true, from: to, to: 'RR', p: 0.3 } : { kind: 'dot', lost: true, from: h.back, to: 'RR', p: 0.3 }); }
        }
        topo.update(v); fig.say(m.notes[i], playing);
        const rib = m.table[s.look];
        fig.table('<h4>Who reaches whom</h4>' + Kit.table(['From', ...PES], PES.map(x => ({ sel: x === s.look, cells: [x, ...PES.map(y => (x === y ? '·' : WORD[m.reach[x][y].how]))] })))
          + `<h4>At the reflector</h4>` + Kit.table(['From', 'Route', 'Targets', 'Passed on'], m.all.map(r => { const h = m.hidden.find(z => z.pe === r.pe); return { hot: i === 1 && !!h, cells: [r.pe, `${r.rd}:${r.prefix.replace('.0.0', '')}`, r.rts.join(', ') || 'none', h ? `no, ${h.by}’s is` : 'yes'] }; })));
        const line = (text, hot) => ({ text, hot }), out = [];
        if (s.rr) { out.push(line('     Network          Next Hop            Metric LocPrf Weight Path')); for (const rd of [...new Set(m.all.map(r => r.rd))]) { out.push(line(`Route Distinguisher: ${rd}`)); const g = m.all.filter(r => r.rd === rd); for (const pf of [...new Set(g.map(r => r.prefix))]) g.filter(r => r.prefix === pf).forEach((r, k) => { const best = m.kept.includes(r); out.push(line(` *${best ? '>' : ' '}i  ${(k ? '' : pf).padEnd(16)} ${r.nh.padEnd(20)}     0    100      0 ${65100 + s.vrfs[r.pe].site} i`, !best)); }); } fig.cli(Kit.cli('RR', 'show bgp vpnv4 unicast all | begin Network', out)); }
        else {
          const nm = NAME[v0.cust]; out.push(line(`vrf definition ${nm}`), line(` rd ${rdOf(v0)}`), line(' !'), line(' address-family ipv4'), ...v0.exp.map(x => line(`  route-target export 65000:${x}`)), ...v0.imp.map(x => line(`  route-target import 65000:${x}`)), line(' exit-address-family'), line(''), line(`${s.look}# show ip route vrf ${nm} bgp | include via`));
          const seen = new Set(), rows = rib.filter(r => r.prefix !== net(v0.site) && !seen.has(r.prefix) && seen.add(r.prefix)), mine = `B        ${net(v0.site)} [20/0] via 10.9.${v0.site}.2, 00:14:02`;
          out.push(...[line(mine), ...(i < 2 ? [] : rows.map(r => line(`B        ${r.prefix} [200/0] via ${r.nh}, 00:00:41`, i === 2)))]); fig.cli(Kit.cli(s.look, `show running-config vrf ${nm} | begin definition`, out));
        }
        if (!playing) { const items = m.all.map(r => ({ key: 'e' + r.pe, text: 'VPNv4 update', sub: `${r.pe} to RR` })); if (i >= 1) items.unshift(...rcv.map(r => ({ key: 'r' + r.pe, text: 'Reflected update', sub: `RR to ${s.look}, from ${r.pe}` }))); fig.packets(items, k => L3vpnPackets.reflect(m, m.all.find(r => r.pe === k.slice(1)), k[0] === 'r' ? s.look : null), JSON.stringify([s.vrfs, s.look]), i ? undefined : 'e' + s.look); }
      };
      player.load({ duration: T, stops: [...START, T], lanes, axis: START.map((t, i) => ({ t, text: String(i + 1) })), draw }, at);
    };
    const again = (all = true) => { load(all ? 0 : START[2]); player.play(); };
    fig.set((k, v) => { if (k === 'set') { s.vrfs = PRESET[v](); s.look = { any: 'PE1', hub: 'PE2', shared: 'PE2', two: 'PE2', dual: 'PE3' }[v]; } else if (k === 'rd') s.vrfs[s.look].rd = +v; s.rr = false; panel(); again(); });
    buttons.forEach(b => (b.onclick = () => { const a = s.vrfs[s.look][b.dataset.t], x = b.textContent; s.vrfs[s.look][b.dataset.t] = RTS.filter(r => (r === x ? !a.includes(x) : a.includes(r))); s.rr = false; panel(); again(); }));
    radio('set', 'hub'); panel(); load(START[3] + 2.5);
  }
}
