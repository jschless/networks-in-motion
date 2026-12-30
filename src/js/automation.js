/* Automation: one change run three times (idem), a rollout over twelve routers (fleet), and an EEM applet (eem). No drawing code. */
(function (root) {
  const list = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  const WORDS = 'no one two three four five six seven eight nine ten eleven twelve'.split(' '), word = n => WORDS[n], Word = n => word(n)[0].toUpperCase() + word(n).slice(1);
  const many = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;

  /* ---- One change, run again and again ---- */
  const LIST = 'MGMT-SRC', permit = net => `permit tcp ${net} 0.0.0.255 any eq 22`, DENY = 'deny ip any any log';
  const TASKS = {
    ntp: { name: 'NTP servers', parent: null, show: 'show running-config | include ntp server', want: ['ntp server 10.0.9.11', 'ntp server 10.0.9.12'], typed: ['ntp serv 10.0.9.11', 'ntp serv 10.0.9.12'], before: ['ntp server 10.0.9.10', 'ntp server 10.0.9.11'], hand: ['ntp server 10.0.9.77'], did: 'adds an NTP server for a test, 10.0.9.77' },
    desc: { name: 'Description', parent: 'interface GigabitEthernet0/1', show: 'show running-config interface GigabitEthernet0/1', want: ['description Uplink to R2'], typed: ['desc Uplink to R2'], before: ['description Spare'], hand: ['description Uplink to R2, ticket 4711'], did: 'adds a ticket number to the description' },
    acl: { name: 'Access list', parent: `ip access-list extended ${LIST}`, show: `show running-config | section ${LIST}`, want: [`10 ${permit('10.0.9.0')}`, `20 ${permit('10.0.250.0')}`, `30 ${DENY}`], typed: [permit('10.0.9.0'), permit('10.0.250.0'), DENY], before: [`10 ${permit('10.0.9.0')}`, `20 ${DENY}`], hand: ['15 permit tcp host 10.0.66.6 any eq 22'], did: 'lets one more host in with entry 15' },
  };
  const DUP = '% Duplicate sequence number';
  /* What IOS does with one line. Returns the new configuration and the reply. */
  function enter(task, cfg, line) {
    if (task === 'ntp') {
      const no = line.startsWith('no '), l = line.replace(/^no /, '').replace(/^ntp serv\w* /, 'ntp server ');
      return { cfg: no ? cfg.filter(x => x !== l) : cfg.includes(l) ? cfg : [...cfg, l].sort(), reply: '' };
    }
    if (task === 'desc') return { cfg: [line.replace(/^desc\w* /, 'description ')], reply: '' };
    const no = line.match(/^no (\d+)\b/); if (no) return { cfg: cfg.filter(x => !x.startsWith(no[1] + ' ')), reply: '' };
    const [, n, rule] = line.match(/^(?:(\d+) )?(.+)$/), seq = x => +x.split(' ')[0], body = x => x.replace(/^\d+ /, '');
    if (cfg.some(x => body(x) === rule)) return { cfg, reply: '' };
    if (n && cfg.some(x => seq(x) === +n)) return { cfg, reply: DUP };
    return { cfg: [...cfg, `${n || Math.max(0, ...cfg.map(seq)) + 10} ${rule}`].sort((a, b) => seq(a) - seq(b)), reply: '' };
  }
  /* What each kind of tool sends. */
  function plan(o, cfg) {
    const T = TASKS[o.task], lines = o.words === 'typed' ? T.typed : T.want;
    if (o.how === 'script') return lines;
    if (o.how === 'compare') return lines.filter(l => !cfg.includes(l));
    if (o.task === 'desc') return T.want.filter(l => !cfg.includes(l));
    const gone = cfg.filter(l => !T.want.includes(l)), add = T.want.filter(l => !cfg.includes(l));
    const no = gone.map(l => 'no ' + l); return o.task === 'acl' ? [...no, ...add] : [...add, ...no];   /* A list needs the number free first. NTP should never be without a server. */
  }
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  function idem(o) {
    const T = TASKS[o.task], ev = []; let cfg = T.before, report = 'not run', sent = 0;
    const ok = () => same(cfg, T.want), push = e => ev.push({ cfg, report, sentTotal: sent, match: ok(), lines: [], replies: [], ...e });
    push({ run: 0, state: { R1: 'differs' }, note: { ntp: 'R1 should use the NTP servers 10.0.9.11 and 10.0.9.12. It has 10.0.9.11 and an old one, 10.0.9.10.', desc: 'GigabitEthernet0/1 on R1 should be described as “Uplink to R2”. It still says “Spare”.', acl: `${LIST} on R1 should let in two networks and then deny the rest. The second network, 10.0.250.0, is missing.` }[o.task] });
    for (const run of [1, 2, 3]) {
      if (run === 3) {
        const was = cfg; T.hand.forEach(l => (cfg = enter(o.task, cfg, l).cfg));
        push({ run, hand: true, from: 'Ana', to: 'R1', label: 'edits by hand', short: 'by hand', state: { R1: 'edited' }, was, note: `At three in the morning, Ana ${T.did}. She means to write it down later.` });
      }
      const was = cfg;
      if (o.how !== 'script') push({ run, from: 'R1', to: 'CTL', label: 'running config', short: 'config', state: {}, was, note: run === 1 ? (o.how === 'compare' ? 'Run 1. The tool reads the running configuration first and compares it with your lines, as text.' : 'Run 1. The tool reads the configuration and turns it into data, so it can compare meaning instead of text.') : `Run ${run}. The tool reads the configuration again.` });
      const lines = plan(o, cfg), replies = []; for (const l of lines) { const r = enter(o.task, cfg, l); cfg = r.cfg; replies.push(r.reply); }
      const n = lines.length, extra = cfg.filter(l => !T.want.includes(l)), dup = replies.includes(DUP), data = { run, was, lines, replies };
      sent += n;
      if (n) push({ ...data, sends: true, from: 'CTL', to: 'R1', label: many(n, 'line'), state: { R1: ok() ? 'matches' : 'differs' }, note: sending() });
      report = o.how === 'script' ? 'done' : n ? 'changed' : 'ok';
      push({ ...data, was: cfg, end: true, state: { CTL: `${run}: ${report}` }, note: verdict() });
      function sending() {
        const what = o.how === 'script' ? `Run ${run}. The script sends ${run === 1 ? `${many(n, 'line')} without looking` : 'the same again'}.`
          : o.how === 'data' ? (n === 1 ? (lines[0].startsWith('no ') ? 'One line isn’t in your data, so the tool removes it.' : 'The tool sends one line.') : `The tool sends ${many(n, 'line')}. It adds what is missing and removes what isn’t in your data.`)
          : o.words === 'typed' ? (run === 1 ? `No line of yours looks the way R1 stores it, so the tool sends ${n === 1 ? 'it' : n === 2 ? 'both' : `all ${word(n)}`}.` : 'Your lines still look different from R1’s, so the tool sends them again.')
          : dup && run > 1 ? 'Your lines are still missing, so the tool sends them again.' : `The tool sends the ${n === 1 ? 'line that is' : 'lines that are'} missing.`;
        return dup ? `${what} R1 refuses entry 20${run === 1 ? `, because that number is taken: “${DUP}”` : ' again'}.` : what;
      }
      function verdict() {
        const anna = run === 3 && n && !extra.length ? { ntp: 'Ana’s server is gone. ', desc: 'Ana’s ticket number is gone. ', acl: 'Ana’s entry is gone. ' }[o.task] : '';
        const tail = ok() ? `${anna}R1 is as you want it.` : tails();
        if (!n) return ok() ? `Nothing differs, so the tool sends nothing and reports ok. ${run === 2 ? 'This is what idempotent means.' : tail}` : `Every line you asked for is there, so the tool reports ok. ${tail}${run === 2 ? ' It never looks for lines you didn’t mention.' : ''}`;
        if (o.how === 'script') return `The script says done${dup && run === 1 ? ', because it doesn’t read replies' : ''}. ${o.task === 'desc' && run === 2 ? 'Twice does no harm here, because a new description replaces the old one.' : tail}`;
        return `The tool reports changed${dup && run === 1 ? ', because it doesn’t know this reply as an error' : run === 2 ? ' again, although nothing changed' : ''}. ${tail}`;
      }
      function tails() {
        if (o.task === 'ntp') return `The old server 10.0.9.10 is still there${run === 3 ? ', and so is Ana’s' : ''}.`;
        return `${cfg.some(l => l.includes('10.0.250.0')) ? 'The new permit stands below the deny, so it never matches' : 'Network 10.0.250.0 is still locked out'}${run === 3 ? ', and Ana’s entry is still there' : ''}.`;
      }
    }
    return { o, T, ev };
  }

  /* ---- A rollout ---- */
  const FLEET = Array.from({ length: 12 }, (_, i) => 'R' + (i + 1)), OLDER = ['R7', 'R10'];
  const PLANS = { all: [12], four: [4, 4, 4], canary: [1, 3, 8] }, REVERT = 5;
  function fleet(o) {
    const sizes = PLANS[o.plan], batches = []; let i = 0; for (const n of sizes) { batches.push(FLEET.slice(i, i + n)); i += n; }
    let dev = Object.fromEntries(FLEET.map(d => [d, { cfg: 'old', login: true, users: true, failed: false, why: '' }]));
    const ev = [], log = [], set = (d, x) => { dev = { ...dev, [d]: { ...dev[d], ...x } }; };
    const push = (kind, batch, touch, note, line) => { if (line) log.push(line); ev.push({ kind, batch, touch, note, dev, log: log.length }); };
    const undoes = o.fail === 'undo' || o.fail === 'timer', names = a => (a.length > 4 ? `${a[0]} to ${a[a.length - 1]}` : list(a));
    push('start', 0, [], 'Twelve routers, one per branch. The change adds an NTP server, an access class on the VTY lines and a route map toward head office. R7 and R10 run older software.');
    let stopped = false, reason = '';
    for (let b = 0; b < batches.length && !stopped; b++) {
      const B = batches[b], n = b + 1;
      for (const d of B) { const half = o.fault === 'reject' && OLDER.includes(d); set(d, { cfg: half ? 'half' : 'new', failed: half, why: half ? 'line refused' : '', login: !(o.fault === 'lock'), users: !(o.fault === 'route') }); }
      const bad = B.filter(d => dev[d].failed);
      push('change', n, B, `${B.length === 12 ? 'All twelve get' : `Batch ${n} (${names(B)}) gets`} the change${o.fail === 'timer' ? (n === 1 ? `, with a timer that takes it back after ${word(REVERT)} minutes` : ', again with a timer') : ''}. ${bad.length ? `${list(bad)} ${bad.length > 1 ? 'refuse' : 'refuses'} the last line and ${bad.length > 1 ? 'keep' : 'keeps'} the first two. ${bad.length > 1 ? 'They are' : 'It is'} half configured.` : o.fault !== 'none' && o.fault !== 'reject' && n > 1 ? 'Every line is accepted, and the mistake is the same.' : o.fault === 'lock' ? 'Every line is accepted. The access class leaves out the automation server.' : o.fault === 'route' ? 'Every line is accepted. The route map drops the branch’s own network.' : 'Every line is accepted.'}`,
        `batch ${n}: change: ${bad.length ? `FAILED on ${bad.join(' ')}, ` : ''}ok on ${B.length - bad.length}`);
      let failed = bad;
      if (!(bad.length && o.fail !== 'on')) {
        const rest = B.filter(d => !dev[d].failed), checking = o.check !== 'none';
        const sees = d => (!dev[d].login ? (checking || o.fail === 'timer' ? 'no login' : '') : !dev[d].users && o.check === 'service' ? 'no service' : ''), hit = rest.filter(sees);
        if (checking) {
          hit.forEach(d => set(d, { failed: true, why: sees(d) })); failed = [...bad, ...hit];
          push('check', n, rest, hit.length ? (o.fault === 'lock' ? `The check opens a new connection to ${rest.length > 1 ? 'each router' : rest[0]}, and it is refused. A session that was already open would still work, so a tool that never logs in again doesn’t notice.` : `The login works, but the service test fails: head office has lost the route to ${rest.length > 1 ? 'these branches' : 'this branch'}.`)
            : o.fault === 'route' ? `The check logs in again, and it works. ${rest.length > 1 ? 'The users in these branches are' : 'The users in this branch are'} cut off, but nobody asked about them.` : `The check ${o.check === 'login' ? 'logs in again' : 'logs in again and reaches a service at head office'}. ${bad.length ? `${list(bad)} ${bad.length > 1 ? 'are' : 'is'} left out, and the others pass` : rest.length > 1 ? 'All of them pass' : `${rest[0]} passes`}.`, `batch ${n}: check: ${hit.length ? `FAILED on ${hit.length} of ${rest.length}` : `ok on ${rest.length}`}`);
        }
        if (o.fail === 'timer') {
          if (!checking && hit.length) { hit.forEach(d => set(d, { failed: true, why: 'no login' })); failed = hit; push('confirm', n, rest, 'Now the server has to log in again and confirm. It is refused, so the timer keeps running.', `batch ${n}: confirm: FAILED on ${hit.length}`); }
          else if (!hit.length) push('confirm', n, rest, `The server logs in and confirms. The timer stops, and the change stays${o.fault === 'route' ? ', although the users have no service' : ''}.`, `batch ${n}: confirm: ok on ${rest.length}`);
        }
      }
      if (!failed.length) continue;
      if (o.fail === 'on') {
        if (failed.length === B.length) { stopped = true; reason = 'Every router in the batch failed, so the run ends there.'; log.push(`batch ${n}: every router failed, run ended`); }
        continue;
      }
      stopped = true; reason = 'The run stops at the first failure.'; log.push(`batch ${n}: run stopped`);
      if (!undoes) continue;
      const back = B.filter(d => o.fail === 'timer' || dev[d].login), lost = B.filter(d => !back.includes(d));
      back.forEach(d => set(d, { cfg: 'old', login: true, users: true, why: 'undone' }));
      push('undo', n, B, o.fail === 'timer' ? `${Word(REVERT)} minutes later, nobody has confirmed. ${B.length > 1 ? 'Each router in the batch puts' : `${B[0]} puts`} its old configuration back by itself, with no help from the server.`
        : back.length ? `The server sends the old configuration back to ${B.length > 1 ? 'the whole batch' : B[0]}.` : `The server wants to put the old configuration back. The session that made the change is closed, and ${B.length > 1 ? 'every router' : B[0]} refuses a new one. Somebody has to use the console.`,
        `batch ${n}: undo: ${o.fail === 'timer' ? 'by timer' : lost.length ? `FAILED on ${lost.length}` : `ok on ${back.length}`}`);
    }
    const c = count(dev), said = FLEET.filter(d => dev[d].failed).length;
    const sites = (n, x) => (n === 12 ? `All twelve ${x[1]}` : `${Word(n)} ${x[n === 1 ? 0 : 1]}`), harm = [c.cut && sites(c.cut, ['branch is cut off', 'branches are cut off']), c.locked && sites(c.locked, ['router can’t be managed', 'routers can’t be managed']), c.half && sites(c.half, ['router is half configured', 'routers are half configured'])].filter(Boolean);
    push('end', batches.length + 1, [], `${reason ? reason + ' ' : ''}${harm.length ? harm.join('. ') + '.' : c.fresh === 12 ? 'All twelve have the change and work.' : c.fresh ? `${Word(c.fresh)} have the change and ${word(c.old)} don’t. Nothing is broken, but someone has to finish or go back.` : 'Every router is back on the old configuration, and nothing is broken.'}${harm.length && !said ? ' The tool reports success.' : ''}${harm.length && said && c.old && stopped ? ` The run never got to the last ${word(c.old)}.` : ''}`, 'run finished');
    return { o, batches, ev, log, end: c, said, stopped };
  }
  const count = dev => { const v = Object.values(dev), n = f => v.filter(f).length; return { fresh: n(d => d.cfg === 'new'), old: n(d => d.cfg === 'old'), half: n(d => d.cfg === 'half'), cut: n(d => !d.users), locked: n(d => !d.login) }; };

  /* ---- An EEM applet ---- */
  const PORT = 'GigabitEthernet0/1', MSG = { admin: `%LINK-5-CHANGED: Interface ${PORT}, changed state to administratively down`, down: `%LINK-3-UPDOWN: Interface ${PORT}, changed state to down`, up: `%LINK-3-UPDOWN: Interface ${PORT}, changed state to up` };
  const APPLETS = { keep: { name: 'KEEP-UP', pattern: MSG.admin.slice(1), does: ['no shutdown'] }, bounce: { name: 'BOUNCE', pattern: MSG.down.slice(1), does: ['shutdown', 'no shutdown'] }, limit: { name: 'BOUNCE', pattern: MSG.down.slice(1), limit: 60, does: ['shutdown', 'no shutdown'] } };
  function actions(o) {
    const c = [...(o.fault === 'enable' ? [] : ['enable']), 'configure terminal', `interface ${PORT}`, ...APPLETS[o.applet].does];
    const a = c.map((cmd, i) => ({ label: o.fault === 'labels' ? String(5 + 5 * i) : String(10 * (i + 1)).padStart(3, '0'), cmd }));
    return a.sort((x, y) => (x.label < y.label ? -1 : 1));   /* As text, the way EEM sorts them. */
  }
  function eem(o) {
    const A = APPLETS[o.applet], acts = actions(o), ev = []; let cable = true, admin = false, port = 'up', mode = 'user', runs = 0, refused = 0; const log = [];
    const push = e => ev.push({ port, runs, refused, mode, log: log.length, state: {}, act: -1, ...e });
    const emit = (k, note, extra = {}) => { log.push(MSG[k]); port = { admin: 'admin down', down: 'down', up: 'up' }[k]; const match = MSG[k].slice(1).includes(A.pattern); push({ from: 'Gi0/1', to: 'Log', label: port, short: port, state: { 'Gi0/1': k === 'admin' ? 'shut' : port }, note, ...extra }); return match; };
    const set = c => { if (c === 'shutdown' && !admin) { admin = true; return 'admin'; } if (c === 'no shutdown' && admin) { admin = false; return cable ? 'up' : 'down'; } return null; };
    push({ note: `${PORT} is up. The applet ${A.name} waits for one message: “… changed state to ${o.applet === 'keep' ? 'administratively down' : 'down'}”.${A.limit ? ' It may run once every 60 seconds.' : ''}`, state: { 'Gi0/1': 'up' } });
    let hit; if (o.what === 'shut') { admin = true; hit = emit('admin', 'Somebody types “shutdown” on the wrong port. IOS logs that the interface is administratively down.'); } else { cable = false; hit = emit('down', 'Somebody pulls the cable. IOS logs that the interface is down.'); }
    if (!hit) { push({ state: { EEM: 'no match' }, note: `The applet looks for “${o.applet === 'keep' ? 'administratively down' : 'LINK-3-UPDOWN … down'}”, and this message says something else. Nothing happens, and nothing tells you so.` }); return done(); }
    let ended = false;
    for (let r = 1; r <= 3 && !ended; r++) {
      if (r > 1 && A.limit) { push({ from: 'Log', to: 'EEM', label: 'match', note: 'The applet’s own “no shutdown” caused this message, and the text matches.' }); push({ state: { EEM: 'limited' }, note: 'It is less than 60 seconds since the last run, so the limit holds the applet back.' }); ended = true; break; }
      runs = r; mode = 'user'; let next = false;
      if (r < 3) push({ from: 'Log', to: 'EEM', label: 'match', runs: r - 1, note: r === 1 ? 'The text of this message matches the applet’s pattern.' : 'That message matches too.' });
      push({ state: { EEM: 'run ' + r }, note: r === 1 ? `EEM starts ${A.name} and opens a CLI session on a free VTY line. The session begins in user EXEC mode.` : r === 2 ? 'The applet has triggered itself.' : 'And once more. This goes on until the cable is back. Each run takes a VTY line and CPU time and fills the log.' });
      if (r === 3) break;
      if (r === 1) for (let i = 0; i < acts.length; i++) {
        const { cmd, label } = acts[i], sc = cmd.replace(PORT, 'Gi0/1'), good = o.fault !== 'aaa' && (cmd === 'enable' ? true : cmd === 'configure terminal' ? mode === 'priv' : cmd.startsWith('interface') ? mode === 'config' || mode === 'if' : mode === 'if');
        if (good) mode = cmd === 'enable' ? 'priv' : cmd === 'configure terminal' ? 'config' : 'if'; else refused++;
        const first = refused === 1 && !good;
        push({ act: i, from: 'EEM', to: 'CLI', label: sc, short: sc === 'configure terminal' ? 'conf t' : sc === 'interface Gi0/1' ? 'int Gi0/1' : sc === 'no shutdown' ? 'no shut' : sc, drop: !good, state: good ? { CLI: { priv: 'priv', config: 'conf', if: 'port' }[mode] } : {}, note: good ? { enable: 'Action one: “enable”. The session reaches privileged mode, where the other commands are allowed.', 'configure terminal': 'Then configuration mode.', shutdown: 'Then “shutdown”, to reset the port.', 'no shutdown': 'Then “no shutdown”.' }[cmd] || (o.fault === 'labels' ? '' : 'Then the interface.')
          : o.fault === 'aaa' ? (first ? 'R1 asks the TACACS+ server about every command. The applet has no username, so “enable” is refused.' : i === acts.length - 1 ? `Refused as well. The applet ran, and it changed nothing.` : 'Refused as well. The applet doesn’t look at replies and goes on.')
          : o.fault === 'labels' && first ? `Labels are sorted as text, so “10” comes before “5”. This command runs first, still in user EXEC mode, and IOS refuses it.` : first ? 'There is no “enable”, so the session is still in user EXEC mode. IOS doesn’t know this command there.' : i === acts.length - 1 ? 'Refused as well. The applet ran to the end, and it changed nothing.' : 'Refused as well. The applet doesn’t look at replies and goes on.' });
        if (!good) continue;
        if (o.fault === 'labels' && cmd === 'enable') ev.at(-1).note = `“enable” has label ${label} and runs last, when there is nothing left to do.`;
        const k = set(cmd); if (k) next = emit(k, { admin: 'The port goes down, this time because of the applet. Its pattern doesn’t match “administratively down”.', up: 'The port is up again, a moment after the mistake.', down: 'The cable is still out, so the port logs “down” once more.' }[k]);
      } else {
        push({ from: 'EEM', to: 'CLI', label: `the same ${acts.length}`, short: 'the same', state: {}, note: `The same ${acts.length} commands run again, “shutdown” and “no shutdown” included.` });
        admin = true; log.push(MSG.admin); admin = false; next = emit('down', 'And the port logs “down” again.', { state: { 'Gi0/1': 'down again' } });
      }
      ended = !next;
    }
    return done();
    function done() {
      push({ end: true, note: runs > 1 ? 'Without a limit, the loop has no end. Give such an event a rate limit, or let the applet act on something it can’t cause.' : port === 'up' ? 'It took no server and no person. It will also undo the next “shutdown” that somebody means.' : A.limit && runs ? 'One reset, and then quiet. The cable is still out, and no applet can change that.' : !runs ? (o.what === 'pull' ? 'The port is down because of the cable. “no shutdown” wouldn’t have helped.' : 'The port stays shut until somebody notices.') : 'The port is still down. EEM counts the applet as run, so check the result, not the run.' });
      return { o, A, acts, ev, log, runs, port, refused };
    }
  }

  const api = { word, TASKS, DUP, enter, plan, idem, FLEET, OLDER, PLANS, REVERT, fleet, count, APPLETS, MSG, PORT, actions, eem, many, list };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Automation = api;
})(typeof self !== 'undefined' ? self : this);
