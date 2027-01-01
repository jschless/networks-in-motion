/* Lossless Ethernet. No drawing code.
   loss(): one lost packet, by transport, as a message ladder. port(): four senders into one 100 Gb/s port, frame by frame.
   spread(): pause frames crossing a small fabric, slot by slot. */
(function (root) {
  const r1 = x => (Math.round(x * 10) / 10).toFixed(1), num = n => Math.round(n).toLocaleString('en-US');
  /* One quantum is 512 bit times. The field has 16 bits. */
  const quantaUs = (q, gbps) => (q * 512) / (gbps * 1000);
  /* Headroom for one port and one priority: what still arrives after the decision to pause. Two cable lengths, two full frames, and the time to react. */
  const headroom = (gbps, meters, frame = 9216, reactNs = 300) => (2 * meters * 5 + reactNs) * gbps / 8 + 2 * frame;
  /* Share of the line that carries new data if each loss costs `window` extra packets. */
  const useful = (p, window) => 1 / (1 + p * window);

  /* ---- One lost packet ---- */
  const FIRST = 100, COUNT = 6, SIZE = 256, TSEQ = 1001;
  function loss({ by = 'roce', lost = 'mid' }) {
    const ev = [], st = { A: 'sending', B: 'expects 1' }, got = new Set(), R = by === 'roce', gone = lost === 'mid' ? 3 : lost === 'last' ? 6 : 0;
    let tries = 0;
    const put = (e, state = {}) => { Object.assign(st, state); ev.push({ ...e, state: { ...st } }); };
    const need = () => { let n = 1; while (got.has(n)) n++; return n; };
    const data = (n, note, { drop = false, again = false, keep = true } = {}) => {
      const was = need(); if (!drop && keep) got.add(n); tries++;
      const s = drop ? {} : { B: need() > COUNT ? 'has all 6' : !keep && n > was ? `refuses ${n}` : R || n === was ? `expects ${need()}` : `holds ${n}` };
      put({ from: 'A', to: 'B', data: true, drop, label: `${again ? 'Again: ' : ''}packet ${n}`, short: `${again ? 'Again ' : 'Packet '}${n}`, pkt: { kind: R ? 'write' : 'seg', n, again }, note }, s);
    };
    const reply = (pkt, label, short, note, s) => put({ from: 'B', to: 'A', label, short, pkt, note }, s);
    const intro = R ? 'A writes 1,536 bytes straight into B’s memory, in six packets. The network cards do all of this, and the processors don’t take part.' : 'A sends the same 1,536 bytes over TCP, as NVMe/TCP does. The operating system handles every step.';
    const mid = n => (n === 1 ? intro : n === 2 ? 'Packet 2 follows at once. A doesn’t wait for answers, because that would leave the line empty.' : R ? 'Each packet arrives in order, so B writes it straight into memory and only has to remember which number comes next.' : 'Each packet arrives in order, so B only has to remember which byte comes next.');
    const last6 = 'Packet 6 is the last one, and it asks for an acknowledgment.';
    if (!gone) {
      for (let n = 1; n <= 6; n++) data(n, R && n === 6 ? last6 : mid(n));
      reply(R ? { kind: 'ack', n: 6 } : { kind: 'tack', n: 7 }, R ? 'ACK 6' : 'ACK, next is 7', 'ACK', R ? 'One acknowledgment covers the whole message. Each packet crossed the network once. This is the case that RDMA was built for.' : 'One acknowledgment covers everything. Without loss, both transports send the same number of packets.', { A: 'done' });
    } else if (R && lost === 'mid') {
      data(1, mid(1)); data(2, mid(2));
      data(3, 'A full switch queue drops packet 3. Nobody tells A or B.', { drop: true });
      data(4, 'Packet 4 arrives, but B expects 3. B can’t place it and throws it away, although it is undamaged.', { keep: false });
      reply({ kind: 'nak', n: 3 }, 'NAK: expected 3', 'NAK 3', 'B says once that it expects packet 3. Until 3 arrives, B stays silent about everything else.', { B: 'expects 3' });
      data(5, 'Packets 5 and 6 left before the NAK could reach A. B throws them away too.', { keep: false }); data(6, 'On a fast or a long link, hundreds of packets can be in flight here. All of them are wasted.', { keep: false });
      put({ note: 'The NAK has arrived. A goes back to packet 3 and repeats everything from there. This is called go-back-N.' }, { A: 'back to 3' });
      data(3, 'Packet 3 again, and this time it gets through.', { again: true });
      data(4, 'Packet 4 crosses the network a second time.', { again: true }); data(5, 'So does packet 5.', { again: true }); data(6, 'And packet 6. One loss has cost four packets.', { again: true });
      reply({ kind: 'ack', n: 6 }, 'ACK 6', 'ACK', 'B has everything. The full queue that dropped one packet had to carry four more, which is why loss under RDMA feeds itself.', { A: 'done' });
    } else if (R) {
      for (let n = 1; n <= 5; n++) data(n, mid(n));
      data(6, 'The last packet is lost. It was also the one that asks for an acknowledgment.', { drop: true });
      put({ note: 'B sees no gap, because nothing came after packet 5. It has no reason to complain, so both sides wait.' }, { B: 'waits' });
      put({ note: 'A’s timer expires. With the common setting of 14, that takes 4.096 µs × 2^14, or 67 ms. The transfer itself needed microseconds.' }, { A: 'timed out' });
      for (let n = 1; n <= 5; n++) data(n, n === 1 ? 'A has no acknowledgment for anything, so it starts again at packet 1. B has that one and ignores the copy.' : 'B has the next four as well, and ignores each copy. They still use the line and the queues on the way.', { again: true });
      data(6, 'Now packet 6 arrives, and B has the whole message.', { again: true });
      reply({ kind: 'ack', n: 6 }, 'ACK 6', 'ACK', 'Done, after about 67 ms. A storage system calls this a latency spike, and a training job with a thousand cards waits for the slowest one.', { A: 'done' });
    } else if (lost === 'mid') {
      data(1, mid(1)); data(2, mid(2));
      data(3, 'A full switch queue drops packet 3.', { drop: true });
      data(4, 'Packet 4 arrives out of order. TCP keeps it in a buffer and waits for 3.');
      reply({ kind: 'tack', n: 3, sack: [4, 4] }, 'ACK 3, has 4', 'ACK 3', 'B repeats that it expects 3. The selective acknowledgment option adds that it already has 4.');
      data(5, 'Packet 5 is kept as well.'); reply({ kind: 'tack', n: 3, sack: [4, 5] }, 'ACK 3, has 4 and 5', 'ACK 3', 'The second repeat. A still waits, because packets could simply have arrived in another order.');
      data(6, 'Packet 6 is kept.'); reply({ kind: 'tack', n: 3, sack: [4, 6] }, 'ACK 3, has 4 to 6', 'ACK 3', 'The third repeat is the classic sign of a loss. A knows exactly which packet is missing.');
      data(3, 'A sends packet 3 and nothing else. It also slows down, because TCP takes loss for congestion.', { again: true });
      reply({ kind: 'tack', n: 7 }, 'ACK, next is 7', 'ACK 7', 'B has everything. One loss has cost one packet and about one round trip.', { A: 'done' });
    } else {
      for (let n = 1; n <= 5; n++) data(n, mid(n));
      reply({ kind: 'tack', n: 6 }, 'ACK, next is 6', 'ACK 6', 'B acknowledges what has arrived so far. This alone makes A’s job easier later.');
      data(6, 'The last packet is lost, and nothing follows that could show the gap.', { drop: true });
      put({ note: 'After about two round trips and a small margin, a modern TCP stops waiting. It repeats the last packet as a probe.' }, { A: 'probes' });
      data(6, 'The probe is the missing packet itself, so the gap is closed.', { again: true });
      reply({ kind: 'tack', n: 7 }, 'ACK, next is 7', 'ACK 7', 'Done, one packet sent twice. In Linux the margin is a few milliseconds, still far less than 67.', { A: 'done' });
    }
    return { by, lost, ev, sent: tries, twice: tries - COUNT, wait: !gone ? 'none' : lost === 'mid' ? 'about one round trip' : R ? '67 ms, a common timer' : 'two round trips and a margin' };
  }

  /* ---- Four senders, one port. Times in ns, sizes in bytes ---- */
  const S4 = ['S1', 'S2', 'S3', 'S4'], GB = 100, MTU = 4096, FRAME = MTU + 62, SLOT = ((FRAME + 20) * 8) / GB, WIRE = 500, REACT = 300;
  const XOFF = 50000, XON = 40000, LIMIT = 200000, CNP_GAP = 50000, RECOVER = 55000, BURST = 32, WINDOW = 64;
  const HOWS = { drop: {}, pfc: { pfc: 1, head: 25000 }, thin: { pfc: 1, head: 8000 }, ecn: { pfc: 1, head: 25000, kmin: 60000, kmax: 160000 }, late: { pfc: 1, head: 25000, kmin: 280000, kmax: 500000 } };
  function port({ how = 'drop', flow = 'burst' }) {
    const C = HOWS[how], total = flow === 'burst' ? BURST : Infinity, END = flow === 'burst' ? 56000 : 300000;
    const s = S4.map((id, i) => ({ id, i, next: 0, hi: 0, paused: false, rate: GB, target: GB, alpha: 1, stage: 0, lastCut: -1, busy: false, stuck: null, done: null, ing: 0, stop: false, expect: 0, nak: false, lastCnp: -1e9, got: 0, acked: 0, fly: 0, back: false }));
    /* Cards don’t run in step. A tiny, repeatable unevenness keeps one sender from winning every time. */
    let rnd = 7; const jitter = () => ((rnd = (rnd * 16807) % 2147483647) % 60) - 30;
    const log = [], hist = [{ t: 0, q: 0, ing: [0, 0, 0, 0] }], drops = [], pauses = S4.map(() => []), rates = S4.map(() => [{ t: 0, r: GB }]), line = [];
    let heap = [], seq = 0, q = [], sending = null, sum = 0, acc = 0, out = 0, twice = 0, wasted = 0;
    const at = (t, fn) => { const e = { t, n: seq++, fn }; let lo = 0, hi = heap.length; while (lo < hi) { const m = (lo + hi) >> 1; if (heap[m].t < t || (heap[m].t === t && heap[m].n < e.n)) lo = m + 1; else hi = m; } heap.splice(lo, 0, e); };
    const mark = t => hist.push({ t, q: sum, ing: s.map(x => x.ing) });
    /* Nothing under way, nothing it may send and a gap at the receiver: only the timer is left. */
    const closed = x => x.next >= total || x.next >= x.acked + WINDOW;
    const check = (x, t) => { if (x.stuck === null && !x.fly && !x.back && !x.busy && closed(x) && x.expect < Math.min(total, x.hi)) { x.stuck = t; log.push({ t, kind: 'stuck', i: x.i, n: x.expect, silent: !x.nak }); } };
    const pump = (x, t) => {
      if (x.busy || x.paused || closed(x)) return check(x, t);
      const n = x.next++; if (n < x.hi) twice++; x.hi = Math.max(x.hi, n + 1); x.busy = true; x.fly++;
      at(t + SLOT + WIRE, t3 => arrive(x, n, t3));
      at(t + SLOT * (GB / x.rate) + 30 + jitter(), t2 => { x.busy = false; pump(x, t2); });
    };
    const arrive = (x, n, t) => {
      const full = C.pfc ? x.ing + FRAME > XOFF + C.head : sum + FRAME > LIMIT;
      if (full) { drops.push({ t, i: x.i, n }); log.push({ t, kind: 'drop', i: x.i, n }); x.fly--; return check(x, t); }
      x.ing += FRAME; sum += FRAME; q.push({ x, n }); mark(t);
      if (C.pfc && x.ing >= XOFF && !x.stop) { x.stop = true; log.push({ t, kind: 'pause', i: x.i }); at(t + WIRE + REACT, t2 => { x.paused = true; pauses[x.i].push({ a: t2, b: END }); }); }
      serve(t);
    };
    const serve = t => {
      if (sending || !q.length) return; const f = q.shift(); sending = f; line.push({ a: t, b: t + SLOT, i: f.x.i, n: f.n });
      let ce = false; if (C.kmin) { const p = sum <= C.kmin ? 0 : sum >= C.kmax ? 1 : (0.1 * (sum - C.kmin)) / (C.kmax - C.kmin); acc += p; if (acc >= 1) { acc -= 1; ce = true; } }
      line[line.length - 1].ce = ce; if (ce) log.push({ t, kind: 'mark', i: f.x.i, n: f.n });
      at(t + SLOT, t2 => {
        const x = f.x; x.ing -= FRAME; sum -= FRAME; sending = null; out++; mark(t2);
        if (x.stop && x.ing <= XON) { x.stop = false; log.push({ t: t2, kind: 'resume', i: x.i }); at(t2 + WIRE + REACT, t3 => { x.paused = false; const l = pauses[x.i]; if (l.length) l[l.length - 1].b = t3; pump(x, t3); }); }
        at(t2 + WIRE, t3 => deliver(x, f.n, ce, t3)); serve(t2);
      });
    };
    /* The receiver takes frames only in order. It reports a gap once and then waits for the missing frame. */
    const deliver = (x, n, ce, t) => {
      x.fly--;
      if (n === x.expect) { x.expect++; x.got++; x.nak = false; const e = x.expect; at(t + 2 * WIRE, t2 => { x.acked = Math.max(x.acked, e); pump(x, t2); }); if (x.expect === total) { x.done = t; log.push({ t, kind: 'done', i: x.i }); } }
      else { wasted++; if (n > x.expect && !x.nak) { x.nak = x.back = true; const e = x.expect; log.push({ t, kind: 'nak', i: x.i, n: e }); at(t + 2 * WIRE + REACT, t2 => { x.next = e; x.back = false; log.push({ t: t2, kind: 'back', i: x.i, n: e }); pump(x, t2); }); } }
      if (ce && t - x.lastCnp >= CNP_GAP) { x.lastCnp = t; log.push({ t, kind: 'cnp', i: x.i }); at(t + 2 * WIRE + REACT, t2 => cut(x, t2)); }
      check(x, t);
    };
    const cut = (x, t) => { x.target = x.rate; x.rate *= 1 - x.alpha / 2; x.alpha = (1 - 1 / 256) * x.alpha + 1 / 256; x.stage = 0; x.lastCut = t; rates[x.i].push({ t, r: x.rate }); log.push({ t, kind: 'cut', i: x.i, r: x.rate }); grow(x, t); };
    const grow = (x, from) => at(from + RECOVER, t => { if (x.lastCut !== from) return; x.stage++; const again = t2 => at(t2 + RECOVER, t3 => { if (x.lastCut === from) { step(x, t3); again(t3); } }); step(x, t); again(t); });
    const step = (x, t) => { x.rate = (x.rate + x.target) / 2; x.alpha *= 1 - 1 / 256; rates[x.i].push({ t, r: x.rate }); };
    s.forEach((x, i) => at(i * 20, t => pump(x, t)));
    while (heap.length && heap[0].t <= END) { const e = heap.shift(); e.fn(e.t); }
    const after = (list, t, f = x => x.t) => list.filter(x => f(x) <= t + 1e-6);
    const api = {
      how, flow, C, END, log, drops, pauses, rates, hist, line,
      level: t => { let lo = 0, hi = hist.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (hist[m].t <= t + 1e-6) lo = m; else hi = m - 1; } return hist[lo]; },
      isPaused: (i, t) => pauses[i].some(p => p.a <= t + 1e-6 && p.b > t + 1e-6),
      rate: (i, t) => after(rates[i], t).pop().r,
      doneAt: i => s[i].done, stuckAt: i => s[i].stuck,
      sum: t => ({ drops: after(drops, t).length, pauses: after(log, t).filter(e => e.kind === 'pause').length, by: S4.map((_, i) => ({ tx: after(log, t).filter(e => (e.kind === 'pause' || e.kind === 'resume') && e.i === i).length, drops: after(drops, t).filter(d => d.i === i).length })), marks: after(log, t).filter(e => e.kind === 'mark').length, cnps: after(log, t).filter(e => e.kind === 'cnp').length, carried: after(line, t, l => l.b).length, peak: Math.max(0, ...after(hist, t).map(h => h.q)) }),
      got: s.map(x => x.got), out, twice, wasted, peakIng: Math.max(...hist.flatMap(h => h.ing)), allDone: s.every(x => x.done !== null) ? Math.max(...s.map(x => x.done)) : null
    };
    api.notes = portNotes(api);
    return api;
  }
  function portNotes(m) {
    const n = [], us = t => `${r1(t / 1000)} µs`, L = k => m.log.find(e => e.kind === k), add = (t, text) => n.push({ t, text }), B = m.flow === 'burst', name = i => S4[i];
    add(0, B ? 'H asked four storage servers for data, and all four answer at once. Each sends 131 KB at 100 Gb/s, and the port to H can carry only 100.' : 'Four servers send to H without a break, each at 100 Gb/s. The port to H can carry only 100, and 300 Gb/s too much arrives.');
    add(900, `The frames reach the switch. For each one that leaves, four arrive, and the rest waits in memory.`);
    if (m.how === 'drop') {
      const d = L('drop'); add(d.t, `After ${us(d.t)} the queue has reached its limit of 200 KB. The switch drops what doesn’t fit, as Ethernet always has.`);
      const k = m.log.find(e => e.kind === 'nak' && e.t > d.t); add(k.t, `The first gap arrives at H. H sends ${name(k.i)} a NAK for frame ${k.n + 1} and throws away every later frame from ${name(k.i)}.`);
      const b = L('back'); add(b.t, `${name(b.i)} goes back to frame ${b.n + 1} and repeats everything from there. As long as the queue is full, the repeats are in danger too.`);
      const s = L('stuck'); if (s) add(s.t, s.silent ? `Everything that ${name(s.i)} sent after frame ${s.n} was dropped. Nothing arrives that could show H a gap, so ${name(s.i)} gets no NAK. It can only wait for its timer, for milliseconds, a thousand times longer than this picture.` : `${name(s.i)}’s frame ${s.n + 1} is missing for good. H reports a gap only once, and the repeat was lost too, so ${name(s.i)} can only wait for its timer. That takes milliseconds, a thousand times longer than this picture.`);
      if (!B) add(m.END * 0.55, `${['No', 'One', 'Two', 'Three', 'All four'][S4.filter((_, i) => m.stuckAt(i) !== null && m.stuckAt(i) <= m.END * 0.55).length]} of the senders wait for their timers by now. That leaves room on the port, but only because their work has stopped. Who gets through is luck.`);
      add(m.END, `${m.drops.length} frames dropped. ${m.wasted} of the ${m.out} frames that got through were thrown away by H, because they came after a gap.`);
    } else {
      const p = L('pause'), pa = m.pauses.flat().sort((a, b) => a.a - b.a)[0], c = L('mark'), cu = L('cut'), d = L('drop'), r = L('resume');
      if (c && c.t < p.t) add(c.t, `The queue has passed 60 KB. The switch still forwards everything, but it starts to set the ECN mark in some frames.`);
      if (cu && cu.t < p.t) add(cu.t, `H has seen a marked frame and sent a CNP, a congestion notification packet, to ${name(cu.i)}. ${name(cu.i)} halves its rate.`);
      add(p.t, `${name(p.i)}’s frames fill 50 KB, the pause threshold. The switch sends ${name(p.i)} a pause frame for priority 3, and the others get theirs at almost the same moment.`);
      add(pa.a, 'The senders have stopped. What they sent before the pause frame reached them is still on the cable and needs room. That room is the headroom.');
      if (d) add(d.t, `The headroom is only 8 KB and it is full. ${name(d.i)}’s frame is dropped, on a port with flow control, and the counters for PFC look perfect.`);
      else if (B || m.how !== 'pfc') add(pa.a + 700, `The last frames have landed in the headroom. Nobody lost anything.`);
      if (r && !(d && r.t < d.t)) add(r.t, `${name(r.i)}’s share is down to 40 KB. The switch sends a pause frame with time 0, which means go on.`);
      if (cu && cu.t > p.t) add(cu.t + 200, `H has seen a marked frame and sent ${name(cu.i)} a CNP, a congestion notification packet. ${name(cu.i)} cuts its rate in half${B ? ', but it has little left to send' : ''}.`);
      if (m.flow === 'long') {
        if (m.how === 'pfc') { add(40000, 'Stop and go, again and again. Each sender gets a quarter of the port on average, and nothing is lost. The queue never gets short.'); add(150000, 'Nobody has told the senders to slow down. They still try 100 Gb/s whenever they may, so the pause frames never end.'); }
        if (m.how === 'thin') add(60000, 'A few frames are lost in each round. Each loss makes RDMA go back, so this port is paused and lossy at the same time.');
        if (m.how === 'late') { add(40000, 'The ECN mark starts at 280 KB here. PFC holds the queue below that, so no frame is ever marked and no sender slows down.'); add(150000, 'Both features are on, and only one works. The sign is easy to read: pause counters rise, and the ECN counter stays at 0.'); }
        if (m.how === 'ecn') {
          const cuts = m.log.filter(e => e.kind === 'cut'), two = cuts.filter(e => e.i === 0)[1], three = cuts.filter(e => e.i === 0)[2], lastP = m.log.filter(e => e.kind === 'pause').pop();
          if (two) add(two.t, `H sends each sender at most one CNP in 50 µs, so the second cut comes now. Four times 25 Gb/s is just what the port can carry.`);
          if (lastP) add(Math.max(lastP.t + 3000, (three?.t || 0) + 14000), 'That was the last pause frame. From here on, the senders are slow enough by themselves.');
          if (three) add(three.t, 'The queue is still long, so a third cut follows. Now less arrives than leaves, and the queue gets shorter.');
          const up = m.rates[0].find(x => three && x.t > three.t + 1000); if (up) add(up.t, `No more CNPs, so each sender goes halfway back toward its old rate. It will find the limit again, with marks instead of pause frames.`);
        }
      }
      const P = m.sum(m.END);
      const end = { pfc: `Nothing was lost, with ${P.pauses} pauses.` + (B ? ' All frames arrived once, and the burst took only as long as the port needed.' : ' The price is a long queue and senders that stand still, along with everything else they have in this priority.'),
        thin: `${P.drops} frames lost in spite of ${P.pauses} pauses. Headroom has to fit the cable, the speed and the frame size.`,
        ecn: B ? `Nothing was lost. The notifications came too late for a burst this short, so PFC had to save it${P.pauses ? `, with ${P.pauses} pauses` : ''}.` : `Nothing was lost, and the ${P.pauses} pauses all came early. ECN needs time to work, and PFC covers that time.`,
        late: `Nothing was lost, but with ${P.pauses} pauses and ${P.marks} marked frames, ECN did nothing. Let it start well before PFC.` }[m.how];
      add(B ? Math.min(m.END - 1, (m.allDone || m.END - 2000) + 300) : m.END, end);
    }
    n.sort((a, b) => a.t - b.t);
    return n;
  }
  const noteAt = (notes, t) => notes.filter(x => x.t <= t + 1e-6).pop().text;

  /* ---- Pause frames in a fabric. One slot is one frame time ---- */
  const SW = ['S1', 'S2', 'L1', 'L2', 'L3', 'L4'], AT = { A: 'L1', E: 'L1', B: 'L2', C: 'L3', D: 'L4' }, OFF = 6, ON = 4, DOG = 30, SLOTS = 120;
  function spread({ what = 'slow', fix = 'none' }) {
    const loop = what === 'loop', FROM = 12, FAIL = 8, CONV = 40, dogOn = fix === 'dog';
    const flows = [{ id: 'A', to: 'C', on: t => t % 2 === 0 }, { id: 'B', to: 'C', on: t => t % 3 === 0 }, { id: 'E', to: 'D', on: t => t % 2 === 1 }];
    const cls = f => (fix === 'class' && f === 'E' ? 1 : 0);
    const hop = (sw, dst, t) => {
      /* All traffic takes S1 until its link to L3 fails. S1 then sends C's frames to L2, and L2 still sends them to S1. */
      if (AT[dst] === sw) return dst; const cut = loop && t >= FAIL && dst === 'C', conv = loop && t >= CONV && dst === 'C';
      return sw === 'S1' ? (cut ? 'L2' : AT[dst]) : sw === 'S2' ? AT[dst] : conv ? 'S2' : 'S1';
    };
    const Q = {}, held = {}, told = {}, blocked = {}, since = {}, dog = {}, turn = {}, ev = [], got = [], lostAt = [], snaps = [], k = (a, b, c) => `${a}>${b}>${c}`;
    const queue = (a, b, c) => (Q[k(a, b, c)] ||= []), sent = {}; let id = 0, pend = [];
    for (let t = 0; t <= SLOTS; t++) {
      /* Pause frames sent in the last slot take effect now. */
      for (const p of pend.splice(0)) { blocked[p.link] = p.on; since[p.link] = t; }
      if (!loop && t === FROM) { ev.push({ t, kind: 'pause', from: 'C', to: 'L3', c: 0 }); pend.push({ link: k('L3', 'C', 0), on: true }); }
      const moves = [];
      const send = (a, b, c, f) => moves.push({ a, b, c, f });
      for (const f of flows) { const c = cls(f.id); if (f.on(t) && !blocked[k(f.id, AT[f.id], c)]) { const x = { id: id++, flow: f.id, to: f.to, c, born: t }; sent[f.id] = (sent[f.id] || 0) + 1; send(f.id, AT[f.id], c, x); } }
      for (const key of Object.keys(Q)) {
        const [a, b, c] = key.split('>'); if (+c === 1 && Q[k(a, b, 0)]) continue;
        const open = [0, 1].filter(x => Q[k(a, b, x)]?.length && !blocked[k(a, b, x)]); if (!open.length) continue;
        const pick = open.length > 1 ? (turn[a + b] = 1 - (turn[a + b] || 0)) : open[0], f = Q[k(a, b, pick)].shift(); held[k(f.via, a, pick)]--; send(a, b, pick, f);
      }
      for (const { a, b, c, f } of moves) {
        if (b === f.to) { got.push({ t: t + 1, f }); continue; }
        const nx = hop(b, f.to, t + 1);
        if (dog[k(b, nx, c)]) { lostAt.push({ t: t + 1, f, at: b }); continue; }
        f.via = a; held[k(a, b, c)] = (held[k(a, b, c)] || 0) + 1; queue(b, nx, c).push(f);
      }
      /* The watchdog: a queue that has been held for too long is emptied, and what comes after it is dropped. */
      if (dogOn) for (const key of Object.keys(Q)) { const [a, b, c] = key.split('>');
        if (blocked[key] && !dog[key] && Q[key].length && t - since[key] >= DOG && !ev.some(e => e.kind === 'dog' && t - e.t < 6)) { dog[key] = true; ev.push({ t, kind: 'dog', at: a, to: b, n: Q[key].length }); for (const f of Q[key].splice(0)) { held[k(f.via, a, c)]--; lostAt.push({ t, f, at: a }); } }
        if (dog[key] && !blocked[key]) { dog[key] = false; ev.push({ t, kind: 'undog', at: a, to: b }); } }
      for (const key of Object.keys(held)) { const [a, b, c] = key.split('>');
        if (held[key] >= OFF && !told[key]) { told[key] = true; pend.push({ link: key, on: true }); ev.push({ t, kind: 'pause', from: b, to: a, c: +c }); }
        else if (held[key] <= ON && told[key]) { told[key] = false; pend.push({ link: key, on: false }); ev.push({ t, kind: 'go', from: b, to: a, c: +c }); } }
      snaps.push({ t, moves: moves.map(m => ({ a: m.a, b: m.b, c: m.c, f: m.f.id, flow: m.f.flow })), held: { ...held }, blocked: Object.fromEntries(Object.entries(blocked).filter(x => x[1])), told: { ...told }, dog: Object.keys(dog).filter(x => dog[x]), q: Object.fromEntries(Object.entries(Q).map(([a, v]) => [a, v.length])) });
    }
    /* Queues that wait for each other in a circle: each one is paused by a switch whose own way on is paused. */
    const waits = t => { const S = snaps[t], out = []; for (const key of Object.keys(S.blocked)) { const [a, b, c] = key.split('>'); if (SW.includes(a) && SW.includes(b)) out.push([a, b, c]); } return out; };
    const circle = t => { const w = waits(t), next = b => w.filter(x => x[0] === b); const seek = (path, at) => { for (const x of next(at)) { const i = path.findIndex(p => p[0] === x[0] && p[1] === x[1]); if (i >= 0) return path.slice(i); const r = path.length < 9 && seek([...path, x], x[1]); if (r) return r; } return null; }; for (const x of w) { const r = seek([x], x[1]); if (r) return r.map(y => y[0]); } return null; };
    const m = { what, fix, loop, flows, snaps, ev, got, lost: lostAt, FROM, FAIL, CONV, END: SLOTS, circle, sent: f => sent[f], arrived: (f, t, back = 1e9) => got.filter(x => x.f.flow === f && x.t <= t && x.t > t - back).length };
    m.notes = spreadNotes(m);
    return m;
  }
  function spreadNotes(m) {
    const n = [], add = (t, text) => n.push({ t, text }), first = (from, to) => m.ev.find(e => e.kind === 'pause' && e.from === from && e.to === to), both = m.fix === 'class';
    if (!m.loop) {
      add(0, 'A and B send to C, and E sends to D. Every link has room, and all the traffic is in a class that must not be lost.');
      add(m.FROM, 'C’s network card has failed in an unkind way. It sends pause frames all the time, so L3 may not send to it anymore.');
      const s = [['L3', 'S1'], ['S1', 'L1'], ['S1', 'L2'], ['L1', 'A'], ['L1', 'E']].map(([a, b]) => first(a, b));
      if (s[0]) add(s[0].t, 'L3’s memory for frames from S1 is filling up. L3 does what it has to and pauses S1.');
      if (s[1]) add(s[1].t, 'Now S1 fills up and pauses the leaves. The jam moves backward, away from its cause and toward everyone who sends.');
      if (s[3]) add(Math.max(s[3].t, s[1].t + 2), 'L1 pauses A. That much is fair, because A sends to the broken receiver.');
      if (s[4] && !both) add(Math.max(s[4].t, s[3].t + 2), 'L1 pauses E as well. E sends to D, and that path is free from end to end, but E’s frames stand in the same queue behind A’s. This is head-of-line blocking.');
      const dog = m.ev.find(e => e.kind === 'dog');
      if (dog) { add(dog.t, `The watchdog on ${dog.at} has seen its queue to ${dog.to} held for too long. It empties the queue and drops everything for ${dog.to} from now on.`); add(dog.t + 8, 'With nothing left to wait for, the pauses end one after another, back to the senders. E works again. Frames for C are lost, and that is the right choice.'); add(100, 'Lossless has become lossy on one port, on purpose. The log names the port, so you know which server to visit.'); }
      else if (both) { add(50, 'E’s traffic has a class of its own here, with its own queue and its own pause. A and B are stuck, and E doesn’t notice.'); add(95, 'This helps only traffic that you have moved to another class. Switches have buffers for only a few lossless classes.'); }
      else { add(60, 'One broken card has stopped three senders. All links are up, no frame was dropped, and every interface counter for errors reads zero.'); add(100, 'Nothing here ends by itself. To find the cause, ask each switch which port receives pauses, and go to the neighbor there. Whoever sends pauses and receives none is the cause, and here that is C.'); }
    } else {
      add(0, 'A and B send to C, and E sends to D. All three use S1. S2 is there as a second way.');
      add(m.FAIL, 'The link from S1 to L3 fails. S1 knows another way to C, through L2. But L2 hasn’t heard the news yet and still sends C’s frames to S1. Each frame goes back and forth.');
      const a = first('S1', 'L2'), b = first('L2', 'S1'), one = [a, b].filter(Boolean).sort((x, y) => x.t - y.t)[0];
      if (one) add(one.t, `Such a loop is normal for a moment after a failure, and in a lossy class it does little harm. Here nothing may be dropped, so the buffers fill, and ${one.from} pauses ${one.to}.`);
      let lock = m.END; while (lock > 0 && m.circle(lock - 1)) lock--;
      if (m.fix === 'dog') { lock = 0; while (lock < m.END && !m.circle(lock)) lock++; }
      m.lock = lock < m.END ? lock : null;
      if (m.lock !== null) add(m.lock, 'The circle is closed. L2 may not send until S1 has room, and S1 gets room only by sending to L2. Neither can ever move first. This is a deadlock.');
      add(m.CONV, 'Routing has settled, and L1 and L2 would now use S2 for C. It doesn’t help. The frames that wait stay where they are, and so do the pauses.');
      const dog = m.ev.find(e => e.kind === 'dog');
      if (dog) { add(dog.t, `The watchdog on ${dog.at} has seen its queue to ${dog.to} held for too long. It empties the queue and loses ${dog.n} frames. One gap in the circle is enough.`); add(dog.t + 9, 'The others can move again, and the pauses end. New frames for C go through S2, and all three senders work.'); add(100, 'A watchdog repairs a deadlock but doesn’t prevent it. Prevention means that no frame ever goes up twice, not even for a moment.'); }
      else if (both) { add(60, 'E’s traffic has a class of its own, so it gets past the jam. A and B are as stuck as before.'); add(95, 'Classes limit the damage. Only the watchdog, or routes that can’t loop, would deal with the cause.'); }
      else { add(62, 'All three senders stand still, although E never had anything to do with the broken link. A hop limit doesn’t help either, because it counts hops, and these frames don’t move.'); add(95, 'This lasts until somebody clears a queue, for example by shutting a port. A reboot works too and destroys the evidence.'); }
    }
    n.sort((a, b) => a.t - b.t); return n;
  }

  const api = { r1, num, quantaUs, headroom, useful, loss, FIRST, COUNT, SIZE, TSEQ, port, S4, FRAME, MTU, SLOT, XOFF, XON, LIMIT, HOWS, BURST, WIRE, noteAt, spread, SW, AT, OFF, ON, DOG, SLOTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Lossless = api;
})(typeof self !== 'undefined' ? self : this);
