/* Two models. cpu: packets that need the processor, policed by class. login: one connection attempt, gate by gate. No drawing code. */
(function (root) {
  /* ---- Token bucket: rate in packets per second, burst in packets. ---- */
  class Bucket {
    constructor(rate, burst) { this.rate = rate; this.burst = burst; this.tokens = burst; this.at = 0; }
    level(t) { return Math.min(this.burst, this.tokens + (t - this.at) * this.rate); }
    /* A packet conforms if a whole token is there. It takes the token with it. */
    take(t) { this.tokens = this.level(t); this.at = t; if (this.tokens < 1 - 1e-9) return false; this.tokens -= 1; return true; }
  }

  const CLASSES = ['routing', 'mgmt', 'icmp', 'default'], END = 120, APPLY = 5, FLOOD = [15, 100], CHANGE = 30, CAP = 1000, QUEUE = 200, DEAD = 40, LSUS = 300, PACE = 0.033, RXMT = 5, FLOW = 20000, TRANSIT = 20000, STEP = 0.1;
  const NAME = { routing: 'Routing', mgmt: 'Management', icmp: 'ICMP', default: 'Everything else' }, MAP = { routing: 'COPP-ROUTING', mgmt: 'COPP-MGMT', icmp: 'COPP-ICMP', default: 'class-default' };
  const SIZE = { hello: 82, lsu: 98, ssh: 138, ping: 74, ttl: 74, transit: 74 };
  const GOOD = { routing: [200, 50], mgmt: [50, 25], icmp: [100, 50], default: [100, 50] };
  const POLICY = {
    none: null,
    count: { rates: GOOD, count: true },
    good: { rates: GOOD },
    low: { rates: { ...GOOD, routing: [2, 2] } },
    forgot: { rates: { ...GOOD, default: [0, 0] }, forgot: true },
  };
  const rng = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const classOf = (kind, policy) => ({ hello: policy === 'forgot' ? 'default' : 'routing', lsu: policy === 'forgot' ? 'default' : 'routing', ssh: 'mgmt', ping: 'icmp', ttl: 'default' }[kind]);

  /* o = { policy, flood: 'none' | 'ping' | 'ttl' | 'transit', rates: overrides by class } */
  function cpu(o) {
    const P = POLICY[o.policy], rates = P && Object.fromEntries(CLASSES.map(c => { const [r, b] = P.rates[c], x = o.rates?.[c]; return [c, x === undefined ? [r, b] : [x, Math.max(x ? 1 : 0, Math.min(b || 50, Math.max(2, Math.round(x / 2))))]]; }));
    const bucket = P && Object.fromEntries(CLASSES.map(c => [c, new Bucket(...rates[c])])), rand = rng(o.seed ?? 1);
    const tally = () => Object.fromEntries(CLASSES.map(c => [c, { off: 0, pass: 0, over: 0, tail: 0, bytes: 0, overBytes: 0 }])), n = tally(), samples = [], ev = [], ssh = { sent: 0, ok: 0 };
    let q = 0, busy = 0, state = 'Full', heard = -6.73, helloAt = 3.27, sshAt = 0.1, lsuAt = null, resend = [], fresh = 0, changed = false, transit = 0;
    const log = (t, kind, x = {}) => ev.push({ t, kind, ...x });
    /* Returns true if the packet reaches the process it is meant for. */
    const arrive = (t, kind) => {
      const k = n[classOf(kind, o.policy)]; k.off++;
      if (P && t >= APPLY) { const b = bucket[classOf(kind, o.policy)]; if (b.take(t)) { k.pass++; k.bytes += SIZE[kind]; } else { k.over++; k.overBytes += SIZE[kind]; if (!P.count) return false; } }
      if (q >= QUEUE) { k.tail++; return false; }
      q++; return true;
    };
    const down = t => { state = 'Down'; fresh = 0; resend = []; lsuAt = null; log(t, 'down'); };
    const load = (t, count) => { fresh = count; lsuAt = t; };
    for (let ms = 0; ms <= END * 1000; ms++) {
      const t = ms / 1000;
      if (q) { q--; busy++; }
      if (Math.abs(t - APPLY) < 1e-9 && P) CLASSES.forEach(c => (bucket[c].at = t));
      if (ms % (STEP * 1000) === 0) samples.push({ t, q, busy, state, heard, wait: fresh + resend.length, ssh: { ...ssh }, transit, n: copy(n), level: P && Object.fromEntries(CLASSES.map(c => [c, t < APPLY ? rates[c][1] : bucket[c].level(t)])) });
      if (t >= CHANGE && !changed) { changed = true; log(t, 'change'); if (state === 'Full') load(t, LSUS); }
      const due = [];
      if (t >= helloAt) { helloAt += 10; due.push('hello'); }
      if (t >= sshAt) { sshAt += 0.2; due.push('ssh'); }
      if (lsuAt !== null && t >= lsuAt && (fresh || (resend.length && resend[0] <= t))) { due.push('lsu'); lsuAt = t + PACE; }
      const on = t >= FLOOD[0] && t < FLOOD[1] && o.flood !== 'none';
      if (on && o.flood !== 'transit') for (let i = 0; i < FLOW / 1000; i++) due.push(o.flood);
      transit += (TRANSIT + (on && o.flood === 'transit' ? FLOW : 0)) / 1000;
      /* What arrives within the same millisecond comes in random order. */
      const real = due.filter(k => k !== o.flood || k === 'hello');
      if (due.length > real.length) { for (const k of real) { const i = Math.floor(rand() * due.length), j = due.indexOf(k); due[j] = due[i]; due[i] = k; } }
      due.forEach((kind, i) => {
        const at = t + i / due.length / 1000, ok = arrive(at, kind);
        if (kind === 'ssh') { ssh.sent++; if (ok) ssh.ok++; }
        if (kind === 'lsu') { if (fresh) fresh--; else resend.shift(); if (!ok) resend.push(t + RXMT); else if (!fresh && !resend.length) { lsuAt = null; if (state === 'Loading') { state = 'Full'; log(t, 'full'); } else log(t, 'synced'); } }
        if (kind === 'hello' && ok) { heard = t; if (state === 'Down') { state = 'Loading'; log(t, 'loading'); load(t + 0.5, LSUS); } }
      });
      if (state !== 'Down' && t - heard >= DEAD) down(t);
    }
    const at = t => samples[Math.max(0, Math.min(samples.length - 1, Math.floor(t / STEP + 1e-6)))];
    /* Packets per second over the last second. */
    const rate = (t, c) => { const b = at(t), a = at(Math.max(0, t - 1)), d = Math.max(STEP, b.t - a.t), r = k => Math.round((b.n[c][k] - a.n[c][k]) / d); return { off: r('off'), pass: r('pass'), over: r('over'), tail: r('tail') }; };
    const cpuLoad = t => { const b = at(t), a = at(Math.max(0, t - 1)); return Math.min(100, Math.round(((b.busy - a.busy) / Math.max(STEP, b.t - a.t) / CAP) * 95 + 5)); };
    /* The last two seconds of a session that sends five packets a second. */
    const session = t => { const b = at(t), a = at(Math.max(0, t - 2)), s = b.ssh.sent - a.ssh.sent, p = s ? (b.ssh.ok - a.ssh.ok) / s : 1; return { share: p, word: p >= 0.95 ? 'responsive' : p > 0.5 ? 'slow' : 'frozen' }; };
    const spans = (name, a = 0) => { const out = []; for (const s of samples) { const w = name(s.t), l = out[out.length - 1]; if (!l || l.text !== w) { if (l) l.b = s.t; out.push({ a: s.t, b: END, text: w }); } } return out; };
    return { o, P, rates, ev, samples, at, rate, load: cpuLoad, session, states: spans(t => at(t).state), sessions: spans(t => session(t).word), hot: spans(t => (cpuLoad(t) >= 90 ? 'full' : 'ok')) };
  }
  const copy = n => Object.fromEntries(Object.entries(n).map(([k, v]) => [k, { ...v }]));

  /* The sentence for time t. */
  function story(m, t) {
    const { policy, flood } = m.o, s = m.at(t), left = `${s.wait} update${s.wait === 1 ? ' still waits' : 's still wait'}`, e = m.ev.filter(x => x.t <= t + 1e-6).pop(), on = flood !== 'none' && t >= FLOOD[0] + 0.3 && t < FLOOD[1], recent = e && t - e.t < 8, load = m.load(t), k = n => Math.round(n).toLocaleString('en-US');
    const rt = m.P && m.rates.routing[0];
    if (recent && e.kind === 'down') {
      const why = policy === 'forgot' ? `No Hello has reached OSPF for 40 seconds. The policy drops them in class-default, because no line in the ROUTING list permits OSPF. ${flood === 'none' ? 'There was no attack at all.' : 'The policy did this, not the flood.'}`
        : policy === 'low' || (m.P && !m.P.count && m.rate(t, 'icmp').tail + m.rate(t, 'default').tail === 0) ? `No Hello has got through for 40 seconds. The updates used up the ${rt} packets per second of the routing class, and Hellos share that class. OSPF fails while the CPU is almost idle.`
        : 'No Hello has got through for 40 seconds. R2 sent all of them, but the queue to the CPU was full each time. R1 declares R2 dead and removes its routes.';
      return why;
    }
    if (recent && e.kind === 'loading') return 'A Hello got through, so R1 and R2 start again. They exchange their whole databases, which is the moment when OSPF needs the most packets.';
    if (recent && e.kind === 'full') return 'The database is complete and the adjacency is Full again.';
    if (recent && e.kind === 'synced') return `All ${LSUS} updates have arrived, ${Math.round(e.t - CHANGE)} seconds after the change. R1 and R2 agree on the topology again.`;
    if (t < APPLY) return 'A quiet network. R2 sends a Hello every 10 seconds, an administrator is logged in, and 20,000 packets per second cross R1 in hardware. The CPU sees almost nothing.';
    if (t < (flood === 'none' ? 15 : FLOOD[0] + 0.3)) return { none: 'No policy is applied. Everything that needs the CPU goes into one queue, and nothing decides what matters more.', count: 'The policy is applied with “transmit” as the action for everything. It drops nothing and counts what each class sends.', good: 'The policy is applied. Each kind of traffic now has its own bucket of tokens in front of the CPU.', low: `The policy is applied. Someone looked at a quiet network, saw one Hello every 10 seconds, and gave routing ${rt} packets per second. It works.`, forgot: 'The policy is applied. The ROUTING list permits BGP, and nobody thought of OSPF. Its Hellos fall into class-default, which drops. Nothing looks wrong yet.' }[policy];
    if (t >= CHANGE && t < CHANGE + 8 && e.kind === 'change') return `A link fails somewhere behind R2, which has ${LSUS} updates for R1. It sends about 30 per second. ${m.P && !m.P.count ? (policy === 'forgot' ? 'All of them end in class-default.' : rt < 30 ? `The routing class passes ${rt} per second, so the bucket is empty almost at once.` : 'The routing class has room for that.') : on && flood !== 'transit' ? 'They wait in the same full queue as the flood.' : 'The CPU has room for that.'}`;
    if (on && flood === 'transit') return `${k(FLOW)} more packets per second arrive for a host behind R1. The hardware forwards them, and the CPU stays at ${load}%. Control-plane policing never sees them.`;
    if (on) {
      const c = flood === 'ping' ? 'icmp' : 'default', what = flood === 'ping' ? `${k(FLOW)} pings per second are addressed to R1 itself` : `${k(FLOW)} packets per second run out of TTL at R1`, r = m.rate(t, c), os = s.state === 'Full' ? 'OSPF stays up' : s.state === 'Down' ? 'OSPF is down' : 'OSPF is trying to come back';
      if (!m.P || m.P.count) return `${what}, and the CPU can handle ${k(CAP)}. The queue is full, so most packets are lost, whatever they are. ${m.P ? `The policy only counts, and it shows that ${MAP[c]} is far over its rate. ` : ''}The SSH session is ${m.session(t).word}.`;
      return `${what}. The ${c === 'icmp' ? 'ICMP' : 'default'} class ${r.pass ? `passes ${k(r.pass)} of them and drops the rest` : 'drops all of them'} before they reach the queue. The CPU is at ${load}%, and SSH is ${m.session(t).word}. ${os}${s.state === 'Full' && s.wait && policy !== 'good' ? `, but ${left}` : ''}.`;
    }
    const w = s.state === 'Full' ? 'OSPF is Full' : s.state === 'Down' ? 'OSPF is still down' : 'OSPF is still loading', hush = policy === 'forgot' && s.state === 'Full' ? ` R1 last heard a Hello ${Math.round(t - s.heard)} seconds ago.` : '';
    return `${t >= FLOOD[1] && flood !== 'none' ? 'The flood has stopped. ' : ''}The CPU is at ${load}%, and SSH is ${m.session(t).word}. ${w}${s.wait ? `, and ${left}` : ''}.${m.P && !m.P.count && policy !== 'forgot' && rt < 30 && s.wait ? ' R2 repeats each lost update after 5 seconds, which keeps the bucket empty.' : ''}${hush}`;
  }

  /* ---- One attempt to log in ---- */
  const CLIENT = {
    admin: { ip: '10.0.9.50', to: '10.0.255.1', ttl: 62, port: 'Gi0/0/0', vrf: 'default', name: 'Admin', net: '10.0.9.0/24' },
    user: { ip: '10.0.10.10', to: '10.0.255.1', ttl: 64, port: 'Gi0/0/1', vrf: 'default', name: 'User', net: '10.0.10.0/24' },
    mgmt: { ip: '10.0.250.10', to: '10.0.250.1', ttl: 64, port: 'Gi0', vrf: 'Mgmt-intf', name: 'Jump host', net: '10.0.250.0/24' },
  };
  const GATES = ['copp', 'port', 'acl', 'key', 'login'];
  /* o = { from, app: ssh | telnet, acl: none | in | vrf, input: ssh | both, copp: off | on, key: known | first | changed } */
  function login(o) {
    const c = CLIENT[o.from], ssh = o.app === 'ssh', C = c.name, ev = [], gates = {}, port = ssh ? 22 : 23;
    const mark = (g, res, why) => (gates[g] = { res, why, i: ev.length });
    const put = (from, label, short, pkt, note, x = {}) => ev.push({ from: from ? (from === 'C' ? C : 'R1') : undefined, to: from ? (from === 'C' ? 'R1' : C) : undefined, label, short, pkt, note, out: 'wait', ...x });
    const inNet = o.from !== 'user';
    /* The client’s name stands for the machine at the keyboard. */
    if (o.copp === 'on' && !inNet) {
      mark('copp', 'dropped', 'permit any: in the class, dropped');
      [[0, 'The control-plane policy sorts it first. The user network matches the permit line of the MGMT-OTHERS list, so the packet belongs to that class, and the class drops it.'], [1, 'No answer, so the client’s TCP tries again after one second. The same thing happens.'], [3, 'The third try comes two seconds later. The client can’t tell a policy that drops from a device that is switched off.']].forEach(([t, note], i) => put('C', i ? `SYN again, ${t} s` : `SYN to port ${port}`, i ? `SYN, ${t} s` : `SYN, ${port}`, { tcp: 'SYN' }, (i ? '' : `${C} opens a connection to ${c.to}, port ${port}. `) + note, { drop: true, gate: 'copp', state: i ? {} : { [C]: 'SYN sent' } }));
      put(null, '', '', null, 'After more tries, the client gives up. It may take two minutes. Silence means that something dropped the packets: a policy, an access list that doesn’t answer, or a missing route back.', { state: { [C]: 'timed out' }, out: 'timeout', gate: 'copp', t: 'later' });
      return done('timeout', 'copp');
    }
    mark('copp', o.copp === 'on' ? 'passed' : 'no policy', o.copp === 'on' ? 'deny: not in the drop class' : 'nothing is filtered here');
    const vrfTrap = o.acl === 'in' && c.vrf !== 'default', shut = !ssh && o.input === 'ssh', listed = o.acl === 'none' || (inNet && !vrfTrap);
    const intro = `${C} at ${c.ip} opens a connection to ${c.to}, port ${port}. It enters R1 through ${c.port}, in ${c.vrf === 'default' ? 'the default VRF' : 'VRF ' + c.vrf}.${o.copp === 'on' ? ` The deny line for ${c.net} keeps it out of the class that drops, so it goes on. In this list, deny doesn’t mean drop.` : ''}`;
    put('C', `SYN to port ${port}`, `SYN, ${port}`, { tcp: 'SYN' }, intro, { gate: 'copp', state: { [C]: 'SYN sent' } });
    if (shut || !listed) {
      if (shut) mark('port', 'refused', 'transport input ssh'); else { mark('port', 'passed', `transport input ${o.input === 'ssh' ? 'ssh' : 'telnet ssh'}`); }
      if (!shut) mark('acl', 'refused', vrfTrap ? 'arrived in a VRF, no vrf-also' : 'no line permits ' + c.ip);
      put('R1', 'RST, ACK', 'RST', { tcp: 'RST' }, shut ? 'The VTY lines accept SSH only, so nobody listens for Telnet. R1 refuses at once. That is what you want to see here.'
        : vrfTrap ? `R1 refuses, although line 20 of the list permits ${c.net}. An access class without vrf-also accepts only connections from the default VRF. This one came through the management port, which is in ${c.vrf}.`
        : `The access class compares the source with MGMT-SRC. No line permits ${c.ip}, so R1 refuses before it asks for a name. The user learns that a device is there, and nothing more.`, { gate: shut ? 'port' : 'acl', state: { [C]: 'refused' }, out: 'refused' });
      return done('refused', shut ? 'port' : 'acl');
    }
    mark('port', 'passed', `transport input ${o.input === 'ssh' ? 'ssh' : 'telnet ssh'}`);
    mark('acl', o.acl === 'none' ? 'no list' : 'passed', o.acl === 'none' ? 'anyone may try' : `line ${o.from === 'admin' ? 10 : 20} permits ${c.net}`);
    put('R1', 'SYN, ACK', 'SYN, ACK', { tcp: 'SYNACK' }, `R1 accepts. ${o.acl === 'none' ? (o.from === 'user' ? 'With no access class, any address that can reach R1 may try passwords, and this one is in a user network.' : 'With no access class, R1 accepts any source and any VRF. That is why the trap appears only on the day you add a list.') : o.from === 'mgmt' ? 'The list permits the source, and vrf-also lets it in from the management VRF.' : 'The transport setting and the access list both allow it.'}`, { gate: 'acl', state: { R1: 'opening' } });
    put('C', 'ACK', 'ACK', { tcp: 'ACK' }, 'The TCP connection is open. R1 has checked an address so far, not a person.', { gate: 'acl', state: { [C]: 'open', R1: 'open' }, out: ssh ? 'wait' : 'open' });
    if (!ssh) {
      mark('key', 'missing', 'Telnet has no host key');
      put('R1', 'Telnet options', 'Options', { ssh: 'options' }, 'R1 starts with Telnet options. Nothing proves that this is R1, and nothing will be encrypted.', { gate: 'key', out: 'open' });
      put('R1', 'Password prompt', 'Password:', { ssh: 'ask' }, 'The name has been sent already, one letter per packet. Now R1 asks for the password.', { gate: 'login', out: 'telnet' }); mark('login', 'prompt', 'password sent in the clear'); gates.login.i = ev.length - 1;
      put('C', 'One key: C', 'Key: C', { ssh: 'key', arg: 'C' }, 'Open this packet. The first letter of the password is readable, and so are the rest. Anyone who can capture on any link of the path has the login, and every command after it.', { gate: 'login', state: { [C]: 'login' }, out: 'telnet' });
      return done('telnet', 'login');
    }
    put('R1', 'Version: SSH-2.0-Cisco-1.25', 'Version', { ssh: 'version', arg: 'S' }, 'R1 says which SSH it speaks, in plain text. If a client can’t agree with a server, the reason is often in the next messages.', { gate: 'key' });
    put('C', 'Version: SSH-2.0-OpenSSH_9.6', 'Version', { ssh: 'version', arg: 'C' }, 'The client does the same.', { gate: 'key' });
    put('C', 'Key exchange init', 'Kex init', { ssh: 'kexinit', arg: 'C' }, 'The client lists its algorithms, best first.', { gate: 'key' });
    put('R1', 'Key exchange init', 'Kex init', { ssh: 'kexinit', arg: 'S' }, 'R1 lists its own. For each kind, the first one of the client’s that R1 also has is used. If there is none, the connection ends here, with “no matching host key type found” or something like it. Old devices and new clients fail this way.', { gate: 'key' });
    put('C', 'Client’s public value', 'Client value', { ssh: 'share' }, 'The client sends its half of a Diffie-Hellman exchange.', { gate: 'key' });
    const k = o.key === 'changed' ? 'new' : 'old';
    mark('key', { known: 'passed', first: 'asks you', changed: 'refused' }[o.key], { known: 'same key as last time', first: 'never seen, compare it', changed: 'not the key on file' }[o.key]); gates.key.i = ev.length;
    put('R1', 'Host key and signature', 'Host key', { ssh: 'proof', arg: k }, `R1 sends its host key and signs the whole exchange with it. ${{ known: 'The client finds the same key for this address in its known_hosts file, so it says nothing and goes on.', first: 'The client has never seen this address, so it shows the fingerprint and asks. Compare it with one that you read on the console. If you just type yes, you trust whoever answered.', changed: 'The client has a different key on file for this address, so it stops. Either the device or its key was replaced, or something else is answering in its place. The client can’t know which.' }[o.key]}`, { gate: 'key', out: { known: 'wait', first: 'ask', changed: 'changed' }[o.key], ...(o.key === 'changed' ? { state: { [C]: 'no match' } } : {}) });
    if (o.key === 'changed') {
      put('C', 'FIN, ACK', 'FIN', { tcp: 'FIN' }, 'The client hangs up before it sends a name or a password. That protects you: a password typed into the wrong machine is gone. Find out why the key changed before you delete the old one.', { gate: 'key', state: { [C]: 'closed' }, out: 'changed' });
      return done('changed', 'key');
    }
    put('R1', 'New keys', 'New keys', { ssh: 'newkeys' }, `${o.key === 'first' ? 'You compared the fingerprint and typed yes. ' : ''}The last readable message from R1.`, { gate: 'key', out: 'wait', state: { R1: 'secured' } });
    put('C', 'New keys', 'New keys', { ssh: 'newkeys' }, 'And the last one from the client. From here on, both directions are encrypted.', { gate: 'key', state: { [C]: 'secured' } });
    mark('login', 'prompt', 'encrypted'); 
    put('C', 'Encrypted: the login', 'Encrypted', { ssh: 'secret' }, `${C} gets a password prompt, or logs in with a key. ${o.acl === 'none' && o.from === 'user' ? 'The session is private, but it is a user who is trying. Encryption doesn’t decide who may connect.' : 'What happens to the name and the password is the business of local accounts or an AAA server.'}`, { gate: 'login', out: 'prompt', state: { [C]: 'login' } });
    return done('prompt', 'login');
    function done(outcome, gate) { return { o, ev, gates, outcome, gate, c, names: [C, 'R1'] }; }
  }

  const api = { Bucket, CLASSES, NAME, MAP, SIZE, POLICY, END, APPLY, FLOOD, CHANGE, CAP, QUEUE, DEAD, LSUS, FLOW, TRANSIT, classOf, cpu, story, CLIENT, GATES, login };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Devsec = api;
})(typeof self !== 'undefined' ? self : this);
