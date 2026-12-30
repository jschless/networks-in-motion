/* A fault that comes and goes: one hour, three possible faults, and what your probes and the devices record of them. No DOM. Times in seconds. */
(function (root) {
  const HOUR = 3600, START = 9 * 3600, SKEW = 90, DOWN = 6;
  const FAULTS = {
    flap: { name: 'The link flaps', out: [[497, 513], [1391, 1407], [2466, 2482]], loss: 1 },
    dup: { name: 'X has B’s address', out: [[725, 905], [2290, 2530]], loss: 1 },
    queue: { name: 'A queue overflows', out: [[600, 660], [1500, 1560], [2400, 2460], [3300, 3360]], loss: 0.25 },
  };
  const EVERY = { once: 0, minute: 60, five: 5 }, CHANGE = 1360, READ = 300;
  const during = (f, t) => FAULTS[f].out.findIndex(([a, b]) => t >= a && t < b);
  /* Every fourth packet or so meets a full queue. A fixed pattern, so that the figure always tells the same story. */
  const unlucky = n => (Math.imul(n + 3, 2654435761) >>> 0) % 4 === 0;
  function probes(f, every, kind) {
    const at = every === 'once' ? [FAULTS[f].out[0][1] + 180] : Array.from({ length: Math.floor((HOUR - 2) / EVERY[every]) + 1 }, (_, i) => 2 + i * EVERY[every]).filter(t => t < HOUR);
    return at.map((t, i) => {
      const o = during(f, t), x = o >= 0 && f === 'dup'; let result = 'ok';
      if (o >= 0) result = f === 'flap' ? 'lost' : f === 'dup' ? (kind === 'ping' ? 'ok' : 'refused') : unlucky(i) ? 'lost' : 'ok';
      return { n: i + 1, t, outage: o, result, by: result === 'lost' ? '' : x ? 'X' : 'B', ttl: x ? 125 : 61 };
    });
  }
  /* What R2 writes down, with the time that its own clock shows. */
  function log(f, slow) {
    const off = slow ? -SKEW : 0, list = [{ t: CHANGE, kind: 'change', text: '%SYS-5-CONFIG_I: Configured from console by admin on vty0 (10.0.9.5)' }];
    if (f === 'flap') for (const [a, b] of FAULTS.flap.out) list.push({ t: a, kind: 'fault', text: '%LINEPROTO-5-UPDOWN: Line protocol on Interface GigabitEthernet0/1, changed state to down' }, { t: a, kind: 'fault', text: '%OSPF-5-ADJCHG: Process 1, Nbr 10.255.0.3 on GigabitEthernet0/1 from FULL to DOWN, Neighbor Down: Interface down or detached' }, { t: a + DOWN, kind: 'fault', text: '%LINEPROTO-5-UPDOWN: Line protocol on Interface GigabitEthernet0/1, changed state to up' }, { t: b, kind: 'fault', text: '%OSPF-5-ADJCHG: Process 1, Nbr 10.255.0.3 on GigabitEthernet0/1 from LOADING to FULL, Loading Done' });
    return list.sort((x, y) => x.t - y.t).map(e => ({ ...e, stamp: e.t + off }));
  }
  /* Read by hand or by SNMP every five minutes. */
  function counters(f, t) {
    const at = Math.floor(t / READ) * READ, past = FAULTS[f].out.filter(([, b]) => b <= at).length;
    return { at, drops: 118 + (f === 'queue' ? past * 4210 : 0), resets: 2 + (f === 'flap' ? past : 0) };
  }
  const moved = (f, k) => { const a = counters(f, k * READ), b = counters(f, (k + 1) * READ); return a.drops !== b.drops || a.resets !== b.resets; };
  const mac = (f, t) => (f === 'dup' && during(f, t) >= 0 ? 'X' : 'B');
  /* Lines each record up with the outages that the probes have seen up to time t. */
  function evidence(f, every, kind, slow, t = HOUR) {
    const gap = EVERY[every] || 0, seen = FAULTS[f].out.map((o, i) => ({ i, o, hits: probes(f, every, kind).filter(p => p.t <= t && p.outage === i && p.result !== 'ok') })).filter(x => x.hits.length);
    const win = seen.map(x => [x.hits[0].t - gap - 5, x.hits.at(-1).t + gap + 5]), L = log(f, slow).filter(e => e.t <= t);
    const near = (list, pad = 0) => win.filter(([a, b]) => list.some(e => e.stamp >= a - pad && e.stamp <= b)).length;
    return { total: FAULTS[f].out.filter(([a]) => a <= t).length, seen: seen.length, log: near(L.filter(e => e.kind === 'fault')), change: near(L.filter(e => e.kind === 'change'), 60),
      counters: seen.filter(x => { const k = Math.floor((x.o[1] - 1) / READ); return (k + 1) * READ <= t && moved(f, k); }).length, arp: f === 'dup' ? seen.length : 0 };
  }
  /* The chance that probes at this rate notice one outage. For a single ping: that it falls into any outage of the hour. */
  function chance(f, every, kind) {
    const { out, loss } = FAULTS[f], L = out[0][1] - out[0][0]; if (f === 'dup' && kind === 'ping') return 0;
    if (every === 'once') return out.reduce((s, [a, b]) => s + b - a, 0) / HOUR * loss;
    const n = L / EVERY[every]; return n < 1 ? n * loss : 1 - (1 - loss) ** Math.floor(n);
  }
  const clock = t => { const s = START + Math.round(t); return [s / 3600, s / 60 % 60, s % 60].map(x => String(Math.floor(x)).padStart(2, '0')).join(':'); };
  const TOOL = { ping: 'ping', tcp: 'connection' };
  /* Moments where the narration changes. */
  function moments(f, every, kind, slow) {
    const say = (t, text) => ({ t, text }), P = probes(f, every, kind), list = [], w = TOOL[kind];
    const how = every === 'once' ? `You ${kind === 'ping' ? 'ping B' : 'open port 443 on B'} once, when the user calls.` : `A script on A ${kind === 'ping' ? 'pings B' : 'opens port 443 on B'} every ${every === 'five' ? '5 seconds' : 'minute'} and writes down the time.`;
    list.push(say(0, `The portal works. But users say that it drops “now and then”. ${how}`));
    FAULTS[f].out.forEach(([a, b], i) => {
      const hits = P.filter(p => p.outage === i && p.result !== 'ok').length, all = P.filter(p => p.outage === i).length, first = i === 0;
      if (f === 'flap') { list.push(say(a, first ? 'The link between R2 and R3 goes down. R2 writes that into its log, and nobody can reach B.' : 'The link goes down again.')); if (first) list.push(say(a + DOWN, 'The link is back after 6 seconds. OSPF needs about 10 more before R2 has a route to B again.')); }
      if (f === 'dup') list.push(say(a, first ? 'Laptop X wakes up. Somebody gave it B’s address by hand. X announces itself, and from now on R3 sends B’s packets to X. No router logs anything.' : 'X wakes up again, and R3 believes it again.'));
      if (f === 'queue') list.push(say(a, first ? 'A backup job starts and fills the link between R2 and R3. The queue overflows, and about one packet in four is dropped. The link stays up, and nothing is logged.' : 'The backup runs again, 15 minutes after the last one.'));
      const len = b - a >= 120 ? `${(b - a) / 60} minutes` : `${b - a} seconds`, end = f === 'flap' ? `Everything works again after ${len}.` : f === 'dup' ? `X goes back to sleep and B announces itself. It lasted ${len}.` : `The backup is done after ${len}.`;
      const got = every === 'once' ? 'You weren’t looking.' : hits === all && all > 1 ? `All ${all} tests in that time failed.` : hits ? (all === 1 ? 'Your one test in that time failed.' : `${hits} of your ${all} tests in that time failed.`) : !all ? 'None of your tests fell into that time.' : f === 'dup' ? `All ${all} pings got an answer, from X.` : all === 1 ? 'Your one test in that time got through.' : `All ${all} tests in that time got through.`;
      list.push(say(b, `${end} ${got}`));
    });
    if (every === 'once') list.push(say(P[0].t, `The user calls, three minutes after the first drop. Your ${w} works. “It’s fine now” is all that you can say.`));
    list.push(say(CHANGE, f === 'flap' ? 'Somebody changes the configuration of R2. Half a minute later the link will drop, so remember this line in the log.' : 'Somebody changes the configuration of R2. Nothing happens.'));
    list.push(say(HOUR, verdict(f, every, kind, slow)));
    return list.sort((x, y) => x.t - y.t);
  }
  function verdict(f, every, kind, slow) {
    const e = evidence(f, every, kind, slow), n = FAULTS[f].out.length;
    if (!e.seen) return every === 'once' ? `One test, and it worked. There were ${n} drops in this hour, and you have no time for any of them. Leave a probe running.` : f === 'dup' ? 'Not one ping failed, because X answers pings too. The TTL gives it away: 125 from X, 61 from B. Test the service, not only the address.' : `Not one of your tests failed, although there were ${n} drops. They come too rarely for that. Test more often.`;
    const few = e.seen < n ? `You caught ${e.seen} of ${n} drops. ` : n === 2 ? 'You caught both drops. ' : `You caught all ${n} drops. `, sure = e.seen === 1 ? ' One match can be chance, so wait for the next one.' : '';
    if (f === 'flap') return slow ? `${few}The log names the cause, but R2’s clock is 90 seconds slow, so no line fits. Only the counter is a hint. Synchronize the clocks first.` : `${few}Each time, the log shows the link going down. ${e.change ? 'The change by hand fits one drop only, so it was chance. ' : ''}Check the cable and the optics between R2 and R3.${sure}`;
    if (f === 'dup') return `${few}The log and the counters are silent. Only R3’s ARP entry differs, and only during the drop. Something has to record it at that moment.${sure}`;
    return `${few}The log is silent, but the output drops rise ${e.seen > 1 ? 'each time' : 'in the same five minutes'}. ${e.seen > 2 ? 'The drops come every 15 minutes, so look for a job that runs on a schedule.' : 'You need more matches to see that they come every 15 minutes.'}`;
  }
  const api = { HOUR, FAULTS, EVERY, CHANGE, READ, SKEW, DOWN, during, probes, log, counters, moved, mac, evidence, chance, clock, moments, verdict };
  if (typeof module !== 'undefined') module.exports = api; else root.TroubleFlap = api;
})(typeof self !== 'undefined' ? self : this);
