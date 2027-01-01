/* DORA through a relay, as a ladder */
{
  const { ZERO, IP, dora, word } = Dhcp, fig = Kit.mount('dhcp-dora', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'none', reply: 'unicast', o82: 'on' }, ST = 1.5, ladder = new Kit.Ladder($('stage'), ['PC', 'R1', 'S1'], fig.choose, ['PC', 'Printer', 'S1', 'S2']);
    const KIND = { Bound: 'done', 'Self-assigned': 'gap' };
    /* With two servers, a label crosses S1’s line. Give every label a border in the background color. Resizing calls update as well. */
    const plain = ladder.update; ladder.update = (...a) => { plain.apply(ladder, a); for (const e of $('stage').querySelectorAll('.say')) e.style.cssText = 'paint-order:stroke;stroke:var(--wash);stroke-width:5px'; };
    /* A state is written under its message. Hold it back while the next message would run through it. */
    const marks = ev => { let shown = null; return ev.map((e, i) => { const nx = ev[i + 1], busy = e.from && nx && (nx.from === 'PC' || nx.to === 'PC') && nx.from !== 'Printer' && nx.to !== 'Printer'; if (!busy) shown = e.state.PC.replace('Init-reboot', 'Reboot'); return { ...e, state: { PC: shown ?? '' } }; }); };
    const load = at => {
      const m = dora(s), n = m.ev.length, T = n * ST + 0.9, view = [...marks(m.ev), {}]; ladder.ids = m.ids;
      const got = id => m.ev.flatMap((e, i) => (e.to === id && !e.drop ? [(i + 0.6) * ST] : []));
      const segs = (get, kind) => { const out = []; m.ev.forEach((e, i) => { const a = i ? (i + 0.6) * ST : 0, text = get(e), l = out[out.length - 1]; if (l && l.text === text) return; if (l) l.b = a; out.push({ a, b: T, kind: kind(text), text }); }); return out.filter(x => x.text); };
      const pool = id => e => { const h = e.srv[id].held; return h ? `.${h.ip.split('.')[3]} ${h.state}` : ''; };
      const lanes = [{ label: 'PC', segs: segs(e => e.state.PC, x => KIND[x] || 'wait'), ticks: got('PC') }, { label: 'R1', segs: [], ticks: got('R1') }, ...Object.keys(m.S).map(id => ({ label: id, segs: segs(pool(id), x => (/leased/.test(x) ? 'done' : 'wait')), ticks: got(id) }))];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], c = pos - i >= 0.6 || p >= T || !i ? e : m.ev[i - 1], was = i ? m.ev[i - 1] : e, hot = f => c === e && f(e) !== f(was);
        const list = m.ev.map((x, k) => ({ key: String(k), x })).filter((o, k) => o.x.pkt && k <= pos).map(o => ({ key: o.key, text: o.x.label, sub: `${o.x.from} to ${o.x.pkt.arp?.op === 1 || o.x.pkt.dst === Dhcp.ALL ? 'everyone' : o.x.to}${o.x.drop ? ', dropped' : ''}` })).reverse();
        let key; if (!playing) key = fig.packets(list, k => DhcpPackets.build(m.ev[k].pkt), JSON.stringify(s), list[0]?.key);
        ladder.update(view, pos, key); fig.say(e.note, playing);
        const addr = x => (x.pc.ip === ZERO ? 'none' : x.pc.ip), rows = [{ hot: hot(x => x.pc.state), cells: ['PC’s state', c.pc.state] }, { hot: hot(addr), cells: ['PC’s address', addr(c)] }, { cells: ['PC’s gateway', c.pc.gw] }, { hot: hot(x => x.giaddr), cells: ['Relay address (giaddr)', c.giaddr || 'not used yet'] }];
        const srv = Object.keys(m.S).map(id => { const h = c.srv[id].held, sc = m.S[id].scopes[0]; return { hot: hot(x => JSON.stringify(x.srv[id].held) + x.srv[id].bad), cells: [id, `10.0.10.${sc.first} to .${sc.last}`, h ? `${h.ip} ${h.state}` : sc.full ? 'all leased' : c.srv[id].bad.length ? `${c.srv[id].bad[0]} in conflict` : 'nothing held'] }; });
        fig.table(Kit.table(['', 'Now'], rows) + '<h4>Scope for 10.0.10.0/24</h4>' + Kit.table(['Server', 'Range', 'For PC'], srv) + `<p class="none">${c.t < 0.5 ? 'Less than a second' : `About ${Math.round(c.t)} second${Math.round(c.t) === 1 ? '' : 's'}`} after PC began.</p>`);

        const f = s.fault, one = (dev, cmd, lines) => Kit.cli(dev, cmd, lines.map(x => (typeof x === 'string' ? { text: x } : x)));
        const relay = one('R1', 'show running-config interface GigabitEthernet0/0', ['interface GigabitEthernet0/0', ...(f === 'giaddr' ? [' ip address 10.0.10.1 255.255.255.0 secondary', { hot: true, text: ' ip address 10.0.11.1 255.255.255.0' }] : [' ip address 10.0.10.1 255.255.255.0']), ...m.r.helpers.map(h => ({ hot: f === 'helper', text: ` ip helper-address ${h}` })), ...(f === 'norelay' ? [{ hot: true, text: 'end' }] : ['end'])]);
        const acl = f !== 'acl' ? [] : [one('R1', 'show ip access-lists FROM-SERVERS', ['Extended IP access list FROM-SERVERS', '    10 permit tcp any any established', '    20 permit udp any eq domain any', '    30 permit udp any any eq bootpc', { hot: true, text: `    40 deny ip any any${c.srv.S1.sent.Offer ? ` (${c.srv.S1.sent.Offer} match${c.srv.S1.sent.Offer > 1 ? 'es' : ''})` : ''}` }])];
        const stat = id => { const x = c.srv[id], y = was.srv[id], line = (name, a, b) => ({ hot: c === e && (a || 0) !== (b || 0), text: name.padEnd(21) + (a || 0) }); const M = (k, d) => line('DHCP' + word(k).toUpperCase(), x[d][k], y[d][k]);
          return one(id, 'show ip dhcp server statistics | begin Message', ['Message              Received', 'BOOTREQUEST          0', M('Discover', 'got'), M('Request', 'got'), M('Decline', 'got'), 'DHCPRELEASE          0', 'DHCPINFORM           0', '', 'Message              Sent', 'BOOTREPLY            0', M('Offer', 'sent'), M('Ack', 'sent'), M('Nak', 'sent')]); };
        const more = f === 'dup' && c.srv.S1.bad.length ? [one('S1', 'show ip dhcp conflict', ['IP address        Detection method   Detection time          VRF', { hot: true, text: `${c.srv.S1.bad[0].padEnd(18)}Gratuitous ARP     Mar 02 2026 08:00 AM` }])] : f === 'full' ? [one('S1', 'show ip dhcp pool VLAN10 | include addresses', [' Total addresses                : 254', { hot: true, text: ' Leased addresses               : 100' }])] : f === 'gw' ? [one('S1', 'show running-config | section pool VLAN10', ['ip dhcp pool VLAN10', ' network 10.0.10.0 255.255.255.0', { hot: true, text: ' default-router 10.0.10.254' }, ' dns-server 10.0.99.53', ' domain-name example.com', ' lease 0 8'])] : [];
        fig.cli([relay, ...acl, ...Object.keys(m.S).map(stat), ...more].join('\n\n'));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(2 * ST + 1.2);
  }
}
