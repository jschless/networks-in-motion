/* An established session loses its path. Three detectors race, and the lanes show when each would notice */
{
  const S = BgpSess, fig = Kit.mount('bgpsess-loss', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'far', hold: 180, bfd: false, look: 'R1' }, RT = [-1, 3];
    const links = [['A', 'R1'], ['R1', 'S1'], ['S1', 'R2'], ['R1', 'R3'], ['R2', 'B'], ['R3', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b })), id = (a, b) => (links.find(l => l.a === a && l.b === b) || links.find(l => l.a === b && l.b === a)).id;
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.27, y: 0.5 }, S1: { x: 0.5, y: 0.22, sw: 1, up: 1 }, R2: { x: 0.74, y: 0.22, up: 1 }, R3: { x: 0.6, y: 0.78 } }, hosts: [{ id: 'A', x: 0.06, y: 0.5 }, { id: 'B', x: 0.94, y: 0.5 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const WAY = { R2: ['A', 'R1', 'S1', 'R2', 'B'], R3: ['A', 'R1', 'R3', 'B'] };
    const load = at => {
      const m = S.loss(s), range = m.end - m.start, fast = Math.max(1, (range - 4) / 9), T = range / fast, q = t => (t - m.start) / fast, real = p => p * fast + m.start;
      /* Around the failure one second lasts one second. The rest runs faster. wall() is the time that a viewer has spent so far. */
      const speed = t => (t >= RT[0] && t < RT[1] ? 1 : fast), wall = t => { let w = 0, a = m.start; for (const [b, v] of [[RT[0], fast], [RT[1], 1], [m.end, fast]]) { const c = Math.min(t, b); if (c > a) { w += (c - a) / v; a = c; } } return w; }, unwall = w => { let a = m.start; for (const [b, v] of [[RT[0], fast], [RT[1], 1]]) { const d = Math.max(0, b - a) / v; if (w <= d) return a + w * v; w -= d; a = Math.max(a, b); } return a + w * fast; };
      const DOT = 0.45, TRIP = 1, shown = 1.1, broke = { near: 'R1-S1', far: 'S1-R2' }[m.fault];
      const det = (name, t, off) => ({ label: name, segs: t === null ? [{ a: 0, b: T, kind: 'wait', text: off }] : [{ a: 0, b: q(t), kind: 'wait', text: t > 0 ? 'waiting' : '' }, { a: q(t), b: T, kind: 'work', text: t ? `fires at ${m.s(t)} s` : 'fires at once' }] });
      const lanes = [det('Port', m.seen.R1.port, 'R1’s port stays up'), det('BFD', m.seen.R1.bfd, m.bfd ? 'sees no fault' : 'not configured'), det('Hold', m.seen.R1.hold, 'reset by every keepalive'),
        { label: 'A to B', segs: [{ a: 0, b: q(0), kind: 'path', text: 'via R2' }, ...(m.out ? [{ a: q(0), b: q(m.out), kind: 'gap', text: `lost, ${m.s(m.out)} s` }] : []), { a: q(m.out), b: q(Math.min(m.end, Math.max(m.out, m.when))), kind: 'path', text: 'via R2' }, { a: q(Math.min(m.end, m.when)), b: T, kind: 'path', text: 'via R3' }].filter(x => x.b > x.a + 1e-6) }];
      const draw = (p, playing) => {
        const t = Math.min(m.end, real(p) + 1e-9), w = wall(t), v = { links: {}, nodes: {}, moving: [] }, via = m.via(t), bad = m.broken(t), way = WAY[via];
        way.slice(1).forEach((x, i) => (v.links[id(way[i], x)] = { band: true }));
        if (broke && t >= 0) v.links[broke] = { cut: true }; 
        const st = { R1: m.state('R1', t), R2: m.state('R2', t) }; for (const r of ['R1', 'R2']) v.nodes[r] = { badge: st[r], tone: st[r] === 'Idle' ? '' : 'done', sel: s.look === r };
        v.nodes.R3 = { badge: 'second path', sel: s.look === 'R3' }; v.nodes.S1 = { badge: m.fault === 'blip' && bad ? 'drops all' : m.fault === 'acl' && t >= 0 ? 'drops port 179' : '', sel: s.look === 'S1' };
        const slip = (key, from, text, u, stop, short) => { const seg = from === 'R1' ? ['R1', 'S1', 'R2'] : ['R2', 'S1', 'R1'], x = u * 2, i = Math.min(1, Math.floor(x)); if (stop !== null && x >= stop) { if (x < stop + 0.7) v.moving.push({ kind: 'dot', lost: true, from: seg[Math.floor(stop - 1e-6)], to: seg[Math.floor(stop - 1e-6) + 1], p: stop - Math.floor(stop - 1e-6) }); return; } v.moving.push({ kind: 'slip', key, from: seg[i], to: seg[i + 1], p: 0.26 + 0.48 * (x - i), text, short }); };
        const stopAt = from => (m.fault === 'near' ? (from === 'R1' ? 0.4 : 1.5) : m.fault === 'far' ? (from === 'R1' ? 1.5 : 0.4) : 1);
        if (p < T) m.kas.forEach((k, n) => { const u = (w - wall(k.t)) / shown; if (u >= 0 && u < 1.4) k.from.forEach(r => { if (u < 1 || k.lost) slip(`ka${r}${n}`, r, 'KEEPALIVE', u, k.lost ? stopAt(r) : null, 'KA'); }); });
        if (m.bfd && p < T) for (let k = Math.floor(t / 0.6) - 1; k <= t / 0.6; k++) { const at0 = k * 0.6 - 0.05, u = (w - wall(at0)) / 0.55; if (speed(t) === 1 && u >= 0 && u < 1.3 && t < m.by.R1[1]) slip('bfd', 'R2', 'BFD', u, m.broken(at0) ? stopAt('R2') : u < 1 ? null : 0, 'BFD'); }
        /* A dot's fate is decided by the moment it left A. */
        if (p < T) for (let k = Math.max(0, Math.floor((w - TRIP * 1.6) / DOT)); k * DOT <= w; k++) { const t0 = unwall(k * DOT), W = WAY[m.via(t0)], u = (w - k * DOT) / TRIP * (W.length - 1), i = Math.floor(u), lost = m.broken(t0) && m.via(t0) === 'R2', stop = m.fault === 'near' ? 1.5 : 2.5;
          if (lost && u >= stop) { if (u < stop + 1.2) v.moving.push({ kind: 'dot', lost: true, from: W[Math.floor(stop)], to: W[Math.floor(stop) + 1], p: 0.35 }); } else if (i < W.length - 1) v.moving.push({ kind: 'dot', key: 'data', from: W[i], to: W[i + 1], p: u - i }); }
        topo.update(v); fig.say(m.note(t), playing);

        const hot = (x, d = 0.06 * range) => x !== null && x < m.end && t >= x - 1e-6 && t < x + d, when = x => (x === null ? 'never' : x === 0 ? 'at once' : `after ${m.s(x)} s`), lost = m.lostAt(t);
        fig.table(Kit.table(['', 'R1', 'R2'], [{ hot: hot(m.by.R1[1]) || hot(m.by.R2[1]), cells: ['Session', st.R1, st.R2] }, { cells: ['Its port to the switch', m.fault === 'near' && t >= 0 ? 'down' : 'up', m.fault === 'far' && t >= 0 ? 'down' : 'up'] }, { cells: ['BFD', ...['R1', 'R2'].map(r => (!m.bfd ? 'off' : m.fault !== 'acl' && t >= Math.min(S.detect, m.by[r][1]) && !(m.fault === 'blip' && t > 4) ? 'down' : 'up'))] }])
          + '<h4>When each one notices</h4>' + Kit.table(['Detector', 'R1', 'R2'], [['Port goes down', 'port'], ['BFD, 3 × 300 ms', 'bfd'], [`Hold timer, ${m.hold} s`, 'hold']].map(([name, k]) => ({ sel: m.how === k, cells: [name, ...['R1', 'R2'].map(r => (k === 'bfd' && !m.bfd ? 'off' : when(m.seen[r][k])))] })))
          + `<p class="none">Packets lost so far, at ${S.PPS} a second: ${lost}</p>`);
        const logs = r => { const [how, x] = m.by[r], o = S.LINK[r === 'R1' ? 'R2' : 'R1']; if (t < x || !how) return [];
          return how === 'port' ? ['%LINK-3-UPDOWN: Interface GigabitEthernet0/1, changed state to down', `%BGP-5-ADJCHANGE: neighbor ${o} Down Interface flap`] : how === 'bfd' ? [`%BGP-5-ADJCHANGE: neighbor ${o} Down BFD adjacency down`] : [`%BGP-3-NOTIFICATION: sent to neighbor ${o} 4/0 (hold time expired) 0 bytes`, `%BGP-5-ADJCHANGE: neighbor ${o} Down BGP Notification sent`]; };
        const line = (ip, as, state) => `${ip.padEnd(16)}4 ${String(as).padStart(9)}  ${(state === 'Idle' ? 'down' : '1d02h').padEnd(8)} ${state === 'Idle' ? 'Idle' : '1'}`, head = { text: 'Neighbor        V        AS  Up/Down  State/PfxRcd' };
        if (s.look === 'S1') fig.cli(Kit.cli('S1', 'show interfaces status', [{ text: 'Port      Name    Status       Vlan' }, { hot: m.fault === 'near' && t >= 0, text: `Gi1/0/1   R1      ${m.fault === 'near' && t >= 0 ? 'notconnect' : 'connected '}   12` }, { hot: m.fault === 'far' && t >= 0, text: `Gi1/0/2   R2      ${m.fault === 'far' && t >= 0 ? 'notconnect' : 'connected '}   12` }]));
        else if (s.look === 'R3') fig.cli(Kit.cli('R3', 'show ip bgp summary', [head, { text: line('10.0.13.1', S.AS.R1, 'Established') }]));
        else { const r = s.look, o = r === 'R1' ? 'R2' : 'R1', L = logs(r); fig.cli(Kit.cli(r, 'show ip bgp summary', [head, { hot: hot(m.by[r][1]), text: line(S.LINK[o], S.AS[o], st[r]) }, ...(r === 'R1' ? [{ text: line('10.0.13.3', S.AS.R3, 'Established') }] : [])]) + `\n\n<b>Log of ${r}</b>\n` + (L.length ? L.map(x => Kit.esc(x)).join('\n') : 'nothing about BGP')); }
        if (!playing) {
          const ago = x => (x < 0 ? `${m.s(-x)} s before` : `at ${m.s(x)} s`), sent = m.kas.map((k, n) => ({ k, n })).filter(o => o.k.t <= t + 1e-6).slice(-2).reverse().flatMap(({ k, n }) => k.from.map(r => ({ key: `ka${r}${n}`, text: 'KEEPALIVE', sub: `${r}, ${ago(k.t)}${k.lost ? ', lost' : ''}` })));
          const list = [...['R1', 'R2'].filter(r => m.by[r][0] === 'hold' && t >= m.by[r][1] - 1e-6).map(r => ({ key: 'x' + r, text: 'NOTIFICATION', sub: `${r}, ${ago(m.by[r][1])}, lost` })), { key: 'data', text: 'Data packet', sub: `R1 to ${via}${bad && via === 'R2' ? ', lost' : ''}` }, ...sent, ...(m.bfd ? [{ key: 'bfd', text: 'BFD', sub: 'R2 to R1, every 0.3 s' }] : [])];
          fig.packets(list, k => (k === 'data' ? BgpSessPackets.data(via, 1 + Math.max(0, Math.round((t - m.start) * S.PPS))) : k === 'bfd' ? BgpSessPackets.bfd('R2') : k[0] === 'x' ? BgpSessPackets.expired(k.slice(1), m.kas.length, 1) : BgpSessPackets.keepalive(k.slice(2, 4), +k.slice(4), m.kas[+k.slice(4)].lost ? 1 : +k.slice(4))), JSON.stringify([s.fault, s.hold, s.bfd, via]), list[0].key === 'data' ? sent[0]?.key : undefined);
        }
      };
      const step = { 180: 40, 90: 20, 9: 2 }[m.hold], axis = [{ t: q(0), text: 'failure' }]; for (let x = step; x < m.end; x += step) axis.push({ t: q(x), text: `${x} s` });
      player.load({ duration: T, stops: [...m.notes.map(n => q(n.t)), T], lanes, axis, draw, pace: p => speed(real(p)) / fast }, q(at));
    };
    fig.set((k, v) => { s[k] = k === 'hold' ? +v : k === 'bfd' ? v === 'on' : v; load(-3 * (s.hold / 180) - 0.5); player.play(); });
    load(60);
  }
}
