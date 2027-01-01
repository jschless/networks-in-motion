/* Sessions through a NAT router: the table fills, and each packet is compared before and after */
{
  const { IP, POOL, run, at } = NatModel, fig = Kit.mount('nat-walk', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { type: 'pat', who: 'in', proto: 'tcp', fault: 'none', look: 'R1' };
    const LINKS = [['A', 'R1'], ['B', 'R1'], ['W', 'R1'], ['R1', 'ISP'], ['ISP', 'S']];
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.42, y: 0.5 }, ISP: { x: 0.69, y: 0.5 } }, hosts: [{ id: 'A', x: 0.09, y: 0.24 }, { id: 'B', x: 0.09, y: 0.53 }, { id: 'W', x: 0.09, y: 0.82 }, { id: 'S', x: 0.93, y: 0.5 }],
      zones: [{ id: 'in', x0: 0, x1: 0.42, label: 'Inside' }, { id: 'out', x0: 0.42, x1: 1, label: 'Outside' }], links: LINKS.map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const hex = b => b.map(x => x.toString(16).padStart(2, '0'));
    const diffs = r => NatPackets.compare(r.a, r.b).filter((w, i) => i < 5 || w.name === 'ports' || w.diff.some(Boolean)).map(w => { const mark = (b, on) => hex(b).map((x, i) => (on[i] ? `<mark>${x}</mark>` : x)).join(' '); return `${mark(w.a, w.diff)}  ${mark(w.b, w.diff)}  ${w.name}`; }).join('\n');
    const load = t0 => {
      const m = run(s), n = m.hops.length, T = n, udp = s.proto === 'udp';
      const lanes = m.sessions.map(x => { const segs = []; const back = m.hops.findIndex((h, i) => i >= x.a && i < x.b && (h.p.reply || h.p.quote)); const last = m.hops[x.b - 1], cut = last.at ? x.b - 1 + 0.6 : x.b;
        segs.push({ a: x.a, b: back < 0 ? cut : back, kind: 'path', text: 'out' }); if (s.who === 'out') segs[0].text = 'in'; if (back >= 0) segs.push({ a: back, b: cut, kind: last.bad ? 'gap' : 'done', text: last.bad ? 'refused' : 'answer' }); if (cut < x.b) segs.push({ a: cut, b: x.b, kind: 'gap', text: 'lost' });
        return { label: x.h + ' ↔ ' + (x.h === 'S' ? 'in' : 'S'), segs }; });
      const count = i => (i < 0 ? m.start : m.hops[i].table).length, segs = []; for (let i = -1; i < n; i++) { const a = i < 0 ? 0 : i + 0.6, b = i + 1 < n ? i + 1.6 : T, l = segs[segs.length - 1], c = count(i); if (l && l.c === c) l.b = b; else segs.push({ a, b, c, kind: c ? 'done' : 'loop', text: c ? String(c) : 'empty' }); }
      lanes.push({ label: 'Table', segs });
      const draw = (t, playing) => {
        const i = Math.min(n - 1, Math.floor(t)), u = t >= T ? 1 : t - i, arrived = u >= 0.6, h = m.hops[i], prev = m.hops[i - 1], now = arrived ? h.table : prev ? prev.table : m.start, was = prev ? prev.table : m.start;
        const v = { links: {}, nodes: { R1: { sel: s.look === 'R1', badge: 'NAT' }, ISP: { sel: s.look === 'ISP', badge: 'provider' } }, moving: [] };
        const host = m.sessions[h.s - 1].h === 'S' ? (m.hops.some(x => x.to === 'A') ? 'A' : m.hops.some(x => x.to === 'W') ? 'W' : null) : m.sessions[h.s - 1].h;
        for (const [a, b] of LINKS) v.links[a + '-' + b] = { band: a === host || a === 'R1' || a === 'ISP' };
        const drop = h.at && arrived;
        v.moving.push({ kind: 'dot', key: String(i), from: h.from, to: h.to, p: 0.18 + 0.56 * Math.min(1, u / 0.6), lost: drop });
        topo.update(v); fig.say(h.note, playing);
        const rw = arrived ? h.rewrite : prev ? prev.rewrite : null, key = e => JSON.stringify(e), old = new Set(was.map(key)), port = (a, p) => (a ? (p ? at(a, p) : a) : '---');
        const rows = now.map(e => ({ hot: arrived && !old.has(key(e)), cells: [port(e.ig, e.igp), port(e.il, e.ilp)] }));
        fig.table(`<h4>R1’s translation table</h4>` + Kit.table(['Inside global', 'Inside local'], rows.length ? rows : [{ cells: ['empty', ''] }])
          + (rw ? `<h4 style="margin:16px 0 6px">The last packet through R1</h4><pre tabindex="0" aria-label="Headers before and after in hex, changed bytes marked"><b>Before       After</b>\n${diffs(rw)}</pre>` : ''));
        let out;
        if (s.look === 'ISP') {
          const ok = s.fault !== 'route';
          out = Kit.cli('ISP', `show ip route ${POOL[0]}`, ok ? ['Routing entry for 198.51.100.0/28', '  Known via "static", distance 1, metric 0', '  Routing Descriptor Blocks:', `  * ${IP.OUT}`, '      Route metric is 0, traffic share count is 1'].map(text => ({ text })) : [{ text: '% Network not in table', hot: true }]) + '\n\n' + Kit.cli('ISP', `show ip route ${IP.A}`, [{ text: '% Network not in table' }]);
        } else {
          const cols = [23, 20, 20, 0], line = (p, a) => `${p.padEnd(5)}${a.map((x, k) => x.padEnd(cols[k])).join('')}`;
          const simple = e => line(e.proto || '---', [port(e.ig, e.igp), port(e.il, e.ilp), '---', '---']), full = e => line(e.proto, [port(e.ig, e.igp), port(e.il, e.ilp), port(e.ol, e.olp), port(e.og, e.ogp)]);
          const st = now.filter(e => e.kind === 'static').length, ext = now.filter(e => e.ol).length, lent = now.filter(e => e.kind === 'dynamic' && !e.ol).length, N = m.pool.length, miss = arrived ? h.misses : prev ? prev.misses : 0;
          const stats = [{ text: `Total active translations: ${now.length} (${st} static, ${now.length - st} dynamic; ${ext + (s.type === 'fwd' ? 1 : 0)} extended)` }, { text: 'Outside interfaces:' }, { text: '  GigabitEthernet0/1' }, { text: 'Inside interfaces:', hot: s.fault === 'inside' }, ...(s.fault === 'inside' ? [] : [{ text: '  GigabitEthernet0/0' }])];
          if (s.type !== 'static') stats.push({ text: 'Dynamic mappings:' }, { text: '-- Inside Source' }, { text: `[Id: 1] access-list NAT-INSIDE ${s.type === 'pool' ? 'pool PUBLIC' : 'interface GigabitEthernet0/1'} refcount ${s.type === 'pool' ? lent : ext}` });
          if (s.type === 'pool') stats.push({ text: ' pool PUBLIC: netmask 255.255.255.240' }, { text: `        start ${m.pool[0]} end ${m.pool[N - 1]}` }, { text: `        type generic, total addresses ${N}, allocated ${lent} (${Math.round((lent / N) * 100)}%), misses ${miss}`, hot: miss > 0 });
          out = Kit.cli('R1', 'show ip nat translations', [{ text: line('Pro', ['Inside global', 'Inside local', 'Outside local', 'Outside global']) }, ...now.map(e => ({ hot: arrived && !old.has(key(e)), text: e.ol ? full(e) : simple(e) }))]) + '\n\n' + Kit.cli('R1', 'show ip nat statistics', stats)
            + (s.type === 'static' ? '' : '\n\n' + Kit.cli('R1', 'show ip access-lists NAT-INSIDE', [{ text: 'Extended IP access list NAT-INSIDE' }, { text: `    10 permit ip 10.0.${s.fault === 'acl' ? 2 : 1}.0 0.0.0.255 any`, hot: s.fault === 'acl' }]));
        }
        fig.cli(out);
        if (!playing) fig.packets(m.hops.slice(0, i + 1).map((x, k) => ({ key: String(k), text: x.p.what, sub: `${x.from} to ${x.to}${x.at ? ', then dropped' : ''}` })).reverse(), k => NatPackets.frame(m.hops[k]), JSON.stringify([s.type, s.who, s.proto, s.fault]), String(i));
      };
      player.load({ duration: T, stops: m.hops.map((_, i) => i + 0.9).concat(T), lanes, axis: m.hops.map((_, i) => ({ t: i, text: String(i + 1) })), draw }, t0 === undefined ? 0 : Math.min(t0, T));
    };
    const check = (k, v) => { const e = $('set').querySelector(`input[name="nat-walk-${k}"][value="${v}"]`); if (e) e.checked = true; s[k] = v; };
    fig.set((k, v) => {
      s[k] = v;
      /* The faults and the other protocols belong to sessions from the inside. A port forward shows its use from the outside. */
      if ((k === 'fault' && v !== 'none') || (k === 'proto' && v !== 'tcp')) check('who', 'in');
      if (k === 'type' && v === 'fwd' && s.fault === 'none' && s.proto === 'tcp') check('who', 'out');
      if (k === 'who' && v === 'out') { check('fault', 'none'); check('proto', 'tcp'); }
      load(0); player.play();
    });
    load(6.9);
  }
}
