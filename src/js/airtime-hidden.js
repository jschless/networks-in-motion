/* Two clients upload to one AP. The model decides who hears whom, and what RTS/CTS and CTS-to-self change. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, R = node ? require('./radio.js') : root.Radio;
  const w = (x1, y1, x2, y2, db = 3) => ({ x1, y1, x2, y2, db });
  const FLOOR = { w: 80, h: 44 }, WALLS = [w(0, 14, 18, 14), w(62, 14, 80, 14), w(10, 14, 10, 44), w(70, 14, 70, 44), w(26, 36, 54, 36), w(26, 36, 26, 44), w(54, 36, 54, 44), w(34, 18, 46, 18, 10), w(46, 18, 46, 31, 10), w(46, 31, 34, 31, 10), w(34, 31, 34, 18, 10)];
  const HOME = { AP1: { x: 40, y: 9 }, A: { x: 22, y: 27 } }, PLACE = { behind: { x: 58, y: 27 }, near: { x: 15.5, y: 16 } };
  const SEED = 16, BASIC = 6, MAX = 5484, PRE = 40, SUB = R.MPDU + 6;
  /* Airtime of an 802.11ac frame with n packets, and of an old-style control frame. */
  const dataTime = (r, n) => PRE + 4 * Math.ceil((16 + 8 * SUB * n + 6) / (r.mbps * 4)), ctlTime = (bytes, mbps) => 20 + 4 * Math.ceil((16 + 8 * bytes + 6) / (mbps * 4));
  const fits = (r, want) => { let n = want; while (n > 1 && dataTime(r, n) > MAX) n--; return n; };
  const RTS = ctlTime(20, BASIC), CTS = ctlTime(14, BASIC), ackTime = (r, n) => (n > 1 ? ctlTime(32, R.ackRate(r)) : R.ackTime(r));

  function contend({ list, sig, protect, until, seed }) {
    let s = seed; const rnd = n => { s = (s + 0x6d2b79f5) | 0; let z = Math.imul(s ^ (s >>> 15), 1 | s); z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z; return Math.floor((((z ^ (z >>> 14)) >>> 0) / 4294967296) * n); };
    const N = {}, q = [], air = [], log = [], draws = [], hears = (a, b) => a !== b && sig(b, a) >= R.SENSE;
    const at = (t, fn) => { let i = q.length; while (i && q[i - 1].t > t) i--; q.splice(i, 0, { t, fn }); };
    const wait = (n, t) => { if (n.own || n.busy) return; n.from = Math.max(t, n.nav) + R.AIFS; n.fire = n.from + n.left * R.SLOT; const v = ++n.v; draws.push({ t, who: n.id, left: n.left, fire: n.fire }); at(n.fire, now => { if (n.v === v) go(n, now); }); };
    const hold = (n, t) => { if (n.own || n.fire <= t) return; if (t > n.from) n.left -= Math.floor((t - n.from) / R.SLOT); n.v++; };
    const start = (x, t) => { x.a = t; x.hit = air.slice(); for (const o of air) o.hit.push(x); air.push(x); log.push(x); for (const id in N) if (hears(id, x.from) && !N[id].busy++) hold(N[id], t); };
    /* Does any other signal spoil the stretch from a to b at the receiver? */
    const spoiled = (x, to, a, b, mcs) => x.hit.some(o => o.a < b && a < o.b && (o.from === to || (sig(o.from, to) >= R.NOISE && sig(x.from, to) - sig(o.from, to) < R.margin(mcs))));
    const stop = (x, t) => {
      air.splice(air.indexOf(x), 1);
      if (x.kind === 'data') { const step = (x.b - x.a - PRE) / x.seqs.length, dead = spoiled(x, x.to, x.a, x.a + PRE, 0); x.got = dead ? [] : x.seqs.filter((_, i) => !spoiled(x, x.to, x.a + PRE + i * step, x.a + PRE + (i + 1) * step, x.rate.mcs)); x.lost = !x.got.length; }
      else x.lost = x.to !== x.from && spoiled(x, x.to, x.a, x.b, 0);
      for (const id in N) if (hears(id, x.from)) { const n = N[id]; n.busy--;
        const reads = !x.hit.some(o => o.from === id || hears(id, o.from)) && sig(x.from, id) >= (x.kind === 'data' ? R.margin(x.rate.mcs) - 86 : R.SENSE);
        if (reads && x.to !== id) n.nav = Math.max(n.nav, t + x.dur); wait(n, t); }
    };
    const next = (n, ok, t) => { if (ok) { n.cw = 15; n.tries = 0; } else if (++n.tries > 6) { n.cw = 15; n.tries = 0; n.pend = []; } else n.cw = Math.min(1023, 2 * n.cw + 1); n.left = rnd(n.cw + 1); n.own = false; wait(n, t); };
    const put = (x, then) => { start(x, x.a); at(x.b, () => { stop(x, x.b); then(x); }); };
    const go = (n, t) => {
      n.own = true; while (n.pend.length < n.count) n.pend.push(n.seq++);
      const r = n.rate, seqs = n.pend.slice(), D = dataTime(r, seqs.length), K = ackTime(r, seqs.length), G = R.SIFS, id = n.id, base = { rate: r, n: seqs.length };
      const data = a => put({ ...base, kind: 'data', from: id, to: 'AP1', a, b: a + D, dur: G + K, seqs, retry: n.tried }, x => {
        n.tried = x.got.length < seqs.length;
        if (x.lost) return at(x.b + G + K + R.SLOT, u => next(n, false, u));
        at(x.b + G, u => put({ ...base, kind: 'ack', from: 'AP1', to: id, a: u, b: u + K, dur: 0, seqs, got: x.got }, k => { if (!k.lost) n.pend = n.pend.filter(z => !x.got.includes(z)); next(n, !k.lost, k.b); }));
      });
      const later = 2 * G + D + K;
      if (protect === 'rts') put({ ...base, kind: 'rts', from: id, to: 'AP1', a: t, b: t + RTS, dur: G + CTS + G + later - G }, x => {
        if (x.lost) return at(x.b + G + CTS + R.SLOT, u => next(n, false, u));
        at(x.b + G, u => put({ ...base, kind: 'cts', from: 'AP1', to: id, a: u, b: u + CTS, dur: later }, k => (k.lost ? next(n, false, k.b + R.SLOT) : at(k.b + G, data))));
      });
      else if (protect === 'self') put({ ...base, kind: 'cts', from: id, to: id, a: t, b: t + CTS, dur: later }, k => at(k.b + G, data));
      else data(t);
    };
    for (const l of list) N[l.id] = { ...l, busy: 0, nav: 0, own: false, v: 0, cw: 15, tries: 0, pend: [], tried: false, left: rnd(16) };
    for (const id in N) wait(N[id], 0);
    while (q.length && q[0].t < until) { const e = q.shift(); e.fn(e.t); }
    return { log: log.map(({ hit, ...x }) => ({ ...x, lost: !!x.lost, clash: hit.map(o => o.from) })), draws };
  }

  const and = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]), us = n => n.toLocaleString('en-US') + ' µs', f = n => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);
  function build({ protect = 'none', count = 1, places = {}, seed = SEED } = {}) {
    const at = { ...HOME, B: PLACE.behind, ...places }, P = {}; for (const id in at) P[id] = { ...at[id], dbm: id === 'AP1' ? 17 : 15 };
    const memo = {}, sig = (a, b) => (memo[a + b] ??= R.rssi(P[a], P[b], WALLS)), link = {};
    for (const c of ['A', 'B']) { const s = sig(c, 'AP1'), rate = sig('AP1', c) >= R.SENSE ? R.pick(s, 20) : null; link[c] = { signal: s, rate, n: rate ? fits(rate, +count) : 0 }; }
    const LONG = +count > 1 ? 2e7 : 5e6; /* Long enough that luck evens out between the two. */
    const list = ['A', 'B'].filter(c => link[c].rate).map((id, i) => ({ id, rate: link[id].rate, count: link[id].n, seq: 100 + 400 * i }));
    const long = contend({ list, sig, protect, until: LONG, seed }), T = +count > 1 ? 14000 : 3600, log = long.log.filter(x => x.a < T);
    const tally = l => Object.fromEntries(['A', 'B'].map(c => { const d = l.filter(x => x.kind === 'data' && x.from === c && x.got), sent = d.reduce((n, x) => n + x.seqs.length, 0), got = d.reduce((n, x) => n + x.got.length, 0); return [c, { mbps: (got * 12000) / LONG, loss: sent ? 1 - got / sent : 0 }]; }));
    const share = tally(long.log), bare = protect === 'none' ? share : tally(contend({ list, sig, protect: 'none', until: LONG, seed }).log);
    /* What AP1 hears as a busy channel, itself included. */
    let busy = 0, end = 0; for (const x of long.log) { const b = Math.min(LONG, x.b); if (b > end) { busy += b - Math.max(end, x.a); end = b; } }
    const m = { P, link, log, draws: long.draws.filter(d => d.t < T), all: long.log, share, bare, busy: busy / LONG, hear: sig('A', 'B') >= R.SENSE && sig('B', 'A') >= R.SENSE, protect, count: +count, T, sig };
    m.cues = []; for (const t of [...new Set([0, ...log.flatMap(x => [x.a, x.b]).filter(t => t < T), T])].sort((a, b) => a - b)) { const text = say(m, t), l = m.cues[m.cues.length - 1]; if (!l || l.text !== text) m.cues.push({ t, text }); }
    return m;
  }
  /* The sentence that starts at t, where t is the start or the end of a frame. */
  function say(m, t) {
    const L = m.link, on = m.log.filter(x => x.a <= t && t < x.b), both = L.A.rate && L.B.rate, first = k => !m.log.some(x => x.kind === k && x.a < t), oth = c => (c === 'A' ? 'B' : 'A');
    if (t >= m.T) {
      if (!both) return `${['A', 'B'].filter(c => !L[c].rate).join(' and ')} is too weak to use AP1. Drag it closer.`;
      const pc = Math.round(100 * Math.max(m.share.A.loss, m.share.B.loss)), sum = o => o.A.mbps + o.B.mbps, gain = sum(m.share) - sum(m.bare), head = `On average, A gets ${f(m.share.A.mbps)} Mb/s and B gets ${f(m.share.B.mbps)}. `;
      if (m.hear) return head + (m.protect === 'none' ? 'They hear each other and take turns. Only when both count down to the same slot is something lost.' : gain > 0.2 ? 'They hear each other, but sometimes both start in the same slot. That now costs a short RTS and not a long frame, so RTS and CTS pay for themselves.' : `They hear each other anyway, so the extra ${m.protect === 'rts' ? 'RTS and CTS cost' : 'CTS costs'} more than ${m.protect === 'rts' ? 'they bring' : 'it brings'}.`);
      return head + (m.protect === 'rts' ? `The CTS from AP1 keeps the hidden client quiet, ${pc ? `and at most ${pc}% of the packets fail` : 'and almost nothing is lost'}.` : `Up to ${pc}% of the packets fail and have to go again${m.protect === 'self' ? ', because each CTS reaches only those who could hear the sender anyway' : ''}.`);
    }
    const data = on.filter(x => x.kind === 'data');
    if (data.length === 2) { const y = data.reduce((a, b) => (b.a > a.a ? b : a)), same = data[0].a === data[1].a; return (same ? 'Both start in the same slot. ' : `${y.from} starts while ${oth(y.from)} is still sending${m.hear ? '' : ', because it can’t hear it'}. `) + (data.every(x => x.lost) ? 'AP1 hears both at once and can read neither.' : data.some(x => x.got?.length === x.seqs.length) ? `AP1 hears ${data.find(x => x.got?.length === x.seqs.length).from} much louder and can still read that one.` : 'AP1 can read only the packets that don’t overlap.'); }
    const mix = on.length === 2;
    if (mix && on.every(x => x.kind === 'rts')) return `Both ask at nearly the same time, and AP1 can read neither RTS. That costs about ${us(RTS)} and not a whole frame.`;
    if (mix) {
      const [z, y] = on.sort((a, b) => a.a - b.a), name = x => (x.kind === 'data' ? 'a frame' : x.kind === 'ack' ? 'an acknowledgment' : (x.kind === 'rts' ? 'an ' : 'a ') + x.kind.toUpperCase()), ap = on.find(x => x.from === 'AP1'), c = on.find(x => x.from !== 'AP1');
      if (ap) return `AP1 sends ${name(ap)} and can’t listen at the same time, so it misses ${name(c)} from ${c.from}.`;
      return `${y.from} sends ${name(y)} while ${z.from} is still sending ${name(z)}. ${m.hear ? 'Both counted down to the same slot.' : 'Neither knows about the other, and they overlap at AP1.'}`;
    }
    const x = on[0];
    if (x) {
      if (x.a < t && !(x.kind === 'data' && m.log.some(y => y !== x && y.kind === 'data' && y.b === t))) return m.cues[m.cues.length - 1].text;
      const o = oth(x.from), idle = L[o]?.rate;
      if (x.kind === 'rts') return first('rts') ? `${x.from} doesn’t send its data yet. It sends a request to send (RTS), only ${us(RTS)} long, that asks for the next ${us(x.dur)}.${m.hear ? '' : ` ${o} can’t hear it.`}` : `${x.from} asks for the air with an RTS.`;
      if (x.kind === 'cts' && x.from === 'AP1') return first('cts') ? `AP1 answers with clear to send (CTS). ${idle ? `${oth(x.to)} hears AP1, reads ${us(x.dur)} in it and stays quiet for that long.` : ''}` : `AP1 answers with a CTS, and ${oth(x.to)} stays quiet.`;
      if (x.kind === 'cts') return first('cts') ? `${x.from} sends a CTS to itself, which reserves the air for ${us(x.dur)}. ${m.hear ? `${o} hears it and stays quiet.` : `${o} is behind the concrete and doesn’t hear this one either.`}` : `${x.from} reserves the air with a CTS to itself.${m.hear ? '' : ` ${o} hears nothing.`}`;
      if (x.kind === 'ack') { const part = x.got.length < x.seqs.length; return part ? `AP1 confirms ${x.got.length} of ${x.seqs.length} packets. ${x.to} sends the others again.` : first('ack') ? `AP1 got ${x.n > 1 ? `all ${x.n} packets` : 'the frame'} and says so. ${idle ? `${oth(x.to)} hears AP1 as well.` : ''}`.trim() : `AP1 confirms ${x.n > 1 ? `all ${x.n} packets` : 'it'}.`; }
      const before = m.log.filter(y => y !== x && y.kind === 'data' && y.from !== x.from && y.b === t)[0];
      if (before) return `${before.from} has finished${before.lost ? ' and waits for an acknowledgment that never comes' : ''}. ${x.from} is still sending.`;
      const head = `${x.from} sends ${x.retry ? 'again' : x.n > 1 ? `${x.n} packets in one frame` : 'a frame'} for ${us(x.b - x.a)}. `;
      if (!idle) return head + 'Nobody else is there.';
      if (m.hear) return head + `${o} hears it and waits.`;
      const quiet = m.protect === 'rts' && m.log.some(y => y.kind === 'cts' && y.to === x.from && y.b + R.SIFS === x.a && !y.clash.length);
      return head + (quiet ? (first('data') ? `${o} hears nothing, but it knows from the CTS that the air is taken.` : `${o} keeps waiting.`) : first('data') ? `AP1 hears it, but the concrete keeps it from ${o}, so ${o} thinks the air is free and goes on counting.` : `${o} doesn’t hear it.`);
    }
    if (!both) return ['A', 'B'].some(c => L[c].rate) ? 'The air is free. The only client counts down and sends again.' : 'Neither client can reach AP1.';
    const soon = m.all.find(y => y.a > t && y.a - t <= R.SIFS && y.kind !== 'rts' && (y.kind !== 'data' || m.protect !== 'none'));
    if (soon) return m.cues.length ? m.cues[m.cues.length - 1].text : '';
    const bad = m.log.filter(y => y.b === t && y.lost).pop();
    if (bad) {
      const two = m.log.some(y => y.lost && y.kind === bad.kind && y.from === oth(bad.from) && y.b <= t && y.b > bad.a), old = m.log.some(y => y.lost && y.kind === bad.kind && y.b < bad.a);
      if (bad.kind === 'rts') return `No CTS comes back${two ? ' for either' : ''}. ${two ? 'Both wait' : `${bad.from} waits`} a random time and ${two ? 'ask' : 'asks'} again.`;
      return old ? `Again no acknowledgment${two ? ' for either' : ''}. ${two ? 'Both wait' : `${bad.from} waits`} even longer this time.` : two ? 'Neither client gets an acknowledgment, and neither knows why. Each doubles its range of random waits and tries again.' : `No acknowledgment comes, and ${bad.from} doesn’t know why. It doubles its range of random waits and tries again.`;
    }
    if (t === 0) { const d = Object.fromEntries(m.draws.filter(d => d.t === 0).map(d => [d.who, d.left])), s = n => `${n} slot${n === 1 ? '' : 's'}`; return `Both want to upload. The air is free, so A counts down ${s(d.A)} and B ${s(d.B)}. ${m.hear ? 'They hear each other, so the second one will wait.' : 'They can’t hear each other through the concrete.'}`; }
    return 'The air is free, and the countdown goes on.';
  }
  /* Playback speed at t, where `us` is the normal speed. Every sentence gets the time it takes to read. */
  function pace(m, t, us) { const i = m.cues.findLastIndex(c => c.t <= t), a = m.cues[Math.max(0, i)], b = m.cues[i + 1]; return b ? Math.min(1, (b.t - a.t) / us / (0.6 + a.text.split(' ').length * 0.19)) : 1; }
  const api = { FLOOR, WALLS, HOME, PLACE, RTS, CTS, BASIC, MAX, build, say, pace, f, dataTime, ctlTime, ackTime, fits };
  if (node) module.exports = api; else root.AirtimeHidden = api;
})(typeof self !== 'undefined' ? self : this);
