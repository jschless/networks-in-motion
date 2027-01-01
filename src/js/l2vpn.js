/* Layer 2 VPNs over MPLS.
   pw(): two provider edge routers signal one pseudowire (RFC 8077, formerly 4447, with the Ethernet rules of RFC 4448).
   lan(): three of them act as one switch (RFC 4762), as E-LAN or E-Tree.
   cut(): something breaks in the provider's network, and two customer routers find out, or don't. */
(function (root) {
  const LO = { PE1: '10.255.0.1', P: '10.255.0.2', PE2: '10.255.0.4' };
  /* P's labels for the two loopbacks, and the pseudowire label that each PE gave the other. */
  const LSP = { PE2: 204, PE1: 201 }, VC = { PE1: 150, PE2: 450 }, ID = 100;
  const A = { ip: '10.20.0.1', mac: '02:00:00:00:0a:0a' }, B = { ip: '10.20.0.2', mac: '02:00:00:00:0b:0b' }, C = { ip: '10.20.0.3', mac: '02:00:00:00:0c:0c' }, HOST = { A, B, C };
  const TYPE = { 4: 'Ethernet VLAN', 5: 'Ethernet' }, TAGS = { none: [], one: [110], two: [3100, 110] };
  const and = xs => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);

  /* ---- Figure 1. s: { fault: 'none' | 'id' | 'mtu' | 'type' | 'cw', tags: 'none' | 'one' | 'two' } ---- */
  function decide(l, r) { return l.id !== r.id || l.type !== r.type ? 'unknown' : l.mtu !== r.mtu ? 'mtu' : 'up'; }
  /* A label, perhaps a control word, and the customer's whole Ethernet header travel along with the packet. */
  const need = (ip, tags, cw) => ip + 14 + 4 * tags + (cw ? 4 : 0) + 8;
  function pw(s) {
    const cfg = { PE1: { id: ID, type: 5, mtu: 1500, cw: 1 }, PE2: { id: s.fault === 'id' ? 200 : ID, type: s.fault === 'type' ? 4 : 5, mtu: s.fault === 'mtu' ? 9000 : 1500, cw: s.fault === 'cw' ? 0 : 1 } };
    const ev = [], st = { sess: false, got: { PE1: null, PE2: null }, sent: { PE1: null, PE2: null }, up: false, cw: false };
    const add = e => ev.push({ ...e, st: JSON.parse(JSON.stringify(st)) });
    const other = { PE1: 'PE2', PE2: 'PE1' };
    const map = (from, cw, note, state) => { const m = { ...cfg[from], cw, label: VC[from] }; st.sent[from] = m; st.got[other[from]] = m; add({ from, to: other[from], label: `Label ${VC[from]}, ID ${m.id}`, short: `${VC[from]}`, sig: { kind: 'map', from, m }, note, state }); };
    add({ note: 'Each PE has a customer port and the loopback of the other PE in its configuration. They share no link, so the ordinary LDP Hellos, which stay on one link, can’t bring them together.', state: { PE1: 'no PW', PE2: 'no PW' } });
    add({ from: 'PE1', to: 'PE2', label: 'Targeted Hello', short: 'Hello', sig: { kind: 'hello', from: 'PE1' }, note: 'PE1 sends a targeted Hello straight to PE2’s loopback. P forwards it like any other packet and isn’t involved.' });
    add({ from: 'PE2', to: 'PE1', label: 'Targeted Hello', short: 'Hello', sig: { kind: 'hello', from: 'PE2' }, note: 'PE2 does the same. Without this line on both sides, or an “accept” on one of them, there is no session.' });
    st.sess = true; add({ note: 'PE2 has the higher address and opens the TCP session to port 646. This is the same LDP as between neighbors. So far the PEs can talk, and nothing is connected yet.', state: { PE1: 'LDP', PE2: 'LDP' } });
    map('PE1', 1, `PE1 offers label ${VC.PE1} for circuit ${ID}. With it go the type (Ethernet), the MTU of the customer port (1500) and the wish for a control word.`);
    const P2 = cfg.PE2, tell = { none: `PE2 offers label ${VC.PE2} with the same ID, type, MTU and control word.`, id: 'PE2 offers a label for circuit 200. Someone typed the wrong number there.', type: 'PE2 offers a label for circuit 100, but of type 4, Ethernet VLAN. PE1 uses type 5, Ethernet.', mtu: 'PE2 offers a label for circuit 100, and its customer port has an MTU of 9000.', cw: 'PE2 offers a label for circuit 100 without a control word.' }[s.fault];
    map('PE2', P2.cw, tell);
    const r = decide(cfg.PE1, P2), key = { id: 'The ID and the type are part of the name of a pseudowire. ', type: 'The ID and the type are part of the name of a pseudowire. ' }[s.fault] || '';
    if (r !== 'up') {
      add({ note: r === 'mtu' ? 'The names match, and both sides have a label. But the two MTUs differ, and the standard forbids using the pseudowire then. It stays down on both sides, with the LDP session up.' : `${key}So PE1 has a label for something it doesn’t know, and nothing for its own circuit. The session is up, the pseudowire is down.`, state: { PE1: 'PW down', PE2: 'PW down' } });
      add({ from: 'A', to: 'PE1', label: 'ARP request', short: 'ARP', data: true, drop: true, frame: { k: 'req', at: 'ac1', lost: true }, note: 'A asks for B’s MAC address. PE1 has nowhere to send the frame and drops it. A’s port is still up, so to A this looks like a host that doesn’t answer.' });
      return { s, cfg, ev, up: false, cw: false, reason: r, need: need(1500, TAGS[s.tags].length, true) };
    }
    if (P2.cw !== cfg.PE1.cw) {
      add({ from: 'PE1', to: 'PE2', label: 'Withdraw: wrong C-bit', short: 'Withdraw', sig: { kind: 'withdraw', from: 'PE1', m: { ...cfg.PE1, label: VC.PE1 } }, note: 'PE1 prefers a control word and PE2 doesn’t want one. The side that asked for more gives in: PE1 takes its label back, with the reason “wrong C-bit”.' });
      st.sent.PE1 = st.got.PE2 = null; ev[ev.length - 1].st = JSON.parse(JSON.stringify(st));
      add({ from: 'PE2', to: 'PE1', label: 'Release', short: 'Release', sig: { kind: 'release', from: 'PE2', m: { ...cfg.PE1, label: VC.PE1 } }, note: 'PE2 confirms that it has forgotten the label.' });
      map('PE1', 0, 'PE1 offers the label again, this time without a control word. Now both sides agree.');
    }
    const cw = !!(cfg.PE1.cw && P2.cw); st.up = true; st.cw = cw;
    add({ note: `The ${cw ? 'two offers match' : 'offers match now'}, so the pseudowire is up. ${cw ? '' : 'It works without a control word, which is easy to overlook. '}Each PE connects its customer port to it. Nobody looks at MAC addresses here.`, state: { PE1: 'PW up', PE2: 'PW up' } });
    const t = TAGS[s.tags].length, tagged = t === 0 ? '' : t === 1 ? ' Its VLAN tag 110 goes along untouched, because this is a whole port.' : ' Both VLAN tags go along untouched, because this is a whole port.', f = (from, to, k, at, label, short, note) => add({ from, to, label, short, data: true, frame: { k, at, cw, tags: s.tags }, note });
    f('A', 'PE1', 'req', 'ac1', 'ARP request', 'ARP', `A asks for B’s MAC address, as on any LAN.${tagged}`);
    f('PE1', 'P', 'req', 'core1', `${LSP.PE2} over ${VC.PE2}`, `${LSP.PE2}/${VC.PE2}`, `PE1 puts the complete frame behind ${cw ? 'a control word and ' : ''}two labels. ${VC.PE2} is PE2’s label for this pseudowire, and ${LSP.PE2} is P’s label for PE2.`);
    f('P', 'PE2', 'req', 'core2', `${VC.PE2}`, `${VC.PE2}`, 'P reads only the outer label. PE2 asked it to remove that one, so the pseudowire label arrives alone.');
    f('PE2', 'B', 'req', 'ac2', 'ARP request', 'ARP', `Label ${VC.PE2} tells PE2 which customer port to use. B receives exactly what A sent.`);
    f('B', 'PE2', 'rep', 'ac2', 'ARP reply', 'Reply', 'B answers. For both of them, the provider is a piece of cable.');
    f('PE2', 'P', 'rep', 'core2', `${LSP.PE1} over ${VC.PE1}`, `${LSP.PE1}/${VC.PE1}`, `In this direction PE2 uses PE1’s label, ${VC.PE1}. A pseudowire is two one-way paths, and each can break alone.`);
    f('P', 'PE1', 'rep', 'core1', `${VC.PE1}`, `${VC.PE1}`, 'P removes the outer label again.');
    f('PE1', 'A', 'rep', 'ac1', 'ARP reply', 'Reply', 'A has B’s MAC address and can start talking. It will never see a hop in between.');
    return { s, cfg, ev, up: true, cw, reason: 'up', need: need(1500, t, cw) };
  }

  /* ---- Figure 2. s: { from: 'A' | 'B', what: 'none' | 'tree' | 'pw' | 'split' | 'stp' | 'loop' } ---- */
  const PES = ['PE1', 'PE2', 'PE3'], SITE = { PE1: 'A', PE2: 'B', PE3: 'C' }, AT = { A: 'PE1', B: 'PE2', C: 'PE3' }, LAPS = 8;
  function lan(s) {
    const gone = (a, b) => s.what === 'pw' && [a, b].sort().join() === 'PE2,PE3', split = s.what !== 'split', cable = s.what === 'loop', tree = s.what === 'tree', leaf = h => tree && h !== 'A';
    const ports = { PE1: ['A', 'PE2', 'PE3'], PE2: ['B', 'PE1', 'PE3'], PE3: ['C', 'PE1', 'PE2'], A: ['PE1'], B: cable ? ['PE2', 'C'] : ['PE2'], C: cable ? ['PE3', 'B'] : ['PE3'] };
    for (const p of PES) ports[p] = ports[p].filter(x => !gone(p, x));
    const mac = Object.fromEntries(Object.keys(ports).map(x => [x, {}])), got = { A: 0, B: 0, C: 0 }, steps = [], dst = 'C', src = s.from, isPE = x => PES.includes(x), said = new Set(); let moved = 0;
    const uniq = xs => [...new Set(xs)].sort(), once = k => !said.has(k) && said.add(k), one = xs => uniq(xs).length === 1;
    /* One switch handles one frame: learn, look up, send. Returns its copies and the ones that a rule held back. */
    function bridge(at, from, f) {
      const old = mac[at][f.src], mine = at === f.src, out = [], held = [];
      if (!mine) { if (old && old !== from) moved += 1; mac[at][f.src] = from; }
      if (!isPE(at) && (f.dst === at || f.dst === '*')) got[at] += 1;
      if (at === f.dst) return { out, held };
      const known = f.dst !== '*' && mac[at][f.dst], list = (known ? [known] : ports[at]).filter(x => x !== from), g = from === SITE[at] ? { ...f, leaf: leaf(from) } : f;
      for (const to of list) {
        const why = !isPE(at) ? null : isPE(to) ? (split && isPE(from) ? 'split' : null) : g.leaf && leaf(to) ? 'leaf' : null;
        if (why) held.push({ at, to, why }); else out.push({ from: at, to, f: g });
      }
      return { out, held };
    }
    const snap = o => steps.push({ held: [], ...o, mac: JSON.parse(JSON.stringify(mac)), got: { ...got }, moved });
    function run(kind, f) {
      let wave = (mac[f.src][f.dst] ? [mac[f.src][f.dst]] : ports[f.src]).map(to => ({ from: f.src, to, f })), held = [], n = 0, prev = [];
      while (wave.length) {
        n += 1; snap({ kind, n, wave, held, note: say(kind, n, wave, prev, held) }); if (n >= LAPS) return true;
        const r = wave.map(m => bridge(m.to, m.from, m.f)); prev = wave; held = r.flatMap(x => x.held); wave = r.flatMap(x => x.out);
      }
      /* The last copies have landed. What a rule held back there belongs to the same moment. */
      const l = steps[steps.length - 1]; if (held.length) { const x = rules(held); if (x) l.note += ` ${x}`; l.held = [...l.held, ...held]; }
      Object.assign(l, { mac: JSON.parse(JSON.stringify(mac)), got: { ...got }, moved }); return false;
    }
    const names = xs => and(uniq(xs)), pl = (xs, many, single) => (one(xs) ? single : many);
    function rules(held) {
      const sh = held.filter(h => h.why === 'split').map(h => h.at), lf = held.filter(h => h.why === 'leaf'), out = [];
      if (sh.length && !cable && once('split')) out.push(s.what === 'pw' && s.from === 'B' ? 'PE1 doesn’t pass it on to PE3, because it came from a pseudowire. That rule is split horizon, and it takes a full mesh for granted.' : one(sh) ? 'It doesn’t pass the frame on to another PE. That rule is split horizon.' : `${names(sh)} don’t pass it to each other, because each has its own copy already. That rule is split horizon.`);
      if (lf.length && once('leaf')) out.push(`${names(lf.map(h => h.at))} ${pl(lf.map(h => h.at), 'don’t', 'doesn’t')} deliver it to ${names(lf.map(h => h.to))}, because it came from a leaf.`);
      return out.join(' ');
    }
    function say(kind, n, w, prev, held) {
      const ask = kind === 'ask', f = w[0].f, mesh = w.filter(m => isPE(m.from) && isPE(m.to)), down = w.filter(m => isPE(m.from) && !isPE(m.to)), up = w.filter(m => !isPE(m.from)), out = [];
      if (n === 1) return ask ? `${src} asks for ${dst}’s MAC address. The question is a broadcast, so it has to reach everybody.${w.length > 1 ? ' It also goes over the private cable.' : ''}` : kind === 'answer' ? `${dst} has heard the question and answers ${src} directly.` : `${src} has the address now and sends its first ping.`;
      const fresh = mesh.filter(m => prev.some(x => x.to === m.from && !isPE(x.from))), relay = mesh.filter(m => !fresh.includes(m));
      if (fresh.length) {
        const at = fresh.map(m => m.from), back = n > 2;
        if (!ask) out.push(`${at[0]} ${kind === 'answer' ? `learns ${f.src} on its customer port. It already knows that ${f.dst} is behind ${fresh[0].to}` : `has learned that ${f.dst} is behind ${fresh[0].to}`}, so it sends a single copy there.`);
        else if (!back && one(at)) out.push(`${at[0]} learns that ${f.src} is behind its customer port. It sends a copy into ${fresh.length > 1 ? 'both of its pseudowires' : 'its only pseudowire'}.`);
        else if (once('again')) out.push(`${names(at)} ${pl(at, 'get', 'gets')} the same frame from ${pl(at, 'their', 'its')} customer port. To ${pl(at, 'them', at[0])}, it looks as if ${f.src} had moved there, so ${pl(at, 'they flood', 'it floods')} it once more.`);
        else out.push(`${names(at)} ${pl(at, 'flood', 'floods')} the frame into the core yet again.`);
      }
      if (relay.length) { const at = relay.map(m => m.from), to = relay.map(m => m.to); out.push(once('relay') ? `${names(at)} ${pl(at, 'pass', 'passes')} the frame from one pseudowire to the next, so ${one(at) ? `${names(to)} ${pl(to, 'get', 'gets')}` : uniq(to).length === 1 ? `${to[0]} gets` : 'each gets'} another copy. Nothing in the frame says that it has been here before.` : `${names(at)} ${pl(at, 'pass', 'passes')} ${pl(at, 'the copies', 'both copies')} on to ${names(at) === names(to) ? 'each other' : names(to)}${to.includes(AT[src]) ? `, which now believes that ${src} is in the core` : ''}.`); }
      if (down.length) { const at = down.map(m => m.from), to = down.map(m => m.to); out.push(ask && once('down') ? `${names(at)} ${pl(at, 'learn', 'learns')} which pseudowire ${f.src} is behind and ${pl(at, 'deliver', 'delivers')} the frame to ${names(to)}.` : to.includes(src) && ask && once('echo') ? `${names(to)} ${pl(to, 'get', 'gets')} another copy. For ${src} it is its own question, coming back.` : `${names(to)} ${pl(to, 'get', 'gets')} ${ask ? 'another copy' : 'the frame, and nobody else does'}.`); }
      if (up.length) { const at = up.map(m => m.from), cab = up.filter(m => !isPE(m.to)); out.push(cab.length && once('cable') ? `${names(cab.map(m => m.from))} ${pl(cab.map(m => m.from), 'are switches, too, and send', 'is a switch, too, and sends')} the frame over the private cable.` : cab.length === up.length ? `The frame crosses the cable again.` : `${names(at)} ${pl(at, 'send', 'sends')} the frame from the cable back to the provider.`); }
      const r = rules(held); if (r) out.push(r);
      return out.join(' ');
    }
    snap({ kind: 'start', n: 0, wave: [], note: { none: 'Three PEs have a pseudowire between each pair. Together they act as one switch, and the customer has one LAN at three sites.', tree: 'This is an E-Tree. A is the root. B and C are leaves, which may talk to the root and not to each other.', pw: 'The pseudowire between PE2 and PE3 is missing. Both still have one to PE1.', split: 'Split horizon is off. A PE may pass a frame from one pseudowire to another.', stp: 'The customer also has a private cable between B and C. The provider carries their spanning tree messages, so C blocks its end of the cable.', loop: 'The customer also has a private cable between B and C. The provider drops their spanning tree messages, so nobody sees a loop and nothing is blocked.' }[s.what] });
    const storm = run('ask', { src, dst: '*' }); let ok = false;
    if (!storm && got[dst]) { run('answer', { src: dst, dst: src }); run('ping', { src, dst }); ok = got[dst] > 1; }
    const end = storm ? (s.what === 'split' ? 'This never ends. Two copies circle in opposite directions, and every lap delivers to all three sites. Ethernet has no time to live, so nothing ages out.' : `This never ends. Every lap gives all sites another copy, and ${src}’s address keeps moving between ports. Ethernet has no time to live, so somebody has to pull a cable.`)
      : !ok ? (tree ? 'C never hears the question, and that is what the customer ordered. B and C can both reach A.' : 'C never hears the question, and no PE reports an error. A reaches both B and C, so two tests out of three pass.')
        : { none: 'From now on each frame takes one path. For that, the PEs had to learn the customer’s addresses. With only two sites, one pseudowire is enough and nobody has to learn anything.', tree: 'The root reaches every leaf, as on a normal LAN. Now let B ask for C.', pw: 'A and C don’t notice anything. Now let B ask for C.', stp: 'The cable stays blocked, so there is one path between any two sites. Without the spanning tree messages, both ends would open.' }[s.what];
    const l = steps[steps.length - 1]; steps.push({ ...l, kind: 'end', n: 0, wave: storm ? l.wave : [], held: [], note: end });
    return { s, steps, ok, storm, ports, cable: s.what === 'stp' || s.what === 'loop', blocked: s.what === 'stp' ? 'C' : null };
  }

  /* ---- Figure 3. s: { fault: 'ac' | 'core' | 'label', cust: 'static' | 'ospf' | 'bfd', pass: 'off' | 'on' }. Times in seconds after the fault. ---- */
  const DEAD = 40, NEXT = 5, BFD = 0.9, TX = 0.3, IGP = 0.5, STATUS = 0.05;
  function cut(s) {
    const S = { R1: 'up', R2: 'up', pw1: 'up', pw2: 'up', why1: '', n1: s.cust === 'static' ? 'none' : 'Full', n2: s.cust === 'static' ? 'none' : 'Full', r1: 'pw', r2: 'pw', t: null, broken: false }, steps = [];
    const add = (t, note, o = {}) => { S.t = t; const fwd = S.r1 === 'backup' ? 'backup' : !S.broken ? 'pw' : 'lost', back = S.r2 === 'backup' ? 'backup' : !S.broken || s.fault === 'label' ? 'pw' : 'lost'; steps.push({ ...S, fwd, back, ok: fwd !== 'lost' && back !== 'lost', note, msg: null, ...o }); };
    const see = id => { const n = id === 'R1' ? 'n1' : 'n2'; S[id === 'R1' ? 'r1' : 'r2'] = 'backup'; if (S[n] !== 'none') S[n] = 'Down'; }, port = id => { S[id] = 'down'; see(id); };
    const how = { static: 'Both routers use static routes over the service, with a backup route that takes over only if the port goes down.', ospf: 'Both routers run OSPF over the service, with the normal timers and a static backup route.', bfd: 'Both routers run OSPF over the service, with BFD every 300 ms and a static backup route.' }[s.cust];
    add(null, `R1 and R2 are the customer’s routers, and the service looks like one cable between them. ${how}`);
    S.broken = true;
    if (s.fault === 'ac') {
      port('R2'); S.pw2 = 'down'; add(0, 'Someone cuts the cable between PE2 and R2. R2’s port goes down, so R2 uses its backup at once. R1’s port leads to PE1, and that cable is fine.');
      S.pw1 = 'down'; S.why1 = 'ac'; add(STATUS, 'PE2 tells PE1 over LDP that its customer port is down. The label stays in place, and only the status changes. Now the provider knows at both ends.', { msg: { kind: 'notify', from: 'PE2', code: 6 } });
      if (s.pass === 'on') { port('R1'); add(0.1, 'PE1 passes the news on in the only way a cable can: it shuts R1’s port. R1 uses its backup, and hardly a packet is lost.'); }
    } else if (s.fault === 'core') {
      add(0, 'The link between P and PE2 fails, and the core has no other path. Both customer ports stay up, because both cables are fine.');
      S.pw1 = S.pw2 = 'down'; S.why1 = 'route'; add(IGP, 'The core’s routing protocol removes the two loopbacks. Without a label path to each other, both PEs take the pseudowire down. The customer sees none of it.');
      if (s.pass === 'on') { port('R1'); port('R2'); add(0.6, 'Both PEs shut their customer ports. R1 and R2 see a dead cable and use their backups.'); }
    } else {
      add(0, `A line card in PE2 loses its entry for label ${VC.PE2}. Frames from R1 arrive there and disappear. Frames from R2 still get through.`);
      add(0.1, s.pass === 'on' ? 'LDP is up, both labels are in place, and both PEs call the pseudowire up. Shutting the customer’s port would help, but neither PE has a reason to.' : 'LDP is up, both labels are in place, and both PEs call the pseudowire up. No alarm goes off at the provider.');
    }
    const open = () => S.r1 === 'pw', quick = s.cust === 'bfd';
    if (open()) {
      if (s.cust === 'static') add(60, s.fault === 'label' ? 'A minute later nothing has changed. R1 sends and hears nothing back. A static route trusts the port, and the port is up.' : s.fault === 'ac' ? 'A minute later R1 still sends into the service. A static route trusts the port, and the port is up. R1’s own logs show nothing.' : 'A minute later both routers still send into the service. A static route trusts the port, and both ports are up.');
      else if (s.fault === 'label') {
        see('R2'); add(quick ? BFD : DEAD, quick ? 'R2 has missed three BFD packets from R1. It declares R1 gone and uses its backup. R1 still hears R2 and sees no problem yet.' : 'R2 has heard no Hello from R1 for 40 seconds. It drops the neighbor and uses its backup. R1 still hears R2 and sees no problem yet.');
        see('R1'); S.n1 = quick ? 'Down' : 'Init'; add(quick ? BFD + TX : DEAD + NEXT, quick ? 'R2’s next BFD packet says “down”. That is how R1 learns that its own packets don’t arrive. It uses its backup, too.' : 'R2’s next Hello doesn’t list R1 anymore. R1 falls back to Init and uses its backup, too.', { msg: quick ? { kind: 'bfd', from: 'R2', state: 'Down' } : { kind: 'hello', from: 'R2', seen: [] } });
      } else {
        const both = s.fault === 'core'; see('R1'); if (both) see('R2');
        const who = both ? 'R1 and R2 have' : 'R1 has', act = both ? 'They drop each other and use their backups.' : 'It drops the neighbor and uses its backup.';
        add(quick ? BFD : DEAD, quick ? `${who} missed three BFD packets in a row. ${act} The ports never went down.` : `${who} heard no Hello for 40 seconds. ${act} Until then, every packet was lost.`);
      }
    }
    const last = steps[steps.length - 1], first = steps.findIndex(x => x.t !== null && x.ok), lost = first < 0 ? Infinity : steps[first].t;
    add(last.t, lost === Infinity ? 'This outage lasts until somebody calls. Let the customer’s routers test the path themselves, with BFD or a tracked route.' : `The outage lasted about ${lost} seconds. ${s.fault === 'label' ? 'The customer’s routers found it, not the provider. Only traffic through the pseudowire itself can show this fault.' : s.pass === 'on' && lost < 0.9 ? 'This works only for faults that the PEs themselves notice.' : 'The customer’s routers had to find out for themselves.'}`, { end: true });
    return { s, steps, lost };
  }
  const api = { LO, LSP, VC, ID, HOST, TYPE, TAGS, pw, decide, need, lan, PES, SITE, AT, LAPS, cut, DEAD, BFD, and };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.L2vpn = api;
})(typeof self !== 'undefined' ? self : this);
