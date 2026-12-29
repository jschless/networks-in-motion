/* Watching the network. No drawing code.
   ntp() is one client and one server. incident() is one fault as syslog, SNMP and NetFlow report it. flows() is the flow cache of one router.
   Times are seconds after 10:00:00 UTC on March 3, 2026, except in ntp(), which counts milliseconds. */
(function (root) {
  const EPOCH = Date.UTC(2026, 2, 3, 10) / 1000, TWO32 = 2 ** 32, UPTIME = 41 * 86400;
  const IP = { R1: '10.0.0.1', M: '10.0.9.10', NTP: '10.0.9.123', A: '10.0.1.10', B: '10.0.2.20', C: '10.0.3.66', DNS: '10.0.2.53' };
  const num = n => Math.round(n).toLocaleString('en-US'), two = n => String(n).padStart(2, '0');
  const clock = (s, ms) => { const x = Math.round(s * 1000), d = ((x % 86400000) + 86400000) % 86400000 + 36000000; return `${two(Math.floor(d / 3600000) % 24)}:${two(Math.floor(d / 60000) % 60)}:${two(Math.floor(d / 1000) % 60)}${ms ? '.' + String(d % 1000).padStart(3, '0') : ''}`; };
  /* A length of time in milliseconds, as people say it. */
  const span = ms => { const a = Math.abs(ms); return a >= 60000 ? `${Math.floor(a / 60000)} min ${num((a % 60000) / 1000)} s` : a >= 1000 ? `${(a / 1000).toFixed(3).replace(/\.?0+$/, '')} s` : `${a} ms`; };
  const wrongBy = ms => (ms ? `${span(ms)} ${ms > 0 ? 'fast' : 'slow'}` : 'right');

  /* ---- NTP. RFC 5905: offset = ((T2 - T1) + (T3 - T4)) / 2, delay = (T4 - T1) - (T3 - T2). ---- */
  const WORK = 2, PANIC = 1000000, BAD = -45000, POLL = 64000, BEGIN = 10000;
  const measure = ([t1, t2, t3, t4]) => ({ offset: (t2 - t1 + (t3 - t4)) / 2, delay: t4 - t1 - (t3 - t2) });
  /* o = { err, out, back: ms, server: 'good' | 'none' | 'wrong', auth: 'off' | 'match' | 'differ' } */
  function ntp(o) {
    const serr = o.server === 'wrong' ? BAD : 0, ev = [], rounds = []; let err = o.err;
    const add = (t, note, x = {}) => ev.push({ t, err, note, round: rounds.length - 1, ...x }), tag = (k, v) => `${k} ${((((v % 60000) + 60000) % 60000) / 1000).toFixed(3)}`;
    const round = (at, n) => {
      const t = [at + err, at + o.out + serr, at + o.out + WORK + serr, at + o.out + WORK + o.back + err], r = { n, t, ...measure(t), synced: n > 1, err }; rounds.push(r);
      const end = at + o.out + WORK + o.back;
      add(at, n === 1 ? `R1’s clock is ${wrongBy(err)}, and R1 can’t know that. It writes its own time into a request as T1, ${clock(t[0] / 1000, 1)}.` : `${POLL / 1000} seconds later, R1 asks again. T1 now comes from the corrected clock.`, { state: { R1: tag('T1', t[0]) } });
      add(at, `The request takes ${o.out} ms. The server notes its arrival by its own clock as T2, ${clock(t[1] / 1000, 1)}.`, { from: 'R1', to: 'NTP', label: 'Request with T1', short: 'Request', ms: o.out, pkt: 'req', state: { NTP: tag('T2', t[1]) } });
      add(at + o.out, o.auth === 'differ' ? 'The digest doesn’t match what the server computes with its own key 1. Someone else’s key made it, so the server will refuse.' : `The server is ready ${WORK} ms later and stamps the reply with T3. That wait is known, so it won’t count as network delay.`, { ms: WORK, state: { NTP: tag('T3', t[2]) } });
      add(at + o.out + WORK, o.auth === 'differ' ? `The answer is a crypto-NAK: a header with key ID 0 and no digest. It takes ${o.back} ms to arrive.` : `The reply carries T1, T2 and T3 back in ${o.back} ms. R1 notes T4, ${clock(t[3] / 1000, 1)}. Now it has all four.`, { from: 'NTP', to: 'R1', label: o.auth === 'differ' ? 'Crypto-NAK' : 'Reply with T1, T2, T3', short: o.auth === 'differ' ? 'NAK' : 'Reply', ms: o.back, pkt: 'rep', state: { R1: tag('T4', t[3]) } });
      return end;
    };
    let end = round(BEGIN, 1); const r = rounds[0], gap = o.out - o.back;
    const why = o.auth === 'differ' ? 'auth' : o.server === 'none' ? 'unsynced' : Math.abs(r.offset) > PANIC ? 'panic' : null;
    if (why) add(end, { auth: 'R1 throws the answer away. Its clock stays wrong, and reach stays 0. Compare the key number, the type and the key itself, and check that the key is trusted.',
      unsynced: 'The server says that it isn’t synchronized: leap indicator 3 and stratum 0, which means 16. Its timestamps may even be right, but R1 won’t use them.',
      panic: `The offset is ${span(r.offset)}, above the panic threshold of 1000 seconds. That is more likely a fault than drift, so the reference implementation stops here. Set the clock by hand first.` }[why], { state: { R1: 'refused' }, done: 1 });
    else {
      err += r.offset;
      const left = err;
      add(end, `Offset ${span(r.offset)}${r.offset ? r.offset > 0 ? ' behind the server' : ' ahead of the server' : ''}, delay ${r.delay} ms. ` + (serr ? 'R1 corrects its clock to match a server that is 45 seconds slow. With one source, there is nothing to compare it with.'
        : gap ? `R1 assumes ${r.delay / 2} ms each way, but it was ${o.out} out and ${o.back} back. Half the difference, ${Math.abs(gap) / 2} ms, stays in the clock as an error.` : 'Both directions took equally long, so the correction is exact.'), { state: { R1: 'corrected' }, fix: 1 });
      end = round(BEGIN + POLL, 2);
      add(end, `Offset ${span(rounds[1].offset)}. ` + (left ? `NTP is satisfied, and R1 is ${wrongBy(left)}. ${serr ? 'Authentication wouldn’t help: it proves who sent the time, not that the time is right.' : 'No show command can reveal it, because both ends see only the sum of the two delays.'}` : 'R1 agrees with the server and with the true time.'), { done: 1 });
    }
    return { o, ev, rounds, why, serr, left: err };
  }

  /* ---- Time stands still while a message travels, so that it can be read. ---- */
  function schedule(ev, end, speed, hold) {
    let p = 0, t = 0; const knots = [[0, 0]];
    for (const e of ev) { p += (e.t - t) / speed; t = e.t; e.p = p; knots.push([p, t]); e.hold = hold[e.kind] || 0.9; p += e.hold; knots.push([p, t]); }
    p += (end - t) / speed; knots.push([p, end]);
    const via = (x, a, b) => { for (let i = 1; i < knots.length; i++) if (x <= knots[i][a] + 1e-9) { const [k, l] = [knots[i - 1], knots[i]], d = l[a] - k[a]; return d ? k[b] + ((x - k[a]) / d) * (l[b] - k[b]) : l[b]; } return knots[knots.length - 1][b]; };
    return { duration: p, time: x => via(x, 0, 1), at: s => via(s, 1, 0) };
  }

  /* ---- One incident, four witnesses ---- */
  const END = 360, DOWN = 100, UP = 112, F0 = 130, F1 = 245, RATE = { A: 10e6, C: 112.5e6 }, BASE = 61203480112, LATE = -1020, RETRY = 15, INACTIVE = 15;
  const overlap = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));
  const mbps = (bytes, s) => Math.round((bytes * 8) / s / 1e6);
  const pri = (facility, severity) => facility * 8 + severity;
  /* o = { what: 'flap' | 'flood', poll: s, bits: 32 | 64, lost: 'none' | 'trap' | 'inform', clock: 'right' | 'slow' }. 'trap' and 'inform' both lose what is sent first about the incident. */
  function incident(o) {
    const flap = o.what === 'flap', off = o.clock === 'slow' ? LATE : 0, inform = o.lost === 'inform', loses = o.lost !== 'none', kind = inform ? 'inform' : 'trap', ev = [];
    const aBytes = (a, b) => RATE.A * (b - a - (flap ? overlap(a, b, DOWN, UP) : 0)), cBytes = (a, b) => (flap ? 0 : RATE.C * overlap(a, b, F0, F1));
    const octets = t => BASE + aBytes(0, t) + cBytes(0, t), oper = t => (flap && t >= DOWN && t < UP ? 2 : 1), read = t => (o.bits === 32 ? octets(t) % TWO32 : octets(t));
    const uptime = t => UPTIME + t; let seq = 8120, line = 44, req = 7000; const all = [];
    const add = (t, k, x) => all.push({ t, kind: k, k: all.length, ...x });

    if (flap) for (const [t, s] of [[DOWN, 'down'], [UP, 'up']]) {
      const gone = loses && s === 'down';
      add(t, 'real', { s });
      for (const [sev, m] of [[3, `%LINK-3-UPDOWN: Interface GigabitEthernet0/1, changed state to ${s}`], [5, `%LINEPROTO-5-UPDOWN: Line protocol on Interface GigabitEthernet0/1, changed state to ${s}`]]) add(t, 'syslog', { sev, m, s, line: ++line, stamp: t + off, lost: gone });
      add(t, kind, { s, req: ++req, up: t, lost: gone });
      if (gone && inform) add(t + RETRY, kind, { s, req, up: t, again: true });
    } else { add(F0, 'real', { s: 'start' }); add(F1, 'real', { s: 'stop' }); }
    for (let t = 0; t <= END; t += o.poll) add(t, 'poll', { val: read(t), oper: oper(t), last: flap && t >= UP ? UP : flap && t >= DOWN ? DOWN : -86400 });
    const rec = (who, a, b, bytes, size) => ({ who, src: IP[who], dst: IP.B, proto: who === 'A' ? 6 : 17, sport: who === 'A' ? 51514 : 40001, dport: who === 'A' ? 445 : 9999, input: who === 'A' ? 1 : 4, output: 2, bytes, pkts: bytes / size, first: a, last: b });
    for (let t = 45; t < END; t += 60) add(t, 'flow', { recs: [rec('A', t - 60, t, aBytes(t - 60, t), 1000)], reason: 'active' });
    if (!flap) { add(F0 + 60, 'flow', { recs: [rec('C', F0, F0 + 60, cBytes(F0, F0 + 60), 1250)], reason: 'active', lost: loses }); add(F1 + INACTIVE, 'flow', { recs: [rec('C', F0 + 60, F1, cBytes(F0 + 60, F1), 1250)], reason: 'inactive' }); }
    all.sort((a, b) => a.t - b.t || a.k - b.k);

    /* What the monitoring server knows after each event. */
    const know = { syslog: 'nothing', trap: 'nothing', poll: 'first reading', flow: 'nothing' }, rates = []; let last = null, seen = null;
    for (const e of all) {
      e.now = null;
      if (e.kind === 'real') e.note = { down: 'The link between R1 and R2 fails. The monitoring server M has its own link to R1, so whatever R1 sends about it has a way out.', up: 'The link is back after 12 seconds. Two more log messages and one more notification follow.',
        start: 'Host C starts to send 900 Mb/s of UDP to B. No interface changed state and nothing broke, so R1 has nothing to log and no trap to send.', stop: 'C stops. R1 has seen the last packet, but it waits 15 quiet seconds before it calls the flow finished.' }[e.s];
      if (e.kind === 'syslog') {
        e.text = `<${pri(23, e.sev)}>${e.line}: ${off ? '*' : ''}Mar  3 ${clock(e.stamp, 1)} UTC: ${e.m}`;
        if (!e.lost) { know.syslog = `Gi0/1 ${e.s}${off ? `, stamped ${clock(e.stamp)}` : ` at ${clock(e.stamp)}`}`; e.now = 'syslog'; }
        const n = e.sev === 3 ? 'LINK-3-UPDOWN' : 'LINEPROTO-5-UPDOWN';
        e.note = e.lost ? `${n} is lost. It was one UDP packet, and neither side finds out. R1’s own buffer still has it.`
          : e.sev === 3 ? `Syslog says what happened and where: ${n}, severity 3.` + (off ? ` But R1’s clock is 17 minutes slow, so the text says ${clock(e.stamp)}. Sorted by that time, it lands before the cause.` : ' It arrives at once.') : `${n} follows, severity 5. A server that keeps only severity 4 and below would miss this one.`;
      }
      if (e.kind === 'trap' || e.kind === 'inform') {
        const n = e.s === 'down' ? 'linkDown' : 'linkUp', N = e.kind === 'trap' ? 'trap' : 'inform';
        if (!e.lost) { know.trap = `${n}, ifIndex 2${e.again ? ', late' : ''}`; e.now = 'trap'; }
        e.note = e.lost ? `The ${n} ${N} is lost too. ` + (inform ? 'But R1 is waiting for an answer to it, and none comes.' : 'A trap isn’t acknowledged, so R1 believes that it did its job.')
          : e.again ? `After ${RETRY} seconds without an answer, R1 sends the ${n} inform again, and M confirms it. It comes after linkUp, so a tool that trusts the order of arrival now shows the link as down. The uptime inside is still that of the failure.`
          : `The ${n} ${N} names the interface by number, ifIndex 2, and gives R1’s uptime, not a time of day. ${inform ? 'M confirms it.' : 'Nobody confirms it.'}`;
      }
      if (e.kind === 'poll') {
        const st = e.oper === 1 ? 'up' : 'down'; e.now = 'poll';
        if (!last) e.note = `M polls R1 every ${o.poll} seconds. One counter value says nothing yet. A rate needs two.`;
        else {
          const real = octets(e.t) - octets(last.t), d = o.bits === 32 ? ((e.val - last.val) % TWO32 + TWO32) % TWO32 : e.val - last.val;
          e.prev = last.val; e.delta = d; e.rate = mbps(d, o.poll); e.real = mbps(real, o.poll); e.wraps = o.bits === 32 ? Math.floor((last.val + real) / TWO32) : 0; e.wrong = d !== real;
          rates.push({ a: last.t, b: e.t, rate: e.rate, wrong: e.wrong }); const hit = !flap && overlap(last.t, e.t, F0, F1);
          know.poll = `${st}, ${e.rate} Mb/s`;
          e.note = e.wrong ? `The poll says ${e.rate} Mb/s, but it was ${e.real}. R1 sent ${(real / 1e9).toFixed(1)} GB in ${o.poll} seconds, and a 32-bit counter starts over after 4.3. M sees only the remainder and can’t tell.`
            : e.last > last.t && flap ? `The poll reads the interface as up. ${o.poll} seconds ago it was up too, so by status alone, nothing happened. Only ifLastChange, if anyone looks, shows that it moved.`
            : hit ? `The poll says ${e.rate} Mb/s, the average since the last one. ` + (hit < o.poll ? `C was sending for only ${hit} of those ${o.poll} seconds. ` : '') + 'It shows that the link is busy, not who is using it.'
            : e.wraps ? `The counter went back to zero since the last poll. M sees a smaller number, adds 2 to the power of 32, and gets ${e.rate} Mb/s. One wrap is harmless.` : `Status up, ${e.rate} Mb/s on average.`;
        }
        last = e;
      }
      if (e.kind === 'flow') {
        e.seq = seq++; const r = e.recs[0], mb = mbps(r.bytes, r.last - r.first), gap = !e.lost && seen !== null && e.seq !== seen + 1;
        if (!e.lost) { know.flow = r.who === 'C' || !/^C/.test(know.flow) ? `${r.who} → B, ${mb} Mb/s` : know.flow; e.now = 'flow'; seen = e.seq; }
        e.note = e.lost ? `R1 exports its first record about C, and the packet is lost. The bytes in it are gone from every report.`
          : r.who === 'C' ? (e.reason === 'active' ? `C’s flow has been open for 60 seconds, so R1 exports what it has: C to B, UDP port 9999, ${mb} Mb/s. This is the first evidence that names a sender, a minute after the start.` : `15 quiet seconds are over, and R1 exports the rest of C’s flow${loses ? '. It is the only record that M gets' : ''}: ${mb} Mb/s for ${r.last - r.first} seconds.`)
          : `R1 exports the A to B flow: ${mb} Mb/s over the last minute.` + (flap && overlap(r.first, r.last, DOWN, UP) ? ' That is less than the usual 80. NetFlow saw the hole, but not the reason.' : '');
        if (gap) e.note += ` The export sequence skipped from ${seen === e.seq ? e.seq - 2 : seen} to ${e.seq}, so M can tell that a packet is missing.`;
      }
      e.know = { ...know }; ev.push(e);
    }
    const sum = flap ? (loses && !inform ? 'M has an “up” with no “down”, polls that saw nothing, and a small dip in one flow. R1’s own log has the rest.' : loses ? 'The inform told M about the outage, 15 seconds late. Syslog has an “up” with no “down”, and no poll saw anything.' : 'Syslog and the notification caught a 12-second outage. No poll did.') + (off ? ' The syslog times need 17 minutes added before they fit the rest.' : '')
      : `Only NetFlow named C, and only polling measured the link${rates.some(r => r.wrong) ? ', wrongly' : ''}. Syslog and traps never spoke, because nothing changed state.` + (off ? ' The export header also carries R1’s slow clock, so M files the flood 17 minutes early.' : '');
    ev.push({ t: END, kind: 'end', know: { ...know }, note: sum });
    const time = schedule(ev, END, 40, { real: 1.2, syslog: 0.9, trap: 0.9, inform: 1.5, poll: 0.8, flow: 0.8, end: 0.1 });
    return { o, ev, rates, time, uptime, off, flap, octets, down: t => oper(t) === 2, flood: t => !flap && t >= F0 && t < F1 };
  }

  /* ---- A flow cache ---- */
  const STOP = 260, TEMPLATE = 150, RESTART = 70, SAMPLE = 1000;
  const TRAFFIC = [
    { id: 'backup', src: IP.A, dst: IP.B, proto: 6, sport: 51514, dport: 445, from: 5, to: 205, pps: 1000, size: 1400, text: 'a backup to B, TCP port 445' },
    { id: 'web', src: IP.A, dst: IP.B, proto: 6, sport: 51702, dport: 443, from: 25, to: 29, pps: 10, size: 700, text: 'a web page from B, TCP port 443' },
    { id: 'dns', src: IP.A, dst: IP.DNS, proto: 17, sport: 53021, dport: 53, from: 40, to: 40, pps: 1, size: 62, text: 'one DNS query, UDP port 53' }];
  /* o = { active: 60 | 1800, sample: 1 | 1000, collector: 'ready' | 'restart' } */
  function flows(o) {
    const all = []; let seq = 300;
    const total = f => (f.to === f.from ? 1 : (f.to - f.from) * f.pps), sent = (f, t) => (t < f.from ? 0 : f.to === f.from ? 1 : Math.min(total(f), Math.floor((t - f.from) * f.pps + 1e-6)));
    /* Every Nth packet is taken. Real samplers pick at random, with the same average. */
    const taken = (f, t) => Math.floor(sent(f, t) / o.sample), add = (t, kind, x) => all.push({ t, kind, k: all.length, ...x });
    add(0, 'template', {}); add(TEMPLATE, 'template', {}); if (o.collector === 'restart') add(RESTART, 'restart', {});
    const cache = [];
    for (const f of TRAFFIC) {
      add(f.from, 'data', { f });
      if (!taken(f, 1e9)) continue;
      const born = f.from + (o.sample > 1 ? o.sample / f.pps : 0); let a = born, had = 0;
      while (true) { const quiet = f.to + INACTIVE, cut = a + o.active, act = cut < f.to, b = act ? cut : quiet, n = taken(f, act ? cut : f.to) - had; had += n;
        const c = { f, a, b, start: had - n, first: a, last: act ? cut : f.to }; cache.push(c); add(b, 'flow', { f, reason: act ? 'active' : 'inactive', recs: [{ who: f.id, src: f.src, dst: f.dst, proto: f.proto, sport: f.sport, dport: f.dport, input: 1, output: 2, pkts: n, bytes: n * f.size, first: c.first, last: c.last }] });
        if (!act) break; a = cut; }
    }
    all.sort((a, b) => a.t - b.t || a.k - b.k);
    let known = false; const got = []; let waiting = 0;
    for (const e of all) {
      if (e.kind === 'template') { const had = known; known = true; e.seq = seq++; e.note = !had && e.t ? `R1 repeats its template, and M can read again. ${waiting ? `The ${waiting === 1 ? 'record' : waiting + ' records'} from before ${waiting === 1 ? 'is' : 'are'} lost unless M kept the raw bytes.` : 'Nothing arrived in between, so nothing was lost.'}` : e.t ? 'R1 repeats the template on a timer, because it can’t know whether M still has it.' : 'Before any data, R1 sends a template: which fields a record has, in which order, and how long each one is. Without it, a record is just bytes.'; }
      if (e.kind === 'restart') { known = false; e.note = 'The collector restarts and forgets the template. R1 doesn’t notice, because nothing ever comes back from a collector.'; }
      if (e.kind === 'data') { const f = e.f, n = taken(f, 1e9); e.miss = !n;
        e.note = `The first packet of ${f.text}. ` + (o.sample === 1 ? 'Its seven key fields match no entry in R1’s cache, so R1 creates one.' + (f.id === 'web' ? ' Same hosts as the backup, but another source and destination port, so it is another flow.' : '')
          : n ? 'R1 looks at only 1 packet in 1000. This flow has 1000 a second, so an entry appears after a second.' : `R1 looks at only 1 packet in 1000, and this flow has ${total(f) === 1 ? 'just one' : total(f)}. It leaves no trace.`); }
      if (e.kind === 'flow') { const r = e.recs[0]; e.seq = seq++; e.ok = known; const est = r.bytes * o.sample, len = r.last - r.first; e.est = est; e.packets = r.pkts * o.sample;
        if (known) got.push(e); else waiting++;
        e.note = (e.reason === 'active' ? 'The backup has been in the cache for 60 seconds. The active timer exports it now, although it isn’t finished, and starts a new record. '
          : e.f.id === 'backup' ? `The backup ended ${INACTIVE} seconds ago, so the inactive timer exports it. ` : `Nothing for ${INACTIVE} seconds, so the inactive timer exports the ${e.f.id === 'dns' ? 'DNS query' : 'web page'}: ${r.pkts} packet${r.pkts > 1 ? 's' : ''}. `)
          + (!known ? 'M gets the record but has no template for it, so it can’t read it.' : e.f.id === 'backup' ? `M learns of ${num(est / 1e6)} MB in ${num(len)} seconds` + (o.sample > 1 ? `, estimated as ${num(r.pkts)} sampled packets times 1000.` : '.') + (len > 100 ? ' It arrives in one lump, so many graphs show a spike that never happened.' : '') : ''); e.note = e.note.trim(); }
      e.got = got.slice(); e.known = known;
    }
    const names = [...new Set(got.map(e => e.f.id))];
    all.push({ t: STOP, kind: 'end', got: got.slice(), known, note: `M knows about ${names.length} of 3 flows${names.length ? ` and ${num(got.reduce((n, e) => n + e.est, 0) / 1e6)} of ${num(TRAFFIC.reduce((n, f) => n + total(f) * f.size, 0) / 1e6)} MB` : ''}. ${o.sample > 1 ? 'Sampling kept the volume and lost the small flows. A port scan would be just as invisible.' : waiting ? 'What was sent between the restart and the next template is a hole in every report.' : 'Every flow is there, down to a single packet.'}` });
    const time = schedule(all, STOP, 22, { template: 1, restart: 1.2, data: 1, flow: 1, end: 0.1 });
    /* The entries in R1's cache at time t, and the packets counted so far. */
    const entries = t => cache.filter(c => c.a <= t + 1e-6 && t < c.b - 1e-6).map(c => { const f = c.f, n = Math.max(1, taken(f, t) - c.start); return { f, pkts: n, bytes: n * f.size, age: t - c.a }; });
    return { o, ev: all, time, entries, cache, flowing: t => TRAFFIC.filter(f => t >= f.from && t <= f.to && f.to > f.from) };
  }

  const api = { EPOCH, UPTIME, IP, WORK, PANIC, BAD, POLL, TWO32, END, DOWN, UP, F0, F1, LATE, TEMPLATE, RESTART, TRAFFIC, STOP, num, clock, span, wrongBy, measure, ntp, pri, incident, flows, schedule };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Monitoring = api;
})(typeof self !== 'undefined' ? self : this);
