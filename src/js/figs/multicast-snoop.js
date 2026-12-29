/* IGMP snooping on the last switch, with and without somebody who asks */
{
  const M = Multicast, fig = Kit.mount('multicast-snoop', { read: true });
  if (fig) {
    const { $, player } = fig, s = { snoop: 'on', querier: 'no', other: 'mac', look: 'S1' }, SC = 16, EVERY = 24;
    const links = [['S', 'S1'], ['S1', 'R1'], ['S1', 'B'], ['S1', 'C'], ['S1', 'D']].map(([a, b]) => ({ id: `${a}-${b}`, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { S1: { x: 0.42, y: 0.5, sw: 1 }, R1: { x: 0.42, y: 0.17, up: 1 } }, hosts: [{ id: 'S', x: 0.08, y: 0.5 }, { id: 'B', x: 0.88, y: 0.14 }, { id: 'C', x: 0.88, y: 0.5 }, { id: 'D', x: 0.88, y: 0.86 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const WORD = { idle: '', ok: 'its stream', both: 'its stream and another', lost: 'nothing', quiet: 'left alone', junk: 'not asked for' }, KIND = { ok: 'done', both: 'done', lost: 'gap', junk: 'loop' };
    const load = at => {
      const m = M.snoop(s), T = m.END / SC, cut = [0, m.start, ...M.PC.map(w => m.last(w, m.END)).filter(isFinite).map(t => t + M.LIFE), ...[8, 24].map(t => t + M.LIFE), m.END].filter(t => t <= m.END).sort((a, b) => a - b);
      const lane = w => ({ label: `${w} gets`, segs: cut.slice(1).map((b, i) => ({ a: cut[i] / SC, b: b / SC, st: m.state(w, (cut[i] + b) / 2) })).filter(x => x.b > x.a && KIND[x.st]).reduce((l, x) => { const p = l[l.length - 1]; if (p && p.st === x.st && p.b === x.a) p.b = x.b; else l.push({ ...x, kind: KIND[x.st], text: WORD[x.st] }); return l; }, []) });
      const lanes = [{ label: 'IGMP', segs: m.log.map(e => ({ a: e.t / SC, b: e.t / SC + 0.12, kind: 'work', text: '' })) }, ...M.PC.map(lane)];
      const beats = []; for (let t = m.start, n = 1; t < m.END; t += EVERY, n++) m.streams.forEach((g, k) => { const b = t + k * 9; if (!m.log.some(e => e.t < b + 14 && b < e.t + 16)) beats.push({ t: b, g, n }); });
      const draw = (p, playing) => {
        const t = p * SC, v = { links: {}, nodes: {}, moving: [] }, g = m.gets(t), e = m.entry(t), run = t >= m.start - 1e-6;
        links.forEach(l => { const w = l.b; v.links[l.id] = l.a === 'S' ? { cost: '1', band: run } : { cost: M.SWPORT[w].split('/').pop(), band: run && !!m.wants[w] && g[w] }; });
        v.nodes = { S1: { sel: s.look === 'S1', badge: m.on ? 'snooping' : 'no snooping', tone: m.on ? 'told' : '' }, R1: { sel: s.look === 'R1', badge: m.Q ? 'querier' : 'no multicast', tone: m.Q ? 'told' : '' } };
        m.log.forEach((x, i) => { const u = (t - x.t) / 16; if (u < 0 || u >= 1 || p >= T) return; const text = x.kind === 'query' ? 'Query' : 'Report', key = 'm' + i, src = x.from;
          if (u < 0.5) v.moving.push({ kind: 'slip', key, from: src, to: 'S1', p: 0.3 + u, text });
          else { const out = x.kind === 'query' || !m.on ? ['S', 'R1', ...M.PC].filter(w => w !== src) : m.mrouter ? ['R1'] : []; out.forEach(w => v.moving.push({ kind: 'slip', key, from: 'S1', to: w, p: 0.3 + (u - 0.5), text })); } });
        if (p < T) beats.forEach((b, i) => { const u = (t - b.t) / 14; if (u < 0 || u >= 1) return; if (u < 0.5) return v.moving.push({ kind: 'dot', key: 'd' + i, from: 'S', to: 'S1', p: u * 2 }); const G = m.gets(b.t);
          ['R1', ...M.PC].filter(w => G[w]).forEach(w => { const q = (u - 0.5) * 2, junk = m.wants[w] !== b.g && w !== 'R1'; v.moving.push(junk && q > 0.75 ? { kind: 'dot', lost: true, from: 'S1', to: w, p: 0.75 } : { kind: 'dot', key: 'd' + i, from: 'S1', to: w, p: q }); }); });
        topo.update(v); fig.say(m.note(t), playing);
        const st = Object.fromEntries(M.PC.map(w => [w, m.state(w, t)])), before = Object.fromEntries(M.PC.map(w => [w, m.state(w, Math.max(0, t - 12))])), names = l => l.map(w => `${M.SWPORT[w].slice(2)} (${w})`).join(', ');
        const ports = !m.on ? 'none kept' : e.length ? names(e) : 'no entry';
        fig.table(Kit.table(['Host', 'Wants', 'Gets'], M.PC.map(w => ({ hot: st[w] !== before[w] && t > 1, cells: [w, m.wants[w] && t >= (w === 'B' ? 8 : 24) - 1e-6 ? m.wants[w] : 'nothing', WORD[st[w]] || 'no stream yet'] })))
          + '<h4>What S1 knows</h4>' + Kit.table(['', 'Now'], [{ hot: m.on && e.join() !== m.entry(Math.max(0, t - 12)).join(), cells: [M.groupMac(M.ASM), ports] }, { cells: ['Router port', m.on && m.mrouter ? '1/0/24 (R1)' : 'none'] }]));
        const L = s.look, line = (text, hot) => ({ text, hot }); let out;
        const gs = [...new Set(e.map(w => m.wants[w]))];
        if (L === 'R1') out = ['show ip igmp groups', m.Q ? [line('IGMP Connected Group Membership'), line('Group Address    Interface              Last Reporter'), ...[...new Set(M.PC.filter(w => m.wants[w] && m.member(w, t)).map(w => m.wants[w]))].map(x => { const w = M.PC.filter(y => m.wants[y] === x && m.last(y, t) > -1).sort((a, b) => m.last(b, t) - m.last(a, t))[0]; return line(`${x.padEnd(17)}Vlan50                 10.0.50.${MulticastPackets.LAN[w]}`, t - m.last(w, t) < 8); })] : [line('(ip multicast-routing isn’t configured)')]];
        else out = ['show ip igmp snooping groups vlan 50', !m.on ? [line('(IGMP snooping is off in VLAN 50)')] : [line('Vlan      Group                    Type        Version     Port List'), line('-'.repeat(67)), ...gs.map(x => line(`50        ${x.padEnd(25)}igmp        v2          ${e.filter(w => m.wants[w] === x).map(w => M.SWPORT[w]).join(', ')}`, true)), ...(gs.length ? [] : [line('(no entries)')])]];
        fig.cli(Kit.cli(L, ...out) + (L === 'S1' && m.on ? '\n\n' + Kit.cli(L, 'show ip igmp snooping mrouter', m.mrouter ? [line('Vlan    ports'), line('  50    Gi1/0/24(dynamic)')] : [line('(no router port)')]) : ''));
        if (!playing) {
          const list = [...m.log.map((x, i) => ({ t: x.t, key: 'm' + i, text: x.kind === 'query' ? 'IGMP query' : 'IGMP report', sub: `${x.from}, ${x.t} s` })), ...beats.map((b, i) => ({ t: b.t, key: 'd' + i, text: `Data ${b.n}`, sub: `to ${b.g}` }))].filter(x => x.t <= t + 1e-6).sort((a, b) => b.t - a.t).slice(0, 8);
          fig.packets(list, k => (k[0] === 'm' ? MulticastPackets.lanIgmp(m.log[+k.slice(1)]) : MulticastPackets.lanData(beats[+k.slice(1)].g, beats[+k.slice(1)].n)), JSON.stringify([s.snoop, s.querier, s.other]), list.find(x => t - x.t < 12 && x.key[0] === 'm')?.key);
        }
      };
      player.load({ duration: T, stops: [...m.notes.slice(1).map(n => n.t / SC + 0.55), T].filter(x => x <= T), lanes, axis: [0, 60, 120, 180, 240, 300, 360].map(x => ({ t: x / SC, text: x ? `${x} s` : '0' })), draw }, at / SC);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(72);
  }
}
