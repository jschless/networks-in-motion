/* Layer 2 protection on one access switch, S1. No drawing code.
   edge() plays one morning: A asks for an address, resolves its gateway and sends a ping, while X misbehaves.
   port() plays arrivals of MAC addresses on one access port with port security. */
(function (root) {
  const ZERO = '0.0.0.0', ALL = '255.255.255.255', FF = 'ff:ff:ff:ff:ff:ff';
  const MAC = { A: '02:00:00:00:00:0a', B: '02:00:00:00:00:0b', C: '02:00:00:00:00:0c', X: '02:00:00:00:00:66', P: '02:00:00:00:00:50', R1: '02:00:00:00:10:01', S1: '02:00:00:00:20:01' };
  const IP = { A: '10.0.10.21', X: '10.0.10.66', P: '10.0.10.50', R1: '10.0.10.1', fake: '10.0.10.121', far: '10.0.99.10' };
  const PORT = { A: 'Gi0/1', X: 'Gi0/2', P: 'Gi0/3', R1: 'Gi0/24' };
  const LEASE = 28800, SERVER = ['Offer', 'Ack', 'Nak'];
  const dots = m => m.replace(/:/g, '').replace(/(.{4})(?=.)/g, '$1.');
  /* What each mistake needs: the lowest and highest protection level at which it means anything. */
  const NEEDS = { none: [0, 3], uplink: [1, 3], option: [1, 3], arptrust: [2, 3], alone: [2, 2], printer: [2, 3], reload: [2, 3] };

  /* ---- The three checks. cfg = { snoop, dai, ipsg, trust, arpTrust, acl }, table = [{ mac, ip, port }] ---- */
  const bound = (table, port, mac, ip) => table.some(b => b.port === port && b.ip === ip && (!mac || b.mac === mac));
  /* Snooping looks at the kind of message. Only a trusted port may send what a server sends. */
  const snoop = (cfg, port, m) => !cfg.snoop || cfg.trust.includes(port) || !SERVER.includes(m.type);
  /* DAI compares the sender fields in the ARP body. The ARP ACL is asked first, then the table. */
  const dai = (cfg, table, port, a) => !cfg.dai || cfg.arpTrust.includes(port) || cfg.acl.some(e => e.ip === a.sip && e.mac === a.smac) || bound(table, port, a.smac, a.sip);
  /* IP source guard compares the source address of each IP packet on an access port. DHCP itself is let through to snooping. */
  const ipsg = (cfg, table, port, src) => !cfg.ipsg || port === PORT.R1 || bound([...table, ...cfg.fixed], port, null, src);

  /* o = { event: 'none' | 'dhcp' | 'arp' | 'ip', level: 0..3, mistake } */
  function edge(o) {
    const { event, level, mistake } = o, [lo, hi] = NEEDS[mistake];
    if (level < lo || level > hi) throw new Error(`${mistake} needs level ${lo} to ${hi}`);
    const listed = mistake !== 'printer';
    const cfg = { snoop: level >= 1 && mistake !== 'alone', dai: level >= 2, ipsg: level >= 3, trust: mistake === 'uplink' ? [] : [PORT.R1], arpTrust: mistake === 'arptrust' ? [] : [PORT.R1],
      acl: level >= 2 && listed ? [{ mac: MAC.P, ip: IP.P }] : [], fixed: level >= 3 && listed ? [{ mac: MAC.P, ip: IP.P, port: PORT.P }] : [], insert: mistake === 'option' };
    const steps = [], S = { A: { ip: null, gw: null, arp: null, state: 'no address' }, table: [], leases: [], arpDrops: 0, arpOk: 0, dhcpDrops: 0, ipDrops: 0, log: [] };
    const healthy = cfg.snoop && !['uplink', 'option'].includes(mistake);
    const bind = (who, ip) => { if (cfg.snoop) S.table.push({ who, mac: MAC[who], ip, port: PORT[who] }); };
    const add = (kind, text, x = {}) => steps.push({ kind, text, hops: [], ...x, now: JSON.parse(JSON.stringify(S)) });
    /* A message goes in to S1 and out to each port in `to`. dropAt says who throws it away. */
    const send = (kind, from, to, pkt, text, dropAt) => add(kind, text, { from, to, pkt, dropAt, hops: dropAt === 'S1' ? [[from, 'S1', 'drop']] : [[from, 'S1'], ...to.map(t => ['S1', t, ...(dropAt === t ? ['drop'] : [])])] });
    const log = s => S.log.push(s), badArp = (kind, who, mac, sip, tip) => { S.arpDrops++; log(`%SW_DAI-4-DHCP_SNOOPING_DENY: 1 Invalid ARPs (${kind}) on ${PORT[who]}, vlan 10.([${dots(mac)}/${sip}/${kind === 'Req' ? '0000.0000.0000' : dots(MAC.A)}/${tip}/09:14:02 UTC Tue Mar 3 2026])`); };

    const NAME = ['no protection', 'DHCP snooping', 'DHCP snooping and ARP inspection', 'DHCP snooping, ARP inspection and IP source guard'][level];
    if (healthy && mistake !== 'reload') bind('X', IP.X);
    S.leases = mistake === 'uplink' || mistake === 'option' ? [] : ['X'];

    /* ---- A gets an address ---- */
    if (mistake === 'reload') {
      S.A = { ip: IP.A, gw: IP.R1, arp: null, state: 'cut off' }; S.leases = ['X', 'A'];
      add('start', `S1 has just restarted. Its binding table was only in memory, so it is empty. A and X still have their leases and see no reason to ask again.${event === 'dhcp' ? ' With nobody asking for an address, X has nothing to answer.' : ''}`);
    } else {
      add('start', `A is about to start up and ask for an address. S1 has ${mistake === 'alone' ? 'ARP inspection, but nobody turned on DHCP snooping' : NAME}. ${{ none: 'No one is up to anything.', dhcp: 'X runs a DHCP server of its own.', arp: 'X wants A’s traffic.', ip: 'X wants to pass for A.' }[event]}`);
      const d = (type, x = {}) => ({ dhcp: true, type, ...x });
      const out = cfg.snoop ? (cfg.trust.length ? ['R1'] : []) : ['R1', 'X', 'P'], o82 = cfg.insert;
      if (!out.length) { send('discover', 'A', [], d('Discover'), 'A broadcasts a Discover. S1 sends client messages only to trusted ports, and it has none. The message ends here, and nothing is logged.', 'S1'); }
      else if (o82) {
        send('discover', 'A', out, d('Discover', { o82 }), 'S1 adds option 82, which says which port A is on. R1 reads that as the mark of a relay, but the relay address is zero. That makes no sense to R1, so it throws the Discover away.', 'R1');
      } else send('discover', 'A', out, d('Discover'), cfg.snoop ? `A broadcasts a Discover. S1 sends it only to its trusted port, ${PORT.R1}. ${event === 'dhcp' ? 'X doesn’t even hear the question.' : ''}`.trim() : 'A broadcasts a Discover, and S1 floods it to everyone in the VLAN. X gets a copy too.');
      const stuck = !out.length || o82, rogue = event === 'dhcp' && !cfg.snoop;
      if (stuck) {
        add('noaddress', `A tries again and again, and then gives itself an address that starts with 169.254. ${o82 ? 'S1 has forwarded everything, so its counters look fine. The reason is in a debug on R1.' : `R1 never heard a thing. ${PORT.R1} has to be trusted.`}`);
      } else {
        const [srv, ip] = rogue ? ['X', IP.fake] : ['R1', IP.A];
        if (event === 'dhcp' && cfg.snoop) { S.dhcpDrops++; log(`%DHCP_SNOOPING-5-DHCP_SNOOPING_UNTRUSTED_PORT: DHCP_SNOOPING drop message on untrusted port, message type: DHCPOFFER, MAC sa: ${dots(MAC.X)}`); send('rogue', 'X', [], d('Offer', { from: 'X', ip: IP.fake }), `X sends an Offer anyway, on the chance that somebody is asking. Only servers send Offers, and ${PORT.X} isn’t trusted. S1 drops it and logs X’s MAC address.`, 'S1'); }
        if (rogue) send('offer', 'X', ['A'], d('Offer', { from: 'X', ip }), `X answers first. It offers ${ip} and names itself, ${IP.X}, as the default gateway.`);
        send('offer', 'R1', ['A'], d('Offer', { from: 'R1', ip: IP.A }), rogue ? 'R1’s Offer arrives a moment later. A already has one, and most clients take the first.' : `R1 offers ${IP.A}, with itself as the gateway.${cfg.snoop ? ` It comes in on ${PORT.R1}, which is trusted.` : ''}`);
        send('request', 'A', out, d('Request', { sid: IP[srv], ip }), `A asks for ${ip} and names the server it chose${rogue ? ': X. R1 sees that and withdraws its offer' : ''}.`);
        S.A = { ip, gw: IP[srv], arp: null, state: 'address' }; if (!rogue) { bind('A', ip); S.leases.push('A'); }
        send('ack', srv, ['A'], d('Ack', { from: srv, ip }), rogue ? `X confirms. A now has a working address and a gateway that belongs to X. Nothing on A looks wrong.` : cfg.snoop ? `R1 confirms, and S1 is listening. It writes down that ${ip} belongs to ${dots(MAC.A)} on ${PORT.A}. The later checks need this entry.` : `R1 confirms. ${mistake === 'alone' ? 'Without snooping, S1 writes nothing down.' : 'S1 just passes the message on and remembers nothing about it.'}`);
      }
    }

    /* ---- A looks for its gateway ---- */
    const arp = x => ({ arp: true, ...x }), way = () => (S.A.arp === MAC.X ? 'X' : S.A.arp ? 'R1' : null);
    const ask = { op: 1, smac: MAC.A, dmac: FF, sip: S.A.ip, tip: S.A.gw };
    if (S.A.ip) {
      if (!dai(cfg, S.table, PORT.A, ask)) {
        badArp('Req', 'A', MAC.A, S.A.ip, S.A.gw); S.A.state = 'cut off';
        send('denied', 'A', [], arp(ask), `A asks for its gateway’s MAC address. S1 looks for ${S.A.ip} in the binding table and finds nothing on ${PORT.A}. It drops an honest question.`, 'S1');
      } else {
        S.arpOk += cfg.dai ? 1 : 0;
        send('ask', 'A', ['R1', 'X', 'P'], arp(ask), `A asks who has ${S.A.gw}.${cfg.dai ? ` S1 compares A’s own address and MAC with the table. They match the entry for ${PORT.A}, so the request goes out.` : ''}`);
        const g = S.A.gw === IP.R1 ? 'R1' : 'X', reply = { op: 2, smac: MAC[g], dmac: MAC.A, sip: S.A.gw, tip: IP.A === S.A.ip ? IP.A : S.A.ip, tmac: MAC.A };
        if (!dai(cfg, S.table, PORT[g], reply)) {
          badArp('Res', g, MAC[g], S.A.gw, S.A.ip); S.A.state = 'cut off';
          send('denied', g, [], arp(reply), `R1 answers, but ${PORT.R1} isn’t trusted for ARP. R1 never asked for a lease, so it has no entry. S1 drops the real gateway’s answer.`, 'S1');
        } else {
          S.A.arp = MAC[g]; S.A.state = g === 'X' ? 'via X' : 'online'; S.arpOk += cfg.dai ? 1 : 0;
          send('reply', g, ['A'], arp(reply), g === 'X' ? 'X answers. This ARP reply is perfectly true. The lie was in the lease.' : `R1 answers, and A stores the pair.${cfg.dai ? ` S1 doesn’t check it, because ${PORT.R1} is trusted.` : ''}`);
        }
      }
    }
    /* ---- X claims the gateway's address ---- */
    if (event === 'arp' && S.A.ip) {
      const lie = { op: 2, smac: MAC.X, dmac: MAC.A, sip: IP.R1, tip: S.A.ip, tmac: MAC.A };
      if (!dai(cfg, S.table, PORT.X, lie)) { badArp('Res', 'X', MAC.X, IP.R1, S.A.ip); send('caught', 'X', [], arp(lie), `X tells A that ${IP.R1} is at X’s MAC address. ${S.table.length ? `The table has ${IP.X} for ${PORT.X} and nothing else` : 'The table has no entry at all'}, so S1 drops the claim.`, 'S1'); }
      else { S.A.arp = MAC.X; S.A.state = 'via X'; send('lie', 'X', ['A'], arp(lie), `X tells A that ${IP.R1} is at X’s MAC address. ARP has no way to prove or doubt it, so A overwrites its entry.${cfg.snoop ? ' Snooping watches DHCP and has no opinion on ARP.' : ''}`); }
    }
    /* ---- A sends a packet out of the subnet ---- */
    if (S.A.ip) {
      const w = way(), ping = { ping: true, src: S.A.ip, smac: MAC.A, dmac: S.A.arp };
      if (!w) add('silent', `A has ${S.A.ip} and still can’t reach anything. Without its gateway’s MAC address, it can’t send a single packet out of the subnet.`);
      else if (w === 'X') add('stolen', `A’s ping to ${IP.far} goes to X, which passes it on to R1. A gets its answer and suspects nothing. X can read and change whatever isn’t encrypted.`, { from: 'A', to: ['X'], pkt: ping, hops: [['A', 'S1'], ['S1', 'X'], ['X', 'S1'], ['S1', 'R1']], serial: true });
      else send('ping', 'A', ['R1'], ping, `A’s ping to ${IP.far} goes straight to R1.${cfg.ipsg ? ` S1 lets it in because ${S.A.ip} is bound to ${PORT.A}.` : ''}`);
    }
    /* ---- X borrows A's address ---- */
    if (event === 'ip' && S.A.ip) {
      const ping = { ping: true, src: IP.A, smac: MAC.X, dmac: MAC.R1 };
      if (!ipsg(cfg, S.table, PORT.X, IP.A)) { S.ipDrops++; send('ipcaught', 'X', [], ping, `X sends a packet with A’s address, ${IP.A}, as the source. IP source guard ${bound(S.table, PORT.X, null, IP.X) ? `allows only ${IP.X} on ${PORT.X}` : `has no entry for ${PORT.X}`}, so the packet is dropped in hardware.`, 'S1'); }
      else send('spoof', 'X', ['R1'], ping, `X sends a packet with A’s address, ${IP.A}, as the source. S1 forwards it, and every log beyond this point will blame A.${cfg.dai ? ' ARP inspection reads only ARP, and this is an ordinary IP packet.' : ''}`);
    }
    /* ---- The printer, with an address that DHCP never gave out ---- */
    if (cfg.dai && ['none', 'alone', 'printer', 'reload'].includes(mistake)) {
      const q = { op: 1, smac: MAC.P, dmac: FF, sip: IP.P, tip: IP.R1 };
      if (dai(cfg, S.table, PORT.P, q)) { S.arpOk++; send('printer', 'P', ['R1', 'A', 'X'], arp(q), `The printer has a static address, ${IP.P}, so it will never be in the snooping table. S1 lets its ARP through because an ARP ACL lists it.`); }
      else { badArp('Req', 'P', MAC.P, IP.P, IP.R1); send('printerdown', 'P', [], arp(q), `The printer has a static address, ${IP.P}. It never spoke DHCP, so it isn’t in the table, and nobody wrote an ARP ACL for it. S1 drops its ARP.`, 'S1'); }
    }
    const st = S.A.state;
    if (steps[steps.length - 1].kind !== 'noaddress') add('end', st === 'cut off' ? { alone: 'ARP inspection without snooping cuts off everyone who uses DHCP. The switch did what it was told: nothing is in the table, so nothing is allowed.', reload: 'The outage lasts until each host renews, which can be half a lease away. Keep the table in a file, and S1 reads it back after a restart.', arptrust: 'Every host on S1 loses its gateway as its ARP entry expires. Trust the uplink for ARP as well. It is a separate command from trust for DHCP.' }[mistake]
      : st === 'via X' ? `A is online and notices nothing. ${event === 'dhcp' ? 'The clue is in its lease: the wrong server and the wrong gateway.' : `The clue is in its ARP cache: ${IP.R1} and ${IP.X} share one MAC address.`}`
      : mistake === 'printer' ? 'A is fine and the printer is gone. It won’t show at once: the printer works until the ARP entries for it expire elsewhere.'
      : event === 'ip' && !cfg.ipsg ? 'A is online, and X can act in A’s name. IP source guard is the check for that.'
      : event === 'none' ? (level ? `A is online, and S1 has ${cfg.dai ? 'checked every step' : 'a record of who has which address'}. In a quiet network, the table is all you see of it.` : 'All is well, because nobody abused the trust.')
      : 'A is online, and X got nowhere. S1 counted the attempt.');
    return { o, cfg, steps, end: steps[steps.length - 1].now };
  }

  /* ---- Port security ---- */
  const MAX_TABLE = 8192, RECOVER = 300;
  /* o = { story: 'desk' | 'swap' | 'reload' | 'flood', max: 1..3, learn: 'dynamic' | 'sticky' | 'saved', mode: 'off' | 'protect' | 'restrict' | 'shutdown' } */
  function port(o) {
    const { story, max, learn, mode } = o, on = mode !== 'off', sticky = learn !== 'dynamic', steps = [];
    const S = { up: true, err: false, secure: [], saved: [], count: 0, last: null, dropped: 0, table: 1, heard: [], plugged: story === 'desk' ? ['A', 'B', 'C'] : story === 'flood' ? ['X'] : ['A'], log: [] };
    const add = (kind, text, x = {}) => steps.push({ kind, text, hops: [], ...x, now: JSON.parse(JSON.stringify(S)) });
    const name = m => (m.length === 1 ? MAC[m] : m), who = m => (m.length === 1 ? m : 'X');
    const down = () => { S.heard = []; S.table = 1; S.secure = S.secure.filter(e => e.sticky); };
    const trip = m => { S.log.push(`%PM-4-ERR_DISABLE: psecure-violation error detected on Gi0/1, putting Gi0/1 in err-disable state`, `%PORT_SECURITY-2-PSECURE_VIOLATION: Security violation occurred, caused by MAC address ${dots(name(m))} on port GigabitEthernet0/1.`); };
    /* One frame. Returns what the port did with it. */
    const judge = m => {
      if (S.err) return 'off';
      if (!S.heard.includes(m)) { S.heard.push(m); }
      S.table = 1 + S.heard.length;
      if (!on) return 'plain';
      S.last = m;
      if (S.secure.some(e => e.m === m)) return 'known';
      if (S.secure.length < max) { S.secure.push({ m, sticky }); if (learn === 'saved') S.saved = S.secure.map(e => e.m); return 'learned'; }
      if (mode !== 'protect') S.count++;
      if (mode === 'restrict') S.log.push(`%PORT_SECURITY-2-PSECURE_VIOLATION: Security violation occurred, caused by MAC address ${dots(name(m))} on port GigabitEthernet0/1.`);
      if (mode === 'shutdown') { S.err = true; trip(m); down(); }
      S.dropped++;
      return 'violation';
    };
    const full = () => `${S.secure.length} of ${max}`;
    const act = { protect: 'S1 drops the frame and tells nobody: no log, no trap, no counter.', restrict: 'S1 drops the frame, writes a log message and raises the violation counter. The port stays up.', shutdown: 'S1 shuts the whole port down and marks it err-disabled.' }[mode];
    const frame = (m, lead = '') => {
      const r = judge(m), w = who(m), via = story === 'desk' ? [[w, 'D'], ['D', 'S1']] : [[w, 'S1']], drop = r === 'violation' || r === 'off';
      const say = lead || `${w} sends a frame`, seen = steps.some(x => x.m === m);
      const text = { plain: `. S1 ${seen ? 'already has' : 'learns'} ${dots(name(m))} on Gi0/1 and forwards the frame. It would take any number of addresses here.`, known: '. S1 knows this address, so the frame passes.',
        learned: `. There is room, so S1 makes the address secure${sticky ? ` and writes it into the running configuration${learn === 'saved' ? ', which somebody then saves' : ''}` : ''}. That is ${full()}.`,
        violation: `, but the port already has its ${['one address', 'two addresses', 'three addresses'][max - 1]}. ${act}${mode === 'shutdown' && story === 'desk' ? ' Everybody behind D is offline, including the people who were allowed.' : ''}`, off: '. The port is down, so it goes nowhere.' }[r];
      const hops = drop ? [...via.slice(0, -1), [...via[via.length - 1], 'drop']] : [...via, ['S1', 'G']];
      add(r, say + text, { from: w, m, hops: r === 'off' && story !== 'desk' ? [[w, 'S1', 'drop']] : hops }); return r;
    };
    const recover = () => { if (!S.err) return false; S.err = false; add('recover', `${RECOVER} seconds later, error recovery brings the port back, if you configured it. Otherwise somebody has to enter shutdown and no shutdown.${sticky && S.secure.length ? ' Sticky addresses are still in the configuration.' : ' Dynamic addresses are gone, so the port starts from nothing.'}`); return true; };

    add('start', { desk: 'Somebody put a small desk switch, D, under the desk. A, B and C share one wall port.', swap: 'A is the laptop that belongs on this port. Later, somebody plugs B in instead.', reload: 'A is the laptop that belongs on this port. Tonight S1 restarts, and by morning B is plugged in.', flood: 'X is one device that will send frames from thousands of invented source addresses. G is the gateway and H is a host on another port.' }[story]);
    if (story === 'desk') {
      ['A', 'B', 'C'].forEach(m => { if (!S.err) frame(m); });
      if (!S.err) frame('A', 'A sends another frame');
      else { frame('A', 'A sends another frame'); recover(); const again = ['A', 'B', 'C'].slice(0, max + 1); let hit = false; for (const m of sticky ? [again[max]] : again) if (!hit) hit = frame(m, sticky ? `${m} sends again` : '') === 'violation'; }
      const left = ['A', 'B', 'C'].filter(m => !S.secure.some(e => e.m === m));
      add('end', !on ? 'Three devices on one port, and nobody will ever know.' : S.err ? 'The port goes down again. Recovery without removing the cause gives you an outage every five minutes.' : !left.length ? 'All three fit under the maximum. The limit counts addresses. It doesn’t know a desk switch from a laptop.' : `${left.join(' and ')} ${left.length > 1 ? 'have' : 'has'} a link light and no network. ${mode === 'protect' ? 'Nothing on S1 says why, so this can take a long afternoon.' : 'The log on S1 has the address and the port.'}`);
    } else if (story === 'swap' || story === 'reload') {
      frame('A');
      if (story === 'swap') { S.plugged = []; S.up = false; down(); add('unplug', `A is unplugged, and the link goes down. ${!on ? 'S1 forgets A.' : sticky ? 'A’s address is sticky, so it stays.' : 'S1 forgets A’s address, because dynamic secure addresses live only as long as the link.'}`); }
      else { S.plugged = ['B']; S.up = false; S.heard = []; S.table = 1; S.secure = learn === 'saved' ? S.secure : []; add('unplug', `S1 restarts overnight. ${!on ? 'It has no list to lose.' : learn === 'saved' ? 'A’s address was in the startup configuration, so it is back.' : sticky ? 'A’s address was sticky, but only in the running configuration. Nobody saved it, so it is gone.' : 'A’s address was dynamic, so it is gone.'}`); }
      S.plugged = ['B']; S.up = true; const r = frame('B', 'B is plugged in and sends its first frame');
      if (r === 'violation' && mode === 'shutdown') { recover(); frame('B', 'B sends again'); } else frame('B', 'B sends again');
      const held = S.secure.some(e => e.m === 'A'), inB = S.secure.some(e => e.m === 'B');
      add('end', !on ? 'S1 takes whatever is plugged in.' : !held ? `B is now the secure address. ${story === 'reload' && learn === 'sticky' ? 'Sticky without a save protects you only until the next restart.' : 'Port security with dynamic addresses limits how many devices there are, not which ones.'}` : inB ? 'A and B both hold a place now. A’s sticky address will block somebody else later, on a port where A no longer is.' : 'B stays out, which is what sticky is for. It is also why a new laptop means a call to the network team.');
    } else {
      const mac = i => '02:00:00:66:' + [(i >> 8) & 255, i & 255].map(x => x.toString(16).padStart(2, '0')).join(':');
      frame(mac(1), 'X sends its first frame');
      for (let i = 2; i <= max + 1 && on && !S.err; i++) frame(mac(i), `X sends a frame with another source address`);
      if (!on) { S.table = 201; add('burst', 'A few hundred frames later, S1 has a few hundred entries on Gi0/1. No real desk has that many devices.', { m: mac(200), from: 'X', hops: [['X', 'S1'], ['S1', 'G']] });
        S.table = MAX_TABLE; add('full', `The table is full at ${MAX_TABLE} entries. S1 can’t learn anything new until old entries age out, and X keeps its own entries fresh.`, { m: mac(8000), from: 'X', hops: [['X', 'S1'], ['S1', 'G']] });
        add('leak', 'H connects now, and there is no room for its address. G sends H a private frame. S1 doesn’t know where H is, so it floods the frame to every port, and X gets a copy.', { from: 'G', leak: true, hops: [['G', 'S1'], ['S1', 'H'], ['S1', 'X']] });
        add('end', 'The switch now treats unicast to new hosts like broadcast. Nothing is down, and the only sign is a full table and a lot of flooding.');
      } else {
        if (!S.err) { const n = 5000; S.dropped += n; if (mode === 'restrict') S.count += n; add('burst', `X sends ${n} more. S1 drops them all. ${mode === 'restrict' ? 'The counter climbs. Each one also costs the switch some CPU, so watch that with restrict.' : 'The counter stays at zero.'}`, { m: mac(900), from: 'X', hops: [['X', 'S1', 'drop']] }); }
        add('leak', `H connects, and there is plenty of room to learn its address. G’s private frame goes to H and to nobody else.`, { from: 'G', leak: true, hops: [['G', 'S1'], ['S1', 'H']] });
        add('end', `The table is safe. ${mode === 'protect' ? 'But S1 kept quiet about it, so you don’t know that X is there.' : mode === 'restrict' ? 'X can still use the network with its secure addresses, and you know where it is.' : 'X is off the network, and the log says where it was.'}`);
      }
    }
    return { o, steps, end: steps[steps.length - 1].now };
  }

  const api = { ZERO, ALL, FF, MAC, IP, PORT, LEASE, NEEDS, MAX_TABLE, dots, snoop, dai, ipsg, edge, port };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.L2sec = api;
})(typeof self !== 'undefined' ? self : this);
