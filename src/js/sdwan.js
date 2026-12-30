/* SD-WAN models: bringing an edge router up, OMP routes and tunnels between three sites, and SLA measurement. No drawing code. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  /* Each interface toward a transport is a TLOC: system IP, color, encapsulation. */
  const SITE = {
    E1: { sys: '10.255.0.1', id: 100, lan: '10.10.1.0/24', mpls: '10.90.1.2', inet: '10.0.1.2', pub: '203.0.113.10', pubPort: 20346 },
    E2: { sys: '10.255.0.2', id: 200, lan: '10.10.2.0/24', mpls: '10.90.2.2', inet: '198.51.100.2' },
    HUB: { sys: '10.255.0.3', id: 10, lan: '10.10.9.0/24', mpls: '10.90.3.2', inet: '198.51.100.130' } };
  const CTRL = { VAL: { ip: '192.0.2.10', cli: 'vbond', sys: '0.0.0.0' }, MGR: { ip: '192.0.2.20', cli: 'vmanage', sys: '10.255.0.20' }, CTL: { ip: '192.0.2.30', cli: 'vsmart', sys: '10.255.0.30' } };
  const COLOR = { mpls: 'mpls', inet: 'biz-internet' }, UP = { mpls: 'MPLS', inet: 'INET' }, COLORS = ['mpls', 'inet'];
  const PORTS = [0, 1, 2, 3, 4].map(k => 12346 + 20 * k);
  const ORG = 'example-net 4711', BFD = { hello: 1, mult: 7 }, NEW = '10.10.3.0/24';

  /* ---- 1. An edge router joins ---- */
  function join(fault = 'none') {
    const ev = [], conn = { VAL: '', MGR: '', CTL: '' }, s = { E1: 'no trust yet', error: '', side: '', port: PORTS[0], nat: false, config: 'bootstrap only', omp: 'no', done: false };
    const add = (from, to, label, short, note, o = {}) => { Object.assign(conn, o.conn); Object.assign(s, o.s); ev.push({ from, to, label, short, note, drop: o.drop, pkt: o.pkt, state: o.state || {}, conn: { ...conn }, ...s, E1: undefined }); };
    if (fault === 'udp') {
      PORTS.forEach((port, i) => add('E1', 'VAL', `Client Hello from port ${port}`, `Hello, ${port}`, [
        'E1 knows one address, that of the Validator. It opens a DTLS session, which is TLS over UDP, from port 12346. A firewall on the way drops it.',
        'No answer. The router suspects that something on the way dislikes this port, so it adds 20 and tries 12366. This is called port hopping.',
        'Port 12386, still nothing.', 'Port 12406, still nothing.',
        'Port 12426 is the fifth and last. After it E1 starts over at 12346, and the history fills up with DCONFAIL. Every attempt left E1 and none was answered, so look at the path and not at certificates.'][i], { drop: true, pkt: ['hello', port], conn: { VAL: 'connect' }, s: { port, ...(i === 4 ? { error: 'DCONFAIL', side: 'local' } : {}) }, state: i === 4 ? { E1: 'DCONFAIL' } : {} }));
      return { ev, fault };
    }
    add('E1', 'VAL', 'DTLS Client Hello', 'Client Hello', 'E1 knows one address, that of the Validator. It opens a DTLS session, which is TLS over UDP, from port 12346. Its NAT router changes the source to 203.0.113.10, port 20346.', { pkt: ['hello', 12346], conn: { VAL: 'connect' } });
    const cert = { org: ['E1 compares the organization in VAL’s certificate with its own setting. The certificate says “example-net 4711”, and somebody typed 4712 on E1. It ends the session.', 'CTORGNMMIS'], clock: ['E1’s clock says 2016, so VAL’s certificate isn’t valid yet. E1 ends the session. The certificate is fine, and nothing in it needs to change.', 'CRTVERFL'] }[fault];
    add('VAL', 'E1', 'Server Hello, certificate', 'Certificate', cert ? cert[0] : 'VAL sends its certificate. E1 checks three things: the root that signed it, the dates against its own clock, and the organization name against its own setting.', { pkt: ['server'], state: cert ? { E1: cert[1] } : {}, ...(cert ? { conn: { VAL: 'tear_down' }, s: { error: cert[1], side: 'local' } } : {}) });
    if (cert) { add(null, null, '', '', fault === 'org' ? 'E1 will try again and fail the same way. A single extra space is enough, because the names have to be identical. The local error column names the cause.' : 'E1 will try again and fail the same way until its clock is right. A router fresh from a box has often never seen a time server, so set the clock before you start.'); return { ev, fault }; }
    const bad = fault === 'list';
    add('E1', 'VAL', 'Certificate, serial', 'Certificate', bad ? 'Now E1 proves who it is. Its certificate is genuine, but nobody added this chassis to the list of permitted routers in the Manager.' : 'Now E1 proves who it is. VAL checks the certificate, and it looks for the chassis and serial number in the list of permitted routers that it got from the Manager.', { pkt: ['sealed', 'E1', 'VAL', 2, 900, 'E1’s certificate'] });
    if (bad) {
      add('VAL', 'E1', 'Refused', '', 'VAL ends the session. E1 sees only that the other side gave up, so its history shows BIDNTVRFD as the remote error.', { pkt: ['sealed', 'VAL', 'E1', 3, 60, 'the refusal'], state: { E1: 'BIDNTVRFD' }, conn: { VAL: 'tear_down' }, s: { error: 'BIDNTVRFD', side: 'remote' } });
      add(null, null, '', '', 'Nothing you type on E1 can fix this. Add the router in the Manager, mark it valid, and send the list to the controllers.'); return { ev, fault };
    }
    add('VAL', 'E1', 'Your address, others', 'Address, list', 'VAL tells E1 two things: where the Manager and the Controller are, and that E1’s packets arrive from 203.0.113.10, port 20346. E1 couldn’t have known that, and other sites will need it.', { pkt: ['sealed', 'VAL', 'E1', 3, 220, 'E1’s public address, and the Manager and Controller addresses'], conn: { VAL: 'up' }, s: { nat: true } });
    add('E1', 'MGR', 'DTLS, same checks', 'DTLS', 'E1 opens a session to the Manager. Both sides check certificate, organization and list again. Nobody takes the Validator’s word for it.', { pkt: ['sealed', 'E1', 'MGR', 2, 900, 'E1’s certificate'], conn: { MGR: 'connect' } });
    add('MGR', 'E1', 'Configuration', 'Config', 'The Manager sends the configuration that was prepared for this router. This is why a branch can be installed by somebody who only plugs in cables.', { pkt: ['sealed', 'MGR', 'E1', 3, 1200, 'the router’s configuration'], conn: { MGR: 'up' }, s: { config: 'from MGR' } });
    add('E1', 'CTL', 'DTLS, same checks', 'DTLS', 'Then a session to the Controller, checked in the same way. OMP, the Overlay Management Protocol, runs inside it. It does for this overlay what BGP with a route reflector does for a provider.', { pkt: ['sealed', 'E1', 'CTL', 2, 900, 'E1’s certificate'], conn: { CTL: 'connect' } });
    add('E1', 'CTL', 'OMP: TLOCs, keys, routes', 'OMP routes', 'E1 describes itself: its transport interfaces with private and public addresses, an encryption key for each, and the networks behind it.', { pkt: ['sealed', 'E1', 'CTL', 4, 480, 'OMP: TLOCs, keys and routes'], conn: { CTL: 'up' }, s: { omp: 'yes' } });
    add('CTL', 'E1', 'OMP: other sites', 'OMP routes', 'The Controller answers with the same about the other sites, after policy. E1 can now build tunnels to routers it has never exchanged a packet with.', { pkt: ['sealed', 'CTL', 'E1', 5, 700, 'OMP: TLOCs, keys and routes of other sites'] });
    add('E1', 'VAL', 'Close', '', 'E1 closes the session to the Validator, which has done its work. In a healthy network you see the Manager and the Controller in this list, and no Validator.', { pkt: ['sealed', 'E1', 'VAL', 4, 26, 'the end of the session'], conn: { VAL: '' }, s: { done: true } });
    return { ev, fault };
  }

  /* ---- 2. Routes, TLOCs and tunnels. E1 sends to the network behind E2. ---- */
  /* cut: transports that no longer carry a site's packets, such as 'E2-mpls'. seen: what BFD has noticed. */
  function overlay({ policy = 'mesh', color = 'open', fail = 'none' } = {}) {
    const w = { cut: [], seen: [], ctl: 'up', stage: 0, extra: false }, ev = [], hub = policy === 'hub', nh = hub ? 'HUB' : 'E2';
    const carries = (list, a, ca, b, cb) => ca === cb && !list.includes(`${a}-${ca}`) && !list.includes(`${b}-${cb}`);
    const tunnels = (x, y) => COLORS.flatMap(l => COLORS.filter(r => color === 'open' || l === r).map(r => ({ x, y, local: l, remote: r, up: w.stage > 3 && w.stage < 9 && carries(w.seen, x, l, y, r) })));
    const pick = (x, y) => tunnels(x, y).find(t => t.up);
    /* The way of one packet from A to B, with the leg where it dies. */
    const forward = () => {
      const legs = hub ? [['E1', 'HUB'], ['HUB', 'E2']] : [['E1', 'E2']], path = ['A', 'E1'], used = [];
      for (const [x, y] of legs) { const t = pick(x, y); if (!t) return { path, used, lost: true, why: 'no route', at: x }; used.push(t.local); path.push(UP[t.local], y); if (!carries(w.cut, x, t.local, y, t.remote)) { const first = w.cut.includes(`${x}-${t.local}`); return { path: first ? path.slice(0, -1) : path, used, lost: true, why: 'dead path' }; } }
      return { path: [...path, 'B'], used, lost: false };
    };
    const omp = () => (w.stage < 3 || w.stage > 8 ? [] : COLORS.map(c => { const ok = tunnels('E1', nh).some(t => t.remote === c && t.up); return { peer: nh, color: c, ok, status: ok ? 'C,I,R' : 'Inv,U' }; }));
    const add = (at, note, o = {}) => ev.push({ at, note, msg: o.msg, data: o.data ? forward() : null, now: w.stage > 3 ? forward() : null, tun: tunnels('E1', nh).map(t => ({ ...t, known: w.stage > 2 && w.stage < 9 })), omp: omp(), cut: [...w.cut], seen: [...w.seen], ctl: w.ctl, stage: w.stage, extra: w.extra });
    const both = 'the MPLS network and the internet';
    add('1', `E1 and E2 have joined, each with one interface in ${both}. They don’t know about each other yet. All they have is a session to the Controller.`);
    w.stage = 1; add('2', 'E2 announces its two TLOCs. A TLOC names one attachment to one transport: system IP 10.255.0.2, a color such as mpls, and IPsec. The addresses and a key for each come along.', { msg: { path: ['E2', 'INET', 'CTL'], text: 'TLOCs, keys', short: 'TLOCs', pkt: ['omp', 'E2', 'TLOC routes and keys'] } });
    w.stage = 2; add('3', 'Then the network behind it: 10.10.2.0/24 in VPN 10. Its next hop isn’t an address but E2’s TLOCs.', { msg: { path: ['E2', 'INET', 'CTL'], text: '10.10.2.0/24', short: 'route', pkt: ['omp', 'E2', 'a route for VPN 10'] } });
    w.stage = 3; add('4', hub ? 'The Controller passes it on to E1, but its policy changes the content. E1 gets HUB’s TLOCs as the next hop and never hears about E2’s.' : 'The Controller passes everything on to E1 without a change. The route is known now and still invalid, because no tunnel to its TLOCs is up.', { msg: { path: ['CTL', 'INET', 'E1'], text: 'TLOCs, route', short: 'route', pkt: ['omp', 'CTL', 'TLOCs, keys and a route'] } });
    add('5', `E1 has ${nh}’s keys and addresses, so it can encrypt at once. There is no IKE. BFD packets go through every tunnel, one a second, to find out which ones work.`, { msg: { path: ['E1', 'MPLS', nh], text: 'BFD', short: 'BFD', pkt: ['bfd', 'E1', nh, 'mpls'] } });
    w.stage = 4;
    add('6', color === 'open' ? 'Two of the four tunnels answer. The other two join different colors, and nothing connects this MPLS network to the internet. They will stay down for as long as the network exists.' : 'Both tunnels answer. With restrict on the colors, E1 tried only mpls to mpls and biz-internet to biz-internet, so no session is down for good.', { msg: { path: [nh, 'INET', 'E1'], text: 'BFD', short: 'BFD', pkt: ['bfd', 'E1', nh, 'inet'] } });
    add('7', hub ? 'A’s packet for B goes to HUB, is decrypted and routed there, and leaves in a second tunnel. HUB pays for this with its bandwidth, and you get one place for a firewall.' : 'A’s packet for B goes straight to E2. Both routes are equally good, so E1 spreads the flows over the two colors. This flow happened to get mpls.', { data: true });
    if (fail === 'mpls') {
      w.cut = ['E2-mpls']; add('0 s', 'The MPLS provider loses E2’s site. No interface goes down, so nobody has a reason to withdraw anything. E1 keeps sending into the hole.', { data: true });
      w.seen = ['E2-mpls']; add('7 s', `Seven Hellos in a row went unanswered. ${hub ? 'HUB, not E1, loses its tunnel to E2 over mpls' : 'BFD takes the mpls tunnel down, and with it that copy of the route'}. The Controller had no part in this.`, {});
      add('next', hub ? 'E1 still uses mpls to HUB, and HUB goes on over the internet. Each router decides for its own tunnels.' : 'The next packet takes biz-internet. The route over mpls is still there, marked invalid. If the tunnel recovers, it is used again without a word from the Controller.', { data: true });
    } else if (fail === 'split') {
      w.cut = ['E1-mpls', 'E2-inet']; add('0 s', 'Two providers fail at once. E1 has only the internet left, and E2 has only MPLS. Both sites can still reach a Controller.', { data: true });
      w.seen = [...w.cut]; add('7 s', hub ? 'BFD removes the dead tunnels. HUB is attached to both networks and still has one tunnel to each site.' : 'BFD removes the dead tunnels, and now none is left between E1 and E2. The route is still in the OMP table, and both copies are invalid.');
      add('next', hub ? 'The packet crosses the internet to HUB and MPLS from there. A site with both transports is a bridge between colors, which is a good reason for having one.' : 'E1 drops the packet. HUB is attached to both networks and could help, but no route points to it. A full mesh isn’t more robust by itself. Now try hub and spoke.', { data: true });
    } else if (fail === 'ctl') {
      w.ctl = 'lost'; add('0 s', 'The only Controller dies. The tunnels run between the sites, so traffic doesn’t notice.', { data: true });
      w.ctl = 'grace'; add('60 s', 'The OMP hold time ends, and E1 declares the peer down. It doesn’t delete anything. Graceful restart lets it use what it knows for 12 more hours.');
      w.cut = ['E2-mpls']; w.seen = ['E2-mpls']; add('1 h', 'Now the MPLS provider loses E2 as well. BFD notices after 7 seconds and traffic moves to the internet. Failover needs no Controller.', { data: true });
      w.extra = true; add('2 h', `Somebody adds ${NEW} at E2. E2 has nobody to tell, so E1 never learns of it. No policy change reaches any site either. What exists keeps working, and nothing new does.`);
      w.stage = 9; w.ctl = 'gone'; add('12 h', 'The graceful restart timer ends, and E1 deletes all OMP routes. The tunnels would still work. The packet is dropped because nobody knows where it should go.', { data: true });
    }
    return { ev, hub, nh, policy, color, fail };
  }

  /* ---- 3. Application-aware routing. One Hello a second measures each tunnel. ---- */
  const SLA = { loss: 1, lat: 150, jit: 30 }, BASE = { mpls: { lat: 30, jit: 2 }, inet: { lat: 45, jit: 8 } }, SLOW = 200, EVERY = 20;
  const TIMERS = { '600x6': [600, 6], '120x5': [120, 5], '10x6': [10, 6] };
  /* bad(color, probe) says what happens to probe number n, counted from the start of the fault. The buckets before it are clean. */
  function measure(color, k, [P, N], bad) {
    let lost = 0, lat = 0, sent = 0; const last = { lost: 0 };
    for (let b = k - N; b < k; b++) for (let i = 1; i <= P; i++) { const n = b * P + i, x = n > 0 ? bad(color, n) : null; sent++; if (x === 'lost') { lost++; if (b === k - 1) last.lost++; } else lat += x === 'slow' ? SLOW : BASE[color].lat; }
    const loss = (100 * lost) / sent, mean = lat / (sent - lost), jit = BASE[color].jit;
    return { sent, lost, last: last.lost, loss, lat: mean, jit, meets: loss <= SLA.loss + 1e-9 && mean <= SLA.lat && jit <= SLA.jit };
  }
  const clock = t => (t < 120 ? `${t} s` : `${t / 60} min`);
  function aware({ fault = 'loss', timers = '600x6', miss = 'any' } = {}) {
    const T = TIMERS[timers], [P, N] = T, ev = []; let mend = Infinity;
    const bad = (c, n) => (n > mend ? null : fault === 'blip' ? (c === 'mpls' && n === 1 ? 'lost' : null) : fault === 'slow' ? (c === 'mpls' ? 'slow' : null) : (fault === 'loss' && c === 'mpls') || fault === 'both' ? (n % EVERY === 0 ? 'lost' : null) : null);
    const at = k => { const mpls = measure('mpls', k, T, bad), inet = measure('inet', k, T, bad); return { mpls, inet, voice: mpls.meets ? 'mpls' : inet.meets ? 'inet' : { any: 'any', backup: 'inet', strict: 'drop' }[miss] }; };
    const add = (t, s, note, o = {}) => ev.push({ t, label: o.label || clock(t), ...s, note, sick: !!o.sick, bfd: o.bfd || 'up', suffers: !!o.suffers, poll: o.poll || 0, probe: o.probe, lost: !!o.lost });
    const pct = x => `${+x.toFixed(2)}%`, ms = x => `${Math.round(x)} ms`, what = m => (fault === 'slow' ? `mean latency is ${ms(m.lat)}` : `mean loss is ${pct(m.loss)}`), lim = fault === 'slow' ? '150 ms' : '1%';
    let s = at(0);
    add(0, s, 'The policy says: voice must have at most 1% loss, 150 ms of latency and 30 ms of jitter, and mpls is the preferred color. Both tunnels meet that, so voice uses mpls.', { label: 'before' });
    if (fault === 'dead') {
      add(0, s, 'The MPLS path goes dark. E1’s interface stays up, and voice disappears into the hole.', { sick: true, suffers: true, lost: true });
      s = { ...s, voice: 'inet' }; add(BFD.hello * BFD.mult, s, 'Seven Hellos in a row are missing, and BFD takes the tunnel down. Voice and everything else move to biz-internet at once.', { sick: true, bfd: 'down', probe: true });
      add(P, s, `The first poll comes after ${clock(P)}. It had nothing to do with the rescue. A dead path is found by the Hello timer, whatever you set here.`, { sick: true, bfd: 'down', poll: 1 });
      return { ev, move: 7, back: null, P, N, fault };
    }
    const say = { loss: 'The MPLS network starts to drop every twentieth packet. Callers hear it at once. BFD stays up, because it takes seven losses in a row to bring it down.', slow: 'Latency on MPLS jumps from 30 to 200 ms. Callers start to talk over each other. Every Hello is still answered, so BFD stays up.', both: 'Both networks start to drop every twentieth packet. BFD stays up on both.', blip: 'One single Hello is lost on MPLS. Callers don’t notice anything.' }[fault];
    add(0, s, say, { sick: true, suffers: fault !== 'blip', probe: true });
    let k = 1, move = null, back = null;
    if (fault === 'blip') mend = 1;
    for (; ; k++) {
      s = at(k); if (s.voice !== 'mpls') break;
      if (fault === 'blip') { add(k * P, s, `Poll 1. One lost Hello in ${s.mpls.sent.toLocaleString('en-US')} is ${pct(s.mpls.loss)}, far below the limit. Nothing happens, which is right.`, { poll: 1, probe: true }); return { ev, move: null, back: null, P, N, fault }; }
      add(k * P, s, k === 1 ? `Poll 1, after ${clock(P)}. The router averages over the last ${N} polls, and ${N - 1} of them are from before the fault. The ${what(s.mpls)}, and ${s.mpls.loss === 1 ? 'exactly 1% is still allowed' : `the limit is ${lim}`}. Voice stays.` : `Poll ${k}. The ${what(s.mpls)}, still ${s.mpls.lat === 150 || s.mpls.loss === 1 ? 'at' : 'under'} the limit. Voice stays on the bad path.`, { sick: true, suffers: true, poll: k, probe: true });
    }
    move = k * P;
    const goes = { inet: miss === 'backup' && fault === 'both' ? 'No tunnel meets the SLA, so voice goes to the backup color, biz-internet. It is as bad as the other.' : 'Voice moves to biz-internet.', any: 'No tunnel meets the SLA, so voice is treated as if there were no rule and spreads over all tunnels. The call goes on, badly.', drop: 'No tunnel meets the SLA, and the policy says strict. E1 drops all voice. A bad call has become no call.' }[s.voice];
    add(move, s, `Poll ${k}, after ${clock(move)}. The ${what(s.mpls)}, over the limit of ${lim}. ${goes}${fault === 'blip' ? ` With only ${s.mpls.sent} Hellos in the window, one is enough.` : ''}`, { sick: fault !== 'blip', suffers: fault === 'both', poll: k, probe: true, lost: s.voice === 'drop' });
    if (fault !== 'blip') { mend = move; add(move, s, `The provider repairs it right away. ${s.voice === 'drop' ? 'Voice is still dropped' : 'Voice doesn’t go back yet'}, because the bad polls are still in the average.`, { label: 'fixed', suffers: s.voice === 'drop', lost: s.voice === 'drop' }); }
    const first = k + 1; while (at(k + 1).voice !== 'mpls') k++;
    const before = at(k), b0 = k; k++; s = at(k); back = k * P;
    if (b0 >= first) add(b0 * P, before, `${b0 === first ? `Poll ${b0}` : `Polls ${first} to ${b0}`}. The bad polls are still inside the window. The ${what(before.mpls)}, so nothing changes.`, { poll: b0, probe: true, suffers: before.voice === 'drop', lost: before.voice === 'drop' });
    add(back, s, `Poll ${k}, after ${clock(back)}. The ${what(s.mpls)}, within the limit again. Voice returns to mpls, its preferred color.`, { poll: k, probe: true });
    return { ev, move, back, P, N, fault };
  }
  const api = { SITE, CTRL, COLOR, UP, COLORS, PORTS, ORG, BFD, NEW, SLA, TIMERS, join, overlay, aware, measure, clock };
  if (node) module.exports = api; else root.Sdwan = api;
})(typeof self !== 'undefined' ? self : this);
