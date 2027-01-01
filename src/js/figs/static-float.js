/* A floating static route on a site with two uplinks */
{
  const { FAULT, TARGET, DEAD, float } = Statics, { Topology } = Kit, fig = Kit.mount('static-float', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'far', track: 'none' }; let look = 'R1';
    const topo = new Topology($('stage'), { nodes: { R1: { x: 0.24, y: 0.55 }, S1: { x: 0.36, y: 0.16, sw: 1, up: 1 }, R2: { x: 0.64, y: 0.16, up: 1 }, R3: { x: 0.5, y: 0.86 }, R4: { x: 0.78, y: 0.55 } }, hosts: [{ id: 'A', x: 0.06, y: 0.55 }, { id: 'B', x: 0.95, y: 0.55 }],
      links: [['A', 'R1'], ['R1', 'S1'], ['S1', 'R2'], ['R2', 'R4'], ['R1', 'R3'], ['R3', 'R4'], ['R4', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => topo.links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const load = at => {
      const m = float(s), SC = m.loops ? 2 : m.sla ? 1.5 : 1, T = m.end / SC, hop = 0.16 * SC, slow = 0.28 * SC, cutId = id(...DEAD[s.fault]);
      const span = (list, end) => list.map((x, i) => ({ ...x, a: x.t / SC, b: (list[i + 1]?.t ?? end) / SC }));
      const gaps = []; m.pings.forEach(p => { if (p.ok) return; const l = gaps[gaps.length - 1]; if (l && p.n === l.last + 1) { l.b = p.t + 0.5; l.last = p.n; l.k++; } else gaps.push({ a: p.t - 0.1, b: p.t + 0.5, last: p.n, k: 1 }); });
      const KIND = { Up: 'done', Down: 'work', 'Down soon': 'wait', 'Up soon': 'wait' }, SAY = { 'Down soon': 'delay', 'Up soon': 'delay' };
      const lanes = [{ label: 'Route', segs: span(m.routes, m.end).map(x => ({ ...x, kind: 'path', text: x.via === 'R2' ? 'through R2' : 'through R3, backup' })) }];
      if (m.sla) lanes.push({ label: 'Probe', ticks: m.probes.filter(p => p.ok).map(p => p.t / SC), segs: m.probes.filter(p => !p.ok).map(p => ({ a: p.t / SC, b: (p.t + 1.2) / SC, kind: 'gap', text: '' })) });
      if (s.track !== 'none') lanes.push({ label: m.sla ? 'Track' : 'BFD', segs: span(m.track, m.end).map(x => ({ ...x, kind: KIND[x.state], text: SAY[x.state] || x.state })) });
      lanes.push({ label: 'Pings', segs: [...m.pings.filter(p => p.ok).map(p => ({ a: p.t / SC, b: (p.t + 0.3) / SC, kind: 'done', text: '' })), ...gaps.map(g => ({ a: g.a / SC, b: g.b / SC, kind: 'gap', text: `${g.k} lost` }))] });
      const draw = (q, playing) => {
        const t = q * SC, bad = t >= FAULT, via = m.via(t), w = m.watch(t), v = { links: {}, nodes: {}, moving: [] }, sent = m.pings.filter(p => p.t <= t + 1e-6);
        const way = Statics.PATH[via], stop = bad && via === 'R2' ? way.indexOf(DEAD[s.fault][1]) : way.length;
        topo.links.forEach(l => (v.links[l.id] = {})); way.slice(1).forEach((x, i) => { if (i + 1 <= stop - 1) v.links[id(way[i], x)].band = true; });
        v.links['R1-S1'] = { ...v.links['R1-S1'], cost: 'Gi0/1', short: '0/1' }; v.links['R1-R3'] = { ...v.links['R1-R3'], cost: 'Gi0/2', short: '0/2' }; v.links[cutId].cut = bad;
        v.nodes = { R1: { badge: via === 'R2' ? 'via R2' : 'via R3', tone: m.moved(t) ? 'told' : '' }, S1: {}, R2: { badge: 'provider 1' }, R3: { badge: 'provider 2' }, R4: { badge: 'HQ' } }; v.nodes[look].sel = true;
        if (q < T) {
          sent.forEach(p => { const go = p.ok ? [...p.path, ...[...p.path].reverse().slice(1)] : p.path, k = Math.max(0, t - p.t) / hop, i = Math.floor(k), n = go.length - 1; if (p.ok ? i < n : i < n - 1) v.moving.push({ kind: 'dot', key: `p${p.n}.${Math.min(1, i)}`, from: go[i], to: go[i + 1], p: k - i }); else if (!p.ok && k < n + 2) v.moving.push({ kind: 'dot', lost: true, from: go[n - 1], to: go[n], p: 0.72 }); });
          const slide = (x, path, dead, key, text, short) => { const k = (t - x.t) / slow, i = Math.floor(k); if (k < 0 || i >= path.length - 1) return; const on = dead ? path.indexOf(dead[1]) : path.length; if (i + 1 < on) v.moving.push({ kind: 'slip', key, from: path[i], to: path[i + 1], p: k - i, text, short }); else if (i + 1 === on && k - i < 0.45) v.moving.push({ kind: 'slip', key, from: path[i], to: path[i + 1], p: k - i, text, short }); };
          m.probes.filter(p => p.sent).forEach(p => { const out = Statics.PATH[p.via].slice(1, -1), all = p.ok ? [...out, ...[...out].reverse().slice(1)] : out, back = (t - p.t) / slow >= out.length - 1; slide(p, all, p.ok ? null : DEAD[s.fault], (back ? 'r' : 's') + p.n, back ? 'Reply' : 'Probe', back ? 'Reply' : 'Probe'); });
          /* BFD is too fast to draw in full. One packet in four is shown. */
          const n = { R1: 0, R2: 0 }; m.bfd.forEach((b, i) => { const c = n[b.from]++; if (b.state === 'Up' && c % 4) return; const path = b.from === 'R1' ? ['R1', 'S1', 'R2'] : ['R2', 'S1', 'R1']; slide(b, path, b.lost ? (b.from === 'R1' ? ['S1', 'R2'] : ['R2', 'S1']) : null, 'b' + i, b.state === 'Up' ? 'BFD' : 'BFD Down', 'BFD'); });
        }
        topo.update(v); fig.say(m.note(t), playing);

        const lost = sent.filter(p => !p.ok).length, held = bad && s.fault === 'near', wName = { Up: 'up', Down: 'down', 'Down soon': 'up, delay running', 'Up soon': 'down, delay running' }[w.state], fresh = w.t > 0 && t - w.t < 2, lastP = m.probes.filter(p => p.t + (p.ok ? 0.1 : 1) <= t + 1e-6).pop();
        fig.table(Kit.table(['On R1', 'State'], [{ hot: m.moved(t), cells: ['Default via R2, distance 1', via === 'R2' ? 'in the table' : 'configured only'] }, { hot: m.moved(t), cells: ['Default via R3, distance 250', via === 'R3' ? 'in the table' : 'configured only'] }, { hot: held && t - FAULT < 2, cells: ['Gi0/1', held ? 'down' : 'up'] },
          ...(m.sla ? [{ cells: ['Last probe', lastP ? (lastP.ok ? `answered, through ${lastP.via}` : 'no answer') : 'none yet'] }] : []), ...(s.track === 'none' ? [] : [{ hot: fresh, cells: [m.sla ? 'Track 1' : 'BFD with R2', wName] }]), { cells: ['Pings lost so far', String(lost)] }]));

        let out;
        if (look === 'R1') {
          out = Kit.cli('R1', 'show ip route static | include 0.0.0.0/0', [{ hot: m.moved(t), text: via === 'R2' ? 'S*    0.0.0.0/0 [1/0] via 10.0.12.2, GigabitEthernet0/1' : 'S*    0.0.0.0/0 [250/0] via 10.0.13.3, GigabitEthernet0/2' }]);
          if (m.sla) { const left = Math.max(1, Math.ceil(w.t + (w.state === 'Up soon' ? Statics.UP : Statics.DOWN) - t)), up = w.state === 'Up' || w.state === 'Down soon'; out += '\n\n' + Kit.cli('R1', 'show track 1', [{ text: 'Track 1' }, { text: '  IP SLA 1 reachability' }, { hot: fresh, text: `  Reachability is ${up ? 'Up' : 'Down'}${w.state === 'Down soon' ? `, delayed Down (${left} secs remaining)` : w.state === 'Up soon' ? `, delayed Up (${left} secs remaining)` : ''}` }, { text: '  Delay up 10 secs, down 6 secs' }, { text: `  Latest operation return code: ${!lastP ? 'Unknown' : lastP.ok ? 'OK' : 'Timeout'}` }]); }
          if (s.track === 'bfd') out += '\n\n' + Kit.cli('R1', 'show bfd neighbors', [{ text: 'IPv4 Sessions' }, { text: 'NeighAddr                              LD/RD         RH/RS     State     Int' }, { hot: fresh, text: `10.0.12.2                               1/${w.state === 'Up' ? 7 : 0}          ${w.state === 'Up' ? 'Up        Up  ' : 'Down      Down'}      Gi0/1` }]);
          if (s.track === 'none') out += '\n\n' + Kit.cli('R1', 'show ip interface brief | include GigabitEthernet0/1', [{ hot: held, text: `GigabitEthernet0/1     10.0.12.1       YES manual ${held ? 'down                  down' : 'up                    up'}` }]);
        } else {
          const near = bad && s.fault === 'near', far = bad && s.fault === 'far', core = bad && s.fault === 'core', row = (n, ip, down) => ({ hot: down, text: `${('GigabitEthernet0/' + n).padEnd(23)}${ip.padEnd(16)}YES manual ${down ? 'down                  down' : 'up                    up'}` }), head = { text: 'Interface              IP-Address      OK? Method Status                Protocol' };
          out = look === 'S1' ? Kit.cli('S1', 'show interfaces status', [{ text: 'Port      Name               Status       Vlan' }, { hot: near, text: `Gi0/1     to R1              ${near ? 'notconnect  ' : 'connected   '} 12` }, { hot: far, text: `Gi0/2     to R2              ${far ? 'notconnect  ' : 'connected   '} 12` }])
            : Kit.cli(look, 'show ip interface brief', [head, ...{ R2: [row(1, '10.0.12.2', far), row(2, '10.0.24.2', core)], R3: [row(1, '10.0.13.3', false), row(2, '10.0.34.3', false)], R4: [row(0, '10.0.9.1', false), row(1, '10.0.24.4', core), row(2, '10.0.34.4', false), { text: 'Loopback0              ' + TARGET.padEnd(16) + 'YES manual up                    up' }] }[look]]);
        }
        fig.cli(out);

        if (!playing) {
          const sec = x => `${x.toFixed(1)} s`, list = [];
          m.probes.filter(p => p.t <= t + 1e-6 && p.sent).slice(-4).forEach(p => { list.push({ key: 's' + p.n, at: p.t, text: `Probe ${p.n}`, sub: `through ${p.via}, ${sec(p.t)}${!p.ok ? ', no answer' : ''}` }); if (p.ok && p.t + 0.1 <= t) list.push({ key: 'r' + p.n, at: p.t + 0.1, text: `Reply ${p.n}`, sub: `from ${TARGET}` }); });
          m.bfd.map((b, i) => ({ b, i })).filter(({ b }) => b.t <= t + 1e-6).slice(-4).forEach(({ b, i }) => list.push({ key: 'b' + i, at: b.t, text: `BFD ${b.state}`, sub: `from ${b.from}, ${sec(b.t)}${b.lost ? ', lost' : ''}` }));
          sent.slice(-2).forEach(p => [0, ...(s.fault === 'near' && p.via === 'R2' && !p.ok ? [] : [1])].forEach(l => list.push({ key: `p${p.n}.${l}`, at: p.t + l * 0.01, text: `Ping ${p.n}`, sub: l ? `R1 to ${p.via}${p.ok ? '' : ', lost beyond'}` : 'A to R1' })));
          list.sort((a, b) => b.at - a.at); const news = list.find(x => x.key[0] === 's') || list.find(x => x.key[0] === 'b') || list.find(x => x.key.endsWith('.1'));
          fig.packets(list, k => { if (k[0] === 'b') return StaticPackets.bfd(m.bfd[+k.slice(1)]); if (k[0] === 'p') { const [n, l] = k.slice(1).split('.').map(Number); return StaticPackets.ping(m.pings[n - 1], l); } return StaticPackets.probe(m.probes[+k.slice(1) - 1], k[0] === 'r'); }, s.fault + s.track, news?.key);
        }
      };
      const step = m.end > 40 ? 5 : m.end > 20 ? 5 : 2, axis = []; for (let x = 0; x <= m.end; x += step) axis.push({ t: x / SC, text: x ? x + ' s' : '0' });
      player.load({ duration: T, stops: [...m.notes.map(n => n.t / SC), T], lanes, axis, draw }, at / SC);
    };
    fig.set((k, v) => { s[k] = v; load(FAULT - 1.2); player.play(); });
    load(6.2);
  }
}
