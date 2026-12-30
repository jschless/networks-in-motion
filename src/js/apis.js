/* Three models of one management call. No drawing code.
   rest: a RESTCONF request against a small ietf-interfaces datastore, and the check that decides the status code.
   commit: a NETCONF session that shuts a port, with locks, a candidate and a confirmed commit.
   stream: what a collector knows from polling, sampling and on-change updates. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const clone = x => JSON.parse(JSON.stringify(x));

  /* ---- RESTCONF ---- */
  const TARGET = { port: { name: 'GigabitEthernet0/0/1', type: 'ethernetCsmacd', text: 'To branch 12' }, loop: { name: 'Loopback7', type: 'softwareLoopback', text: 'Test address' } };
  const LIST = '/restconf/data/ietf-interfaces:interfaces', START = { [TARGET.port.name]: { name: TARGET.port.name, description: 'To the branch', type: 'ethernetCsmacd', enabled: true, ip: '10.0.1.1', mask: '255.255.255.0' } };
  const CHECKS = ['Login', 'Type', 'URL', 'Body', 'Rights', 'Data'];
  const REASON = { 200: 'OK', 201: 'Created', 204: 'No Content', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 415: 'Unsupported Media Type' };
  const WHY = {
    Login: '401. The name or the password is wrong. Nothing else was looked at.', Type: '415. The Content-Type header names a format that R1 doesn’t take. It wants application/yang-data+json or +xml.',
    URL: '404. The path doesn’t follow the model: a misspelled name, a module that isn’t there, or a slash that wasn’t encoded.', Body: '400. The body doesn’t follow the model: an unknown leaf, a value out of range, or broken JSON.',
    Rights: '403. R1 knows who you are, and you may not do this.', Data: '404 if the entry has to exist and doesn’t. 409 if it must not exist and does.',
  };
  const hasBody = m => m === 'POST' || m === 'PUT' || m === 'PATCH';
  const encode = s => encodeURIComponent(s);
  /* What the client sends. The same body for all three methods that have one, so that only the method differs. */
  function request(o) {
    const t = TARGET[o.target], raw = o.fault === 'slash', url = o.method === 'POST' ? LIST : `${LIST}/interface=${raw ? t.name : encode(t.name)}`;
    return { method: o.method, url, body: hasBody(o.method) ? { name: t.name, [o.fault === 'typo' ? 'descripton' : 'description']: t.text, type: t.type } : null, ctype: o.fault === 'ctype' ? 'application/json' : `application/yang-data+${o.fmt || 'json'}`, password: o.fault === 'pass' ? 'Rest-4-me' : 'Rest-4me', user: o.fault === 'reader' ? 'reader' : 'ops' };
  }
  /* The checks, in order. Returns the first that refuses, or the new data. */
  function answer(o, before) {
    const t = TARGET[o.target], m = o.method, body = hasBody(m), there = !!before[t.name], no = (at, code, tag, text) => ({ at, code, tag, text, after: before });
    if (o.fault === 'pass') return no('Login', 401, 'access-denied', 'access denied');
    if (o.fault === 'ctype' && body) return no('Type', 415);
    if (o.fault === 'slash' && m !== 'POST' && t.name.includes('/')) return no('URL', 404, 'invalid-value', 'uri keypath not found');
    if (o.fault === 'typo' && body) return no('Body', 400, 'unknown-element', 'unknown element: descripton');
    if (o.fault === 'reader' && m !== 'GET') return no('Rights', 403, 'access-denied', 'access denied');
    if (m === 'POST' && there) return no('Data', 409, 'data-exists', 'object already exists');
    if (m !== 'POST' && m !== 'PUT' && !there) return no('Data', 404, 'invalid-value', 'uri keypath not found');
    const after = clone(before), sent = { name: t.name, description: t.text, type: t.type };
    if (m === 'DELETE') delete after[t.name]; else if (m === 'PATCH') Object.assign(after[t.name], sent); else if (m !== 'GET') after[t.name] = { ...sent, enabled: true };
    return { at: null, code: m === 'GET' ? 200 : m === 'POST' || (m === 'PUT' && !there) ? 201 : 204, after };
  }
  function rest(o) {
    const t = TARGET[o.target], before = clone(START), first = answer(o, before), again = answer(o, first.after), r = { ...first, o, t, req: request(o), before: before[t.name], after: first.after[t.name], again: again.code };
    const m = o.method, there = !!r.before, gone = r.before?.ip && r.after && !r.after.ip, short = o.target === 'port' ? 'GigabitEthernet0/0/1' : 'Loopback7', still = o.fault !== 'none' && !r.at;
    const idle = { ctype: 'The wrong Content-Type does no harm here, because a GET or DELETE has no body.', typo: 'The misspelled leaf does no harm here, because a GET or DELETE has no body.', slash: m === 'POST' ? 'The slash does no harm here: POST names only the list in the URL, and the name is in the body.' : 'Loopback7 has no slash in its name, so there is nothing to encode.', reader: 'This user may read, and a GET only reads.' }[o.fault];
    const asks = { GET: `M asks for ${short}.`, POST: `M asks R1 to create ${short}. The URL names the list, and the body names the new entry.`, PUT: `M sends the whole entry ${short} and says: make it look like this.`, PATCH: `M sends a part of ${short} and says: merge this into what you have.`, DELETE: `M asks R1 to delete ${short}.` }[m];
    const deed = { GET: `R1 returns the configuration of ${short} and changes nothing. The counters and the real state are in another branch, interfaces-state.`,
      POST: 'R1 created the entry and gives its address in the Location header.', PUT: there ? 'R1 replaced the entry. That worked, so the code is a good one, whatever is missing now.' : 'The entry didn’t exist, so PUT created it.', PATCH: 'R1 changed the leaves in the body and kept all the others.', DELETE: o.target === 'port' ? 'R1 removed the entry from the configuration. The hardware is still there, so the port goes on with default settings, without an address.' : 'R1 removed the entry.' }[m];
    const refuse = { Login: 'R1 stops at the login. It hasn’t looked at the URL yet, so the URL may be wrong as well.', Type: 'R1 doesn’t take this kind of body. The content is fine, and only the header is wrong.', URL: 'R1 splits the URL at every slash and looks for an interface called GigabitEthernet0 with something called 0 inside it. The slashes in the name have to be written as %2F.', Body: 'The model has no leaf called descripton. R1 refuses the whole request, so nothing is half done.', Rights: 'The password was right. This user has a rule that allows reading only.',
      Data: m === 'POST' ? 'POST only creates, and this entry exists.' : m === 'PATCH' ? 'PATCH changes something that exists. It never creates the target.' : 'There is no such entry.' }[r.at];
    const twice = r.again === r.code ? `Sending it again gives ${r.again} again and changes nothing more.` : `Sending it again gives ${r.again} ${REASON[r.again]}, because the first request already did the work.`;
    const end = r.at ? (o.fault === 'none' ? { POST: 'Nothing changed. Use PATCH to change an entry, or PUT to replace it.', PATCH: 'Nothing changed. Use PUT or POST to create it first.', GET: 'A 404 can also mean that the URL is misspelled. Read the list without a key, and compare the names.', DELETE: 'For a script that wants the entry gone, this 404 is good news.' }[m] : 'Nothing changed on R1, and it won’t until the request does. Repeating it as it is gives the same code.')
      : gone ? `The body had no address, so ${short} has none now. The site behind it is cut off, and the code said success. PATCH would have kept the address.` : `${m === 'GET' ? '' : 'The change is in the running configuration, and in the startup configuration only after you save it. '}${twice}`;
    r.ev = [
      { id: 'tls', note: 'M opens a TCP connection to port 443, and both sides set up TLS. From here on, somebody on the path sees only sizes and times.' },
      { id: 'ask', note: `${asks} Every request carries the name and password again, because HTTP keeps no session.` },
      { id: 'check', note: `R1 runs its checks in turn. ${r.at ? refuse : `All six pass.${still ? ' ' + idle : ''}`}` },
      { id: 'reply', note: `${r.code} ${REASON[r.code]}. ${r.at ? `The code already tells you which check it was: ${{ Login: 'who you are', Type: 'the format', URL: 'the path', Body: 'the content', Rights: 'what you may do', Data: 'the state of the data' }[r.at]}.` : deed}` },
      { id: 'end', note: end },
    ];
    return r;
  }

  /* ---- NETCONF ---- */
  const PORTS = ['GigabitEthernet0/0/0', 'GigabitEthernet0/0/1', 'GigabitEthernet0/0/2'], WAIT = 120, SID = { M: 21, Bob: 22 };
  /* o = { target: 'cand' | 'run', lock: 'on' | 'off', commit: 'plain' | 'conf', fault: 'none' | 'uplink' | 'missing' | 'bob' | 'crash' } */
  function commit(o) {
    const C = o.target === 'cand', L = o.lock === 'on', conf = C && o.commit === 'conf', f = o.fault, store = C ? 'candidate' : 'running', the = C ? 'the candidate' : 'the running configuration', wrong = f === 'uplink' ? PORTS[0] : f === 'missing' ? 'GigabitEthernet0/0/11' : PORTS[1];
    const st = { run: Object.fromEntries(PORTS.map(p => [p, 'on'])), cand: null, lock: null, M: 'closed', Bob: 'closed', reach: true, trial: false }, ev = []; st.cand = clone(st.run);
    let id = 100, bobId = 200;
    const put = (e, change = {}) => { Object.assign(st, change); ev.push({ ...e, st: clone(st) }); };
    const ask = (label, pkt, note, extra = {}) => put({ from: 'M', to: 'R1', label, pkt: { ...pkt, id: ++id }, note, ...extra }), ok = (note, change = {}, label = 'ok', pkt = { kind: 'ok' }) => put({ from: 'R1', to: 'M', label, pkt: { ...pkt, id }, note }, change);
    const end = note => { const last = ev[ev.length - 1]; ev.push({ note, st: clone(st), end: true, was: last.st }); };
    const done = () => {
      const l = st.lock === 'M'; ask(l ? 'unlock, close' : 'close-session', { kind: 'close', store, unlock: l }, l ? 'M gives the lock back and closes the session. If it forgot, the end of the session would release the lock too.' : 'M closes the session.'); if (l) id++;
      ok('R1 confirms, and the session is over.', { lock: st.lock === 'M' ? null : st.lock, M: 'closed' }, 'ok', { kind: 'ok', two: l });
    };
    put({ from: 'M', to: 'R1', label: 'hello', pkt: { kind: 'hello' }, note: 'M is logged in over SSH on port 830. Both sides start with a hello that lists what they can do.' }, { M: 'open' });
    put({ from: 'R1', to: 'M', label: 'hello', pkt: { kind: 'hello', server: true }, note: 'R1’s hello gives the session ID 21 and its capabilities. A client that needs a candidate or a confirmed commit must find it in this list.' });
    if (f === 'bob') {
      put({ from: 'Bob', to: 'R1', label: L ? 'lock, edit' : 'edit-config', pkt: { kind: 'edit', bob: true, store, port: PORTS[2], id: (bobId += L ? 2 : 1), lock: L }, note: `Bob is at work too, in session 22. He shuts GigabitEthernet0/0/2${C ? ' in the candidate and hasn’t committed. His change isn’t finished: the server behind that port has to move first' : ', and in running that counts at once'}.` },
        { Bob: 'open', lock: L ? 'Bob' : null, ...(C ? { cand: { ...st.cand, [PORTS[2]]: 'off' } } : { run: { ...st.run, [PORTS[2]]: 'off' }, cand: { ...st.cand, [PORTS[2]]: 'off' } }) });
    }
    if (L) {
      ask(`lock ${C ? 'candidate' : 'running'}`, { kind: 'lock', store }, `M asks for the lock on ${the}, so that nobody else can change it in the meantime.`);
      if (f === 'bob') { put({ from: 'R1', to: 'M', label: 'lock-denied', pkt: { kind: 'error', tag: 'lock-denied', id, holder: SID.Bob }, note: 'R1 refuses and says who has the lock: session 22. M can wait and try again, or somebody can call Bob.' });
        done(); end('M changed nothing. That is the best result here: the two changes didn’t mix, and M knows why it has to wait.'); return { o, ev, wrong, ok: false, safe: true }; }
      ok('M has the lock. Every other session is refused until M releases it or its session ends.', { lock: 'M' });
    }
    const typed = f === 'uplink' ? ' But somebody typed 0/0/0 instead of 0/0/1, and that is the uplink that M’s own session uses.' : f === 'missing' ? ' But somebody typed 0/0/11, a port that R1 doesn’t have.' : '';
    ask('edit-config', { kind: 'edit', store, port: wrong }, `M sends the change for ${the}: shut an unused port, GigabitEthernet0/0/1.${typed}`);
    if (!C) {
      if (f === 'missing') { put({ from: 'R1', to: 'M', label: 'rpc-error', pkt: { kind: 'error', tag: 'operation-failed', id, port: wrong }, note: 'Running must be valid at every moment, so R1 refuses at once. The new entry has no type, and the model demands one.' }); done(); end('Nothing changed. A wrong name was caught, because the port doesn’t exist. A wrong name that does exist would have gone through.'); return { o, ev, wrong, ok: false, safe: true }; }
      if (f === 'uplink') { put({ from: 'R1', to: 'M', label: 'ok', drop: true, pkt: { kind: 'ok', id }, note: 'R1 obeys within the same second. Its ok has no way back, because the uplink is off.' }, { run: { ...st.run, [wrong]: 'off' }, cand: { ...st.cand, [wrong]: 'off' }, reach: false, M: 'frozen' });
        end('R1 does what it was told and is cut off. No timer is running, so nothing will undo this. Somebody has to get to the console.'); return { o, ev, wrong, ok: false, safe: false }; }
      const live = { run: { ...st.run, [wrong]: 'off' }, cand: { ...st.cand, [wrong]: 'off' } };
      if (f === 'crash') { put({ from: 'R1', to: 'M', label: 'ok', drop: true, pkt: { kind: 'ok', id }, note: 'The script dies while it waits for the answer. The change is live all the same, because running takes effect at once.' }, { ...live, M: 'closed', lock: null });
        end('This change was one message, so it is complete. A change in three messages could have stopped after the first, and R1 would run with a third of it.'); return { o, ev, wrong, ok: true, safe: true }; }
      ok(`R1 has shut the port. In running, each edit takes effect as it arrives.${f === 'bob' ? ' Bob’s edit did the same a moment ago.' : ''}`, live); done();
      end(f === 'bob' ? 'Both changes are live, each on its own. If both had written the same leaf, the later one would have won, and nobody would have been told.' : 'The port is off. It worked, but there was no moment to look at the whole change before it counted, and no way back except another change.'); return { o, ev, wrong, ok: f !== 'bob', safe: true };
    }
    ok(f === 'missing' ? 'R1 accepts the edit. A candidate may be incomplete while you work on it, so nothing has been checked as a whole.' : 'The edit is in the candidate, a draft. The port still runs, and nothing on the network has changed.', { cand: { ...st.cand, [wrong]: 'off' } });
    if (f === 'crash' && !conf) {
      put({ note: L ? 'The script dies before the commit. Its session ends, so R1 releases the lock and throws the uncommitted edit away. The standard demands that.' : 'The script dies before the commit. Nobody had a lock, so R1 throws nothing away. M’s edit stays in the candidate, and nobody is told.', from: null }, { M: 'closed', lock: null, ...(L ? { cand: clone(st.run) } : {}) });
      put({ from: 'Bob', to: 'R1', label: 'commit', pkt: { kind: 'commit', bob: true, id: ++bobId }, note: `An hour later, Bob commits a small change of his own, which isn’t drawn. ${L ? 'The candidate holds nothing from M.' : 'His commit takes the whole candidate, and M’s leftover edit goes along.'}` }, { Bob: 'open', run: clone(st.cand) });
      end(L ? 'The port is still on, as if the script had never run. It can simply run again.' : 'The port goes off an hour after the script died, in Bob’s name. The lock would have prevented it.'); return { o, ev, wrong, ok: false, safe: L };
    }
    ask('validate', { kind: 'validate', store }, 'M asks R1 to check the whole candidate against the rules of the model, without using it.');
    if (f === 'missing') { put({ from: 'R1', to: 'M', label: 'rpc-error', pkt: { kind: 'error', tag: 'operation-failed', id, port: wrong }, note: 'The check fails. The edit created a new interface called 0/0/11 in the draft, and an interface without a type isn’t allowed.' });
      ask('discard-changes', { kind: 'discard' }, 'M clears the draft, so that the next person doesn’t commit it by accident.'); ok('The candidate is a copy of running again.', { cand: clone(st.run) }); done(); end('Running never changed. The mistake cost a few messages and no outage.'); return { o, ev, wrong, ok: false, safe: true }; }
    ok(f === 'uplink' ? 'The check passes. Shutting the uplink is valid. The model knows the rules of the configuration, and it doesn’t know your network.' : 'The check passes. It proves that the result is valid, not that it is what you want.');
    const plus = { run: clone(st.cand), trial: conf }, both = f === 'bob' ? ' Bob’s unfinished change was in the same draft, so it is live too.' : '';
    ask(conf ? 'commit, confirmed' : 'commit', { kind: 'commit', conf }, conf ? `M commits on trial. If R1 hears no second commit within ${WAIT} seconds, it takes the change back.` : 'M commits. R1 turns the whole candidate into the running configuration, all of it or nothing.');
    if (f === 'uplink') {
      put({ from: 'R1', to: 'M', label: 'ok', drop: true, pkt: { kind: 'ok', id }, note: `The uplink goes off, and M’s session with it. R1’s ok gets nowhere.${conf ? ` The timer of ${WAIT} seconds is running.` : ''}` }, { ...plus, reach: false, M: 'frozen' });
      if (!conf) { end('R1 is cut off, and it is content: it did what it was told. Somebody has to get to the console.'); return { o, ev, wrong, ok: false, safe: false }; }
      put({ from: null, wait: WAIT, note: `${WAIT} seconds pass without a second commit, so R1 restores the old configuration by itself. The uplink comes back.` }, { run: Object.fromEntries(PORTS.map(p => [p, 'on'])), cand: Object.fromEntries(PORTS.map(p => [p, 'on'])), trial: false, reach: true, M: 'closed', lock: null });
      end(`Two minutes of outage instead of a drive to the site. The timer needs no contact with M, and that is the whole point.`); return { o, ev, wrong, ok: false, safe: true };
    }
    ok(`The port is off${conf ? ', on trial' : ''}.${both}`, plus);
    if (conf) {
      if (f === 'crash') { put({ from: null, note: 'The script dies before it confirms. The session that asked for the trial is gone, so R1 doesn’t even wait for the timer. It restores the old configuration now.' }, { run: Object.fromEntries(PORTS.map(p => [p, 'on'])), cand: Object.fromEntries(PORTS.map(p => [p, 'on'])), trial: false, M: 'closed', lock: null });
        end('The port is on again, and nothing is left behind. To survive the end of its session, a trial needs the persist parameter.'); return { o, ev, wrong, ok: false, safe: true }; }
      ask('commit', { kind: 'commit' }, 'M still reaches R1 and finds what it expected, so it sends a plain commit. This one confirms the first.'); ok('The timer is off, and the change stays.', { trial: false });
    }
    done(); end(f === 'bob' ? 'M reports success, and the server behind GigabitEthernet0/0/2 is offline. A commit takes the whole candidate, not only your part. A lock would have shown the conflict first.' : `The port is off.${conf ? ' If the change had cut M off, R1 would have taken it back.' : ' The change took effect in one step, but nothing would have undone a mistake.'}`);
    return { o, ev, wrong, ok: f !== 'bob', safe: f !== 'bob' };
  }

  /* ---- Polling and streaming. Seconds. ---- */
  const END = 125, POLL = 60, SAMPLE = 10, BEAT = 30, GRACE = 5, RETRY = 3, BASE = 100, PEAK = 1000, FLAP = [34, 37], BURST = [44, 50], DEAD = 40, OFF = [30, 50], CUT = 36, HOWS = ['poll', 'sample', 'change', 'beat'];
  const NAME = { poll: 'Poll, 60 s', sample: 'Sample, 10 s', change: 'On change', beat: 'With heartbeat' };
  /* o = { how, who: 'in' | 'out', fw: 'open' | 'in', what: 'flap' | 'burst' | 'dead' | 'restart' } */
  function stream(o) {
    const { how, what } = o, poll = how === 'poll', dialin = !poll && o.who === 'in', blocked = o.fw === 'in' && (poll || dialin), ev = [], put = e => ev.push(e);
    const down = t => (what === 'flap' && t >= FLAP[0] && t < FLAP[1]) || (what === 'restart' && t >= CUT), alive = t => what !== 'dead' || t < DEAD, up = t => (down(t) ? 'down' : 'up'), listening = t => what !== 'restart' || t < OFF[0] || t >= OFF[1];
    const extra = (a, b, x, y) => Math.max(0, Math.min(b, y) - Math.max(a, x)), megabits = t => BASE * t + (what === 'burst' ? (PEAK - BASE) * extra(0, t, ...BURST) : 0) - (what === 'restart' ? BASE * Math.max(0, t - CUT) : what === 'flap' ? BASE * extra(0, t, ...FLAP) : 0), octets = t => 5e11 + Math.round((megabits(t) * 1e6) / 8);
    const known = [], rates = [], know = (t, x) => { const l = known[known.length - 1]; if (l) l.b = t; if (l && l.x === x) l.b = END; else known.push({ a: t, b: END, x }); }; known.push({ a: 0, b: END, x: 'unknown' });
    let last = null, found = null, count = 0; const see = (t, state, counter) => { know(t, state); if (counter) { if (last !== null) rates.push({ a: last, b: t, v: Math.round((megabits(t) - megabits(last)) / (t - last)) }); last = t; } };
    const first = { flap: FLAP[0], burst: BURST[0], dead: DEAD, restart: CUT }[what], hit = (t, by) => { if (found === null) found = { t, by }; };
    const since = what === 'flap' || what === 'restart' ? first : null;
    if (blocked) {
      [1, 4, 10].slice(0, poll ? 2 : 3).forEach((t, i) => put({ t: poll ? 2 + i * POLL : t, from: 'M', to: 'R1', kind: poll ? 'get' : 'syn', stop: true, label: poll ? 'GET' : 'connect', n: i, note: i ? null : poll ? 'M asks R1 with SNMP, and the firewall lets nothing in from M’s side. M can’t tell a firewall from a dead router.' : 'M wants to connect to R1, and the firewall allows no connection in this direction. TCP tries again a few times and gives up.' }));
      put({ t: first, kind: 'fact', note: `${{ flap: 'The link fails for three seconds.', burst: 'A burst fills the link.', dead: 'R1 loses power.', restart: 'M has restarted, and the link has failed.' }[what]} M has never heard from R1 and learns nothing. ${poll ? 'Stream instead, and let R1 open the connection.' : 'Let R1 open the connection, or change the rule.'}` });
      return { o, ev: ev.sort((a, b) => a.t - b.t), known, rates, found: null, count: 0, down, alive, listening, octets, blocked };
    }
    const reads = poll ? 'the status and a counter' : how === 'sample' ? 'the status and a counter every 10 seconds' : 'the status, and an update only when it changes';
    const update = (t, note, label) => { count++; const counter = how === 'sample'; put({ t, from: 'R1', to: 'M', kind: 'upd', label: label || (counter ? 'sample' : up(t)), state: up(t), counter, octets: octets(t), note: typeof note === 'function' ? null : note || null }); see(t, up(t), counter); if (typeof note === 'function') ev[ev.length - 1].note = note(); if (since !== null && t >= first && up(t) === 'down') hit(t, 'update'); };
    if (poll) for (let k = 0; 2 + k * POLL < END; k++) {
      const t = 2 + k * POLL; if (!alive(t)) { for (let i = 0; i < RETRY; i++) { count++; put({ t: t + i * GRACE, from: 'M', to: 'R1', kind: 'get', label: 'GET', stop: 'dead', n: i, note: i || known[known.length - 1].x === 'no answer' ? null : 'M asks as planned, and nothing comes back. It repeats the request twice before it believes that.' }); } if (known[known.length - 1].x !== 'no answer') { know(t + RETRY * GRACE, 'no answer'); hit(t + RETRY * GRACE, 'silence'); put({ t: t + RETRY * GRACE, kind: 'fact', note: `After three tries, M reports R1 as down. That is ${t + RETRY * GRACE - DEAD} seconds after the power failed.` }); } continue; }
      count += 2; put({ t, from: 'M', to: 'R1', kind: 'get', label: 'GET', n: k, note: k ? null : `M asks R1 with SNMP for ${reads}. The next question comes in 60 seconds.` });
      put({ t: t + 1, from: 'R1', to: 'M', kind: 'resp', label: 'answer', state: up(t + 1), oper: down(t + 1) ? 2 : 1, octets: octets(t + 1), note: !k ? 'R1 answers with the values of this second. What happens until the next question stays unknown.' : k > 1 ? null : what === 'flap' ? 'The next poll finds the link up, as before. M has no idea that anything happened.' : what === 'burst' ? null : 'The next poll reads down. That is the first time M hears of it.' });
      see(t + 1, up(t + 1), true); if (what === 'restart' && up(t + 1) === 'down') hit(t + 1, 'update');
      if (k === 1 && what === 'burst') ev[ev.length - 1].note = `M divides the difference by 60 seconds and gets ${rates[rates.length - 1].v} Mb/s. The link was full for six seconds, and the graph shows a quiet day.`;
    } else {
      const again = what === 'restart', back = o.who === 'in' ? OFF[1] + 2 : OFF[1] + 6, spans = again ? [[3, OFF[0]], [back, END]] : [[3, what === 'dead' ? DEAD : END]], beat = { sample: SAMPLE, beat: BEAT }[how], sends = [];
      const open = (t, n) => {
        if (o.who === 'in') { put({ t: t - 2, from: 'M', to: 'R1', kind: 'syn', label: 'connect', n, note: n ? 'M is back and connects to R1 again.' : 'Dial-in: M opens a connection to R1. TCP and TLS come first, then gRPC.' }); count++;
          put({ t: t - 1, from: 'M', to: 'R1', kind: 'sub', label: 'subscribe', n, note: n ? 'M has to subscribe again. R1 forgot the old subscription when the connection ended.' : `M subscribes once, to ${reads}.` }); count++; put({ t: t + 0.6, from: 'R1', to: 'M', kind: 'sync', label: 'sync', n, note: null }); }
        else put({ t: t - 1, from: 'R1', to: 'M', kind: 'syn', label: 'connect', n, note: n ? 'R1 tries again and gets through. The subscription is in its configuration, so nobody has to subscribe.' : 'Dial-out: R1 opens the connection to M. What to send is in R1’s own configuration.' });
        sends.push({ t, note: n ? 'The new stream starts with the current values, so M learns that the link is down. It doesn’t learn when that happened.' : how === 'sample' ? 'The first sample. From now on, R1 sends without being asked.' : 'The stream starts with the current value. After that, silence means that nothing changed, or so M believes.' });
      };
      spans.forEach(([a, b], n) => { open(a, n); if (beat) for (let t = a + beat; t < b; t += beat) sends.push({ t, label: how === 'beat' ? 'beat' : null }); });
      const S = how === 'sample', fact = (t, note) => put({ t, kind: 'fact', note });
      if (what === 'flap') { const say = S ? ['The link fails, right after a sample. The next one is nine seconds away.', 'The link is back after three seconds. No sample fell into the gap.'] : ['The link fails, and R1 reports it in the same second.', 'The link is back, and R1 reports that too. M has the exact length of the outage.']; FLAP.forEach((t, i) => (S ? fact(t, say[i]) : sends.push({ t, note: say[i] })));
        if (S) sends.find(x => x.t === 43).note = () => `This sample says up, like the one before, and ${rates[rates.length - 1].v} Mb/s instead of ${BASE}. Sampling is for numbers. For a state, subscribe on change.`; }
      if (what === 'burst') { fact(BURST[0], `A burst fills the 1 Gb/s link for six seconds.${S ? '' : ' The status is still up, so R1 has nothing to report.'}`);
        if (S) sends.find(x => x.t === 53).note = () => `This sample says ${rates[rates.length - 1].v} Mb/s, the average of ten seconds. A shorter interval would show a higher peak.`; else fact(70, 'The burst is over, and M never knew. A counter changes all the time, so on change is the wrong tool for it. Sample it.'); }
      if (again) { fact(OFF[0], 'M restarts for an update, and the connection ends.'); sends.push({ t: OFF[0], off: true }); fact(CUT, 'The link fails while M is away. R1 doesn’t keep the message for later.'); if (o.who === 'out') put({ t: 41, from: 'R1', to: 'M', kind: 'syn', label: 'connect', stop: 'off', n: 2, note: 'R1 tries to connect again, and M isn’t there yet.' }); }
      if (what === 'dead') { fact(DEAD, `R1 loses power. It can’t send a goodbye.${beat ? '' : ' For M, the silence of a dead router is the same as the silence of a healthy one.'}`);
        if (!beat) fact(100, 'A minute later, M still shows the link as up. Ask for a heartbeat, or turn on gRPC keepalives, so that silence means something.'); else { const due = 3 + Math.ceil((DEAD - 3) / beat) * beat; sends.push({ t: due + GRACE, late: due }); } }
      for (const x of sends.sort((a, b) => a.t - b.t)) { if (x.off) { know(x.t, 'off'); last = null; } else if (x.late) { know(x.t, 'no answer'); hit(x.t, 'silence'); fact(x.t, `The ${S ? 'sample' : 'heartbeat'} of second ${x.late} is ${GRACE} seconds late, so M raises an alarm. That is ${x.t - DEAD} seconds after the power failed.`); } else update(x.t, x.note, x.label); }
    }
    if (poll) { const f = { flap: ['The link fails. The next question is 28 seconds away.', 'The link is back after three seconds, and M is still waiting for its next turn.'], burst: ['A burst fills the 1 Gb/s link for six seconds.'], dead: ['R1 loses power. M will find out when it asks again.'], restart: ['The link fails while M is restarting.'] }[what]; put({ t: first, kind: 'fact', note: f[0] }); if (f[1]) put({ t: FLAP[1], kind: 'fact', note: f[1] }); if (what === 'restart') { put({ t: OFF[0], kind: 'fact', note: 'M restarts for an update. With SNMP there is no connection to lose.' }); const k = known; k.length = 0; k.push({ a: 0, b: 3, x: 'unknown' }, { a: 3, b: OFF[0], x: 'up' }, { a: OFF[0], b: 63, x: 'off' }, { a: 63, b: END, x: 'down' }); } }
    if (what === 'burst' && (poll || how === 'sample')) { const top = Math.max(...rates.map(r => r.v)); found = { t: rates.find(r => r.v === top).b, by: 'rate', v: top }; }
    return { o, ev: ev.sort((a, b) => a.t - b.t), known, rates, found, count, down, alive, listening, octets, blocked };
  }
  /* One line of the comparison: when and what M learned. */
  function verdict(m) {
    const { what } = m.o, since = { flap: FLAP[0], dead: DEAD, restart: CUT }[what];
    if (m.blocked) return 'no contact'; if (!m.found) return what === 'flap' && m.o.how === 'sample' ? `never, but ${Math.min(...m.rates.map(r => r.v))} Mb/s` : 'never';
    return m.found.by === 'rate' ? `${m.found.v} Mb/s of ${PEAK}` : m.found.t === since ? 'at once' : `after ${m.found.t - since} s`;
  }
  const api = { TARGET, LIST, START, CHECKS, REASON, WHY, request, answer, rest, hasBody, PORTS, WAIT, SID, commit, END, POLL, SAMPLE, BEAT, FLAP, BURST, DEAD, OFF, CUT, BASE, PEAK, HOWS, NAME, stream, verdict };
  if (node) module.exports = api; else root.Apis = api;
})(typeof self !== 'undefined' ? self : this);
