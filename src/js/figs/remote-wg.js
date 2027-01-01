/* WireGuard: keys, AllowedIPs, endpoints */
{
  const { run, ADDR, KEY, LIFE, ends, clock, owner } = RemoteWg, { ST, story, bars, link } = RemoteFig, fig = Kit.mount('remote-wg', { read: true });
  if (fig) {
    const { $ } = fig, s = { scene: 'open', keep: 'off', fault: 'none', look: 'GW' };
    const LINKS = [['PC', 'R'], ['PC', 'M'], ['R', 'ISP'], ['M', 'ISP'], ['ISP', 'GW'], ['GW', 'S']];
    const topo = new Kit.Topology($('stage'), { nodes: { R: { x: 0.28, y: 0.28, up: 1 }, M: { x: 0.28, y: 0.74 }, ISP: { x: 0.5, y: 0.5 }, GW: { x: 0.73, y: 0.5, sw: 1 } }, hosts: [{ id: 'PC', x: 0.07, y: 0.5 }, { id: 'S', x: 0.93, y: 0.5 }], links: LINKS.map(link), onNode: x => { s.look = x; fig.player.show(); }, onPacket: fig.choose });
    const ago = (e, t) => (t === null ? null : e.t - t < 1 ? 'Now' : e.t - t < 60 ? `${e.t - t} seconds ago` : `${Math.floor((e.t - t) / 60)} minute${e.t - t >= 120 ? 's' : ''}${(e.t - t) % 60 ? `, ${(e.t - t) % 60} seconds` : ''} ago`);
    const load = at => {
      const m = run(s), LABEL = { init: 'Initiation', resp: 'Response', keep: 'Keepalive' };
      m.ev.forEach(e => { if (e.pkt && LABEL[e.pkt.kind]) e.slip = LABEL[e.pkt.kind]; });
      const dead = e => e.lostAt !== undefined || !!e.drop;
      const lanes = [{ label: 'Packet', segs: bars(m.ev, e => (!e.pkt ? null : dead(e) ? { kind: 'gap', text: 'lost' } : e.slip ? { kind: 'work', text: { init: 'hello', resp: 'answer', keep: 'alive' }[e.pkt.kind] } : { kind: 'done', text: 'data' })) },
        { label: 'Keys', segs: bars(m.ev, e => (!e.session ? { kind: 'gap', text: 'none' } : e.t - e.shake > LIFE.reject ? { kind: 'gap', text: 'expired' } : { kind: 'done', text: 'valid' })) }, { label: 'NAT', segs: bars(m.ev, e => (e.where === 'M' ? { kind: 'done', text: 'cell' } : e.nat ? { kind: 'done', text: 'entry on R' } : { kind: 'gap', text: 'no entry' })) }];
      const draws = (i, v, e, id) => {
        const way = e.where, old = e.session && e.t - e.shake > LIFE.reject, prev = m.ev[i - 1] || e;
        v.links['PC-R'].cut = way !== 'R' && s.scene === 'move'; v.links['PC-M'] = way === 'M' || $('stage').clientWidth < 480 ? {} : { cost: 'not used' };
        const good = m.works || (m.why === 'idle' && e.nat); if (good && !e.drop && (e.session || i > 1)) { [['PC', way], [way, 'ISP'], ['ISP', 'GW'], ['GW', 'S']].forEach(([a, b]) => (v.links[id(a, b)].band = e.endpoint === ends[way] && e.session && e.nat)); }
        v.nodes = { R: { badge: 'home', sel: s.look === 'R' }, M: { badge: 'cell network', sel: s.look === 'M' }, ISP: { badge: 'provider', sel: s.look === 'ISP' }, GW: { badge: !e.session ? 'no session' : old ? 'keys expired' : 'session', tone: e.session && !old ? 'done' : '', sel: s.look === 'GW' } };
        const checking = e.pkt?.kind === 'data' && e.pkt.dir === 'up', using = !!e.path && e.path[0] === 'GW' && e.pkt.kind === 'data', o = owner(m.tab.gw, ADDR.tun), pcHit = owner(m.tab.pc, ADDR.S);
        fig.table('<h4>GW’s peers</h4>' + Kit.table(['Peer', 'AllowedIPs', 'Endpoint'], m.tab.gw.map(p => ({ hot: (checking || using) && o === p, cells: [p.id === 'PC' && s.fault === 'key' ? 'PC, old key' : p.id, p.allowed.join(', ') || '(none)', p.id === 'PC' ? e.endpoint || '(none)' : '(none)'] })))
          + '<h4>PC’s peer</h4>' + Kit.table(['Peer', 'AllowedIPs', 'Endpoint'], [{ hot: i === 0 && s.scene === 'open' && !!pcHit, cells: ['GW', m.tab.pc[0].allowed.join(', '), `${ADDR.GW}:51820`] }])
          + Kit.table(['Question for GW', 'Answer'], [{ hot: checking || using, cells: [checking ? 'Who may send from 10.99.0.10?' : 'Who gets 10.99.0.10?', o ? `peer ${o.id}` : 'nobody'] }, { hot: e.endpoint !== prev.endpoint, cells: ['Clock', clock(e.t)] }]));
        const line = (text, hot) => ({ text, hot }), L = s.look; let out;
        const show = (dev, name, key, list, end, hs, rx, tx, keep, hot = {}) => Kit.cli(name, `wg show ${dev}`, [line(`interface: ${dev}`), line(`  public key: ${name === 'GW' ? KEY.GW : KEY.PC}`), line(`  listening port: ${name === 'GW' ? 51820 : 51333}`), line(''), line(`peer: ${key}`), ...(end ? [line(`  endpoint: ${end}`, hot.end)] : []), line(`  allowed ips: ${list.join(', ') || '(none)'}`, hot.list), ...(hs ? [line(`  latest handshake: ${hs}`, hot.hs)] : []), ...(rx + tx ? [line(`  transfer: ${rx} B received, ${tx} B sent`, hot.tr)] : []), ...(keep ? [line('  persistent keepalive: every 25 seconds')] : [])]);
        if (L === 'GW') out = show('wg0', 'GW', m.tab.gw[0].key, m.tab.gw[0].allowed, e.endpoint, ago(e, e.shake), e.rx, e.tx, false, { end: e.endpoint !== prev.endpoint, hs: e.shake !== prev.shake, tr: e.rx + e.tx !== prev.rx + prev.tx && i > 0, list: !!e.drop && m.why !== 'key' }) + '\n\n' + show('wg0', 'PC', KEY.GW, m.tab.pc[0].allowed, `${ADDR.GW}:51820`, ago(e, e.pcShake), e.prx, e.ptx, s.keep === 'on', { tr: e.prx + e.ptx !== prev.prx + prev.ptx && i > 0 });
        else if (L === 'ISP') out = Kit.cli('ISP', 'tcpdump -ni eth0', m.ev.slice(Math.max(0, i - 3), i + 1).filter(x => x.pkt && x.path.includes('ISP')).map((x, j, a) => { const from = ends[x.pkt.via].replace(/:(\d+)$/, '.$1'), up = x.pkt.dir === 'up', n = RemoteWg.SIZE[x.pkt.kind]; return line(x.pkt.kind === 'plain' ? `IP ${ADDR.Rout} > ${ADDR.S}: ICMP echo request` : `IP ${up ? from : ADDR.GW + '.51820'} > ${up ? ADDR.GW + '.51820' : from}: UDP, length ${n}`, x === e); }).concat(line('')));
        else { const on = L === 'R' ? e.nat : e.where === 'M' && e.endpoint === ends.M; out = Kit.cli(L, 'conntrack -L -p udp', on ? [line(L === 'R' ? `udp src=${ADDR.PC} dst=${ADDR.GW} sport=51333 dport=51820` : `udp src=${ADDR.Min} dst=${ADDR.GW} sport=51333 dport=51820`), line(L === 'R' ? `    src=${ADDR.GW} dst=${ADDR.Rout} sport=51820 dport=51333 [ASSURED]` : `    src=${ADDR.GW} dst=${ADDR.Mout} sport=51820 dport=40112 [ASSURED]`)] : [line('conntrack: 0 flow entries have been shown.', e.nat !== prev.nat)]); }
        fig.cli(out);
      };
      story(fig, topo, LINKS, m, { lanes, axis: e => clock(e.t), draws, views: (e, j) => RemotePackets.wg(e, j), scope: JSON.stringify([s.scene, s.keep, s.fault]) }, at);
    };
    const check = (k, v) => { const e = $('set').querySelector(`input[name="remote-wg-${k}"][value="${v}"]`); if (e) e.checked = true; s[k] = v; };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; if (k === 'fault' && v !== 'none') check('scene', 'open'); if (k === 'scene' && v !== 'open') check('fault', 'none'); if (k === 'keep' && s.scene === 'open') { check('scene', 'idle'); check('fault', 'none'); } load(0); fig.player.play(); });
    load(ST * 3.5);
  }
}
