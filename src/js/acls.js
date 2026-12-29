/* Access lists. No drawing code.
   test() compares one packet with one line. walk() finds the first match. run() sends six flows through R1 with a list on one interface. */
(function (root) {
  const num = a => a.split('.').reduce((n, x) => n * 256 + +x, 0), dotted = n => [24, 16, 8, 0].map(s => (n >>> s) & 255).join('.');
  const bits = a => num(a).toString(2).padStart(32, '0'), valid = a => /^(\d{1,3}\.){3}\d{1,3}$/.test(a) && a.split('.').every(x => +x < 256);
  const ANY = ['0.0.0.0', '255.255.255.255'], host = a => [a, '0.0.0.0'], net = (a, w = '0.0.0.255') => [a, w];
  const same = (a, [base, wild]) => ((num(a) ^ num(base)) & ~num(wild)) === 0;
  const addr = ([a, w]) => (w === ANY[1] ? 'any' : w === '0.0.0.0' ? 'host ' + a : a + ' ' + w);
  /* line = { act, proto, src, dst, sport, dport, est, frag, std }. A standard line has only a source. */
  const text = l => (l.std ? [l.act, addr(l.src).replace('host ', '').replace(/ (\d)/, ', wildcard bits $1')] : [l.act, l.proto, addr(l.src), l.sport && 'eq ' + l.sport, addr(l.dst), l.dport && 'eq ' + l.dport, l.est && 'established', l.frag && 'fragments']).filter(Boolean).join(' ');
  const l4 = l => !!(l.sport || l.dport || l.est);

  /* p = { proto, src, dst, sport, dport, flags, frag }. frag marks a later fragment, which has no TCP or UDP header. */
  function test(l, p) {
    const parts = [], add = (name, has, want, ok, skip) => parts.push({ name, has, want, ok, skip });
    if (!l.std) add('Protocol', p.proto, l.proto === 'ip' ? 'any' : l.proto, l.proto === 'ip' || l.proto === p.proto);
    add('Source', p.src, addr(l.src), same(p.src, l.src));
    if (!l.std) add('Destination', p.dst, addr(l.dst), same(p.dst, l.dst));
    if (l.frag) add('Fragment', p.frag ? 'later fragment' : 'not a later fragment', 'later fragment', !!p.frag);
    if (l4(l)) {
      if (p.frag) add('Ports, flags', 'not in this packet', [l.dport, l.est && 'ACK or RST'].filter(Boolean).join(', '), l.act === 'permit', true);
      else {
        if (l.sport) add('Source port', p.sport ?? 'none', String(l.sport), p.sport === l.sport);
        if (l.dport) add('Destination port', p.dport ?? 'none', String(l.dport), p.dport === l.dport);
        if (l.est) add('TCP flags', (p.flags || []).join(', ') || 'none', 'ACK or RST', (p.flags || []).some(f => f === 'ACK' || f === 'RST'));
      }
    }
    const fail = parts.find(x => !x.ok);
    return { ok: !fail, parts, fail };
  }
  /* The first match decides. index is -1 for the implicit deny. A list with no lines permits everything on IOS. */
  function walk(list, p) {
    if (!list.length) return { index: -1, act: 'permit', tests: [], empty: true };
    const tests = [];
    for (let i = 0; i < list.length; i++) { const t = test(list[i], p); tests.push(t); if (t.ok) return { index: i, act: list[i].act, tests }; }
    return { index: -1, act: 'deny', tests };
  }

  /* Can line b still match anything that line a hasn't taken? Whole packets and later fragments are judged apart, because IOS treats them apart. */
  const inside = ([bb, bw], [ab, aw]) => (~num(aw) & num(bw)) === 0 && ((num(ab) ^ num(bb)) & ~num(aw)) === 0;
  const l3 = (a, b) => (a.proto === 'ip' || a.proto === b.proto) && inside(b.src, a.src) && inside(b.dst, a.dst);
  const whole = (a, b) => b.frag || (!a.frag && l3(a, b) && (!a.sport || a.sport === b.sport) && (!a.dport || a.dport === b.dport) && (!a.est || !!b.est));
  const never = b => b.act === 'deny' && l4(b), later = (a, b) => never(b) || (!never(a) && l3(a, b));
  /* Checks one earlier line at a time, so a line covered only by several lines together isn't reported. */
  function shadow(list, i) {
    const b = list[i], up = list.slice(0, i), w = up.find(a => whole(a, b)), f = up.find(a => later(a, b));
    if (w && f) return { by: (b.frag ? f : w).seq, all: true };
    return w && !b.frag ? { by: w.seq, all: false } : null;
  }

  /* ---- The list in the first figure ---- */
  const S = '10.0.20.10', A = '10.0.10.10', D = '10.0.30.10';
  const LINES = {
    web: { act: 'permit', proto: 'tcp', src: net('10.0.10.0'), dst: host(S), dport: 443 },
    nossh: { act: 'deny', proto: 'tcp', src: ANY, dst: host(S), dport: 22 },
    admin: { act: 'permit', proto: 'tcp', src: host(A), dst: host(S), dport: 22 },
    even: { act: 'permit', proto: 'icmp', src: net('10.0.0.0', '0.0.254.255'), dst: net('10.0.20.0') },
    est: { act: 'permit', proto: 'tcp', src: ANY, dst: net('10.0.20.0'), est: true },
    nofrag: { act: 'deny', proto: 'ip', src: ANY, dst: host(S), frag: true },
    all: { act: 'permit', proto: 'ip', src: ANY, dst: ANY } };
  const START = [['web', 10], ['nossh', 20], ['admin', 30], ['even', 40], ['est', 50]];
  const build = order => order.map(([id, seq]) => ({ ...LINES[id], id, seq }));
  /* Moving a line means deleting it and entering it again with a number that falls in the right gap. */
  function edit(order, id, what) {
    const at = order.findIndex(x => x[0] === id), cmd = [], enterList = 'ip access-list extended SERVERS-OUT';
    let list = order;
    const enter = to => {
      let rest = order.filter(x => x[0] !== id), old = at < 0 ? 0 : order[at][1];
      const gap = () => { const lo = to ? rest[to - 1][1] : 0; return [lo, rest[to] ? rest[to][1] : lo + 20]; };
      if (gap()[1] - gap()[0] < 2) {
        cmd.push('ip access-list resequence SERVERS-OUT 10 10');
        const again = order.map(([x], i) => [x, (i + 1) * 10]); rest = again.filter(x => x[0] !== id); old = at < 0 ? 0 : again[at][1];
      }
      const [lo, hi] = gap(), n = Math.floor((lo + hi) / 2);
      cmd.push(enterList); if (old) cmd.push(` no ${old}`); cmd.push(` ${n} ${text(LINES[id])}`);
      list = [...rest.slice(0, to), [id, n], ...rest.slice(to)];
    };
    if (what === 'up' && at > 0) enter(at - 1);
    else if (what === 'down' && at >= 0 && at < order.length - 1) enter(at + 1);
    else if (what === 'toggle' && at < 0) enter(order.length);
    else if (what === 'toggle' && order.length > 1) { cmd.push(enterList, ` no ${order[at][1]}`); list = order.filter(x => x[0] !== id); }
    return { order: list, cmd };
  }
  /* hits is a day of sample traffic for the counters. */
  const PACKETS = {
    web: { name: 'HTTPS from A', hits: 4120, proto: 'tcp', src: A, dst: S, sport: 49152, dport: 443, flags: ['SYN'] },
    ssh: { name: 'SSH from A', hits: 9, proto: 'tcp', src: A, dst: S, sport: 49153, dport: 22, flags: ['SYN'] },
    ping: { name: 'Ping from VLAN 35', hits: 36, proto: 'icmp', src: '10.0.35.10', dst: S },
    reply: { name: 'Reply to S', hits: 2870, proto: 'tcp', src: D, dst: S, sport: 443, dport: 49200, flags: ['SYN', 'ACK'] },
    forged: { name: 'Lone ACK', hits: 2, proto: 'tcp', src: '10.0.66.66', dst: S, sport: 40000, dport: 3389, flags: ['ACK'] },
    frag: { name: 'Later fragment', hits: 14, proto: 'tcp', src: A, dst: S, frag: true } };
  const counters = list => { const n = list.map(() => 0); for (const p of Object.values(PACKETS)) { const w = walk(list, p); if (w.index >= 0) n[w.index] += p.hits; } return n; };
  const PART = { Protocol: x => `it wants ${x.want.toUpperCase()}, and this is ${x.has.toUpperCase()}`, Source: x => `the source ${x.has} differs from ${x.want} in a bit that counts`, Destination: x => `the destination ${x.has} differs from ${x.want} in a bit that counts`,
    'Destination port': x => `it wants port ${x.want}, and this packet has ${x.has === 'none' ? 'no port' : 'port ' + x.has}`, 'Source port': x => `it wants source port ${x.want}, and this packet has ${x.has}`, 'TCP flags': x => `it wants ACK or RST, and this packet has only ${x.has}`, Fragment: () => 'it takes only later fragments, and this isn’t one',
    'Ports, flags': () => 'a deny line that needs a port skips later fragments, because they carry no port' };
  /* What each step of the first figure says: the packet, one step for each line read, then the verdict. */
  function notes(list, p) {
    const w = walk(list, p), what = p.frag ? `a later fragment of a large TCP packet` : p.proto === 'icmp' ? 'a ping' : `a TCP packet to port ${p.dport} with ${p.flags.join(' and ')} set`;
    const out = [`R1 is about to send ${what} from ${p.src} to ${p.dst}. The list is applied outbound on the server interface, so R1 reads it from the lowest number.`];
    w.tests.forEach((t, i) => { const l = list[i]; out.push(t.ok ? `Line ${l.seq} matches. ${l4(l) && p.frag ? 'The ports are missing, so a permit line decides on protocol and addresses alone. ' : ''}R1 stops reading here${i < list.length - 1 ? ', and the lines below don’t matter' : ''}.` : `Line ${l.seq} doesn’t match: ${PART[t.fail.name](t.fail)}. R1 reads on.`); });
    const l = list[w.index], miss = w.act === 'deny' && list.slice(w.index + 1).find(x => w.index >= 0 && x.act === 'permit' && test(x, p).ok);
    if (w.act === 'permit') out.push(`Permitted by line ${l.seq}, and its counter goes up by one. ` + (p.frag ? 'It would get through even if its first fragment had been for a denied port. The server then holds it in memory while it waits for the rest.' : l.est && !p.flags.includes('SYN') ? 'Nobody opened this connection. The list saw an ACK bit and believed it, where a stateful firewall would have looked for the connection.' : l.est ? 'The ACK bit makes it look like an answer, and here it is one.' : 'The server receives it.'));
    else out.push(`Denied by ${l ? 'line ' + l.seq + ', and its counter goes up by one' : 'the implicit deny at the end, which has no line and no counter'}. ` + (p.frag ? 'No error goes back, because routers don’t send ICMP errors about later fragments.' : 'R1 tells the sender with an ICMP message, type 3 code 13.') + (miss ? ` Line ${miss.seq} would have permitted it, but it comes too late.` : p.proto === 'icmp' && !l ? ' Try the source 10.0.40.10.' : ''));
    return { w, text: out };
  }

  /* ---- The second figure: six flows, one list, one place ---- */
  const IF = { 'A-R1': 'Gi0/1', 'S-R1': 'Gi0/2', 'R1-R2': 'Gi0/3' }, PORTS = ['Gi0/1', 'Gi0/2', 'Gi0/3'], WHERE = { 'Gi0/1': 'users', 'Gi0/2': 'servers', 'Gi0/3': 'R2' };
  const num10 = lines => lines.map((l, i) => ({ ...l, seq: (i + 1) * 10 }));
  const LISTS = {
    short: { name: 'WEB-ONLY', lines: num10([LINES.web]) },
    est: { name: 'WEB-EST', lines: num10([LINES.web, LINES.est]) },
    guard: { name: 'WEB-GUARD', lines: num10([LINES.web, { act: 'deny', proto: 'ip', src: ANY, dst: net('10.0.20.0') }, LINES.all]) },
    std: { name: '10', std: true, lines: num10([{ std: true, act: 'deny', src: net('10.0.10.0') }, { std: true, act: 'permit', src: ANY }]) },
    typo: { name: 'WEB-GAURD', lines: [] } };
  const tcp = (src, sport, dst, dport, flags) => ({ proto: 'tcp', src, sport, dst, dport, flags }), udp = (src, sport, dst, dport) => ({ proto: 'udp', src, sport, dst, dport });
  /* A leg is one packet on its way. checks says where R1 could filter it. own means that R1 made the packet itself. */
  const leg = (what, pkt, path, checks, x = {}) => ({ what, pkt, path, checks, ...x });
  const i = p => ({ port: p, dir: 'in' }), o = (p, own) => ({ port: p, dir: 'out', own });
  const FLOWS = [
    { id: 'https', name: 'A to S, HTTPS', label: 'HTTPS', want: true, legs: [leg('SYN', tcp(A, 49152, S, 443, ['SYN']), ['A', 'R1', 'S'], [i('Gi0/1'), o('Gi0/2')]), leg('SYN-ACK', tcp(S, 443, A, 49152, ['SYN', 'ACK']), ['S', 'R1', 'A'], [i('Gi0/2'), o('Gi0/1')])] },
    { id: 'ssh', name: 'A to S, SSH', label: 'SSH', want: false, legs: [leg('SYN', tcp(A, 49153, S, 22, ['SYN']), ['A', 'R1', 'S'], [i('Gi0/1'), o('Gi0/2')]), leg('SYN-ACK', tcp(S, 22, A, 49153, ['SYN', 'ACK']), ['S', 'R1', 'A'], [i('Gi0/2'), o('Gi0/1')])] },
    { id: 'dns', name: 'A to D, DNS', label: 'DNS', want: true, legs: [leg('query', udp(A, 50000, D, 53), ['A', 'R1', 'R2', 'D'], [i('Gi0/1'), o('Gi0/3')]), leg('answer', udp(D, 53, A, 50000), ['D', 'R2', 'R1', 'A'], [i('Gi0/3'), o('Gi0/1')])] },
    { id: 'update', name: 'S to D, HTTPS', label: 'Update', want: true, legs: [leg('SYN', tcp(S, 49200, D, 443, ['SYN']), ['S', 'R1', 'R2', 'D'], [i('Gi0/2'), o('Gi0/3')]), leg('SYN-ACK', tcp(D, 443, S, 49200, ['SYN', 'ACK']), ['D', 'R2', 'R1', 'S'], [i('Gi0/3'), o('Gi0/2')])] },
    { id: 'dhcp', name: 'A to D, DHCP', label: 'DHCP', want: true, ctl: true, legs: [leg('Discover', udp('0.0.0.0', 68, '255.255.255.255', 67), ['A', 'R1'], [i('Gi0/1')], { mute: true }), leg('relayed Discover', udp('10.0.10.1', 67, D, 67), ['R1', 'R2', 'D'], [o('Gi0/3', true)]),
      leg('Offer', udp(D, 67, '10.0.10.1', 67), ['D', 'R2', 'R1'], [i('Gi0/3')]), leg('Offer', udp('10.0.10.1', 67, '255.255.255.255', 68), ['R1', 'A'], [o('Gi0/1', true)])] },
    { id: 'ospf', name: 'R1 and R2, OSPF', label: 'OSPF', want: true, ctl: true, legs: [leg('Hello', { proto: 'ospf', src: '10.0.12.1', dst: '224.0.0.5' }, ['R1', 'R2'], [o('Gi0/3', true)]), leg('Hello', { proto: 'ospf', src: '10.0.12.2', dst: '224.0.0.5' }, ['R2', 'R1'], [i('Gi0/3')], { mute: true })] }];
  const HOP = 0.45, GAP = 0.9;

  /* Returns the flows with a verdict and a timed log. o = { list, port, dir } */
  function run(o) {
    const L = LISTS[o.list], log = [], notes = [], flows = []; let t = 0;
    const place = `${o.dir === 'in' ? 'inbound' : 'outbound'} on ${o.port}`, say = (at, x) => notes.push({ t: at, text: x });
    for (const f of FLOWS) {
      const start = t, seen = []; let dead = null, spared = null; t += 0.1;
      f.legs.forEach((g, n) => {
        if (dead) return;
        const c = g.checks.find(x => x.port === o.port && x.dir === o.dir), w = c && !c.own ? walk(L.lines, g.pkt) : null, stop = w && w.act === 'deny', at = g.path.indexOf('R1');
        if (c && c.own) spared = g;
        const hops = stop ? at : g.path.length - 1, m = { f: f.id, n, a: t, hops, path: g.path, stop, w, key: `${f.id}.${n}` };
        log.push(m); t += hops * HOP + (stop ? 0.35 : 0.1);
        if (w && w.index >= 0) seen.push({ t: m.a + at * HOP, seq: L.lines[w.index].seq });
        if (stop) { m.denied = t; dead = { n, g, w, t, seq: w.index < 0 ? 0 : L.lines[w.index].seq, mute: g.mute }; if (!g.mute) { const back = g.path.slice(0, at + 1).reverse(); log.push({ f: f.id, n, a: t, hops: back.length - 1, path: back, icmp: true, key: `${f.id}.${n}.i` }); t += (back.length - 1) * HOP; } }
      });
      const ok = !dead, right = f.want ? ok : !ok && dead.n === 0, line = dead && (dead.seq ? `line ${dead.seq}` : 'the implicit deny');
      const err = dead && (dead.mute ? ' R1 sends no ICMP error for a multicast or broadcast packet, so the loss is silent.' : ` R1 sends an ICMP message, type 3 code 13, to ${dead.g.path[0]}.`);
      const own = spared && ok ? ` ${f.id === 'ospf' ? 'R1’s own Hello' : 'The packet that R1 sent itself'} left ${o.port} without being checked, because an outbound list on IOS ignores the router’s own traffic.` : '';
      let say1;
      if (f.id === 'ssh') say1 = ok ? `SSH from A to S gets through both ways. ${L.lines.length ? crosses(f, o) ? 'The list saw it and permitted it.' : 'It never crosses ' + o.port + ' in the direction the list watches.' : 'The interface names a list that doesn’t exist, so it permits everything.'} This is the flow you wanted to stop.`
        : dead.n ? `S’s answer to SSH is dropped by ${line}, so no session opens. But the request reached S first. A list on this side hides the symptom and doesn’t protect the server.` : `SSH from A is dropped by ${line}, ${place}, before it reaches S. That was the goal.${err}`;
      else if (f.id === 'https') say1 = ok ? `HTTPS from A to S works in both directions.` : dead.n ? `A’s request reaches S, but the answer is dropped by ${line}. The addresses and ports are swapped on the way back, so the permit line can’t match it.${err}` : `HTTPS from A is dropped by ${line}. ${L.std ? 'A standard list sees only the source address, so it can’t permit HTTPS and block SSH from the same users.' : ''}${err}`;
      else if (f.id === 'dns') say1 = ok ? 'DNS from A to D works.' : dead.n ? `A’s DNS query reaches D, but the answer is dropped by ${line}.${o.list === 'est' ? ' “established” is only for TCP, and DNS uses UDP here.' : ''}${err}` : `A’s DNS query is dropped by ${line}. It was never meant for the servers, but the list is in its way.${err}`;
      else if (f.id === 'update') say1 = ok ? `S can open its own connections to D.${seen.length && o.list === 'est' && o.port !== 'Gi0/1' ? ' The answer has the ACK bit set, so the established line lets it in.' : ''}` : dead.n ? `S fetches an update from D. The request leaves, but the answer is dropped by ${line}. The users don’t notice, so this one is often found much later.${err}` : `S can’t fetch updates from D. Its request is dropped by ${line}.${err}`;
      else if (f.id === 'dhcp') say1 = ok ? `A gets a DHCP offer through the relay on R1.${own}` : dead.n ? `R1 relays A’s Discover to D, but D’s Offer to R1’s address is dropped by ${line}. A never gets an address.${err}` : `A’s DHCP Discover comes from 0.0.0.0, and ${line} drops it before the relay sees it. Users with a lease don’t notice until it runs out.${err}`;
      else say1 = ok ? `R1 and R2 hear each other’s OSPF Hellos.${own}` : `R1 drops R2’s Hello because of ${line}. OSPF is IP protocol 89, and no line mentions it.${err}`;
      say(start, say1); const talk = t + GAP * 0.55; t = Math.max(talk, start + 2.2);
      flows.push({ ...f, a: start, b: t, ok, right, dead, spared, seen, done: talk - GAP * 0.55, result: ok ? (f.want ? 'works' : 'gets in') : f.id === 'ospf' ? 'Hello dropped' : f.want ? (dead.n ? 'reply dropped' : 'dropped') : dead.n ? 'reply dropped, S reached' : 'blocked' });
    }
    const ospf = flows.find(f => f.id === 'ospf'), wrong = flows.filter(f => !f.right); let lost = null;
    if (!ospf.ok) { lost = t; say(t, 'Forty seconds later, R1’s dead timer for R2 runs out. R1 forgets the routes behind R2, so DNS, DHCP and updates fail as well, whatever the list says about them. Everything looked fine right after the change.'); t += 2.4; }
    say(t, wrong.length ? `${wrong.length} of 6 flows ${wrong.length > 1 ? 'are' : 'is'} wrong with this list ${place}: ${wrong.map(f => f.name.replace(',', '')).join(', ')}.${L.lines.length ? '' : ' On IOS, a list that doesn’t exist permits everything.'}` : `All six flows do what they should with this list ${place}.${o.port === 'Gi0/1' ? ' It protects the servers from these users only. Anyone behind R2 can still reach them.' : ' It covers every path to the servers, because everything for them leaves through this interface.'}`);
    t += 1.6;
    return { o, L, flows, log, notes, end: t, lost, wrong, note: x => { let v = notes[0]; for (const n of notes) if (n.t <= x + 1e-6) v = n; return v.text; }, hits: x => L.lines.map(l => flows.flatMap(f => f.seen).filter(s => s.seq === l.seq && s.t <= x + 1e-6).length) };
  }
  const crosses = (f, o) => f.legs.some(g => g.checks.some(c => c.port === o.port && c.dir === o.dir && !c.own));
  const flow = id => FLOWS.find(f => f.id === id);

  const api = { num, dotted, bits, valid, ANY, same, addr, text, l4, test, walk, shadow, LINES, START, build, edit, PACKETS, counters, notes, IF, PORTS, WHERE, LISTS, FLOWS, HOP, run, flow, A, S, D };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Acls = api;
})(typeof self !== 'undefined' ? self : this);
