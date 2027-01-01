/* One subnet in two sites, seen from the router outside */
{
  const D = Dci, P = DciPackets;
  DciFig('dci-split', { s: { announce: 'both', event: 'cut', vote: 'third', look: 'W' }, keys: ['announce', 'event', 'vote'], run: D.split, open: [3, 9.1], fix: (s, k) => { if (k === 'vote' && s.event === 'steady') s.event = 'cut'; },
    nodes: { W: { x: 0.26, y: 0.5 }, GA: { x: 0.58, y: 0.2, sw: 1, up: 1 }, GB: { x: 0.58, y: 0.78, sw: 1 } }, hosts: [{ id: 'U', x: 0.06, y: 0.5 }, { id: 'V', x: 0.9, y: 0.2 }, { id: 'S', x: 0.9, y: 0.62 }, { id: 'C', x: 0.9, y: 0.92 }],
    links: [['U', 'W'], ['W', 'GA'], ['W', 'GB'], ['GA', 'GB'], ['GA', 'V'], ['GB', 'S'], ['GB', 'C']],
    view: ({ x, v }) => { const { st } = x, L = v.links; L['GA-GB'].cut = !st.dci; if (!st.up.GA) for (const l of ['W-GA', 'GA-GB', 'GA-V']) L[l].cut = true;
      if (st.up.GA) { L['GA-V'].cost = '10.1.10.50'; L['GA-V'].short = '.50'; } L['GB-S'].cost = st.act.includes('B') ? '10.1.10.50' : 'standby'; L['GB-S'].short = st.act.includes('B') ? '.50' : 'idle'; L['GB-C'].cost = '10.1.10.60'; L['GB-C'].short = '.60';
      v.nodes.GA.badge = st.up.GA ? 'site A' : 'no power'; v.nodes.GB.badge = 'site B'; },
    lanes: (m, lane) => { const bar = f => (!f.length ? null : (n => (n === 2 ? (new Set(f.map(y => y.at)).size > 1 ? ['work', 'two places'] : f.some(y => y.tromb) ? ['path', 'by a detour'] : ['done', 'fine']) : ['gap', n ? 'half lost' : 'all lost']))(f.filter(y => y.ok).length));
      return [{ label: 'V, in A', segs: lane(x => (x.st.up.GA ? ['done', 'active'] : ['gap', 'dead'])) }, { label: 'S, in B', segs: lane(x => (x.st.act.includes('B') ? ['work', 'active'] : ['wait', 'standby'])) }, { label: 'U to V', segs: lane(x => bar(x.v)) }, { label: 'U to C', segs: lane(x => bar(x.c)) }]; },
    table: ({ x, chg }) => { const f = a => { const n = a.filter(y => y.ok).length, t = a.filter(y => y.tromb).length; return `${n} of 2${t ? `, ${t} by a detour` : ''}`; };
      return Kit.table(['W’s routes', 'Next hop'], x.rib.map(r => ({ hot: chg(y => y.rib.find(q => q.net === r.net)?.via), cells: [r.net, r.via.join(' and ')] }))) + '<h4>What works</h4>' + Kit.table(['', 'Now'], [{ hot: chg(y => y.st.act), cells: ['10.1.10.50 answers in', x.st.act.map(a => 'site ' + a).join(' and ') || 'no site'] }, { hot: chg(y => f(y.v)), cells: ['U reaches 10.1.10.50', f(x.v)] }, { hot: chg(y => f(y.c)), cells: ['U reaches C', f(x.c)] }, { hot: chg(y => y.copies), cells: ['Versions of the data', x.copies === 2 ? 'two, different' : 'one'] }]); },
    cli: ({ x, s, chg }) => { const L = s.look, ln = (text, hot) => ({ text, hot }), nh = { GA: '192.0.2.1', GB: '192.0.2.3' }, { st } = x; 
      if (L === 'W') { const r = D.pick(x.rib, D.V), host = r.net.endsWith('/32'); return Kit.cli('W', `show ip route ${D.V}`, [ln(`Routing entry for ${r.net}`), ln('  Known via "bgp 65000", distance 20, metric 0'), ln('  Routing Descriptor Blocks:'), ...r.via.map((g, i) => ln(`  ${i ? ' ' : '*'} ${nh[g]}, from ${nh[g]}`, chg(y => D.pick(y.rib, D.V).via))), ...(host ? [] : [ln(`! ${D.C} uses the same entry`)])]); }
      if (!st.up[L]) return Kit.cli(L, 'show ip arp vlan 10', [ln('(no power)')]); const here = L === 'GA' ? 'A' : 'B';
      const e = (ip, mac) => `Internet  ${ip.padEnd(15)} ${mac ? '       4   ' + mac : '       0   Incomplete    '}  ARPA   Vlan10`, v = y => (y.st.act.includes(here) ? (here === 'A' ? '0200.0000.0d01' : '0200.0000.0d02') : y.st.dci && y.st.act.length && y.st.up.GA ? '0200.0000.0d01' : null), c = y => (here === 'B' || y.st.dci ? '0200.0000.0d03' : null);
      return Kit.cli(L, 'show ip arp vlan 10', [ln('Protocol  Address          Age (min)  Hardware Addr   Type   Interface'), ln(e(D.V, v(x)), chg(v)), ln(e(D.C, c(x)), chg(c))]); },
    title: l => (l.pk.bgp ? `BGP from ${l.pk.bgp.by}` : `${l.pk.reply ? 'SYN-ACK' : 'SYN'}, connection ${l.pk.flow + 1}${l.pk.vx ? ', VXLAN' : ''}`),
    packet: (l, key, m, scope) => { if (!l.pk.bgp) return P.web(l); const list = P.messages(m); return P.plain(list, list.findIndex(z => z.key === key), scope); } });
}
