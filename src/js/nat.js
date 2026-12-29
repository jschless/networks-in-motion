/* NAT on R1. No drawing code.
   run() sends sessions through the router with one kind of NAT and one fault.
   order() walks a packet through the steps of IOS with an ACL. hairpin() opens an inside server by its public address. */
(function (root) {
  const IP = { A: '10.0.1.10', B: '10.0.1.20', W: '10.0.1.80', IN: '10.0.1.1', OUT: '203.0.113.2', ISP: '203.0.113.1', S: '192.0.2.10' };
  const POOL = ['198.51.100.10', '198.51.100.11'], MAPS = { [IP.A]: POOL[0], [IP.B]: POOL[1] }, NAME = Object.fromEntries(Object.entries(IP).map(([k, v]) => [v, k]));
  const at = (ip, port) => `${ip}:${port}`;
  /* The classic IOS rule: keep the port if it is free, else take the first free one in the same range. */
  const RANGES = [[1, 511], [512, 1023], [1024, 65535]];
  function pickPort(want, used) {
    if (!used.has(want)) return want;
    const [lo, hi] = RANGES.find(([a, b]) => want >= a && want <= b);
    for (let p = lo; p <= hi; p++) if (!used.has(p)) return p;
    return null;
  }

  /* An entry has il, ig, ol, og addresses. Ports are null in a simple entry, which maps a whole address. */
  class Nat {
    constructor({ type, fault = 'none' }) {
      Object.assign(this, { type, fault, table: [], misses: 0, pool: fault === 'pool' ? POOL.slice(0, 1) : POOL });
      if (type === 'static') for (const il in MAPS) this.table.push({ kind: 'static', proto: null, il, ig: MAPS[il] });
      if (type === 'fwd') this.table.push({ kind: 'static', proto: 'tcp', il: IP.W, ilp: 443, ig: IP.OUT, igp: 443 });
    }
    get flows() { return this.table.filter(e => e.ol); }
    aclMatches(ip) { return ip.startsWith(this.fault === 'acl' ? '10.0.2.' : '10.0.1.'); }
    /* A packet from an inside interface to an outside one. */
    out(p) {
      if (this.fault === 'inside') return { p, why: 'inside' };
      const icmp = p.proto === 'icmp', flow = this.flows.find(e => e.proto === p.proto && e.il === p.src && e.ilp === p.sport && e.ol === p.dst && (icmp || e.olp === p.dport));
      let made = null, e = flow;
      if (!e) {
        const simple = this.table.find(x => !x.ol && x.il === p.src && (!x.proto || (x.proto === p.proto && x.ilp === p.sport)));
        let ig, igp = p.sport, kind = 'dynamic';
        if (simple) ig = simple.ig;
        else {
          if (this.type === 'static' || !this.aclMatches(p.src)) return { p, why: this.type === 'static' ? 'static' : 'acl' };
          if (this.type === 'pool') {
            ig = this.pool.find(x => !this.table.some(y => y.ig === x)); if (!ig) { this.misses++; return { drop: true, why: 'pool' }; }
            this.table.push({ kind: 'dynamic', proto: null, il: p.src, ig });
          } else { ig = IP.OUT; igp = pickPort(p.sport, new Set(this.table.filter(x => x.proto === p.proto && x.ig === ig).map(x => x.igp))); }
        }
        e = made = { kind, proto: p.proto, il: p.src, ilp: p.sport, ig, igp, ol: p.dst, olp: icmp ? p.sport : p.dport, og: p.dst, ogp: icmp ? igp : p.dport };
        this.table.push(e);
      }
      return { p: { ...p, src: e.ig, sport: e.igp, ...(icmp && !p.reply ? { dport: e.igp } : {}) }, e, made };
    }
    /* A packet that arrives on the outside interface. */
    in(p) {
      const q = p.quote, proto = q ? q.proto : p.proto, addr = p.dst, port = q ? q.sport : p.dport, peer = q ? q.dst : p.src;
      const e = this.flows.find(x => x.proto === proto && x.ig === addr && x.igp === port && x.og === peer);
      if (e) return { p: { ...p, dst: e.il, ...(q ? { quote: { ...q, src: e.il, sport: e.ilp } } : { dport: e.ilp, ...(p.proto === 'icmp' ? { sport: e.ilp } : {}) }) }, e };
      const s = this.table.find(x => !x.ol && x.ig === addr && (!x.proto || (x.proto === proto && x.igp === port)));
      if (!s) return { p, why: 'none' };
      const made = { kind: 'dynamic', proto, il: s.il, ilp: s.ilp ?? port, ig: addr, igp: port, ol: p.src, olp: p.sport, og: p.src, ogp: p.sport };
      this.table.push(made);
      return { p: { ...p, dst: s.il, dport: made.ilp }, e: made, made };
    }
    snap() { return this.table.map(e => ({ ...e })); }
  }

  const first = (proto, src, sport, dst, dport, n) => ({ proto, src, sport, dst, dport, ttl: 64, id: 0x1a00 + n, n, what: { tcp: 'SYN', icmp: 'Ping', udp: 'UDP' }[proto], seq: 1000 * n });
  function answer(p, from) {
    const b = { src: p.dst, dst: p.src, ttl: 64, id: 0x2b00 + p.n, n: p.n };
    if (p.proto === 'udp') return { ...b, proto: 'icmp', what: 'Error', quote: { ...p } };
    return { ...b, proto: p.proto, sport: p.dport, dport: p.sport, seq: from === 'rst' ? 0 : 7000 + p.n, ack: p.seq + 1, reply: true, what: p.proto === 'icmp' ? 'Reply' : from === 'rst' ? 'RST' : 'SYN-ACK' };
  }
  const hopped = p => ({ ...p, ttl: p.ttl - 1 });

  function run(o) {
    const { type, who = 'in', proto = 'tcp', fault = 'none' } = o, nat = new Nat(o), hops = [], sessions = [], start = nat.snap();
    let rewrite = null;
    const hop = (from, to, p, note, x = {}) => hops.push({ from, to, p, note, table: nat.snap(), misses: nat.misses, rewrite, s: sessions.length, ...x });
    const word = proto === 'icmp' ? 'ID' : 'port', tag = (ip, x) => (proto === 'icmp' ? `${ip}, ID ${x}` : at(ip, x));
    const inside = (h, n) => {
      sessions.push({ h, a: hops.length });
      const p0 = first(proto, IP[h], proto === 'icmp' ? 7000 : 50000, IP.S, proto === 'icmp' ? 7000 : proto === 'tcp' ? 80 : 33434, n), r = nat.out(p0), p1 = r.drop ? null : hopped(r.p);
      rewrite = p1 && { a: p0, b: p1 };
      const ask = { tcp: 'a TCP SYN', icmp: 'a ping', udp: 'a UDP packet' }[proto], opening = `${h} sends ${ask} ${proto === 'icmp' ? 'with' : 'from'} ${word} ${p0.sport}${n > 1 ? ', the same as A' : ''}. `;
      const done = () => {
        const { e } = r;
        if (type === 'static') return `R1 finds ${h}’s static entry and changes ${p0.src} to ${p1.src}. ` + (fault === 'acl' ? 'A static entry never looks at the ACL, so the wrong one does no harm.' : fault === 'pool' ? 'Each host has its own address, so there is no pool to run out of.' : `The ${word} stays, because each host has a public address of its own.`);
        if (type === 'pool') return `The ACL matches, so R1 lends ${h} the free address ${e.ig} from the pool. The ${word} stays the same.`;
        const extra = n > 1 ? '' : fault === 'pool' ? ' One address serves everybody, so the size of the pool doesn’t matter.' : fault === 'route' ? ' This is R1’s own interface address, so the missing pool route doesn’t matter.' : '';
        return (p1.sport === p0.sport ? `R1 replaces ${p0.src} with its own address, ${IP.OUT}, and keeps the ${word} because it is free there.` : `A already has that ${word} on ${IP.OUT}, so R1 gives B ${word} ${p1.sport} and notes which is which.`) + extra;
      };
      const plain = { inside: `Gi0/0 has no ip nat inside, so R1 only routes the packet, which keeps its private source, ${p0.src}.`, acl: `The ACL permits 10.0.2.0/24, but ${h} is ${p0.src}, so R1 routes the packet without translating it.`, pool: `R1 has lent its only pool address to A, so it drops the packet. ${h} sees a timeout.` };
      hop(h, 'R1', p0, opening + (r.why ? plain[r.why] : done()), { at: r.drop ? 'R1' : null });
      if (r.drop) { sessions.at(-1).b = hops.length; return; }
      hop('R1', 'ISP', p1, r.why ? `The packet goes out with source ${p1.src}. Many providers drop private sources right here. This one lets it through.` : `On the outside, the packet comes from ${tag(p1.src, p1.sport)}. Nothing in it says that ${h} exists.`);
      const p2 = hopped(p1); hop('ISP', 'S', p2, `S sees ${tag(p2.src, p2.sport)} and will answer that address.`);
      const q0 = answer(p2), q1 = hopped(q0), lost = r.why || (fault === 'route' && POOL.includes(q0.dst));
      hop('S', 'ISP', q0, lost ? (r.why ? `S answers ${q0.dst}. That address is private, so the provider has no route to it and drops the answer.` : `S answers ${q0.dst}, but nobody told the provider that this block is behind R1. It drops the answer, although R1’s table looks perfect.`) : q0.quote ? `S has nothing on that UDP port, so it sends an ICMP error. The error quotes the packet as S saw it, with the public address ${q0.quote.src}.` : `S answers ${tag(q0.dst, q0.dport)}. The provider routes on the address alone.`, { at: lost ? 'ISP' : null });
      if (lost) { sessions.at(-1).b = hops.length; return; }
      const back = nat.in(q1), q2 = hopped(back.p); rewrite = { a: q1, b: q2 };
      hop('ISP', 'R1', q1, q0.quote ? `R1 finds the entry from the quoted header. It rewrites the outer destination, and also the address, port and checksums inside the quote, or ${h} couldn’t match the error to anything it sent.` : `R1 looks up ${tag(q1.dst, q1.dport)}. The entry says ${tag(q2.dst, q2.dport)}, so R1 changes the destination and only then looks for a route.`);
      hop('R1', h, q2, `${h} gets its answer from ${IP.S} and never learns that anything was changed.`, { ok: true });
      sessions.at(-1).b = hops.length; sessions.at(-1).ok = true;
    };
    if (who === 'in') { inside('A', 1); inside('B', 2); } else {
      const dst = type === 'static' || type === 'pool' ? POOL[0] : IP.OUT, p0 = first('tcp', IP.S, 50000, dst, 443, 1), p1 = hopped(p0);
      sessions.push({ h: 'S', a: 0 });
      hop('S', 'ISP', p0, `S opens a session to ${at(dst, 443)}. Nobody inside has sent anything yet.`);
      const r = nat.in(p1), p2 = hopped(r.p);
      if (r.why) {
        rewrite = null;
        hop('ISP', 'R1', p1, type === 'pool' ? `No entry has ${dst}, because no host has borrowed it. R1’s Null0 route for the block drops the packet. Without that route, R1’s default route would send it back to the provider, and it would loop.` : `No entry has port 443, so R1 takes the packet as its own and refuses, because it runs nothing there. If you had left its web server on, S would now see a login page.`, { at: type === 'pool' ? 'R1' : null });
        if (type !== 'pool') { const q = answer(p1, 'rst'); hop('R1', 'ISP', q, 'The RST comes from R1 itself. No packet reached the inside.', { bad: true }); hop('ISP', 'S', hopped(q), 'S sees “connection refused”. An inbound session needs a static entry or a port forward.', { bad: true }); }
      } else {
        const h = NAME[p2.dst]; rewrite = { a: p1, b: p2 };
        hop('ISP', 'R1', p1, type === 'static' ? `The static entry says that ${dst} is ${p2.dst}, on every port. R1 changes the destination first and routes second.` : `The port forward says that port 443 here is ${at(p2.dst, 443)}. R1 changes the destination first and routes second.`);
        hop('R1', h, p2, type === 'static' ? 'A gets a session that it never asked for. A static entry exposes every port of the host, unless an ACL or a firewall limits it.' : 'W gets the session and sees S’s real address. The other ports of W aren’t reachable from outside.');
        const q0 = answer(p2), b = nat.out(q0), q1 = hopped(b.p); rewrite = { a: q0, b: q1 };
        hop(h, 'R1', q0, `${h} answers from its own address. R1 finds the entry and changes the source back to ${at(q1.src, q1.sport)}.`);
        hop('R1', 'ISP', q1, `S expects an answer from ${at(q1.src, q1.sport)}, and that is what it gets.`); hop('ISP', 'S', hopped(q1), 'The session works. S never sees the private address.', { ok: true });
        sessions.at(-1).ok = true;
      }
      sessions.at(-1).b = hops.length;
    }
    return { o, hops, sessions, start, pool: nat.pool };
  }

  /* dir: 'out' is A to S, 'in' is S to the published server W. iface: where the ACL is. addr: which address it names. */
  function order({ dir, iface, addr }) {
    const p0 = dir === 'out' ? first('tcp', IP.A, 50000, IP.S, 80, 1) : { ...first('tcp', IP.S, 50000, IP.OUT, 443, 1), ttl: 63 };
    const nat = new Nat({ type: 'fwd' }), r = nat[dir](p0), p1 = hopped(r.p), key = dir === 'out' ? 'src' : 'dst';
    const host = dir === 'out' ? IP.A : IP.W, port = dir === 'out' ? 80 : 443, rule = dir === 'out' ? `permit tcp host ${addr === 'private' ? host : IP.OUT} any eq ${port}` : `permit tcp any host ${addr === 'private' ? host : IP.OUT} eq ${port}`;
    const steps = [], seq = dir === 'out' ? ['ACL', 'Route', 'NAT', 'ACL '] : ['ACL', 'NAT', 'Route', 'ACL '], face = { ACL: dir === 'out' ? 'Gi0/0' : 'Gi0/1', 'ACL ': dir === 'out' ? 'Gi0/1' : 'Gi0/0' };
    let p = p0, ok = true;
    for (const id of seq) {
      const was = p; let note, hit = null;
      if (id === 'Route') { p = { ...p, ttl: p.ttl - 1 }; note = dir === 'out' ? `R1 looks up ${IP.S} and picks Gi0/1. That interface is marked outside, so the packet goes to NAT next. NAT can’t happen earlier, because R1 didn’t know the way out.` : `R1 looks up ${p.dst} and finds it on Gi0/0. With the public address it would have found itself.`; }
      else if (id === 'NAT') { p = { ...r.p, ttl: p.ttl }; note = dir === 'out' ? `NAT changes the source from ${was.src} to ${p.src}. Everything after this step sees the public address.` : `NAT changes the destination from ${was.dst} to ${p.dst}. It has to come before routing, or R1 would keep the packet.`; }
      else {
        const mine = face[id] === (iface === 'in' ? 'Gi0/0' : 'Gi0/1'), way = id === 'ACL' ? 'in' : 'out';
        if (!mine) note = `There is no ACL ${way === 'in' ? 'inbound' : 'outbound'} on ${face[id]}, so the packet moves on.`;
        else { const names = addr === 'private' ? host : IP.OUT; hit = names === p[key]; ok = hit; note = hit ? `The ACL on ${face[id]} names ${names}, and the packet has ${p[key]} here. It passes.` : `The ACL on ${face[id]} names ${names}, but at this point the packet has ${p[key]}. Nothing matches, so the deny at the end drops it.`; }
      }
      steps.push({ id, face: face[id], was, p, note, hit });
      if (!ok) break;
    }
    return { dir, seq, face, p0, p1, steps, ok, rule, key, acl: iface === 'in' ? ['Gi0/0', dir === 'out' ? 'in' : 'out'] : ['Gi0/1', dir === 'out' ? 'out' : 'in'] };
  }

  /* A opens https to W. fix: 'none' | 'dst' | 'both' | 'dns'. S1 is the switch they share. */
  function hairpin(fix) {
    const hops = [], pub = fix !== 'dns', p0 = first('tcp', IP.A, 50000, pub ? IP.OUT : IP.W, 443, 1), hop = (from, to, p, note, x = {}) => hops.push({ from, to, p, note, ...x });
    if (fix === 'dns') {
      hop('A', 'W', p0, `The inside DNS server gives A the private address, ${IP.W}. A sees that it is on the same subnet and sends straight to W. R1 isn’t involved.`);
      hop('W', 'A', answer(p0), 'W answers directly. No translation, no detour, and W’s log shows the real client.', { ok: true });
      return { fix, hops, ok: true };
    }
    if (fix === 'none') {
      hop('A', 'R1', p0, `DNS gives A the public address, ${IP.OUT}. The port forward applies only to packets that arrive on the outside, and this one arrives on Gi0/0. R1 takes it as its own.`);
      hop('R1', 'A', answer(p0, 'rst'), 'R1 runs nothing on 443 and refuses. From the internet, the same address and port work.', { bad: true });
      return { fix, hops, ok: false };
    }
    const both = fix === 'both', p1 = { ...hopped(p0), dst: IP.W, ...(both ? { src: IP.IN } : {}) }, q0 = answer(p1);
    hop('A', 'R1', p0, `A connects to ${at(IP.OUT, 443)}. This R1 also applies the port forward to packets from the inside.` + (both ? ' It changes both addresses: the destination to W, and the source to its own.' : ' It changes the destination to W and leaves A’s address as it is.'));
    hop('R1', 'W', p1, both ? `The packet goes back out of the interface it came in on. W sees a client called ${IP.IN}.` : `The packet goes back out of the interface it came in on. W sees a client called ${IP.A}, on its own subnet.`);
    if (both) {
      const q1 = { ...hopped(q0), src: IP.OUT, dst: IP.A };
      hop('W', 'R1', q0, `W answers ${IP.IN}, so the answer has to come back through R1. That is the whole point of changing the source.`);
      hop('R1', 'A', q1, `R1 undoes both changes. A gets an answer from ${at(IP.OUT, 443)}, the address it called. The price: W’s log shows R1 for every inside client.`, { ok: true });
      return { fix, hops, ok: true };
    }
    hop('W', 'A', q0, `W answers A directly through the switch, from ${at(IP.W, 443)}. R1 never sees this packet, so nobody changes the source back.`, { odd: true });
    hop('A', 'W', { proto: 'tcp', src: IP.A, sport: 50000, dst: IP.W, dport: 443, ttl: 64, id: 0x1a02, n: 1, what: 'RST', seq: q0.ack }, `A called ${IP.OUT} and gets an answer from ${IP.W}. It knows no such session and sends a RST. The browser keeps waiting and times out.`, { bad: true });
    return { fix, hops, ok: false };
  }

  const api = { IP, POOL, NAME, Nat, pickPort, run, order, hairpin, at };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.NatModel = api;
})(typeof self !== 'undefined' ? self : this);
