/* A tracked default route: choose the fault and the timers, and see what the users lose */
{
  const { TARGET, FAULT, PATH, run, sweep, num } = StaticTrack, fig = Kit.mount('static-track', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'beyond', every: '5', timeout: '1', by: 'reach', down: '6', up: '10' }; let look = 'R1';
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.24, y: 0.55 }, S1: { x: 0.36, y: 0.16, sw: 1, up: 1 }, R2: { x: 0.64, y: 0.16, up: 1 }, R3: { x: 0.5, y: 0.86 }, R4: { x: 0.78, y: 0.55, up: 1 } }, hosts: [{ id: 'A', x: 0.06, y: 0.55 }, { id: 'B', x: 0.95, y: 0.55 }],
      links: [['A', 'R1'], ['R1', 'S1'], ['S1', 'R2'], ['R2', 'R4'], ['R1', 'R3'], ['R3', 'R4'], ['R4', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => topo.links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const NAME = { Up: 'up', Down: 'down', 'Down soon': 'up, down delay runs', 'Up soon': 'down, up delay runs' }, KIND = { Up: 'done', Down: 'work', 'Down soon': 'wait', 'Up soon': 'wait' };
    const load = at => {
      const m = run(s), others = sweep(s), SC = m.end / 24, T = m.end / SC, hop = 0.17 * SC, slow = Math.min(0.42 * SC, m.every / 7), scope = JSON.stringify(s), H = s.fault === 'hop';
      const span = l => l.map((x, i) => ({ ...x, a: x.t / SC, b: (l[i + 1]?.t ?? m.end) / SC })), stop = H ? 'R2' : 'R4', cut = m.breaks ? (H ? ['S1', 'R2'] : ['R2', 'R4']) : null;
      const flows = []; let z = 0; m.windows.forEach(w => { flows.push({ a: z / SC, b: w.a / SC, kind: 'done', text: 'arrives' }, { a: w.a / SC, b: w.b / SC, kind: 'gap', text: `${num(w.b - w.a)} s lost` }); z = w.b; }); if (z < m.end) flows.push({ a: z / SC, b: T, kind: 'done', text: 'arrives' });
      const lanes = [{ label: 'Route', segs: span(m.routes).map(x => ({ ...x, kind: 'path', text: x.via === 'R2' ? 'via R2' : 'via R3' })) },
        { label: 'Probe', ticks: m.probes.filter(p => p.good).map(p => p.t / SC), segs: m.probes.filter(p => p.good === false).map(p => ({ a: p.t / SC, b: Math.min(m.end, p.done) / SC, kind: 'gap', text: '' })) },
        { label: 'Track', segs: span(m.track).map(x => ({ ...x, kind: KIND[x.state], text: / soon/.test(x.state) ? 'delay' : x.state })) }, { label: 'Users', segs: flows }];
      const draw = (q, playing) => {
        const t = q * SC, broken = m.breaks && m.bad(t), via = m.via(t), w = m.watch(t), way = PATH[via], reach = broken && via === 'R2' ? way.indexOf(stop) : way.length, v = { links: {}, nodes: {}, moving: [] };
        topo.links.forEach(l => (v.links[l.id] = {})); way.slice(1).forEach((x, i) => { if (i + 1 < reach) v.links[id(way[i], x)].band = true; });
        Object.assign(v.links['R1-S1'], { cost: 'Gi0/1', short: '0/1' }); Object.assign(v.links['R1-R3'], { cost: 'Gi0/2', short: '0/2' }); if (cut) v.links[id(...cut)].cut = broken; if (H) v.links['R2-R4'].cut = broken;
        const quiet = s.fault === 'target' && m.bad(t), jam = s.fault === 'slow' && m.bad(t); if (jam) Object.assign(v.links['R2-R4'], { cost: 'full' });
        v.nodes = { R1: { badge: `via ${via}`, tone: m.moved(t) ? 'told' : '' }, S1: {}, R2: { badge: H && broken ? 'off' : 'provider 1' }, R3: { badge: 'provider 2' }, R4: { badge: quiet ? 'no ping answers' : '' } }; v.nodes[look].sel = true;
        if (q < T) {
          m.pings.filter(p => p.t <= t).forEach(p => { const full = PATH[p.via], n = p.ok ? full.length - 1 : full.indexOf(stop), u = (t - p.t) / hop, i = Math.floor(u); if (i >= n + 2) return;
            if (p.ok ? i < n : u < n - 0.3) v.moving.push({ kind: 'dot', key: `p${p.n}.${Math.min(1, i)}`, from: full[i], to: full[i + 1], p: u - i }); else if (!p.ok) v.moving.push({ kind: 'dot', lost: true, from: full[n - 1], to: full[n], p: 0.7 }); });
          m.probes.filter(p => p.t <= t).forEach(p => { const out = PATH[p.via].slice(1, -1), back = [...out].reverse().slice(1), all = [...out, ...back], u = (t - p.t) / slow, i = Math.floor(u);
            const n = { reply: out.length, target: out.length - 1 }[p.dies] ?? (p.dies ? out.indexOf(p.dies) : all.length - 1), ans = i >= out.length - 1, text = ans ? 'Reply' : 'Probe'; if (i >= n + 1) return;
            if (i < n && (!p.dies || u < n - 0.35)) v.moving.push({ kind: 'slip', key: (ans ? 'r' : 's') + p.n, from: all[i], to: all[i + 1], p: u - i, text, short: text }); else if (p.dies && n > 0) v.moving.push({ kind: 'dot', lost: true, from: all[n - 1], to: all[n], p: 0.65 }); });
        }
        topo.update(v); for (const e of $('stage').querySelectorAll('.badge')) e.style.cssText = 'paint-order:stroke;stroke:var(--wash);stroke-width:5px'; fig.say(m.note(t), playing);

        const last = m.probes.filter(p => p.done <= t + 1e-6).pop(), fresh = w.t > 0 && t - w.t < 2.5, lost = m.lostBy(t), said = !last ? 'none yet' : last.dies ? 'no answer in time' : `${last.rtt * 1000} ms${m.o.fault === 'loop' ? `, through ${last.via}` : ''}`;
        const cell = x => (x.cycle ? `${num(x.cycle.lost)} s in every ${num(x.cycle.len)}` : `${num(x.loss)} s`), moves = x => (x.cycle ? 'again and again' : x.moves ? 'once' : 'never');
        fig.table(Kit.table(['On R1', 'Now'], [{ hot: m.moved(t), cells: ['Default route', via === 'R2' ? 'via R2, distance 1' : 'via R3, distance 250'] }, { cells: ['Last probe', said] }, { hot: fresh, cells: ['Track 1', NAME[w.state]] }, { cells: ['Traffic lost so far', `${num(lost)} s`] }])
          + '<h4>The same fault, one timer changed</h4>' + Kit.table(['Setting', 'Traffic lost', 'Backup used'], others.map(x => ({ sel: x.on, cells: [x.name, cell(x.m), moves(x.m)] }))) + `<p class="none">Worst case with your settings: ${m.every} + ${m.timeout} + ${m.down} = ${m.worst} s. Underlined rows are yours.${m.breaks ? (H ? ' BFD to R2 would notice this fault in under a second.' : ' BFD to R2 would never notice this fault.') : ''}</p>`);

        const L = text => ({ text }), ifs = rows => [L('Interface              IP-Address      OK? Method Status                Protocol'), ...rows.map(([n, ip, bad]) => ({ hot: bad, text: `${n.padEnd(23)}${ip.padEnd(16)}YES manual ${bad ? 'down                  down' : 'up                    up'}` }))]; let out;
        if (look === 'R1') {
          const left = Math.max(1, Math.ceil(w.t + (w.state === 'Up soon' ? m.up : m.down) - t)), isUp = w.state === 'Up' || w.state === 'Down soon', word = m.o.by === 'state' ? 'State' : 'Reachability', late = last && !last.dies && last.rtt > 0.2, code = !last ? 'Unknown' : last.dies ? 'Timeout' : late ? 'Over threshold' : 'OK';
          const pause = [m.up ? `up ${m.up} secs` : '', m.down ? `down ${m.down} secs` : ''].filter(Boolean).join(', ');
          out = Kit.cli('R1', 'show ip route static | include 0.0.0.0/0', [{ hot: m.moved(t), text: via === 'R2' ? 'S*    0.0.0.0/0 [1/0] via 10.0.12.2, GigabitEthernet0/1' : 'S*    0.0.0.0/0 [250/0] via 10.0.13.3, GigabitEthernet0/2' }])
            + '\n\n' + Kit.cli('R1', 'show track 1', [L('Track 1'), L(`  IP SLA 1 ${word.toLowerCase()}`), { hot: fresh, text: `  ${word} is ${isUp ? 'Up' : 'Down'}${w.state === 'Down soon' ? `, delayed Down (${left} secs remaining)` : w.state === 'Up soon' ? `, delayed Up (${left} secs remaining)` : ''}` }, ...(pause ? [L(`  Delay ${pause}`)] : []), L(`  Latest operation return code: ${code}`)])
            + '\n\n' + Kit.cli('R1', 'show ip sla statistics 1', [L('IPSLA operation id: 1'), L(`        Latest RTT: ${!last ? 'Unknown' : last.dies ? 'NoConnection/Busy/Timeout' : `${last.rtt * 1000} milliseconds`}`), L(`Latest operation return code: ${code}`)]);
        } else if (look === 'S1') out = Kit.cli('S1', 'show interfaces status', [L('Port      Name               Status       Vlan'), L('Gi0/1     to R1              connected    12'), { hot: H && broken, text: `Gi0/2     to R2              ${H && broken ? 'notconnect  ' : 'connected   '} 12` }]);
        else if (look === 'R2') out = Kit.cli('R2', 'show ip interface brief', H && broken ? [{ hot: true, text: '(powered off)' }] : ifs([['GigabitEthernet0/1', '10.0.12.2', false], ['GigabitEthernet0/2', '10.0.24.2', broken]]));
        else if (look === 'R3') out = Kit.cli('R3', 'show ip interface brief', ifs([['GigabitEthernet0/1', '10.0.13.3', false], ['GigabitEthernet0/2', '10.0.34.3', false]]));
        else out = Kit.cli('R4', 'show ip interface brief', ifs([['GigabitEthernet0/0', '10.0.9.1', false], ['GigabitEthernet0/1', '10.0.24.4', broken], ['GigabitEthernet0/2', '10.0.34.4', false], ['Loopback0', TARGET, false]])) + (s.fault === 'target' ? '\n\n' + Kit.cli('R4', 'show policy-map control-plane input class PING', [L('  Service-policy input: COPP'), L('    Class-map: PING (match-all)'), { hot: quiet, text: `      ${m.probes.filter(p => p.dies && p.t <= t).length} packets` }, ...(quiet ? [{ hot: true, text: '      drop' }] : [])]) : '');
        fig.cli(out);

        if (!playing) {
          const sec = x => `${num(x)} s`, list = [];
          m.probes.filter(p => p.t <= t + 1e-6).slice(-4).forEach(p => { list.push({ key: 's' + p.n, at: p.t, text: `Probe ${p.n}`, sub: `through ${p.via}, ${sec(p.t)}${p.dies && p.dies !== 'reply' ? ', no answer' : ''}` }); if ((p.ok || p.dies === 'reply') && p.t + p.rtt <= t) list.push({ key: 'r' + p.n, at: p.t + p.rtt, text: `Reply ${p.n}`, sub: p.ok ? `from ${TARGET}` : 'lost before R1' }); });
          m.pings.filter(p => p.t <= t + 1e-6).slice(-2).forEach(p => [0, 1].forEach(l => list.push({ key: `p${p.n}.${l}`, at: p.t + l * 0.01, text: `User ping ${p.n}`, sub: l ? `R1 to ${p.via}${p.ok ? '' : ', lost beyond'}` : 'A to R1' })));
          list.sort((a, b) => b.at - a.at);
          fig.packets(list, k => { if (k[0] === 'p') { const [n, l] = k.slice(1).split('.').map(Number); return StaticPackets.ping(m.pings[n - 1], l); } return StaticPackets.probe(m.probes[+k.slice(1) - 1], k[0] === 'r'); }, scope, list.find(x => x.key[0] === 's')?.key);
        }
      };
      const step = [5, 10, 20, 50].find(x => m.end / x <= 9) || 50, axis = []; for (let x = 0; x <= m.end; x += step) axis.push({ t: x / SC, text: x ? x + ' s' : '0' });
      player.load({ duration: T, stops: [...m.notes.map(n => n.t / SC), T], lanes, axis, draw }, Math.min(m.end, at) / SC);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(FAULT - 0.8); player.play(); });
    load(14.6);
  }
}
