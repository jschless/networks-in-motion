/* One connection, two firewalls: who has seen what */
{
  const { T2, CLIENT, IDLE, paths } = Firewall, fig = Kit.mount('firewall-paths', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { event: 'open', back: 'other', pair: 'alone', look: 'FW2' }, HOP = 0.45;
    const LINKS = [['A', 'R1'], ['R1', 'FW1'], ['R1', 'FW2'], ['FW1', 'FW2'], ['FW1', 'R2'], ['FW2', 'R2'], ['R2', 'S']];
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.26, y: 0.5 }, FW1: { x: 0.5, y: 0.2, up: 1 }, FW2: { x: 0.5, y: 0.8 }, R2: { x: 0.74, y: 0.5 } }, hosts: [{ id: 'A', x: 0.07, y: 0.5 }, { id: 'S', x: 0.93, y: 0.5 }],
      links: LINKS.map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const SEG = { 'SYN sent': ['wait', 'SYN sent'], 'SYN received': ['wait', 'waits'], open: ['done', 'open'], 'half-open': ['wait', 'half-open'], off: ['gap', 'off'], 'timed out': ['gap', 'timed out'], 'gave up': ['gap', 'gave up'] };
    const TCP = { closed: '', listening: '', 'SYN sent': 'SYN-SENT', 'SYN received': 'SYN-RECV', open: 'ESTAB', 'timed out': '', 'gave up': '' };
    const load = t0 => {
      const m = paths(s), T = m.end, n = m.steps.length;
      const lane = who => { const segs = [], l = m.log.filter(x => x.who === who); l.forEach((x, i) => { const a = Math.max(0, x.t), b = i + 1 < l.length ? l[i + 1].t : T; if (SEG[x.val] && b > a) segs.push({ a, b, kind: SEG[x.val][0], text: SEG[x.val][1] }); }); return { label: who, segs }; };
      const drops = m.steps.filter(e => e.kind === 'packet' && !e.ok), lanes = [lane('A'), lane('FW1'), lane('FW2'), lane('S'), { label: 'Drops', segs: drops.map(e => ({ a: e.at, b: e.b, kind: 'gap', text: e.owner })) }];
      const draw = (t, playing) => {
        let i = m.steps.findIndex(e => t < e.b - 1e-6); if (i < 0) i = n - 1;
        const e = m.steps[i], P = e.kind === 'packet', v = { links: {}, nodes: {}, moving: [] }, st = Object.fromEntries(['A', 'S', 'FW1', 'FW2'].map(k => [k, m.state(k, t)])), was = Object.fromEntries(['A', 'S', 'FW1', 'FW2'].map(k => [k, m.state(k, e.a - 0.001)])), off = st.FW1 === 'off', stuck = P && !e.ok && t >= e.at;
        const on = new Set(); if (P) e.way.slice(0, e.cut + 1).slice(1).forEach((x, k) => on.add(topo.links.find(l => (l.a === x && l.b === e.way[k]) || (l.b === x && l.a === e.way[k])).id));
        LINKS.forEach(([a, b]) => { const id = a + '-' + b; v.links[id] = { band: on.has(id), cut: off && (a === 'FW1' || b === 'FW1') }; }); Object.assign(v.links['FW1-FW2'], off ? {} : { cost: m.cluster ? 'cluster' : 'no sync', short: m.cluster ? 'cluster' : 'no sync' });
        const badge = k => (st[k] === 'off' ? 'off' : st[k] ? `session ${st[k]}` : 'no session');
        for (const k of ['FW1', 'FW2']) v.nodes[k] = { sel: s.look === k, badge: badge(k), tone: st[k] && st[k] !== 'off' ? 'done' : '' };
        for (const k of ['R1', 'R2']) v.nodes[k] = { sel: s.look === k };
        let leg = 0;
        if (P && t < T) {
          const u = Math.max(0, (t - e.a) / HOP); let j = Math.min(e.cut - 1, Math.floor(u)), p = Math.min(1, u - j); leg = j;
          const firm = e.way[j + 1]; if (stuck) v.moving.push({ kind: 'dot', from: e.way[j], to: firm, p: 0.72, lost: true }); else if (u < e.cut) { const hand = e.way[j][0] === 'F' && firm[0] === 'F'; v.moving.push({ kind: 'dot', key: hand ? undefined : `${i}.${j}`, from: e.way[j], to: firm, p: Math.max(0.15, Math.min(0.85, p)) }); }
          if (e.sync && t >= e.sync.a && t < e.sync.b) v.moving.push({ kind: 'slip', from: 'FW1', to: 'FW2', p: 0.25 + 0.5 * (t - e.sync.a) / (e.sync.b - e.sync.a), text: 'Session copy', short: 'Copy' });
        }
        if (P && t >= T) leg = e.cut - 1;
        topo.update(v); fig.say(P ? (t >= e.at ? e.why : e.say) : e.say, playing);

        /* The idle time that a firewall has counted since the last packet it let through. */
        const clock = k => { if (!st[k] || st[k] === 'off') return 'none'; if (st[k] === 'half-open') return 'under 30 s'; const q = !P && e.idle ? e.idle[0] + (e.idle[1] - e.idle[0]) * Math.min(1, (t - e.a) / 0.9) : P && t < e.at && m.steps[i - 1]?.idle ? m.steps[i - 1].idle[1] : 0; return `${Math.round(q)} of ${IDLE} min`; };
        const hot = k => st[k] !== was[k], believe = { closed: 'no connection', listening: 'nobody has called', 'SYN sent': 'waiting for an answer', 'SYN received': 'waiting for the last ACK', open: 'connected', 'timed out': 'timed out', 'gave up': 'timed out' };
        const nd = drops.filter(x => x.at <= t).length, by = k => drops.filter(x => x.at <= t && x.owner === k).length;
        fig.table(Kit.table(['Who', 'What it believes'], [['A', believe[st.A]], ['FW1', badge('FW1')], ['FW2', badge('FW2')], ['S', believe[st.S]]].map(([k, x]) => ({ hot: hot(k), cells: [k, x] })))
          + '<h4 style="margin-top:16px">On the firewalls</h4>' + Kit.table(['', 'FW1', 'FW2'], [{ cells: ['Idle for', off ? 'off' : clock('FW1'), clock('FW2')] }, { hot: stuck, cells: ['Packets dropped', off ? 'off' : String(by('FW1')), String(by('FW2'))] }]));

        const row = (state, l, r) => state && `${state.padEnd(11)}0      0      ${l.padEnd(24)}${r}`, head = { text: 'State      Recv-Q Send-Q Local Address:Port      Peer Address:Port' }, sock = (k, l, r) => Kit.cli(k, 'ss -tan', [head, ...(k === 'S' ? [{ text: `LISTEN     0      128    0.0.0.0:22              0.0.0.0:*` }] : []), ...(TCP[st[k]] ? [{ hot: hot(k), text: row(TCP[st[k]], l, r) }] : [])]);
        const a = `${T2.A}:${CLIENT}`, b = `${T2.S}:22`, L = s.look; let out;
        if (L[0] === 'F') out = st[L] === 'off' ? Kit.cli(L, '', [{ text: '(powered off)' }]) : Kit.cli(L, 'show policy-map type inspect zone-pair sessions', [{ text: '  Zone-pair: INSIDE-OUTSIDE' }, { text: '    Class-map: CM-SSH (match-any)' }, { text: '      Match: protocol ssh' }, { text: '      Inspect' }, ...(st[L] ? [{ text: st[L] === 'half-open' ? '        Half-open Sessions' : '        Established Sessions' }, { hot: hot(L), text: `         Session ID 0x00000001 (${a})=>(${b}) ssh ${st[L] === 'half-open' ? 'SIS_OPENING' : 'SIS_OPEN'}` }] : [])]);
        else { const to = L === 'R1' ? '198.51.100.0' : '10.0.1.0', via = L === 'R1' ? (off ? 'FW2' : 'FW1') : off || s.back === 'other' ? 'FW2' : 'FW1', net = { R1: { FW1: '10.0.11.1', FW2: '10.0.11.2' }, R2: { FW1: '10.0.22.1', FW2: '10.0.22.2' } }[L]; out = Kit.cli(L, `show ip route ${to}`, [{ text: `Routing entry for ${to}/24` }, { text: '  Known via "ospf 1", distance 110, metric 3, type intra area' }, { text: '  Routing Descriptor Blocks:' }, { hot: L === 'R2' && !off && s.back === 'other', text: `  * ${net[via]}, via ${via === 'FW1' ? 'GigabitEthernet0/1' : 'GigabitEthernet0/2'}` }, { text: `      Route metric is 3, traffic share count is 1` }]); }
        fig.cli(out + '\n\n' + sock('A', a, b) + '\n\n' + sock('S', b, a));
        if (!playing) {
          const seen = m.steps.slice(0, i + 1).flatMap((q, k) => { if (q.kind !== 'packet') return []; const all = FirewallPackets.legs(q).filter(l => k < i || l.i <= leg), use = k < i ? all.slice(0, 1) : all; return use.map(l => ({ key: `${k}.${l.i}`, text: { data: 'Data', keepalive: 'Keepalive', 'keepalive ACK': 'Keepalive ACK', 'data ACK': 'ACK' }[q.p.what] || q.p.what, sub: `${l.from} to ${l.to}${!q.ok && (k < i ? ', later dropped' : l.i === q.cut - 1 && stuck ? ', then dropped' : '') || ''}` })); }).reverse();
          fig.packets(seen, key => { const [k, j] = key.split('.').map(Number); return FirewallPackets.pathed(m.steps[k], j); }, JSON.stringify([s.event, s.back, s.pair]), seen[0]?.key);
        }
      };
      let was; const axis = m.steps.filter(e => { const x = e.clock !== was; was = e.clock; return x; }).map(e => ({ t: e.a, text: e.clock }));
      player.load({ duration: T, stops: [...m.steps.map(e => e.at + 0.15), T], lanes, axis, draw }, Math.min(t0, T));
    };
    const check = (k, v) => { const e = $('set').querySelector(`input[name="firewall-paths-${k}"][value="${v}"]`); if (e) e.checked = true; s[k] = v; };
    fig.set((k, v) => {
      s[k] = v;
      /* Without a cluster, a split path never gets as far as an open connection. */
      if (s.event !== 'open' && s.back === 'other' && s.pair === 'alone') { if (k === 'event') check('back', 'same'); else check('event', 'open'); }
      if (s.look[0] === 'F' && s.pair === 'alone') s.look = s.back === 'other' || s.event === 'fail' ? 'FW2' : 'FW1';
      load(0); player.play();
    });
    load(paths(s).steps[1].at + 0.15);
  }
}
