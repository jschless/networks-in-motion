/* IPv6 beside IPv4: which address a host picks, a trip through a tunnel, and NAT64 with DNS64. No drawing code. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire;
  const NAME = 'app.example.com';
  const clock = ms => (ms < 1000 ? `${ms} ms` : `${+(ms / 1000).toFixed(1)} s`);
  const is6 = a => a.includes(':');

  /* ---- 1. Address selection, RFC 6724 ---- */
  const POLICY = [['::1', 128, 50, 0], ['::ffff:0:0', 96, 35, 4], ['::', 96, 1, 3], ['2001::', 32, 5, 5], ['2002::', 16, 30, 2], ['3ffe::', 16, 1, 12], ['fec0::', 10, 1, 11], ['fc00::', 7, 3, 13], ['::', 0, 40, 1]];
  /* An IPv4 address takes part in the comparison as ::ffff:a.b.c.d. */
  const wide = a => (is6(a) ? W.ip6bytes(a) : [...Array(10).fill(0), 255, 255, ...W.ip(a)]);
  const same = (a, b) => { const x = wide(a), y = wide(b); let n = 0; while (n < 128 && ((x[n >> 3] ^ y[n >> 3]) & (128 >> (n & 7))) === 0) n++; return n; };
  const policy = a => { const [prefix, bits, precedence, label] = POLICY.find(([p, n]) => same(a, p) >= n); return { prefix: `${prefix}/${bits}`, precedence, label }; };
  const scope = a => (is6(a) ? (same(a, 'fe80::') >= 10 ? 2 : 14) : a.startsWith('169.254.') || a.startsWith('127.') ? 2 : 14);
  const source = (dst, mine) => mine.filter(a => is6(a) === is6(dst)).sort((a, b) => (scope(b) === scope(dst)) - (scope(a) === scope(dst)) || (policy(b).label === policy(dst).label) - (policy(a).label === policy(dst).label) || same(b, dst) - same(a, dst))[0];
  /* Sorts destinations. Returns [{ dst, src, label, srcLabel, precedence }] and the rule that decided the first pair. */
  function order(dsts, mine) {
    const list = dsts.map(dst => { const src = source(dst, mine), p = policy(dst); return { dst, src, label: p.label, srcLabel: src && policy(src).label, precedence: p.precedence, prefix: p.prefix }; }); let rule = '';
    const RULES = [['usable', x => !!x.src], ['scope', x => !!x.src && scope(x.src) === scope(x.dst)], ['label', x => x.label === x.srcLabel], ['precedence', x => x.precedence], ['smaller scope', x => -scope(x.dst)], ['prefix', x => (is6(x.dst) && x.src ? same(x.dst, x.src) : 0)]];
    const cmp = (a, b) => { for (const [name, f] of RULES) { if (name === 'prefix' && is6(a.dst) !== is6(b.dst)) continue; const d = f(b) - f(a); if (d) { rule = name; return d; } } return 0; };
    list.sort(cmp); if (list.length > 1) { rule = ''; cmp(list[0], list[1]); }
    return { list, rule };
  }

  const HOST = { v4: '10.0.10.10', global: '2001:db8:10::10', ula: 'fd5c:1a2b:3c4d:10::10', dns: '10.0.10.53' };
  const SRV = { v4: '10.0.99.80', global: '2001:db8:99::80', ula: 'fd5c:1a2b:3c4d:99::80' };
  const RTT = 40, WAIT = 50, NEXT = 250;
  /* o = { client: 'eyes' | 'one', addr: 'global' | 'ula' | 'mixed', fault: 'none' | 'hole' | 'reset' | 'big' | 'late' } */
  function race(o) {
    const ev = [], eyes = o.client === 'eyes', a6 = o.addr === 'global' ? HOST.global : HOST.ula, s6 = o.addr === 'ula' ? SRV.ula : SRV.global;
    const sort = order([s6, SRV.v4], [a6, HOST.v4]), first = is6(sort.list[0].dst) ? 6 : 4, late = o.fault === 'late', sock = {}; let page = null, via = 0;
    const addr = f => (f === 6 ? { src: a6, dst: s6 } : { src: HOST.v4, dst: SRV.v4 }), v = f => `IPv${f}`;
    const add = (t, note, x = {}) => ev.push({ t, note, page, via, sock: { ...sock }, known: [...known], sorted, data: true, ...x }); const known = []; let sorted = false;
    add(0, `A opens ${NAME} and first needs an address. It sends two questions to its DNS server, one for AAAA records and one for A records. Both travel over IPv4: how a question travels has nothing to do with what it asks for.`, { from: 'A', to: 'DNS', label: 'AAAA?', pk: { kind: 'q', type: 'AAAA' } });
    add(0, 'The second question asks for the A record. The two answers are independent, and either can come first or not at all.', { from: 'A', to: 'DNS', label: 'A?', pk: { kind: 'q', type: 'A' } });
    known.push(SRV.v4);
    add(20, `The A record arrives first: ${SRV.v4}. ${eyes ? 'A doesn’t connect yet. It gives the AAAA answer 50 ms more, so that a slightly slower answer doesn’t cost IPv6 its place.' : 'The program waits until both answers are in, however long that takes.'}`, { from: 'DNS', to: 'A', label: 'A record', pk: { kind: 'r', type: 'A', data: SRV.v4 } });

    let t;
    const why = () => (first === 6 ? `A sorts the two addresses by RFC 6724. IPv6 has precedence 40 and IPv4 35, so IPv6 goes first.`
      : sort.rule === 'label' ? `A sorts the two addresses. For IPv6 it would have to reach a global address from its unique local one. Their labels, 1 and 13, don’t match, so IPv4 goes first.`
        : `A sorts the two addresses. Both ends have unique local addresses, which have precedence 3. IPv4 has 35, so IPv4 goes first and IPv6 waits as the spare.`);
    const answer6 = (at, text) => { known.push(s6); sorted = true; add(at, text, { from: 'DNS', to: 'A', label: 'AAAA record', pk: { kind: 'r', type: 'AAAA', data: s6 } }); };
    if (late && eyes) {
      t = 20 + WAIT; sorted = true; add(t, 'The 50 ms are over and no AAAA answer is here. A stops waiting for it and goes ahead with IPv4.', { state: { A: 'IPv4 only' } });
    } else if (late) { t = 3000; answer6(t, `The AAAA answer took 3 seconds, because something between the DNS servers handles AAAA badly. The program stood still all that time with a good IPv4 address in hand. ${why()}`); }
    else { t = 24; answer6(t, `The AAAA record follows 4 ms later. ${why()}`); }

    const list = late && eyes ? [4] : first === 6 ? [6, 4] : [4, 6];
    const finish = (f, at) => {
      sock[f] = 'ESTAB'; const other = f === 6 ? 4 : 6, raced = sock[other] === 'SYN-SENT'; if (raced) delete sock[other];
      add(at, `S accepts, and A has an ${v(f)} connection after ${clock(at)}. ${raced ? 'A drops the IPv6 attempt and tells nobody. The user sees a normal page.' : f === 6 && eyes ? 'IPv4 is never tried.' : f === 4 && first === 4 ? 'IPv6 is never tried, so nobody learns whether it works.' : ''}`.trim(), { from: 'S', to: 'A', label: `SYN-ACK, ${v(f)}`, short: `SYN-ACK v${f}`, pk: { kind: 'synack', f } });
      add(at, `A confirms and asks for the page. All of these packets are small.`, { from: 'A', to: 'S', label: 'Request', pk: { kind: 'get', f } });
      if (f === 6 && o.fault === 'big') {
        const n = eyes ? 'Happy Eyeballs can’t help, because the race was over at the handshake.' : 'The program can’t fall back, because its connection is open.';
        add(at + 20, `S answers with a full packet of 1500 bytes. A link on the IPv6 path is smaller, and the message that says so is filtered, so S never hears about it. ${n}`, { from: 'S', to: 'A', label: 'Answer, 1500 bytes', short: '1500 bytes', drop: true, pk: { kind: 'data', f } });
        add(at + 1020, 'S gets no confirmation and sends the same packet again after a second. It is just as big and dies in the same place.', { from: 'S', to: 'A', label: 'Again, 1500 bytes', short: 'again', drop: true, pk: { kind: 'data', f } });
        add(at + 3020, 'And again after two seconds more, then four. The user has an open connection and an empty page. Turn IPv6 off and it works, which is how IPv6 gets the blame.', { from: 'S', to: 'A', label: 'Again, 1500 bytes', short: 'again', drop: true, pk: { kind: 'data', f } });
        return;
      }
      page = at + RTT; via = f;
      const end = late ? (eyes ? 'A slow DNS answer has moved the traffic to IPv4.' : 'Almost all of that went to DNS, before the first connection attempt.')
        : first === 4 ? 'It works, and your IPv6 network carries no traffic.' : f === 6 ? 'This is what dual stack should look like.'
          : o.fault === 'hole' ? (eyes ? 'IPv6 is completely down, and the only trace is a quarter of a second.' : 'IPv6 is completely down, and this time everybody noticed.') : 'IPv6 doesn’t work here, and the only trace is one lost round trip.';
      add(page, `The page is here after ${clock(page)}, over ${v(f)}. ${end}`, { from: 'S', to: 'A', label: 'Answer, 1500 bytes', short: '1500 bytes', pk: { kind: 'data', f } });
    };
    const attempt = (k, at) => {
      const f = list[k], bad = f === 6 && (o.fault === 'hole' || o.fault === 'reset'); sock[f] = 'SYN-SENT';
      const lost = bad && o.fault === 'hole', raced = eyes && k > 0 && o.fault === 'hole';
      const head = raced ? 'A has waited 250 ms for an answer over IPv6. It leaves that attempt running and starts a second one over IPv4 beside it.' : k > 0 ? `A goes on to the next address in its list, over ${v(f)}.` : `A sends a SYN over ${v(f)}, the first address in its list.`;
      add(at, head + (lost ? ' Somewhere on the way it disappears. A gets no error, so it can’t tell a dead path from a slow one.' : ''), { from: 'A', to: 'S', label: `SYN, ${v(f)}`, short: `SYN v${f}`, drop: lost, pk: { kind: 'syn', f } });
      if (!bad) return finish(f, at + RTT);
      if (lost && eyes) return attempt(k + 1, at + NEXT);
      if (lost) {
        add(at + 1000, 'One second later, A tries the same address again. It has a working IPv4 address and doesn’t use it.', { from: 'A', to: 'S', label: 'SYN, IPv6, again', short: 'SYN again', drop: true, pk: { kind: 'syn', f } });
        add(at + 63000, 'Four more tries went unanswered, each after twice the wait. This is the last one, after 63 seconds. Most users have left.', { from: 'A', to: 'S', label: 'SYN, IPv6, last try', short: 'last SYN', drop: true, pk: { kind: 'syn', f } });
        delete sock[f]; add(at + 127000, 'After 127 seconds, the system tells the program that the connection timed out. Only now does the program look at the next address.', { state: { A: 'timed out' } });
        return attempt(k + 1, at + 127000);
      }
      delete sock[f]; add(at + RTT, `S refuses with a RST: nothing listens on its IPv6 address. Somebody published the AAAA record before the service was ready. A refusal is quick, and even the old kind of program moves on at once.`, { from: 'S', to: 'A', label: 'RST, IPv6', short: 'RST v6', pk: { kind: 'rst', f } });
      return attempt(k + 1, at + RTT);
    };
    attempt(0, t);
    ev.forEach((e, i) => { e.i = i; });
    return { o, ev, sort, first, a6, s6, addr, page, via, list };
  }

  /* ---- 2. A trip through a tunnel ---- */
  const FORM = { '6in4': 'Manual, IPv6 in IPv4', gre: 'GRE', '6to4': '6to4' }, ADD = { '6in4': 20, gre: 24, '6to4': 20 }, PROTO = { '6in4': 41, gre: 47, '6to4': 41 };
  const V4 = { R1: '203.0.113.1', R2: '198.51.100.2' };
  /* 6to4 builds the site's prefix from its public IPv4 address. */
  const from4 = (prefix, a, rest = '') => { const b = W.ip(a), h = (x, y) => ((x << 8) | y).toString(16); return `${prefix}${h(b[0], b[1])}:${h(b[2], b[3])}${rest}`; };
  const ends = form => (form === '6to4' ? { A: from4('2002:', V4.R1, ':10::10'), S: from4('2002:', V4.R2, ':99::80'), R2: from4('2002:', V4.R2, ':1::2') } : { A: '2001:db8:10::10', S: '2001:db8:99::80', R2: '2001:db8:98::2' });
  const limit = form => 1500 - ADD[form];
  const parts = (form, n) => [['New IPv4 header', 20], ...(form === 'gre' ? [['GRE header', 4]] : []), ['IPv6 header', 40], ['Everything after it', n - 40]];
  /* o = { form, send: 'ping' | 'tcp' | 'udp', fault: 'none' | 'ptb' | 'outer', fix: 'none' | 'mss' } */
  function trip(o) {
    const L = limit(o.form), P = PROTO[o.form], clamp = o.fix === 'mss', ev = [], E = ends(o.form), GO = ['A', 'R1', 'P', 'R2', 'FW', 'S'], BACK = [...GO].reverse();
    const hits = { P: 0, Pdeny: 0, ping: 0, icmp: 0, rest: 0 }; let pmtu = 1500, ok = false, best = 0;
    /* pk = { kind, ... }: what is inside. route: the hops it covers in this step. */
    const add = (note, x = {}) => { const r = x.route || []; for (let i = 0; i < r.length; i++) { const at = r[i], arrives = i > 0; if (!arrives) continue; if (at === 'P') (o.fault === 'outer' ? hits.Pdeny++ : hits.P++); if (at === 'FW' && r[i - 1] === 'R2') { const k = x.pk[0].kind; if (k === 'echo') hits.ping++; else if (k === 'ptb' && o.fault === 'ptb') hits.icmp++; else hits.rest += x.pk.length; } } ev.push({ note, pmtu, ok, hits: { ...hits }, ...x }); };
    const sz = { echo: 104, syn: 64, synack: 64, get: 100, ask: 100 };
    const pk = (kind, x = {}) => ({ kind, size: x.size || sz[kind], ...x });
    const names = { echo: 'a small ping', syn: 'a SYN', ask: 'a small UDP request' }, first = { ping: 'echo', tcp: 'syn', udp: 'ask' }[o.send];
    const mssA = first === 'syn' ? { mss: 1440 } : {}, inT = first === 'syn' ? { mss: clamp ? L - 60 : 1440 } : {}, N = sz[first], out = N + ADD[o.form];
    add(`A sends ${names[first]} of ${N} bytes to S. A knows nothing about a tunnel and sends ordinary IPv6 to its router R1.`, { route: ['A', 'R1'], pk: [pk(first, mssA)] });
    const wrap = o.form === 'gre' ? `R1 puts a GRE header and an IPv4 header in front, 24 bytes together, and sends ${out} bytes to R2. GRE names its contents, so IPv4 and routing protocols can use the same tunnel.`
      : o.form === '6to4' ? `Nobody told R1 where the tunnel ends. It takes ${E.S.split(':').slice(1, 3).join(':')} out of the destination address, which is ${V4.R2} in hex, and sends ${out} bytes there.`
        : `R1 puts an IPv4 header in front, 20 bytes, and sends ${out} bytes to R2. The protocol number is 41, which means that the payload is an IPv6 packet.`;
    const cl = first === 'syn' && clamp ? ` It also lowers the maximum segment size in the SYN from 1440 to ${L - 60}.` : '';
    if (o.fault === 'outer') {
      add(wrap + cl, { route: ['R1', 'P'], pk: [pk(first, { ...inT, outer: true })], lost: true });
      add(`P drops it. Its filter allows TCP, UDP and ICMP over IPv4, and this is protocol ${P}. A and R1 hear nothing.`, { at: 'P' });
      const again = { echo: 'The next ping goes the same way.', syn: 'A sends the SYN again after a second, and P drops it again.', ask: 'The application asks again, and P drops it again.' }[first];
      add(`${again} R1’s tunnel interface is still up, because it only needs a route to ${V4.R2}. A dual-stack user sees nothing worse than a short delay, since the browser falls back to IPv4.`, { route: ['A', 'R1', 'P'], pk: [pk(first, mssA)], lost: true, end: true });
      return { o, ev, limit: L, E, ok };
    }
    add(wrap + cl, { route: ['R1', 'P'], pk: [pk(first, { ...inT, outer: true })] });
    add(`P routes it like any IPv4 packet, from ${V4.R1} to ${V4.R2}. It has no IPv6 routes and needs none. A filter here can only judge the outside of the packet.`, { route: ['P', 'R2'], pk: [pk(first, { ...inT, outer: true })] });
    add(`R2 is the tunnel’s end. It removes what R1 added and forwards the IPv6 packet through the firewall FW to S. The whole tunnel counted as one hop.`, { route: ['R2', 'FW', 'S'], pk: [pk(first, { ...inT, hop: 62 })] });
    if (o.send === 'ping') { best = sz.echo; ok = true; add(`The reply comes back the same way. The tunnel works for ${N} bytes, and that is all this test says.${o.fault === 'ptb' ? ' FW filters an ICMPv6 message that you will need. Switch to TCP to see it.' : ''}`, { route: BACK, pk: [pk('echo', { reply: true })], end: true }); return { o, ev, limit: L, E, ok }; }
    let size;
    if (o.send === 'tcp') {
      add(`S answers with a SYN-ACK. ${clamp ? `It has read ${L - 60} as A’s maximum segment size and will never send more.` : 'Each side has now announced 1440, which is right for its own link of 1500 bytes. Neither knows about the tunnel.'}`, { route: BACK, pk: [pk('synack', { mss: 1440 })] });
      add('The connection is open. A asks for a large file, still in a small packet.', { route: GO, pk: [pk('get')] });
      size = clamp ? L : 1500;
    } else size = 1500;
    const big = o.send === 'tcp' ? 'data' : 'dgram';
    if (size <= L) { ok = true; add(`S sends full segments of ${L - 60} bytes, which make packets of ${L}. With the tunnel’s ${ADD[o.form]} bytes, that is exactly 1500, and everything fits. No ICMPv6 message was needed.${o.fault === 'ptb' ? ' That is why this setting hides a bad filter so well, for TCP.' : ''}`, { route: BACK, pk: [pk(big, { size })], end: true }); return { o, ev, limit: L, E, ok }; }
    add(`${o.send === 'tcp' ? 'S sends the file in full packets of 1500 bytes.' : `S answers with one datagram that fills a 1500-byte packet.${clamp ? ' The maximum segment size is a TCP option, so your setting does nothing here.' : ''}`} The tunnel takes at most ${L}, because ${ADD[o.form]} bytes have to go in front.`, { route: ['S', 'FW', 'R2'], pk: [pk(big, { size })] });
    const ptb = pk('ptb', { size: 1280, of: { kind: big, size }, mtu: L });
    if (o.fault === 'ptb') {
      add(`An IPv6 router never cuts a packet. R2 drops it and tells S the size that would fit, in an ICMPv6 Packet Too Big message. FW lets only ping and neighbor discovery through and drops the message.`, { route: ['R2', 'FW'], pk: [ptb], lost: true, drop: 'R2' });
      add(o.send === 'tcp' ? 'S waits a second and sends the same 1500 bytes again. R2 drops them again. The connection stays open and the download stands at zero. Ping still works.' : 'A asks again, and S answers with the same 1500 bytes. R2 drops them again. Small answers arrive and large ones never do.', { route: ['S', 'FW', 'R2'], pk: [pk(big, { size })], drop: 'R2', end: true });
      return { o, ev, limit: L, E, ok };
    }
    pmtu = L; add(`An IPv6 router never cuts a packet. R2 drops it and tells S the size that would fit: ${L}. S remembers this path MTU for A. The message carries the start of the dropped packet, so S knows which connection it is about.`, { route: ['R2', 'FW', 'S'], pk: [ptb], drop: 'R2' });
    ok = true;
    if (o.send === 'tcp') add(`S cuts the same data into packets of ${L} bytes and sends them. In the tunnel each one is 1500 bytes long. The user noticed nothing.`, { route: BACK, pk: [pk(big, { size: L })], end: true });
    else {
      /* 1460 bytes of UDP in pieces. A piece carries a multiple of 8 bytes, after 40 + 8 bytes of headers. */
      const step = Math.floor((L - 48) / 8) * 8, a = pk('frag', { size: 48 + step, from: 0, len: step, more: true }), b = pk('frag', { size: 48 + 1460 - step, from: step, len: 1460 - step, more: false });
      add(`The first datagram is lost, since UDP doesn’t repeat anything. When A asks again, S’s own system cuts the answer into ${a.size} and ${b.size} bytes. Only the sender may do that in IPv6, and some firewalls drop such pieces.`, { route: BACK, pk: [a, b], end: true });
    }
    return { o, ev, limit: L, E, ok };
  }

  /* ---- 3. NAT64 and DNS64 ---- */
  const N = { A: '2001:db8:10::10', clat: '2001:db8:10::c1a7', app4: '192.0.0.1', S4: '192.0.2.80', S6: '2001:db8:99::80', out: '203.0.113.64', prefix: '2001:db8:64::/96', dns: { none: '2001:db8:10::53', resolver: '2001:db8:53::53' } };
  const embed = a => from4('2001:db8:64::', a);
  /* o = { app: 'name' | 'literal', host: 'plain' | 'clat', fault: 'none' | 'resolver' | 'route' | 'dead' } */
  function nat64(o) {
    const ev = [], clat = o.host === 'clat', s64 = embed(N.S4), noRoute = o.fault === 'route', dead = o.fault === 'dead', bare = o.fault === 'resolver'; let entry = false, got = 'none yet', ok = false, how = '';
    const add = (note, x = {}) => ev.push({ note, entry, got, ok, data: true, ...x });
    const dns = o.fault === 'resolver' ? N.dns.resolver : N.dns.none;
    const viaClat = why => { got = N.S4; add(`${why} The program opens a connection to ${N.S4}, and the CLAT inside A catches the IPv4 packet. It writes an IPv6 header with the destination ${s64}. It knows the prefix from the router’s advertisement.`, { state: { A: 'CLAT' } }); how = 'clat'; };
    const connect = src => {
      add(`A sends a SYN over IPv6 to ${s64}. ${noRoute ? `Its router has no route for ${N.prefix}, so the packet dies there. Other IPv6 sites work${o.app === 'name' ? ', and DNS gave the right answer' : ''}.` : `The network routes ${N.prefix} to the NAT64 router, N64.`}`, { from: 'A', to: 'N64', label: 'SYN, IPv6', short: 'SYN v6', drop: noRoute, pk: { kind: 'syn', side: 6, src } });
      if (noRoute) { add('A tries again and gets nothing back. All servers with only IPv4 are gone at once, and all others are fine. That pattern points to the prefix or to N64 itself.', { from: 'A', to: 'N64', label: 'SYN again', drop: true, pk: { kind: 'syn', side: 6, src, again: true }, end: true }); return; }
      entry = true;
      add(`N64 creates an entry. It reads ${N.S4} out of the last 32 bits and borrows its own address ${N.out} and a port as the source. Then it writes a new IPv4 packet. It translates the header and wraps nothing.`, { from: 'N64', to: 'S', label: 'SYN, IPv4', short: 'SYN v4', pk: { kind: 'syn', side: 4, src } });
      add('S answers an IPv4 client. It has no idea that IPv6 is involved, and its log shows N64’s address for everybody.', { from: 'S', to: 'N64', label: 'SYN-ACK, IPv4', short: 'SYN-ACK v4', pk: { kind: 'synack', side: 4, src } });
      add(`N64 finds its entry by the port and translates back. For A, the answer comes from ${s64}.${how === 'clat' ? ' The CLAT turns it into IPv4 once more for the program.' : ''}`, { from: 'N64', to: 'A', label: 'SYN-ACK, IPv6', short: 'SYN-ACK v6', pk: { kind: 'synack', side: 6, src }, open: true });
      add('A asks for the page.', { from: 'A', to: 'N64', label: 'Request, IPv6', short: 'request v6', pk: { kind: 'get', side: 6, src } });
      add('N64 passes the request on over IPv4. The packet is 20 bytes shorter, because an IPv4 header is that much smaller.', { from: 'N64', to: 'S', label: 'Request, IPv4', short: 'request v4', pk: { kind: 'get', side: 4, src } });
      add('S fills segments of 1440 bytes, the size that A announced. That makes IPv4 packets of 1480 bytes.', { from: 'S', to: 'N64', label: 'Answer, 1480 bytes', short: '1480 bytes', pk: { kind: 'data', side: 4, src } });
      ok = true; add('The IPv6 header adds 20 bytes, and the packet leaves with exactly 1500. TCP takes care of this by itself. A full IPv4 packet of 1500 bytes would not fit on this side.', { from: 'N64', to: 'A', label: 'Answer, 1500 bytes', short: '1500 bytes', pk: { kind: 'data', side: 6, src }, end: true });
    };
    if (o.app === 'literal') {
      if (!clat) { add(`The program contains the address ${N.S4} instead of a name. It never asks DNS, so DNS64 gets no chance to help.`, {}); add(`A has no IPv4 address and no IPv4 route. The system answers “network is unreachable” at once, and no packet leaves. Typed addresses and old programs that only know IPv4 fail like this.`, { state: { A: 'unreachable' }, end: true }); return { o, ev, ok, dns, s64 }; }
      viaClat(`The program contains the address ${N.S4} instead of a name.`); connect(N.clat); return { o, ev, ok, dns, s64 };
    }
    add(`A has only IPv6. A program wants ${NAME}${bare ? ', and somebody has set a public DNS server on A instead of the company’s.' : ' and asks for its AAAA record.'}`, { from: 'A', to: 'DNS', label: 'AAAA?', pk: { kind: 'q', type: 'AAAA' } });
    if (bare) {
      add('The name exists and has no AAAA record. This server doesn’t do DNS64, so its answer is honest and empty.', { from: 'DNS', to: 'A', label: 'no AAAA', pk: { kind: 'r', type: 'AAAA' } });
      if (!clat) { add('The program reports that the server has no address. NAT64 works perfectly, and nothing is ever sent to it. Sites with real AAAA records open, so users call it a problem with some sites.', { state: { A: 'no address' }, end: true }); return { o, ev, ok, dns, s64 }; }
      add('This host also has a private IPv4 address for programs that need one, so it asks for the A record as well.', { from: 'A', to: 'DNS', label: 'A?', pk: { kind: 'q', type: 'A' } });
      add(`The A record is ${N.S4}.`, { from: 'DNS', to: 'A', label: 'A record', pk: { kind: 'r', type: 'A', data: N.S4 } });
      viaClat('Nobody made up an AAAA record, and it doesn’t matter.'); connect(N.clat); return { o, ev, ok, dns, s64 };
    }
    if (dead) {
      got = N.S6; add(`This name has a real AAAA record, so the DNS server passes it on. DNS64 only invents an address when there is none. The real one, ${N.S6}, is dead, and the DNS server can’t know that.`, { from: 'DNS', to: 'A', label: 'AAAA record', pk: { kind: 'r', type: 'AAAA', data: N.S6 } });
      add('A sends a SYN straight to the server over IPv6. NAT64 isn’t involved. Nothing comes back.', { from: 'A', to: 'S', label: 'SYN, IPv6', short: 'SYN v6', drop: true, pk: { kind: 'syn', side: 'native', src: N.A } });
      if (!clat) { add('A has nothing to fall back to. On a dual-stack network, the same mistake went unnoticed. An IPv6-only network finds every bad AAAA record that others have published.', { state: { A: 'timed out' }, end: true }); return { o, ev, ok, dns, s64 }; }
      add('After 250 ms, A tries IPv4 as well. It asks for the A record.', { from: 'A', to: 'DNS', label: 'A?', pk: { kind: 'q', type: 'A' } });
      add(`The A record is ${N.S4}.`, { from: 'DNS', to: 'A', label: 'A record', pk: { kind: 'r', type: 'A', data: N.S4 } });
      viaClat('The IPv6 attempt stays open beside this one.'); connect(N.clat); return { o, ev, ok, dns, s64 };
    }
    got = s64; add(`The name has only an A record, ${N.S4}. The DNS server does DNS64: it puts those 32 bits behind the prefix ${N.prefix} and answers with ${s64}. That address is written nowhere.`, { from: 'DNS', to: 'A', label: 'AAAA, made up', short: 'made up', pk: { kind: 'r', type: 'AAAA', data: s64, made: true } });
    connect(N.A); return { o, ev, ok, dns, s64 };
  }

  const api = { NAME, clock, POLICY, policy, order, source, HOST, SRV, race, FORM, ADD, PROTO, V4, from4, ends, limit, parts, trip, N, embed, nat64 };
  if (node) module.exports = api; else root.V6mix = api;
})(typeof self !== 'undefined' ? self : this);
