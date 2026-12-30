/* Two minutes of one interface, and what M knows of them with each way of asking. */
{
  const A = Apis, fig = Kit.mount('apis-stream', { read: true });
  if (fig) {
    const { $, player } = fig, s = { how: 'change', what: 'flap', who: 'in', fw: 'open', view: 'open' }, U = 6, T = A.END / U, PORT = 'GigabitEthernet0/0/1';
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.2, y: 0.36 }, FW: { x: 0.52, y: 0.36, sw: 1 } }, hosts: [{ id: 'M', x: 0.88, y: 0.36 }, { id: 'B', x: 0.2, y: 0.84 }], links: [{ id: 'R1-FW', a: 'R1', b: 'FW' }, { id: 'FW-M', a: 'FW', b: 'M' }, { id: 'R1-B', a: 'R1', b: 'B' }], onNode: () => {}, onPacket: fig.choose });
    const KIND = { up: 'done', down: 'work', unknown: 'wait', off: 'gap', 'no answer': 'gap' }, WORD = { off: 'not running', unknown: 'nothing yet' };
    const load = at => {
      const m = A.stream(s), all = A.HOWS.map(how => A.stream({ ...s, how })), msgs = m.ev.map((e, i) => ({ e, i })).filter(o => o.e.from), real = [], x = t => t / U;
      const cuts = [0, ...{ flap: A.FLAP, burst: A.BURST, dead: [A.DEAD], restart: [A.CUT] }[s.what], A.END]; cuts.slice(0, -1).forEach((a, i) => { const burst = s.what === 'burst' && a === A.BURST[0]; real.push({ a: x(a), b: x(cuts[i + 1]), kind: !m.alive(a) ? 'gap' : m.down(a) ? 'work' : burst ? 'loop' : 'done', text: !m.alive(a) ? 'R1 has no power' : m.down(a) ? 'down' : burst ? '1000' : 'up' }); });
      const lanes = [{ label: 'Link', segs: real }, { label: 'Msgs', segs: [], ticks: msgs.map(o => x(o.e.t)) }, { label: 'M sees', segs: m.known.map(k => ({ a: x(k.a), b: x(k.b), kind: KIND[k.x], text: WORD[k.x] || k.x })) }, ...(m.rates.length ? [{ label: 'Mb/s', segs: m.rates.map(r => ({ a: x(r.a), b: x(r.b), kind: 'done', text: String(r.v) })) }] : [])];
      const draw = (p, playing) => {
        const t = p * U, i = m.ev.reduce((a, e, k) => (e.t <= t + 1e-6 ? k : a), -1), noted = m.ev.slice(0, i + 1).filter(e => e.note).pop(), alive = m.alive(t), down = m.down(t), on = m.listening(t), k = m.known.filter(z => z.a <= t + 1e-6).pop(), busy = s.what === 'burst' && t >= A.BURST[0] && t < A.BURST[1];
        const v = { links: { 'R1-FW': {}, 'FW-M': { block: s.fw === 'in' ? ['FW'] : [] }, 'R1-B': { cut: down || !alive, cost: busy ? '1000 Mb/s' : '100 Mb/s', short: busy ? '1000' : '100' } }, nodes: { R1: { badge: alive ? '' : 'no power', tone: alive ? 'done' : '' }, FW: { badge: s.fw === 'in' ? 'only outbound' : 'firewall' } }, moving: [] };
        for (const o of msgs) { const e = o.e, q = (t - e.t) / 2.4 + 0.12; if (t < e.t - 1e-6 || q > 1) continue; const lim = e.stop === true ? 0.34 : e.stop ? 0.8 : 0.85, pp = Math.min(lim, 0.15 + q * 0.7); v.moving.push(e.stop && pp >= lim ? { kind: 'dot', lost: true, from: e.from, to: e.to, p: lim } : { kind: 'slip', key: String(o.i), from: e.from, to: e.to, p: pp, text: e.label }); }
        topo.update(v); fig.say(noted ? noted.note : 'M wants to know how GigabitEthernet0/0/1 on R1 is doing.', playing);
        const rate = m.rates.filter(r => r.b <= t + 1e-6).pop(), prev = m.known[m.known.indexOf(k) - 1], fresh = prev && t - k.a < 3;
        fig.table(Kit.table(['', 'Truth', 'M believes'], [{ hot: fresh, cells: ['Link', !alive ? 'no power' : down ? 'down' : 'up', !on ? 'M is restarting' : WORD[k.x] || k.x] }, { cells: ['Traffic, Mb/s', !alive || down ? '0' : busy ? '1000' : '100', !on ? '' : rate ? `${rate.v}, over ${rate.b - rate.a} s` : 'no counter'] }]) + '<h4>The same two minutes, four ways</h4>' + Kit.table(['Method', 'Messages', 'M finds out'], all.map(a => ({ sel: a.o.how === s.how, cells: [A.NAME[a.o.how], String(a.count), A.verdict(a)] }))));
        const seen = msgs.filter(o => o.i <= i && !o.e.stop), last = seen[seen.length - 1], sub = s.how !== 'poll' && !m.blocked && on && seen.some(o => o.e.kind === 'upd');
        const stamp = q => { const d = new Date((Monitoring.EPOCH + q) * 1000).toISOString(); return d.slice(11, 19); };
        const heard = seen.filter(o => o.e.kind === 'upd' || o.e.kind === 'resp').slice(-4).map(o => ({ hot: o === last, text: `${stamp(o.e.t)}  oper-status ${o.e.state.toUpperCase()}${o.e.octets && (o.e.counter || o.e.kind === 'resp') ? `  out-octets ${Monitoring.num(o.e.octets)}` : ''}` }));
        fig.cli(`<b>What M has written down</b>\n${heard.length ? heard.map(l => (l.hot ? `<mark>${l.text}</mark>` : l.text)).join('\n') : '(nothing)'}\n\n` + (alive ? Kit.cli('R1', `show interfaces ${PORT} | include line protocol`, [{ text: `${PORT} is ${down ? 'down' : 'up'}, line protocol is ${down ? 'down' : 'up'}` }]) : 'R1 doesn’t answer.') + (alive && s.how !== 'poll' ? `\n! ${sub ? 'one gRPC stream open to M' : 'no gRPC stream'}` : ''));
        if (!playing) fig.packets(msgs.filter(o => o.i <= i).reverse().map(o => ({ key: String(o.i), text: { syn: 'SYN', sub: 'Subscribe', sync: 'Sync response', get: 'SNMP GET', resp: 'SNMP response', upd: o.e.label === 'sample' ? 'Sample' : o.e.label === 'beat' ? 'Heartbeat' : `Update, ${o.e.label}` }[o.e.kind], sub: `${o.e.from} to ${o.e.to}, second ${Math.floor(o.e.t)}${o.e.stop ? ', lost' : ''}` })), q => ApisPackets.streamPacket(m, +q, s.view), JSON.stringify(s));
      };
      const notes = m.ev.filter(e => e.note).map(e => x(e.t)), pace = p => (notes.some(a => p >= a - 1e-6 && p < a + 0.4) ? 0.3 : 1);
      player.load({ duration: T, stops: [...new Set([0, ...m.ev.filter(e => e.from || e.note).map(e => x(e.t)), T])], lanes, axis: [0, 30, 60, 90, 120].map(t => ({ t: x(t), text: `${t} s` })), draw, pace }, at === 'open' ? x(A.FLAP[0]) + 0.3 : at);
    };
    fig.set((k, v) => { s[k] = v; if (k === 'view') return load(player.t); load(0); player.play(); });
    load('open');
  }
}
