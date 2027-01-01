/* A user's VPN: routes, DNS and the way back */
{
  const { vpn, best, ADDR, NAME, TARGET } = Remote, { ST, story, bars, link } = RemoteFig, fig = Kit.mount('remote-vpn', { read: true });
  if (fig) {
    const { $ } = fig, s = { dest: 'wiki', tunnel: 'split', dns: 'company', outer: 'ike', fault: 'none', look: 'PC' };
    const LINKS = [['PC', 'R'], ['R', 'ISP'], ['ISP', 'W'], ['ISP', 'GW'], ['GW', 'CORE'], ['CORE', 'S'], ['CORE', 'D']];
    const topo = new Kit.Topology($('stage'), { nodes: { R: { x: 0.24, y: 0.62 }, ISP: { x: 0.42, y: 0.62 }, GW: { x: 0.62, y: 0.62, sw: 1 }, CORE: { x: 0.81, y: 0.62, sw: 1 } }, hosts: [{ id: 'PC', x: 0.07, y: 0.62 }, { id: 'W', x: 0.42, y: 0.25 }, { id: 'S', x: 0.94, y: 0.28 }, { id: 'D', x: 0.94, y: 0.9 }], links: LINKS.map(link),
      zones: [{ id: 'home', x0: 0, x1: 0.33, label: 'At home' }, { id: 'net', x0: 0.33, x1: 0.51, label: 'Internet' }, { id: 'corp', x0: 0.51, x1: 1, label: 'Company' }], onNode: x => { s.look = x; fig.player.show(); }, onPacket: fig.choose });
    const load = at => {
      const m = vpn(s), T = TARGET[s.dest], tls = s.outer === 'tls', bad = m.ev.length - 1;
      const DONE = { udp: 'no answer', return: 'no answer', nx: 'no such name' }, seg = ph => (e, i) => (e.phase !== ph ? null : i === bad && !m.works ? { kind: 'gap', text: DONE[m.why] || 'lost' } : { kind: ph === 'login' ? 'wait' : 'done', text: { login: 'login', dns: 'asking', app: 'connecting' }[ph] }), since = m.ev.findIndex(e => e.up);
      const lanes = [{ label: 'Tunnel', segs: bars(m.ev, (e, i) => (e.up ? { kind: 'done', text: 'up' } : seg('login')(e, i))) }, { label: 'DNS', segs: bars(m.ev, seg('dns')) }, { label: s.dest === 'wiki' ? 'Wiki' : 'Web', segs: bars(m.ev, seg('app')) }];
      const draws = (i, v, e, id) => {
        const up = e.up, known = m.ev.slice(0, i + 1).some(x => x.known), asking = known || e.phase === 'app' ? 'app' : 'dns', mine = m.ev.filter(x => x.phase === (e.phase === 'login' ? 'login' : e.phase) && x.path);
        if (m.works || (e.phase !== 'app' && !['return', 'nx', 'udp'].includes(m.why))) mine.forEach(x => x.path.slice(1).forEach((b, k) => (v.links[id(x.path[k], b)].band = true)));
        const wide = $('stage').clientWidth >= 480; if (up && wide) v.links['R-ISP'].cost = v.links['ISP-GW'].cost = 'tunnel';
        if (e.pkt && ['ikeInit', 'ikeConfig', 'tlsHello', 'tlsConfig'].includes(e.pkt.kind)) e.slip = tls ? 'TLS' : 'IKE';
        v.nodes = { R: { badge: wide ? 'home router' : '', sel: s.look === 'R' }, ISP: { badge: wide ? 'provider' : '', sel: s.look === 'ISP' }, GW: { badge: wide ? (up ? 'user connected' : 'VPN gateway') : up ? 'user' : '', tone: up ? 'done' : '', sel: s.look === 'GW' }, CORE: { badge: s.fault === 'return' ? (wide ? 'no pool route' : 'no route') : '', sel: s.look === 'CORE' } };
        const rows = up || i >= 1 && s.fault !== 'udp' || i >= 1 && tls ? m.after : m.before, asks = e.phase === 'login' ? ADDR.GW : asking === 'dns' ? (s.dns === 'company' ? ADDR.D : m.R) : ADDR[T], hit = best(rows, asks);
        fig.table(`<h4>PC’s routing table</h4>` + Kit.table(['Network', 'Way out'], [...rows].sort((a, b) => b.net.split('/')[1] - a.net.split('/')[1]).map(r => ({ hot: r === hit, cells: [r.net, r.dev === 'tunnel' ? 'the tunnel' : r.via === 'direct' ? 'Wi-Fi, direct' : `Wi-Fi, by ${r.via}`] })))
          + Kit.table(['Now', ''], [{ cells: ['PC looks up', asks] }, { cells: ['DNS server', s.dns === 'company' ? `${ADDR.D}, company` : `${m.R}, home`] }, { hot: !!e.leak, cells: ['The home network sees', e.leak ? e.leak : `${m.proto} to GW`] }]));
        const line = (text, hot) => ({ text, hot }), L = s.look, inner = m.ev.slice(0, i + 1).some(x => x.path && x.path.includes('CORE')); let out;
        const wg = up ? `10.99.0.10 dev vpn0` : '';
        if (L === 'ISP') out = Kit.cli('ISP', 'show ip route 10.99.0.10', [line('% Network not in table'), line('! Private addresses don’t exist here.')]);
        else if (L === 'R') out = Kit.cli('R', 'show ip nat translations', [line('Pro  Inside global         Inside local          Outside global'), ...(tls ? [line(`tcp  ${ADDR.Rout}:53001    ${(m.me + ':52001').padEnd(21)} ${ADDR.GW}:443`, i < 2)] : [line(`udp  ${ADDR.Rout}:2027     ${(m.me + ':500').padEnd(21)} ${ADDR.GW}:500`, i < 2), ...(i > 0 && s.fault !== 'udp' ? [line(`udp  ${ADDR.Rout}:5500     ${(m.me + ':4500').padEnd(21)} ${ADDR.GW}:4500`, i === 1)] : [])]).slice(0, s.fault === 'udp' && !tls ? 0 : 9)]);
        else if (L === 'GW') out = Kit.cli('GW', 'show ip route 10.99.0.10', up ? [line('Routing entry for 10.99.0.10/32'), line('  Known via "static", distance 1, metric 0 (connected)'), line('  * directly connected, via Virtual-Access1', i === 2)] : [line('% Subnet not in table')]);
        else if (L === 'CORE') out = Kit.cli('CORE', 'show ip route 10.99.0.10', s.fault === 'return' ? [line('% Network not in table', e.lostAt !== undefined)] : [line('Routing entry for 10.99.0.0/24'), line('  Known via "static", distance 1, metric 0'), line('  * 10.20.255.1', inner)]);
        let pc; if (e.phase === 'dns') pc = Kit.cli('PC', `dig ${m.name}`, [line(`;; SERVER: ${s.dns === 'company' ? ADDR.D : m.R}#53`), ...(e.lostAt !== undefined ? [line(';; communications error: timed out', true), line(';; no servers could be reached', true)] : i === bad && m.why === 'nx' ? [line(';; ->>HEADER<<- opcode: QUERY, status: NXDOMAIN', true)] : e.known ? [line(`${m.name}.  300  IN  A  ${ADDR[T]}`, true)] : [line('…')])]);
        else if (e.phase === 'login') pc = Kit.cli('PC', `ip route get ${ADDR.GW}`, [line(`${ADDR.GW} via ${m.R} dev wlan0 src ${m.me}`)]);
        else pc = Kit.cli('PC', `ip route get ${ADDR[T]}`, [line(m.route.via === 'direct' ? `${ADDR[T]} dev wlan0 src ${m.me}` : m.route.dev === 'tunnel' ? `${ADDR[T]} dev vpn0 src ${ADDR.pool}` : `${ADDR[T]} via ${m.R} dev wlan0 src ${m.me}`, true)]);
        fig.cli(L === 'PC' ? pc : `${out}\n\n${pc}`);
      };
      story(fig, topo, LINKS, m, { lanes, draws, views: (e, j) => RemotePackets.vpn(e, j, s), scope: JSON.stringify([s.dest, s.tunnel, s.dns, s.outer, s.fault]) }, at);
    };
    const check = (k, v) => { const e = $('set').querySelector(`input[name="remote-vpn-${k}"][value="${v}"]`); if (e) e.checked = true; s[k] = v; };
    /* Each fault is shown where it bites. Any setting can be changed afterward. */
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; if (k === 'fault') { if (v === 'nonat') { check('dest', 'web'); check('tunnel', 'full'); check('dns', 'company'); } if (v === 'clash' || v === 'return') { check('dest', 'wiki'); check('dns', 'company'); } if (v === 'udp') check('outer', 'ike'); } load(0); fig.player.play(); });
    load(ST * 2.45);
  }
}
