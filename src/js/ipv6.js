/* IPv6 addresses and neighbor discovery. No drawing code.
   derive() builds an address bit by bit. join() is a host joining a LAN. cache() is one neighbor cache entry over time. */
(function (root) {
  const h2 = n => n.toString(16).padStart(2, '0'), pairs = b => { const o = []; for (let i = 0; i < b.length; i += 2) o.push(b[i] * 256 + b[i + 1]); return o; };
  /* Text to eight 16-bit groups, or null. */
  const parse = s => {
    s = String(s).trim().toLowerCase(); if (!/^[0-9a-f:]+$/.test(s) || s.split('::').length > 2 || /:::/.test(s) || /^:[^:]|[^:]:$/.test(s)) return null;
    const [a, b] = s.split('::'), g = x => (x ? x.split(':') : []), l = g(a), r = g(b); if ([...l, ...r].some(x => !/^[0-9a-f]{1,4}$/.test(x))) return null;
    if (b === undefined ? l.length !== 8 : l.length + r.length > 7) return null;
    return [...l, ...Array(8 - l.length - r.length).fill('0'), ...r].map(x => parseInt(x, 16));
  };
  /* RFC 5952: drop leading zeros, and replace the longest run of two or more zero groups. The first run wins a tie. */
  const short = g => {
    let at = -1, len = 1; for (let i = 0; i < 8; i++) { let n = 0; while (i + n < 8 && !g[i + n]) n++; if (n > len) { at = i; len = n; } }
    const x = g.map(v => v.toString(16)); return at < 0 ? x.join(':') : x.slice(0, at).join(':') + '::' + x.slice(at + len).join(':');
  };
  const full = g => g.map(v => v.toString(16).padStart(4, '0')).join(':'), bytesOf = a => (Array.isArray(a) ? a : parse(a)).flatMap(v => [v >> 8, v & 255]);
  const macBytes = m => { const x = String(m).toLowerCase().replace(/[^0-9a-f]/g, ''); return x.length === 12 && /^[0-9a-f:.\- ]+$/i.test(String(m)) ? x.match(/../g).map(v => parseInt(v, 16)) : null; }, macText = b => b.map(h2).join(':');
  /* Interface ID from a MAC: insert ff:fe in the middle and flip the universal/local bit. */
  const split = m => [...m.slice(0, 3), 0xff, 0xfe, ...m.slice(3)], eui64 = m => { const x = split(m); x[0] ^= 2; return x; };
  const join8 = (prefix, iid) => short([...parse(prefix).slice(0, 4), ...pairs(iid)]);
  /* The group that everyone with the same last 24 bits joins, and the multicast MAC of any group. */
  const group = a => { const b = bytesOf(a); return short([0xff02, 0, 0, 0, 0, 1, 0xff00 | b[13], b[14] * 256 + b[15]]); }, groupMac = g => '33:33:' + macText(bytesOf(g).slice(12));

  const K = [], H0 = []; { const prime = n => { for (let i = 2; i * i <= n; i++) if (n % i === 0) return false; return true; }, frac = x => ((x - Math.floor(x)) * 4294967296) | 0; for (let n = 2; K.length < 64; n++) if (prime(n)) { if (H0.length < 8) H0.push(frac(Math.sqrt(n))); K.push(frac(Math.cbrt(n))); } }
  function sha256(msg) {
    const H = [...H0], n = msg.length, b = [...msg, 128]; while (b.length % 64 !== 56) b.push(0); b.push(0, 0, 0, 0, ...[24, 16, 8, 0].map(s => ((n * 8) >>> s) & 255));
    const rot = (x, k) => (x >>> k) | (x << (32 - k));
    for (let o = 0; o < b.length; o += 64) {
      const w = Array.from({ length: 16 }, (_, i) => (b[o + 4 * i] << 24) | (b[o + 4 * i + 1] << 16) | (b[o + 4 * i + 2] << 8) | b[o + 4 * i + 3]);
      for (let i = 16; i < 64; i++) { const x = w[i - 15], y = w[i - 2]; w[i] = (w[i - 16] + (rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)) + w[i - 7] + (rot(y, 17) ^ rot(y, 19) ^ (y >>> 10))) | 0; }
      let [A, B, C, D, E, F, G, I] = H;
      for (let i = 0; i < 64; i++) { const t1 = (I + (rot(E, 6) ^ rot(E, 11) ^ rot(E, 25)) + ((E & F) ^ (~E & G)) + K[i] + w[i]) | 0, t2 = ((rot(A, 2) ^ rot(A, 13) ^ rot(A, 22)) + ((A & B) ^ (A & C) ^ (B & C))) | 0; I = G; G = F; F = E; E = (D + t1) | 0; D = C; C = B; B = A; A = (t1 + t2) | 0; }
      [A, B, C, D, E, F, G, I].forEach((v, i) => (H[i] = (H[i] + v) | 0));
    }
    return H.flatMap(v => [24, 16, 8, 0].map(s => (v >>> s) & 255));
  }
  /* RFC 7217: hash of prefix, interface, DAD counter and a secret. The low 64 bits are the interface ID. */
  const SECRET = 'a-secret-made-at-install', hashOf = (prefix, dad = 0, what = SECRET) => sha256([...bytesOf(prefix).slice(0, 8), ...[...'eth0'].map(c => c.charCodeAt(0)), dad, ...[...what].map(c => c.charCodeAt(0))]);
  const stable = (prefix, dad = 0) => hashOf(prefix, dad).slice(24), temporary = prefix => hashOf(prefix, 0, 'random bits for today').slice(24);

  /* ---- The address lab ---- */
  /* o = { how: 'eui' | 'stable' | 'hand', prefix, mac } */
  function derive(o) {
    const mac = macBytes(o.mac), rows = [], text = b => b.map(h2).join(':'), bin = v => v.toString(2).padStart(8, '0'); let iid;
    /* seg = [text, mark]. mark: 'hot' just changed, 'box' carried on to the next step. */
    if (o.how === 'eui') {
      const s = split(mac), was = mac[0], now = was ^ 2; iid = eui64(mac);
      rows.push({ name: 'MAC address, 48 bits', segs: [[text(mac.slice(0, 3)), 'box'], [':'], [text(mac.slice(3)), 'box']], say: `The interface’s MAC address is ${text(mac)}. An interface ID needs 64 bits, and a MAC address has only 48.` });
      rows.push({ name: 'Insert ff:fe in the middle', segs: [[text(s.slice(0, 3)) + ':'], ['ff:fe', 'hot'], [':' + text(s.slice(5))]], say: 'Put ff:fe between the two halves. That makes 64 bits, and it leaves a mark: an address with ff:fe in the middle of its last half almost always gives away the MAC address.' });
      rows.push({ name: `Flip the seventh bit: ${h2(was)} becomes ${h2(now)}`, segs: [[bin(was) + ' → ' + bin(now).slice(0, 6)], [bin(now)[6], 'hot'], [bin(now)[7]]], narrow: 1, say: `The seventh bit of the first byte flips, so ${h2(was)} becomes ${h2(now)}. ${was & 2 ? 'This MAC address was assigned locally, so the bit goes from 1 to 0.' : 'This MAC address came from a manufacturer, so the bit goes from 0 to 1.'} Forgetting this step is the classic exam mistake.` });
    } else if (o.how === 'stable') {
      const h = hashOf(o.prefix); iid = h.slice(24);
      rows.push({ name: 'Prefix, interface, attempt, secret', segs: [[short(parse(o.prefix)), 'box'], [', '], ['eth0', 'box'], [', '], ['0', 'box'], [', '], ['secret', 'box']], say: 'The host puts four things together: the prefix, the interface name, a counter that rises after each failed duplicate check, and a secret it made up once and keeps. The MAC address isn’t used.' });
      rows.push({ name: 'Hash them and keep the last 64 bits', segs: [['… ' + text(h.slice(20, 24)) + ':'], [text(iid), 'hot']], say: `The hash gives ${text(iid)}. The same host on the same network always gets the same result. On another prefix the result looks unrelated, so nobody can follow the host from network to network.` });
    } else { iid = bytesOf('::53').slice(8); rows.push({ name: 'Interface ID, typed by hand', segs: [['00:00:00:00:00:00:'], ['00:53', 'hot']], say: 'You chose ::53, a common habit for a DNS server. It is easy to remember and easy to guess, which is fine for a server and pointless for a laptop.' }); }
    const g = [...parse(o.prefix).slice(0, 4), ...pairs(iid)], f = full(g), addr = short(g), gr = group(addr), gm = groupMac(gr), low = f.slice(-7);
    rows.push({ name: 'Prefix and interface ID', segs: [[f.slice(0, 20)], [f.slice(20), 'hot']], say: `The first 64 bits are the prefix from the router advertisement, and the last 64 are the interface ID. A /64 is what SLAAC needs: with any other prefix length on the LAN, hosts can’t make an address this way.` });
    rows.push({ name: 'Shortened', segs: [[addr, 'hot']], say: addr.includes('::') ? `Drop the leading zeros in each group, then replace the longest run of zero groups with a double colon. Do that once only, because two would be ambiguous. The result is ${addr}.` : `Drop the leading zeros in each group. ${g.includes(0) ? 'A single zero group is written as 0. The double colon is for two or more in a row.' : 'There is no run of zero groups, so there is no double colon.'} The result is ${addr}.` });
    rows.push({ name: 'Solicited-node group: the last 24 bits after ff02::1:ff', segs: [['ff02::1:ff'], [low, 'hot']], say: `The host joins the group ${gr}. It is ff02::1:ff00:0 with the last 24 bits of the address, here ${low}. Whoever looks for this address sends the question to this group.` });
    const w = macText(bytesOf(gr).slice(12));
    rows.push({ name: 'Multicast MAC: 33:33 and the group’s last 32 bits', segs: [['33:33:'], [w, 'hot']], say: `On Ethernet the group becomes ${gm}. That is 33:33, then the last 32 bits of the group address. Network cards that haven’t joined can ignore the frame in hardware. An ARP broadcast interrupts every host.` });
    return { rows, iid, addr, full: f, group: gr, mac: gm, ownMac: text(mac) };
  }

  /* ---- A host joins ---- */
  const MAC = { A: '02:00:00:00:00:0a', B: '02:00:00:00:00:0b', R1: '02:00:00:00:10:01', R1w: '02:00:00:00:99:01', S: '02:00:00:00:99:10' };
  const NET = '2001:db8:10::', BAD = '2001:db8:bad::', R1LL = 'fe80::1', BLL = join8('fe80::', eui64(macBytes(MAC.B))), WEB = '2001:db8:99::10', DNS = '2001:db8:99::53', LEASE = '2001:db8:10::1005';
  const ALLN = 'ff02::1', ALLR = 'ff02::2', DHCPS = 'ff02::1:2';
  const RAS = { a: { A: 1, M: 0, O: 0, rdnss: 1 }, ao: { A: 1, M: 0, O: 1 }, m: { A: 0, M: 1, O: 0 }, both: { A: 1, M: 1, O: 0 } };

  /* o = { ra: 'a' | 'ao' | 'm' | 'both', iid: 'eui' | 'stable', fault: 'none' | 'dup' | 'acl' | 'rogue' | 'nora' } */
  function join(o) {
    const F = RAS[o.ra], acl = o.fault === 'acl', ev = [], st = { up: true, ll: null, globals: [], gws: [], dns: '', r1: [], web: '' };
    let now = 0;
    const copy = () => JSON.parse(JSON.stringify(st));
    /* e = { from, to: [who hears it], pkts, slip, short, drop: node that discards it, data } */
    const add = (note, e = {}, after = () => {}) => { after(); ev.push({ t: now, note, ...e, st: copy() }); };
    const make = (prefix, dad = 0) => join8(prefix, o.iid === 'eui' ? eui64(macBytes(MAC.A)) : stable(prefix, dad));
    const r1 = (addr, state) => { const x = st.r1.find(e => e.addr === addr); if (x) x.state = state; else st.r1.push({ addr, mac: MAC.A, state }); };
    const icmp = (from, h) => ({ kind: 'nd', smac: MAC[from], ...h });
    const dadNs = list => ({ from: 'A', to: ['B', 'R1'], slip: 'NS, DAD', short: 'NS', pkts: list.map(a => icmp('A', { type: 'ns', src: '::', dst: group(a), target: a, dad: 1 })) });
    const plural = (n, a, b) => (n > 1 ? b : a);

    /* R1 needs A's MAC address to send it anything. With ICMPv6 filtered, it can ask but never hears the answer. */
    const resolve = (dst, why) => {
      if (st.r1.some(x => x.addr === dst && x.state !== 'INCMP')) return true;
      const src = dst.startsWith('fe80') ? R1LL : NET + '1';
      add(`${why} R1 doesn’t know the MAC address of ${dst}. It asks the group ${group(dst)}, which A has joined.`, { from: 'R1', to: ['A', 'B'], slip: 'NS', pkts: [icmp('R1', { type: 'ns', src, dst: group(dst), target: dst })] }, () => r1(dst, 'INCMP'));
      const na = { from: 'A', to: ['R1'], slip: 'NA', pkts: [icmp('A', { type: 'na', src: dst, dst: src, target: dst, S: 1, O: 1 })] };
      if (!acl) { add(`A answers with a neighbor advertisement that carries its MAC address, ${MAC.A}. R1’s entry goes from incomplete to reachable.`, na, () => r1(dst, 'REACH')); return true; }
      add('A answers at once, but the ACL on R1 drops the neighbor advertisement as it comes in, because it is ICMPv6. R1’s entry stays incomplete.', { ...na, drop: 'R1' });
      now += 3; add(`R1 asks three times, one second apart, and every answer is dropped the same way. It gives up and discards what it had for ${dst}.`, {}, () => { st.r1 = st.r1.filter(x => x.addr !== dst); });
      return false;
    };

    /* 1. Link-local, then duplicate address detection. */
    let ll = make('fe80::');
    add(`A’s link comes up. Without asking anyone, A makes the link-local address ${ll}. It is tentative: A may not use it yet.`, {}, () => { st.ll = { addr: ll, state: 'tentative' }; });
    add(`Duplicate address detection. A sends a neighbor solicitation for its own address, from the unspecified address ::, to the group ${group(ll)}. An answer would mean that somebody already has it.`, dadNs([ll]));
    if (o.fault === 'dup') {
      now += 0.01;
      const na = { from: 'B', to: ['A', 'R1'], slip: 'NA', pkts: [icmp('B', { type: 'na', src: ll, dst: ALLN, target: ll, S: 0, O: 1 })] };
      if (o.iid === 'eui') {
        add(`B already uses ${ll} and says so to all nodes, because :: can’t be answered. A must not use the address.`, na, () => { st.ll.state = 'duplicate'; });
        add('This interface ID came from the MAC address, so a duplicate suggests that two machines have the same MAC address. The standard tells A to stop using IPv6 on this interface. It stays that way until someone steps in.', {}, () => { st.up = false; st.web = 'failed'; });
        return { ev, o };
      }
      const nll = make('fe80::', 1);
      add(`B already uses ${ll} and says so to all nodes, because :: can’t be answered. A must not use the address.`, na, () => { st.ll.state = 'duplicate'; });
      now += 1; ll = nll;
      add(`A raises the counter that goes into its hash and gets a different address, ${ll}. A host with stable privacy addresses can try again. A host with EUI-64 can’t.`, {}, () => { st.ll = { addr: ll, state: 'tentative' }; });
      add(`A checks the new address in the same way, with the group ${group(ll)}.`, dadNs([ll]));
    }
    now += 1;
    add(`One second of silence means that the address is free. A can now talk to its neighbors${o.fault === 'nora' ? '' : ', including the router'}, but no router will forward a link-local address.`, {}, () => { st.ll.state = 'preferred'; });

    /* 2. Find a router. */
    const rs = { from: 'A', to: ['R1', 'B'], slip: 'RS', pkts: [icmp('A', { type: 'rs', src: ll, dst: ALLR })] };
    if (o.fault === 'nora') {
      add('A asks all routers to announce themselves with a router solicitation to ff02::2. R1 has IPv6 addresses but routes no IPv6, because ipv6 unicast-routing is missing. It hasn’t joined that group and ignores the message.', rs);
      now += 4; add('Four seconds later A asks again. Still nothing.', rs);
      now += 4; add('A asks a third time. This is the last try.', rs);
      now += 1; add(`A has a link-local address, no global address and no default route. Opening ${WEB} fails at once with “network unreachable”. Hosts on this link can still reach each other through fe80 addresses.`, {}, () => { st.web = 'failed'; });
      return { ev, o };
    }
    if (acl) {
      add('A sends a router solicitation to ff02::2. The ACL on R1’s interface denies ICMPv6 coming in, so R1 never sees it.', { ...rs, drop: 'R1' });
      now += 4; add('Four seconds later A asks again, with the same result.', { ...rs, drop: 'R1' });
      now += 2;
    } else {
      add('A doesn’t wait for the next periodic announcement. It asks all routers with a router solicitation to ff02::2. The message includes A’s MAC address, so R1 already has a cache entry for it.', rs, () => r1(ll, 'STALE'));
      now += 0.2;
    }
    const flags = [F.M && 'M', F.O && 'O'].filter(Boolean).join(' and '), fresh = (prefix, from) => { const l = [{ addr: make(prefix), how: o.iid === 'eui' ? 'EUI-64' : 'stable', state: 'tentative', len: 64, from }]; if (o.iid === 'stable') l.push({ addr: join8(prefix, temporary(prefix)), how: 'temporary', state: 'tentative', len: 64, from }); return l; };
    const ra = (who, x) => ({ from: who, to: who === 'R1' ? ['A', 'B'] : ['A', 'R1'], slip: who === 'B' ? 'RA from B' : 'RA', short: 'RA', pkts: [icmp(who, { type: 'ra', src: who === 'R1' ? R1LL : BLL, dst: ALLN, ...x })] });
    const names = l => l.map(x => x.addr).join(' and ');
    const mine = F.A ? fresh(NET, 'R1') : [];
    add(`${acl ? 'R1 also announces itself every few minutes, and its ACL doesn’t filter what it sends itself. ' : ''}R1’s router advertisement gives A a default route through ${R1LL} and the prefix ${NET}/64. ${F.A ? `Its autonomous flag is set, so the host makes ${names(mine)}.` : 'Its autonomous flag is clear, so the host makes no address from it.'}${flags ? ` The ${flags} flag sends the host to DHCPv6${F.M ? ' for an address' : ' for the other settings'}.` : ''}`,
      ra('R1', { prefix: NET, ...F, pref: 'medium' }), () => { st.gws.push({ who: 'R1', via: R1LL, mac: MAC.R1, pref: 'medium' }); st.globals.push(...mine); if (F.rdnss) st.dns = DNS; });
    const bad = o.fault === 'rogue' ? fresh(BAD, 'B') : [];
    if (bad.length) { now += 0.3; add(`B, a laptop sharing its connection, also sends router advertisements. Its prefix is ${BAD}/64 and its preference is high. A believes it, because nothing in the message proves who is a router. B becomes the first choice for A’s default route.`, ra('B', { prefix: BAD, A: 1, M: 0, O: 0, pref: 'high' }), () => { st.gws.unshift({ who: 'B', via: BLL, mac: MAC.B, pref: 'high' }); st.globals.push(...bad); }); }
    const all = [...mine, ...bad];
    if (all.length) {
      add(`Every address is checked, not only the first. A sends ${plural(all.length, 'one solicitation for its new address', `${['', '', 'two', 'three', 'four'][all.length]} solicitations, one for each new address`)}.`, dadNs(all.map(x => x.addr)));
      now += 1; add(`Nobody answers within a second, so ${plural(all.length, 'the address is', 'the addresses are')} ready.${o.iid === 'stable' ? ' For its own connections A prefers the temporary address, which it replaces about once a day. The stable one is for connections coming in.' : ''}`, {}, () => { st.globals.forEach(x => { x.state = 'preferred'; }); });
    }
    /* 3. DHCPv6, when a flag asks for it. */
    if (F.M || F.O) {
      const c = (from, msg, x = {}) => ({ from, to: from === 'A' ? ['R1', 'B'] : ['A'], slip: msg, short: { Solicit: 'Solic', Advertise: 'Adv', Request: 'Req', 'Information-request': 'Info' }[msg] || msg, pkts: [{ kind: 'dhcp', msg, smac: MAC[from], dmac: from === 'A' ? undefined : MAC.A, src: from === 'A' ? ll : R1LL, dst: from === 'A' ? DHCPS : ll, ...x }] });
      now += 0.1;
      if (F.M) {
        add('A sends a DHCPv6 Solicit to ff02::1:2, the group for DHCPv6 servers and relays. It identifies itself with a DUID, not with its MAC address. R1 is the server here.', c('A', 'Solicit'));
        const ok = resolve(ll, 'R1 wants to offer an address.');
        if (ok) {
          add(`R1 offers ${LEASE} and a DNS server. There is no default gateway in DHCPv6. A got that from the router advertisement and could not have got it here.`, c('R1', 'Advertise', { lease: LEASE }));
          add('A asks for the address it was offered.', c('A', 'Request', { lease: LEASE }));
          add(`R1 confirms the lease. Now the server has a record of who uses ${LEASE}, which is the main reason to choose stateful DHCPv6.`, c('R1', 'Reply', { lease: LEASE }), () => { st.dns = DNS; st.globals.push({ addr: LEASE, how: 'DHCPv6', state: 'tentative', len: 128, from: 'R1' }); });
          add('An address from a server gets the same check as any other.', dadNs([LEASE]));
          now += 1; add(F.A ? `A now has ${['', '', 'two', 'three', 'four', 'five'][st.globals.length]} global addresses, because M doesn’t switch SLAAC off. To make DHCPv6 the only source, clear the A flag on the prefix.` : `${LEASE} is ready. DHCPv6 gives a bare address. That ${NET}/64 is on this link comes from the L flag in the router advertisement.`, {}, () => { st.globals.forEach(x => { x.state = 'preferred'; }); });
        } else add('A never hears an offer, so it gets no address from DHCPv6. DHCPv6 is UDP and the ACL permits it, yet it fails, because the answer needs neighbor discovery.');
      } else {
        add('The O flag means that DHCPv6 has more to say. A already has an address, so it sends only an Information-request.', c('A', 'Information-request'));
        if (resolve(ll, 'R1 wants to reply.')) add('R1 replies with the DNS server. It records nothing, so this is called stateless DHCPv6.', c('R1', 'Reply'), () => { st.dns = DNS; });
        else add('A never hears the reply, so it has an address but no DNS server.');
      }
    }
    /* 4. A TCP connection to a server behind R1. */
    now += 0.1;
    const gw = st.gws[0], own = st.globals.filter(x => x.from === gw.who), from = own.find(x => x.how === 'temporary') || own[0];
    if (!from) { add(`A has a default route but only a link-local address, and routers don’t forward those. It can’t open a connection to ${WEB}.`, {}, () => { st.web = 'failed'; }); return { ev, o }; }
    st.src = from.addr; st.path = ['A', gw.who];
    const tcp = (a, b, reply) => ({ from: a, to: [b], data: 1, slip: reply ? 'SYN-ACK' : 'SYN', pkts: [{ kind: 'tcp', reply, smac: MAC[a === 'R1' && b === 'S' ? 'R1w' : a], dmac: MAC[a === 'S' ? 'R1w' : b], src: reply ? WEB : from.addr, dst: reply ? from.addr : WEB, hop: a === 'R1' ? 63 : 64 }] });
    const syn = `A opens a connection to ${WEB} from ${from.addr}. The next hop is ${gw.via}, and A knows its MAC address from the router advertisement`;
    if (gw.who === 'B') {
      add(`${syn}. The next hop is B, and B has no route to anywhere. The packet ends there.`.replace('The next hop is B, and', 'That is B, and'), { ...tcp('A', 'B'), drop: 'B' }, () => { st.web = 'waiting'; });
      now += 1; add('R1 is healthy and A ignores it. Look for a second default route and a prefix you don’t recognize. RA guard on the access ports would have stopped B’s message at the switch.', {}, () => { st.web = 'failed'; });
      return { ev, o };
    }
    st.path = ['A', 'R1', 'S'];
    add(`${syn}, so it needs no solicitation. The source is A’s global address, because the link-local one would never get an answer.`, tcp('A', 'R1'), () => { st.web = 'waiting'; });
    add(`R1 lowers the hop limit and forwards the packet to the server. ${acl ? 'TCP is permitted, so everything looks fine so far.' : 'The server is one hop further on.'}`, tcp('R1', 'S'));
    add('The server answers, and the answer reaches R1.', tcp('S', 'R1', 1));
    if (!resolve(from.addr, 'The answer is for A.')) { add('The server saw the connection and A never hears back. A ping to R1 fails too, but the real damage is that R1 can’t find anyone on the link. An ACL must let neighbor discovery through.', {}, () => { st.web = 'failed'; }); return { ev, o }; }
    add('R1 delivers the answer. The connection works. A joined the network with no address configured on it and no broadcast.', tcp('R1', 'A', 1), () => { st.web = 'open'; });
    return { ev, o };
  }

  /* ---- One neighbor cache entry ---- */
  const REACHABLE = 30, DELAY = 5, PROBE = 1, TRIES = 3, BADDR = '2001:db8:10::b', AADDR = '2001:db8:10::a', NEWMAC = '02:00:00:00:00:bb';
  /* o = { event: 'stay' | 'die' | 'mac', traffic: 'udp' | 'tcp' } */
  function cache(o) {
    const ev = [], tcp = o.traffic === 'tcp', what = tcp ? 'TCP data' : 'UDP data'; let now = 0, state = '', mac = '', seq = 1, sent = 0, lost = 0;
    const add = (t, note, e = {}, s = state, m = mac) => { now = t; const was = state; state = s; mac = m; ev.push({ t, note, ...e, state: { A: s || 'gone' }, entry: s, mac: m, was, sent, lost }); };
    const ns = (uni, drop) => ({ from: 'A', to: 'B', label: uni ? 'NS to B’s MAC' : 'NS to the group', short: uni ? 'NS, unicast' : 'NS, multicast', drop, pkt: { kind: 'nd', type: 'ns', smac: MAC.A, dmac: uni ? mac : undefined, src: AADDR, dst: uni ? BADDR : group(BADDR), target: BADDR } });
    const na = m => ({ from: 'B', to: 'A', label: 'NA, solicited', short: 'NA', pkt: { kind: 'nd', type: 'na', smac: m, dmac: MAC.A, src: BADDR, dst: AADDR, target: BADDR, S: 1, O: 1 } });
    const data = drop => { sent++; if (drop) lost++; return { from: 'A', to: 'B', label: what, short: 'Data', drop, data: 1, pkt: tcp ? { kind: 'seg', smac: MAC.A, dmac: mac, src: AADDR, dst: BADDR, seq: drop ? seq : (seq += 32) - 32 } : { kind: 'udp', smac: MAC.A, dmac: mac, src: AADDR, dst: BADDR } }; };
    const ack = () => ({ from: 'B', to: 'A', label: 'TCP ACK', short: 'ACK', data: 1, pkt: { kind: 'seg', smac: mac, dmac: MAC.A, src: BADDR, dst: AADDR, ack: seq } });
    add(0, `A wants to send to ${BADDR}, which is on the same link, and has no entry for it. The entry starts as incomplete, the packet waits, and a solicitation goes to ${group(BADDR)}.`, ns(false), 'INCOMPLETE');
    add(0, 'B’s advertisement brings its MAC address. The solicited flag says that it answers A’s own question, so A knows that packets go both ways. The entry is reachable.', na(MAC.B), 'REACHABLE', MAC.B);
    add(0, 'The waiting packet goes out.', data());
    if (tcp) add(0, `B’s ACK proves that A’s packet arrived. TCP tells neighbor discovery, and the ${REACHABLE}-second timer starts again. During a busy TCP connection, no probe is ever needed.`, ack());
    const M2 = o.event === 'mac' ? NEWMAC : MAC.B, probe = (t, m) => {
      add(t, `Nothing confirmed B within ${DELAY} seconds, so A probes. This solicitation goes straight to B’s MAC address, not to the group.`, ns(true), 'PROBE');
      add(t, `B answers and the entry is reachable again. ${o.event === 'mac' ? 'The new address is confirmed.' : 'UDP gives no hint that packets arrive, so this exchange repeats for as long as A keeps sending.'}`, na(m), 'REACHABLE');
    };
    if (o.event === 'die') {
      const last = tcp ? 31 : 0;
      if (tcp) { add(31, 'The connection is still busy after 31 seconds.', data()); add(31, `Another ACK, and the timer starts again. The entry would now stay reachable until ${31 + REACHABLE} seconds.`, ack()); }
      else add(REACHABLE, `${REACHABLE} seconds without proof make the entry stale. A keeps it and would still use it. Nothing is sent, because A has nothing to send.`, {}, 'STALE');
      add(32, tcp ? 'B loses power. A’s entry is still reachable, because the last proof is one second old.' : 'B loses power. Nothing tells A. IPv6 has no message for that.', {});
      if (tcp) { add(33, 'A sends more data into the void and has no doubts yet. It retransmits after 1, 2, 4 and 8 seconds.', data(true)); add(last + REACHABLE, 'The timer runs out at last. The entry is stale.', {}, 'STALE'); }
      const t = tcp ? 64 : 40;
      add(t, `${tcp ? 'The next retransmission' : 'The next packet'} uses the stale entry and starts a ${DELAY}-second wait for a sign of life. The packet itself is lost.`, data(true), 'DELAY');
      for (let i = 0; i < TRIES; i++) add(t + DELAY + i * PROBE, [`No sign of life, so A probes B’s MAC address directly.`, 'One second later, a second probe.', 'The third and last probe.'][i], ns(true, true), 'PROBE');
      add(t + DELAY + TRIES, `Three probes went unanswered, so A deletes the entry. That took ${t + DELAY + TRIES - 32} seconds from the failure. If B were A’s default router, A would now switch to another one, if it had learned one.`, {}, '', '');
      const again = tcp ? 96 : 80;
      add(again, `${tcp ? 'TCP retransmits once more' : 'A has another packet to send'}, so A starts over and asks the group. B may have come back with another MAC address.`, ns(false, true), 'INCOMPLETE');
      add(again + 2, 'The question is repeated twice, one second apart.', ns(false, true));
      add(again + 3, 'No answer. A drops the packet and tells its own application “address unreachable”, an ICMPv6 type 1, code 3 error.', {}, '', '');
      return { ev, o, dead: 32, found: t + DELAY + TRIES };
    }
    if (o.event === 'mac') {
      if (tcp) { add(31, 'The connection is still busy after 31 seconds.', data()); add(31, 'Another ACK, and the timer starts again.', ack()); }
      else add(REACHABLE, `${REACHABLE} seconds without proof make the entry stale. A keeps it and would still use it.`, {}, 'STALE');
      add(32, `B switches to its standby network card and announces ${NEWMAC} to all nodes. The override flag lets this replace the old address. The entry becomes stale, because A hasn’t seen any proof that the new address works.`,
        { from: 'B', to: 'A', label: 'NA, unsolicited', short: 'NA, all nodes', pkt: { kind: 'nd', type: 'na', smac: NEWMAC, src: BADDR, dst: ALLN, target: BADDR, S: 0, O: 1 } }, 'STALE', NEWMAC);
    } else if (tcp) { add(31, 'The connection is still busy after 31 seconds, longer than the timer allows without proof.', data()); add(31, 'Every ACK is proof, so the entry is still reachable. Then the application goes quiet.', ack()); add(31 + REACHABLE, `${REACHABLE} seconds after the last ACK, the entry becomes stale. A doesn’t check it, because nobody is using it.`, {}, 'STALE'); }
    else { add(20, 'More UDP data. B receives it, but UDP sends nothing back, so the timer keeps running.', data()); add(REACHABLE, `${REACHABLE} seconds after the last proof, the entry becomes stale. Stale doesn’t mean broken. It means unproven.`, {}, 'STALE'); }
    const t = o.event === 'stay' && tcp ? 90 : 40;
    add(t, `A has data again and sends it at once${o.event === 'mac' ? ', to the new MAC address' : ''}. The entry goes to delay: A waits up to ${DELAY} seconds for proof before it probes.`, data(), 'DELAY');
    if (tcp) add(t, 'The ACK arrives long before the five seconds are over. The entry is reachable again and A never had to probe.', ack(), 'REACHABLE'); else probe(t + DELAY, M2);
    return { ev, o };
  }

  const api = { parse, short, full, macBytes, macText, eui64, group, groupMac, sha256, stable, temporary, join8, bytesOf, derive, join, cache, RAS, MAC, NET, BAD, R1LL, BLL, WEB, DNS, LEASE, ALLN, ALLR, DHCPS, BADDR, AADDR, NEWMAC, REACHABLE, DELAY, TRIES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Ipv6 = api;
})(typeof self !== 'undefined' ? self : this);
