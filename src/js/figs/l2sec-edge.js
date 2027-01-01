/* One access switch, one intruder, three protections that build on each other */
{
  const { MAC, IP, PORT, NEEDS, dots, edge } = L2sec, { Topology } = Kit, fig = Kit.mount('l2sec-edge', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2.2, s = { event: 'arp', level: 2, mistake: 'none', look: 'S1' };
    const topo = new Topology($('stage'), { nodes: { S1: { x: 0.45, y: 0.5, sw: 1 }, R1: { x: 0.86, y: 0.5 } }, hosts: [{ id: 'A', x: 0.08, y: 0.14 }, { id: 'X', x: 0.08, y: 0.5 }, { id: 'P', x: 0.08, y: 0.86 }],
      links: [['A', 'S1'], ['X', 'S1'], ['P', 'S1'], ['S1', 'R1']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const KIND = { 'no address': 'wait', address: 'work', online: 'done', 'via X': 'loop', 'cut off': 'gap' };
    const label = x => { const k = x.pkt; return k.dhcp ? [k.type === 'Ack' ? 'DHCP ACK' : 'DHCP ' + k.type, k.type === 'Ack' ? 'ACK' : k.type] : k.arp ? [k.op === 1 ? 'ARP request' : 'ARP reply', 'ARP'] : ['Ping', 'Ping']; };
    const load = at => {
      const m = edge(s), steps = m.steps, T = steps.length * ST;
      const lane = (name, pick) => { const segs = []; steps.forEach((x, i) => { const v = pick(x); if (!v) return; const l = segs[segs.length - 1]; if (l && l.text === v.text && Math.abs(l.b - i * ST) < 1e-6) l.b = (i + 1) * ST; else segs.push({ a: i * ST, b: (i + 1) * ST, ...v }); }); return { label: name, segs, ticks: [] }; };
      const lanes = [lane('A', x => ({ kind: KIND[x.now.A.state], text: x.now.A.state })), lane('Table', x => (m.cfg.snoop ? { kind: x.now.table.length ? 'work' : 'wait', text: x.now.table.length ? x.now.table.map(b => b.who).join(' and ') : 'empty' } : m.cfg.dai ? { kind: 'gap', text: 'never filled' } : null)), lane('Drops', x => (x.dropAt ? { kind: 'gap', text: x.dropAt === 'S1' ? 'at S1' : 'at R1' } : null))];
      const draw = (p, playing) => {
        const i = Math.min(steps.length - 1, Math.floor(p / ST)), x = steps[i], q = Math.min(1, (p - i * ST) / ST / 0.92), now = x.now, was = i ? steps[i - 1].now : now, v = { links: {}, nodes: {}, moving: [] };
        const on = new Set(x.pkt?.ping && x.dropAt !== 'S1' ? x.hops.map(([a, b]) => topo.links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id) : []);
        topo.links.forEach(l => { const h = l.a === 'S1' ? 'R1' : l.a; v.links[l.id] = { cost: PORT[h], short: PORT[h].slice(2), band: on.has(l.id) }; });
        const trusted = m.cfg.snoop || m.cfg.dai;
        v.nodes.S1 = { sel: s.look === 'S1', badge: trusted ? `${now.table.length} in table` : 'no checks', tone: '' }; v.nodes.R1 = { sel: s.look === 'R1', badge: 'gateway, DHCP' };
        if (x.hops.length && p < T) {
          const [text, short] = label(x), dot = x.pkt.ping, base = { key: String(i), kind: dot ? 'dot' : 'slip', text, short };
          const put = ([a, b, drop], z) => { if (drop) { const u = Math.min(z, 0.62); v.moving.push({ ...base, from: a, to: b, p: 0.16 + u * 0.6 }); if (z >= 0.62) v.moving.push({ kind: 'dot', lost: true, from: a, to: b, p: 0.7 }); } else v.moving.push({ ...base, from: a, to: b, p: 0.16 + z * 0.66 }); };
          if (x.serial) { const k = Math.min(x.hops.length - 0.001, q * x.hops.length), n = Math.floor(k); put(x.hops[n], k - n); }
          else if (x.hops.length === 1) put(x.hops[0], q);
          else if (q < 0.45) put(x.hops[0], q / 0.45); else x.hops.slice(1).forEach(h => put(h, (q - 0.45) / 0.55));
        }
        topo.update(v); fig.say(x.text, playing);

        const fresh = b => i > 0 && !was.table.some(o => o.ip === b.ip), rows = now.table.map(b => ({ hot: fresh(b), cells: [PORT[b.who], b.ip, dots(b.mac), 'DHCP'] }));
        if (m.cfg.dai) m.cfg.acl.forEach(() => rows.push({ hot: x.kind === 'printer', cells: [m.cfg.ipsg ? 'Gi0/3' : 'any', IP.P, dots(MAC.P), 'by hand'] }));
        const A = now.A, who = { [MAC.R1]: 'R1', [MAC.X]: 'X' }[A.arp];
        fig.table('<h4>What S1 checks against</h4>' + (rows.length ? Kit.table(['Port', 'IP', 'MAC', 'From'], rows) : `<p class="none">${trusted ? 'Nothing yet.' : 'S1 checks nothing.'}</p>`)
          + '<h4>What A believes</h4>' + Kit.table(['', 'A'], [{ hot: A.ip !== was.A.ip, cells: ['Address', A.ip || 'none'] }, { hot: A.gw !== was.A.gw, cells: ['Gateway', A.gw || 'none'] }, { hot: A.arp !== was.A.arp, cells: ['Its MAC', A.arp ? `${dots(A.arp)}, ${who}` : 'unknown'] }]));

        const news = now.log.length > was.log.length, logs = now.log.map((t, k) => ({ text: t, hot: news && k === now.log.length - 1 }));
        let out;
        if (s.look === 'R1') out = ['show ip dhcp binding', [{ text: 'IP address       Client-ID/              Lease expiration        Type       State' }, { text: '                 Hardware address' }, ...now.leases.map(w => ({ hot: !was.leases.includes(w), text: `${IP[w].padEnd(17)}${('01' + dots(MAC[w]).replace(/\./g, '')).replace(/(.{4})(?=.)/g, '$1.').padEnd(24)}Mar 03 2026 05:14 PM    Automatic  Active` })), ...(now.leases.length ? [] : [{ text: '(no leases)' }]), ...(m.cfg.insert && i > 0 ? [{ text: '' }, { text: 'DHCPD: inconsistent relay information.', hot: true }, { text: 'DHCPD: relay information option exists, but giaddr is zero.', hot: true }] : [])]];
        else if (!trusted) out = ['show ip dhcp snooping binding', [{ text: '(DHCP snooping is not enabled)' }]];
        else if (/^ip/.test(x.kind)) { const f = w => now.table.find(b => b.who === w), row = (w, ip) => `${PORT[w].padEnd(11)}ip           active       ${(ip || 'deny-all').padEnd(16)} ${' '.repeat(18)} 10`; out = ['show ip verify source', [...logs, ...(logs.length ? [{ text: '' }] : []), { text: 'Interface  Filter-type  Filter-mode  IP-address       Mac-address        Vlan' }, { text: '---------  -----------  -----------  ---------------  -----------------  ----' }, { text: row('A', f('A')?.ip) }, { hot: true, text: row('X', f('X')?.ip) }, { text: row('P', m.cfg.fixed[0]?.ip) }]]; }
        else if (m.cfg.dai && ['ask', 'reply', 'denied', 'caught', 'silent', 'printer', 'printerdown', 'end'].includes(x.kind)) out = ['show ip arp inspection statistics vlan 10', [...logs, ...(logs.length ? [{ text: '' }] : []), { text: ' Vlan      Forwarded        Dropped     DHCP Drops      ACL Drops' }, { text: ' ----      ---------        -------     ----------      ---------' }, { hot: now.arpDrops > was.arpDrops, text: `   10${String(now.arpOk).padStart(15)}${String(now.arpDrops).padStart(15)}${String(now.arpDrops).padStart(15)}${'0'.padStart(15)}` }]];
        else if (!m.cfg.snoop) out = ['show ip dhcp snooping', [{ text: 'Switch DHCP snooping is disabled' }]];
        else out = ['show ip dhcp snooping binding', [...logs, ...(logs.length ? [{ text: '' }] : []), { text: 'MacAddress          IpAddress        Lease(sec)  Type           VLAN  Interface' }, { text: '------------------  ---------------  ----------  -------------  ----  --------------------' }, ...now.table.map(b => ({ hot: fresh(b), text: `${b.mac.toUpperCase().padEnd(20)}${b.ip.padEnd(17)}${(b.who === 'A' ? '28800' : '21412').padEnd(12)}dhcp-snooping   10    GigabitEthernet${PORT[b.who].slice(2)}` })), { text: `Total number of bindings: ${now.table.length}` }]];
        fig.cli(Kit.cli(s.look, ...out));
        if (!playing) { const list = steps.map((y, k) => ({ y, k })).filter(o => o.y.pkt && o.k <= i).map(({ y, k }) => ({ key: String(k), text: label(y)[0], sub: `from ${y.from}${y.dropAt ? ', dropped' : ''}` })).reverse(); fig.packets(list, k => L2secPackets.build(steps[+k].pkt), JSON.stringify([s.event, s.level, s.mistake])); }
      };
      const start = at === 'act' ? steps.findIndex(x => x.kind === 'caught') : 0;
      player.load({ duration: T, stops: steps.map((x, i) => i * ST).concat(T), lanes, axis: steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, start * ST + (at === 'act' ? ST * 0.8 : 0));
    };
    const show = () => ['event', 'level', 'mistake'].forEach(k => { const e = $('set').querySelector(`input[name="l2sec-edge-${k}"][value="${s[k]}"]`); if (e) e.checked = true; });
    /* A mistake needs the feature it belongs to, so each choice moves the other when they don't fit. */
    fig.set((k, v) => { s[k] = k === 'level' ? +v : v; const [lo, hi] = NEEDS[s.mistake]; if (k === 'mistake') s.level = Math.max(lo, Math.min(hi, s.level)); else if (s.level < lo || s.level > hi) s.mistake = 'none'; show(); load(0); player.play(); });
    load('act');
  }
}
