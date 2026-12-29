/* One office floor, two APs, three clients. Everybody downloads. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, R = node ? require('./radio.js') : root.Radio;
  const w = (x1, y1, x2, y2, db = 3) => ({ x1, y1, x2, y2, db });
  const FLOOR = { w: 80, h: 44 }, WALLS = [w(0, 18, 7, 18), w(11, 18, 26, 18), w(30, 18, 49, 18), w(53, 18, 69, 18), w(73, 18, 80, 18), w(0, 27, 11, 27), w(15, 27, 47, 27), w(51, 27, 80, 27), w(26, 0, 26, 18), w(54, 0, 54, 18), w(40, 27, 40, 44), w(8, 31, 18, 31, 10), w(18, 31, 18, 39, 10), w(18, 39, 8, 39, 10), w(8, 39, 8, 31, 10)];
  const PLACE = { near: { x: 14, y: 23 }, stairs: { x: 13, y: 35 }, behind: { x: 4, y: 41 } };
  const HOME = { AP1: { x: 20, y: 22 }, AP2: { x: 60, y: 22 }, A: { x: 23, y: 9 }, C: { x: 66, y: 32 } }, OF = { A: 'AP1', B: 'AP1', C: 'AP2' };
  const SEED = 30, POWER = { high: 17, low: 8 }, CLIENT = 15, WINDOW = 5000, LONG = 1e6;
  function build({ power = 'high', ch = 36, width = 20, places = {}, seed = SEED } = {}) {
    const at = { ...HOME, B: PLACE.stairs, ...places }, P = {}, chan = { AP1: 36, AP2: +ch }, W = +width;
    for (const id in at) P[id] = { ...at[id], dbm: id.startsWith('AP') ? POWER[power] : CLIENT };
    const cell = id => OF[id] || id, spans = { AP1: R.span(36, W), AP2: R.span(+ch, W) }, same = R.overlap(spans.AP1, spans.AP2);
    const sig = (a, b) => R.rssi(P[a], P[b], WALLS), shares = (a, b) => cell(a) === cell(b) || same;
    const link = {}; for (const c in OF) { const s = sig(OF[c], c); link[c] = { ap: OF[c], signal: s, rate: sig(c, OF[c]) >= R.SENSE ? R.best(s, W) : null }; }
    const send = { AP1: [], AP2: [] }; for (const c of ['A', 'B', 'C']) if (link[c].rate) send[OF[c]].push({ to: c, rate: link[c].rate });
    const o = { send, hears: (a, b) => shares(a, b) && sig(b, a) >= R.SENSE, clash: (f, t, x, r) => shares(t, x) && sig(f, t) - sig(x, t) < R.margin(r.mcs) };
    const long = R.contend({ ...o, until: LONG, seed }), log = long.log.filter(x => x.a < WINDOW);
    return { P, W, ch: chan, spans, same, sig, link, log, draws: long.draws.filter(d => d.t < WINDOW), hear: same && o.hears('AP1', 'AP2'), share: R.share(long.log, LONG), T: WINDOW };
  }
  const f = n => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10), us = n => n.toLocaleString('en-US') + ' µs', and = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);
  function say(m, t) {
    const on = m.log.filter(x => x.a <= t && t < x.b), data = on.filter(x => x.kind === 'data');
    if (t >= m.T) {
      const g = c => f(m.share[c]?.mbps || 0), L = m.link;
      const first = !L.B.rate ? `B is too weak to connect, so AP1 has only A to serve. In a full second A gets ${g('A')} Mb/s and C gets ${g('C')}.` : `In a full second A gets ${g('A')} Mb/s, B gets ${g('B')} and C gets ${g('C')}.`;
      return first + (L.B.rate && L.A.rate && L.A.rate.mbps > 2 * L.B.rate.mbps && Math.abs(m.share.A.mbps - m.share.B.mbps) < 2 ? ` A could do ${L.A.rate.mbps}, but AP1 takes turns by frame, and B’s frames use ${Math.round(100 * m.share.B.time)}% of the time.` : '') + (m.same ? (m.hear ? ' Both APs share one channel, so the second AP adds coverage and no speed.' : ' The APs share a channel but can’t hear each other, so both send at once.') : ' The APs use different channels, so neither slows the other.');
    }
    if (data.length > 1) { const bad = data.filter(x => x.lost); return `${and(data.map(x => `${x.from} sends to ${x.to}`))}, at the same time. ` + (m.same ? (m.hear ? 'Both counted down to the same slot. ' : 'They share a channel but can’t hear each other. ') + (bad.length ? `${and(bad.map(x => x.to))} can’t separate the two signals, so ${bad.length > 1 ? 'both frames are' : 'that frame is'} lost.` : 'Each client hears its own AP much louder, so both frames arrive.') : 'They use different channels, so that is fine.'); }
    if (data.length) {
      const x = data[0], o = x.from === 'AP1' ? 'AP2' : 'AP1', len = x.b - x.a, quick = m.link.A.rate && x.to === 'B' ? R.dataTime(m.link.A.rate) : 0;
      return `${x.from} sends ${x.retry ? 'the frame again' : 'a frame'} to ${x.to} at ${x.rate.mbps} Mb/s. It takes ${us(len)}.` + (quick && quick < len / 2 ? ` The same bytes to A take ${us(quick)}.` : '') + (x.lost ? ` ${x.hit.includes(o) ? `${o} talks into it, and ` : ''}${x.to} can’t read it.` : m.hear ? ` ${o} hears it and has to wait.` : '');
    }
    const soon = m.log.find(x => x.kind === 'ack' && x.a > t && x.a - R.SIFS <= t);
    if (on.length || soon) { const x = on[0] || soon; return `${x.from} got the frame and says so.` + (m.log.some(y => y.kind === 'ack' && y.a < x.a) ? '' : ` The acknowledgment is short, but it goes at ${R.ackRate(x.rate)} Mb/s so that everyone nearby can read it.`); }
    const lost = m.log.filter(x => x.kind === 'data' && x.b <= t).pop();
    if (lost && lost.lost && t < lost.b + 60) return `No acknowledgment comes. That is the only way ${lost.from} learns that the frame was lost, so it will try again after a longer random wait.`;
    const up = {}; for (const d of m.draws) if (d.t <= t && d.fire > t) up[d.who] = d; for (const id in up) if (m.log.some(x => x.from === id && x.a > up[id].t && x.a <= t)) delete up[id];
    const l = Object.values(up).sort((a, b) => a.who < b.who ? -1 : 1);
    if (!l.length) return 'Nobody sends.';
    const again = m.log.some(x => x.b <= t), min = Math.min(...l.map(d => d.fire)), win = l.filter(d => d.fire === min), slots = n => `${n} slot${n === 1 ? '' : 's'}`;
    return (again ? 'The air is free, and the countdown goes on. ' : `The air is free. Each AP waits ${R.AIFS} µs and then counts down a random number of 9 µs slots. `) + (l.length > 1 && !m.hear ? `${and(l.map(d => `${d.who} has ${slots(d.left)}`))}. They don’t hear each other, so each counts for itself.` : l.length === 1 ? `${l[0].who} has ${slots(l[0].left)} to go.` : `${and(l.map(d => `${d.who} has ${slots(d.left)}`))}, so ${win.length > 1 ? 'both will start together' : `${win[0].who} goes first`}.`);
  }
  /* Playback speed at time t. Frames run to scale. An acknowledgment or a countdown is too short to read, so it is stretched to `least` seconds. */
  function pace(m, t, us) {
    if (m.log.some(x => x.kind === 'data' && x.a <= t && t < x.b)) return 1;
    const data = m.log.filter(x => x.kind === 'data'), prev = Math.max(0, ...data.filter(x => x.b <= t).map(x => x.b)), k = m.log.find(x => x.kind === 'ack' && x.a === prev + R.SIFS);
    const [a, b, least] = k && t < k.b ? [prev, k.b, m.log.some(x => x.kind === 'ack' && x.a < k.a) ? 1.8 : 5.5] : [k ? k.b : prev, Math.min(m.T, ...data.filter(x => x.a > t).map(x => x.a)), prev ? 3.5 : 7];
    return Math.min(1, Math.max(0.05, (b - a) / us / least));
  }
  const api = { FLOOR, WALLS, PLACE, HOME, OF, WINDOW, build, say, pace, f };
  if (node) module.exports = api; else root.Airtime = api;
})(typeof self !== 'undefined' ? self : this);
