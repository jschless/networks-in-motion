/* One host, one name, and everything a DNS lookup can do to it. No drawing code.
   run(o) gives the messages in order, with the clock, DNS1's cache and the record at the authoritative server after each. */
(function (root) {
  const NAME = 'www.example.com', MISSING = 'app.example.com', ZONE = 'example.com';
  const IP = { PC: '10.0.10.21', DNS1: '10.0.99.53', DNS2: '10.0.99.54', Root: '192.0.2.53', '.com': '198.51.100.53', Auth: '203.0.113.53' };
  const OLD = '203.0.113.80', NEW = '203.0.113.90', APP = '203.0.113.85', LONG = 172800;
  /* Round trips in seconds. Invented. */
  const RTT = { DNS1: 0.001, DNS2: 0.001, Root: 0.02, '.com': 0.03, Auth: 0.04 }, WAIT = 5, TRY = 0.8;
  const ASKS = ['first', 'again', 'changed', 'missing', 'silent', 'servfail'];
  const span = s => (s >= 3600 ? `${+(s / 3600).toFixed(1)} h` : s > 120 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${Math.round(s % 60)} s` : ''}` : `${Math.round(s)} s`);
  const words = s => { s = Math.round(s); const [n, u] = s % 3600 === 0 ? [s / 3600, 'hour'] : s > 60 && s % 60 === 0 ? [s / 60, 'minute'] : [s, 'second']; return `${n} ${u}${n === 1 ? '' : 's'}`; };
  const dot = ip => '.' + ip.split('.')[3];
  const NS = { com: { zone: 'com', ns: 'ns1.tld.example', ip: IP['.com'], at: '.com' }, [ZONE]: { zone: ZONE, ns: `ns1.${ZONE}`, ip: IP.Auth, at: 'Auth' } };

  /* o = { ask: one of ASKS, ttl: seconds, servers: 'one' | 'two' }. shift moves IDs and ports, so that a test can judge many runs together. */
  function run(o, shift = 0) {
    const ttl = +o.ttl, ev = [], cache = new Map(), zone = { [NAME]: OLD }, name = o.ask === 'missing' ? MISSING : NAME, two = o.servers === 'two';
    let now = 0, n = shift, pc = { state: 'idle', got: '' }, fetched = 0;
    const id = () => { n++; return { id: (n * 40503 + 6997) & 65535, sport: 49152 + ((n * 7919) % 16000) }; };
    const copy = () => [...cache.values()].filter(r => r.exp > now + 1e-9).map(r => ({ ...r, left: Math.round(r.exp - now) }));
    const add = (note, x = {}) => ev.push({ t: now, note, ...x, pc: { ...pc }, cache: copy(), truth: zone[name] || null });
    const put = (nm, type, data, life) => cache.set(nm + type, { name: nm, type, data, exp: now + life });
    const live = (nm, type) => { const r = cache.get(nm + type); return r && r.exp > now + 1e-9 ? r : null; };
    const delegations = () => { put('com', 'NS', NS.com.ns, LONG); put(ZONE, 'NS', NS[ZONE].ns, LONG); };
    const msg = (q, from, to, x = {}) => ({ id: q.id, sport: q.sport, from, to, q: name, resp: false, rd: false, edns: false, rcode: 0, an: [], au: [], ad: [], ...x });
    const A = (nm, data, t) => ({ name: nm, type: 'A', ttl: Math.round(t), data }), soa = t => ({ name: ZONE, type: 'SOA', ttl: Math.round(t), min: ttl });
    const short = name.split('.')[0], ask = `${short}, A?`;

    /* DNS1 looks for the name, from the closest server it knows. Returns the answer it will give, or null after a failure. */
    function resolve(first) {
      for (;;) {
        const z = live(ZONE, 'NS') ? NS[ZONE] : live('com', 'NS') ? NS.com : null, to = z ? z.at : 'Root', q = id();
        add(!z ? 'DNS1 has nothing in its cache, so it starts at the top. It knows the root servers’ addresses from a file that came with its software. It asks for the whole name, but it no longer asks for recursion: it will do the walking itself.'
          : to === '.com' ? 'DNS1 asks a server for .com the same question. The address came with the root’s answer.' : first ? 'Now DNS1 asks the server that holds the records of example.com.' : 'DNS1 still knows which server holds example.com, so it asks there at once and skips the root and .com.', { from: 'DNS1', to, label: ask, short: 'A?', pkt: msg(q, 'DNS1', to, { edns: true }) });
        now += RTT[to]; const back = x => msg(q, to, 'DNS1', { edns: true, resp: true, ...x });
        if (to === 'Root' || to === '.com') {
          const d = to === 'Root' ? NS.com : NS[ZONE]; put(d.zone, 'NS', d.ns, LONG);
          add(to === 'Root' ? 'The root server doesn’t know the address. It knows who runs .com, and it sends that server’s name and address. This is a referral, and DNS1 keeps it for two days.' : 'Another referral: example.com has its own server, ns1.example.com. That name lies inside the zone it serves, so .com sends the address along. Without it, nobody could begin.', { from: to, to: 'DNS1', label: to === 'Root' ? 'ask .com' : 'ask Auth', short: to === 'Root' ? '.com' : 'Auth', pkt: back({ au: [{ name: d.zone, type: 'NS', ttl: LONG, data: d.ns }], ad: [A(d.ns, d.ip, LONG)] }) });
          continue;
        }
        fetched = ttl;
        if (zone[name]) { put(name, 'A', zone[name], ttl); add(first ? `This is the real answer: ${name} is ${zone[name]}. Its lifetime, the TTL, is ${words(ttl)}, and DNS1 may give out its copy for that long.` : `Auth answers: ${name} is ${zone[name]}. DNS1 may keep that for ${words(ttl)}.`, { from: to, to: 'DNS1', label: dot(zone[name]), pkt: back({ aa: true, an: [A(name, zone[name], ttl)] }) }); }
        else { put(name, 'A', 'NXDOMAIN', ttl); add(`NXDOMAIN: this name doesn’t exist. The answer carries the zone’s SOA record, and that says how long the “no” may be kept, here ${words(ttl)}. DNS1 caches it like any other answer.`, { from: to, to: 'DNS1', label: 'NXDOMAIN', short: 'none', pkt: back({ aa: true, rcode: 3, au: [soa(ttl)] }) }); }
        return;
      }
    }
    /* PC asks DNS1 once. say(record) is the text for the answer. */
    function lookup(why, say, server = 'DNS1') {
      const q = id(), t0 = now; pc = { state: 'waits', got: pc.got };
      add(why, { from: 'PC', to: server, label: ask, short: 'A?', pkt: msg(q, 'PC', server, { rd: true }) });
      const hit = live(name, 'A'); if (!hit) resolve(o.ask === 'first'); now += RTT[server];
      const r = live(name, 'A'), left = hit ? r.exp - now : ttl, no = r.data === 'NXDOMAIN';
      pc = { state: 'done', got: no ? 'NXDOMAIN' : r.data, ms: Math.max(1, Math.round((now - t0) * 1000)), ttl: Math.round(left), server, id: q.id };
      add(say(r, Math.round(left)), { from: server, to: 'PC', label: no ? 'NXDOMAIN' : dot(r.data), short: no ? 'none' : dot(r.data), end: true, pkt: msg(q, server, 'PC', { resp: true, rd: true, ra: true, rcode: no ? 3 : 0, an: no ? [] : [A(name, r.data, left)], au: no ? [soa(left)] : [] }) });
    }
    const expire = what => { now = cache.get(name + 'A').exp; const gone = cache.get(name + 'A'); cache.delete(gone.name + 'A'); add(what, { label: 'the copy expires' }); now += 5; };
    const warm = ago => { now = -ago; delegations(); put(name, 'A', zone[name], ttl); now = 0; };
    const FIRST = 'PC needs the address of www.example.com. It sends one question to DNS1, the address it got in option 6, and asks for recursion: do the whole search for me.';

    if (o.ask === 'first') lookup(FIRST, () => `DNS1 passes the answer on. PC waited 91 ms and sent one packet, while DNS1 sent three. DNS1 now has three things in its cache that will shorten the next lookup.`);
    if (o.ask === 'again') {
      warm(20); add(`Another host asked for www.example.com 20 seconds ago. DNS1 kept the answer, and ${words(ttl - 20)} of its lifetime are left.`, { label: 'DNS1 has a copy' });
      lookup('PC asks for the same name.', (r, left) => `DNS1 answers from its cache in 1 ms and asks nobody. Look at the TTL in the packet: it is ${left}, not ${ttl}, because DNS1 counts down. A TTL below the full value is the sign of a cached answer.`);
      expire('The lifetime is over, and DNS1 throws its copy away. It doesn’t fetch a new one until somebody asks.');
      lookup('Now PC asks again.', () => 'PC gets a fresh answer after 41 ms, with the full TTL. The referrals were still in the cache, so this took one question instead of three.');
    }
    if (o.ask === 'changed') {
      warm(20); add('DNS1 has www.example.com in its cache, from a question 20 seconds ago. Copy and original agree.', { label: 'DNS1 has a copy' });
      zone[NAME] = NEW; now = 1; add(`The web server moves, and the administrator changes the record at Auth to ${NEW}. Nobody tells DNS1. DNS has no message that corrects a cache.`, { label: 'record changes at Auth' }); now = 5;
      lookup('PC asks for www.example.com.', (r, left) => `DNS1 gives the old address, ${OLD}, with ${left} seconds left. PC connects to a server that is gone. Nothing here is broken: DNS1 does exactly what the TTL allows.`);
      expire('The lifetime is over, and DNS1 drops the old address.');
      lookup('PC asks once more.', () => `This time PC gets ${NEW}. The wrong answer could live for ${words(ttl)} at most, because the TTL in force was the one on the old record. Lower it well before a move, not during it.`);
    }
    if (o.ask === 'missing') {
      delegations(); lookup(`PC asks for ${MISSING}, a name that nobody has created yet.`, () => 'DNS1 passes the “no” on. That is a complete answer, and PC doesn’t try another server.');
      const t = now; now = Math.round(t) + 10; zone[MISSING] = APP; add(`The administrator creates ${MISSING} at Auth, with the address ${APP}.`, { label: 'record added at Auth' }); now += 5;
      lookup('PC tries again.', (r, left) => `Still NXDOMAIN, although the name exists now. DNS1 remembers the “no” for another ${words(left)}. A test before you create the record is enough to cause this.`);
      expire('The negative entry has reached the end of its lifetime, and DNS1 drops it.');
      lookup('PC asks a third time.', () => `Now the name resolves to ${APP}. To avoid the wait, clear this name from the cache on the resolver, and on the host as well.`);
    }
    if (o.ask === 'silent') {
      const q = id(), send = (why, to) => { pc = { state: 'waits', got: '' }; add(why, { from: 'PC', to, drop: true, label: ask, short: 'A?', pkt: msg(q, 'PC', to, { rd: true }) }); };
      send('PC asks DNS1, which is switched off. Nobody answers, not even with an error, so PC can only wait. This PC runs Linux, which waits 5 seconds by default.', 'DNS1'); now = WAIT;
      if (two) {
        put(name, 'A', OLD, ttl - 20); lookup('Five seconds later, PC turns to the second address from option 6, DNS2.', () => 'DNS2 answers at once, and the page loads. PC doesn’t remember that DNS1 is dead, so the next new name costs 5 seconds again. Users don’t say “DNS is down”. They say that everything is slow.', 'DNS2');
      } else {
        send('There is no second server in option 6, so PC asks DNS1 again and waits another 5 seconds.', 'DNS1'); now = 2 * WAIT; pc = { state: 'failed', got: 'no answer' };
        add('After 10 seconds PC gives up. The browser says that it can’t find the server. The path to that server is fine, and a ping to 203.0.113.80 works.', { label: 'PC gives up', end: true });
      }
    }
    if (o.ask === 'servfail') {
      delegations(); const q = id(); pc = { state: 'waits', got: '' };
      add('PC asks DNS1. DNS1 knows which server holds example.com, but not the address of www.', { from: 'PC', to: 'DNS1', label: ask, short: 'A?', pkt: msg(q, 'PC', 'DNS1', { rd: true }) });
      ['DNS1 asks the authoritative server, which doesn’t answer.', 'DNS1 tries again.', 'And a third time. A zone with a second server at another site would help here.'].forEach(w => { add(w, { from: 'DNS1', to: 'Auth', drop: true, label: ask, short: 'A?', pkt: msg(id(), 'DNS1', 'Auth', { edns: true }) }); now += TRY; });
      pc = { state: 'failed', got: 'SERVFAIL', ms: Math.round(now * 1000) + 1, server: 'DNS1', id: q.id };
      add('DNS1 answers with SERVFAIL: I tried and couldn’t find out. That isn’t the same as “no such name”. DNS1 is alive, and only names from this zone fail.', { from: 'DNS1', to: 'PC', label: 'SERVFAIL', short: 'FAIL', end: true, pkt: msg(q, 'DNS1', 'PC', { resp: true, rd: true, ra: true, rcode: 2 }) });
    }
    return { o, ttl, name, ev, two, ids: o.ask === 'silent' ? (two ? ['PC', 'DNS1', 'DNS2'] : ['PC', 'DNS1']) : ['PC', 'DNS1', 'Root', '.com', 'Auth'] };
  }
  const api = { NAME, MISSING, ZONE, IP, OLD, NEW, APP, LONG, RTT, ASKS, run, span, dot };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DhcpDns = api;
})(typeof self !== 'undefined' ? self : this);
