/* Two filters: the virtual network at the first edge, the group tag at the last */
{
  const { HOST, GROUP, CELLS, tags, IID } = Sdaccess, fig = Kit.mount('sdaccess-tags', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { who: 'C', app: 'print', fault: 'none', look: 'E2' }, line = text => ({ text });
    const links = [['ISE', 'I1'], ['I1', 'E1'], ['I1', 'E2'], ['I1', 'B1'], ['B1', 'F'], ['E1', 'A'], ['E1', 'C'], ['E1', 'V'], ['E2', 'P']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { ISE: { x: 0.17, y: 0.17, sw: 1, up: 1 }, I1: { x: 0.5, y: 0.5, sw: 1 }, B1: { x: 0.56, y: 0.17, sw: 1, up: 1 }, F: { x: 0.87, y: 0.17, sw: 1, up: 1 }, E1: { x: 0.22, y: 0.6, sw: 1 }, E2: { x: 0.8, y: 0.6, sw: 1 } }, hosts: [{ id: 'A', x: 0.07, y: 0.92 }, { id: 'C', x: 0.22, y: 0.92 }, { id: 'V', x: 0.37, y: 0.92 }, { id: 'P', x: 0.8, y: 0.92 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const o = { topo, links, model: () => tags(s), scope: () => JSON.stringify([s.who, s.app, s.fault]),
      label: (p, l) => (p.type === 'accept' ? `Access-Accept, ${p.sgt ? 'tag ' + p.sgt : 'no tag'}` : `TCP SYN, port ${p.port}${HOST[l.from] || HOST[l.to] || l.to === 'F' ? '' : ', tag ' + p.sgt}`),
      lanes: m => [{ label: 'ISE', segs: SdaccessWalk.bars(m.steps, x => (x.phase === 'login' ? ['log in', 'work'] : x.state.ise ? null : ['off', 'gap'])) }, { label: 'Packet', segs: SdaccessWalk.bars(m.steps, x => (x.phase === 'data' ? [x.state.done ? (x.state.done.ok ? 'permit' : 'drop') : 'on the way', x.state.done && !x.state.done.ok ? 'gap' : 'path'] : null)) }],
      paint: (v, x, was, done) => {
        const { src, dst, ise } = x.state; v.links['ISE-I1'].cut = !ise;
        v.nodes = { ISE: { badge: ise ? '' : 'off', tone: ise ? 'done' : '' }, I1: { badge: 'routes only' }, B1: { badge: 'border' }, F: { badge: 'firewall' }, E1: { tone: src !== null ? 'done' : '' }, E2: { tone: x.state.rules ? 'done' : '' } };
        for (const k in v.nodes) v.nodes[k].sel = s.look === k;
        v.links[`E1-${s.who}`].cost = src === null || (!was && !done) ? '' : `tag ${src}`; v.links['E2-P'].cost = dst === null || (was?.state.dst === null && !done) ? '' : `tag ${dst}`;
      },
      side: (x, was, done) => {
        const m = o.last = tags(s), d = done && x.state.done, st = x.state, hot = (r, c) => d && d.by === 'E2' && m.src === r && m.dst === c, cell = (r, c) => { const z = CELLS[`${r}-${c}`]; return z ? (z.port ? 'port 9100 only' : 'deny all') : 'permit (default)'; };
        return Kit.table(['From \\ to', 'Printers, 40', 'Unknown, 0'], [20, 30, 0].map(r => ({ hot: hot(r, 40) || hot(r, 0), cells: [`${GROUP[r]}, ${r}`, cell(r, 40) + (hot(r, 40) ? ' ◂' : ''), cell(r, 0) + (hot(r, 0) ? ' ◂' : '')] })))
          + '<h4>This packet</h4>' + Kit.table(['', 'Now'], [{ cells: ['Virtual network', `${m.vn}, VNI ${IID[m.vn]}`] }, { cells: ['Sender’s group', st.wrote === null ? 'not sent yet' : `${m.src}, in the header`] }, { cells: ['Receiver’s group', m.vn === 'IOT' ? 'never looked up' : st.dst === null ? 'not known yet' : `${m.dst}, on E2’s port`] }, { hot: !!d, cells: ['Verdict', d ? `${d.ok ? 'permit' : 'drop'}, by ${d.by}: ${d.rule}` : 'none yet'] }]);
      },
      cli: x => {
        const R = s.look, st = x.state, m = tags(s), d = st.done, rules = st.rules ? [line(`IPv4 Role-based permissions from group 20:Employees to group 40:Printers:`), { hot: d?.rule === 'PRINT_ONLY', text: '        PRINT_ONLY-01' }, line('IPv4 Role-based permissions from group 30:Contractors to group 40:Printers:'), { hot: d?.rule === 'Deny IP', text: '        Deny IP-00' }] : [];
        if (R === 'ISE') return st.ise ? Kit.cli('ISE', 'live log', st.src === null ? [line('(no logins yet)')] : [line('Identity              Device   VLAN   Group'), { hot: !m.src, text: `${{ A: 'employee', C: 'contractor', V: HOST.V.mac }[s.who].padEnd(22)}E1       ${{ A: 1021, C: 1022, V: 1031 }[s.who]}   ${m.src || 'none'}` }, ...(st.dst === null ? [] : [{ hot: !m.dst, text: `${HOST.P.mac.padEnd(22)}E2       1023   ${m.dst || 'none'}` }])]) : '(ISE is off)';
        if (R === 'E1') return Kit.cli('E1', `show cts role-based sgt-map vrf ${m.vn} all`, [line('Active IPv4-SGT Bindings Information'), line(''), line('IP Address              SGT     Source'), line('============================================'), ...(m.src ? [{ hot: true, text: `${HOST[s.who].ip.padEnd(24)}${m.src}      LOCAL` }] : [{ hot: true, text: `(nothing for ${HOST[s.who].ip})` }])]);
        if (R === 'F') return Kit.cli('F', 'show logging', [d?.by === 'F' ? { hot: true, text: `%ASA-4-106023: Deny tcp src IOT:${HOST.V.ip}/50050 dst CAMPUS:${HOST.P.ip}/${m.port} by access-group "IOT_IN"` } : line('(nothing about this packet)')]);
        if (R === 'B1' || R === 'I1') return Kit.cli(R, 'show cts role-based permissions', [line('IPv4 Role-based permissions default:'), line('        Permit IP-00'), line(R === 'B1' ? '(no group rules here: no member of a filtered group is attached)' : '(not part of the policy)')]);
        const n = d?.by === 'E2' ? 1 : 0, row = (a, b, hit) => ({ hot: hit, text: `${String(a).padEnd(8)}${String(b).padEnd(8)}0          ${String(hit && !d.ok ? 1 : 0).padEnd(11)}0          ${hit && d.ok ? 1 : 0}` });
        return Kit.cli('E2', 'show cts role-based permissions', [line('IPv4 Role-based permissions default:'), { hot: n && d.ok && !CELLS[`${m.src}-${m.dst}`], text: '        Permit IP-00' }, ...rules]) + '\n\n' + Kit.cli('E2', 'show cts role-based counters', [line('From    To      SW-Denied  HW-Denied  SW-Permitt HW-Permitt'), row('*', '*', !!n && !CELLS[`${m.src}-${m.dst}`]), ...(st.rules ? [row(20, 40, !!n && m.src === 20), row(30, 40, !!n && m.src === 30)] : [])]);
      } };
    fig.set((k, v) => { s[k] = v; if (s.who === 'V') s.look = 'F'; else if (s.look === 'F') s.look = 'E2'; SdaccessWalk.load(fig, o); player.play(); });
    SdaccessWalk.load(fig, o, { step: 3, part: 0.7 });
  }
}
