/* Signal and noise. Two models: one link step by step, and a floor of access points that need channels. No drawing here. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, R = node ? require('./radio.js') : root.Radio;
  const w = (x1, y1, x2, y2, db = 3) => ({ x1, y1, x2, y2, db });
  /* Loss over the first meter, in whole dB, so that every sum on the page can be checked by hand. */
  const FIRST = { 2.4: 40, 5: 47, 6: 48 };
  /* Two significant digits, with thousands separators. */
  const two = n => { const p = Math.pow(10, Math.floor(Math.log10(n)) - 1), v = Math.round(n / p) * p; return n >= 10 ? Math.round(v).toLocaleString('en-US') : String(+v.toPrecision(2)); };
  const watts = dbm => { let mw = Math.pow(10, dbm / 10), i = 0; const U = ['mW', 'µW', 'nW', 'pW', 'fW']; while (mw < 0.995 && i < 4) { mw *= 1000; i++; } return `${two(mw)} ${U[i]}`; };
  const times = db => (db === 0 ? '× 1' : `${db > 0 ? '×' : '÷'} ${two(Math.pow(10, Math.abs(db) / 10))}`);
  const num = n => (n < 0 ? '−' : '') + Math.abs(n), dbm = n => num(n) + ' dBm', gain = n => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n) + ' dB';

  /* The SNR that each rate needs: the standard's minimum sensitivity, read against a floor of −95 dBm. */
  const SNR = [-82, -79, -77, -74, -70, -66, -65, -64, -59, -57].map(n => n - R.NOISE);
  const rate = (snr, width = 20) => { let m = -1; SNR.forEach((n, i) => { if (i < RATE[width].length && snr >= n) m = i; }); return m < 0 ? null : { mcs: m, mbps: RATE[width][m] }; };
  /* One stream, 802.11ac, long guard interval. 20 MHz has no MCS 9. */
  const RATE = { 20: R.RATE[20], 40: R.RATE[40], 80: [29.3, 58.5, 87.8, 117, 175.5, 234, 263.3, 292.5, 351, 390] };
  const noise = width => R.NOISE + 3 * Math.log2(width / 20);

  /* 1. One link along a corridor. AP1 stands still, the phone moves. */
  const HALL = { w: 64, h: 12 }, AP = { x: 10, y: 6 }, WALLS = [w(18, 0, 18, 12), w(32, 0, 32, 12), w(48, 0, 48, 12, 10)], PHONE = 14, CH = { 2.4: 6, 5: 36, 6: 37 };
  const ANT = { built: { gain: 3, cable: 0 }, big: { gain: 6, cable: 0 }, cable: { gain: 6, cable: 3 } };
  function link({ band = 5, power = 17, ant = 'built', floor = 'quiet', dir = 'down', x = 22 } = {}) {
    const d = Math.max(1, x - AP.x), a = ANT[ant], first = FIRST[band], N = R.NOISE + (floor === 'quiet' ? 0 : 10), walls = WALLS.filter(v => v.x1 < x);
    const far = m => Math.round(30 * Math.log10(Math.max(1, m))), air = first + far(d) + walls.reduce((n, v) => n + v.db, 0);
    const way = up => { const tx = up ? PHONE : power, eirp = up ? PHONE : power - a.cable + a.gain, at = eirp - air, rx = up ? at + a.gain - a.cable : at, snr = rx - N; return { up, tx, eirp, at, rx, snr, rate: rate(snr), from: up ? 'the phone' : 'AP1', to: up ? 'AP1' : 'the phone' }; };
    const down = way(false), back = way(true), m = dir === 'down' ? down : back, other = dir === 'down' ? back : down;
    /* Every step: what it does to the level, and where it happens. Distances are meters from the sender. */
    const ev = []; let level = m.tx;
    const add = (id, db, o = {}) => { const was = level; level += db; ev.push({ id, db, was, level, ...o }); };
    add('radio', 0);
    if (!m.up && a.cable) add('cable', -a.cable);
    if (!m.up) add('antenna', a.gain);
    add('first', -first, { from: 0, to: 1 });
    let at = 1, seen = 0; const order = m.up ? [...walls].reverse() : walls;
    for (const v of order) { const to = m.up ? x - v.x1 : v.x1 - AP.x, dd = far(to) - far(at); add('wall', -dd - v.db, { from: at, to, wall: v.db, path: dd, nth: ++seen }); at = to; }
    add('arrive', far(at) - far(d), { from: at, to: d, path: far(d) - far(at) });
    if (m.up) add('antenna', a.gain); if (m.up && a.cable) add('cable', -a.cable);
    add('noise', 0); add('rate', 0); add('both', 0);
    return { band: +band, power, ant, a, floor, dir, x, d, first, far, walls, N, down, up: back, m, other, ev, ch: CH[band] };
  }
  /* Loss after m meters without walls, for drawing. The first meter falls as steeply as free space does. */
  const first = (v, m) => (m <= 1 ? v.first * Math.min(1, 1 + Math.log10(Math.max(0.02, m)) / 1.7) : v.first + 30 * Math.log10(m));
  const linkChannel = band => channels(band, { width: 20 }).find(c => c.ch === CH[band]);
  const mcs = l => (l.rate ? `MCS ${l.rate.mcs}, ${l.rate.mbps} Mb/s` : 'no rate');
  const HALF = { 11: '9 dB less halves that three times, so 11 dBm is about 13 mW', 14: '6 dB less halves that twice, so 14 dBm is 25 mW', 17: '3 dB less is half of that, so 17 dBm is 50 mW', 23: '3 dB more doubles it, so 23 dBm is 200 mW' };
  function sayLink(v, i) {
    const e = v.ev[i], m = v.m, W = m.from === 'AP1' ? 'AP1' : 'The phone', T = m.to === 'AP1' ? 'AP1' : 'The phone', left = `${dbm(e.level)} is left.`;
    switch (e.id) {
      case 'radio': return m.tx === 20 ? 'AP1’s radio puts out 20 dBm, which is 100 mW. Zero dBm is 1 mW, and every 10 dB is ten times more.' : `${W}${W === 'AP1' ? '’s radio' : ''} puts out ${m.tx} dBm. Zero dBm is 1 mW and every 10 dB is ten times more, so 20 dBm is 100 mW. ${HALF[m.tx]}.`;
      case 'cable': return m.up ? `The cable takes 3 dB from what comes in, just as it does from what goes out. ${dbm(e.level)} reaches the radio.` : `The cable to the antenna takes 3 dB. Half the power is gone before it reaches the air.`;
      case 'antenna': return m.up ? `AP1’s antenna adds ${e.db} dB here too. It collects better from the same directions in which it sends better.` : `The antenna adds ${e.db} dB. It makes no power. It takes it from above and below and sends it sideways. The result is the EIRP, ${m.eirp} dBm.`;
      case 'first': return `The first meter costs ${v.first} dB at ${v.band} GHz. The signal spreads over a growing sphere, so by far the biggest loss comes right at the start. ${left}`;
      case 'wall': return e.wall > 5 ? `Concrete at ${e.to} meters takes ${e.wall} dB. That is nine tenths of what was left. Now it is ${dbm(e.level)}.` : e.nth > 1 ? `Another thin wall at ${e.to} meters, another 3 dB. ${left}` : `After ${e.to} meters the signal has spread thinner, and a thin wall takes 3 dB more. ${left}`;
      case 'arrive': return `${T} is ${v.d} meters away, and ${dbm(e.level)} arrives. That is ${watts(e.level)}. In this building, twice the distance costs 9 dB.`;
      case 'noise': return `The noise is at ${dbm(v.N)}${v.N > R.NOISE ? ', 10 dB higher than usual' : ''}. ${num(m.rx)} minus ${num(v.N)} is ${num(m.snr)}, so the signal-to-noise ratio is ${num(m.snr)} dB.${m.snr < 0 ? ' The signal is weaker than the noise.' : ''}`;
      case 'rate': { const n = m.rate ? SNR[m.rate.mcs + 1] : 0, last = !m.rate || m.rate.mcs >= 8; return m.rate ? `${m.snr} dB is enough for ${mcs(m)}, with one stream in 20 MHz.${last ? ' This is the top rate, so a stronger signal would change nothing.' : ` The next rate needs ${n} dB.`}` : `The slowest rate needs ${SNR[0]} dB, and this is ${num(m.snr)}. ${T} can’t read the frame.`; }
      default: { const u = v.up, d = v.down, gap = d.rx - u.rx, head = `The other direction has the same losses, but ${m.up ? `AP1 sends ${d.tx} dBm` : `the phone sends only ${u.tx} dBm`}. `;
        if (!d.rate && !u.rate) return 'Neither side can read the other. The phone doesn’t show the network at all.';
        if (!u.rate) return `The phone reads AP1 at ${dbm(d.rx)}, so it shows the network. AP1 hears the phone at ${dbm(u.rx)}, which is too weak. The phone sees the network and can’t join it.`;
        if (!d.rate) return `AP1 can read the phone, but the phone can’t read AP1. More power on AP1 would help here, which is rare.`;
        return head + (gap === 0 ? `Both arrive at ${dbm(d.rx)}, so the link is balanced.` : `The phone hears ${dbm(d.rx)}, and AP1 hears ${dbm(u.rx)}. ${gap > 0 ? `${mcs(u) === mcs(d) ? `Both can use ${mcs(d)}, but the phone has less to spare.` : `That allows ${mcs(d)} down and only ${mcs(u)} up.`} The weaker direction limits the link.` : 'Here the way down is the weaker one.'}`); }
    }
  }

  /* 2. A floor with six APs. Who holds back for whom, and who only makes noise for whom? */
  const FLOOR = { w: 80, h: 44 };
  const FW = [w(0, 17, 80, 17), w(0, 27, 80, 27), w(27, 0, 27, 17), w(53, 0, 53, 17), w(27, 27, 27, 44), w(53, 27, 53, 44), w(37, 19, 43, 19, 10), w(43, 19, 43, 25, 10), w(43, 25, 37, 25, 10), w(37, 25, 37, 19, 10)];
  const HOME = { AP1: { x: 14, y: 9 }, AP2: { x: 40, y: 9 }, AP3: { x: 66, y: 9 }, AP4: { x: 14, y: 35 }, AP5: { x: 40, y: 35 }, AP6: { x: 66, y: 35 } }, IDS = Object.keys(HOME);
  const SETS = { three: [1, 6, 11], four: [1, 4, 8, 11], one: [6] };
  const run = (a, b, s) => Array.from({ length: Math.floor((b - a) / s) + 1 }, (_, i) => a + i * s), step = width => width / 5;
  /* A channel is {ch: primary, lo, hi, mhz: center}. lo and hi are its first and last 20 MHz parts. */
  function channels(band, { set = 'three', width = 20 } = {}) {
    const s = step(width), one = (lo, ch, base) => ({ ch, lo, hi: lo + s - 4, mhz: base + 5 * (lo + (s - 4) / 2), width });
    if (+band === 2.4) return SETS[set].map(ch => two4(ch));
    if (+band === 5) return [...run(36, 48, s), ...(set === 'dfs' ? [...run(52, 64, s), ...run(100, 144, s)] : []), ...run(149, width === 20 ? 165 : 161 - s + 4, s)].map(lo => one(lo, lo, 5000));
    /* In 6 GHz the first six blocks that hold a preferred scanning channel. That channel is the primary one. */
    return run(0, 5, 1).map(i => { const psc = 5 + 16 * i; return one(psc - ((psc - 1) % s), psc, 5950); });
  }
  const two4 = ch => ({ ch, lo: ch, hi: ch, mhz: 2407 + 5 * ch, width: 20 });
  /* The transmit mask of the standard for 20 MHz, in dB below the peak, d MHz from the center. Wider channels use the same shape, stretched. */
  const mask = d => { const P = [[9, 0], [11, -20], [20, -28], [30, -40]]; d = Math.abs(d); if (d <= 9) return 0; if (d >= 30) return -40; const i = P.findIndex(p => p[0] >= d), [a, y] = P[i - 1], [b, z] = P[i]; return y + ((z - y) * (d - a)) / (b - a); };
  /* How much weaker a signal is in a channel whose center is `off` MHz away. */
  const leaks = {}; const leak = (off, width = 20) => { const d = Math.abs(off) * 20 / width, k = d.toFixed(2); if (leaks[k] !== undefined) return leaks[k]; let all = 0, got = 0; for (let f = -45; f < 45; f += 0.05) { const p = Math.pow(10, mask(f) / 10); all += p; if (Math.abs(f - d) < 10) got += p; } return (leaks[k] = got ? 10 * Math.log10(all / got) : 60); };
  const ENERGY = -62;
  function plan({ band = 2.4, set = 'three', width = 20, power = 14, chan = {}, places = {} } = {}) {
    const W = +band === 2.4 ? 20 : +width, list = channels(band, { set, width: W }), P = {}, N = noise(W);
    for (const id of IDS) P[id] = { ...HOME[id], ...places[id], dbm: +power, first: FIRST[band] };
    const auto = assign(list, +band, W), c = {}; for (const id of IDS) c[id] = chan[id] || auto[id];
    const sig = (a, b) => R.rssi(P[a], P[b], FW), pairs = {};
    for (const a of IDS) for (const b of IDS) if (a !== b) { const off = c[a].mhz - c[b].mhz, s = sig(a, b), l = off ? leak(off, W) : 0, got = s - l;
      pairs[a + b] = { off, signal: s, got: Math.round(got), kind: !off ? (s >= R.SENSE ? 'waits' : 'far') : got >= ENERGY ? 'energy' : got >= N + 3 ? 'noise' : Math.abs(off) < W ? 'far' : 'free' }; }
    const holds = (a, b) => ['waits', 'energy'].includes(pairs[a + b].kind);
    return { band: +band, set, W, list, P, c, auto, pairs, holds, N, power: +power, ...measure(P, c, W, N, holds, +power), together: together(holds) };
  }
  /* The channel plan with the least interference, for the APs at their first places. Tries every combination that uses all channels when channels are scarce. */
  const memo = {};
  function assign(list, band, W) {
    const key = [band, W, list.map(c => c.ch)].join(); if (memo[key]) return memo[key];
    const lin = {}; for (const a of IDS) for (const b of IDS) if (a < b) lin[a + b] = Math.pow(10, -R.loss({ ...HOME[a], first: 0 }, HOME[b], FW) / 10);
    const n = list.length, cost = p => { let s = 0; for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) s += lin[IDS[i] + IDS[j]] * Math.pow(10, -(p[i] === p[j] ? 0 : leak(list[p[i]].mhz - list[p[j]].mhz, W)) / 10); return s; };
    let best = [0, 1, 2, 3, 4, 5].map(i => Math.floor((i * n) / 6)), low = Infinity;
    if (n < 6) for (let k = 0; k < n ** 6; k++) { const p = [0, 1, 2, 3, 4, 5].map(i => Math.floor(k / n ** i) % n); if (new Set(p).size < n) continue; const s = cost(p); if (s < low - 1e-15) { low = s; best = p; } }
    return (memo[key] = Object.fromEntries(IDS.map((id, i) => [id, list[best[i]]])));
  }
  /* The most APs that can send at once with nobody holding back for another. */
  const together = holds => { let most = 0; for (let k = 1; k < 64; k++) { const on = IDS.filter((_, i) => k & (1 << i)); if (on.length > most && on.every(a => on.every(b => a === b || (!holds(a, b) && !holds(b, a))))) most = on.length; } return most; };
  /* Walks the floor in steps of 2 meters. Each place uses its strongest AP. An AP that doesn't hold back for that AP counts as always sending. */
  function measure(P, c, W, N, holds, power) {
    const lin = d => Math.pow(10, d / 10), sum = Object.fromEntries(IDS.map(i => [i, [0, 0]])); let all = 0, good = 0, back = 0;
    for (let x = 1; x < FLOOR.w; x += 2) for (let y = 1; y < FLOOR.h; y += 2) {
      const s = Object.fromEntries(IDS.map(i => [i, P[i].dbm - R.loss(P[i], { x, y }, FW)])), a = IDS.reduce((m, i) => (s[i] > s[m] ? i : m)); all++;
      if (s[a] >= R.GOOD) good++; if (s[a] - power + PHONE >= R.GOOD) back++;
      let n = lin(N); for (const o of IDS) if (o !== a && !holds(a, o)) { const off = c[a].mhz - c[o].mhz; n += lin(s[o] - (off ? leak(off, W) : 0)); }
      const r = rate(s[a] - 10 * Math.log10(n), W); sum[a][0] += r ? r.mbps : 0; sum[a][1]++;
    }
    let carry = 0; for (const a of IDS) if (sum[a][1]) carry += sum[a][0] / sum[a][1] / (1 + IDS.filter(o => o !== a && holds(a, o)).length);
    return { good: Math.round((100 * good) / all), back: Math.round((100 * back) / all), carry: Math.round(carry / 10) * 10 };
  }
  const and = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);
  const span = c => (c.width === 20 ? `channel ${c.ch}` : `${c.width} MHz with primary channel ${c.ch}`);
  /* What happens when AP number i sends, and at i = 6 what it adds up to. */
  function sayPlan(v, i) {
    if (i >= 6) { const noisy = IDS.some(a => IDS.some(b => a !== b && v.pairs[a + b].kind === 'noise'));
      return `${v.together === 6 ? 'All six APs can send at once' : v.together === 1 ? 'Only one AP on the whole floor can send at a time' : `At most ${v.together} of the 6 APs can send at once`}. ${noisy ? 'Some channels overlap without matching, so those APs talk into each other instead of taking turns. ' : ''}${v.power > PHONE ? `AP power is ${v.power - PHONE} dB above the phone’s, so the APs reach places that can’t answer well.` : v.good < 80 ? `But only ${v.good}% of the floor has a good signal.` : `${v.good}% of the floor has a good signal.`}`; }
    const a = IDS[i], of = k => IDS.filter(o => o !== a && v.pairs[o + a].kind === k), waits = of('waits'), energy = of('energy'), hurt = of('noise'), who = l => and(l.map(o => `${o}${l.length < 3 ? ` (${dbm(v.pairs[o + a].signal)})` : ''}`)), s = l => (l.length > 1 ? '' : 's');
    let t = `${a} sends on ${span(v.c[a])}. `;
    if (waits.length) t += `${who(waits)} use${s(waits)} the same channel, hear${s(waits)} it and wait${s(waits)}. `;
    if (energy.length) t += `${who(energy)} can’t read it, but it is so loud there that ${energy.length > 1 ? 'they hold' : 'it holds'} back as well. `;
    if (hurt.length) t += `${and(hurt.map(o => `${o} on ${v.c[o].ch}`))} can’t read it and ${hurt.length > 1 ? 'don’t' : 'doesn’t'} wait. It is only noise there, and ${hurt.length > 1 ? 'they talk' : `${hurt[0]} talks`} into it.`;
    if (!waits.length && !energy.length && !hurt.length) t += i ? 'Nobody has to wait for it.' : 'No other AP is disturbed, so everybody else may send at the same time.';
    return t.trim();
  }
  const api = { FIRST, two, watts, times, dbm, gain, num, SNR, RATE, rate, noise, HALL, AP, WALLS, PHONE, CH, link, first, linkChannel, sayLink, mcs, FLOOR, FW, HOME, IDS, channels, two4, mask, leak, plan, assign, sayPlan, span };
  if (node) module.exports = api; else root.Rf = api;
})(typeof self !== 'undefined' ? self : this);
