/* Eight flows from L1 over two or four spines, and one failure */
{
  const F = Fabric, fig = Kit.mount('fabric-hash', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { n: '4', fail: 'near', found: 'bfd', look: 'L1' }, ST = 3, HOST = { L1: 'A', L2: 'B', L3: 'C', L4: 'D' };
    const X = { 2: { S1: 0.3, S2: 0.7 }, 4: { S1: 0.1, S2: 0.37, S3: 0.63, S4: 0.9 } }, LX = { L1: 0.1, L2: 0.37, L3: 0.63, L4: 0.9 };
    const topo = Object.fromEntries([2, 4].map(n => { const box = document.createElement('div'), up = F.SP.slice(0, n); $('stage').append(box);
      return [n, { box, t: new Kit.Topology(box, { nodes: { ...Object.fromEntries(up.map(x => [x, { x: X[n][x], y: 0.14, sw: 1, up: 1 }])), ...Object.fromEntries(F.LEAVES.map(l => [l, { x: LX[l], y: 0.62, sw: 1 }])) }, hosts: F.LEAVES.map(l => ({ id: HOST[l], x: LX[l], y: 0.92 })),
        links: [...up.flatMap(x => F.LEAVES.map(l => ({ id: `${l}-${x}`, a: l, b: x }))), ...F.LEAVES.map(l => ({ id: `${l}-${HOST[l]}`, a: l, b: HOST[l] }))], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose }) }]; }));
    const load = at => {
      const m = F.cut(s), T = m.steps.length * ST, up = m.up, scope = JSON.stringify([s.n, s.fail, s.found]), dead = (b, l, x) => !F.works(b, l, x);
      if (F.SP.includes(s.look) && !up.includes(s.look)) s.look = 'L1';
      for (const n in topo) topo[n].box.hidden = n !== s.n;
      const lanes = up.map(x => ({ label: 'via ' + x, segs: m.steps.map((e, i) => { const cut = dead(e.real, 'L1', x), g = e.list.filter(f => !f.idle && f.via === x).length * F.RATE; return cut ? { a: i * ST, b: (i + 1) * ST, kind: 'gap', text: g ? 'lost' : 'down' } : g ? { a: i * ST, b: (i + 1) * ST, kind: g > F.CAP ? 'work' : 'path', text: g > F.CAP ? `${g}G, full` : `${g}G` } : { a: i * ST, b: i * ST + 0.01, kind: 'wait', text: '' }; }) }));
      lanes.push({ label: 'Flows', segs: m.steps.map((e, i) => { const k = e.list.filter(f => f.lost).length; return { a: i * ST, b: (i + 1) * ST, kind: k ? 'gap' : 'done', text: k ? `${k} lost` : e.phase === 'one' ? 'flow 1' : 'all 8 arrive' }; }) });
      const draw = (p, playing) => {
        const i = Math.min(m.steps.length - 1, Math.floor(p / ST + 1e-6)), e = m.steps[i], end = p >= T - 1e-6, q = end ? 1 : Math.max(0, p / ST - i), v = { links: {}, nodes: {}, moving: [] }, was = m.steps[i - 1] || e, gone = e.real.node, live = e.list.filter(f => !f.idle);
        for (const l of topo[s.n].t.links) v.links[l.id] = {};
        for (const x of up) for (const l of F.LEAVES) v.links[`${l}-${x}`] = { cut: dead(e.real, l, x) };
        live.forEach(f => { if (!f.via) return; if (!dead(e.real, 'L1', f.via)) v.links[`L1-${f.via}`].band = true; if (!f.lost) { v.links[`${f.to}-${f.via}`].band = true; } });
        for (const x of up) { const g = live.filter(f => f.via === x).length * F.RATE; if (g) Object.assign(v.links[`L1-${x}`], { cost: `${g}G`, short: String(g) }); }
        for (const l of [...F.LEAVES, ...up]) v.nodes[l] = { sel: s.look === l, badge: gone === l ? (s.found === 'light' ? 'no power' : 'hangs') : l[0] === 'S' && live.filter(f => f.via === l).length * F.RATE > F.CAP ? 'link full' : '', tone: '' };
        if (!end) {
          if (e.telling) e.slips.forEach((x, j) => { if (q < 0.9) v.moving.push({ kind: 'slip', key: 'w' + j, from: x.from, to: x.to, p: 0.18 + 0.55 * q, text: `withdraw ${x.net}`, short: '−' + x.net }); });
          else live.forEach((f, j) => { const u = (q / 0.95) * 4.4 - j * 0.16; if (u < 0) return; const way = ['A', 'L1', f.via, f.to, HOST[f.to]].filter(Boolean), k = Math.floor(u), stop = !f.via ? 1 : !f.lost ? 9 : dead(e.real, 'L1', f.via) ? 1 : 2;
            if (k < stop && k < way.length - 1) v.moving.push({ kind: 'dot', key: 'f' + f.n, from: way[k], to: way[k + 1], p: 0.15 + (u - k) * 0.7 }); else if (k >= stop) v.moving.push({ kind: 'dot', lost: true, from: way[stop], to: way[stop + 1] || up[0], p: 0.3 }); });
        }
        topo[s.n].t.update(v); fig.say(e.note, playing);

        const wide = up.filter(x => F.works(e.known, 'L1', x)).length, ratio = `${+(48 * 25 / (wide * 100)).toFixed(1)}:1`;
        fig.table(Kit.table(['Flow', 'To', 'Via', 'Gets'], e.list.map((f, j) => ({ hot: !f.idle && (f.lost !== was.list[j].lost || f.via !== was.list[j].via), cells: [f.n, `${HOST[f.to]}, ${f.dst}`, f.idle ? '' : f.via || 'no route', f.idle ? '' : f.lost ? 'nothing' : `${Math.round(f.got * 10) / 10}G`] })))
          + `<p class="none">All together: ${Math.round(live.reduce((a, f) => a + f.got, 0))} of ${live.length * F.RATE} Gb/s. L1 counts on ${wide} uplink${wide === 1 ? '' : 's'}. With 48 server ports of 25G, that would be oversubscribed ${ratio}.</p>`);

        const L = s.look, to = F.LEAVES.filter(l => l !== L), lines = [];
        if (gone === L) lines.push({ text: '(no answer)' });
        else for (const l of to) { const h = F.hops(e.known, m.n, L, l), old = F.hops(was.known, m.n, L, l); h.forEach((x, j) => lines.push({ hot: false, text: `${j ? ' '.repeat(22) : `B        ${F.NET(l)} `}[20/0] via ${F.IP(x, L)}, 00:41:07` })); if (old.length > h.length) lines.push({ hot: true, text: h.length ? `${' '.repeat(22)}(one next hop is gone)` : `(${F.NET(l)} is gone)` }); }
        fig.cli(Kit.cli(L, 'show ip route bgp', lines));

        if (!playing) {
          const flows = live.map(f => ({ key: 'f' + f.n, text: `Flow ${f.n}, port ${f.sport}`, sub: f.via ? `L1 to ${f.via}${f.lost ? ', lost' : ''}` : 'dropped in L1' })), told = m.steps.slice(0, i + 1).flatMap(x => x.slips);
          fig.packets([...told.map((x, j) => ({ key: 'w' + j, text: `Withdraw ${F.NET(x.net)}`, sub: `${x.from} to ${x.to}` })), ...flows], k => (k[0] === 'w' ? FabricPackets.gone(told, +k.slice(1), scope) : FabricPackets.flow(e.list[k.slice(1) - 1])), scope + i, e.telling && told.length ? 'w0' : 'f1');
        }
      };
      player.load({ duration: T, stops: m.steps.map((x, i) => i * ST).concat(T), lanes, axis: m.steps.map((x, i) => ({ t: i * ST, text: { one: 'flow 1', all: 'all flows', before: 'before', fails: 'it fails', found: F.WAIT[s.found].s ? (s.found === 'bfd' ? '+0.9 s' : '+180 s') : 'at once', after: 'after' }[x.phase] })), draw }, at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(ST * 1.72);
  }
}
