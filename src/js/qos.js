/* QoS models, with no drawing code. Times are milliseconds, sizes are bytes with the Ethernet header and FCS.
   queue() sends one burst of traffic through a slow port, frame by frame, with four ways to queue it.
   bucket() runs a packet train through a policer or a shaper. path() follows the marks of one frame along a path. */
(function (root) {
  const LINK = 250, QMAX = 20, END = 240, FROM = 30, LIMIT = 50, BURST = 2000, QUANTUM = { ef: 759, app: 1518, bulk: 1518 };
  const CLS = {
    voice: { name: 'Voice', letter: 'V', size: 218, mark: 'EF', q: 'ef' }, app: { name: 'Application', letter: 'A', size: 518, mark: 'AF31', q: 'app' },
    bulk: { name: 'Backup', letter: 'B', size: 1518, mark: 'default', q: 'bulk' }, cam: { name: 'Camera', letter: 'C', size: 1518, mark: 'EF', q: 'ef' }
  };
  const HOW = { fifo: 'one queue', weighted: 'weighted queues', prio: 'priority, no limit', limit: 'priority, limited' };
  const r1 = x => (Math.round(x * 10) / 10).toFixed(1), num = x => String(Math.round(x)).replace(/\B(?=(\d{3})+$)/g, ',');

  function arrivals(load) {
    const calls = load === 'six' ? 6 : 2, out = [], add = (cls, t, flow, n) => { if (t < END) out.push({ cls, t, flow, n, size: CLS[cls].size, q: CLS[cls].q }); };
    for (let c = 0; c < calls; c++) for (let n = 0; 3 + (c * 20) / calls + n * 20 < END; n++) add('voice', 3 + (c * 20) / calls + n * 20, c + 1, n);
    for (let b = 0, n = 0; b * 20 < END; b++) for (let i = 0; i < 3; i++) add('app', 1 + b * 20 + i * 0.05, 1, n++);
    for (let b = 0, n = 0; FROM + b * 36 < END; b++) for (let i = 0; i < 8; i++) add('bulk', FROM + b * 36 + i * 0.12, 1, n++);
    if (load === 'cam') for (let b = 0, n = 0; FROM + 2 + b * 33 < END; b++) for (let i = 0; i < 6; i++) add('cam', FROM + 2 + b * 33 + i * 0.12, 1, n++);
    return out.sort((a, b) => a.t - b.t).map((p, id) => ({ ...p, id }));
  }

  /* how: fifo, weighted (deficit round robin 20:40:40), prio (strict priority, then round robin), limit (the same with a rate limit on the priority queue).
     Like IOS, the limit acts only while the port is busy. */
  function queue({ how, load }) {
    const pk = arrivals(load), Q = how === 'fifo' ? { all: [] } : { ef: [], app: [], bulk: [] }, round = [], credit = { ef: 0, app: 0, bulk: 0 };
    let free = 0, i = 0, tok = BURST, tokT = 0, now = 0;
    const waiting = () => Object.values(Q).some(q => q.length), strict = how === 'prio' || how === 'limit';
    const enter = p => {
      const q = how === 'fifo' ? 'all' : p.q;
      if (how === 'limit' && q === 'ef') {
        tok = Math.min(BURST, tok + (p.t - tokT) * LIMIT); tokT = p.t; const busy = free > p.t + 1e-9 || waiting();
        if (tok >= p.size) tok -= p.size; else if (busy) { p.drop = 'limit'; return; }
      }
      if (Q[q].length >= QMAX) { p.drop = 'full'; return; }
      p.ahead = strict && q === 'ef' ? Q.ef.length : Object.values(Q).reduce((n, x) => n + x.length, 0); p.row = q; Q[q].push(p);
      if (how !== 'fifo' && !(strict && q === 'ef') && !round.includes(q)) { round.push(q); credit[q] = round.length === 1 ? QUANTUM[q] : 0; }
    };
    /* A queue gets its credit each time its turn comes. What it can’t use for a whole frame it keeps for the next turn. */
    const pick = () => {
      if (how === 'fifo') return Q.all.shift();
      if (strict && Q.ef.length) return Q.ef.shift();
      for (;;) {
        const q = round[0], p = Q[q][0];
        if (credit[q] >= p.size) { credit[q] -= p.size; Q[q].shift(); if (!Q[q].length) { round.shift(); credit[q] = 0; if (round.length) credit[round[0]] += QUANTUM[round[0]]; } return p; }
        round.shift(); round.push(q); credit[round[0]] += QUANTUM[round[0]];
      }
    };
    while (now < END) {
      while (i < pk.length && pk[i].t <= now + 1e-9) enter(pk[i++]);
      if (waiting()) { const p = pick(); p.start = now; p.end = now + p.size / LINK; free = p.end;
        while (i < pk.length && pk[i].t < p.end - 1e-9) enter(pk[i++]);
        now = p.end;
      } else if (i < pk.length) now = pk[i].t; else break;
    }
    /* What was picked after the end hasn't happened yet. */
    const m = { how, load, pk, end: END, rows: Object.keys(Q), calls: load === 'six' ? 6 : 2 };
    m.wait = p => p.end - p.t;
    m.queued = (row, t) => pk.filter(p => p.row === row && p.t <= t + 1e-9 && !(p.start <= t + 1e-9)).sort((a, b) => a.t - b.t || a.id - b.id);
    m.wire = t => pk.find(p => p.start <= t + 1e-9 && p.end > t + 1e-9);
    m.stats = (cls, t) => {
      const all = pk.filter(p => p.cls === cls && p.t <= t + 1e-9), lost = all.filter(p => p.drop), out = all.filter(p => p.end <= t + 1e-9), d = out.map(m.wait), by = {};
      let diff = 0, k = 0; for (const p of out) { const l = by[p.flow]; if (l !== undefined) { diff += Math.abs(m.wait(p) - l); k++; } by[p.flow] = m.wait(p); }
      return { in: all.length, lost: lost.length, limit: lost.filter(p => p.drop === 'limit').length, out: out.length, waiting: all.length - lost.length - out.length, worst: d.length ? Math.max(...d) : 0, jitter: k ? diff / k : 0, bytes: out.reduce((n, p) => n + p.size, 0) };
    };
    m.notes = queueNotes(m); m.note = t => m.notes.filter(n => n.t <= t + 1e-6).pop().text;
    return m;
  }

  function queueNotes(m) {
    const { how, load, pk } = m, N = [], six = load === 'six', cam = load === 'cam', say = (t, text, rank = 1) => N.push({ t, text, rank });
    say(0, `The ${six ? 'six' : 'two'} calls and the application together need less than the link’s 2 Mb/s. Waits are short, so the choice of queue hardly matters yet.`);
    say(FROM, `The backup starts. Eight frames of 1,518 bytes arrive almost at once, and each takes 6.1 ms to send.${cam ? ' Two milliseconds later a camera does the same, and its frames are marked EF, like voice.' : ''} Now a queue forms.`);
    const near = pk.filter(p => p.cls === 'voice' && p.t > FROM + 3 && p.t < 75 && !p.drop && p.end), v = how === 'fifo' ? near[0] : near.reduce((a, b) => (m.wait(b) > m.wait(a) + 1 ? b : a));
    const peers = m.queued('ef', v.t).length - 1;
    say(v.t, how === 'fifo' ? `A voice packet joins the end of the only queue. ${v.ahead} packets are ahead of it, so it needs ${r1(m.wait(v))} ms to get out.`
      : how === 'weighted' ? (cam ? `A voice packet arrives in the EF queue, behind ${peers} packets with the same mark. It needs ${r1(m.wait(v))} ms to get out. Its own queue is the slow one.` : `Voice has its own queue, but the scheduler visits the queues in turn. This packet waits for the others’ turns and needs ${r1(m.wait(v))} ms to get out.`)
      : cam && how === 'prio' ? `This voice packet has priority, and so do the ${peers} EF packets ahead of it. It needs ${r1(m.wait(v))} ms to get out.`
      : `This voice packet goes to the front. It still waits for the frame that is already on the wire, because priority doesn’t interrupt a frame. It needs ${r1(m.wait(v))} ms to get out.`);
    const first = f => pk.find(p => p.t > v.t + 4 && p.drop && f(p));
    if (how === 'fifo') {
      const d = first(() => true); if (d) say(d.t, `The queue is full at ${QMAX} packets. Whatever arrives now is dropped, and the port doesn’t look at the mark.`);
      const w = first(p => p.cls === 'voice'); if (w) say(w.t, 'A voice packet is lost. Nobody sends it again, because it would arrive too late. The phone has to cover a gap of 20 ms.', 2);
    } else {
      const l = first(p => p.drop === 'limit'), b = first(p => p.cls === 'bulk'), e = first(p => p.drop === 'full' && p.q === 'ef');
      if (how === 'weighted' && six) say(185, 'Six calls need 523 kb/s. Their share is only 400 kb/s while the other queues are busy, so the voice queue slowly grows.', 2);
      if (l) say(l.t, `Priority traffic has used up its 400 kb/s, so the limit drops a ${l.cls === 'cam' ? 'camera frame' : 'voice packet'}. ${cam ? 'The other queues keep their turns.' : 'Six calls need 523 kb/s, and the limit can’t tell which calls came first.'}`, 2);
      if (e) { const ve = first(p => p.drop === 'full' && p.cls === 'voice'); say(e.t, `The EF queue is full, and all of it is one class. The camera’s frames push out the calls${how === 'prio' ? ', although both have priority' : ', and the other queues don’t notice'}.`, 2); if (ve) say(ve.t, 'A voice packet is lost to a full queue. The mark was right. The company it keeps was wrong.', 2); }
      if (b && !cam) say(b.t, 'The backup’s own queue is full, so it loses frames. That is the plan: TCP slows down, and nobody else is hurt.');
      if (how === 'prio' && cam) { const last = pk.filter(p => p.q !== 'ef' && p.end && p.start < 130).sort((a, x) => x.end - a.end)[0]; say(130, `The last frame of the other classes left at ${Math.round(last.end)} ms. Since then the priority queue has never been empty, so they get nothing. This is starvation.`, 4); }
    }
    if (how === 'limit' && cam) say(150, 'The calls survive here because their packets are small. When the limit refuses a frame of 1,518 bytes, there are often enough tokens left for one of 218. That is luck, not a design.', 3);
    const s = m.stats('voice', END), pc = Math.round((100 * s.lost) / s.in), a = m.stats('app', END), good = !s.lost && s.worst < 30;
    say(END, `${good ? 'The calls are fine' : s.lost ? 'The calls are damaged' : 'The calls are getting worse'}: ${s.lost ? `${pc}% of the voice packets are lost, and the` : good ? 'no loss, and the' : 'no loss yet, but the'} longest wait is ${r1(s.worst)} ms. ${how === 'prio' && cam ? 'The application is cut off as well.' : a.lost ? `The application lost ${a.lost} of ${a.in} packets.` : 'The application lost nothing.'}`, 9);
    /* Sentences too close together would hide each other. The more important one stays. */
    const out = []; for (const n of N.sort((x, y) => x.t - y.t || x.rank - y.rank)) { const l = out[out.length - 1]; if (l && n.t - l.t < 3 && l.t > 0) { if (n.rank >= l.rank) out[out.length - 1] = { ...n }; } else out.push(n); }
    return out;
  }

  /* ---- Token bucket ---- */
  const CIR = 1250, SIZE = 1500, LINE = 0.12, BEND = 38, HOLD = 10;
  function bucket({ act, depth, flow }) {
    const pk = []; if (flow === 'bursts') [2, 14, 26].forEach(t => { for (let i = 0; i < 8; i++) pk.push({ t: t + i * LINE }); }); else for (let t = 2; t < 33.9; t += 0.6) pk.push({ t });
    pk.forEach((p, i) => (p.id = i));
    const pts = [{ t: 0, v: depth }]; let tok = depth, at = 0, last = 0; const EPS = 1e-6;
    const go = t => { const full = at + (depth - tok) / CIR; if (tok < depth && full < t) pts.push({ t: full, v: depth }); tok = Math.min(depth, tok + (t - at) * CIR); at = t; };
    const spend = t => { go(t); pts.push({ t, v: tok }); tok -= SIZE; pts.push({ t, v: tok }); };
    if (act === 'shape') {
      const q = [];
      const drain = until => { while (q.length) { const need = Math.max(0, SIZE - tok) / CIR, t = Math.max(at + need, last, q[0].t); if (t > until + EPS) break; const p = q.shift(); spend(t); p.out = t; last = t + LINE; } };
      for (const p of pk) { drain(p.t); if (q.length >= HOLD) { p.drop = true; continue; } q.push(p); drain(p.t); }
      drain(BEND);
    } else for (const p of pk) { go(p.t); if (tok >= SIZE - EPS) { spend(p.t); p.out = p.t; } else if (act === 'mark') { p.out = p.t; p.marked = true; } else p.drop = true; }
    go(BEND); pts.push({ t: BEND, v: tok });
    const m = { act, depth, flow, pk, pts, end: BEND };
    m.level = t => { let a = pts[0]; for (const p of pts) { if (p.t > t + 1e-9) { return p.t === a.t ? p.v : a.v + ((p.v - a.v) * (t - a.t)) / (p.t - a.t); } a = p; } return a.v; };
    m.waiting = t => pk.filter(p => !p.drop && p.t <= t + 1e-9 && !(p.out <= t + 1e-9));
    m.sum = t => { const a = pk.filter(p => p.t <= t + 1e-9), out = a.filter(p => p.out <= t + 1e-9); return { in: a.length, green: out.filter(p => !p.marked).length, marked: out.filter(p => p.marked).length, drop: a.filter(p => p.drop).length, wait: m.waiting(t).length, worst: Math.max(0, ...out.map(p => p.out - p.t)) }; };
    m.notes = bucketNotes(m); m.note = t => m.notes.filter(n => n.t <= t + 1e-6).pop().text;
    return m;
  }
  function bucketNotes(m) {
    const { act, depth, flow, pk } = m, N = [], say = (t, text) => N.push({ t, text }), B = flow === 'bursts', D = num(depth);
    say(0, `The bucket is full with ${D} bytes of tokens. It gains 1,250 a millisecond, which is 10 Mb/s, and never holds more than ${D}.`);
    say(2, B ? `Eight packets of 1,500 bytes arrive back to back, at the line’s 100 Mb/s. Each needs 1,500 tokens to pass.` : `Packets arrive at a steady 20 Mb/s, twice what is allowed. Each needs 1,500 tokens to pass.`);
    const bad = pk.find(p => (act === 'shape' ? p.out > p.t + 0.01 : act === 'mark' ? p.marked : p.drop));
    if (bad) say(bad.t + 0.02, act === 'shape' ? `Not enough tokens for packet ${bad.id + 1}, so it waits in a queue. The shaper sends it once the bucket holds 1,500 again.` : act === 'mark' ? `Not enough tokens for packet ${bad.id + 1}. It passes, but with a new mark: AF33 instead of AF31. It takes no tokens.` : `Not enough tokens for packet ${bad.id + 1}. The policer drops it on the spot. It has no queue, so waiting isn’t an option.`);
    const lost = act === 'shape' && pk.find(p => p.drop);
    if (B) {
      const one = pk.slice(0, 8), n = f => one.filter(f).length, all = one.every(p => p.out), done = Math.max(...one.map(p => p.out || p.t));
      say(Math.max(done + 0.6, 3.6), !bad ? `The whole burst fits into the bucket, so nothing happens to it. It leaves ${num(m.level(2.85))} bytes in the bucket, which fills up again in the pause.`
        : act === 'shape' ? `All eight packets got through. The burst left as a slow, even stream, and its last packet waited ${r1(Math.max(...one.map(p => p.out - p.t)))} ms.`
        : act === 'mark' ? `${n(p => !p.marked)} packets left as AF31 and ${n(p => p.marked)} as AF33. AF33 is dropped first if a queue farther on fills up, and otherwise nothing happens.`
        : `${n(p => p.out)} packets passed and ${n(p => p.drop)} are gone. Now the line is quiet and the tokens come back, too late for this burst.`);
      say(14, all && !bad ? 'The next burst finds a full bucket and passes as well.' : `The next burst arrives. The bucket has filled up again, but it holds no more than ${D} bytes, so the pause earned nothing extra.`);
    } else {
      if (lost) say(lost.t + 0.02, `The shaper’s queue is full at ${HOLD} packets, so it drops too. Shaping absorbs a burst. It can’t absorb a sender that is always too fast.`);
      say(bad.t + 3.5, act === 'shape' ? 'The packets leave at exactly 10 Mb/s. They arrive faster than that, so the queue grows and each packet waits longer than the last.' : `The saved tokens are gone. From now on, packets pass at the rate at which tokens arrive, so every second one is ${act === 'mark' ? 're-marked' : 'dropped'}.`);
    }
    const s = m.sum(BEND);
    say(BEND, `${s.in} packets came in${B ? ', 8 Mb/s on average' : ', 20 Mb/s'}. ${s.drop ? `${s.drop} were dropped` : 'None were dropped'}${s.marked ? `, and ${s.marked} left as AF33` : ''}${act === 'shape' ? s.worst > 0.01 ? `, and the longest wait was ${r1(s.worst)} ms` : ', and none had to wait' : ''}.${act === 'drop' && B && s.drop ? ' The average is below 10 Mb/s. The bursts are what the bucket can’t hold.' : ''}`);
    return N.sort((a, b) => a.t - b.t);
  }

  /* ---- Marks along a path ---- */
  const DSCP = { 46: 'EF', 26: 'AF31', 0: 'default' };
  /* who: phone or pc. edge: what SW1 does with a mark from an access port. isp: keep, zero, or fix (zeroed, then R2 marks again). */
  function path({ who, edge, isp }) {
    const V = who === 'phone', src = V ? 'P' : 'C', dst = V ? 'Q' : 'S', name = V ? 'the call' : 'the backup', pcp = d => d >> 3, ev = [];
    let d = 46; const hop = (from, to, f, note) => ev.push({ from, to, vlan: f.vlan || 0, pcp: f.vlan ? f.pcp : null, dscp: d, ttl: f.ttl, note, queue: from.length > 1 ? (d === 46 ? 'priority' : 'default') : '' });
    hop(src, 'SW1', { vlan: V ? 20 : 0, pcp: 5, ttl: 64 }, V ? 'The phone marks its own voice twice: DSCP EF in the IP header and priority 5 in the 802.1Q tag of the voice VLAN. A mark is only a request.' : 'A PC sends a backup and has marked it EF, because a program or a user asked for it. The frame has no tag, so only the DSCP can carry a mark.');
    const was = d; if (edge === 'reset') d = 0; else if (edge === 'rule') d = V ? 46 : 0;
    hop('SW1', 'R1', { vlan: V ? 20 : 10, pcp: pcp(d), ttl: 64 }, { reset: V ? 'SW1 doesn’t trust the port and sets the DSCP to 0. The voice is now ordinary data, here and further on, until a device marks it again.' : 'SW1 doesn’t trust the port and sets the DSCP to 0. The backup is ordinary data again.',
      trust: V ? 'SW1 trusts the DSCP and leaves it alone. The frame goes into the priority queue, and SW1 writes the matching priority, 5, into the trunk’s tag.' : 'SW1 trusts the DSCP and leaves it alone, whoever sent it. The backup goes into the priority queue next to the calls.',
      rule: V ? 'SW1 ignores the mark and looks at the packet: voice VLAN, UDP, a voice port. So it writes EF itself. The result is the same, but SW1 decided it.' : 'SW1 ignores the mark and looks at the packet: it isn’t voice from the voice VLAN. So it writes DSCP 0, and the trick fails.' }[edge]);
    const q = d === 46 ? 'priority queue' : 'default queue';
    hop('R1', 'ISP', { ttl: 63 }, `R1 routes the packet, so the Ethernet frame and its tag end here. The priority in the tag is gone. The DSCP is in the IP header and survives, and R1 uses it to pick the ${q}.`);
    const before = d; if (isp !== 'keep') d = 0;
    hop('ISP', 'R2', { ttl: 62 }, isp === 'keep' ? d ? 'The provider passes the DSCP on unchanged. The contract here includes a priority queue for EF, which is something you pay for.' : 'The provider passes the DSCP on unchanged. It is 0, so the packet gets the default queue.' : before ? 'The provider sets the DSCP to 0, often called bleaching. Your mark means nothing in its network unless the contract says so, and now it is lost for your side as well.' : 'The provider sets the DSCP to 0. It was 0 already, so nothing changes.');
    if (isp === 'fix') d = V ? 46 : 0;
    hop('R2', 'SW2', { vlan: V ? 40 : 30, pcp: pcp(d), ttl: 61 }, isp === 'fix' ? (V ? 'R2 recognizes the voice by its addresses and ports and marks it EF again. That helps from here on. It can’t undo a wait in the provider’s network.' : 'R2 looks for voice by its addresses and ports. This isn’t voice, so it stays at DSCP 0.') : d ? 'R2 trusts the DSCP from its own WAN link. It puts the packet on a trunk, so there is a tag again, with a new priority made from the DSCP.' : 'R2 puts the packet on a trunk. The new tag gets priority 0, made from DSCP 0. Nobody can tell that it ever had a mark.');
    hop('SW2', dst, { vlan: V ? 40 : 0, pcp: pcp(d), ttl: 61 }, d === 46 ? `SW2 uses the priority queue for the last hop. ${V ? 'The call arrives with its mark.' : 'The backup has been treated as voice from end to end.'}` : `SW2 uses the default queue for the last hop. ${V ? 'A call can sound good like this for months, until a link on the way is full.' : 'The backup arrives as what it is.'}`);
    const hits = ev.filter(e => e.queue === 'priority').length;
    ev.push({ end: true, note: V ? (hits === 5 ? 'The call had priority at all five devices.' : `The call had priority at ${hits || 'none'} of the five devices. Look for the first hop where the DSCP changes: that device decided it.`) : hits ? `The backup had priority at ${hits === 5 ? 'all' : hits + ' of the'} five devices. Every one of its packets went ahead of a call there.` : 'The backup never got priority, although it asked for it.' });
    return { who, edge, isp, src, dst, ev, hits, V, name, was };
  }

  /* WRED: the chance of a drop for an average queue length. */
  const wred = (avg, min, max, top) => (avg < min ? 0 : avg >= max ? 1 : (top * (avg - min)) / (max - min));
  const api = { queue, bucket, path, wred, arrivals, CLS, HOW, LINK, QMAX, END, FROM, LIMIT, BURST, CIR, SIZE, BEND, HOLD, DSCP, r1, num };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Qos = api;
})(typeof self !== 'undefined' ? self : this);
