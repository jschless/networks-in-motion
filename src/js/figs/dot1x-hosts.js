/* Several devices behind one port */
{
  const { hosts, MODES, SETS, WHO, ASK, VLAN } = Dot1x, fig = Kit.mount('dot1x-hosts', { read: true });
  if (fig) {
    const { $, player } = fig, s = { set: 'all', mode: 'domain', open: 'closed', b: 'unknown', viol: 'shut' };
    const SHAPE = { phone: { mid: { PH: [0.3, 0.5] }, ends: { A: [0.07, 0.5] }, links: [['A', 'PH'], ['PH', 'SW1']] }, hub: { mid: { HUB: [0.3, 0.5] }, ends: { A: [0.07, 0.22], B: [0.07, 0.78] }, links: [['A', 'HUB'], ['B', 'HUB'], ['HUB', 'SW1']] },
      all: { mid: { HUB: [0.23, 0.5], PH: [0.41, 0.5] }, ends: { A: [0.06, 0.22], B: [0.06, 0.78] }, links: [['A', 'HUB'], ['B', 'HUB'], ['HUB', 'PH'], ['PH', 'SW1']] } };
    const topo = Object.fromEntries(Object.entries(SHAPE).map(([k, v]) => { const box = document.createElement('div'); $('stage').append(box);
      const P = ([x, y]) => ({ x, y }); return [k, { box, v, t: new Kit.Topology(box, { nodes: { SW1: { x: 0.7, y: 0.5, sw: 1 }, ...Object.fromEntries(Object.entries(v.mid).map(([id, p]) => [id, { ...P(p), sw: 1 }])) }, hosts: [...Object.entries(v.ends).map(([id, p]) => ({ id, ...P(p) })), { id: 'AS', x: 0.94, y: 0.16 }, { id: 'N', x: 0.94, y: 0.5 }], links: [...v.links, ['SW1', 'AS'], ['SW1', 'N']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: () => {}, onPacket: fig.choose }) }]; }));
    const way = d => ({ phone: { PH: ['PH'], A: ['A', 'PH'] }, hub: { A: ['A', 'HUB'], B: ['B', 'HUB'] }, all: { PH: ['PH'], A: ['A', 'HUB', 'PH'], B: ['B', 'HUB', 'PH'] } }[s.set][d]);
    const HOP = 0.3, SAY = { all: 'everything', acl: 'DHCP, DNS, TFTP', none: 'nothing' };
    const load = at => {
      const m = hosts(s), T = m.end, cur = topo[s.set], linkId = (a, b) => cur.t.links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id, last = s.set === 'hub' ? 'HUB' : 'PH';
      for (const k in topo) topo[k].box.style.display = k === s.set ? '' : 'none';
      const KIND = { all: 'done', acl: 'loop', none: 'gap' };
      const lanes = [{ label: 'Port', segs: m.port.map((x, i) => ({ a: x.t, b: m.port[i + 1]?.t ?? T, kind: { blocked: 'wait', limited: 'wait', open: 'done', down: 'gap' }[x.state], text: x.state })) }, ...m.list.map(d => ({ label: { PH: 'Phone', A: 'PC A', B: 'B' }[d], segs: m.dev[d].log.slice(1).map((x, i) => ({ a: x.t, b: m.dev[d].log[i + 2]?.t ?? T, kind: x.status === 'being checked' && x.access === 'none' ? 'wait' : KIND[x.access], text: x.access === 'all' ? `VLAN ${x.vlan}` : x.access === 'acl' ? 'DHCP only' : x.status === 'being checked' ? 'checking' : 'nothing' })) }))];
      const draw = (t, playing) => {
        const v = { links: {}, nodes: {}, moving: [] }, up = m.portAt(t), now = Object.fromEntries(m.list.map(d => [d, m.at(d, t)])), any = m.list.some(d => now[d].access === 'all');
        cur.t.links.forEach(l => (v.links[l.id] = {})); const pl = linkId(last, 'SW1');
        m.list.forEach(d => { if (now[d].access !== 'all') return; const w = [...way(d), 'SW1', 'N']; w.slice(1).forEach((x, i) => (v.links[linkId(w[i], x)].band = true)); });
        v.links[pl].cut = up === 'down'; if (up !== 'down' && !any && m.o.open === 'closed') v.links[pl].block = ['SW1'];
        v.nodes.SW1 = { sel: true, badge: { blocked: 'port blocked', limited: 'port ACL', open: s.open === 'low' ? 'port ACL' : 'port open', down: 'err-disabled' }[up], tone: up === 'open' ? 'done' : '' };
        if (cur.v.mid.PH) v.nodes.PH = { badge: 'phone', tone: now.PH.access === 'all' ? 'done' : '' };
        if (cur.v.mid.HUB) v.nodes.HUB = { badge: 'hub' };
        if (t < T) {
          m.auths.forEach(a => { const seg = (from, to, t0, text, short, key) => { const u = (t - t0) / 0.75; if (u >= 0 && u < 1) v.moving.push({ kind: 'slip', key, from, to, p: 0.15 + u * 0.7, text, short }); };
            if (a.how === 'tls') seg(last, 'SW1', a.t - 0.75, 'EAP', 'EAP'); seg('SW1', 'AS', a.t, 'Request', 'Req', a.d + 'q'); seg('AS', 'SW1', a.t + 0.02 + 0.75, a.ok ? 'Accept' : 'Reject', a.ok ? 'Yes' : 'No', a.d + 'a'); });
          m.list.forEach(d => m.dev[d].frames.forEach(f => { const acc = m.at(d, f).access, w = [...way(d), 'SW1', 'N'], n = w.length - 1, stop = acc === 'all' ? n : n - 1, k = (t - f) / HOP, i = Math.floor(k); if (k < 0) return;
            if (i < stop) v.moving.push({ kind: 'dot', from: w[i], to: w[i + 1], p: k - i }); else if (acc !== 'all' && k < stop + 1.4) v.moving.push({ kind: 'dot', lost: true, from: w[stop - 1], to: w[stop], p: 0.72 }); }));
        }
        cur.t.update(v); fig.say(m.note(t), playing);
        const fresh = d => m.dev[d].log.some(x => x.t > 0 && x.t <= t + 1e-6 && t - x.t < 1.2);
        fig.table(Kit.table(['Device', 'Status', 'VLAN', 'May send'], m.list.map(d => ({ hot: fresh(d), cells: [{ PH: 'Phone', A: 'PC A', B: 'Laptop B' }[d], now[d].status, now[d].access === 'none' ? 'none' : now[d].vlan, SAY[now[d].access]] }))));
        const IFN = 'Gi1/0/5', macs = { PH: '0200.0000.0070', A: '0200.0000.000a', B: '0200.0000.000b' }, here = m.list.filter(d => m.at(d, t).status !== 'not plugged in' && !/violation|port is down|never/.test(now[d].status));
        const row = d => { const x = now[d], a = m.auths.find(q => q.d === d); return { hot: fresh(d), text: `${IFN.padEnd(11)}${macs[d]}  ${a.how === 'mab' ? 'mab    ' : 'dot1x  '} ${(d === 'PH' && x.status === 'authorized' ? 'VOICE' : x.status === 'being checked' ? 'UNKNOWN' : 'DATA').padEnd(8)}${x.status === 'authorized' ? 'Auth' : 'Unauth'}` }; };
        const bad = m.list.filter(d => m.dev[d].log.some(x => x.status === 'violation' && x.t <= t + 1e-6));
        fig.cli([Kit.cli('SW1', 'show running-config interface Gi1/0/5 | include host-mode|open|violation|access-group', [{ text: s.open === 'low' ? ' ip access-group PRE-AUTH in' : '' }, { text: ` authentication host-mode ${MODES[s.mode]}` }, { text: s.open !== 'closed' ? ' authentication open' : '' }, { text: s.viol === 'restrict' ? ' authentication violation restrict' : '' }].filter(x => x.text)),
          Kit.cli('SW1', 'show authentication sessions interface Gi1/0/5', here.length ? [{ text: 'Interface  MAC Address     Method  Domain  Status' }, ...here.map(row)] : [{ text: 'No sessions match supplied criteria.' }]),
          ...bad.map(d => Kit.esc(`%AUTHMGR-5-SECURITY_VIOLATION: Security violation on the interface GigabitEthernet1/0/5, new MAC address (${macs[d]}) is seen.`) + (s.viol === 'shut' ? `\n<mark>${Kit.esc('%PM-4-ERR_DISABLE: security-violation error detected on Gi1/0/5, putting Gi1/0/5 in err-disable state')}</mark>` : ''))].join('\n\n'));
        if (!playing) {
          const list = m.auths.flatMap(a => [{ key: a.d + 'q', t: a.t, text: 'Access-Request', sub: `SW1 to AS, for ${WHO[a.d]}` }, { key: a.d + 'a', t: a.t + 0.77, text: a.ok ? 'Access-Accept' : 'Access-Reject', sub: `AS to SW1, for ${WHO[a.d]}` }]).filter(x => x.t <= t + 1e-6).reverse();
          fig.packets(list, k => Dot1xPackets.check(m.auths.find(a => a.d === k.slice(0, -1)), k.endsWith('a')), JSON.stringify(s), list[0]?.key);
        }
      };
      player.load({ duration: T, stops: [...m.notes.map(n => n.t), T], lanes, axis: [{ t: 0, text: 'link' }, ...m.list.map((d, i) => ({ t: 1 + i * Dot1x.STEP, text: { PH: 'phone', A: 'PC A', B: 'laptop B' }[d] }))], draw }, at === 'end' ? T : at);
    };
    const dim = () => $('set').querySelectorAll('input[name="dot1x-hosts-b"]').forEach(e => (e.disabled = !SETS[s.set].includes('B')));
    fig.set((k, v) => { s[k] = v; dim(); load(0); player.play(); });
    dim(); load(9.9);
  }
}
