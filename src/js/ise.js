/* What a policy server decides, how profiling adds up evidence, and how a change of authorization plays out. No drawing code.
   walk() is a generic first-match evaluator, not a copy of any product. score() adds certainty. flow() is a message ladder. */
(function (root) {
  /* One request each. method: tls, peap or mab. */
  const DEVICES = {
    laptop: { name: 'Company laptop', the: 'the company laptop', method: 'tls', id: 'laptop-17.example.com', mac: '02:00:00:00:01:17', groups: [], profile: 'Windows PC', want: 'laptop' },
    phone: { name: 'Employee phone', the: 'the employee phone', method: 'peap', id: 'maria', mac: '02:00:00:00:02:22', groups: ['Employees'], profile: 'Mobile phone', want: 'staff' },
    printer: { name: 'Printer', the: 'the printer', method: 'mab', id: '02-00-00-00-04-0A', mac: '02:00:00:00:04:0a', groups: [], known: true, profile: 'Printer', want: 'printer' },
    unknown: { name: 'Unknown device', the: 'the unknown device', method: 'mab', id: '02-00-00-00-09-66', mac: '02:00:00:00:09:66', groups: [], known: false, profile: 'Unknown', want: 'guest' },
    contractor: { name: 'Contractor', the: 'the contractor', method: 'peap', id: 'ext-jonas', mac: '02:00:00:00:03:33', groups: ['Contractors'], profile: 'Windows PC', want: 'contractor' }
  };
  const HOW = { tls: '802.1X, EAP-TLS', peap: '802.1X, PEAP', mab: 'MAB' }, port = d => (d.id === 'maria' ? 'wireless' : 'Ethernet');
  /* Permissions that a rule can hand out. */
  const RESULTS = {
    laptop: { name: 'VLAN 10, tag 10', vlan: 10, sgt: 10 },
    staff: { name: 'VLAN 20, tag 20', vlan: 20, sgt: 20 },
    contractor: { name: 'VLAN 30, dACL PROJECT', vlan: 30, dacl: 'PROJECT' },
    printer: { name: 'VLAN 40, dACL PRINT', vlan: 40, dacl: 'PRINT' },
    guest: { name: 'VLAN 90, web redirect', vlan: 90, url: 1 },
    deny: { name: 'deny', deny: 1 }
  };
  const eq = (field, want, get) => ({ field, want, test: d => (Array.isArray(want) ? want : [want]).includes(get(d)), has: get });
  /* kind: set, authc or authz. fixed: the last line of its list, which matches everything. */
  const RULES = {
    vpn: { kind: 'set', name: 'VPN', c: eq('Port type', 'virtual', port), text: 'port type is virtual' },
    campus: { kind: 'set', name: 'Campus', c: eq('Port type', ['Ethernet', 'wireless'], port), text: 'port type is Ethernet or wireless' },
    setdef: { kind: 'set', name: 'Default', fixed: 1, text: 'everything else: deny' },
    cert: { kind: 'authc', name: 'Certificate', c: eq('Method', 'EAP-TLS', d => ({ tls: 'EAP-TLS', peap: 'PEAP', mab: 'MAB' }[d.method])), text: 'EAP-TLS: check against the company CA', store: 'the company CA' },
    pass: { kind: 'authc', name: 'Password', c: eq('Method', 'PEAP', d => ({ tls: 'EAP-TLS', peap: 'PEAP', mab: 'MAB' }[d.method])), text: 'PEAP: check against the directory', store: 'the directory' },
    mac: { kind: 'authc', name: 'MAC address', c: eq('Method', 'MAB', d => ({ tls: 'EAP-TLS', peap: 'PEAP', mab: 'MAB' }[d.method])), text: 'MAB: look in the endpoint list', store: 'the endpoint list' },
    authcdef: { kind: 'authc', name: 'Default', fixed: 1, text: 'everything else: no store, deny' },
    laptops: { kind: 'authz', name: 'Company laptops', c: eq('Method', 'EAP-TLS', d => ({ tls: 'EAP-TLS', peap: 'PEAP', mab: 'MAB' }[d.method])), text: 'method is EAP-TLS', gives: 'laptop' },
    staff: { kind: 'authz', name: 'Employees', c: { field: 'Group', want: 'Employees', test: d => d.groups.includes('Employees'), has: d => d.groups[0] || 'none' }, text: 'group is Employees', gives: 'staff' },
    contract: { kind: 'authz', name: 'Contractors', c: { field: 'Group', want: 'Contractors', test: d => d.groups.includes('Contractors'), has: d => d.groups[0] || 'none' }, text: 'group is Contractors', gives: 'contractor' },
    anymac: { kind: 'authz', name: 'Any MAC address', c: eq('Method', 'MAB', d => ({ tls: 'EAP-TLS', peap: 'PEAP', mab: 'MAB' }[d.method])), text: 'method is MAB', gives: 'guest' },
    printers: { kind: 'authz', name: 'Printers', c: eq('Profile', 'Printer', d => d.profile), text: 'profile is Printer', gives: 'printer' },
    passed: { kind: 'authz', name: 'Any login', c: { field: 'Login', want: 'passed', test: (d, a) => a === 'passed', has: (d, a) => a }, text: 'authentication passed', gives: 'staff' },
    authzdef: { kind: 'authz', name: 'Default', fixed: 1, text: 'everything else', gives: 'deny' }
  };
  const START = { set: ['vpn', 'campus', 'setdef'], authc: ['cert', 'pass', 'mac', 'authcdef'], authz: ['laptops', 'staff', 'contract', 'anymac', 'printers', 'passed', 'authzdef'], off: ['passed'] };
  const start = () => ({ set: [...START.set], authc: [...START.authc], authz: [...START.authz], off: [...START.off] });
  /* do: up, down or toggle. The last line of a list stays where it is and stays on. */
  function edit(p, id, what) {
    const k = RULES[id].kind, n = { set: [...p.set], authc: [...p.authc], authz: [...p.authz], off: [...p.off] }, l = n[k], i = l.indexOf(id), j = what === 'up' ? i - 1 : i + 1;
    if (RULES[id].fixed) return n;
    if (what === 'toggle') n.off = n.off.includes(id) ? n.off.filter(x => x !== id) : [...n.off, id];
    else if (j >= 0 && j < l.length - 1) [l[i], l[j]] = [l[j], l[i]];
    return n;
  }
  /* What the identity store says: passed, failed, not found or no answer. */
  function login(d, fault) {
    if (d.method === 'mab') return d.known ? 'passed' : 'not found';
    if (d.method === 'peap' && fault === 'down') return 'no answer';
    return fault === 'cred' ? 'failed' : 'passed';
  }
  const ACTION = { failed: 'reject', 'no answer': 'drop' };
  /* o = { fault: none|cred|down, missing: reject|drop|continue }. Returns every test in order and the outcome. */
  function walk(p, dev, o = {}) {
    const d = DEVICES[dev], fault = o.fault || 'none', steps = [], out = { d, steps, answer: null, rule: null, result: null, state: null };
    const first = (k, state) => { for (const id of p[k]) { if (p.off.includes(id)) continue; const r = RULES[id], ok = !!r.fixed || r.c.test(d, state); steps.push({ kind: k, id, ok, field: r.c?.field, has: r.c?.has(d, state), want: r.c?.want }); if (ok) return id; } };
    const set = first('set'); if (set === 'setdef') { steps.push({ kind: 'end' }); return { ...out, answer: 'reject', why: 'set' }; }
    /* The VPN set holds only the default deny here. Nothing on this campus gets that far. */
    const rule = first('authc'); if (rule === 'authcdef') { steps.push({ kind: 'end' }); return { ...out, answer: 'reject', why: 'authc' }; }
    const state = login(d, fault), act = state === 'passed' ? 'continue' : state === 'not found' ? o.missing || 'continue' : ACTION[state];
    steps.push({ kind: 'store', id: rule, state, act });
    if (act !== 'continue') { steps.push({ kind: 'end' }); return { ...out, state, answer: act, why: 'login' }; }
    const hit = first('authz', state), result = RULES[hit].gives; steps.push({ kind: 'end' });
    return { ...out, state, rule: hit, result, answer: result === 'deny' ? 'reject' : 'accept', why: 'rule' };
  }
  /* Which access rules at least one of the five devices reaches. */
  const reached = (p, o) => { const hit = new Set(); for (const k in DEVICES) { const w = walk(p, k, { missing: o?.missing }); if (w.rule) hit.add(w.rule); } return hit; };
  const right = w => (w.result || 'none') === w.d.want;
  const cap = s => s[0].toUpperCase() + s.slice(1);
  /* A sentence for step i, or for the request before any test (i = -1). */
  function note(p, dev, o, i) {
    const w = walk(p, dev, o), d = w.d, s = w.steps[i], r = s && RULES[s.id];
    if (i < 0) return `A request arrives for ${d.the}: ${d.id}, by ${HOW[d.method]}. The server reads policy sets first, then the login rules of that set, then its access rules. In each list, the first match ends the search.`;
    if (s.kind === 'store') {
      const who = d.id;
      if (s.state === 'passed') return d.method === 'tls' ? `The certificate of ${who} was signed by the company CA and is still valid. The login passes. That says who this is, and nothing yet about what it may do.` : d.method === 'peap' ? `The directory accepts the password of ${who}. The login passes, and the server reads that the user is in ${d.groups[0]}.` : `${cap(r.store)} contains ${who}. That counts as a pass, although a MAC address is a claim and not a secret.`;
      if (s.state === 'not found') return `${cap(r.store)} doesn’t contain ${who}: user not found. ${{ continue: 'The option is “continue”, so the server goes on to the access rules without knowing who this is. Guest access depends on it.', reject: 'The option is “reject”, so the answer is no, and the access rules are never read.', drop: 'The option is “drop”, so the server says nothing at all.' }[s.act]}`;
      if (s.state === 'failed') return `${d.method === 'tls' ? 'The certificate has expired' : 'The directory knows the user, but the password is wrong'}: authentication failed. The answer is a reject, and the access rules are never read.`;
      return `The server can’t reach the directory, so it can’t tell right from wrong: process failed. The option is “drop”. The server stays silent so that the switch tries another server.`;
    }
    if (s.kind === 'end') {
      if (w.why === 'set') return `Access-Reject. No policy set fits ${d.the}, so the default set denies it. Its login was never checked.`;
      if (w.why === 'authc') return `Access-Reject. No login rule covers ${HOW[d.method]}, so the server has no store to ask.`;
      if (w.answer === 'drop') return `No answer. The switch waits, repeats the request, and then treats the server as dead. ${w.state === 'no answer' ? 'If every server depends on the same directory, that doesn’t help.' : 'For an unknown MAC address that is a poor choice: one strange device makes a healthy server look broken.'}`;
      if (w.why === 'login') return `Access-Reject. ${cap(d.the)} failed at the login, so look at the login rule and the store, not at the access rules.`;
      if (w.answer === 'reject') return `Access-Reject. ${w.state === 'passed' ? 'The login was fine, but no' : 'No'} access rule fits ${d.the}, so the default denies it.`;
      const x = RESULTS[w.result], ok = right(w), under = p.authz.slice(p.authz.indexOf(w.rule) + 1).find(id => !p.off.includes(id) && !RULES[id].fixed && RULES[id].gives === d.want && RULES[id].c.test(d, w.state));
      return `Access-Accept with ${x.name}, from the rule “${RULES[w.rule].name}”. ${ok ? `That is what ${d.the} should get.` : under ? `But “${RULES[under].name}” further down also fits and was meant for it. The search ended before it. Move the narrow rule up.` : `That isn’t what ${d.the} should get.`}`;
    }
    const list = { set: 'Policy set', authc: 'Login rule', authz: 'Access rule' }[s.kind];
    if (r.fixed) return `${list} “Default” matches everything that got this far${s.kind === 'authz' ? ', and it denies' : ''}.`;
    return `${list} “${r.name}” wants ${s.field.toLowerCase()} ${[].concat(s.want).join(' or ')}. ${cap(d.the)} has ${s.field.toLowerCase()} ${s.has}. ${s.ok ? { set: 'It matches, and only the rules inside this set count from here on.', authc: `It matches, so ${r.store} will judge this login.`, authz: 'It matches, and the search is over.' }[s.kind] : 'No match, so the next line is read.'}`;
  }

  /* ---- Profiling: every matching fact adds certainty. The highest total that reaches its minimum wins. ---- */
  const PROFILES = {
    Printer: { min: 30, vlan: 40, rules: [['oui', 'printer maker', 10], ['class', 'ExamplePrinter 4200', 20], ['host', 'prn-', 10], ['scan', 'printer', 30]] },
    'IP phone': { min: 30, vlan: 50, rules: [['oui', 'phone maker', 10], ['class', 'ExamplePhone', 20], ['lldp', 'telephone', 20]] },
    'Windows PC': { min: 30, vlan: 90, rules: [['class', 'MSFT 5.0', 20], ['agent', 'Windows', 20], ['scan', 'file sharing', 10]] }
  };
  const FACTS = { oui: ['MAC prefix', 'radius'], class: ['DHCP class', 'dhcp'], host: ['DHCP host name', 'dhcp'], lldp: ['LLDP capability', 'web'], agent: ['Browser', 'web'], scan: ['Open ports', 'scan'] };
  const THINGS = {
    printer: { name: 'Printer', facts: { oui: 'printer maker', class: 'ExamplePrinter 4200', host: 'prn-2f-01', scan: 'printer, TCP 9100' } },
    phone: { name: 'IP phone', facts: { oui: 'phone maker', class: 'ExamplePhone 7', host: 'phone-1187', lldp: 'telephone' } },
    copy: { name: 'Laptop with the printer’s MAC', facts: { oui: 'printer maker', class: 'MSFT 5.0', host: 'LAPTOP-7', agent: 'Windows', scan: 'file sharing, TCP 445' } },
    better: { name: 'Laptop that imitates more', facts: { oui: 'printer maker', class: 'ExamplePrinter 4200', host: 'prn-2f-01', scan: 'file sharing, TCP 445' } }
  };
  const PROBES = [['radius', 'RADIUS'], ['dhcp', 'DHCP'], ['web', 'LLDP, HTTP'], ['scan', 'Scan']];
  function score(facts) {
    const all = Object.entries(PROFILES).map(([name, p]) => { const hits = p.rules.filter(([f, v]) => facts[f]?.includes(v)); return { name, min: p.min, cf: hits.reduce((s, h) => s + h[2], 0), hits }; });
    const best = all.filter(x => x.cf >= x.min).sort((a, b) => b.cf - a.cf)[0];
    return { all, profile: best ? best.name : 'Unknown' };
  }
  /* What the server knows after each probe, with probes up to and including `last` turned on. */
  function learn(thing, last) {
    const T = THINGS[thing], n = PROBES.findIndex(x => x[0] === last), out = []; let facts = {};
    PROBES.slice(0, n + 1).forEach(([probe, label]) => {
      const fresh = Object.keys(T.facts).filter(f => FACTS[f][1] === probe), was = out[out.length - 1];
      facts = { ...facts, ...Object.fromEntries(fresh.map(f => [f, T.facts[f]])) };
      const s = score(facts); out.push({ probe, label, fresh, facts, ...s, vlan: PROFILES[s.profile]?.vlan || 90, changed: !!was && was.profile !== s.profile });
    });
    return out;
  }
  const SAY = { radius: 'The switch’s first RADIUS request carries the MAC address', dhcp: 'The switch copies the DHCP request to the server', web: 'LLDP arrives in accounting, and the redirect page reads the browser’s name', scan: 'The server scans the device itself' };
  function learned(thing, last, i) {
    const l = learn(thing, last)[i], s = l.all.slice().sort((a, b) => b.cf - a.cf)[0], T = THINGS[thing], end = i === learn(thing, last).length - 1;
    const facts = l.fresh.map(f => `${FACTS[f][0]} ${T.facts[f]}`).join(', ');
    let t = `${SAY[l.probe]}. ${l.fresh.length ? `New: ${facts}.` : `${T.name === 'Printer' ? 'The printer' : 'The device'} offers nothing here.`} `;
    t += l.profile === 'Unknown' ? `The best total is ${s.name} with ${s.cf}, and ${s.min} is needed. The device stays unknown.` : l.changed ? `${l.profile} now has ${s.cf} and becomes the profile. The access has to change while the device is connected, so a change of authorization is due.` : `${l.profile} has ${s.cf} and keeps the profile.`;
    if (end && thing === 'copy' && l.profile === 'Windows PC') t += ' A MAC address that was a printer and turns into a PC is worth an alarm.';
    if (end && thing === 'better') t += l.profile === 'Printer' ? (last === 'scan' ? ' The profile is still wrong. The scan disagrees, but its 10 points for Windows PC can’t outweigh 40.' : ' The profile is wrong, because every fact came from the device itself.') : '';
    return t;
  }

  /* ---- Change of authorization. ---- */
  const S1 = '10.0.99.2', NAC = '10.0.99.10', OLD = '10.0.90.21', NEW = '10.0.40.21';
  const ACT = { reauth: 'reauthenticate', bounce: 'port bounce', kill: 'disconnect' };
  const FAULTS = ['none', 'off', 'port', 'secret', 'session'];
  /* o = { act: reauth|bounce|kill, change: vlan|acl, fault }. ev: { t, from, to, label, short, drop, state, note, pkt, sw } where sw is what the switch holds after it. */
  function flow({ act = 'reauth', change = 'vlan', fault = 'none' } = {}) {
    const ev = [], V = change === 'vlan', first = V ? { vlan: 90 } : { vlan: 40, dacl: 'LIMITED' }, then = { vlan: 40, dacl: 'PRINT' }, name = V ? 'VLAN 90' : 'limited dACL', ip0 = V ? OLD : NEW;
    let sw = { up: true, auth: false, n: 1 }, st = { P: 'no address', S1: 'closed', NAC: 'Unknown' }, know = { profile: 'Unknown', cf: 10 }, ip = null, id = 11;
    const add = (t, from, to, label, short, note, x = {}) => { st = { ...st, ...x.st }; if (x.sw) sw = { ...sw, ...x.sw }; if (x.know) know = x.know; if ('ip' in x) ip = x.ip; ev.push({ t, from, to, label, short, drop: x.drop, note, state: { ...st }, sw: { ...sw }, know, ip, pkt: x.pkt && { ...x.pkt, n: sw.n } }); };
    const mab = (t, n, why) => { const i = id++; add(t, 'S1', 'NAC', 'Access-Request, MAB', 'Request', why, { pkt: { kind: 'request', id: i }, sw: { n } }); return i; };
    let i = mab(0, 1, 'The printer doesn’t answer 802.1X, so the switch sends its MAC address as the user name. The server knows the address but only the maker’s prefix, which is worth 10 of the 30 points it needs.');
    add(0.1, 'NAC', 'S1', `Access-Accept, ${name}`, 'Accept', `The profile is still unknown, so the answer is limited access: ${V ? 'VLAN 90' : 'VLAN 40 with a dACL that lets only DHCP and DNS through'}. The device must get this far, or it could never send the DHCP request that identifies it.`, { pkt: { kind: 'accept', id: i, ...first }, sw: { auth: true, ...first }, st: { S1: name } });
    add(0.2, 'S1', 'NAC', 'Accounting, Start', 'Acct', 'The switch reports that the session has begun, with a session ID. The server needs that ID later, to say which session it means.', { pkt: { kind: 'acct', id: id++ } });
    add(1.5, 'P', 'S1', 'DHCP Discover', 'DHCP', 'The printer asks for an address. In passing, it says what it is: option 60 names the product, and option 12 is its host name.', { pkt: { kind: 'dhcp', type: 1 } });
    add(1.5, 'S1', 'NAC', 'Copy of the Discover', 'Copy', 'The switch relays DHCP to a list of servers, and the policy server is on that list. It never answers. It only reads. The class adds 20 and the host name 10, so Printer has 40 points, and 30 are enough.', { pkt: { kind: 'copy', type: 1, vlan: first.vlan }, know: { profile: 'Printer', cf: 40 }, st: { NAC: 'Printer' } });
    add(3.6, 'S1', 'P', `DHCP ACK, ${ip0}`, 'ACK', `The real DHCP server gives the printer ${ip0}, from the subnet of VLAN ${first.vlan}. The Offer and the Request before it aren’t drawn.`, { pkt: { kind: 'dhcp', type: 5, ip: ip0 }, ip: ip0, st: { P: ip0 } });
    const req = { kind: 'coa', act, id: 60, port: fault === 'port' ? 3799 : 1700, bad: fault === 'secret' }, word = act === 'kill' ? 'Disconnect-Request' : `CoA-Request, ${act === 'bounce' ? 'bounce' : 'reauth'}`, sh = act === 'kill' ? 'Discon.' : 'CoA';
    const due = 'The profile changed from Unknown to Printer, and a different access rule fits now. RADIUS can only answer requests, so the server becomes the client: ';
    if (['off', 'port', 'secret'].includes(fault)) {
      const why = { off: `the ${word.split(',')[0]} goes to UDP 1700, but the switch was never told to accept such messages. Nothing listens there.`, port: `the ${word.split(',')[0]} goes to UDP 3799, the port of the standard. This switch listens on 1700, the old Cisco port.`, secret: `the ${word.split(',')[0]} reaches the right port, but it was hashed with another secret. The switch can’t verify it and discards it without an answer.` }[fault];
      [4, 9, 14].forEach((t, k) => add(t, 'NAC', 'S1', word, sh, k === 0 ? due + why : k === 1 ? 'No answer after 5 seconds. The server repeats the same message with the same identifier, and it meets the same end.' : `The server gives up. The printer stays in ${V ? 'VLAN 90' : 'VLAN 40 with the limited dACL'} until its session ends for some other reason. ${fault === 'secret' ? 'Logins still work, because on IOS the key for these messages is a separate line.' : 'Logins still work, because they use another port and start at the switch.'}`, { pkt: req, drop: true }));
    } else if (fault === 'session') {
      add(4, 'NAC', 'S1', word, sh, due + `it sends a ${word.split(',')[0]}. But the session ID in it belongs to a session that the switch has already replaced, for example because the cable was moved.`, { pkt: { ...req, stale: 1 } });
      add(4.1, 'S1', 'NAC', act === 'kill' ? 'Disconnect-NAK, 503' : 'CoA-NAK, 503', 'NAK', 'The switch understood the message and refuses it. Error 503 means that it has no such session. A NAK is good news for you: port, secret and permission are all correct.', { pkt: { kind: 'nak', act, id: 60, stale: 1 } });
    } else {
      add(4, 'NAC', 'S1', word, sh, due + { reauth: 'a CoA-Request tells the switch to authenticate this session again.', bounce: 'a CoA-Request tells the switch to take the port down for a moment, so that the device starts from the beginning.', kill: 'a Disconnect-Request tells the switch to end this session.' }[act], { pkt: req });
      add(4.1, 'S1', 'NAC', act === 'kill' ? 'Disconnect-ACK' : 'CoA-ACK', 'ACK', { reauth: 'The switch agrees. The session stays open while it asks again.', bounce: 'The switch agrees and takes the port down for about ten seconds. Everything on the port loses its link, including a phone with a PC behind it.', kill: 'The switch agrees and deletes the session. The link stays up, so the printer notices nothing.' }[act], { pkt: { kind: 'ack', act, id: 60 }, ...(act === 'bounce' ? { sw: { up: false, auth: false, vlan: null, dacl: null }, ip: null, st: { P: 'link down', S1: 'port down' } } : act === 'kill' ? { sw: { auth: false, vlan: null, dacl: null }, st: { S1: 'closed' } } : {}) });
      const t = { reauth: 4.2, bounce: 15, kill: 5 }[act], n = act === 'reauth' ? 1 : 2;
      if (act === 'bounce') sw.up = true;
      i = mab(t, n, { reauth: 'The switch sends the same MAC address again, for the same session. The request looks as it did before. Only the server knows more now.', bounce: 'The port comes back, the switch opens a new session, and MAB runs again. The printer has forgotten its address because its link was down.', kill: 'The next frame from the printer opens a new session, and MAB runs again.' }[act]); if (act === 'bounce') { ev[ev.length - 1].state.P = st.P = 'no address'; }
      add(t + 0.1, 'NAC', 'S1', V ? 'Access-Accept, VLAN 40' : 'Access-Accept, dACL PRINT', 'Accept', `This time the rule for printers matches: VLAN 40 with the dACL PRINT. ${V ? 'The switch moves the port.' : 'The VLAN is the same, and only the filter changes.'}`, { pkt: { kind: 'accept', id: i, ...then }, sw: { auth: true, ...then }, st: { S1: V ? 'VLAN 40' : 'dACL PRINT' } });
      if (act === 'bounce') {
        add(t + 1.5, 'P', 'S1', 'DHCP Discover', 'DHCP', 'With a fresh link, the printer asks for an address again, and this time it does so in VLAN 40.', { pkt: { kind: 'dhcp', type: 1 } });
        add(t + 3.6, 'S1', 'P', `DHCP ACK, ${NEW}`, 'ACK', `The printer gets ${NEW}, which fits VLAN 40. The Offer and the Request aren’t drawn here either.`, { pkt: { kind: 'dhcp', type: 5, ip: NEW }, ip: NEW, st: { P: 'ready' } });
        add(t + 3.7, 'P', 'S1', 'ARP for 10.0.40.1', 'ARP', 'The printer looks for its new gateway, and S1 has that address in VLAN 40. It works. The price was a link that was down for about ten seconds.', { pkt: { kind: 'arp' } });
      } else if (V) add(t + 2, 'P', 'S1', 'ARP for 10.0.90.1', 'ARP', `The switch shows success, and the printer is dead. It still has ${OLD} and looks for its old gateway in a VLAN where nobody has that address. Nothing told it to ask DHCP again. It recovers only when its lease runs low, hours later.`, { pkt: { kind: 'arp' }, drop: true });
      else add(t + 2, 'P', 'S1', 'ARP for 10.0.40.1', 'ARP', `The printer keeps ${NEW} and its gateway, and it can now talk to the print server. A new filter needs no new address, so no port bounce is needed either.`, { pkt: { kind: 'arp' } });
    }
    return { ev, first, then, o: { act, change, fault } };
  }
  const works = m => { const e = m.ev[m.ev.length - 1]; return e.sw.auth && e.sw.vlan === 40 && e.sw.dacl === 'PRINT' && e.ip === NEW; };

  const api = { DEVICES, HOW, RESULTS, RULES, START, start, edit, walk, login, note, reached, right, port, PROFILES, FACTS, THINGS, PROBES, score, learn, learned, flow, works, ACT, FAULTS, S1, NAC, OLD, NEW };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Ise = api;
})(typeof self !== 'undefined' ? self : this);
