/* Two models of a stateful firewall: one firewall with zones, and two firewalls that see parts of one connection.
   The rules follow the IOS zone-based firewall. No drawing code. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const IP = { A: '10.0.1.10', B: '10.0.3.10', W: '10.0.2.80', S: '198.51.100.10', X: '198.51.100.66', FW: '203.0.113.2' };
  const HOME = { A: 'inside', B: 'inside', W: 'dmz', S: 'outside', X: 'outside', FW: 'self' };
  /* The firewall's interface that leads to each host. */
  const VIA = { A: 'A', B: 'B', W: 'W', S: 'ISP', X: 'ISP' }, IF = { A: 'Gi0/0/1', B: 'Gi0/0/2', W: 'Gi0/0/3', ISP: 'Gi0/0/0' };
  const FLOWS = { as: ['A', 'S'], aw: ['A', 'W'], sw: ['S', 'W'], sa: ['S', 'A'], wa: ['W', 'A'], ab: ['A', 'B'], self: ['S', 'FW'] };
  const POLICIES = ['none', 'inspect', 'pass', 'both'];
  const PORT = { S: 443, W: 443, A: 22, B: 22, FW: 22 }, SERVICE = { 443: 'HTTPS', 22: 'SSH', 123: 'NTP' };
  const CLIENT = 50000, name = x => (x === 'FW' ? 'FW itself' : x), bytes = p => (p.proto === 'udp' ? 76 : p.what === 'SYN' || p.what === 'SYN-ACK' ? 44 : 40);

  /* o = { who, policy, proto, unzoned: [interfaces without a zone] } */
  function zones(o) {
    const [a, b] = FLOWS[o.who], tcp = o.proto === 'tcp', port = tcp ? PORT[b] : 123, svc = SERVICE[port];
    const zone = h => (h === 'FW' ? 'self' : (o.unzoned || []).includes(VIA[h]) ? null : HOME[h]);
    const pairs = [];
    if (o.policy !== 'none' && zone(a) && zone(b)) {
      const act = o.policy === 'inspect' ? 'inspect' : 'pass', out = { src: zone(a), dst: zone(b), rules: [{ dport: port, act }] }, back = { sport: port, act: 'pass' };
      pairs.push(out);
      if (o.policy === 'both') { if (zone(a) === zone(b)) out.rules.push(back); else pairs.push({ src: zone(b), dst: zone(a), rules: [back] }); }
    }
    pairs.forEach(p => { p.name = `${p.src}-${p.dst}`.toUpperCase(); });
    let session = null, id = 0; const dropped = {}, passed = {};

    const mine = p => session && ((p.from === session.a && p.sport === session.sport && p.to === session.b && p.dport === session.dport) || (p.to === session.a && p.dport === session.sport && p.from === session.b && p.sport === session.dport));
    /* What the firewall does with one packet. Changes the session table. */
    function decide(p) {
      const s = zone(p.from), d = zone(p.to), v = { src: s, dst: d, pair: null, act: null };
      if (mine(p)) {
        const x = (session = { ...session });
        if (p.from === x.a) x.sent += bytes(p); else x.got += bytes(p);
        if (!tcp) x.state = 'open'; else if (p.what === 'ACK' && x.state === 'opening' && x.answered) x.state = 'open'; else if (p.what === 'SYN-ACK') x.answered = true; else if (p.what === 'FIN') x.state = 'closing';
        return { ...v, ok: true, by: 'session', act: 'in the table' };
      }
      if (s === null && d === null) return { ...v, ok: true, by: 'nozones', act: 'route it' };
      if (s === null || d === null) return { ...v, ok: false, by: 'mixed', act: 'drop' };
      const pair = pairs.find(x => x.src === s && x.dst === d);
      if (!pair) return s === d ? { ...v, ok: true, by: 'same', act: 'route it' } : s === 'self' || d === 'self' ? { ...v, ok: true, by: 'self', act: 'allow' } : { ...v, ok: false, by: 'nopair', act: 'drop' };
      v.pair = pair.name;
      const rule = pair.rules.find(r => (r.dport ? r.dport === p.dport : r.sport === p.sport));
      if (!rule) { dropped[pair.name] = (dropped[pair.name] || 0) + 1; return { ...v, ok: false, by: 'class', act: 'drop' }; }
      if (rule.act === 'pass') { passed[pair.name] = { n: (passed[pair.name]?.n || 0) + 1, bytes: (passed[pair.name]?.bytes || 0) + bytes(p) }; return { ...v, ok: true, by: 'pass', act: 'pass' }; }
      if (tcp && p.what !== 'SYN') return { ...v, ok: false, by: 'notsyn', act: 'drop' };
      session = { id: ++id, a: p.from, b: p.to, sport: p.sport, dport: p.dport, proto: o.proto, state: 'opening', answered: false, sent: bytes(p), got: 0, pair: pair.name };
      return { ...v, ok: true, by: 'new', act: 'inspect' };
    }

    /* ---- The story ---- */
    const steps = []; let t = 0;
    const cond = () => ({ memo: steps.some(e => e.v?.by === 'pass'), session, dropped: { ...dropped }, passed: { ...passed } });
    const packet = (from, to, what, x = {}) => {
      const p = { from, to, what, proto: o.proto, sport: from === a || from === 'X' && x.sport === undefined ? CLIENT : port, dport: to === a ? CLIENT : port, seq: 0, ack: 0, ...x };
      const was = cond(), v = decide(p), atFw = from === 'FW' ? 0.5 : 0.9, out = v.ok && to !== 'FW' ? 0.9 : 0, e = { kind: 'packet', p, v, a: t, at: t + atFw, go: t + atFw + 0.6, was, now: cond() };
      e.b = e.go + out + (v.ok ? 0.15 : 0.6); t = e.b; e.why = why(e); steps.push(e); return v.ok;
    };
    const wait = (clock, text, f) => { const was = cond(); f?.(); steps.push({ kind: 'wait', clock, a: t, at: t + 0.4, b: t + 1.4, was, now: cond(), why: text }); t += 1.4; };

    const pass = p => (p.to === 'FW' ? 'accepts' : p.from === 'FW' ? 'sends' : 'forwards');
    const word = v => (v === null ? 'no zone' : v === 'dmz' ? 'DMZ' : v);
    function why(e) {
      const { p, v } = e, to = name(p.to), dir = `${word(v.src)} to ${word(v.dst)}`, x = e.now.session;
      const what = p.what === 'NTP request' ? 'request' : p.what === 'NTP reply' ? 'reply' : p.what;
      if (p.stray && v.ok) return v.by === 'pass' ? `The pass rule lets it through. It looks only at ${p.sport === port ? `the source port, ${port}, and a sender can choose that freely` : 'the header, like an ACL'}.` : 'FW forwards it. Without zones, FW is a plain router.';
      switch (v.by) {
        case 'session':
          if (!tcp) return `It is the mirror image of the request, so it belongs to the session. FW ${pass(p)} it${p.to === 'FW' ? '' : ' to ' + to} without asking any policy.`;
          if (p.what === 'SYN-ACK') return `It matches the session with addresses and ports swapped. ${pairs.some(q => q.src === v.src && q.dst === v.dst) || v.src === 'self' ? `FW ${pass(p)} it${p.to === 'FW' ? '' : ' to ' + to} without asking the policy.` : `FW forwards it to ${to}, although no policy allows ${dir}.`}`;
          if (x.state === 'open') return `The handshake is complete, so FW marks the session as open. The idle time allowed grows from 30 seconds to one hour.`;
          return x.state === 'closing' && p.what === 'FIN' ? (p.from === a ? `FW reads the flag and marks the session as closing.` : `Both sides have now sent a FIN. FW keeps the session a little longer, for the last ACK.`) : `It fits the session. Both ends have now closed.`;
        case 'new': return `No session matches, so FW asks the policy. The zone pair ${dir} says inspect, and FW writes the session down before it ${pass(p)} the packet.`;
        case 'pass': return e.was.memo ? `FW remembers nothing, so it asks the policy again. The rule for ${dir} matches ${p.dport === port ? 'port' : 'source port'} ${port}.` : `No session exists, and pass doesn’t create one. The rule for ${dir} matches ${p.dport === port ? 'port' : 'source port'} ${port}, so FW ${pass(p)} this one packet and forgets it.`;
        case 'nopair': return `No session matches, and there is no policy for ${dir}. FW drops the ${what}${p.from === b ? `. The pass rule covers only the other direction` : ''}.`;
        case 'class': return `A policy for ${dir} exists, but nothing in it matches this packet. It falls into class-default, and FW drops it.`;
        case 'mixed': return `One interface is in a zone and the other isn’t. FW drops everything between them, and no policy can change that.`;
        case 'nozones': return `Neither interface is in a zone. FW is a plain router here: it checks nothing and remembers nothing.`;
        case 'same': return `Both interfaces are in the zone inside. IOS lets that pass without a policy and without a session. A Juniper SRX would drop it.`;
        case 'self': return p.to === 'FW' ? `Traffic to FW’s own address goes to the self zone. Without a zone pair that names it, IOS allows it. Anyone outside can try to log in.` : `FW’s own packets come from the self zone. No zone pair covers self to outside, so IOS allows them.`;
        case 'notsyn': return `The policy allows HTTPS, but this packet isn’t a SYN and fits no session. FW drops it. A list with “established” would let it in.`;
      }
    }

    let done = false;
    if (tcp) {
      let ok = false;
      for (let k = 0; k < 2 && !ok; k++) {
        const n = k ? { again: true } : {};
        if (!packet(a, b, 'SYN', { seq: 1000, ...n })) continue;
        ok = packet(b, a, 'SYN-ACK', { seq: 5000, ack: 1001, ...n });
      }
      if (ok) {
        packet(a, b, 'ACK', { seq: 1001, ack: 5001 }); packet(a, b, 'FIN', { seq: 1001, ack: 5001 }); packet(b, a, 'FIN', { seq: 5001, ack: 1002 }); packet(a, b, 'ACK', { seq: 1002, ack: 5002, last: true }); done = true;
      } else wait('later', `${a} hears nothing, tries a few more times and reports a timeout. ${steps.some(e => e.v?.ok) ? `${name(b)} did receive the SYN, so its log shows a connection that never completes.` : `${name(b)} never saw a packet.`}`);
    } else {
      const ok = packet(a, b, 'NTP request') && packet(b, a, 'NTP reply'); done = ok;
      if (!ok) wait('later', steps.length > 1 ? `The request arrived and the answer was lost at FW. ${a} sees only silence.` : `${a} gets no answer. UDP has no way to tell why.`);
    }
    if (done && session) wait(tcp ? 'seconds later' : '30 s later', tcp ? 'A few seconds after the last ACK, FW removes the session. The table is empty again.' : 'UDP has no goodbye. After 30 idle seconds, FW assumes that the exchange is over and removes the session.', () => { session = null; });
    if (done && o.who === 'as') packet('X', 'A', tcp ? 'ACK' : 'NTP reply', { stray: true, sport: port, dport: CLIENT, seq: 7000, ack: 7000 });
    if (done && o.who === 'sw' && tcp) packet('X', 'W', 'ACK', { stray: true, sport: 40000, dport: port, seq: 7000, ack: 7000 });
    steps.forEach(e => { if (e.kind === 'packet') e.say = said(e); });
    function said({ p }) {
      const s = p.from === 'FW' ? 'FW' : p.from, d = p.to === 'FW' ? 'FW’s own address' : p.to;
      if (p.stray) return tcp ? `X, a stranger outside, sends ${d} a lone ACK for a connection that doesn’t exist.` : `X, a stranger outside, sends A an NTP reply that A never asked for.`;
      if (p.again) return p.what === 'SYN' ? `${s} got no answer and sends the SYN again.` : `${s} answers the second SYN too.`;
      return { SYN: `${s} opens a connection to ${d}, port ${port} (${svc}). The first packet is a SYN.`, 'SYN-ACK': `${s} answers with a SYN-ACK.`, ACK: p.last ? `${s} confirms the close.` : `${s} completes the handshake with an ACK.`, FIN: p.from === a ? `Later, ${s} has finished and sends a FIN.` : `${s} closes its side too.`, 'NTP request': `${s} asks ${d} for the time over UDP port 123.`, 'NTP reply': `${s} answers from port 123.` }[p.what];
    }
    return { o, a, b, port, svc, pairs, zone, steps, end: t, dropped, reached: steps.some(e => e.v?.ok && e.p.from === a), works: done };
  }

  /* ---------------- Two firewalls, one connection ----------------
     o = { event: open | idle | keep | fail, back: same | other, pair: alone | cluster } */
  const IDLE = 60, T2 = { A: '10.0.1.10', S: '198.51.100.10', FW1: '10.0.12.1', FW2: '10.0.12.2' };
  function paths(o) {
    const cluster = o.pair === 'cluster', asym = o.back === 'other', steps = [], log = []; let t = 0, down = false, down2;
    const st = { A: 'closed', S: 'listening', FW1: null, FW2: null }, idle = { v: 0 };
    const put = (at, who, val) => { if (at >= 0 && st[who] === val) return; st[who] = val; log.push({ t: at, who, val }); };
    ['A', 'S', 'FW1', 'FW2'].forEach(k => put(-1, k, st[k]));
    const HOP = 0.45;
    /* The firewalls on the way. In a cluster, FW1 owns the session, and FW2 hands packets over to it. */
    const send = (from, what, clock, say, x = {}) => {
      const out = from === 'A', first = down ? 'FW2' : out ? 'FW1' : asym ? 'FW2' : 'FW1', owner = cluster && !down ? 'FW1' : first, a = t;
      const p = { from, to: out ? 'S' : 'A', what, sport: out ? CLIENT : 22, dport: out ? 22 : CLIENT, ...x }, cur = st[owner];
      const way = [from, out ? 'R1' : 'R2', first, ...(owner !== first ? [owner] : []), out ? 'R2' : 'R1', p.to], fwAt = way.indexOf(owner), at = a + fwAt * HOP;
      const ok = cur ? true : out && what === 'SYN', e = { kind: 'packet', p, clock, a, at, way, ok, owner, first, cut: ok ? way.length - 1 : fwAt, over: owner !== first };
      if (ok) {
        const next = what === 'SYN' ? cur || 'half-open' : what === 'ACK' && cur === 'half-open' ? 'open' : cur;
        if (next !== cur) { put(at, owner, next); if (cluster && !down) { e.sync = { a: at + 0.2, b: at + 1.1 }; put(at + 1.1, 'FW2', next); } }
      }
      e.reset = ok;
      const end = a + (way.length - 1) * HOP;
      if (what === 'SYN' && !x.again) put(a, 'A', 'SYN sent');
      if (ok) { if (what === 'SYN') put(end, 'S', 'SYN received'); if (what === 'SYN-ACK') put(end, 'A', 'open'); if (what === 'ACK' && st.S === 'SYN received') put(end, 'S', 'open'); }
      e.b = ok ? Math.max(end, e.sync ? e.sync.b : 0) + 0.2 : at + 0.9; t = e.b; e.say = say; steps.push(e); return ok;
    };
    const wait = (clock, say, f) => { const e = { kind: 'wait', clock, a: t, at: t + 0.4, b: t + 1.5, say }; steps.push(e); f?.(e); t = e.b; return e; };
    const tell = text => (steps[steps.length - 1].why = text);

    send('A', 'SYN', '0 s', 'A opens an SSH connection to S. R1 sends the SYN through FW1.'); tell(`The policy allows it, so FW1 notes a half-open session.${cluster ? ' It sends a copy to FW2.' : ' FW2 knows nothing about it.'}`);
    let up = send('S', 'SYN-ACK', '0 s', `S answers. R2 ${asym ? 'prefers the path through FW2' : 'sends the answer back through FW1'}.`);
    if (!up) {
      tell('FW2 has never seen a SYN for this. The packet fits no session, and no policy lets outside start one. FW2 drops it.');
      send('A', 'SYN', '1 s', 'A has no answer after a second and repeats the SYN.', { again: true }); tell('FW1 already has the half-open session and lets the SYN pass. S gets it again.');
      send('S', 'SYN-ACK', '1 s', 'S repeats its answer, on the same path.', { again: true }); tell('FW2 drops it again. No device on the path reports an error to A.');
      wait('later', 'After 30 seconds, FW1 removes the half-open session. A reports a timeout. FW1 makes it look as if S never answered, and S blames A. Only FW2’s drop counter tells the truth.', e => { put(e.at, 'FW1', null); put(e.at, 'A', 'gave up'); });
    } else {
      tell(asym ? 'FW2 finds the session in its copy and sees that FW1 owns it. It hands the packet over, and FW1 forwards it.' : 'FW1 finds its session and lets the answer through without asking the policy.');
      send('A', 'ACK', '0 s', 'A completes the handshake.', {}); tell(`Both ends and FW1 now agree: the connection is open.${cluster ? ' FW2 gets the update too.' : ''}`);
      const lostFrom = (clock, who, tries) => { for (let k = 0; k < tries; k++) { send('A', 'data', clock[k], k ? 'A gets no acknowledgment and sends the same data again.' : clock.first, k ? { again: true } : {}); tell(k ? `${who} drops it again. The terminal is frozen, and neither end has seen an error.` : clock.why); } };
      if (o.event === 'idle' || o.event === 'keep') {
        const ks = o.event === 'keep' ? [30, 60] : [];
        ks.forEach((m, i) => {
          wait(`${m} min`, i ? 'Another 30 quiet minutes pass. Without the keepalive, the hour would now be over.' : `Nobody types for 30 minutes. The idle timer${cluster ? ' of the session' : ' on FW1'} has counted halfway to its limit of ${IDLE}.`, e => { e.idle = [0, 30]; });
          send('A', 'keepalive', `${m} min`, i ? 'A sends the next keepalive.' : 'A’s keepalive timer fires. A sends an empty segment with an old sequence number, just to get an answer.'); tell('It fits the session, so the idle timer starts again at zero.');
          send('S', 'keepalive ACK', `${m} min`, 'S has to answer it with an ACK.'); tell(i ? 'Nothing was said, but the session is fresh again.' : 'A knows that S is still there, and every device on the path has seen traffic.');
        });
        if (ks.length) {
          wait('90 min', '30 more quiet minutes pass.', e => { e.idle = [0, 30]; });
          send('A', 'data', '90 min', 'After 90 minutes, somebody types a command.'); tell('The session is still there, so the command goes through.');
          send('S', 'data ACK', '90 min', 'S acknowledges it.'); tell('The connection has outlived its 60 minute limit, because it was never silent for that long.');
        } else {
          wait('60 min', `Nobody types for an hour. FW1${cluster ? ' and FW2 remove' : ' removes'} the session and ${cluster ? 'tell' : 'tells'} nobody. A and S both still believe in it.`, e => { e.idle = [0, IDLE]; put(e.a + 0.9, 'FW1', null); if (cluster) put(e.a + 0.9, 'FW2', null); });
          lostFrom({ 0: '90 min', 1: '90 min', first: 'After 90 minutes, somebody types a command. A sends the data as if nothing had happened.', why: 'FW1 finds no session, and this isn’t a SYN. It drops the packet without a word to A.' }, 'FW1', 2);
          wait('later', 'A retries with growing pauses and gives up after many minutes. S never notices and keeps the connection open. A new connection would work at once.', e => put(e.at, 'A', 'timed out'));
        }
      } else if (o.event === 'fail') {
        wait('10 min', 'FW1 loses power. The routers notice and send everything through FW2.', e => { down = true; down2 = e.at; put(e.at, 'FW1', 'off'); });
        if (cluster) {
          send('A', 'data', '10 min', 'A sends data. R1 now uses FW2.'); tell('FW2 has the copy of the session and takes over as its owner. It forwards the data as if it had been there from the start.');
          send('S', 'data ACK', '10 min', 'S acknowledges the data, also through FW2.'); tell('Neither end has noticed that a firewall died.');
        } else {
          lostFrom({ 0: '10 min', 1: '10 min', first: 'A sends data. R1 now uses FW2.', why: 'FW2 never saw this connection begin. FW2 is alive, the route is right, the policy is the same, and it drops the packet.' }, 'FW2', 2);
          wait('later', 'Every connection that existed before the failure hangs. New ones work, so a ping test finds nothing wrong.', e => put(e.at, 'A', 'timed out'));
        }
      } else {
        send('A', 'data', '1 s', 'A sends data.'); tell(asym ? 'FW1 sees this direction, and it also gets every answer from FW2.' : 'FW1 sees both directions, so it can follow the connection.');
        send('S', 'data ACK', '1 s', 'S acknowledges it.'); tell(asym ? 'The return path is still through FW2. The cluster hides that, at the price of an extra hop.' : 'FW2 sits idle. That is what makes this design work without any synchronization.');
      }
    }
    const state = (who, at) => { let v; for (const x of log) if (x.who === who && x.t <= at + 1e-9) v = x.val; return v; };
    return { o, steps, log, state, end: t, up, asym, cluster, down: down2 ?? Infinity };
  }

  const api = { IP, HOME, VIA, IF, FLOWS, POLICIES, SERVICE, CLIENT, IDLE, T2, bytes, zones, paths };
  if (node) module.exports = api; else root.Firewall = api;
})(typeof self !== 'undefined' ? self : this);
