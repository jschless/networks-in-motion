/* Link aggregation models: LACP on three cables, a hash that spreads flows, and an MLAG pair that behaves like Cisco vPC. */
(function (root) {
  /* ---- LACP. State bits from IEEE 802.1AX. ---- */
  const BIT = { active: 1, short: 2, aggregate: 4, sync: 8, collecting: 16, distributing: 32, defaulted: 64, expired: 128 };
  const SYS = { S1: '02:00:00:00:01:00', S2: '02:00:00:00:02:00', S3: '02:00:00:00:03:00' };
  const FAULTS = ['none', 'speed', 'vlan', 'key', 'cable'], MODES = ['active', 'passive', 'on'];
  const list = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);
  const s3 = n => (n === 1 ? '' : 's');
  const LINK = [1, 2, 3], far = p => (p.end === 'a' ? 'b' : 'a');

  /* mode1 and mode2 are the two ends. S3, when a cable reaches it, is set up like S2.
     alone: what a port does when no LACPDU arrives. false suspends it, true lets it run by itself. */
  function bundle({ mode1 = 'active', mode2 = 'active', fault = 'none', alone = false } = {}) {
    const mk = (end, i) => {
      const sw = end === 'a' ? 'S1' : i === 3 && fault === 'cable' ? 'S3' : 'S2', num = end === 'a' ? i : sw === 'S3' ? 21 : 10 + i;
      const p = { end, link: i, sw, num, name: 'Gi' + num, mode: end === 'a' ? mode1 : mode2, key: end === 'b' && i === 3 && fault === 'key' ? 2 : 1 };
      p.lacp = p.mode !== 'on'; p.bits = (p.mode === 'active' ? BIT.active : 0) | BIT.aggregate | BIT.defaulted | BIT.expired; p.partner = null; p.need = p.mode === 'active'; p.ref = false;
      if (!p.lacp) p.bits = 0; p.st = p.lacp ? 'looking' : 'static'; p.why = p.lacp ? 'Waiting for an LACPDU' : 'Mode on, so nothing is checked';
      /* The switch compares its own members first. Only S1's VLAN list is wrong, but a slow link is slow at both ends. */
      if (i === 3 && (fault === 'speed' || (fault === 'vlan' && end === 'a'))) { p.st = 'suspended'; p.lacp = p.need = false; p.bits = 0; p.why = fault === 'speed' ? 'Runs at 100 Mb/s, the others at 1 Gb/s' : 'Allowed VLANs differ from the other members'; }
      return p;
    };
    const P = Object.fromEntries(LINK.flatMap(i => [mk('a', i), mk('b', i)]).map(p => [p.end + p.link, p])), all = Object.values(P), peer = p => P[far(p) + p.link], steps = [];
    const copy = () => Object.fromEntries(Object.entries(P).map(([k, p]) => [k, { ...p, partner: p.partner && { ...p.partner } }]));
    const add = (kind, at, note, more = {}) => steps.push({ kind, at, note, before: more.before || copy(), ports: copy(), msgs: [], ...more });
    const who = f => [...new Set(all.filter(f).map(p => p.sw))], isOn = who(p => p.mode === 'on'), odd = all.filter(p => p.st === 'suspended');
    const intro = [];
    if (odd.length) intro.push(fault === 'speed' ? 'The third cable came up at 100 Mb/s. Each switch compares its own members first, so both suspend that port.' : 'S1’s Gi3 allows other VLANs than Gi1 and Gi2. S1 compares its own members first and suspends Gi3.');
    if (isOn.length) intro.push(`${list(isOn)} use${isOn.length > 1 ? '' : 's'} mode on. ${odd.some(p => isOn.includes(p.sw)) ? 'The other ports carry' : 'Every port carries'} traffic at once, and ${isOn.length > 1 ? 'they never ask' : isOn[0] + ' never asks'} who is at the far end.`);
    if (intro.length) add('check', 0, intro.join(' '));

    const act = p => (p.bits & BIT.active) > 0, matches = (q, p) => q && q.sys === SYS[p.sw] && q.key === p.key && q.port === p.num;
    /* One aggregator per channel group. Its first good port decides which partner system and key the others must match. */
    const select = sw => { for (const key of new Set(all.filter(p => p.sw === sw).map(p => p.key))) {
      const g = all.filter(p => p.sw === sw && p.key === key && p.lacp && p.partner), r = g[0];
      for (const p of g) { const same = p.partner.sys === r.partner.sys && p.partner.key === r.partner.key;
        if (same) { if (p.st === 'looking') { p.st = 'waiting'; p.why = 'Partner heard, settling for 2 seconds'; } }
        else { p.st = 'suspended'; p.why = p.partner.sys !== r.partner.sys ? `Partner system is ${Object.keys(SYS).find(s => SYS[s] === p.partner.sys)}, the bundle’s is ${Object.keys(SYS).find(s => SYS[s] === r.partner.sys)}` : `Partner key is ${p.partner.key}, the bundle’s is ${r.partner.key}`; } } } };
    let round = 0, clock = 0, synced = false;
    for (let guard = 0; guard < 20; guard++) {
      const send = all.filter(p => p.lacp && p.need && (act(p) || p.partner && p.partner.bits & BIT.active));
      if (send.length) {
        const before = copy(), msgs = send.map(p => ({ link: p.link, from: p.name, to: peer(p).name, pdu: { sys: SYS[p.sw], key: p.key, port: p.num, bits: p.bits, partner: p.partner && { ...p.partner } }, heard: peer(p).lacp, end: p.end }));
        send.forEach(p => (p.need = false));
        for (const m of msgs) { const p = P[(m.end === 'a' ? 'b' : 'a') + m.link], d = m.pdu; if (!p.lacp) continue;
          p.partner = { sys: d.sys, key: d.key, port: d.port, bits: d.bits }; p.bits &= ~(BIT.defaulted | BIT.expired);
          /* Sync counts only if the partner has our details right. */
          p.agreed = matches(d.partner, p) && !!(d.bits & BIT.sync);
          const mask = BIT.active | BIT.short | BIT.aggregate | BIT.sync;
          if (!matches(d.partner, p) || (d.partner.bits & mask) !== (p.bits & mask)) p.need = true; }
        for (const s in SYS) select(s);
        for (const p of all) if (p.st === 'synced' && p.agreed) { p.st = 'bundled'; p.why = 'Same partner system and key as the others'; p.bits |= BIT.collecting | BIT.distributing; p.need = true; }
        const names = list([...new Set(send.map(p => p.sw))]), many = new Set(send.map(p => p.sw)).size > 1, now = all.filter(p => p.st === 'bundled'), was = Object.values(before).filter(p => p.st === 'bundled').length, deaf = msgs.filter(m => !m.heard);
        let note;
        if (!round) note = `${names} send${many ? '' : 's'} an LACPDU on ${send.some(p => p.link === 3) ? 'every cable' : 'the good cables'}. Each names the sender’s system ID, key and port. The partner half is still empty.` + (deaf.length === msgs.length ? ' Nobody at the far end runs LACP on these ports, so nothing answers.' : '');
        else if (!synced) note = `${names} answer${many ? '' : 's'}, now with the partner half filled in. Each switch can read who is on every cable.`;
        else if (now.length > was) note = `${list(LINK.filter(i => now.some(p => p.link === i)).map(i => 'Gi' + i))} and their far ends are in sync both ways, so they collect and distribute. They carry traffic from here.`;
        else note = `${names} send${many ? '' : 's'} one more LACPDU to confirm. From now on one goes out every 30 seconds, and three missed ones remove the port.`;
        const third = all.find(p => p.end === 'a' && p.link === 3);
        if (round && !synced && third.st === 'suspended' && third.partner) note += fault === 'cable' ? ' The one on Gi3 comes from another system ID, S3’s.' : ' The one on Gi3 carries key 2, the others key 1.';
        add('pdu', clock, note, { before, msgs }); round++;
        continue;
      }
      const wait = all.filter(p => p.st === 'waiting');
      if (wait.length) {
        const before = copy(); clock = 2; synced = true; wait.forEach(p => { p.st = 'synced'; p.bits |= BIT.sync; p.need = true; p.why = 'In sync, waiting for the partner to agree'; if (p.agreed) { p.st = 'bundled'; p.bits |= BIT.collecting | BIT.distributing; } });
        const bad = all.filter(p => p.end === 'a' && p.st === 'suspended' && p.partner);
        add('wait', clock, `Two seconds pass, so that ports which come up together join together. ${list([...new Set(wait.map(p => p.sw))])} set${new Set(wait.map(p => p.sw)).size > 1 ? '' : 's'} the synchronization bit on ports that match.${bad.length ? ` S1 leaves it off on Gi3: ${fault === 'cable' ? 'one bundle can’t end on two systems' : 'one bundle can’t have two partner keys'}.` : ''}`, { before });
        continue;
      }
      const dead = all.filter(p => p.lacp && p.bits & BIT.expired);
      if (dead.length) {
        const before = copy(); clock = 3; dead.forEach(p => { p.bits &= ~BIT.expired; p.st = alone ? 'alone' : 'suspended'; p.why = 'No LACPDU received' + (alone ? ', runs as a single port' : ''); });
        const quiet = all.every(p => p.mode === 'passive' || !p.lacp) && mode1 === 'passive' && mode2 === 'passive';
        add('timeout', clock, `${quiet ? 'Both ends are passive. Each waits for the other to speak first, and after three seconds they stop waiting.' : `Three seconds without an LACPDU on ${dead.length > 3 ? 'any port' : list(dead.map(p => p.name))}.`} ${alone ? `Standalone mode is allowed, so ${dead.length === 1 ? 'it becomes a separate port' : 'they become separate ports'} for spanning tree to handle.` : `The switch suspends ${dead.length === 1 ? 'it' : 'them'}, because a port that should be in a bundle but has no partner isn’t safe to use.`}`, { before });
        continue;
      }
      break;
    }
    const t = traffic(P);
    const res = judge(P, t);
    add('frames', clock, res.text, { flows: t.flows });
    if (t.copies.length) add('copies', clock, t.text, { hops: t.copies });
    return { steps, ports: P, ...res, traffic: t };
  }

  /* What each switch treats as one port: a bundle is one interface, a standalone port is one interface. */
  const faces = (P, sw) => { const out = {}; for (const p of Object.values(P)) if (p.sw === sw) { const k = p.st === 'bundled' || p.st === 'static' ? 'Po' + p.key : p.st === 'alone' ? p.name : null; if (k) (out[k] ||= []).push(p); } return Object.values(out); };
  /* S1 is the spanning tree root. A bundle sends its BPDU on one member, so the far end hears one only there. */
  function tree(P) {
    const role = new Map(), S1 = faces(P, 'S1'), heard = new Set(S1.map(f => 'b' + f[0].link));
    S1.forEach(f => f.forEach(p => role.set(p, 'forwarding')));
    for (const sw of ['S2', 'S3']) { let rootPort = false; for (const f of faces(P, sw)) { const hears = f.some(p => heard.has('b' + p.link)), r = hears && rootPort ? 'discarding' : 'forwarding'; if (hears) rootPort = true; f.forEach(p => role.set(p, r)); } }
    return role;
  }
  function traffic(P) {
    const role = tree(P), up = p => role.get(p) === 'forwarding', flows = [];
    const open = sw => faces(P, sw).filter(f => up(f[0]));
    for (const [from, to] of [['S1', 'S2'], ['S2', 'S1']]) {
      const f = open(from).sort((a, b) => b.length - a.length)[0]; if (!f) continue;
      for (let i = 0; i < 3; i++) { const p = f[i % f.length], q = P[far(p) + p.link]; flows.push({ from: p.name, to: q.name, link: p.link, dir: from, n: i, lost: !up(q) || q.sw !== to, why: q.sw !== to ? 'wrong switch' : !up(q) ? 'port closed' : '' }); }
    }
    /* A broadcast from each side. Copies that come back, or arrive twice, mean the two ends disagree about what is one link. */
    const spread = from => { const other = from === 'S1' ? 'S2' : 'S1', hops = []; let live = open(from).map(f => f[0]), n = 0, back = 0, got = 0;
      while (live.length && n < 5) { const next = [];
        for (const p of live) { const q = P[far(p) + p.link]; if (q.sw === 'S3') continue; const ok = up(q); hops.push({ from: p.name, to: q.name, link: p.link, round: n, lost: !ok }); if (!ok) continue; q.sw === from ? back++ : got++;
          const mine = faces(P, q.sw).find(f => f.includes(q)); open(q.sw).filter(f => f !== mine && !f.includes(q)).forEach(f => next.push(f[0])); }
        live = next; n++; }
      return { from, other, hops, back, got }; };
    const a = spread('S1'), b = spread('S2'), worst = [a, b].sort((x, y) => y.back + y.got - (x.back + x.got))[0], bad = worst.back || worst.got > 1;
    return { flows, role, spread: [a, b], copies: bad ? worst.hops : [], text: bad ? `One broadcast enters at ${worst.from}. ${worst.back ? `${worst.other} floods it back on its other ports, and ${worst.back} cop${worst.back === 1 ? 'y returns' : 'ies return'}. ${worst.from} now sees its own hosts’ addresses arrive from ${worst.other}.` : `${worst.other} receives ${worst.got} copies of it.`} With a second path between the switches, this can become a storm.` : '' };
  }
  function judge(P, t) {
    const all = Object.values(P), S1 = all.filter(p => p.end === 'a'), inUse = S1.filter(p => p.st === 'bundled' || p.st === 'static'), lost = t.flows.filter(f => f.lost), out = t.flows.length;
    const third = P.a3, w = p => ({ suspended: 'suspended', alone: 'on its own' }[p.st]);
    if (!out) return { verdict: 'down', text: 'No port carries traffic. The link is down, which someone will notice and fix.' };
    if (t.copies.length) return { verdict: 'loop', text: `The two ends disagree about the cables between them. ${['S1', 'S2'].map(s => { const f = faces(P, s); return `${s} sees ${f.length} link${s3(f.length)}`; }).join(' and ')}. ${lost.length ? 'Some flows between A and B are lost' : 'Flows between A and B arrive'}. Now watch a broadcast.` };
    if (lost.length) { const by = [...new Set(lost.map(f => f.dir))], one = by[0], n = lost.filter(f => f.dir === one).length, wrong = lost[0].why === 'wrong switch';
      return { verdict: 'blackhole', text: `${one} hashes flows onto ${{ 2: 'both ports', 3: 'all three ports' }[faces(P, one)[0].length]} in its bundle. ${wrong ? 'The one on Gi3 reaches S3, which has no path to B, and is lost.' : n === 3 ? `The far end keeps those ports closed, so every flow from ${one} is lost.` : `The far end keeps ${lost[0].to} closed, so the flow on ${lost[0].from} is lost.`} On ${one} the bundle still shows as up.` }; }
    const n = inUse.length;
    if (!n) { const s2 = LINK.filter(i => P['a' + i].st === 'alone' && P['b' + i].st === 'alone' && P['b' + i].sw === 'S2').length;
      return { verdict: 'single', text: `There is no bundle. S1 and S2 have ${s2} separate links between them, spanning tree sees them all, and it blocks all but one. Traffic gets through, at the speed of one link.${P.b3.sw === 'S3' ? ' Gi3 is an ordinary link to S3.' : ''}` }; }
    if (n === 3) return { verdict: 'good', text: `All three members carry flows, and ${P.a1.mode === 'on' ? 'nobody checked the cabling. It works only because the cabling is right' : 'both ends agreed on every one of them'}.` };
    return { verdict: 'partial', text: `Gi1 and Gi2 carry the traffic. Gi3 is ${w(third)}: ${third.why[0].toLowerCase() + third.why.slice(1)}. The mistake costs a third of the capacity, and nothing is lost.` };
  }

  /* ---- Hashing. An example, not any vendor's real function. ---- */
  const SERVER = { ip: '10.0.10.100', mac: '02:00:00:00:10:64' }, GW = '02:00:00:00:10:fe';
  const host = (n, port = 50000 + n) => ({ smac: '02:00:00:00:10:' + n.toString(16).padStart(2, '0'), dmac: SERVER.mac, src: '10.0.10.' + n, dst: SERVER.ip, sport: port, dport: 443, want: 400 });
  const SETS = {
    many: { name: 'eight clients', flows: [11, 12, 13, 14, 15, 16, 17, 18].map(n => host(n)) },
    few: { name: 'three clients', flows: [11, 19, 27].map((n, i) => host(n, 51000 + 7 * i)) },
    router: { name: 'eight clients behind a router', flows: [11, 12, 13, 14, 15, 16, 17, 18].map(n => ({ ...host(n), smac: GW, src: '10.0.20.' + n })) },
    pair: { name: 'one client with eight sessions', flows: [0, 1, 2, 3, 4, 5, 6, 7].map(i => host(11, 50011 + i)) },
    big: { name: 'one large copy', flows: [{ ...host(11), want: 4000 }] } };
  const INPUTS = { mac: 'source MAC', ip: 'source and destination IP', port: 'IPs and ports' };
  const bytes = { mac: f => f.smac.split(':').map(x => parseInt(x, 16)), ip: f => [...f.src.split('.'), ...f.dst.split('.')].map(Number), port: f => [...bytes.ip(f), f.sport >> 8, f.sport & 255, f.dport >> 8, f.dport & 255] };
  /* XOR every input byte, keep the low three bits as one of eight buckets, and deal the buckets out to the members that are up. */
  function pick(f, by, up) { const x = bytes[by](f).reduce((a, b) => a ^ b, 0), bucket = x & 7; return { x, bucket, member: up.length ? up[bucket % up.length] : null }; }
  const CAP = 1000;
  function spreadFlows(set, by, up) {
    const flows = SETS[set].flows.map((f, i) => ({ ...f, n: i + 1, ...pick(f, by, up) })), load = Object.fromEntries([1, 2, 3, 4].map(m => [m, flows.filter(f => f.member === m)]));
    /* Flows on a full member share it equally. All flows in a set want the same rate. */
    for (const m in load) { const want = load[m].reduce((a, f) => a + f.want, 0); load[m] = { flows: load[m].map(f => f.n), want, got: Math.min(CAP, want) }; for (const f of flows) if (f.member === +m) f.got = f.want * (load[m].got / want); }
    return { flows, load, want: flows.reduce((a, f) => a + f.want, 0), got: Object.values(load).reduce((a, l) => a + l.got, 0) };
  }

  /* ---- MLAG, with the behavior of Cisco vPC. N1 is the primary. ---- */
  const FAILS = ['none', 'member', 'keepalive', 'peerlink', 'primary', 'split'];
  /* What is true after each fault, in order. split loses the keepalive first and the peer link second. */
  function mlag(fail) {
    const f = { member: ['member'], keepalive: ['keepalive'], peerlink: ['peerlink'], primary: ['primary'], split: ['keepalive', 'peerlink'], none: [] }[fail], states = [];
    const s = { up: { N1: true, N2: true }, peerlink: true, keepalive: true, member: { N1: true, N2: true }, port: { N1: true, N2: true }, role: { N1: 'primary', N2: 'secondary' } };
    const snap = () => JSON.parse(JSON.stringify(s)); states.push(snap());
    for (const x of f) {
      if (x === 'member') s.member.N1 = false; else if (x === 'primary') { s.up.N1 = s.peerlink = s.keepalive = s.member.N1 = s.port.N1 = false; } else s[x] = false;
      states.push(snap());
      if (!s.peerlink) { /* The secondary lost its peer link. The keepalive decides what it concludes. */
        if (s.keepalive) s.port.N2 = false; else s.role.N2 = 'primary'; states.push(snap()); }
    }
    return states;
  }
  const other = n => (n === 'N1' ? 'N2' : 'N1'), usable = (s, n) => s.up[n] && s.member[n] && s.port[n];
  /* Two single-homed servers, P on N1 and Q on N2. H sits behind the access switch. */
  const HOME = { P: 'N1', Q: 'N2' };
  function path(s, from, to, hash = 0) {
    if (from === 'H') { const m = ['N1', 'N2'].filter(n => usable(s, n)); if (!m.length) return { hops: ['H', 'A'], ok: false, why: 'the access switch has no member left' };
      const n = m[hash % m.length], home = HOME[to]; if (n === home) return { hops: ['H', 'A', n, to], ok: true };
      return s.peerlink ? { hops: ['H', 'A', n, home, to], ok: true } : { hops: ['H', 'A', n], ok: false, why: s.up[home] ? `${n} has no path to ${home}` : `${home} is down` }; }
    const n = HOME[from]; if (!s.up[n]) return { hops: [from], ok: false, why: n + ' is down' };
    if (usable(s, n)) return { hops: [from, n, 'A', 'H'], ok: true };
    /* A frame from the peer link leaves on a vPC port only because the peer's own port is down. */
    if (s.peerlink && usable(s, other(n))) return { hops: [from, n, other(n), 'A', 'H'], ok: true };
    return { hops: [from, n], ok: false, why: `${n} can’t reach A` };
  }
  const talks = s => [['P', 0], ['P', 1], ['Q', 0], ['Q', 1]].map(([to, h]) => { const out = path(s, 'H', to, h), back = path(s, to, 'H'); return { to, h, via: out.hops[2] || null, out, back, ok: out.ok && back.ok }; });

  const api = { BIT, SYS, FAULTS, MODES, LINK, bundle, faces, tree, SETS, INPUTS, SERVER, CAP, pick, spreadFlows, FAILS, HOME, mlag, usable, path, talks };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Lag = api;
})(typeof self !== 'undefined' ? self : this);
