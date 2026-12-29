/* Administrator logins: one login with two commands as a message exchange, and a method list evaluator. No drawing code. */
(function (root) {
  const USER = 'ana', PW = { ana: 'Otter-spring-42', rescue: 'Sealed-envelope-7', kim: 'Kettle-north-19' }, KEY = 'R1-and-T1-only', OLD = 'last-years-key';
  const IP = { R1: '10.0.99.1', T1: '10.0.99.10', T2: '10.0.99.11', A: '10.0.50.20' }, WAIT = 5;
  const SHOW = { text: 'show running-config', args: ['cmd=show', 'cmd-arg=running-config', 'cmd-arg=<cr>'] }, CONF = { text: 'configure terminal', args: ['cmd=configure', 'cmd-arg=terminal', 'cmd-arg=<cr>'] };

  /* ---- One login and two commands ----
     o.proto: tac (one TCP connection per session), one (single connection), radius. o.fault: deny, none, pw, key, down.
     Each event may carry msg, which the packet code turns into bytes. A TACACS+ session is one question: sess counts them, seq counts packets inside one. */
  function login({ proto = 'tac', fault = 'deny' }) {
    const ev = [], R = proto === 'radius', one = proto === 'one'; let sess = 0, seq = 0, level = null, records = 0;
    const seen = { who: 'not asked yet', shell: 'not asked yet', show: 'not asked yet', conf: 'not asked yet', log: '0 records' };
    const add = (from, to, label, short, note, x = {}) => ev.push({ from, to, label, short, note, ...x, seen: { ...seen, ...x.seen }, state: { Ana: '', R1: '', T1: '', ...(ev[ev.length - 1]?.state), ...x.state } }) && Object.assign(seen, x.seen);
    const talk = (kind, to, x) => { if (['start', 'ask', 'acct'].includes(kind)) { sess++; seq = 0; } seq++; return { kind, dir: to === 'T1' ? 'out' : 'in', sess, seq, conn: one ? 1 : sess, single: one && sess === 1 && seq < 3, user: USER, pw: PW.ana, port: 'tty2', rem: IP.A, server: 'T1', key: KEY, ...x }; };
    const T = (stage, kind, to, label, short, note, x = {}, m = {}) => add(to === 'T1' ? 'R1' : 'T1', to, label, short, note, { stage, msg: talk(kind, to, m), ...x });

    add('Ana', 'R1', 'SSH: name and password', 'SSH login', 'Ana logs in to R1 over SSH as ana. R1 has the name and the password now, but it doesn’t know this user. T1 does.');
    if (R) radius(); else tacacs();
    return { ev, proto, fault, R, one, sessions: sess };

    function tacacs() {
      if (fault === 'down') {
        const lost = (note) => add('R1', 'T1', 'TCP SYN, port 49', 'TCP SYN', note, { stage: 'authen', drop: true, seen: { who: 'no answer' }, msg: { kind: 'syn', dir: 'out', sess: 1, seq: 0, conn: 1, server: 'T1' } });
        lost('TACACS+ needs a TCP connection before it can ask anything. R1 sends a SYN to port 49 on T1, and nothing comes back.');
        lost(`R1 repeats the SYN. It can’t tell a dead server from a lost packet, so it has to wait out the timeout, ${WAIT} seconds by default.`);
        return giveUp('T1 never answered, so R1 tries the next method in its list, its own users. ana isn’t one of them, and the login fails. Only a local account gets in now.');
      }
      if (fault === 'key') {
        T('authen', 'start', 'T1', 'START ana', 'START', `R1 scrambles the START with its own copy of the key, “${OLD}”. T1 has “${KEY}”. The header is clear, so the packet arrives and looks normal.`, {}, { key: OLD, other: KEY });
        T('authen', 'error', 'R1', 'REPLY: ERROR', 'ERROR', 'T1 unscrambles the body with the wrong key and gets nonsense. The lengths in it don’t add up to the length in the header, so T1 reports an error. R1 can’t read that either.', { seen: { who: 'no usable answer' } }, { key: KEY, other: OLD });
        return giveUp('An unreadable answer counts as no answer, so R1 tries its own users next. ana isn’t one of them. To Ana this looks exactly like a dead server, although T1 answers pings.');
      }
      T('authen', 'start', 'T1', 'START ana', 'START', one ? 'R1 opens a TCP connection to port 49 and starts an authentication session. A flag in the header offers to keep this connection for later sessions.' : 'R1 opens a TCP connection to port 49 and starts an authentication session. The START has the user name, the line and Ana’s address, but no password.');
      T('authen', 'getpass', 'R1', 'REPLY: GETPASS', 'GETPASS', one ? 'T1 asks for the password and sets the same flag, so both sides agree to share the connection. The sequence number is 2: T1’s packets are always even.' : 'T1 asks for the password. It would ask even if it had never heard of ana, so the question gives nothing away. The sequence number is 2: T1’s packets are always even.');
      T('authen', 'continue', 'T1', 'CONTINUE: password', 'CONTINUE', 'The password travels here. The body is scrambled with a pad made from the shared key. That is obfuscation from the 1990s, not modern encryption, so keep this traffic on a management network.');
      if (fault === 'pw') {
        T('authen', 'fail', 'R1', 'REPLY: FAIL', 'FAIL', 'T1 compares the password and says no. That is a clear answer, so R1 stops here and doesn’t look at its own users.', { seen: { who: 'no' } });
        return add('R1', 'Ana', 'Access denied', 'Denied', 'Ana can try again. Each try is a new session with a new session ID, and T1 logs every failure, which is how you notice somebody guessing.');
      }
      T('authen', 'pass', 'R1', 'REPLY: PASS', 'PASS', 'The first question is answered: this is ana. The session is over. Nothing has been said yet about what ana may do.', { seen: { who: 'yes, this is ana' }, state: { Ana: 'known' } });
      T('author', 'ask', 'T1', 'May ana open a shell?', 'Shell?', `The second question is a new session${one ? ' on the same connection' : ' on a new connection'}: may ana open a shell, and at what level? The empty cmd argument means a shell and not a command.`, {}, { args: ['service=shell', 'cmd='], what: 'shell' });
      T('author', 'yes', 'R1', 'PASS_ADD priv-lvl=15', 'Level 15', 'T1 says yes and adds an argument: privilege level 15. Ana gets the R1# prompt without typing enable.', { seen: { shell: 'yes, level 15' }, state: { Ana: 'level 15' } }, { args: ['priv-lvl=15'] });
      T('acct', 'acct', 'T1', 'Start record: shell', 'Start', 'The third question is what ana did. R1 reports that a shell has started. A stop record follows at logout, so T1 knows how long the session lasted.', {}, { flag: 2, args: ['task_id=41', 'timezone=UTC', 'service=shell'], what: 'shell' });
      T('acct', 'ok', 'R1', 'REPLY: SUCCESS', 'SUCCESS', 'T1 has written the record. Accounting only reports. It never stops anybody.', { seen: { log: '1 record' } });
      command(SHOW, 'show', true, 42); command(CONF, 'conf', fault !== 'deny', 43);
    }
    function command(c, slot, may, task) {
      add('Ana', 'R1', c.text, c.text.split(' ')[0] === 'show' ? 'show run' : 'conf t', `Ana types ${c.text}. Level 15 would allow it on R1 alone. Per-command authorization asks T1 first.`);
      T('author', 'ask', 'T1', `May ana: ${c.text}?`, slot === 'show' ? 'show run?' : 'conf t?', 'R1 expands the command and sends each word as an argument, so T1 can permit one form of a command and refuse another. The command waits.', {}, { args: ['service=shell', ...c.args], what: c.text });
      if (!may) {
        T('author', 'no', 'R1', 'RESPONSE: FAIL', 'FAIL', `T1’s policy lets ana look but not touch. FAIL is an answer, so R1 refuses the command and asks nobody else.`, { seen: { [slot]: 'no' } });
        return add('R1', 'Ana', 'Command authorization failed', 'Refused', 'Ana stays logged in at level 15 and can’t configure anything. The command never ran, so there is no accounting record. Look for the attempt in T1’s authorization log.');
      }
      T('author', 'yes', 'R1', 'RESPONSE: PASS_ADD', 'PASS_ADD', `T1 allows it and adds nothing, so R1 runs ${c.text} as typed.`, { seen: { [slot]: 'yes' } }, { args: [] });
      T('acct', 'acct', 'T1', `Stop record: ${slot === 'show' ? 'show run' : 'conf t'}`, 'Stop', 'A command gets a stop record when it is done. It names the user, the line, Ana’s address and the full command.', {}, { flag: 4, args: [`task_id=${task}`, 'timezone=UTC', 'service=shell', 'priv-lvl=15', `cmd=${c.text} <cr>`], what: c.text });
      const n = +seen.log[0] + 1;
      T('acct', 'ok', 'R1', 'REPLY: SUCCESS', 'SUCCESS', n === 3 ? 'Three records, and none of them is on R1. An administrator who clears R1’s log can’t remove them.' : `${n} records so far. They are on T1, where a user of R1 can’t delete them.`, { seen: { log: `${n} records` } });
    }
    function giveUp(note) { add('R1', 'Ana', 'Access denied', 'Denied', note); }

    function radius() {
      const lost = fault === 'key' || fault === 'down', m = (kind, dir, x) => ({ kind, dir, radius: true, conn: 1, sess: kind.startsWith('racct') ? 2 : 1, user: USER, pw: PW.ana, port: 'tty2', rem: IP.A, server: 'T1', key: fault === 'key' ? OLD : KEY, ...x });
      const req = (note, x = {}) => add('R1', 'T1', 'Access-Request ana', 'Request', note, { stage: 'authen', drop: fault === 'down', msg: m('req', 'out'), seen: lost ? { who: 'no answer' } : {}, ...x });
      if (lost) {
        if (fault === 'down') { req('RADIUS runs on UDP, so R1 just sends the question. Nothing comes back.'); [1, 2, 3].forEach(i => req(`No answer in ${WAIT} seconds, so R1 repeats the request with the same identifier. This is retry ${i} of 3.`)); }
        else { req('R1 signs the request with an old key. It arrives, but T1’s check of the Message-Authenticator fails, and T1 drops it without a word.'); [1, 2, 3].forEach(i => req(`No answer in ${WAIT} seconds, so R1 sends the same request again. This is retry ${i} of 3. Only T1’s log shows the bad key.`)); }
        return giveUp(`After ${4 * WAIT} seconds R1 gives up on T1 and tries its own users. ana isn’t one of them. ${fault === 'key' ? 'With RADIUS, a wrong key and a dead server look the same from R1.' : 'TACACS+ would have noticed sooner, because its TCP connection never opens.'}`);
      }
      req('RADIUS puts everything into one question. The password is hidden, and the rest is readable: who is logging in, to what device and from where.');
      if (fault === 'pw') {
        add('T1', 'R1', 'Access-Reject', 'Reject', 'T1 says no. That is an answer, so R1 stops here and doesn’t look at its own users.', { stage: 'authen', msg: m('reject', 'in'), seen: { who: 'no' } });
        return add('R1', 'Ana', 'Access denied', 'Denied', 'Ana can try again, with a new request. The method list works the same way for RADIUS and TACACS+.');
      }
      add('T1', 'R1', 'Access-Accept priv-lvl=15', 'Accept, 15', 'The Accept answers both questions at once: this is ana, and ana gets level 15. RADIUS has no separate authorization exchange.', { stage: 'both', msg: m('accept', 'in'), seen: { who: 'yes, this is ana', shell: 'yes, level 15' }, state: { Ana: 'level 15' } });
      add('R1', 'T1', 'Accounting-Request: start', 'Acct start', 'R1 reports that the shell has started. RADIUS accounting uses its own port, 1813.', { stage: 'acct', msg: m('racct', 'out') });
      add('T1', 'R1', 'Accounting-Response', 'Acct reply', 'T1 confirms the record. The next RADIUS message about ana is the stop record at logout.', { stage: 'acct', msg: m('racctok', 'in'), seen: { log: '1 record' } });
      add('Ana', 'R1', SHOW.text, 'show run', 'Ana types show running-config. R1 looks only at the privilege level it was given, 15, and runs the command. T1 hears nothing.', { seen: { show: 'decided on R1: yes' } });
      add('Ana', 'R1', CONF.text, 'conf t', fault === 'deny' ? 'T1’s policy would say no to this one, but nobody asks T1. Level 15 is enough on R1, so Ana is in configuration mode.' : 'R1 runs this too, for the same reason. The only record on T1 is that ana logged in.', { seen: { conf: 'decided on R1: yes' } });
    }
  }

  /* ---- The method list ----
     who: ana (servers only), rescue (R1 only), kim (both, with different passwords, and they type the server’s).
     list: tacloc, loctac, tac. author: off, tacloc, tac. line: vty, con, own (console with its own list, local).
     servers: { T1, T2 }, each up, down or key. */
  const REMOTE = ['ana', 'kim'], LOCAL = ['rescue', 'kim'], LISTS = { tacloc: ['group', 'local'], loctac: ['local', 'group'], tac: ['group'] };
  const WORDS = { tacloc: 'group tacacs+ local', loctac: 'local group tacacs+', tac: 'group tacacs+' };
  function evaluate({ who = 'ana', list = 'tacloc', author = 'tacloc', line = 'vty', servers = { T1: 'up', T2: 'up' } }, brief) {
    const steps = [], notes = [], wire = [], con = line !== 'vty'; let t = 0, sess = 0, by = '';
    const say = text => notes.push({ t, text });
    const base = { user: who, pw: PW[who], port: con ? 'tty0' : 'tty2', rem: con ? 'async' : IP.A };
    say(con ? `${who} plugs in to the console port of R1 and types a name and a password.` : `${who} connects to R1 over SSH and sends a name and a password.`); t = 1;

    /* Walks one list. Returns pass, fail or, when nobody gave an answer, silence. */
    function walk(phase, methods) {
      const first = phase === 'who', flat = methods.flatMap(x => (x === 'group' ? ['T1', 'T2'] : ['Local'])); let out = null;
      flat.forEach((id, i) => {
        if (out) return steps.push({ phase, id, res: 'not asked' });
        const a = t, last = i === flat.length - 1, next = last ? '' : flat[i + 1] === 'Local' ? 'its own users' : flat[i + 1], s = { phase, id, a };
        steps.push(s);
        const onward = last ? 'The list ends here.' : `R1 goes on to ${next}.`;
        if (id === 'Local') {
          const has = LOCAL.includes(who), right = who === 'rescue' || !first;
          say(`R1 looks ${first ? `for ${who}` : `up ${who}’s privilege level`} among its own users.`); t += 1;
          s.res = !has ? 'unknown' : right ? 'yes' : 'no';
          if (has) out = s.res === 'yes' ? 'pass' : 'fail';
          s.b = t;
          say(!has ? `R1 has no local user ${who}. ${last ? 'The list ends here, so the answer is no.' : `This is the one case where a local miss isn’t a no, and ${onward}`}` : right ? (first ? `R1 knows ${who}, and the password is right. This method decided.` : `The local account says level 15. This method decided.`)
            : `R1 has its own kim, with another password. Kim typed the one from the servers, so this is a no${last ? '.' : `, and the list ends here. ${next} never hears about it.`}`);
          if (!has && last) out = 'fail';
        } else {
          const state = servers[id], n = ++sess, put = (kind, dir, d, x) => { wire.push({ ...base, key: KEY, server: id, kind, dir, conn: n, sess: n, seq: wire.filter(w => w.sess === n).length + 1, a: t, b: t + d, ...x }); t += d; };
          if (state === 'down') { say(`R1 asks ${id} and gets silence. It waits ${WAIT} seconds before it gives up.`); wire.push({ kind: 'syn', dir: 'out', server: id, conn: n, sess: n, seq: 0, a: t, b: t + 1.2, lost: true }); t += WAIT; s.res = 'no answer'; s.b = t; say(`${id} never answered. That is an error and not a no, so ${last ? 'R1 would try the next method, but there is none.' : onward}`); }
          else if (state === 'key') { say(`R1 asks ${id}, but the two keys differ.`); const ask = first ? { kind: 'start' } : { kind: 'ask', args: ['service=shell', 'cmd='], what: 'shell' }; put(ask.kind, 'out', 0.6, { ...ask, key: OLD, other: KEY }); put('error', 'in', 0.6, { other: OLD, type: first ? 1 : 2 }); s.res = 'unreadable'; s.b = t; say(`${id} answers, but R1 can’t read it. That counts as an error, just like silence. ${last ? 'There is no next method.' : onward}`); }
          else {
            const ok = REMOTE.includes(who);
            if (first) { say(`R1 asks ${id} whether this is ${who}.`); put('start', 'out', 0.5); put('getpass', 'in', 0.5); put('continue', 'out', 0.5); put(ok ? 'pass' : 'fail', 'in', 0.5); }
            else { say(`R1 asks ${id} whether ${who} may open a shell.`); put('ask', 'out', 0.6, { args: ['service=shell', 'cmd='], what: 'shell' }); put(ok ? 'yes' : 'no', 'in', 0.6, { args: ok ? ['priv-lvl=15'] : [] }); }
            s.res = ok ? 'yes' : 'no'; s.b = t; out = ok ? 'pass' : 'fail';
            say(ok ? (first ? `${id} says yes. The list ends with the first answer.` : `${id} says yes, at level 15.`) : `${id} says no, because it has no user ${who}. No is an answer, so the list ends here${last || flat.slice(i + 1).every(x => x !== 'Local') ? '.' : ', and R1 never looks at its own users.'}`);
          }
        }
        s.verdict = t; if (out) { s.decided = true; by = id; } t += 1;
      });
      return out || 'silence';
    }
    const names = line === 'own' ? ['local'] : LISTS[list], checks = !con && author !== 'off', in1 = walk('who', names);
    let end, level = 0;
    if (in1 === 'pass') {
      const in2 = checks ? walk('may', LISTS[author]) : 'skipped';
      if (in2 === 'pass') { level = 15; end = `${who} is in, at level 15.`; }
      else if (in2 === 'skipped') { level = 1; end = con ? `${who} is in, at level 1. By default IOS doesn’t apply exec authorization to the console, so level 15 needs enable and the enable secret.` : `${who} is in, but only at level 1. Without exec authorization, R1 never asks for a privilege level, so level 15 needs enable.`; }
      else end = in2 === 'silence' ? `The password was right, and ${who} is still locked out. Nobody answered the authorization question, and this list has no local method.` : `The password was right, and ${who} is still refused. ${by} answered the authorization question with no.`;
    } else end = `${who} is refused${in1 === 'silence' ? ', because nobody answered and the list has no other method' : by === 'Local' ? '' : ` because ${by} said no`}.${by !== 'Local' ? '' : who === 'kim' ? ' The password for the servers doesn’t match the kim on R1.' : line === 'own' ? ` This list asks only R1, and R1 has no user ${who}.` : ` The servers gave no answer, and R1 has no user ${who}.`}`;
    const still = brief ? [] : open({ list, author, line, servers });
    if (!level && !brief) end += still.length ? ` ${still.join(' and ')} could still log in here.` : ' Nobody can log in on this line now: this is a lockout.';
    say(end);
    const done = t, seg = steps.filter(s => s.a !== undefined);
    return { steps, notes, wire, done, end: t + 1.5, level, ok: level > 0, by, con, checks, names, still, note: x => [...notes].reverse().find(n => n.t <= x + 1e-6).text, at: x => [...seg].reverse().find(s => s.a <= x + 1e-6) || null };
  }
  /* Which of the three users would get in with these settings? If none, that is a lockout. */
  const open = o => ['ana', 'kim', 'rescue'].filter(who => evaluate({ ...o, who }, true).ok);

  const api = { USER, PW, KEY, OLD, IP, WAIT, WORDS, login, evaluate, open };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Aaa = api;
})(typeof self !== 'undefined' ? self : this);
