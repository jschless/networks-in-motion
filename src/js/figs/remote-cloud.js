/* One connection in a cloud network, and every rule that judges it */
{
  const { run, routes, NET, HOST, EPH } = RemoteCloud, { ST, story, bars, link } = RemoteFig, fig = Kit.mount('remote-cloud', { read: true });
  if (fig) {
    const { $ } = fig, s = { flow: 'office', fault: 'none', look: 'RA' };
    const LINKS = [['O', 'R1'], ['R1', 'GW'], ['GW', 'RA'], ['RA', 'W'], ['RA', 'D'], ['RA', 'RB'], ['RB', 'B'], ['RB', 'RC'], ['RC', 'C']];
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.075, y: 0.45, up: 1 }, GW: { x: 0.265, y: 0.45, sw: 1, up: 1 }, RA: { x: 0.46, y: 0.45, up: 1 }, RB: { x: 0.7, y: 0.45, up: 1 }, RC: { x: 0.915, y: 0.45, up: 1 } }, hosts: [{ id: 'O', x: 0.075, y: 0.85 }, { id: 'W', x: 0.37, y: 0.85 }, { id: 'D', x: 0.55, y: 0.85 }, { id: 'B', x: 0.7, y: 0.85 }, { id: 'C', x: 0.915, y: 0.85 }], links: LINKS.map(link),
      zones: [{ id: 'office', x0: 0, x1: 0.16, label: 'Office' }, { id: 'A', x0: 0.16, x1: 0.6, label: 'VPC A' }, { id: 'B', x0: 0.6, x1: 0.81, label: 'VPC B' }, { id: 'C', x0: 0.81, x1: 1, label: 'VPC C' }], onNode: x => { s.look = x; fig.player.show(); }, onPacket: fig.choose });
    const load = at => {
      const m = run(s), n = m.ev.length, kinds = ['Packet', 'SG', 'ACL', 'Route'], of = { SG: /^Security/, ACL: /^Network/, Route: /route|Route|Peering/ };
      const lanes = kinds.map(k => ({ label: k, segs: k === 'Packet' ? bars(m.ev, e => (e.lostAt !== undefined ? { kind: 'gap', text: 'lost' } : { kind: 'done', text: e.pkt === 'syn' ? 'SYN' : 'SYN, ACK' })) : bars(m.ev, (e, i) => { const mine = m.checks.slice(i ? m.ev[i - 1].upto : 0, e.upto).filter(c => of[k].test(c.where)), last = mine[mine.length - 1]; return last && (last.result === 'dropped' ? { kind: 'gap', text: 'drops' } : { kind: 'done', text: 'passes' }); }) }));
      const draws = (i, v, e, id) => {
        if (m.works) m.ev.filter(x => x.pkt === 'syn').forEach(x => x.path.slice(1).forEach((b, k) => (v.links[id(x.path[k], b)].band = true)));
        if ($('stage').clientWidth >= 480) { v.links['R1-GW'].cost = 'IPsec'; v.links['RA-RB'].cost = v.links['RB-RC'].cost = 'peering'; }
        Object.assign(v.nodes, { R1: { sel: s.look === 'R1' }, GW: { sel: s.look === 'GW' }, RA: { sel: s.look === 'RA' }, RB: { sel: s.look === 'RB' }, RC: { sel: s.look === 'RC' } });
        const from = i ? m.ev[i - 1].upto : 0;
        fig.table('<h4>Who has judged the connection</h4>' + Kit.table(['Check', 'Rule that matched', 'Result'], m.checks.slice(0, e.upto).map((c, j) => ({ hot: j >= from, cells: [c.where, c.rule, c.result] })).concat(e.upto ? [] : [{ cells: ['None yet', '', ''] }])));
        const line = (text, hot) => ({ text, hot }), L = s.look, T = HOST[m.to], tab = net => `${('Destination').padEnd(16)}Target\n` + routes(net, s).map(([a, b]) => a.padEnd(16) + b).join('\n');
        let html;
        if (L === 'R1') html = Kit.cli('R1', 'show ip route bgp', [line('B        10.50.0.0/16 [20/100] via 169.254.10.1, 03:12:44')]) + (s.flow === 'edge' ? '\n\n' + Kit.cli('R1', 'show ip route static', [line('S        10.51.0.0/16 [1/0] via 169.254.10.1', true)]) : '');
        else if (L === 'GW') html = Kit.esc('The VPN gateway of VPC A has no command line.\nIts two tunnels end at 198.51.100.20 and 198.51.100.84.\nRoutes learned from R1 by BGP:   10.20.0.0/16\nRoutes announced to R1 by BGP:   10.50.0.0/16');
        else { const net = L[1], logs = T.net === net && m.ev[i].logged ? m.log.slice(0, e.logged) : [], was = i ? m.ev[i - 1].logged : 0;
          html = Kit.esc(`Route table in VPC ${net}\n${tab(net)}\n\nFlow log of ${T.net === net ? m.to : 'this VPC'}\nsource          destination     sport  dport  action\n`) + (logs.length ? logs.map(([a, b, x, y, ok], j) => { const t = Kit.esc(`${a.padEnd(16)}${b.padEnd(16)}${String(x).padEnd(7)}${String(y).padEnd(7)}${ok ? 'ACCEPT' : 'REJECT'}`); return j >= was ? `<mark>${t}</mark>` : t; }).join('\n') : 'nothing yet'); }
        fig.cli(html);
      };
      story(fig, topo, LINKS, m, { lanes, draws, views: (e, j) => RemotePackets.cloud(e, j, m), scope: JSON.stringify([s.flow, s.fault]) }, at);
    };
    const check = (k, v) => { const e = $('set').querySelector(`input[name="remote-cloud-${k}"][value="${v}"]`); if (e) e.checked = true; s[k] = v; };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; if (k === 'fault' && v !== 'none' && (s.flow === 'hop' || s.flow === 'edge')) check('flow', 'office'); if (k === 'flow' && (v === 'hop' || v === 'edge')) check('fault', 'none'); s.look = { peer: 'RB', hop: 'RB' }[s.flow] || 'RA'; load(0); fig.player.play(); });
    load(ST * 2.5);
  }
}
