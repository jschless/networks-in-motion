/* A loop in site A, and what reaches site B */
{
  const D = Dci, rows = Object.keys(D.JOIN), dots = m => m.replace(/:/g, '').replace(/(.{4})(?=.)/g, '$1.');
  DciFig('dci-storm', { s: { join: 'trunk', event: 'loop', look: 'SB' }, keys: ['join', 'event'], run: D.storm, fix: () => {}, open: [3, 3.7],
    zones: [{ id: 'A', x0: 0, x1: 0.47, label: 'Site A' }, { id: 'B', x0: 0.53, x1: 1, label: 'Site B' }],
    nodes: { SA: { x: 0.14, y: 0.3, sw: 1 }, SC: { x: 0.14, y: 0.84, sw: 1 }, DA: { x: 0.37, y: 0.57, sw: 1 }, DB: { x: 0.64, y: 0.57, sw: 1 }, SB: { x: 0.86, y: 0.57, sw: 1 } }, hosts: [{ id: 'H', x: 0.37, y: 0.24 }, { id: 'R', x: 0.86, y: 0.88 }],
    links: [['SA', 'H'], ['SA', 'SC'], ['SA', 'DA'], ['SC', 'DA'], ['DA', 'DB'], ['DB', 'SB'], ['SB', 'R']],
    view: ({ x, v, s }) => {
      if (!x.loop) v.links['SA-SC'].block = ['SC']; const l = v.links['DA-DB'], pct = Math.min(100, Math.round(x.load.want / D.LINK * 100)); l.cost = `${pct}%`; l.band = l.band || x.load.across > 0;
      if (x.loop) for (const id of ['SA-SC', 'SA-DA', 'SC-DA']) v.links[id].band = true;
      v.nodes.DA.badge = { trunk: '', limit: 'limits', evpn: 'limits', routed: 'routes' }[s.join]; v.nodes.DB.badge = s.join === 'routed' ? 'routes' : '';
    },
    lanes: (m, lane) => [{ label: 'Site A', segs: lane(x => (x.loop ? ['gap', 'flooded'] : ['done', 'fine'])) }, { label: 'Link', segs: lane(x => (x.load.lost > 0.01 ? ['gap', `full, ${D.pc(x.load.lost)} lost`] : ['path', D.gb(x.load.want)])) }, { label: 'Site B', segs: lane(x => (!x.last ? ['done', 'fine'] : m.s.join === 'trunk' ? ['gap', 'flooded'] : m.s.join === 'routed' ? ['done', 'fine'] : ['gap', 'hosts busy'])) }],
    table: ({ x, s, chg }) => Kit.table(['Now', s.join === 'routed' ? 'Layer 3 link' : 'Link between sites'], [{ hot: chg(y => y.load.want), cells: ['Wanted', `${D.gb(x.load.want)} of ${D.LINK}`] }, { hot: chg(y => y.load.apps), cells: ['Other applications get', D.gb(x.load.apps)] }, { hot: chg(y => y.load.pps), cells: ['Broadcasts at R, each second', x.load.across ? D.pps(x.load.pps) : s.join === 'routed' ? 'its own site’s' : 'a few'] }])
      + '<h4>The same loop, four designs</h4>' + Kit.table(['Design', 'Apps lose', 'Broadcasts at R', 'Sites share'], rows.map(j => { const l = D.load(j, true); return { sel: j === s.join, cells: [D.JOIN[j], l.lost > 0.01 ? D.pc(l.lost) : 'nothing', l.pps ? D.pps(l.pps) : 'none', { trunk: 'VLAN, spanning tree', limit: 'VLAN, spanning tree', evpn: 'VLAN', routed: 'routes' }[j]] }; })),
    cli: ({ x, s, chg }) => { const L = s.look, ln = (text, hot) => ({ text, hot }), l2 = s.join !== 'routed', rate = g => `${Math.round(g * 1e9)} bits/sec`, cap = s.join === 'limit' || s.join === 'evpn'; let c;
      if (L === 'SB' && x.last && s.join === 'trunk') c = ['show logging | include MACFLAP', [ln(`%SW_MATM-4-MACFLAP_NOTIF: Host ${dots(D.R.mac)} in vlan 10 is flapping between port Te1/0/1 and port Gi1/0/5`, true)]];
      else if (L === 'SB') c = ['show mac address-table dynamic vlan 10', [ln('Vlan    Mac Address       Type        Ports'), ln(`  10    ${dots(D.R.mac)}    DYNAMIC     Gi1/0/5`), ...(l2 ? [ln(`  10    ${dots(D.H.mac)}    DYNAMIC     Te1/0/1`)] : [])]];
      else if (L === 'SA' || L === 'SC') c = ['show spanning-tree vlan 10 | begin Interface', [ln('Interface           Role Sts Cost      Prio.Nbr Type'), ln('------------------- ---- --- --------- -------- ----'), ln('Te1/0/1             Root FWD 2         128.1    P2p'), ln(L === 'SC' ? `Te1/0/2             ${x.loop ? 'Desg FWD' : 'Altn BLK'} 2         128.2    P2p` : 'Te1/0/2             Desg FWD 2         128.2    P2p', L === 'SC' && chg(y => y.loop))]];
      else if (L === 'DA' && cap && s.join === 'limit') c = ['show storm-control broadcast', [ln('Interface  Filter State   Upper        Lower        Current'), ln(`Te1/0/1    ${x.filled ? 'Blocking     ' : 'Forwarding   '}  1.00%        1.00%        ${x.filled ? '1.00%' : '0.00%'}`, chg(y => !!y.filled))]];
      else { const out = L === 'DA'; c = ['show interfaces Te1/0/1 | include rate|drops', [ln(`  Input queue: 0/2000/0/0 (size/max/drops/flushes); Total output drops: ${out && x.load.lost > 0.01 ? '48211907' : '0'}`, out && chg(y => y.load.lost > 0.01)), ln(`  30 second input rate ${rate(out ? 2 : Math.min(D.LINK, x.load.want))}`, !out && chg(y => y.load.want)), ln(`  30 second output rate ${rate(out ? Math.min(D.LINK, x.load.want) : 2)}`, out && chg(y => y.load.want))]]; }
      return Kit.cli(L, ...c); },
    title: l => `${l.pk.arp === 2 ? 'ARP reply' : 'ARP broadcast'}${l.pk.vx ? ', VXLAN' : ''}`, packet: l => DciPackets.storm(l) });
}
