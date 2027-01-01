/* One list, six places, six flows */
{
  const X = Acls, { Topology } = Kit, fig = Kit.mount('acls-place', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { list: 'short', port: 'Gi0/1', dir: 'in', look: 'R1' }, OF = Object.fromEntries(Object.entries(X.IF).map(([l, p]) => [p, l]));
    const check = (k, v) => { const e = [...$('set').querySelectorAll(`input[name="acls-place-${k}"]`)].find(x => x.value === v); if (e) e.checked = true; s[k] = v; };
    const again = () => { load(0); player.play(); };
    const topo = new Topology($('stage'), { nodes: { R1: { x: 0.35, y: 0.5 }, R2: { x: 0.76, y: 0.5 } }, hosts: [{ id: 'A', x: 0.08, y: 0.16 }, { id: 'S', x: 0.08, y: 0.84 }, { id: 'D', x: 0.94, y: 0.5 }], links: [['A', 'R1'], ['S', 'R1'], ['R1', 'R2'], ['R2', 'D']].map(([a, b]) => ({ id: a + '-' + b, a, b })), linkVerb: 'Choose',
      onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose, onLink: id => { const p = X.IF[id]; if (!p) { s.look = 'R2'; player.show(); return; } if (p === s.port) check('dir', s.dir === 'in' ? 'out' : 'in'); else check('port', p); again(); } });
    const LONG = { 'Gi0/1': 'GigabitEthernet0/1', 'Gi0/2': 'GigabitEthernet0/2', 'Gi0/3': 'GigabitEthernet0/3' };
    const load = at => {
      const m = X.run(s), T = m.end, name = m.o.list === 'std' ? '10' : m.L.name;
      const lanes = m.flows.map(f => ({ label: f.label, segs: [{ a: f.a, b: f.b, kind: f.ok ? 'done' : 'gap', text: f.ok ? 'through' : 'dropped' }] }));
      const draw = (t, playing) => {
        const v = { links: {}, nodes: {}, moving: [] }, f = m.flows.find(x => t >= x.a - 1e-6 && t < x.b - 1e-6), on = new Set();
        topo.links.forEach(l => { const p = X.IF[l.id]; v.links[l.id] = p ? { cost: p === s.port ? `${p}, list ${s.dir}` : p, short: p === s.port ? `list ${s.dir}` : p.slice(2), sel: p === s.port } : {}; });
        if (f) m.log.filter(x => x.f === f.id && !x.icmp && x.a <= t + 1e-6).slice(-1).forEach(x => x.path.slice(0, x.hops + 1).forEach((n, i, a) => { if (i) on.add(topo.links.find(l => (l.a === n && l.b === a[i - 1]) || (l.b === n && l.a === a[i - 1])).id); }));
        on.forEach(id => { if (v.links[id]) v.links[id].band = true; });
        if (f && m.log.some(x => x.f === f.id && x.stop && t >= x.denied - 0.35)) v.links[OF[s.port]].block = ['R1'];
        const gone = m.lost !== null && t >= m.lost - 1e-6; if (gone) v.links['R1-R2'].cost = 'no OSPF', v.links['R1-R2'].short = 'no OSPF';
        for (const id of ['R1', 'R2']) v.nodes[id] = { sel: s.look === id, badge: '', tone: '' };
        for (const x of m.log) {
          const fl = X.flow(x.f), g = fl.legs[x.n], k = (t - x.a) / X.HOP, i = Math.floor(k); if (k < 0) continue;
          const slip = x.icmp || fl.ctl, words = x.icmp ? ['ICMP 3/13', '3/13'] : [fl.id === 'ospf' ? 'Hello' : g.what === 'relayed Discover' ? 'Discover' : g.what, fl.id === 'ospf' ? 'Hello' : g.what === 'Offer' ? 'Offer' : 'Disc'];
          if (i < x.hops && t < T) v.moving.push({ kind: slip ? 'slip' : 'dot', key: `${x.key}.${i}`, from: x.path[i], to: x.path[i + 1], p: slip ? 0.2 + (k - i) * 0.6 : x.stop && s.dir === 'in' && i === x.hops - 1 ? (k - i) * 0.7 : k - i, text: words[0], short: words[1] });
        }
        topo.update(v); fig.say(m.note(t), playing);
        fig.table(Kit.table(['Flow', 'Should', 'What happens'], m.flows.map(x => { const done = t >= x.done - 1e-6; return { hot: done && !x.right, sel: f === x, cells: [x.name, x.want ? 'work' : 'be blocked', done ? x.result + (gone && x.ok && ['dns', 'update', 'dhcp'].includes(x.id) ? ', then fails with OSPF' : '') : f === x ? 'now' : ''] }; })));
        const hits = m.hits(t), r1 = () => {
          const lines = m.L.lines.map((l, i) => ({ text: `    ${l.seq} ${X.text(l).replace(/^deny /, 'deny   ')}${hits[i] ? ` (${hits[i]} match${hits[i] > 1 ? 'es' : ''})` : ''}`, hot: m.flows.some(x => x.seen.some(y => y.seq === l.seq && y.t <= t + 1e-6 && t - y.t < 0.8)) }));
          return Kit.cli('R1', `show ip interface ${LONG[s.port]} | include access list is`, [{ text: `  Outgoing access list is ${s.dir === 'out' ? name : 'not set'}` }, { text: `  Inbound  access list is ${s.dir === 'in' ? name : 'not set'}` }]) + '\n\n'
            + Kit.cli('R1', `show ip access-lists ${name}`, lines.length ? [{ text: `${m.L.std ? 'Standard' : 'Extended'} IP access list ${name}` }, ...lines] : [{ text: '(no output, because no list has this name)' }]) + (gone ? '\n\n' + Kit.cli('R1', 'show ip ospf neighbor', [{ hot: true, text: '(no neighbors)' }]) : '');
        };
        fig.cli(s.look === 'R1' ? r1() : Kit.cli('R2', 'show ip ospf neighbor', [{ text: 'Neighbor ID     Pri   State           Dead Time   Address         Interface' }, { hot: gone, text: `10.0.255.1        1   ${gone ? 'INIT/DROTHER' : 'FULL/BDR    '}    00:00:3${gone ? 4 : 7}    10.0.12.1       GigabitEthernet0/0` }]));
        if (!playing) {
          const list = m.log.flatMap((x, n) => Array.from({ length: x.hops }, (_, i) => ({ key: `${x.key}.${i}`, at: x.a + i * X.HOP, x, i, f: X.flow(x.f) }))).filter(y => y.at <= t + 1e-6).slice(-10).reverse();
          const face = list.find(y => y.x.icmp || y.x.stop);
          fig.packets(list.map(y => ({ key: y.key, text: `${y.f.label}, ${y.x.icmp ? 'ICMP 3/13' : y.f.legs[y.x.n].what}`, sub: `${y.x.path[y.i]} to ${y.x.path[y.i + 1]}` })), key => { const y = list.find(z => z.key === key); return AclsPackets.logged(y.x, y.i); }, JSON.stringify([s.list, s.port, s.dir]), face?.key);
        }
      };
      player.load({ duration: T, stops: [...m.notes.map(n => n.t), T], lanes, axis: m.flows.map((f, i) => ({ t: f.a, text: String(i + 1) })).concat({ t: m.flows[5].b, text: 'after' }), draw }, at === 'dns' ? m.flows[2].b - 0.05 : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; again(); });
    load('dns');
  }
}
