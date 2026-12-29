/* A packet's trip through a tunnel, hop by hop */
{
  const { FORM, SHORT, outer, parts, journey } = Ipsec, fig = Kit.mount('ipsec-trip', { read: true });
  if (fig) {
    const { $, player } = fig, s = { form: 'esp', send: 'tcp', path: '1400', mtu: 'fit', icmp: 'ok', look: 'R1' }, ST = 1.5;
    const links = [['A', 'R1'], ['R1', 'P1'], ['P1', 'P2'], ['P2', 'R2'], ['R2', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.24, y: 0.62 }, P1: { x: 0.42, y: 0.4, up: 1 }, P2: { x: 0.62, y: 0.4, up: 1 }, R2: { x: 0.79, y: 0.62 } }, hosts: [{ id: 'A', x: 0.06, y: 0.62 }, { id: 'B', x: 0.95, y: 0.62 }], links, zones: [{ id: 'net', x0: 0.33, x1: 0.71, label: 'Internet' }], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    /* A 1500-byte packet has 94 lines of bytes. */
    const pre = $('wire').querySelector('pre'); pre.style.maxHeight = '460px'; pre.style.overflowY = 'auto'; pre.tabIndex = 0; pre.setAttribute('aria-label', 'Bytes of the packet');
    const load = at => {
      const m = journey(s), n = m.ev.length, T = n * ST, plain = s.form === 'plain', sealed = s.form === 'esp' || s.form === 'greesp';
      const seg = (f, kind) => { const out = []; m.ev.forEach((e, i) => { const text = f(e, i); if (text === null) return; const k = kind(e), l = out[out.length - 1]; if (l && l.text === text && l.kind === k && Math.abs(l.b - i * ST) < 1e-6) l.b += ST; else out.push({ a: i * ST, b: (i + 1) * ST, kind: k, text }); }); return out; };
      const kind = e => (e.lost ? 'gap' : e.pkts?.[0].kind === 'icmp' ? 'work' : 'done');
      const lanes = [{ label: 'Packet', segs: seg(e => (e.done ? null : e.lost ? 'lost' : e.pkts[0].kind === 'icmp' ? 'ICMP' : (e.pkts.some(p => p.frag) ? 'pieces' : SHORT[e.pkts[0].form])), kind) },
        { label: 'Bytes', segs: seg(e => (e.done ? null : e.lost ? 'lost' : String(Math.max(...e.pkts.map(p => p.size)))), kind) }, { label: 'Limit', segs: plain ? [] : seg(e => String(e.tunnel), () => 'wait') }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], prev = m.ev[i - 1] || e, q = p >= T - 1e-6 ? 1 : Math.min(1, (p / ST - i) / 0.75), v = { links: {}, nodes: {}, moving: [], zones: [] };
        links.forEach(l => (v.links[l.id] = { band: m.works }));
        for (const x of ['R1', 'P1', 'P2', 'R2']) v.nodes[x] = { sel: s.look === x }; v.nodes.P1.badge = `next link ${s.path}`; if (!plain) Object.assign(v.nodes.R1, { badge: `limit ${e.tunnel}`, tone: 'done' }); if (!plain) Object.assign(v.nodes.R2, { badge: 'tunnel ends', tone: 'done' });
        if (e.from && e.pkts[0].kind === 'icmp') { v.moving.push({ kind: 'slip', key: `${i}.0`, from: e.from, to: e.to, p: 0.3 + 0.4 * q, text: 'ICMP, too big', short: 'Too big' }, { kind: 'dot', lost: true, from: e.from, to: e.from === 'R1' ? 'P1' : 'P2', p: e.from === 'R1' ? 0.32 : 0.24 }); }
        else if (e.from) e.pkts.forEach((x, k) => v.moving.push({ kind: 'dot', key: `${i}.${k}`, from: e.from, to: e.to, p: 0.24 + 0.52 * q - 0.13 * k * (e.pkts.length > 2 ? 0.7 : 1) }));
        if (e.lost) v.moving.push({ kind: 'dot', lost: true, from: e.lost, to: e.lost === 'R1' ? 'P1' : 'P2', p: e.lost === 'R1' ? 0.32 : 0.24 });
        topo.update(v); fig.say(e.note, playing);

        const w = e.n || m.N, all = parts(s.form, w), size = outer(s.form, w), over = !plain && size > +s.path, g = sealed ? 'hidden' : 'readable', ports = s.send === 'ping' ? 'none, it is a ping' : `40${s.send === 'udp' ? '000 → 5001' : '001 → 443'}`;
        fig.table('<h4>If nobody splits it</h4>' + Kit.table(['Part', 'Bytes'], [...all.map(x => ({ cells: x.map(String) })), { hot: over || (w !== (prev.n || m.N) && i > 0), cells: [over ? `Together, over ${s.path}` : 'Together', String(size)] }])
          + '<h4>What P1 can read</h4>' + Kit.table(['', FORM[s.form]], [{ cells: ['From, to', plain ? '10.1.1.10, 10.2.2.20' : '203.0.113.1, 198.51.100.2'] }, { cells: ['IP protocol', plain ? { ping: '1, ICMP', udp: '17, UDP', tcp: '6, TCP' }[s.send] : s.form === 'gre' ? '47, GRE' : '50, ESP'] }, ...(plain ? [] : [{ cells: ['A and B', sealed ? g : '10.1.1.10, 10.2.2.20'] }]), { cells: ['Ports', sealed ? g : ports] }, { cells: ['Data', g] }]));

        const L = s.look, line = (text, hot) => ({ text, hot }); let out;
        const seen = e.hits, before = prev.hits;
        if (L === 'P1' || L === 'P2') { const h = seen;
          out = L === 'P2' ? ['show ip interface GigabitEthernet0/0 | include MTU', [line(`  MTU is ${s.path} bytes`)]]
            : ['show access-lists COUNT', [line('Extended IP access list COUNT'), ...[['gre', '10 permit gre any any'], ['esp', '20 permit esp any any'], ['ip', '30 permit ip any any']].map(([k, t]) => line(`    ${t}${h[k] ? ` (${h[k]} match${h[k] > 1 ? 'es' : ''})` : ''}`, h[k] !== before[k]))]]; }
        else if (L === 'R2') out = ['show ip traffic | include reassembled', [line(`  Frags: ${e.frags.R2 ? e.frags.R2 / 2 : 0} reassembled, 0 timeouts, 0 couldn't reassemble`, e.frags.R2 !== prev.frags.R2 || (i === n - 1 && e.frags.R2 > 0))]];
        else if (plain) out = ['show ip cef 10.2.2.20', [line('0.0.0.0/0'), line('  nexthop 203.0.113.2 GigabitEthernet0/1')]];
        else out = ['show ip interface Tunnel0 | include MTU', [line(`  MTU is ${s.mtu === 'fit' ? m.ev[0].tunnel : s.mtu} bytes`)]];
        fig.cli(Kit.cli(L, ...out) + (L === 'R1' && sealed ? '\n\n' + Kit.cli('R1', 'show crypto ipsec sa | include mtu', [{ hot: e.known !== prev.known, text: `     plaintext mtu ${Ipsec.fit(s.form, e.known) + (s.form === 'greesp' ? 4 : 0)}, path mtu ${e.known}, ip mtu ${e.known}, ip mtu idb GigabitEthernet0/1` }]) : ''));

        if (!playing) {
          const list = []; m.ev.slice(0, i + 1).forEach((x, j) => (x.pkts || []).forEach((k, z) => {
            const what = k.kind === 'icmp' ? 'ICMP, too big' : `${SHORT[k.form]}${k.frag ? `, piece ${k.frag}` : ''}`, sub = `${x.from} to ${x.to}, ${k.size} bytes`;
            if ((k.form === 'esp' || k.form === 'greesp') && !k.frag) list.unshift({ key: `${j}.${z}o`, text: 'ESP, opened', sub: `as R1 and R2 see it` });
            list.unshift({ key: `${j}.${z}`, text: what, sub }); }));
          fig.packets(list, key => { const open = key.endsWith('o'), [j, z] = key.replace('o', '').split('.').map(Number), x = m.ev[j], k = x.pkts[z]; return IpsecPackets.onLink(k.make(open), x.from, x.to, k.kind === 'icmp' ? 'Next-hop MTU' : k.frag ? 'Flags and fragment offset' : open ? 'Next header' : 'Total length'); }, JSON.stringify([s.form, s.send, s.path, s.mtu, s.icmp]), list.length ? `${Math.max(...list.map(x => parseInt(x.key)))}.0` : undefined);
        }
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(ST * 4.6);
  }
}
