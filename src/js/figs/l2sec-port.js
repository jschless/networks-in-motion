/* Port security: arrivals against a maximum, sticky learning and a violation mode */
{
  const { MAC, dots, port } = L2sec, { Topology } = Kit, fig = Kit.mount('l2sec-port', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2, s = { story: 'desk', max: 1, learn: 'dynamic', mode: 'shutdown' };
    let topo, away = [];
    /* A cable that isn’t plugged in is absent, not failed. */
    const hide = () => { if (topo.L) topo.links.forEach(l => { topo.L[l.id].g.style.display = topo.L[l.id].tag.style.display = away.includes(l.a) ? 'none' : ''; }); };
    const stage = () => { $('stage').innerHTML = ''; const desk = s.story === 'desk', flood = s.story === 'flood', nodes = { S1: { x: 0.58, y: 0.5, sw: 1, up: desk || flood } }; if (desk) nodes.D = { x: 0.32, y: 0.5, sw: 1 };
      const hosts = [{ id: 'G', x: 0.92, y: 0.5 }, ...(desk ? [{ id: 'A', x: 0.08, y: 0.16 }, { id: 'B', x: 0.08, y: 0.5 }, { id: 'C', x: 0.08, y: 0.84 }] : flood ? [{ id: 'X', x: 0.12, y: 0.5 }, { id: 'H', x: 0.58, y: 0.92 }] : [{ id: 'A', x: 0.12, y: 0.25 }, { id: 'B', x: 0.12, y: 0.75 }])];
      const links = (desk ? [['A', 'D'], ['B', 'D'], ['C', 'D'], ['D', 'S1']] : flood ? [['X', 'S1'], ['H', 'S1']] : [['A', 'S1'], ['B', 'S1']]).concat([['S1', 'G']]).map(([a, b]) => ({ id: a + '-' + b, a, b }));
      topo = new Topology($('stage'), { nodes, hosts, links, onNode: () => player.show(), onPacket: fig.choose });
      /* The kit builds the drawing after the first draw, and again at each new width. */
      const build = topo.build.bind(topo); topo.build = () => { build(); hide(); }; };
    const mac = m => dots(m.length === 1 ? MAC[m] : m);
    const load = at => {
      const r = port(s), steps = r.steps, T = steps.length * ST, on = s.mode !== 'off', desk = s.story === 'desk', flood = s.story === 'flood';
      stage();
      const lane = (name, pick) => { const segs = []; steps.forEach((x, i) => { const v = pick(x, i); if (!v) return; const l = segs[segs.length - 1]; if (l && l.text === v.text && Math.abs(l.b - i * ST) < 1e-6) l.b = (i + 1) * ST; else segs.push({ a: i * ST, b: (i + 1) * ST, ...v }); }); return { label: name, segs, ticks: [] }; };
      const lanes = [lane('Gi0/1', x => (x.now.err ? { kind: 'gap', text: 'err-disabled' } : !x.now.up ? { kind: 'wait', text: 'link down' } : { kind: 'done', text: 'up' })), ...(on ? [lane('Secure', x => ({ kind: x.now.secure.length >= s.max ? 'work' : 'wait', text: `${x.now.secure.length} of ${s.max}` }))] : [lane('MACs', x => ({ kind: x.now.table >= L2sec.MAX_TABLE ? 'gap' : 'wait', text: x.now.table >= L2sec.MAX_TABLE ? 'full' : 'any number' }))]), lane('Frames', x => ({ violation: { kind: 'gap', text: 'dropped' }, off: { kind: 'gap', text: 'dropped' }, burst: on ? { kind: 'gap', text: 'dropped' } : { kind: 'done', text: 'in' }, full: { kind: 'done', text: 'in' }, learned: { kind: 'done', text: 'in' }, known: { kind: 'done', text: 'in' }, plain: { kind: 'done', text: 'in' }, leak: { kind: x.hops.length > 2 ? 'loop' : 'done', text: x.hops.length > 2 ? 'flooded' : 'to H' } }[x.kind]))];
      const draw = (p, playing) => {
        const i = Math.min(steps.length - 1, Math.floor(p / ST)), x = steps[i], q = Math.min(1, (p - i * ST) / ST / 0.92), now = x.now, was = i ? steps[i - 1].now : now, v = { links: {}, nodes: {}, moving: [] };
        const wall = desk ? 'D-S1' : flood ? 'X-S1' : (now.plugged[0] === 'B' ? 'B' : 'A') + '-S1'; away = desk || flood ? [] : ['A', 'B'].filter(h => !now.plugged.includes(h));
        topo.links.forEach(l => (v.links[l.id] = { cost: l.id === wall ? 'Gi0/1' : '', short: l.id === wall ? '0/1' : '' })); if (now.err) v.links[wall].cut = true;
        v.nodes.S1 = { sel: true, badge: now.err ? 'Gi0/1 err-disabled' : on ? `${now.secure.length} of ${s.max} secure` : `${now.table} MACs` };
        const list = [];
        if (x.hops.length && p < T) {
          const key = String(i), put = ([a, b, drop], z) => (drop ? z < 0.62 ? v.moving.push({ kind: 'dot', key, from: a, to: b, p: 0.16 + z * 0.5 }) : now.err || v.moving.push({ kind: 'dot', lost: true, from: a, to: b, p: 0.7 }) : v.moving.push({ kind: 'dot', key, from: a, to: b, p: 0.14 + z * 0.72 }));
          if (x.leak) q < 0.45 ? put(x.hops[0], q / 0.45) : x.hops.slice(1).forEach(h => put(h, (q - 0.45) / 0.55));
          else { const k = Math.min(x.hops.length - 0.001, q * x.hops.length), n = Math.floor(k); put(x.hops[n], k - n); }
          if (/burst|full/.test(x.kind)) [0.25, 0.5].forEach(d => { if (q > d) v.moving.push({ kind: 'dot', key, from: 'X', to: 'S1', p: 0.14 + (q - d) * (on ? 0.6 : 0.72) }); });
        }
        topo.update(v);
        hide();
        fig.say(x.text, playing);
        const rows = now.secure.map(e => ({ hot: !was.secure.some(o => o.m === e.m), cells: [mac(e.m), e.m.length === 1 ? e.m : 'X', e.sticky ? 'sticky' : 'dynamic', e.sticky ? (s.learn === 'saved' ? 'yes' : 'no') : '–'] }));
        fig.table(on ? '<h4>Secure addresses on Gi0/1</h4>' + (rows.length ? Kit.table(['MAC', 'Device', 'Type', 'Saved'], rows) : '<p class="none">None.</p>') + '<h4>Counters</h4>' + Kit.table(['', 'Now'], [{ hot: now.count !== was.count, cells: ['Violations counted', now.count] }, { hot: now.dropped !== was.dropped, cells: ['Frames really dropped', now.dropped] }])
          : '<h4>S1’s MAC table</h4>' + Kit.table(['', 'Now'], [{ hot: now.table !== was.table, cells: ['Entries', now.table] }, { cells: ['Room for', L2sec.MAX_TABLE] }]) + '<p class="none">Port security is off.</p>');
        const news = now.log.slice(was.log.length), logs = now.log.map((t, k) => ({ text: t, hot: news.length > 0 && k >= was.log.length })), F = (k, val, hot) => ({ text: `${k.padEnd(27)}: ${val}`, hot });
        fig.cli(on ? Kit.cli('S1', 'show port-security interface GigabitEthernet0/1', [...logs, ...(logs.length ? [{ text: '' }] : []), F('Port Security', 'Enabled'), F('Port Status', now.err ? 'Secure-shutdown' : now.up ? 'Secure-up' : 'Secure-down', now.err !== was.err || now.up !== was.up), F('Violation Mode', s.mode[0].toUpperCase() + s.mode.slice(1)), F('Aging Time', '0 mins'), F('Aging Type', 'Absolute'), F('SecureStatic Address Aging', 'Disabled'), F('Maximum MAC Addresses', s.max), F('Total MAC Addresses', now.secure.length, now.secure.length !== was.secure.length), F('Configured MAC Addresses', 0), F('Sticky MAC Addresses', now.secure.filter(e => e.sticky).length), F('Last Source Address:Vlan', now.last ? mac(now.last) + ':10' : '0000.0000.0000:0'), F('Security Violation Count', now.count, now.count !== was.count)])
          : Kit.cli('S1', 'show mac address-table count vlan 10', [{ text: 'Mac Entries for Vlan 10:' }, { text: '---------------------------' }, { text: `Dynamic Address Count  : ${now.table}`, hot: now.table !== was.table }, { text: 'Static  Address Count  : 0' }, { text: `Total Mac Addresses    : ${now.table}` }]));
        if (!playing) { steps.forEach((y, k) => { if (k <= i && y.hops.length) list.push({ key: String(k), text: y.leak ? 'Ping to H' : 'ARP request', sub: y.leak ? 'from G' : `source ${mac(y.m)}` }); }); fig.packets(list.reverse(), k => (steps[+k].leak ? L2secPackets.leak() : L2secPackets.frame(steps[+k].m)), JSON.stringify(s)); }
      };
      const start = at === 'act' ? steps.findIndex(x => x.kind === 'violation') : 0;
      player.load({ duration: T, stops: steps.map((x, i) => i * ST).concat(T), lanes, axis: steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, start * ST + (at === 'act' ? ST * 0.8 : 0));
    };
    fig.set((k, v) => { s[k] = k === 'max' ? +v : v; load(0); player.play(); });
    load('act');
  }
}
