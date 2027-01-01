/* One incident as syslog, SNMP and NetFlow report it */
{
  const Mon = Monitoring, fig = Kit.mount('monitoring-incident', { read: true });
  if (fig) {
    const { player } = fig, s = { what: 'flood', poll: 60, bits: 32, lost: 'none', clock: 'right', look: 'R1' };
    const L = [['A', 'R1'], ['C', 'R1'], ['R1', 'R2'], ['R2', 'B'], ['R1', 'M']].map(([a, b]) => ({ id: `${a}-${b}`, a, b }));
    const topo = new Kit.Topology(fig.$('stage'), { nodes: { R1: { x: 0.36, y: 0.6 }, R2: { x: 0.7, y: 0.6 } }, hosts: [{ id: 'A', x: 0.08, y: 0.4 }, { id: 'C', x: 0.08, y: 0.85 }, { id: 'B', x: 0.93, y: 0.6 }, { id: 'M', x: 0.36, y: 0.1 }], links: L, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const two = k => k === 'poll' || k === 'inform', mark = e => (two(e.kind) ? 0.75 : e.lost ? 0.8 : 0.5);
    const NAME = e => ({ syslog: [`Syslog, severity ${e.sev}`, 'Syslog'], trap: [`${e.s === 'down' ? 'linkDown' : 'linkUp'} trap`, 'Trap'], inform: [`${e.s === 'down' ? 'linkDown' : 'linkUp'} inform`, 'Inform'], poll: ['GET', 'GET'], flow: [`NetFlow, ${e.recs?.[0].who} → B`, 'NetFlow'] }[e.kind]);
    const load = at => {
      const m = Mon.incident(s), { ev, time } = m, T = time.duration, sent = ev.filter(e => !['real', 'end'].includes(e.kind)), X = t => time.at(t);
      ev.forEach((e, i) => (e.i = i));
      const tick = (...k) => { const of = sent.filter(e => k.includes(e.kind)); return { segs: of.filter(e => e.lost).map(e => ({ a: e.p + 0.15, b: e.p + 0.75, kind: 'gap', text: '' })), ticks: of.filter(e => !e.lost).map(e => e.p + e.hold / 2) }; };
      const pollAt = t => { const e = sent.find(e => e.kind === 'poll' && e.t === t); return e.p + e.hold * 0.75; }, after = t => ev.find(e => e.kind === 'real' && e.t === t).p;
      const lanes = [{ label: 'Truth', segs: [m.flap ? { a: after(Mon.DOWN), b: after(Mon.UP), kind: 'gap', text: 'link down' } : { a: after(Mon.F0), b: after(Mon.F1), kind: 'loop', text: 'C floods, 900 Mb/s' }] },
        { label: 'Syslog', ...tick('syslog') }, { label: 'Trap', ...tick('trap', 'inform') }, { label: 'Poll', segs: m.rates.map(r => ({ a: pollAt(r.a) + 0.04, b: pollAt(r.b) - 0.04, kind: r.wrong ? 'loop' : 'done', text: r.rate + (r.wrong ? ' ?' : '') })) }, { label: 'Flow', ...tick('flow') }];
      const draw = (p, playing) => {
        const t = time.time(p), past = ev.filter(e => e.p <= p + 1e-9), e = past[past.length - 1], u = Math.min(1, (p - e.p) / e.hold), down = m.down(t), flood = m.flood(t);
        const heard = past.filter(x => x !== e || u >= mark(e) - 1e-6 || e.kind === 'end' || e.kind === 'real'), know = (heard[heard.length - 1] || {}).know || { syslog: 'nothing', trap: 'nothing', poll: 'nothing', flow: 'nothing' }, now = heard.includes(e) ? e.now : null;
        const v = { links: { 'R1-R2': { cut: down, band: !down }, 'A-R1': { band: !down }, 'R2-B': { band: !down }, 'C-R1': { band: flood } }, nodes: { R1: { sel: s.look === 'R1', badge: Mon.clock(t + m.off) + (m.off ? ' !' : ''), tone: '' }, R2: { sel: s.look === 'R2', badge: '' } }, moving: [] };
        const stream = (way, n, on, ph) => { if (on) for (let i = 0; i < n; i++) { const x = ((p * 0.5 + ph + i / n) % 1) * (way.length - 1), k = Math.floor(x); v.moving.push({ kind: 'dot', from: way[k], to: way[k + 1], p: x - k }); } };
        stream(['A', 'R1', 'R2', 'B'], 3, !down, 0); stream(['C', 'R1', 'R2', 'B'], 12, flood, 0.04);
        if (e.p <= p && u < 1 && NAME(e)) { const [text, short] = NAME(e), key = e.i + '.0', up = e.kind !== 'poll';
          if (two(e.kind) && !e.lost) v.moving.push(u < 0.5 ? { kind: 'slip', key, text, short, from: up ? 'R1' : 'M', to: up ? 'M' : 'R1', p: 0.15 + u * 1.4 } : { kind: 'slip', key: e.i + '.1', text: 'Response', short: 'Resp', from: up ? 'M' : 'R1', to: up ? 'R1' : 'M', p: 0.15 + (u - 0.5) * 1.4 });
          else if (e.lost && u > 0.6) v.moving.push({ kind: 'dot', lost: true, from: 'R1', to: 'M', p: 0.55 }); else v.moving.push({ kind: 'slip', key, text, short, from: 'R1', to: 'M', p: 0.2 + u * (e.lost ? 0.58 : 0.65) }); }
        topo.update(v); fig.say(e.note, playing);
        fig.table(Kit.table([`At ${Mon.clock(t)}`, 'What really happens'], [{ hot: e.kind === 'real', cells: ['Link', down ? 'down' : 'up'] }, { hot: e.kind === 'real' && !m.flap, cells: ['Traffic', down ? 'none' : `${flood ? 980 : 80} Mb/s`] }])
          + '<h4>The latest that M has from each</h4>' + Kit.table(['Source', 'It says'], [['Syslog', 'syslog'], [s.lost === 'inform' ? 'SNMP inform' : 'SNMP trap', 'trap'], ['SNMP poll', 'poll'], ['NetFlow', 'flow']].map(([n, k]) => ({ hot: now === k, cells: [n, know[k]] }))));
        const logs = past.filter(x => x.kind === 'syslog'), got = logs.filter(x => heard.includes(x) && !x.lost), strip = x => x.text.replace(/^<\d+>/, '');
        const file = Kit.cli('M', 'tail /var/log/network.log', got.length ? got.map(x => ({ hot: x === e, text: `${Mon.clock(x.t)} ${Mon.IP.R1} ${strip(x)}` })) : [{ text: '(nothing from R1)' }]);
        const dev = s.look === 'R2' ? Kit.cli('R2', 'show interfaces GigabitEthernet0/1 | include line protocol', [{ hot: down, text: down ? 'GigabitEthernet0/1 is down, line protocol is down' : 'GigabitEthernet0/1 is up, line protocol is up' }])
          : Kit.cli('R1', 'show logging | include UPDOWN', logs.length ? logs.map(x => ({ hot: x === e, text: strip(x) })) : [{ text: '(no matching lines)' }]);
        fig.cli(file + '\n\n' + dev);
        if (!playing) {
          const list = past.filter(x => NAME(x)).slice(-7).flatMap(x => { const N = NAME(x)[0], a = { key: x.i + '.0', text: x.kind === 'poll' ? 'GetRequest' : N, sub: `${x.kind === 'poll' ? 'M to R1' : 'R1 to M'}, ${Mon.clock(x.t)}${x.lost ? ', lost' : ''}` }; return two(x.kind) && !x.lost ? [a, { key: x.i + '.1', text: 'Response', sub: `${x.kind === 'poll' ? 'R1 to M' : 'M to R1'}, ${Mon.clock(x.t)}` }] : [a]; }).reverse();
          fig.packets(list, k => { const [i, part] = k.split('.').map(Number); return MonitoringPackets.report(m, ev[i], part); }, JSON.stringify([s.what, s.poll, s.bits, s.lost, s.clock]), list[0]?.key);
        }
      };
      const axis = []; for (let t = 0; t <= Mon.END; t += 60) axis.push({ t: X(t), text: Mon.clock(t).slice(0, 5) });
      const stops = ev.map(e => (e.kind === 'end' ? T : e.p + e.hold * (e.kind === 'real' ? 0.3 : mark(e))));
      const e0 = at && ev.find(at); player.load({ duration: T, stops, lanes, axis, draw }, e0 ? stops[e0.i] : at === undefined ? 0 : T);
    };
    /* Changing an option starts just before the incident. */
    const again = () => { load(e => e.t >= 45); player.play(); };
    fig.set((k, v) => { s[k] = isNaN(+v) ? v : +v; again(); });
    load(e => e.kind === 'poll' && e.t === 240);
  }
}
