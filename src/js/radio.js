/* Radio: how strong a signal is, how fast a frame goes, and who may send. No drawing here.
   Places are {x, y} in metres. Walls are {x1, y1, x2, y2, db}. Times are whole microseconds. */
(function (root) {
  const SIFS = 16, SLOT = 9, AIFS = SIFS + 3 * SLOT, SENSE = -82, GOOD = -67, NOISE = -95, FIRST = { 2.4: 40.1, 5: 46.7, 6: 48.4 };
  /* One spatial stream, 802.11ac, long guard interval. need20 is the minimum sensitivity in the standard for 20 MHz. */
  const RATE = { 20: [6.5, 13, 19.5, 26, 39, 52, 58.5, 65, 78], 40: [13.5, 27, 40.5, 54, 81, 108, 121.5, 135, 162, 180] };
  const NEED = [-82, -79, -77, -74, -70, -66, -65, -64, -59, -57];
  const need = (mcs, width) => NEED[mcs] + (width === 40 ? 3 : 0);

  const crosses = (a, b, w) => { const s = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x), c = { x: w.x1, y: w.y1 }, d = { x: w.x2, y: w.y2 }; return s(a, b, c) * s(a, b, d) < 0 && s(c, d, a) * s(c, d, b) < 0; };
  /* Free space for the first metre: 46.7 dB at 5.2 GHz, 40.1 at 2.4 and 48.4 at 6. Set `first` on the sender for another band. Then 30 dB for each tenfold distance, plus the walls on the way. */
  const loss = (a, b, walls = []) => (a.first ?? FIRST[5]) + 30 * Math.log10(Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))) + walls.reduce((n, w) => n + (crosses(a, b, w) ? w.db : 0), 0);
  const rssi = (from, to, walls) => Math.round(from.dbm - loss(from, to, walls));
  /* The outline inside which `from` is at least `level` strong. Loss only grows along a ray, so bisection finds the edge. */
  const contour = (from, level, walls, n = 180) => Array.from({ length: n }, (_, i) => {
    const t = (2 * Math.PI * i) / n + 0.003, at = r => ({ x: from.x + r * Math.cos(t), y: from.y + r * Math.sin(t) });
    let lo = 0, hi = 120; for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2; if (from.dbm - loss(from, at(m), walls) >= level) lo = m; else hi = m; }
    return at(lo);
  });
  const pick = (signal, width) => { let m = -1; RATE[width].forEach((_, i) => { if (signal >= need(i, width)) m = i; }); return m < 0 ? null : { mcs: m, mbps: RATE[width][m], width }; };
  /* An AP set to 40 MHz still sends single frames at 20 MHz to a client that is too weak for more. */
  const best = (signal, width) => { const n = pick(signal, 20), w = width === 40 ? pick(signal, 40) : null; return w && w.mbps > n.mbps ? w : n; };
  /* The signal must beat the interference by as much as the rate needs over noise in the sensitivity table. */
  const margin = mcs => NEED[mcs] + 86;

  const MPDU = 1554;
  const dataTime = r => 40 + 4 * Math.ceil((16 + 8 * (MPDU + 4 + 2) + 6) / (r.mbps * 4));
  const ackRate = r => (r.mbps >= 24 ? 24 : r.mbps >= 12 ? 12 : 6);
  const ackTime = r => 20 + 4 * Math.ceil((16 + 14 * 8 + 6) / (ackRate(r) * 4));

  /* Listen before talk, event by event.
     send: {AP1: [{to, rate}]}. hears(a, b): does a hold back while b sends? clash(from, to, other, rate): does `other` ruin the frame at `to`? */
  function contend({ send, hears, clash, until, seed = 7 }) {
    let s = seed; const rnd = n => (s = (s * 1103515245 + 12345) % 2147483648, Math.floor((s / 2147483648) * n));
    const N = {}, q = [], air = [], log = [], draws = [];
    const at = (t, fn) => { let i = q.length; while (i && q[i - 1].t > t) i--; q.splice(i, 0, { t, fn }); };
    const wait = (n, t) => { if (n.own || n.busy) return; n.from = Math.max(t, n.nav) + AIFS; n.fire = n.from + n.left * SLOT; const v = ++n.v; draws.push({ t, who: n.id, left: n.left, fire: n.fire }); at(n.fire, now => { if (n.v === v) go(n, now); }); };
    const hold = (n, t) => { if (n.own || n.fire <= t) return; if (t > n.from) n.left -= Math.floor((t - n.from) / SLOT); n.v++; };
    const start = (x, t) => { x.a = t; x.hit = air.map(o => o.from); for (const o of air) o.hit.push(x.from); air.push(x); log.push(x); for (const id in N) if (id !== x.from && hears(id, x.from)) { const n = N[id]; if (!n.busy++) hold(n, t); } };
    const stop = (x, t, nav) => { air.splice(air.indexOf(x), 1); x.lost = x.hit.some(o => o === x.to || clash(x.from, x.to, o, x.rate)); for (const id in N) if (id !== x.from && hears(id, x.from)) { const n = N[id]; n.busy--; n.nav = Math.max(n.nav, t + nav); wait(n, t); } };
    const next = (n, ok, t) => {
      if (ok) { n.cw = 15; n.tries = 0; n.i++; n.seq++; } else if (++n.tries > 6) { n.cw = 15; n.tries = 0; n.i++; n.seq++; } else n.cw = Math.min(1023, 2 * n.cw + 1);
      n.left = rnd(n.cw + 1); n.own = false; wait(n, t);
    };
    const go = (n, t) => {
      const f = n.list[n.i % n.list.length], x = { kind: 'data', from: n.id, to: f.to, rate: f.rate, seq: n.seq, retry: n.tries > 0, b: t + dataTime(f.rate) }, more = SIFS + ackTime(f.rate);
      n.own = true; start(x, t);
      at(x.b, () => { stop(x, x.b, more);
        if (x.lost) return at(x.b + more + SLOT, u => next(n, false, u));
        const k = { kind: 'ack', from: f.to, to: n.id, rate: f.rate, b: x.b + more };
        at(x.b + SIFS, () => start(k, x.b + SIFS)); at(k.b, () => { stop(k, k.b, 0); next(n, !k.lost, k.b); }); });
    };
    for (const id in send) N[id] = { id, list: send[id], busy: 0, nav: 0, own: false, v: 0, cw: 15, tries: 0, i: 0, seq: 100, left: rnd(16) };
    for (const id in N) if (N[id].list.length) wait(N[id], 0); else N[id].own = true;
    while (q.length && q[0].t < until) { const e = q.shift(); e.fn(e.t); }
    return { log: log.map(x => ({ ...x, lost: !!x.lost })), draws };
  }
  /* What each client gets: megabits per second delivered, and the share of the time its frames use. */
  const share = (log, T) => { const o = {}; for (const x of log) { const c = x.kind === 'data' ? x.to : x.from, r = (o[c] ||= { mbps: 0, time: 0, sent: 0, lost: 0 }); if (x.b > T) continue; r.time += (x.b - x.a) / T; if (x.kind === 'data') { r.sent++; if (x.lost) r.lost++; } else if (!x.lost) r.mbps += 12000 / T; } return o; };

  /* 5 GHz channels as [lowest, highest] 20 MHz channel in use. 40 MHz always joins fixed pairs: 36+40, 44+48. */
  const span = (ch, width) => { if (width === 20) return [ch, ch]; const lo = 36 + 8 * Math.floor((ch - 36) / 8); return [lo, lo + 4]; };
  const overlap = (a, b) => a[0] <= b[1] && b[0] <= a[1];

  const api = { SIFS, SLOT, AIFS, SENSE, GOOD, NOISE, FIRST, RATE, MPDU, loss, rssi, contour, pick, best, margin, dataTime, ackRate, ackTime, contend, share, span, overlap };
  if (typeof module !== 'undefined') module.exports = api; else root.Radio = api;
})(typeof self !== 'undefined' ? self : this);
