/* One ping between VLANs under three designs */
{
  const M = Intervlan, fig = Kit.mount('ivr-ping', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2, s = { way: 'stick', start: 'empty', look: null };
    const pt = (x, y) => ({ x, y }), spots = {
      two: { hosts: [{ id: 'A', ...pt(0.1, 0.78) }, { id: 'B', ...pt(0.9, 0.78) }], nodes: { R1: { ...pt(0.5, 0.27), up: 1 }, S1: { ...pt(0.5, 0.78), sw: 1 } } },
      one: { hosts: [{ id: 'A', ...pt(0.1, 0.52) }, { id: 'B', ...pt(0.9, 0.52) }], nodes: { D1: { ...pt(0.5, 0.52), sw: 1 } } } };
    const zones = [{ id: 'v10', label: 'VLAN 10', x0: 0, x1: 0.5 }, { id: 'v20', label: 'VLAN 20', x0: 0.5, x1: 1 }];
    const links = { legs: [['A', 'S1'], ['S1', 'B'], ['S1@10', 'R1@10'], ['S1@20', 'R1@20']], stick: [['A', 'S1'], ['S1', 'B'], ['S1', 'R1']], svi: [['A', 'D1'], ['D1', 'B']] };
    /* One stage per design. Only the chosen one is shown. */
    const topos = Object.fromEntries(Object.keys(links).map(w => {
      const d = document.createElement('div'); $('stage').append(d);
      const t = new Kit.Topology(d, { ...spots[w === 'svi' ? 'one' : 'two'], zones, links: links[w].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
      /* Two cables between the same two devices: S1@10 is S1, moved a little to the left. */
      const pos = t.pos.bind(t); t.pos = id => { const [n, v] = id.split('@'), p = pos(n); return v ? { x: p.x + (v === '10' ? -17 : 17), y: p.y } : p; };
      return [w, { t, d }];
    }));
    const num = ip => ip.split('.').reduce((n, x) => n * 256 + +x, 0);
    const TITLE = { a: 'ARP for the gateway', there: 'The ping, frame by frame', back: 'The reply, frame by frame' }, dots = m => m.replace(/:/g, '').replace(/(.{4})(?=.)/g, '$1.');
    const load = at => {
      const m = M.ping(s.way, { learned: s.start === 'full' }), n = m.steps.length, T = n * ST, { t: topo } = topos[s.way];
      for (const w in topos) topos[w].d.hidden = w !== s.way;
      if (!topo.nodes[s.look]) s.look = m.gw;
      const end = (id, x) => (s.way === 'legs' && x.from && [x.from, x.to].includes('R1') ? id + '@' + x.frame.vlan : id);
      const at2 = x => { const a = end(x.from, x), b = end(x.to, x); return topo.links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id; };
      const lane = (label, test) => ({ label, segs: m.steps.flatMap((x, i) => (!x.end && test(x) ? [{ a: i * ST, b: (i + 1) * ST, kind: x.frame.arp ? 'wait' : 'path', text: x.tag ? 'tag ' + x.tag : x.frame.arp ? 'ARP' : 'TTL ' + x.frame.ttl }] : [])) });
      const touch = (a, b) => x => [x.from, x.to].includes(a) && [x.from, x.to].includes(b);
      const lanes = [lane(`A–${m.box}`, touch('A', m.box)), ...(s.way === 'stick' ? [lane('Trunk', touch('S1', 'R1'))] : s.way === 'legs' ? [10, 20].map(v => lane('Leg ' + v, x => touch('S1', 'R1')(x) && x.frame.vlan === v)) : []), lane(`${m.box}–B`, touch('B', m.box))];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST)), x = m.steps[i], q = (p - i * ST) / ST, f = x.frame, v = { links: {}, nodes: {}, moving: [], zones: x.end ? [] : ['v' + f.vlan] };
        const on = x.end ? null : at2(x);
        topo.links.forEach(l => { const leg = l.a.split('@')[1], trunk = l.id === 'S1-R1'; const name = leg || (trunk ? (on === l.id && !f.arp ? 'tag ' + x.tag : 'trunk 10, 20') : 'access'); v.links[l.id] = { cost: name, short: trunk ? name.replace('trunk ', '') : name, band: l.id === on && !f.arp }; });
        const routes = !x.end && x.from === m.gw && !f.arp;
        for (const id in topo.nodes) v.nodes[id] = { sel: id === s.look, tone: routes && id === m.gw ? 'done' : '', badge: routes && id === m.gw ? 'routes, TTL 63' : id === m.gw && m.gw === 'D1' ? 'layer 3 switch' : '' };
        if (!x.end && q < 0.92 && p < T) v.moving.push({ kind: f.arp ? 'slip' : 'dot', key: String(i), from: end(x.from, x), to: end(x.to, x), p: 0.14 + (q / 0.92) * 0.72, text: x.tag ? 'ARP, tag ' + x.tag : 'ARP', short: x.tag ? 'ARP ' + x.tag : 'ARP' });
        topo.update(v); fig.say(x.note, playing);
        const rows = m.steps.slice(0, i + 1).map((y, k) => ({ y, k })).filter(r => !r.y.end && r.y.frame.group === f.group), name = f.group === 'b' ? `${m.gw}’s ARP for B` : TITLE[f.group], isArp = !!f.arp;
        const trips = M.crossings(m.steps.slice(0, i + 1), m.gw);
        fig.table(`<h4>${name}</h4>` + Kit.table(['Link', 'Tag', 'From MAC', 'To MAC', ...(isArp ? [] : ['TTL'])], rows.map(({ y, k }) => ({ hot: k === i, cells: [`${y.from} to ${y.to}`, y.tag || 'none', y.frame.sn, y.frame.dn, ...(isArp ? [] : [y.frame.ttl])] }))) +
          `<p class="none">${s.way === 'svi' ? 'Trips to an outside router so far: 0.' : `Trips over ${s.way === 'stick' ? 'the trunk' : 'the router cables'} so far, not counting ARP: ${trips}.`}</p>`);
        const was = i ? m.steps[i - 1] : null, D = s.look, out = [];
        if (D === m.gw) out.push(Kit.cli(D, 'show ip arp', [{ text: 'Protocol  Address          Age (min)  Hardware Addr   Type   Interface' }, ...Object.values(x.arp).sort((a, b) => num(a.ip) - num(b.ip)).map(e => ({ hot: was && !was.arp[e.ip], text: `Internet  ${e.ip.padEnd(16)}${(e.own ? '-' : '0').padStart(9)}   ${dots(e.mac)}  ARPA   ${e.ifc}` }))]));
        if (D === m.box) out.push(Kit.cli(D, 'show mac address-table dynamic', [{ text: 'Vlan    Mac Address       Type        Ports' }, { text: '----    -----------       --------    -----' }, ...Object.values(x.mac).sort((a, b) => a.vlan - b.vlan || (a.mac < b.mac ? -1 : 1)).map(e => ({ hot: was && !was.mac[e.vlan + e.mac], text: `${String(e.vlan).padStart(4)}    ${dots(e.mac)}    DYNAMIC     ${e.port}` }))]));
        fig.cli(out.join('\n\n'));
        const long = { request: 'ARP request', reply: 'ARP reply', ping: 'Ping', pong: 'Ping reply' };
        if (!playing) fig.packets(m.steps.slice(0, i + 1).map((y, k) => ({ y, k })).filter(r => !r.y.end).map(({ y, k }) => ({ key: String(k), text: long[y.frame.kind], sub: `${y.from} to ${y.to}${y.tag ? ', tag ' + y.tag : ''}${y.frame.ttl ? ', TTL ' + y.frame.ttl : ''}` })).reverse(), k => IntervlanPackets.hop(m.steps[k]), s.way + s.start);
      };
      const open = at === 'open' ? m.steps.findIndex(x => x.from === m.gw && x.frame.kind === 'ping') * ST + ST * 0.22 : at;
      player.load({ duration: T, stops: m.steps.map((x, i) => i * ST).concat(T), lanes, axis: m.steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, open);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('open');
  }
}
