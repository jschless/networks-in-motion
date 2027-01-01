/* Failover on a LAN with two gateways */
{
  const { RS, IP, VIP, GROUP, FAULT, HOLD, BOOT, other, dots, run } = Fhrp, { Topology } = Kit, fig = Kit.mount('fhrp-fail', { read: true });
  if (fig) {
    const { $, player } = fig, s = { proto: 'hsrp', event: 'power', preempt: 'on', uplink: 'none', pri: { R1: 110, R2: 100 }, look: 'R2', tune: 'R1' };
    const KIND = { Active: 'work', Standby: 'done', Backup: 'done', Listen: 'wait', Speak: 'wait', Off: 'gap' }, PORT = { R1: 'Gi0/1', R2: 'Gi0/2' };
    const topo = new Topology($('stage'), { nodes: { S1: { x: 0.31, y: 0.5, sw: 1 }, R1: { x: 0.58, y: 0.2, up: 1 }, R2: { x: 0.58, y: 0.8 }, R3: { x: 0.8, y: 0.5 } }, hosts: [{ id: 'A', x: 0.07, y: 0.5 }, { id: 'B', x: 0.95, y: 0.5 }],
      links: [['A', 'S1'], ['S1', 'R1'], ['S1', 'R2'], ['R1', 'R3'], ['R2', 'R3'], ['R3', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { s.look = x; if (RS.includes(x)) s.tune = x; label(); player.show(); }, onPacket: fig.choose });
    const label = () => { $('who').textContent = `Priority of ${s.tune}`; $('pri').value = s.pri[s.tune]; };
    const load = at => {
      const m = run(s), H = s.proto === 'hsrp', SC = s.event === 'back' ? 2 : 1, T = m.end / SC, hop = 0.22 * SC;
      /* Messages sent at one instant are drawn one after another so that each can be read. */
      m.log.forEach((e, i) => { const l = m.log[i - 1]; e.show = l && l.t === e.t && l.from === e.from ? l.show + 0.55 * SC : e.t; });
      const gaps = []; m.pings.forEach(p => { const l = gaps[gaps.length - 1]; if (!p.ok) { if (l && p.n === l.last + 1) { l.b = p.t + 0.5; l.last = p.n; l.k++; } else gaps.push({ a: p.t - 0.1, b: p.t + 0.5, last: p.n, k: 1 }); } });
      const lanes = [...RS.map(id => ({ label: id, segs: m.seg[id].map(x => ({ a: x.a / SC, b: x.b / SC, kind: KIND[x.state], text: x.state })) })),
        { label: 'vMAC', segs: m.macs.map((x, i) => ({ a: x.t / SC, b: (m.macs[i + 1]?.t ?? m.end) / SC, kind: x.port ? 'wait' : 'gap', text: x.port ? PORT[x.port] : 'none' })).filter(x => x.b > x.a) },
        { label: 'Pings', segs: gaps.map(g => ({ a: g.a / SC, b: g.b / SC, kind: 'gap', text: `${g.k} lost` })), ticks: m.pings.filter(p => p.ok).map(p => p.t / SC) }];
      const draw = (q, playing) => {
        const t = q * SC, v = { links: {}, nodes: {}, moving: [] }, st = Object.fromEntries(RS.map(id => [id, m.state(id, t)])), hot = m.changed(t, 2), port = m.port(t);
        const sent = m.pings.filter(p => p.t <= t + 1e-6), cur = sent[sent.length - 1] || m.pings[0], on = new Set();
        if (cur.ok) cur.path.slice(1).forEach((x, i) => on.add(topo.links.find(l => (l.a === x && l.b === cur.path[i]) || (l.b === x && l.a === cur.path[i])).id));
        topo.links.forEach(l => (v.links[l.id] = { band: on.has(l.id) }));
        v.links['S1-R1'].cost = PORT.R1; v.links['S1-R2'].cost = PORT.R2; v.links['S1-R1'].short = '0/1'; v.links['S1-R2'].short = '0/2';
        const off = st.R1 === 'Off', w1 = m.wan('R1', t);
        v.links['S1-R1'].cut = off; v.links['R1-R3'].cut = w1 === 'off' || w1 === 'down'; if (w1 === 'up, no routes') Object.assign(v.links['R1-R3'], { cost: 'no routes yet', short: 'no routes' });
        RS.forEach(id => (v.nodes[id] = { sel: id === s.look, badge: st[id].toLowerCase() === 'off' ? 'off' : `${st[id]}, ${m.pri(id, t)}`, tone: { Active: 'told', Standby: 'done', Backup: 'done' }[st[id]] || '' })); v.nodes.S1 = { sel: s.look === 'S1' }; v.nodes.R3 = { sel: s.look === 'R3' };
        if (q < T) m.log.forEach((e, i) => { const u = (t - e.show) / SC / 1.1; if (u < 0 || u >= 1) return;
          const x = { kind: 'slip', key: 'm' + i, ...(e.kind === 'garp' ? { text: 'Gratuitous ARP', short: 'GARP' } : e.kind === 'coup' ? { text: 'Coup ' + e.pri, short: 'Coup' } : H ? { text: 'Hello ' + e.pri, short: 'Hello' } : { text: 'Advert ' + e.pri, short: 'Adv' }) };
          if (u < 0.5) v.moving.push({ ...x, from: e.from, to: 'S1', p: 0.2 + u * 1.1 }); else if (!(other[e.from] === 'R1' && off)) v.moving.push({ ...x, from: 'S1', to: other[e.from], p: 0.25 + (u - 0.5) * 1.1 });
          if (u >= 0.5 && e.kind === 'garp') v.moving.push({ ...x, from: 'S1', to: 'A', p: 0.25 + (u - 0.5) * 1.1 }); });
        if (q < T) sent.forEach(p => { const way = p.ok ? [...p.path, ...p.reply.slice(1)] : p.path, k = Math.max(0, t - p.t) / hop, i = Math.floor(k), n = way.length - 1;
          if (i < n) v.moving.push({ kind: 'dot', key: 'p' + p.n + '.0', from: way[i], to: way[i + 1], p: k - i }); else if (!p.ok && k < n + 2.5) v.moving.push({ kind: 'dot', lost: true, from: way[n - 1], to: way[n], p: p.why === 'flooded' ? 0.8 : 0.72 }); });
        topo.update(v); fig.say(m.note(t), playing);

        const moved = m.macs.some(x => x.t > 0 && x.t <= t + 1e-6 && t - x.t < 2), lost = sent.filter(p => !p.ok).length, wan = id => ({ 'up, no routes': 'no routes yet' }[m.wan(id, t)] || m.wan(id, t)), low = m.pri('R1', t) !== s.pri.R1;
        fig.table(Kit.table(['', 'R1', 'R2'], [{ hot: hot.size > 0 && t > FAULT - 0.01, cells: ['State', st.R1, st.R2] }, { hot: low && t - FAULT < 4, cells: ['Priority', low ? `${m.pri('R1', t)}, was ${s.pri.R1}` : m.pri('R1', t), m.pri('R2', t)] }, { cells: ['Uplink', wan('R1'), wan('R2')] }])
          + '<h4>What the others know</h4>' + Kit.table(['Where', 'Entry'], [{ cells: ['A’s ARP cache', `${VIP} at ${dots(m.vmac)}`] }, { hot: moved, cells: ['S1’s MAC table', port ? `${dots(m.vmac)} on ${PORT[port]}` : `${dots(m.vmac)} missing`] }, { cells: ['Pings lost so far', String(lost)] }]));

        const L = s.look, heard = (id, state) => { const from = other[id], up = id === 'R1' && s.event === 'back' ? FAULT : -1; if (H && state === 'Standby' && s.event !== 'back' && t < 2 && m.state(from, 0) === 'Standby') return true; const e = [...m.log].reverse().find(e => e.from === from && e.kind !== 'garp' && e.t <= t + 1e-6 && e.t >= up); return !!e && e.state === state && t - e.t < HOLD; };
        let out;
        if (L === 'S1') out = ['show mac address-table dynamic', [{ text: 'Vlan    Mac Address       Type        Ports' }, { text: '----    -----------       --------    -----' }, { text: '  10    0200.0000.000a    DYNAMIC     Gi0/3' }, ...(port ? [{ hot: moved, text: `  10    ${dots(m.vmac)}    DYNAMIC     ${PORT[port]}` }] : [])]];
        else if (L === 'R3') { const via = [...(m.wan('R1', t) === 'up' ? ['10.0.13.1, 00:12:41, GigabitEthernet0/1'] : []), '10.0.23.2, 00:12:41, GigabitEthernet0/2']; out = ['show ip route ospf | include 10.0.10.0|via', via.map((x, i) => ({ text: (i ? ' '.repeat(22) : 'O        10.0.10.0/24 ') + `[110/2] via ${x}` }))]; }
        else if (st[L] === 'Off') out = [H ? 'show standby brief' : 'show vrrp brief', [{ text: '(powered off)' }]];
        else if (H) out = ['show standby brief', [{ text: '                     P indicates configured to preempt.' }, { text: '                     |' }, { text: 'Interface   Grp  Pri P State   Active          Standby         Virtual IP' },
          { hot: hot.has(L), text: `Gi0/0       ${GROUP}   ${String(m.pri(L, t)).padStart(3)} ${s.preempt === 'off' ? ' ' : 'P'} ${st[L].padEnd(8)}${(st[L] === 'Active' ? 'local' : heard(L, 'Active') ? IP[other[L]] : 'unknown').padEnd(16)}${(st[L] === 'Standby' ? 'local' : heard(L, 'Standby') ? IP[other[L]] : 'unknown').padEnd(16)}${VIP}` }]];
        else out = ['show vrrp brief', [{ text: '  Interface          Grp  A-F Pri  Time Own Pre State   Master addr/Group addr' },
          { hot: hot.has(L), text: `  Gi0/0               ${GROUP} IPv4 ${String(m.pri(L, t)).padStart(3)}     0  N   ${s.preempt === 'off' ? 'N' : 'Y'}  ${st[L] === 'Active' ? `MASTER  ${IP[L]}(local)` : `BACKUP  ${heard(L, 'Active') ? IP[other[L]] : '0.0.0.0'}`} ${VIP}` }]];
        fig.cli(Kit.cli(L, ...out));

        if (!playing) {
          const word = { coup: 'Coup', garp: 'Gratuitous ARP', hello: H ? 'Hello' : 'Advertisement' }, clock = x => `${x.toFixed(1)} s`;
          const msgs = m.log.map((e, i) => ({ key: 'm' + i, at: e.t + i * 1e-6, e, text: word[e.kind], sub: `${e.from}, ${e.kind === 'garp' ? '' : `${e.state}, `}${clock(e.t)}` })).filter(x => x.e.t <= t + 1e-6).slice(-8);
          const last = sent.slice(-1).flatMap(p => FhrpPackets.legs(p).map(([a, b], i) => ({ key: `p${p.n}.${i}`, at: p.t + i * 0.01, text: `Ping ${p.n}`, sub: `${a} to ${b}${!p.ok ? ', lost' : ''}` }))).reverse();
          const news = msgs.filter(x => x.e.kind !== 'hello' && t - x.e.t < 3).pop() || msgs.filter(x => x.e.kind === 'hello').pop();
          fig.packets([...msgs.reverse(), ...last], k => { if (k[0] === 'm') { const e = m.log[+k.slice(1)]; return e.kind === 'garp' ? FhrpPackets.garp(s.proto) : FhrpPackets.say(s.proto, e); } const [n, i] = k.slice(1).split('.').map(Number); return FhrpPackets.ping(s.proto, m.pings[n - 1], i); }, JSON.stringify([s.proto, s.event, s.preempt, s.uplink, s.pri]), news?.key);
        }
      };
      const step = { 14: 2, 20: 2, 42: 6 }[m.end], axis = []; for (let x = 0; x <= m.end; x += step) axis.push({ t: x / SC, text: x ? x + ' s' : '0' });
      player.load({ duration: T, stops: [...m.notes.map(n => n.t / SC), T], lanes, axis, draw }, at / SC);
    };
    const check = (k, v) => { const e = $('set').querySelector(`input[name="fhrp-fail-${k}"][value="${v}"]`); if (e) e.checked = true; s[k] = v; };
    const again = () => { load(FAULT - 1); player.play(); };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; if (k === 'uplink') check('event', 'uplink'); if (k === 'preempt' && v === 'wait') check('event', 'back'); again(); });
    const setPri = n => { s.pri[s.tune] = Math.max(1, Math.min(254, Math.round(n) || 1)); label(); again(); };
    $('pri').onchange = () => setPri(+$('pri').value); $('less').onclick = () => setPri(s.pri[s.tune] - 10); $('more').onclick = () => setPri(s.pri[s.tune] + 10);
    label(); load(13.93);
  }
}
