/* A tracked default route, probe by probe: what moves the route, when, and how long traffic is lost. No drawing code.
   Same network and addresses as Statics.float(), with timers to choose and a repair at the end. */
(function (root) {
  const TARGET = '10.0.99.1', FIRST = 2, FAULT = 3, RTT = 0.04, SLOW = 0.7, THRESHOLD = 0.2;
  const PATH = { R2: ['A', 'R1', 'S1', 'R2', 'R4', 'B'], R3: ['A', 'R1', 'R3', 'R4', 'B'] };
  const FAULTS = ['hop', 'beyond', 'lost', 'loop', 'target', 'slow'];
  const num = x => String(Math.round(x * 10) / 10), secs = x => `${num(x)} second${num(x) === '1' ? '' : 's'}`;
  /* o = { fault, every: 5 | 10 | 60, timeout: 1 | 5, by: 'reach' | 'state', down, up }. All times are in seconds.
     hop: R2 dies. beyond: the path behind R2 dies. loop: the same, and the probe isn't pinned. lost: one reply is lost.
     target: R4 stops answering pings but forwards. slow: answers take 700 ms. */
  function run(o) {
    const every = +o.every, timeout = +o.timeout, down = +o.down, up = +o.up, loop = o.fault === 'loop', breaks = ['hop', 'beyond', 'loop'].includes(o.fault);
    const q = [], notes = [], routes = [{ t: 0, via: 'R2' }], probes = [], track = [{ t: 0, state: 'Up' }], pings = [];
    let k = 0, now = 0, trackUp = true, rawUp = true, timer = null, fixed = Infinity, end = Infinity, moved = 0, failed = 0;
    const at = (t, fn) => { q.push({ t, k: k++, fn }); q.sort((a, b) => a.t - b.t || a.k - b.k); };
    const say = text => { const l = notes[notes.length - 1]; if (l && Math.abs(l.t - now) < 0.01) l.text = text; else notes.push({ t: now, text }); };
    const via = () => routes[routes.length - 1].via, mark = state => { if (track[track.length - 1].state !== state) track.push({ t: now, state }); };
    const bad = t => t >= FAULT && t < fixed, tail = every === 60 ? 14 : 5;
    say(`The default route goes through R2. R1 pings ${TARGET} on R4 every ${every} seconds, ${loop ? 'and nothing pins the probe to that path, so it follows the routing table' : 'and a host route pins the probe to the path through R2'}. The first probe is answered, and the track object is up.`);
    if (o.fault !== 'lost') at(FAULT, () => say({
      hop: 'R2 loses power. S1 stands between them, so R1’s port stays up and the route stays with it. All traffic is lost until a probe fails and the track object believes it.',
      beyond: 'The link between R2 and R4 fails, inside the provider’s network. R2 is alive and would answer a ping, but nothing gets past it. All traffic is lost until a probe fails and the track object believes it.',
      loop: 'The link between R2 and R4 fails, inside the provider’s network. All traffic is lost until a probe fails and the track object believes it.',
      target: 'Somebody tightens control-plane policing on R4, and R4 stops answering pings to itself. It still forwards everything. Users notice nothing, but the next probe will.',
      slow: 'The provider’s network fills up. Answers now take 700 ms instead of 40. Users find it slow, but nothing is lost.' }[o.fault]));

    /* The object changes at the end of its delay. */
    const change = (ok, why) => {
      trackUp = ok; mark(ok ? 'Up' : 'Down'); timer = null; routes.push({ t: now, via: ok ? 'R2' : 'R3' });
      if (!ok) {
        moved++;
        say(why + (moved > 1 ? 'The track object goes down and the backup takes over again. This goes on until somebody repairs the path or pins the probe.' : {
          lost: 'The track object goes down, and everybody moves to the backup because of one lost packet. Nothing was wrong with the primary.',
          target: 'The track object goes down, and everybody moves to the backup. The primary was fine all along: only the target had stopped answering.',
          slow: 'The track object goes down and the traffic moves to the backup, which is faster now.' }[o.fault] || `The track object goes down, the primary route leaves the table and the backup through R3 goes in. Traffic was lost for ${secs(now - FAULT)}.`));
        if (loop && routes.length > 5) end = now + tail;
      } else {
        say(why + (loop ? 'The primary route returns, and it is as broken as before. Traffic is lost again, and only the next failed probe will show it.' : 'The track object goes up and the primary route returns. Nothing is lost, because both paths work now.'));
        if (loop ? routes.length > 4 : true) end = now + tail;
      }
    };
    const result = (p, ok) => {
      p.done = now; p.good = ok; if (!ok) failed++;
      const slow = o.fault === 'slow' && p.rtt === SLOW;
      if (ok === rawUp) { if (slow && ok && !failed && p.n === 2) say(`Probe 2 came back after 700 ms. That is over the threshold of 200 ms, but the object tracks reachability, and any answer within the timeout is good enough. The route stays.`); return; }
      rawUp = ok; const wait = ok ? up : down;
      if (trackUp === ok) { timer = null; mark(ok ? 'Up' : 'Down'); return say(`Probe ${p.n} is answered before the down delay ends. The track object never changed, so the route didn’t move. This is what the delay is for.`); }
      const what = ok ? (loop ? `Probe ${p.n} is answered, but it went through R3, because the default route points there now. R1 takes that as proof that the primary works again.` : `Probe ${p.n} is answered${o.fault === 'slow' ? ' in 40 ms' : ''}. The primary path looks good.`)
        : slow ? `Probe ${p.n} came back after 700 ms, over the threshold of 200 ms. The object tracks state, so a late answer counts as a failure.` : `Probe ${p.n} has waited ${secs(timeout)} without an answer, so it counts as failed.`;
      if (!wait) return change(ok, what + ' ');
      mark(ok ? 'Up soon' : 'Down soon'); const id = (timer = {});
      say(what + (ok ? ` The up delay of ${secs(up)} starts.` : ` The track object starts its down delay of ${secs(down)}.`));
      at(now + wait, () => { if (timer === id) change(ok, ''); });
    };
    const send = n => at(FIRST + (n - 1) * every, () => {
      const v = loop ? via() : 'R2', p = { n, t: now, via: v, rtt: RTT }; probes.push(p);
      p.dies = o.fault === 'lost' ? (n === 2 ? 'reply' : null) : !bad(now) ? null : breaks && v === 'R2' ? (o.fault === 'hop' ? 'R2' : 'R4') : o.fault === 'target' ? 'target' : null;
      p.ok = !p.dies; if (o.fault === 'slow' && bad(now)) p.rtt = SLOW;
      if (p.dies === 'reply') say('R4 answers probe 2, and the reply is lost on the way back. One packet among many, and the path is fine.');
      const late = p.rtt > THRESHOLD && o.by === 'state';
      at(now + (p.ok ? p.rtt : timeout), () => result(p, p.ok && !late));
      /* Repair the fault shortly after the first probe that finds the backup in use. */
      if (!loop && o.fault !== 'lost' && via() === 'R3' && fixed === Infinity) { fixed = now + 1; at(fixed, () => say({ hop: 'R2 is back. R1 doesn’t know that yet, and nobody suffers, because the backup works.', beyond: 'The link behind R2 is repaired. R1 doesn’t know that yet, and nobody suffers, because the backup works.', target: 'R4 answers pings again. R1 will find out with the next probe.', slow: 'The provider’s network has room again. R1 will find out with the next probe.' }[o.fault])); }
      if (n < 40) send(n + 1);
    });
    send(1);
    const cap = FIRST + 3 * every + Math.min(3, every / 2);
    while (q.length) {
      const e = q[0], calm = routes.length === 1 && !timer && !q.some(x => x.t < cap && x.t > now) ? cap : Infinity;
      if (e.t > end || (routes.length === 1 && !timer && e.t > cap && calm)) break;
      q.shift(); now = e.t; e.fn();
    }
    if (end === Infinity) end = cap;
    const cut = l => l.filter(x => x.t < end), R = cut(routes), windows = [];
    R.forEach((r, i) => { const a = Math.max(r.t, FAULT), b = Math.min(R[i + 1]?.t ?? end, fixed); if (breaks && r.via === 'R2' && b > a) windows.push({ a, b }); });
    const viaAt = t => R.filter(r => r.t <= t + 1e-6).pop().via, gap = every === 60 ? 8 : every === 10 ? 2 : 1;
    for (let t = 0.5, n = 1; t < end; t += gap, n++) { const v = viaAt(t), ok = !windows.some(w => t >= w.a && t < w.b); pings.push({ n, t, via: v, ok }); }
    const lostBy = t => windows.reduce((s, w) => s + Math.max(0, Math.min(t, w.b) - w.a), 0), last = (l, t) => l.filter(x => x.t <= t + 1e-6).pop();
    /* One round of the flapping: out to the primary and back. */
    const cycle = loop && R.length > 3 ? { lost: R[3].t - R[2].t, len: R[3].t - R[1].t } : null;
    return { o, every, timeout, down, up, breaks, loop, end, fixed, gap, routes: R, probes: cut(probes), track: cut(track), pings, notes: cut(notes), windows, loss: lostBy(end), moves: R.filter(r => r.via === 'R3').length, cycle, worst: every + timeout + down, bad, lostBy,
      via: viaAt, note: t => last(notes, t).text, watch: t => last(cut(track), t), moved: t => R.some(r => r.t > 0 && r.t <= t + 1e-6 && t - r.t < 2.5) };
  }
  /* For the comparison: the same fault with one timer changed. */
  const sweep = o => [...[5, 10, 60].map(v => ({ key: 'every', v, name: `Probe every ${v} s` })), ...[0, 6, 15].map(v => ({ key: 'down', v, name: v ? `Down delay ${v} s` : 'No down delay' }))].map(x => ({ ...x, on: +o[x.key] === x.v, m: run({ ...o, [x.key]: x.v }) }));
  const api = { TARGET, FIRST, FAULT, RTT, SLOW, THRESHOLD, PATH, FAULTS, run, sweep, num };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StaticTrack = api;
})(typeof self !== 'undefined' ? self : this);
