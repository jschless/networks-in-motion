/* The flow cache: when a flow becomes a record, and when the record can be read */
{
  const Mon = Monitoring, fig = Kit.mount('monitoring-flow', { read: true });
  if (fig) {
    const { player } = fig, s = { active: 60, sample: 1, collector: 'ready' }, TITLE = { backup: 'Backup', web: 'Web page', dns: 'DNS query' }, low = id => (id === 'dns' ? TITLE.dns : TITLE[id].toLowerCase());
    const topo = new Kit.Topology(fig.$('stage'), { nodes: { R1: { x: 0.45, y: 0.66 } }, hosts: [{ id: 'A', x: 0.08, y: 0.66 }, { id: 'B', x: 0.92, y: 0.66 }, { id: 'M', x: 0.45, y: 0.1 }], links: [['A', 'R1'], ['R1', 'B'], ['R1', 'M']].map(([a, b]) => ({ id: `${a}-${b}`, a, b })), onNode: () => player.show(), onPacket: fig.choose });
    const load = at => {
      const m = Mon.flows(s), { ev, time } = m, T = time.duration; ev.forEach((e, i) => (e.i = i));
      const X = time.at, start = (id, t) => { const e = ev.find(e => e.kind === 'data' && e.f.id === id); return Math.max(X(t), e.p + e.hold * 0.5); };
      const mine = id => m.cache.filter(c => c.f.id === id).map((c, i) => { const e = ev.find(e => e.kind === 'flow' && e.f.id === id && e.t === c.b); return { a: start(id, c.a) + (i ? 1 : 0), b: e.p + 0.3, kind: 'done', text: id === 'backup' ? `record ${i + 1}` : 'record' }; });
      const cut = ev.find(e => e.kind === 'restart'), back = ev.find(e => e.kind === 'template' && e.t), exports = ev.filter(e => e.kind === 'flow' || e.kind === 'template');
      const lanes = [{ label: 'Backup', segs: mine('backup') }, { label: 'Web', segs: mine('web') }, { label: 'DNS', segs: mine('dns') }, { label: 'To M', segs: cut ? [{ a: cut.p, b: back.p + 0.5, kind: 'gap', text: 'no template' }] : [], ticks: exports.map(e => e.p + 0.5) }];
      const draw = (p, playing) => {
        const t = time.time(p), past = ev.filter(e => e.p <= p + 1e-9), e = past[past.length - 1], u = Math.min(1, (p - e.p) / e.hold), arrived = u >= 0.5 || !['flow', 'template'].includes(e.kind), got = arrived ? e.got : past.length > 1 ? past[past.length - 2].got : [], known = arrived ? e.known : past.length > 1 && past[past.length - 2].known;
        const on = m.flowing(t).length > 0, v = { links: { 'A-R1': { band: on }, 'R1-B': { band: on }, 'R1-M': {} }, nodes: { R1: { badge: `${m.entries(t).length} in cache`, tone: '', sel: true } }, moving: [] };
        m.flowing(t).forEach((f, j) => { for (let i = 0; i < 3; i++) { const x = ((p * 0.6 + i / 3 + j * 0.13) % 1) * 2; v.moving.push({ kind: 'dot', from: x < 1 ? 'A' : 'R1', to: x < 1 ? 'R1' : 'B', p: x % 1 }); } });
        if (u < 1 && e.kind === 'data') v.moving.push({ kind: 'dot', key: e.i, from: u < 0.5 ? 'A' : 'R1', to: u < 0.5 ? 'R1' : 'B', p: (u * 2) % 1 });
        if (u < 1 && ['flow', 'template'].includes(e.kind)) { if (e.kind === 'flow' && !e.ok && u > 0.75) v.moving.push({ kind: 'dot', lost: true, from: 'R1', to: 'M', p: 0.78 }); else v.moving.push({ kind: 'slip', key: e.i, from: 'R1', to: 'M', p: 0.2 + u * 0.6, text: e.kind === 'flow' ? `Record, ${low(e.f.id)}` : 'Template 256', short: e.kind === 'flow' ? 'Record' : 'Template' }); }
        topo.update(v); fig.say(e.note, playing);
        const cache = m.entries(t), sum = {}; got.forEach(g => { const x = (sum[g.f.id] ||= { n: 0, mb: 0, last: 0 }); x.n++; x.mb += g.est / 1e6; x.last = g; });
        const mb = x => (x >= 1 ? Mon.num(x) + ' MB' : x >= 0.001 ? Mon.num(x * 1000) + ' KB' : Mon.num(x * 1e6) + ' bytes');
        fig.table('<h4>R1’s flow cache</h4>' + Kit.table(['Flow', 'Packets', 'Open for'], cache.length ? cache.map(c => ({ hot: e.kind === 'data' && c.f === e.f, cells: [TITLE[c.f.id], Mon.num(c.pkts), `${Math.floor(c.age)} s`] })) : [{ cells: ['empty', '', ''] }])
          + '<h4>What M can report</h4>' + Kit.table(['Flow', 'Records', 'Volume'], Object.keys(sum).length ? Object.entries(sum).map(([id, x]) => ({ hot: x.last === e, cells: [TITLE[id], x.n, mb(x.mb)] })) : [{ cells: ['nothing yet', '', ''] }]) + Kit.table(['Template 256', 'State'], [{ hot: e.kind === 'template' || e.kind === 'restart', cells: ['At M', known ? 'known' : 'missing'] }]));
        fig.cli(Kit.cli('R1', 'show flow monitor FLOWS cache format table', [{ text: 'IPV4 SRC ADDR  IPV4 DST ADDR  TRNS SRC PORT  TRNS DST PORT  INTF INPUT  IP TOS  IP PROT  bytes long  pkts long' }, ...cache.map(({ f, pkts, bytes }) => ({ hot: e.kind === 'data' && f === e.f, text: `${f.src.padEnd(15)}${f.dst.padEnd(15)}${String(f.sport).padStart(13)}  ${String(f.dport).padStart(13)}  ${'Gi0/0'.padEnd(12)}0x00    ${String(f.proto).padStart(7)}  ${String(bytes).padStart(10)}  ${String(pkts).padStart(9)}` }))]));
        if (!playing) {
          const list = past.filter(x => ['data', 'flow', 'template'].includes(x.kind)).slice(-8).map(x => ({ key: String(x.i), text: x.kind === 'data' ? `${TITLE[x.f.id]}, first packet` : x.kind === 'template' ? 'NetFlow template' : `NetFlow record, ${low(x.f.id)}`, sub: `${x.kind === 'data' ? 'A to B' : 'R1 to M'}, ${Mon.clock(x.t)}` })).reverse();
          fig.packets(list, k => MonitoringPackets.flow(ev[+k], ev[+k].ok), JSON.stringify(s), list[0]?.key);
        }
      };
      const axis = []; for (let t = 0; t <= Mon.STOP; t += 60) axis.push({ t: X(t), text: Mon.clock(t).slice(0, 5) });
      const stops = ev.map(e => (e.kind === 'end' ? T : e.p + e.hold * (e.kind === 'flow' && !e.ok ? 0.8 : 0.5))), e0 = at && ev.find(at);
      player.load({ duration: T, stops, lanes, axis, draw }, e0 ? stops[e0.i] : 0);
    };
    fig.set((k, v) => { s[k] = isNaN(+v) ? v : +v; load(); player.play(); });
    load(e => e.kind === 'flow' && e.f.id === 'dns');
  }
}
