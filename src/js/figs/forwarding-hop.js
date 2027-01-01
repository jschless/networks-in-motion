/* One ping across two routers */
{
  const F = Forwarding, { Topology } = Kit, fig = Kit.mount('fwd-hop', { read: true });
  if (fig) {
    /* Hosts have caches too, so here they can be clicked like any other device. */
    class Hosts extends Topology {
      build() {
        super.build();
        this.H = {};
        this.svg.querySelectorAll('.host').forEach((g, i) => {
          const id = this.hosts[i].id;
          Object.entries({ class: 'host node', role: 'button', tabindex: 0, 'aria-label': 'Look inside ' + id }).forEach(([k, v]) => g.setAttribute(k, v));
          g.insertAdjacentHTML('afterbegin', '<rect class="halo" x="-18" y="-18" width="36" height="36" rx="4" style="fill:none"/>');
          g.insertAdjacentHTML('beforeend', `<text class="badge" y="${this.hosts[i].up ? -24 : 32}" style="fill:var(--ink)"></text>`);
          g.addEventListener('click', () => this.onNode(id));
          g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.onNode(id); } });
          this.H[id] = g;
        });
      }
      update(v) {
        super.update(v);
        for (const id in this.H) { const n = v.nodes[id] || {}; this.H[id].setAttribute('class', 'host node' + (n.sel ? ' sel' : '')); this.H[id].querySelector('.badge').textContent = n.badge || ''; }
      }
    }
    const { $, player } = fig, ST = 2, s = { cache: 'empty', fault: 'none', look: 'R1' }, long = { G: 'GigabitEthernet' };
    const y = 0.4, topo = new Hosts($('stage'), { nodes: { S1: { x: 0.12, y, sw: 1, up: 1 }, R1: { x: 0.35, y }, R2: { x: 0.65, y }, S2: { x: 0.88, y, sw: 1, up: 1 } }, hosts: [{ id: 'A', x: 0.12, y: 0.82 }, { id: 'B', x: 0.88, y: 0.82 }],
      links: [['A', 'S1'], ['S1', 'R1'], ['R1', 'R2'], ['R2', 'S2'], ['S2', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b })),
      zones: [{ id: 'L', x0: 0, x1: 0.35, label: '10.0.1.0/24' }, { id: 'W', x0: 0.35, x1: 0.65, label: '10.0.12.0/24' }, { id: 'Q', x0: 0.65, x1: 1, label: '10.0.2.0/24' }],
      onNode: d => { s.look = d; player.show(); }, onPacket: fig.choose });
    const dots = m => m.replace(/:/g, '').replace(/(.{4})(?=.)/g, '$1.'), full = p => p.replace('Gi', long.G), isEcho = f => f && (f.kind === 'ping' || f.kind === 'pong');
    const title = f => ({ request: 'ARP request', reply: 'ARP reply', ping: 'Ping ' + f.seq, pong: 'Reply ' + f.seq, unreach: 'ICMP unreachable' }[f.kind]);
    const row = (d, ip) => (d[0] === 'R' ? (ip.startsWith(d === 'R1' ? '10.0.1.' : '10.0.2.') ? F.PORT[d][d === 'R1' ? 'L' : 'Q'] : F.PORT[d].W) : 'eth0');
    /* Output of the chosen device. */
    const cli = (d, x, was, t) => {
      if (d[0] === 'S') return Kit.cli(d, 'show mac address-table dynamic', [{ text: 'Vlan    Mac Address       Type        Ports' }, { text: '----    -----------       --------    -----' }, ...Object.entries(x.mac[d]).map(([m, e]) => ({ hot: !was.mac[d][m], text: `   1    ${dots(m)}    DYNAMIC     ${e.port}` }))]);
      const arp = Object.entries(x.arp[d]), hot = ip => was.arp[d][ip] !== x.arp[d][ip];
      if (d[0] !== 'R') {
        const [on, gw] = F.routes(d, s.fault), ip = F.IP[d], shell = (c, l) => Kit.cli(d, c, l).replace('#</b>', '$</b>');
        const p = d === 'A' ? shell(`ping -c ${t.total} ${F.IP.B}`, [{ text: `PING ${F.IP.B} (${F.IP.B}) 56(84) bytes of data.` }, ...x.out.map((l, i) => ({ text: l, hot: i >= was.out.length }))]) + '\n\n' : '';
        return p + shell('ip route', [{ text: `default via ${gw.via} dev eth0`, hot: d === 'A' && s.fault === 'gateway' }, { text: `${on.prefix}/${on.len} dev eth0 proto kernel scope link src ${ip}`, hot: on.len === 16 }]) + '\n\n'
          + shell('arp -n', arp.length ? [{ text: 'Address                  HWtype  HWaddress           Flags Mask            Iface' }, ...arp.map(([a, m]) => ({ hot: hot(a), text: m ? `${a.padEnd(25)}ether   ${m}   C                     eth0` : `${a.padEnd(25)}        (incomplete)                              eth0` }))] : []);
      }
      const own = Object.entries(F.IP[d]).map(([g, ip]) => ({ ip, m: F.MAC[d][g], age: '-', p: F.PORT[d][g] })), rows = [...own, ...arp.map(([ip, m]) => ({ ip, m, age: '0', p: row(d, ip), hot: hot(ip) }))].sort((a, b) => F.num(a.ip) - F.num(b.ip));
      const rt = F.routes(d, s.fault), n = rt.length + own.length, pt = g => full(F.PORT[d][g]);
      const lines = rt.flatMap(r => { const l = r.via ? [`S        ${r.prefix}/${r.len} [1/0] via ${r.via}`] : [`C        ${r.prefix}/${r.len} is directly connected, ${pt(r.seg)}`, `L        ${F.IP[d][r.seg]}/32 is directly connected, ${pt(r.seg)}`]; return l.map(text => ({ text })); });
      return Kit.cli(d, 'show ip arp', [{ text: 'Protocol  Address          Age (min)  Hardware Addr   Type   Interface' }, ...rows.map(r => ({ hot: r.hot, text: `Internet  ${r.ip.padEnd(17)}${r.age.padStart(8)}   ${r.m ? `${dots(r.m)}  ARPA   ${full(r.p)}` : 'Incomplete      ARPA'}` }))])
        + '\n\n' + Kit.cli(d, 'show ip route | begin Gateway', [{ text: 'Gateway of last resort is not set' }, { text: '' }, { text: `      10.0.0.0/8 is variably subnetted, ${n} subnets, 2 masks` }, ...lines]);
    };
    const load = at => {
      const t = F.trip(s), n = t.steps.length, T = n * ST, KIND = { held: ['wait', 'waits'], moving: ['path', 'moving'], lost: ['gap', 'lost'], dead: ['gap', 'failed'], ok: ['done', 'answered'] };
      const run = (label, f) => { const segs = []; t.steps.forEach((x, i) => { const k = f(x); if (!k) return; const l = segs[segs.length - 1]; if (l && l.text === k[1] && l.b === i * ST) l.b += ST; else segs.push({ a: i * ST, b: (i + 1) * ST, kind: k[0], text: k[1] }); }); return { label, segs }; };
      const lanes = [run('ARP', x => ['request', 'reply'].includes(x.frame?.kind) && ['work', 'ARP']), ...Array.from({ length: t.total }, (_, i) => run('Ping ' + (i + 1), x => KIND[x.ping[i + 1]]))];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST)), x = t.steps[i], was = t.steps[Math.max(0, i - 1)], f = x.frame, q = (p - i * ST) / ST, v = { links: {}, nodes: {}, moving: [], zones: f?.kind === 'request' ? [f.seg] : [] };
        F.DEVICES.forEach(d => (v.nodes[d] = { sel: d === s.look, badge: x.act[d] || '', tone: !x.act[d] ? '' : /TTL/.test(x.act[d]) ? 'done' : 'told' }));
        if (f) {
          const hops = f.path.length - 1, u = Math.min(0.999, 0.06 + q * 0.94) * hops, h = Math.floor(u), from = f.path[h], to = f.path[h + 1];
          if (isEcho(f)) for (let k = 0; k < hops; k++) for (const id of [f.path[k] + '-' + f.path[k + 1], f.path[k + 1] + '-' + f.path[k]]) v.links[id] = { band: true };
          v.moving.push({ kind: isEcho(f) ? 'dot' : 'slip', key: String(i), from, to, p: 0.22 + (u - h) * 0.56, text: f.kind === 'unreach' ? 'Unreachable' : 'ARP', short: f.kind === 'unreach' ? 'ICMP' : 'ARP' });
        }
        if (x.lost) v.moving.push({ kind: 'dot', lost: true, from: x.lost.from, to: x.lost.at, p: 0.62 });
        topo.update(v); fig.say(x.note, playing);
        const d = s.look, sw = d[0] === 'S', now = Object.entries(sw ? x.mac[d] : x.arp[d]), old = sw ? was.mac[d] : was.arp[d];
        const cache = now.length ? Kit.table(sw ? ['MAC address', 'Device', 'Port'] : ['IP address', 'MAC address', 'Belongs to'], now.map(([k, e]) => ({ hot: sw ? !old[k] : old[k] !== e, cells: sw ? [k, e.who, e.port] : [k, e || 'incomplete', e ? F.owner(e) : 'no answer yet'] })))
          : `<p class="none">Empty. ${sw ? 'No frame has crossed this switch yet.' : `${d} hasn’t learned any MAC address yet.`}</p>`;
        /* The latest ping and its reply, link by link. */
        const last = [...t.steps.slice(0, i + 1)].reverse().find(y => isEcho(y.frame))?.frame.seq, trail = t.steps.slice(0, i + 1).map(y => y.frame).filter(y => isEcho(y) && y.seq === last);
        fig.table(`<h4>${d}’s ${sw ? 'MAC table' : 'ARP cache'}</h4>${cache}` + (trail.length ? `<h4 style="margin-top:16px">Ping ${last}, link by link</h4>` + Kit.table(['Link', 'To MAC address', 'To IP', 'TTL'], trail.map(y => ({ hot: y === f, cells: [`${y.from} to ${y.to}`, y.dmac, y.dst, y.ttl] }))) : ''));
        fig.cli(cli(d, x, was, t));
        const list = t.steps.slice(0, i + 1).map((y, k) => ({ f: y.frame, k })).filter(y => y.f).map(y => ({ key: String(y.k), text: title(y.f), sub: `${y.f.from} to ${y.f.kind === 'request' ? 'everyone' : y.f.to}${isEcho(y.f) ? ', TTL ' + y.f.ttl : ''}` })).reverse();
        if (!playing) fig.packets(list, k => ForwardingPackets.frame(t.steps[k].frame), s.cache + s.fault);
      };
      const first = t.steps.findIndex(x => x.frame?.kind === 'ping' && x.frame.seq === t.total && x.frame.from === 'R1');
      player.load({ duration: T, stops: t.steps.map((x, i) => i * ST).concat(T), lanes, axis: t.steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'open' ? (first + 0.45) * ST : at);
    };
    fig.set((k, v) => { s[k] = v; if (k === 'fault') s.look = v === 'return' ? 'R2' : v === 'none' ? 'R1' : 'A'; load(0); player.play(); });
    load('open');
  }
}
