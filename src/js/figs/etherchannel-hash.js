/* Which member does each flow use? */
{
  const { SETS, INPUTS, spreadFlows, CAP } = Lag, { Topology } = Kit, fig = Kit.mount('lag-hash', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, ST = 1.6, M = [1, 2, 3, 4], s = { set: 'router', by: 'mac', cut: [] }, KEY = { mac: 'src-mac', ip: 'src-dst-ip', port: 'src-dst-mixed-ip-port' };
    const y = { 1: 0.1, 2: 0.35, 3: 0.6, 4: 0.85 }, toggle = m => { s.cut = s.cut.includes(m) ? s.cut.filter(x => x !== m) : [...s.cut, m]; load('end'); };
    const topo = new Topology($('stage'), { nodes: { S1: { x: 0.13, y: 0.475, sw: 1 }, S2: { x: 0.87, y: 0.475, sw: 1 }, ...Object.fromEntries(M.map(m => [m, { x: 0.5, y: y[m], sw: 1 }])) }, links: M.flatMap(m => [{ id: 'S1-' + m, a: 'S1', b: String(m) }, { id: m + '-S2', a: String(m), b: 'S2' }]),
      linkVerb: 'Cut', onNode: n => { if (n[0] !== 'S') toggle(+n); }, onLink: id => toggle(+id.replace('S1-', '')[0]), onPacket: fig.choose });
    const gb = x => (x >= 1000 ? (x / 1000).toFixed(1).replace('.0', '') + ' Gb/s' : Math.round(x) + ' Mb/s'), list = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);
    const load = at => {
      const up = M.filter(m => !s.cut.includes(m)), r = spreadFlows(s.set, s.by, up), full = spreadFlows(s.set, s.by, M), n = r.flows.length, T = (n + 1) * ST, moved = r.flows.filter((f, i) => up.length && f.member !== full.flows[i].member);
      const busy = up.filter(m => r.load[m].flows.length), over = up.filter(m => r.load[m].want > CAP);
      const end = !up.length ? 'Every member is cut, so the bundle is down and no flow gets through.'
        : (s.cut.length ? `With member${s.cut.length > 1 ? 's' : ''} ${list([...s.cut].sort())} cut, ${moved.length ? `${moved.length} of ${n} flow${n > 1 ? 's' : ''} ${moved.length > 1 ? 'have' : 'has'} moved. ${moved.some(f => up.includes(full.flows[f.n - 1].member)) ? `${n === 1 ? 'It was on a healthy member, but' : 'Some were on healthy members, but'} this simple hash deals the buckets out again. ` : ''}` : 'no flow has to move. '}` : '')
        + (n === 1 ? `One flow uses one member. It wants ${gb(r.want)} and gets ${gb(r.got)}, whatever the bundle’s total is.`
          : busy.length === 1 && up.length > 1 ? `All ${n} flows share member ${busy[0]} and the rest of the bundle is idle. They want ${gb(r.want)} and get ${gb(r.got)}. ${s.set === 'few' ? 'These three addresses happen to give the same three low bits.' : s.by === 'mac' ? `Every frame has the ${s.set === 'router' ? 'router' : 'client'}’s source MAC address, so the hash always gets the same input.` : 'Every flow has the same two IP addresses, so the hash always gets the same input.'}`
          : over.length ? `Member${over.length > 1 ? 's' : ''} ${list(over)} ${over.length > 1 ? 'are' : 'is'} full. The flows want ${gb(r.want)} together and get ${gb(r.got)}.` : `The flows use ${busy.length === up.length ? (up.length > 1 ? `all ${up.length} members` : 'the only member left') : `${busy.length} of ${up.length} members`} and get the ${gb(r.want)} they want.`);
      const lanes = M.map(m => ({ label: 'Mbr ' + m, segs: s.cut.includes(m) ? [{ a: 0, b: T, kind: 'gap', text: 'down' }] : [...r.flows.flatMap((f, i) => (f.member === m ? [{ a: i * ST, b: (i + 1) * ST, kind: 'path', text: 'f' + f.n }] : [])), ...(r.load[m].got ? [{ a: n * ST, b: T, kind: r.load[m].want > CAP ? 'work' : 'done', text: r.load[m].want > CAP ? 'full' : 'ok' }] : [])] }));
      const draw = (p, playing) => {
        const i = Math.min(n, Math.floor(p / ST)), q = p >= T ? 1 : (p - i * ST) / ST, f = r.flows[i], v = { links: {}, nodes: { S1: {}, S2: {} }, moving: [] };
        const seen = r.flows.slice(0, i + 1);
        M.forEach(m => { const c = s.cut.includes(m), mine = seen.filter(x => x.member === m), want = mine.reduce((a, x) => a + x.want, 0), hl = f ? f.member === m : !!mine.length;
          v.links['S1-' + m] = { cut: c, band: hl, cost: want ? gb(Math.min(CAP, want)) : '', short: want ? (Math.min(CAP, want) / 1000).toFixed(1) + 'G' : '' }; v.links[m + '-S2'] = { cut: c, band: hl };
          v.nodes[m] = { badge: c ? 'cut' : want > CAP ? 'full' : mine.length ? `${mine.length} flow${mine.length > 1 ? 's' : ''}` : 'idle', tone: want > CAP ? 'told' : mine.length ? 'done' : '' }; });
        if (q < 0.94) (f ? [f] : r.flows).forEach(x => { if (!x.member) return; const d = f ? 0 : x.n * 0.035, e = (q / 0.94) * 2 - d; if (e < 0) return; const one = e < 1; v.moving.push({ kind: 'dot', key: 'f' + x.n, from: one ? 'S1' : String(x.member), to: one ? String(x.member) : 'S2', p: one ? 0.12 + e * 0.75 : 0.12 + (e - 1) * 0.75 }); });
        topo.update(v);
        fig.say(f ? `Flow ${f.n}, ${f.src}:${f.sport} to ${f.dst}:${f.dport}. XOR over the ${s.by === 'mac' ? 'source MAC address' : s.by === 'ip' ? 'two IP addresses' : 'two IP addresses and both ports'} gives 0x${f.x.toString(16).padStart(2, '0')}. The low three bits make bucket ${f.bucket}, and ${f.member ? `bucket ${f.bucket} belongs to member ${f.member}` : 'no member is left to take it'}.` : end, playing);
        fig.table(Kit.table(['Flow', 'Source', 'Bucket', 'Member', 'Gets'], r.flows.map((x, k) => { const done = k <= i; return { hot: f ? x === f : moved.includes(x), cells: [x.n, x.src.replace('10.0.', '…') + ':' + x.sport, done ? x.bucket : '', done ? x.member || 'none' : '', f ? '' : gb(x.got || 0)] }; })));
        const how = { mac: Array(3).fill('Source MAC address'), ip: ['Source XOR Destination MAC address', 'Source XOR Destination IP address', 'Source XOR Destination IP address'], port: ['Source XOR Destination MAC address', ...Array(2).fill('Source XOR Destination IP address and TCP/UDP (layer-4) port number')] }[s.by];
        fig.cli(Kit.cli('S1', 'show etherchannel load-balance', [{ text: 'EtherChannel Load-Balancing Configuration:' }, { text: '        ' + KEY[s.by] }, { text: '' }, { text: 'EtherChannel Load-Balancing Addresses Used Per-Protocol:' }, ...['Non-IP', '  IPv4', '  IPv6'].map((k, j) => ({ text: `${k}: ${how[j]}` }))]) + '\n\n' +
          Kit.cli('S1', 'show interfaces | include ^Gig|output rate', M.flatMap(m => { const c = s.cut.includes(m), b = f ? 0 : r.load[m].got * 1e6; return [{ text: `GigabitEthernet1/0/${m} is ${c ? 'down, line protocol is down (notconnect)' : 'up, line protocol is up (connected)'}` }, { hot: b >= CAP * 1e6, text: `  30 second output rate ${b} bits/sec, ${Math.round(b / 12000)} packets/sec` }]; })));
        if (!playing) fig.packets(r.flows.slice(0, i + 1).map(x => ({ key: 'f' + x.n, text: 'Flow ' + x.n, sub: x.member ? 'on member ' + x.member : 'dropped' })).reverse(), k => LagPackets.hashed(r.flows[k.slice(1) - 1], s.by), s.set + s.by, f ? 'f' + f.n : undefined);
      };
      player.load({ duration: T, stops: [...r.flows, 0].map((x, i) => i * ST).concat(T), lanes, axis: [...r.flows.map((x, i) => ({ t: i * ST, text: 'f' + x.n })), { t: n * ST, text: 'all' }], draw }, at === 'end' ? n * ST + 1.25 : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
