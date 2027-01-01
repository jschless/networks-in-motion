/* One firewall, three zones: each packet meets the session table, the zones and the policy */
{
  const { IP, IF, FLOWS, SERVICE, zones } = Firewall, fig = Kit.mount('firewall-zones', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { who: 'as', policy: 'inspect', proto: 'tcp', unzoned: [], look: 'FW' };
    const LINKS = [['A', 'FW'], ['B', 'FW'], ['W', 'FW'], ['FW', 'ISP'], ['ISP', 'S'], ['ISP', 'X']], SIDE = { 'A-FW': 'A', 'B-FW': 'B', 'W-FW': 'W', 'FW-ISP': 'ISP' }, ZONE = { A: 'inside', B: 'inside', W: 'dmz', ISP: 'outside' };
    const topo = new Kit.Topology($('stage'), { nodes: { FW: { x: 0.45, y: 0.4, up: 1 }, ISP: { x: 0.75, y: 0.4 } }, hosts: [{ id: 'A', x: 0.08, y: 0.18 }, { id: 'B', x: 0.08, y: 0.68 }, { id: 'W', x: 0.45, y: 0.9 }, { id: 'S', x: 0.94, y: 0.18 }, { id: 'X', x: 0.94, y: 0.68 }],
      links: LINKS.map(([a, b]) => ({ id: a + '-' + b, a, b })), linkVerb: 'Take out of its zone, or put back,', onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose,
      onLink: id => { const i = SIDE[id]; if (!i) return; s.unzoned = s.unzoned.includes(i) ? s.unzoned.filter(x => x !== i) : [...s.unzoned, i]; if (s.unzoned.length && s.who === 'self') check('who', 'as'); again(); } });
    const up = z => z.toUpperCase(), full = i => IF[i].replace('Gi', 'GigabitEthernet');
    const STATE = { opening: ['wait', 'opening'], open: ['done', 'open'], closing: ['wait', 'closing'] }, SIS = { opening: 'SIS_OPENING', open: 'SIS_OPEN', closing: 'SIS_CLOSING' };
    const load = t0 => {
      const m = zones(s), n = m.steps.length, T = m.end, pk = m.steps.filter(e => e.kind === 'packet');
      const dirs = [...new Set(pk.map(e => e.p.from))];
      const lanes = dirs.map(f => ({ label: 'From ' + f, segs: pk.filter(e => e.p.from === f).map(e => ({ a: e.a + 0.08, b: e.b - 0.08, kind: e.v.ok ? 'done' : 'gap', text: e.v.ok ? e.p.what.replace('NTP ', '') : 'drop' })) }));
      const ses = []; let last = { a: 0, x: null }; m.steps.concat({ at: T, now: {} , end: true }).forEach(e => { const x = e.now.session?.state || null; if (e.end || x !== last.x) { if (e.at > last.a) ses.push({ a: last.a, b: e.at, kind: last.x ? STATE[last.x][0] : 'loop', text: last.x ? STATE[last.x][1] : 'none' }); last = { a: e.at, x }; } });
      lanes.push({ label: 'Session', segs: ses });
      const draw = (t, playing) => {
        let i = m.steps.findIndex(e => t < e.b - 1e-6); if (i < 0) i = n - 1;
        const e = m.steps[i], decided = t >= e.at, st = decided ? e.now : e.was, v = { links: {}, nodes: {}, moving: [] }, P = e.kind === 'packet' && e.p, way = P ? FirewallPackets.path(P) : [];
        const on = new Set(); way.slice(1).forEach((x, k) => on.add(topo.links.find(l => (l.a === x && l.b === way[k]) || (l.b === x && l.a === way[k])).id));
        const inWay = way.indexOf('FW'), split = P ? (P.from === 'FW' ? 0 : inWay) : 0;
        for (const [a, b] of LINKS) { const id = a + '-' + b, i2 = SIDE[id]; v.links[id] = { band: on.has(id) && (!decided || e.v.ok || way.slice(0, inWay + 1).includes(a) && way.slice(0, inWay + 1).includes(b)) }; if (i2) { const un = s.unzoned.includes(i2); v.links[id].cost = un ? 'no zone' : ZONE[i2] === 'dmz' ? 'DMZ' : ZONE[i2]; v.links[id].short = un ? 'none' : { inside: 'in', dmz: 'DMZ', outside: 'out' }[ZONE[i2]]; } }
        v.nodes.FW = { sel: s.look === 'FW', badge: 'firewall', tone: st.session ? 'done' : '' }; v.nodes.ISP = { sel: s.look === 'ISP' };
        let leg = 0, legs = way.length - 1;
        if (P) {
          const before = split, after = legs - split, arrive = Math.max(0, Math.min(1, before ? (t - e.a) / (e.at - e.a) : 1)), leave = e.v.ok && after ? Math.max(0, Math.min(1, (t - e.go) / 0.9)) : 0;
          const run = (from, k, u) => { const q = Math.min(k - 1e-6, u * k), j = Math.floor(q); return [from + j, q - j]; };
          let at, p; if (leave > 0) { [at, p] = run(split, after, leave); } else if (before) { [at, p] = run(0, before, arrive); } else { at = 0; p = 0; }
          leg = at; const lost = decided && !e.v.ok;
          /* Stop at the edge of a circle, not under it. */
          if (leave === 0 && before && at === before - 1) p = Math.min(p, 0.72); if (leave > 0 && at === split) p = Math.max(p, 0.2); if (!before && leave === 0) p = 0.2;
          if (t < T) v.moving.push({ kind: 'dot', key: `${i}.${at}`, from: way[at], to: way[at + 1], p: Math.max(0.12, Math.min(0.88, p)), lost });
        }
        topo.update(v); fig.say(P ? (decided ? e.why : e.say) : e.why, playing);

        const z = x => (x === null ? 'no zone' : x === 'dmz' ? 'DMZ' : x), x = st.session, yes = P && decided;
        const checks = yes ? [['Session in the table', e.v.by === 'session' ? 'yes' : 'no'], ['Zones', `${z(e.v.src)} to ${z(e.v.dst)}`], ['Policy', e.v.by === 'session' ? 'not asked' : e.v.pair ? (e.v.by === 'class' ? 'no rule matches' : e.v.by === 'notsyn' ? 'inspect, but no SYN' : e.v.act) : e.v.by === 'same' || e.v.by === 'self' ? 'not needed' : 'none'], ['Result', !e.v.ok ? 'drop' : P.to === 'FW' ? 'accept' : P.from === 'FW' ? 'send' : 'forward']] : [['Session in the table', P ? '…' : ''], ['Zones', P ? '…' : ''], ['Policy', P ? '…' : ''], ['Result', P ? '…' : '']];
        fig.table(`<h4>FW’s session table</h4>` + Kit.table(['From', 'To', 'State'], [x ? { hot: decided && JSON.stringify(e.was.session) !== JSON.stringify(e.now.session) && e.was.session?.state !== x.state, cells: [`${x.a}:${x.sport}`, `${x.b === 'FW' ? 'FW' : x.b}:${x.dport}`, x.state] } : { cells: ['empty', '', ''] }])
          + `<h4 style="margin-top:16px">What FW checks for this packet</h4>` + Kit.table(['Question', 'Answer'], checks.map((c, k) => ({ hot: yes && k === 3, cells: c }))));

        let out;
        if (s.look === 'ISP') out = Kit.cli('ISP', 'show ip route static', [{ text: 'S     10.0.1.0/24 [1/0] via 203.0.113.2' }, { text: 'S     10.0.2.0/24 [1/0] via 203.0.113.2' }, { text: 'S     10.0.3.0/24 [1/0] via 203.0.113.2' }]);
        else {
          const mem = ['inside', 'dmz', 'outside'].map(q => [q, Object.keys(IF).filter(i => ZONE[i] === q && !s.unzoned.includes(i))]);
          const zs = Kit.cli('FW', 'show zone security', [{ text: 'zone self' }, { text: '  Description: System Defined Zone' }, ...mem.flatMap(([q, l]) => [{ text: 'zone ' + up(q) }, ...(l.length ? [{ text: '  Member Interfaces:' }, ...l.map(i => ({ text: '    ' + full(i) }))] : [])])]);
          const zp = Kit.cli('FW', 'show zone-pair security', m.pairs.length ? m.pairs.flatMap(p => [{ text: `Zone-pair name ${p.name}` }, { text: `    Source-Zone ${p.src === 'self' ? 'self' : up(p.src)}  Destination-Zone ${p.dst === 'self' ? 'self' : up(p.dst)}` }, { text: `    service-policy PM-${p.name}` }]) : [{ text: '' }]);
          const se = m.pairs.length && Kit.cli('FW', 'show policy-map type inspect zone-pair sessions', m.pairs.flatMap(p => { const r = p.rules[0], svc = SERVICE[m.port].toLowerCase(), a = r.act === 'inspect', pass = st.passed[p.name], d = st.dropped[p.name] || 0;
            return [{ text: `  Zone-pair: ${p.name}` }, { text: `  Service-policy inspect : PM-${p.name}` }, { text: `    Class-map: CM-${p.name} (match-any)` }, { text: r.dport ? `      Match: protocol ${svc}` : `      Match: access-group name FROM-PORT-${r.sport}` }, ...(p.rules[1] ? [{ text: `      Match: access-group name FROM-PORT-${p.rules[1].sport}` }] : []),
              ...(a ? [{ text: '      Inspect' }, ...(x && x.pair === p.name ? [{ text: x.state === 'opening' ? '        Half-open Sessions' : '        Established Sessions' }, { hot: decided && e.was.session?.state !== x.state, text: `         Session ID 0x0000000${x.id} (${IP[x.a]}:${x.sport})=>(${IP[x.b]}:${x.dport}) ${svc} ${SIS[x.state]}` }, { text: `          Bytes sent (initiator:responder) [${x.sent}:${x.got}]` }] : [])] : [{ text: '      Pass' }, { hot: decided && pass?.n !== e.was.passed[p.name]?.n, text: `        ${pass?.n || 0} packets, ${pass?.bytes || 0} bytes` }]),
              { text: '    Class-map: class-default (match-any)' }, { text: '      Match: any' }, { text: '      Drop' }, { hot: d > (e.was.dropped[p.name] || 0), text: `        ${d} packets` }]; }));
          out = [se, zp, zs].filter(Boolean).join('\n\n');
        }
        fig.cli(out);
        if (!playing) {
          const seen = m.steps.slice(0, i + 1).flatMap((q, k) => { if (q.kind !== 'packet') return []; const w = FirewallPackets.path(q.p), last = k < i ? (q.v.ok ? w.length - 2 : w.indexOf('FW') - 1) : leg; return Array.from({ length: last + 1 }, (_, j) => ({ key: `${k}.${j}`, text: q.p.what, sub: `${w[j]} to ${w[j + 1]}${!q.v.ok && j === w.indexOf('FW') - 1 && (k < i || decided) ? ', then dropped' : ''}` })); }).reverse();
          fig.packets(seen, key => { const [k, j] = key.split('.').map(Number); return FirewallPackets.zoned(m.steps[k].p, j); }, JSON.stringify([s.who, s.policy, s.proto, s.unzoned]), P ? `${i}.${leg}` : seen[0]?.key);
        }
      };
      const axis = pk.map((e, k) => ({ t: e.a, text: String(k + 1) }));
      player.load({ duration: T, stops: [...m.steps.flatMap(e => (e.kind === 'packet' ? [e.at + 0.05] : [e.at + 0.5])), T], lanes, axis, draw }, Math.min(t0, T));
      return m;
    };
    const check = (k, v) => { const e = $('set').querySelector(`input[name="firewall-zones-${k}"][value="${v}"]`); if (e) e.checked = true; s[k] = v; };
    const again = () => { load(0); player.play(); };
    fig.set((k, v) => { s[k] = v; if (k === 'who' && v === 'self') s.unzoned = []; again(); });
    const m = zones(s); load(m.steps[1].at + 0.05);
  }
}
