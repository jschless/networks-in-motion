/* A device without a supplicant, in seconds */
{
  const { wait, VLAN } = Dot1x, fig = Kit.mount('dot1x-wait', { read: true });
  if (fig) {
    const { $, player } = fig, s = { dev: 'pc', tx: 30, reauth: 2, start: 'dot1x' }, T = 24;
    const topo = new Kit.Topology($('stage'), { nodes: { SW1: { x: 0.5, y: 0.5, sw: 1 } }, hosts: [{ id: 'P', x: 0.1, y: 0.5 }, { id: 'AS', x: 0.9, y: 0.22 }, { id: 'D', x: 0.9, y: 0.78 }], links: [['P', 'SW1'], ['SW1', 'AS'], ['SW1', 'D']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: () => {}, onPacket: fig.choose });
    const load = at => {
      const m = wait(s), SC = m.end / T, end = m.end, h = x => Math.min(T, x / SC), low = s.start === 'low';
      /* Give each message the time there is before the next one. Skip it if that is too short to see. Every one has a mark in its lane. */
      const legs = m.log.flatMap((e, i) => ({ eap: [['SW1', 'P', 'EAP identity?', 'EAP?', 'slip']], dhcp: [['P', 'SW1', 'Discover', 'DHCP', 'slip'], ...(e.ok ? [['SW1', 'D', 'Discover', 'DHCP', 'slip']] : [])], frame: [['P', 'SW1', '', '', 'dot']], mab: [['SW1', 'AS', 'Request, MAC', 'Req', 'slip']], accept: [['AS', 'SW1', 'Accept', 'Yes', 'slip']] }[e.kind]).map(l => ({ e, i, l })));
      legs.forEach((x, k) => { x.at = Math.max(h(x.e.t), k ? legs[k - 1].at + legs[k - 1].len : 0); const next = legs.slice(k + 1).find(y => y.e.t > x.e.t + 1), room = ((next ? h(next.e.t) : T) - x.at) / (1 + legs.slice(k + 1).filter(y => y.e.t <= x.e.t + 1).length); x.len = Math.max(0, Math.min(0.8, room * 0.95)); });
      const bits = (stop, ok, a, b, c) => [{ a: 0, b: h(stop), kind: 'wait', text: a }, ...(ok < Infinity ? [{ a: h(stop), b: h(ok), kind: 'wait', text: b }, { a: h(ok), b: T, kind: 'done', text: c }] : [{ a: h(stop), b: T, kind: 'wait', text: b }])].filter(x => x.b > x.a);
      const ticks = k => m.log.filter(e => e.kind === k).map(e => h(e.t));
      const lanes = [{ label: 'EAP', segs: [], ticks: ticks('eap') }, { label: 'Port', segs: bits(m.first, m.accept, low ? 'ACL only' : 'blocked', low ? 'ACL only' : m.accept === Infinity ? 'waits for a frame that never comes' : 'needs a frame', low ? 'open' : `VLAN ${VLAN.mab}`) }, { label: 'DHCP', segs: [], ticks: ticks('dhcp') },
        { label: 'IP', segs: s.dev === 'quiet' ? [{ a: 0, b: T, kind: 'done', text: 'fixed address' }] : [{ a: 0, b: h(Math.min(m.self, m.address)), kind: 'wait', text: 'none' }, ...(m.self < Infinity ? [{ a: h(m.self), b: h(m.address), kind: 'gap', text: '169.254.x.x' }] : []), { a: h(m.address), b: T, kind: 'done', text: `VLAN ${low ? VLAN.data : VLAN.mab}` }] }];
      const draw = (q, playing) => {
        const t = q * SC, open = m.open(t), ip = m.hasIp(t), v = { links: { 'P-SW1': { cost: 'Gi1/0/5', short: '1/0/5' } }, nodes: {}, moving: [] };
        if (!open && !low) v.links['P-SW1'].block = ['SW1']; if (ip && (open || low)) v.links['P-SW1'].band = true, v.links['SW1-D'] = { band: true };
        v.nodes.SW1 = { sel: true, badge: open ? 'port open' : low ? 'port ACL' : 'port blocked', tone: open ? 'done' : '' };
        if (q < T) legs.forEach(x => { if (x.len < 0.22) return; const u = (q - x.at) / x.len; if (u < 0 || u >= 1) return; const [from, to, text, short, kind] = x.l, dies = x.e.kind === 'dhcp' && !x.e.ok;
          v.moving.push(dies && u > 0.7 ? { kind: 'dot', lost: true, from, to, p: 0.72 } : { kind, key: String(x.i), from, to, p: 0.12 + u * (dies ? 0.75 : 0.72), text, short }); });
        topo.update(v); fig.say(m.note(t), playing);
        const asked = m.log.filter(e => e.kind === 'eap' && e.t <= t + 1e-6).length, sent = m.log.filter(e => e.kind === 'dhcp' && e.t <= t + 1e-6), near = x => x > 0 && t >= x - 1e-6 && t - x < SC * 1.2, sec = x => `${Math.round(x)} s`;
        fig.table(Kit.table(['', 'Now'], [{ cells: ['Time after link up', sec(t)] }, { cells: ['EAP requests sent', s.start === 'mab' ? 'none, MAB first' : `${asked} of ${s.reauth + 1}`] }, { hot: near(m.accept), cells: ['Port', open ? (low ? 'open, with an ACL' : `open, VLAN ${VLAN.mab}`) : low ? 'DHCP, DNS, TFTP only' : 'blocked'] }, { cells: ['Discovers sent', String(sent.length)] }, { hot: near(m.address) || near(m.self), cells: ['Device’s address', s.dev === 'quiet' ? 'fixed, 10.0.10.50' : ip ? `from DHCP, VLAN ${low ? VLAN.data : VLAN.mab}` : m.selfIp(t) ? '169.254.x.x' : 'none'] }]) + `<h4>In the end</h4><p class="none">${m.address === Infinity ? 'The device never gets in.' : `It ${low ? 'has full access' : 'has an address'} after ${sec(low ? m.accept : m.address)}.`}${m.first ? ` 802.1X alone took ${m.first} s.` : ''}</p>`);
        fig.cli(Kit.cli('SW1', 'show dot1x interface Gi1/0/5 | include Period|Max', [{ text: 'QuietPeriod               = 60' }, { text: 'SuppTimeout               = 30' }, { text: `ReAuthMax                 = ${s.reauth}` }, { text: 'MaxReq                    = 2' }, { text: `TxPeriod                  = ${s.tx}` }]) + '\n\n'
          + Kit.cli('SW1', 'show authentication sessions interface Gi1/0/5', [{ text: 'Interface  MAC Address     Method  Domain  Status' }, { hot: near(m.accept), text: `Gi1/0/5    ${t >= m.frame ? '0200.0000.000a  mab     ' : '(unknown)       N/A     '}${open ? 'DATA    Auth' : 'UNKNOWN Unauth'}` }]));
        if (!playing) { const N = { eap: 'EAP-Request, identity', dhcp: 'DHCP Discover', mab: 'Access-Request, MAC', accept: 'Access-Accept' }, list = m.log.map((e, i) => ({ e, key: String(i) })).filter(o => o.e.kind !== 'frame' && o.e.t <= t + 1e-6).map(o => ({ key: o.key, text: N[o.e.kind], sub: `${sec(o.e.t)}${o.e.kind === 'dhcp' && !o.e.ok ? ', dropped' : ''}` })).reverse(); fig.packets(list, k => Dot1xPackets.timed(m, m.log[+k]), JSON.stringify(s), list[0]?.key); }
      };
      const step = [5, 10, 20, 30, 60].find(x => end / x <= 9), axis = []; for (let x = 0; x <= end; x += step) axis.push({ t: x / SC, text: x ? x + ' s' : '0' });
      player.load({ duration: T, stops: [...new Set([...m.notes.map(n => n.t / SC), T])], lanes, axis, draw }, at === undefined ? T : at);
    };
    fig.set((k, v) => { s[k] = k === 'tx' || k === 'reauth' ? +v : v; load(0); player.play(); });
    load();
  }
}
