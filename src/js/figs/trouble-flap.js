/* A fault that comes and goes: line up the drops with what the devices recorded */
{
  const F = TroubleFlap, { HOUR, FAULTS, EVERY, READ, DOWN } = F, fig = Kit.mount('trouble-flap', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'flap', every: 'five', kind: 'ping', clock: 'ok', show: 'log' }, SC = 90, WAY = ['A', 'S1', 'R1', 'R2', 'R3', 'S2', 'B'];
    const topo = new Kit.Topology($('stage'), { nodes: { S1: { x: 0.17, y: 0.5, sw: 1 }, R1: { x: 0.32, y: 0.5 }, R2: { x: 0.48, y: 0.5 }, R3: { x: 0.68, y: 0.5 }, S2: { x: 0.83, y: 0.5, sw: 1 } }, hosts: [{ id: 'A', x: 0.05, y: 0.5 }, { id: 'B', x: 0.95, y: 0.26 }, { id: 'X', x: 0.95, y: 0.76 }],
      links: [['A', 'S1'], ['S1', 'R1'], ['R1', 'R2'], ['R2', 'R3'], ['R3', 'S2'], ['S2', 'B'], ['S2', 'X']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { if (x === 'R2') show(s.show === 'log' ? 'count' : 'log'); if (x === 'R3') show('arp'); if (x === 'S1' || x === 'R1' || x === 'S2') show('tests'); }, onPacket: fig.choose });
    const show = x => { s.show = x; $('set').querySelector(`input[name="trouble-flap-show"][value="${x}"]`).checked = true; player.show(); };
    const load = at => {
      const f = s.fault, slow = s.clock === 'slow', P = F.probes(f, s.every, s.kind), L = F.log(f, slow), N = F.moments(f, s.every, s.kind, slow), out = FAULTS[f].out, T = HOUR / SC;
      const portal = []; let z = 0; for (const [a, b] of out) { portal.push({ a: z / SC, b: a / SC, kind: 'path', text: z ? '' : 'works' }, { a: a / SC, b: b / SC, kind: 'gap', text: '' }); z = b; } portal.push({ a: z / SC, b: T, kind: 'path', text: '' });
      let tests = []; if (s.every === 'five') P.forEach(p => { const k = p.result === 'ok' ? 'done' : 'gap', l = tests.at(-1); if (l && l.kind === k) l.b = Math.min(HOUR, p.t + 5) / SC; else tests.push({ a: p.t / SC, b: Math.min(HOUR, p.t + 5) / SC, kind: k, text: '' }); }); else tests = P.map(p => ({ a: p.t / SC, b: Math.min(HOUR, p.t + 36) / SC, kind: p.result === 'ok' ? 'done' : 'gap', text: '' }));
      const arp = []; z = 0; if (f === 'dup') for (const [a, b] of out) { arp.push({ a: z / SC, b: a / SC, kind: 'done', text: 'B' }, { a: a / SC, b: b / SC, kind: 'loop', text: 'X' }); z = b; } arp.push({ a: z / SC, b: T, kind: 'done', text: 'B' });
      const lanes = [{ label: 'Portal', segs: portal }, { label: 'Tests', segs: tests }, { label: 'Log', segs: [], ticks: L.map(e => e.stamp / SC) },
        { label: 'Count', segs: Array.from({ length: HOUR / READ }, (_, k) => ({ a: k * READ / SC, b: (k + 1) * READ / SC, kind: F.moved(f, k) ? 'loop' : 'done', text: F.moved(f, k) ? 'rises' : '' })) }, { label: 'ARP', segs: arp }];
      const draw = (q, playing) => {
        const t = Math.min(HOUR, q * SC), o = F.during(f, t), bad = o >= 0, dead = f === 'flap' && bad, cut = dead && t < out[o][0] + DOWN, way = f === 'dup' && bad ? [...WAY.slice(0, 6), 'X'] : WAY, v = { links: Object.fromEntries(topo.links.map(l => [l.id, {}])), nodes: {}, moving: [] };
        way.slice(1).forEach((n, i) => { if (n !== 'X' && !(dead && i > 2)) v.links[way[i] + '-' + n].band = true; });
        v.links['R2-R3'] = { ...v.links['R2-R3'], cut, ...(dead && !cut ? { cost: 'no neighbor', short: 'wait' } : f === 'queue' && bad ? { cost: 'full', short: 'full' } : {}) };
        const u = q * 0.8, n = Math.floor(u), g = (u - n) * (way.length - 1), i = Math.min(way.length - 2, Math.floor(g)), stop = (dead && i >= 3) || (f === 'queue' && bad && n % 4 === 0 && i >= 3);
        if (!stop) v.moving.push({ kind: 'dot', key: 'u', from: way[i], to: way[i + 1], p: g - i }); else if (i === 3) v.moving.push({ kind: 'dot', lost: true, from: 'R2', to: 'R3', p: 0.3 });
        v.nodes = { S1: { sel: s.show === 'tests' }, R1: {}, R2: { sel: s.show === 'log' || s.show === 'count', tone: dead ? 'told' : '', badge: slow ? 'clock 90 s slow' : '' }, R3: { sel: s.show === 'arp', badge: `ARP: ${F.mac(f, t)}` }, S2: {} };
        topo.update(v); fig.say([...N].reverse().find(x => x.t <= t + 1e-6).text, playing);
        const e = F.evidence(f, s.every, s.kind, slow, t), fit = x => (e.seen ? `${x} of ${e.seen}` : '–'), rows = [['Link down, in R2’s log', e.log], ['Change by hand, in R2’s log', e.change], ['Counters on R2', e.counters], ['R3’s ARP entry, if recorded', e.arp]], best = Math.max(...rows.map(r => r[1]));
        fig.table(Kit.table(['So far', ''], [{ cells: ['Drops', String(e.total)] }, { hot: bad && e.seen > 0, cells: ['Drops that your tests caught', String(e.seen)] }]) + '<h4>What fits the drops you caught?</h4>' + Kit.table(['Record', 'Fits'], rows.map(([a, x]) => ({ sel: x > 0 && x === best, cells: [a, fit(x)] })))
          + '<h4>Chance to catch it</h4>' + Kit.table(['Testing', 'Chance'], [['once', 'One test, any drop'], ['minute', 'Every minute, one drop'], ['five', 'Every 5 s, one drop']].map(([k, a]) => { const c = 100 * F.chance(f, k, s.kind); return { sel: k === s.every, cells: [a, `${c > 0 && c < 10 ? c.toFixed(1) : Math.round(c)}%`] }; })));
        const past = P.filter(p => p.t <= t), stamp = x => F.clock(x), text = p => (s.kind === 'ping' ? (p.result === 'ok' ? `answer, ttl=${p.ttl}` : 'no answer') : { ok: 'open', refused: 'connection refused', lost: 'timed out' }[p.result]);
        if (s.show === 'tests') fig.cli(Kit.cli('A', 'tail -n 6 portal.log', past.length ? past.slice(-6).map(p => ({ hot: p.result !== 'ok' || p.by === 'X', text: `${stamp(p.t)}  10.0.30.80${s.kind === 'ping' ? '' : ' port 443'}  ${text(p)}` })) : [{ text: '(empty)' }]));
        else if (s.show === 'log') { const l = L.filter(x => x.t <= t).slice(-5); fig.cli(Kit.cli('R2', 'show logging | begin Log Buffer', [{ text: 'Log Buffer (64000 bytes):' }, ...l.map(x => ({ hot: x.kind === 'fault' && t - x.t < 30, text: `Dec 30 ${stamp(x.stamp)}.000 UTC: ${x.text}` }))])); }
        else if (s.show === 'count') { const c = F.counters(f, t), w = F.counters(f, Math.max(0, t - READ)); fig.cli(Kit.cli('R2', 'show interfaces Gi0/1 | include drops|resets', [{ hot: c.drops !== w.drops, text: `  Input queue: 0/75/0/0 (size/max/drops/flushes); Total output drops: ${c.drops}` }, { hot: c.resets !== w.resets, text: `     0 output errors, 0 collisions, ${c.resets} interface resets` }]) + `\n\nRead at ${stamp(c.at)}`); }
        else { const x = F.mac(f, t) === 'X'; fig.cli(Kit.cli('R3', 'show ip arp 10.0.30.80', [{ text: 'Protocol  Address          Age (min)  Hardware Addr   Type   Interface' }, { hot: x, text: `Internet  10.0.30.80              0   ${x ? '0200.0000.0a66' : '0200.0000.0b80'}  ARPA   GigabitEthernet0/1` }])); }
        if (!playing) { const p = past.at(-1), items = !p ? [] : [...(p.result === 'lost' ? [] : [{ key: 'r', text: s.kind === 'ping' ? 'Ping reply' : p.by === 'X' ? 'TCP RST, ACK' : 'TCP SYN, ACK', sub: `${p.by} to A, ${stamp(p.t)}` }]), { key: 'q', text: s.kind === 'ping' ? 'Ping' : 'TCP SYN', sub: `A to 10.0.30.80, ${stamp(p.t)}${p.result === 'lost' ? ', no answer' : ''}` }]; fig.packets(items, k => TroubleFlapPackets.packet(p, s.kind, k === 'r'), JSON.stringify([s.fault, s.every, s.kind, p?.n])); }
      };
      const axis = [0, 10, 20, 30, 40, 50, 60].map(m => ({ t: m * 60 / SC, text: F.clock(m * 60).slice(0, 5) }));
      player.load({ duration: T, stops: [...new Set(N.map(n => n.t / SC))], lanes, axis, draw }, at / SC);
    };
    fig.set((k, v) => { s[k] = v; if (k === 'show') player.show(); else load(k === 'fault' ? FAULTS[v].out[0][0] : HOUR); });
    load(FAULTS.flap.out[1][0]);
  }
}
