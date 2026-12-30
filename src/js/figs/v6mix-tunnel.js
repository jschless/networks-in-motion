/* IPv6 through an IPv4-only network, hop by hop */
{
  const M = V6mix, fig = Kit.mount('v6mix-tunnel', { read: true });
  if (fig) {
    const { $, player } = fig, s = { form: '6in4', send: 'tcp', fault: 'ptb', fix: 'none', look: 'R2' }, ST = 1.6;
    const HOPS = ['A', 'R1', 'P', 'R2', 'FW', 'S'], links = HOPS.slice(1).map((b, i) => ({ id: `${HOPS[i]}-${b}`, a: HOPS[i], b }));
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.21, y: 0.72 }, P: { x: 0.38, y: 0.38, up: 1 }, R2: { x: 0.57, y: 0.72 }, FW: { x: 0.77, y: 0.38, sw: 1, up: 1 } }, hosts: [{ id: 'A', x: 0.05, y: 0.72 }, { id: 'S', x: 0.95, y: 0.72 }], links, zones: [{ id: 'v4', x0: 0.27, x1: 0.49, label: 'IPv4 only' }], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const pre = $('wire').querySelector('pre'); pre.style.maxHeight = '460px'; pre.style.overflowY = 'auto'; pre.tabIndex = 0; pre.setAttribute('aria-label', 'Bytes of the packet');
    const KIND = { echo: 'Ping', syn: 'SYN', synack: 'SYN-ACK', get: 'Request', ask: 'Request', data: 'Data', dgram: 'Datagram', ptb: 'Packet Too Big', frag: 'Piece' };
    const load = at => {
      const m = M.trip(s), n = m.ev.length, T = n * ST, L = m.limit, extra = M.ADD[s.form], cross = e => e.route && e.route.includes('P');
      const seg = (f, kind) => { const out = []; m.ev.forEach((e, i) => { const text = f(e); if (text === null) return; const k = kind(e), l = out[out.length - 1]; if (l && l.text === text && l.kind === k && Math.abs(l.b - i * ST) < 1e-6) l.b += ST; else out.push({ a: i * ST, b: (i + 1) * ST, kind: k, text }); }); return out; };
      const kind = e => (e.lost && e.pk[0].kind !== 'ptb' ? 'gap' : e.pk[0].kind === 'ptb' ? 'work' : e.drop ? 'gap' : 'done');
      const lanes = [{ label: 'Packet', segs: seg(e => (e.pk ? KIND[e.pk[0].kind] : null), kind) }, { label: 'IPv6', segs: seg(e => (e.pk ? String(Math.max(...e.pk.map(x => x.size))) : null), kind) }, { label: 'Tunnel', segs: seg(e => (cross(e) ? String(Math.max(...e.pk.map(x => x.size)) + extra) : null), kind) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], prev = m.ev[i - 1] || e, q = p >= T - 1e-6 ? 1 : Math.min(1, (p / ST - i) / 0.8), v = { links: {}, nodes: {}, moving: [], zones: [] };
        links.forEach(l => (v.links[l.id] = { band: m.ok })); Object.assign(v.links['R1-P'], { cost: '1500', short: '' });
        v.nodes = { R1: { badge: 'tunnel', tone: 'done', sel: s.look === 'R1' }, P: { badge: s.fault === 'outer' ? 'filters' : 'routes IPv4', sel: s.look === 'P' }, R2: { badge: `takes ${L}`, tone: 'done', sel: s.look === 'R2' }, FW: { badge: s.fault === 'ptb' ? 'ping only' : 'errors ok', sel: s.look === 'FW' } };
        if (e.route) {
          const r = e.route, k = r.length - 1, ptb = e.pk[0].kind === 'ptb';
          e.pk.forEach((x, z) => { const far = Math.max(0, Math.min(k, q * k) - z * 0.35), h = Math.min(k - 1, Math.floor(far)), f = far - h; const key = `${i}.${h}.${z}`;
            const [a, b] = [r[h], r[h + 1]], pp = 0.26 + 0.48 * f;
            if (ptb) v.moving.push({ kind: 'slip', key, from: a, to: b, p: 0.5, text: 'Too big' }); else v.moving.push({ kind: 'dot', key, from: a, to: b, p: pp }); });
          if (e.drop && (ptb || q >= 1)) v.moving.push({ kind: 'dot', lost: true, from: 'R2', to: 'P', p: 0.27 });
          if (e.lost && q >= 1) { const b = r[k], next = b === 'P' ? 'R2' : 'S'; v.moving.push({ kind: 'dot', lost: true, from: b, to: next, p: b === 'P' ? 0.28 : 0.36 }); }
        } else v.moving.push({ kind: 'dot', lost: true, from: 'P', to: 'R2', p: 0.28 });
        topo.update(v); fig.say(e.note, playing);
        const last = m.ev.slice(0, i + 1).reverse().find(x => x.pk && x.pk[0].kind !== 'ptb').pk[0], over = last.size > L;
        const mss = s.send === 'tcp' && m.ev.slice(0, i + 1).some(x => x.pk && x.pk[0].kind === 'synack') ? s.fix === 'mss' ? L - 60 : 1440 : null;
        fig.table(`<h4>${KIND[last.kind]}, as it would be in the tunnel</h4>` + Kit.table(['Part', 'Bytes'], [...M.parts(s.form, last.size).map(x => ({ cells: x.map(String) })), { hot: over, cells: [over ? 'Together, over 1500' : 'Together', String(last.size + extra)] }])
          + '<h4>What the ends know</h4>' + Kit.table(['', 'Bytes'], [{ cells: ['S’s path MTU for A', String(e.pmtu)], hot: e.pmtu !== prev.pmtu }, ...(s.send === 'tcp' ? [{ cells: ['Largest segment S may send', mss ? String(mss) : 'not known yet'], hot: false }] : [])]));
        const h = e.hits, b4 = prev.hits, K = s.look, line = (text, hot) => ({ text, hot }), num = x => (x ? ` (${x} match${x > 1 ? 'es' : ''})` : ''); let out;
        if (K === 'R1' || K === 'R2') out = [`show interfaces Tunnel0`, [line('Tunnel0 is up, line protocol is up'), line(`  Tunnel source ${M.V4[K]}${s.form === '6to4' ? '' : `, destination ${M.V4[K === 'R1' ? 'R2' : 'R1']}`}`), line(`  Tunnel protocol/transport ${{ '6in4': 'IPv6/IP', gre: 'GRE/IP', '6to4': 'IPv6 6to4' }[s.form]}`), line(`  Tunnel transport MTU ${L} bytes`, !!e.drop)]];
        else if (K === 'P') out = ['show ip access-lists TRANSIT', [line('Extended IP access list TRANSIT'), ...(s.fault === 'outer' ? ['10 permit tcp any any', '20 permit udp any any', '30 permit icmp any any'].map(x => line(`    ${x}`)).concat(line(`    40 deny ip any any${num(h.Pdeny)}`, h.Pdeny !== b4.Pdeny)) : [line(`    10 permit ${s.form === 'gre' ? 'gre' : '41'} any any${num(h.P)}`, h.P !== b4.P), line('    20 permit ip any any')])]];
        else { const bad = s.fault === 'ptb'; out = ['show ipv6 access-list TO-SERVERS', [line('IPv6 access list TO-SERVERS'), line('    permit icmp any any nd-ns sequence 10'), line('    permit icmp any any nd-na sequence 20'), line(`    permit icmp any any echo-request${num(h.ping)} sequence 30`, h.ping !== b4.ping), ...(bad ? [line(`    deny icmp any any${num(h.icmp)} sequence 40`, h.icmp !== b4.icmp)] : []), line(`    permit ipv6 any any${num(h.rest)} sequence ${bad ? 50 : 40}`, h.rest !== b4.rest)]]; }
        fig.cli(Kit.cli(K, ...out));
        if (!playing) {
          const list = []; m.ev.slice(0, i + 1).forEach((x, j) => (x.route || []).slice(1).forEach((to, a) => x.pk.forEach((k, z) => { const from = x.route[a], tun = [from, to].includes('P'); if (j < i || a <= Math.min(x.route.length - 2, Math.floor(q * (x.route.length - 1) + 1e-6))) list.unshift({ key: `${j}.${a}.${z}`, text: KIND[k.kind], sub: `${from} to ${to}, ${k.size + (tun ? extra : 0)} bytes` }); })));
          fig.packets(list, key => { const [j, a, z] = key.split('.').map(Number), x = m.ev[j]; return V6mixPackets.leg(m, x.pk[z], x.route[a], x.route[a + 1]); }, JSON.stringify([s.form, s.send, s.fault, s.fix]));
        }
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'big' ? (m.ev.findIndex(e => e.pk && e.pk[0].kind === 'ptb') + 0.7) * ST : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load('big');
  }
}
