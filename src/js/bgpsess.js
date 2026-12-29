/* BGP sessions, three models without drawing code.
   up() brings a session up between two configurations, check by check, and stops where one of them fails.
   loss() breaks an established session's path and works out which detector notices first.
   ttl() follows the TTL of both peers' packets, and of a forged one, hop by hop. */
(function (root) {
  const AS = { R1: 65001, R2: 65002, R3: 65003, R4: 65004 }, RID = { R1: '10.255.0.1', R2: '10.255.0.2' }, other = { R1: 'R2', R2: 'R1' };
  const LINK = { R1: '10.0.12.1', R2: '10.0.12.2' }, FAR = '10.0.23.2', KEYS = ['Example-key-1', 'Example-key-2'], PORT = { R1: 50001, R2: 50002 };
  const FAULTS = ['none', 'as', 'refuse', 'pass', 'route', 'source', 'source1', 'ttl'];

  /* Each side: own address and AS, the neighbor statement, and what it needs to reach the neighbor. */
  function config(fault) {
    const loop = ['route', 'source', 'source1'].includes(fault), far = fault === 'ttl', c = {};
    for (const id of ['R1', 'R2']) { const o = other[id];
      c[id] = { as: loop ? AS.R1 : AS[id], peer: loop ? RID[o] : far && o === 'R2' ? FAR : LINK[o], expect: loop ? AS.R1 : AS[o], src: loop ? RID[id] : far && id === 'R2' ? FAR : LINK[id], pass: '', bgp: true, route: true, ttl: loop ? 255 : 1, hold: id === 'R1' ? 180 : 90 }; }
    if (fault === 'as') c.R2.expect = 65011;
    if (fault === 'refuse') c.R2.bgp = false;
    if (fault === 'pass') { c.R1.pass = KEYS[0]; c.R2.pass = KEYS[1]; }
    if (fault === 'route') c.R1.route = false;
    if (fault === 'source') { c.R1.src = LINK.R1; c.R2.src = LINK.R2; }
    if (fault === 'source1') c.R1.src = LINK.R1;
    return c;
  }
  const hexAs = n => n.toString(16).toUpperCase();
  function up(fault) {
    const c = config(fault), ev = [], st = { R1: 'Idle', R2: c.R2.bgp ? 'Active' : 'no BGP' }, ibgp = c.R1.as === c.R1.expect, far = fault === 'ttl';
    const put = (e, set = {}) => { Object.assign(st, set); ev.push({ log: {}, ...e, state: { ...st } }); };
    const msg = (from, kind, label, short, note, set, x = {}) => put({ from, to: other[from], kind, label, short, note, ...x }, set);
    const hold = Math.min(c.R1.hold, c.R2.hold);

    if (far) {
      put({ note: `R1 peers with R2 at ${FAR}, and router X is between them. An eBGP neighbor should be on a connected network, and this one isn’t. IOS doesn’t even try. The session stays Idle.` }, { R2: 'Idle' });
      put({ note: 'Now somebody turns that check off on both routers, with disable-connected-check. Both start to try.' }, { R1: 'Connect', R2: 'Active' });
      msg('R1', 'syn', 'SYN, TTL 1', 'SYN', 'R1 sends a SYN, but eBGP packets still leave with a TTL of 1. X lowers it to 0 and drops the packet.', {}, { to: 'X', drop: true });
      put({ from: 'X', to: 'R1', kind: 'icmp', label: 'ICMP: TTL exceeded', short: 'ICMP', note: 'X tells R1 why the packet died. BGP shows no sign of it. In a capture, this ICMP message is the best clue you get.' });
      msg('R2', 'syn', 'SYN, TTL 1', 'SYN', 'R2’s own attempt ends the same way. Both sides show Active and retry forever. The cure is ebgp-multihop 2 on both routers, which raises the TTL and drops the check for a connected neighbor.', { R1: 'Active', R2: 'Connect' }, { to: 'X', drop: true });
      return done();
    }
    put({ note: { none: 'R2 was configured a minute ago. Its own attempts failed, so it is in Active: it listens and tries again. Now R1 gets its neighbor statement and starts from Idle.',
      as: 'R1 is in AS 65001. On R2, somebody typed remote-as 65011 for this neighbor. Nothing checks that yet.',
      refuse: 'R1 is ready. R2 has no BGP configuration, so no program listens on TCP port 179.',
      pass: 'Both routers have a password for the session, but not the same one. MD5 signs every TCP segment, the very first included.',
      route: `An iBGP session between the loopbacks. R1 has no route to ${RID.R2}, so it doesn’t send anything and stays Idle. R2 does have a route to R1.`,
      source: `An iBGP session between the loopbacks. Both neighbor statements are right, but update-source is missing on both routers. Each will send from its link address.`,
      source1: `The same iBGP session, but only R1 has forgotten update-source. R2 sends from its loopback, as it should.` }[fault] });

    /* One TCP attempt. Returns true when the connection is up. */
    const attempt = (a, again) => {
      const b = other[a], A = c[a], B = c[b], at = again ? ' again' : '';
      if (!A.bgp || !A.route) return false;
      const syn = (note, set, x) => msg(a, 'syn', `SYN to port 179`, 'SYN', note, { [a]: 'Connect', ...set }, x);
      if (A.pass !== B.pass) {
        const bad = `%TCP-6-BADAUTH: Invalid MD5 digest from ${A.src}(${PORT[a]}) to ${B.src}(179) tableid - 0`;
        syn(again ? `${a} hears nothing and sends the SYN again, with the same result. To ${a} this looks like a dead neighbor or a firewall. The reason is only in ${b}’s log.` : a === 'R1' ? `${a} sends a SYN signed with its password. ${b} computes the digest with its own, gets another result and drops the segment. It sends no reply, only a line to its log.` : `${a}’s own attempt fails in the same way, and now ${b} logs it too. Both sides time out and go back to Active.`, {}, { drop: true, log: { [b]: bad } });
        return false;
      }
      if (!B.route) { syn(again ? `${a} gets no answer and sends the SYN again. Look at the router that stays in Idle: it is the one without a route.` : `${a}’s SYN arrives. ${b} would like to answer, but it has no route back to ${A.src}. A session needs a path in both directions.`); return false; }
      const known = B.bgp && B.peer === A.src;
      syn(known ? `${a} opens a TCP connection to port 179, from a random port of its own.${ibgp ? ' The packet comes from the loopback, and that is exactly the neighbor the other side knows.' : ' Until TCP is up, not a single BGP message is sent.'}` : B.bgp ? `${a} sends its SYN from ${A.src}, the address of the interface toward ${b}. ${b} looks for a neighbor with that address.` : `${a} sends a SYN to port 179 on ${b}.`);
      if (!known) { msg(b, 'rst', 'RST', 'RST', B.bgp ? `${b} knows ${B.peer} and nobody at ${A.src}. It refuses the connection. ${a} goes to Active and will retry.` : `${b} is alive and reachable but refuses. ${a} goes to Active and will retry. Neither router logs this by default.`, { [a]: 'Active' }); return false; }
      msg(b, 'synack', 'SYN, ACK', 'SYN, ACK', `The source address matches a neighbor statement on ${b}, so ${b} accepts the connection.`);
      msg(a, 'ack', 'ACK', 'ACK', 'TCP is up. If something fails from here on, the two sides most likely disagree about BGP itself. Reachability is fine.');
      return true;
    };
    const talk = a => {
      const b = other[a], A = c[a], B = c[b];
      msg(a, 'open', `OPEN, AS ${A.as}, hold ${A.hold}`, `OPEN, AS ${A.as}`, `${a} introduces itself: AS ${A.as}, router ID ${RID[a]}, a hold time of ${A.hold} seconds and its capabilities. It waits in OpenSent for the other side’s OPEN.`, { [a]: 'OpenSent' });
      msg(b, 'open', `OPEN, AS ${B.as}, hold ${B.hold}`, `OPEN, AS ${B.as}`, `${b} sent its own OPEN as soon as TCP was up. ${a} checks it. The AS is the expected one, so ${a} accepts and goes to OpenConfirm.${A.hold !== B.hold ? ` Both sides will use the lower hold time, ${hold} seconds.` : ''}`, { [b]: 'OpenSent', [a]: 'OpenConfirm' });
      if (B.expect !== A.as) { const d = `2/2 (peer in wrong AS) 2 bytes ${hexAs(A.as)}`;
        msg(b, 'notif', 'NOTIFICATION 2/2', 'NOTIF 2/2', `${b} checks ${a}’s OPEN. It expects AS ${B.expect} and finds ${A.as}. It says so in a NOTIFICATION and closes the connection. Both go back to Idle.`, { [a]: 'Idle', [b]: 'Idle' }, { log: { [b]: `%BGP-3-NOTIFICATION: sent to neighbor ${A.src} passive ${d}`, [a]: `%BGP-3-NOTIFICATION: received from neighbor ${B.src} active ${d}` } });
        put({ note: `In a while they try again, and it fails at the same place. A session that keeps falling from OpenSent or OpenConfirm to Idle means that TCP is fine and the OPEN isn’t. Both logs name the reason and the AS that ${a} sent, ${hexAs(A.as)} in hex.` });
        return; }
      msg(b, 'ka', 'KEEPALIVE', 'KEEPALIVE', `${b} accepts ${a}’s OPEN as well and confirms it with a KEEPALIVE. For ${a}, the session is now Established.`, { [b]: 'OpenConfirm', [a]: 'Established' }, { log: { [a]: `%BGP-5-ADJCHANGE: neighbor ${A.peer} Up` } });
      msg(a, 'ka', 'KEEPALIVE', 'KEEPALIVE', `${a}’s KEEPALIVE confirms ${b}’s OPEN. Really it left at the same time as the last one. Now both sides are Established.`, { [b]: 'Established' }, { log: { [b]: `%BGP-5-ADJCHANGE: neighbor ${B.peer} Up` } });
      msg(a, 'update', 'UPDATE', 'UPDATE', `Only now do routes flow. ${a} sends its prefix with an UPDATE.`);
      msg(b, 'update', 'UPDATE', 'UPDATE', `${b} sends its own. After this there are only KEEPALIVEs, one every ${hold / 3} seconds here, and an UPDATE when something changes.${fault === 'source1' ? ' It works only because R2 opened the connection. Fix R1 anyway.' : ''}`);
    };
    if (fault === 'route') { attempt('R1'); attempt('R2'); attempt('R2', true); return done(); }
    if (attempt('R1')) { talk('R1'); return done(); }
    if (fault === 'pass') attempt('R1', true);
    if (attempt('R2')) talk('R2');
    if (fault === 'refuse') put({ note: 'R1 alternates between Connect and Active. Active doesn’t mean that things are going well. It means “I keep trying to connect”. An answer this quick is a refusal. Silence would point to a filter or a missing path.' });
    if (fault === 'source') put({ note: 'Each router now refuses the other for the same reason. A ping between the loopback addresses works, so routing looks fine. Compare the source address of the SYN with the neighbor statement.' });
    return done();
    function done() { const last = ev[ev.length - 1]; if (st.R1 === 'Connect' || st.R2 === 'Connect') for (const id of ['R1', 'R2']) if (st[id] === 'Connect') last.state[id] = 'Active'; return { fault, c, ev, hold, ibgp, far, works: st.R1 === 'Established' && st.R2 === 'Established' }; }
  }

  /* Time in seconds from the failure. The keepalive before it arrived a third of an interval earlier. */
  const BFD = { every: 0.3, mult: 3 }, BLIP = 1.2, PPS = 50, detect = BFD.every * BFD.mult;
  function loss({ fault, hold, bfd }) {
    const ka = hold / 3, last = -ka / 3, expire = last + hold, start = 1.2 * last, end = expire * 1.1, silent = fault !== 'acl';
    const see = id => ({ port: (id === 'R1' && fault === 'near') || (id === 'R2' && fault === 'far') ? 0 : null, bfd: bfd && silent && fault !== 'none' ? detect : null, hold: fault === 'blip' ? null : expire });
    const first = d => Object.entries(d).filter(([, t]) => t !== null).sort((a, b) => a[1] - b[1])[0] || [null, Infinity];
    const seen = { R1: see('R1'), R2: see('R2') }, by = { R1: first(seen.R1), R2: first(seen.R2) }, [how, when] = by.R1;
    const out = silent ? Math.min(when, fault === 'blip' ? BLIP : Infinity) : 0, broken = t => silent && t >= 0 && (fault !== 'blip' || t < BLIP);
    const via = t => (t >= when ? 'R3' : 'R2'), state = (id, t) => (t >= by[id][1] ? 'Idle' : 'Established');
    const kas = []; for (let k = 0; last + k * ka < end; k++) { const t = last + k * ka; if (t < Math.min(by.R1[1], by.R2[1]) || k === 0) kas.push({ t, lost: t >= 0 && fault !== 'blip', from: ['R1', 'R2'] }); else ['R1', 'R2'].forEach(id => { if (t < by[id][1] - 1e-6) kas.push({ t, lost: fault !== 'blip', from: [id] }); }); }
    const lostAt = t => Math.round(Math.max(0, Math.min(t, out)) * PPS), s = x => (x < 10 ? String(Math.round(x * 10) / 10) : String(Math.round(x)));
    const notes = [], say = (t, text) => notes.push({ t, text });
    say(start, `A’s traffic to B goes through R2. R1 knows a second path through R3. BGP is quiet: one KEEPALIVE each way every ${s(ka)} seconds.`);
    say(last, `A KEEPALIVE arrives from R2. R1 sets its hold timer back to ${hold} seconds.`);
    say(0, { near: 'The cable between R1 and the switch is cut. R1’s own port goes down, and IOS resets the eBGP session on that port at once. No timer is needed.',
      far: 'The cable between the switch and R2 is cut. R2’s port goes down and R2 reacts at once. R1’s port is still up, so R1 has no idea. It keeps sending A’s traffic to R2, and all of it is lost.',
      acl: 'Somebody adds a filter on the switch that drops TCP port 179. Data still flows to R2 without a scratch. Only BGP is cut off.',
      blip: `The switch drops everything for ${BLIP} seconds and then recovers. Every port stays up.` }[fault]);
    if (how === 'bfd') say(detect, fault === 'blip' ? 'Three BFD packets in a row are missing, so R1 drops the session and moves to R3. In 0.3 seconds the old path will be fine again.' : 'Three BFD packets in a row are missing. BFD tells BGP, BGP drops the session, and R1 uses the path through R3. Nothing had to wait for the hold timer.');
    if (fault === 'blip') say(bfd ? BLIP + 0.3 : BLIP, bfd ? 'The path is back, but the session is gone. R1 and R2 must start again from Idle and exchange every route once more. That is the price of a fast detector on a link with short glitches.' : 'The path is back. TCP sends again whatever was lost, and BGP never noticed. With BFD, the same glitch would have ended the session.');
    const next = kas.find(k => k.t > 0); if (next && when > next.t && fault !== 'blip') say(next.t, fault === 'acl' ? 'The next KEEPALIVEs are dropped by the filter. Both sides still say Established.' : 'R1 sends its next KEEPALIVE into the void and hears nothing. It still says Established. Silence means nothing until the hold timer runs out.');
    if (how === 'hold') say(expire, fault === 'acl' ? `The hold timer runs out${bfd ? ', although BFD says that all is well' : ''}. R1 removes R2’s routes and moves traffic away from a path that worked all along.` : `R1 has heard nothing for ${hold} seconds. It logs “hold time expired”, removes R2’s routes and moves to R3. The outage is over.`);
    say(end - 0.02 * (end - start), out === 0 ? (fault === 'acl' ? 'No data was lost, but the session won’t come back until the filter is gone. BFD can’t help here, because it watches the path and not BGP.' : 'Almost nothing was lost. This is the case that everybody tests, and the easy one.') : `Traffic was lost for ${s(out)} seconds, which is ${lostAt(end)} packets of one voice call.${how === 'hold' && !bfd ? ` The hold timer would have taken ${s(expire - last)} seconds at worst and ${s(expire - last - ka)} at best.` : ''}`);
    notes.sort((a, b) => a.t - b.t);
    const note = t => [...notes].reverse().find(n => n.t <= t + 1e-6) || notes[0];
    return { fault, hold, bfd, ka, last, expire, start, end, seen, by, how, when, out, broken, via, state, kas, lostAt, notes, note: t => note(t).text, s };
  }

  /* Routers in a row. dist is how many links away the peer is. IOS counts ttl-security hops loosely: it accepts 255 - hops and up. */
  const ROW = ['R1', 'R2', 'R3', 'R4', 'M'], ADDR = { R1: LINK.R1, R2: LINK.R2, R3: '10.0.23.3', R4: '10.0.34.4' };
  const rule = (set, dist) => ({ def: { send: 1, min: 0, near: true, text: 'nothing set' }, mh2: { send: 2, min: 0, text: 'ebgp-multihop 2' }, mh255: { send: 255, min: 0, text: 'ebgp-multihop 255' }, sec: { send: 255, min: 255 - dist, text: `ttl-security hops ${dist}` } }[set]);
  /* The TTL on each link, and where the packet dies, if it does. */
  function walk(from, to, ttl) {
    const a = ROW.indexOf(from), b = ROW.indexOf(to), d = Math.sign(b - a), hops = [];
    for (let i = a; i !== b; i += d) { if (i !== a && --ttl === 0) return { hops, dead: ROW[i] }; hops.push({ from: ROW[i], to: ROW[i + d], ttl }); }
    return { hops, arrives: ttl };
  }
  function ttl({ dist, me, peer }) {
    const P = ROW[dist], R = { R1: rule(me, dist), [P]: rule(peer, dist) }, legs = [], tries = id => !(R[id]?.near && dist > 1);
    const leg = (key, from, to, r, kind, note, end) => { const w = tries(from) || key === 'forged' ? walk(from, to, r.send) : { hops: [] }, min = R[to].min, ok = w.arrives !== undefined && w.arrives >= min; const l = { key, from, to, kind, ...w, min, ok, note }; l.end = end(l); legs.push(l); return l; };
    const verdict = (l, good) => l.dead ? `${l.dead} lowers the TTL to 0 and drops the packet. ${l.to} never sees it.` : l.ok ? good(l) : `The packet arrives at ${l.to} with a TTL of ${l.arrives}. ${l.to} accepts ${l.min} or more and drops it before TCP sees it.`;
    const none = id => `${id} has ${R[id].text} for a neighbor ${dist} links away. IOS wants an eBGP neighbor on a connected network, so ${id} sends nothing and stays Idle.`;
    const out = leg('out', 'R1', P, R.R1, 'syn', tries('R1') ? `R1 sends a SYN to ${P}. With ${R.R1.text}, it leaves with a TTL of ${R.R1.send}.` : none('R1'), l => (l.hops.length ? verdict(l, l => `It arrives with a TTL of ${l.arrives}, and ${P} takes ${l.min ? `${l.min} or more` : 'any value'}. Good in this direction.`) : none('R1')));
    const back = leg('back', P, 'R1', R[P], out.ok ? 'synack' : 'syn', tries(P) ? `${P} sends ${out.ok ? 'its answer' : 'a SYN of its own'}. With ${R[P].text}, it leaves with a TTL of ${R[P].send}.` : none(P), l => (l.hops.length ? verdict(l, l => `It arrives with a TTL of ${l.arrives}, and R1 takes ${l.min ? `${l.min} or more` : 'any value'}. ${out.ok ? 'The session comes up.' : 'But the other direction fails, so the session doesn’t come up.'}`) : none(P)));
    const m = { send: 255, min: 0 }, forged = leg('forged', 'M', 'R1', m, 'forged', `Now the attacker M, behind R4, sends a SYN to R1 and writes ${P}’s address in the source field. It uses the highest TTL there is, 255.`, l => (l.ok ? (l.min ? `Three routers on the way, so it arrives with 252, and R1 takes ${l.min} or more. IOS allows one hop more than the peer needs, and here that is enough for M.` : `It arrives with a TTL of 252, and R1 doesn’t care. BGP has to deal with it. M can’t finish the handshake, but a flood of these keeps the CPU busy. ${me === 'def' ? 'Sending with a TTL of 1 protects nothing: it limits what R1 sends, not what it receives.' : 'Multihop has no lower limit for what comes in.'}`) : `Three routers on the way, so it arrives with 252. R1 takes ${l.min} or more. The packet is gone before BGP hears of it, and M can’t start any higher than 255.`));
    return { dist, P, R, legs, out, back, forged, up: out.ok && back.ok, addr: ADDR };
  }
  const api = { AS, RID, LINK, FAR, KEYS, PORT, FAULTS, config, up, loss, detect, BLIP, PPS, BFD, ttl, walk, rule, ROW, ADDR };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BgpSess = api;
})(typeof self !== 'undefined' ? self : this);
