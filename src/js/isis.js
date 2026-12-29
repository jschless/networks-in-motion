/* IS-IS on one link. adjacency() is a message ladder between two routers. lan() plays flooding and the DIS on a LAN, or flooding on
   a point-to-point link, second by second. No drawing code. */
(function (root) {
  const WORD = { 1: 'level 1', 2: 'level 2', 12: 'levels 1 and 2' }, OFFER = { 1: 'level 1 only', 2: 'level 2 only', 12: 'both levels' }, AREA = { same: '49.0001', other: '49.0002' };
  const levels = x => [...String(x)].map(Number), BULK = 170, RETRY = 5;

  /* o = { l1, l2: 1 | 2 | 12, area: 'same' | 'other', mtu: R2's MTU, pad: 'on' | 'off', big: size of R1's LSP on the link, small: size of an unpadded Hello } */
  function adjacency(o) {
    const cfg = { R1: { levels: levels(o.l1), area: AREA.same, mtu: 1500 }, R2: { levels: levels(o.l2), area: AREA[o.area], mtu: +o.mtu } };
    const both = cfg.R1.levels.filter(l => cfg.R2.levels.includes(l)), up = both.filter(l => l === 2 || o.area === 'same');
    const why = up.length ? null : both.length ? 'area' : 'level', padded = o.pad === 'on', giant = padded && cfg.R1.mtu > cfg.R2.mtu;
    const ev = [], st = { R1: 'Down', R2: 'Down' }, names = l => (l.length > 1 ? 'levels 1 and 2' : 'level ' + l[0]);
    const add = (note, x = {}, now = {}) => { Object.assign(st, now); ev.push({ note, ...x, state: { ...st } }); };
    const iih = (from, state, seen, drop, note, now) => add(note, { from, to: from === 'R1' ? 'R2' : 'R1', label: `Hello, ${state}`, short: state, drop, pkt: { kind: 'hello', state, seen } }, now);
    const size = r => (padded ? cfg[r].mtu : o.small);
    const reject = to => { const from = to === 'R1' ? 'R2' : 'R1'; return why === 'level' ? `${from} offers ${OFFER[from === 'R1' ? o.l1 : o.l2]} and ${to} offers ${OFFER[to === 'R1' ? o.l1 : o.l2]}. They have nothing in common` : `Level 1 is the only level both offer, and it needs a common area. ${to} is in ${cfg[to].area} and ${from} in ${cfg[from].area}`; };
    add(`The link comes up. R1 is in area ${cfg.R1.area} and offers ${OFFER[o.l1]}. R2 is in area ${cfg.R2.area} and offers ${OFFER[o.l2]}. ${padded ? 'Both pad their Hellos to the size of their MTU.' : 'Neither pads its Hellos.'}`);
    if (why) {
      const lost = giant ? `R1’s Hello is padded to 1500 bytes and R2 takes ${cfg.R2.mtu}, so R2 drops it unread. A second fault hides behind this one.` : `R2 reads R1’s Hello and drops it. ${reject('R2')}.`;
      iih('R1', 'Down', null, true, lost);
      iih('R2', 'Down', null, true, giant ? `R1 can read R2’s smaller Hello and drops it too. ${reject('R1')}.` : 'R1 drops R2’s Hello for the same reason.');
      add(why === 'area' ? 'No adjacency, and it can stay this quiet for years. Put both routers in one area, or let both offer level 2, which doesn’t ask about areas.' : 'No adjacency, although the link, the addresses and the areas may be perfect. One of the routers has to offer the other’s level.');
    } else if (giant) {
      iih('R1', 'Down', null, true, `R1’s first Hello is padded to 1500 bytes. R2 accepts ${cfg.R2.mtu}, so the frame is dropped at the interface. R2 never knows that R1 exists.`);
      iih('R2', 'Down', null, false, `R2’s Hello is padded only to its own MTU, ${cfg.R2.mtu} bytes, so it fits. R1 now hears R2 and goes to Init.`, { R1: 'Init' });
      iih('R1', 'Init', 'R2', true, 'R1 answers that it hears R2. This Hello is just as large and is lost the same way.');
      iih('R2', 'Down', null, false, 'R2 still says that it hears nobody. So R1 stays in Init for good while R2 shows no neighbor at all. That pair of symptoms means that one direction is broken.');
    } else {
      iih('R1', 'Down', null, false, `R1 says Hello in ${size('R1')} bytes and offers ${OFFER[o.l1]}. R2 finds ${names(up)} acceptable and goes to Init.${o.area === 'other' ? ' The areas differ, which rules out level 1 but not level 2.' : ''}`, { R2: 'Init' });
      iih('R2', 'Init', 'R1', false, 'R2’s Hello names R1, so R1 knows that traffic works in both directions. R1 is Up.', { R1: 'Up' });
      iih('R1', 'Up', 'R2', false, `R1’s next Hello names R2, and R2 is Up too. The adjacency is ${names(up)}. None of these frames had an IP header.`, { R2: 'Up' });
      const cut = o.big > cfg.R2.mtu;
      up.forEach((l, i) => {
        const word = `level ${l}`, first = !i;
        const lsp = (from, note, drop) => add(note, { from, to: from === 'R1' ? 'R2' : 'R1', label: `LSP, ${word}`, short: 'LSP L' + l, drop, pkt: { kind: 'lsp', level: l } });
        const ack = (from, note, now) => add(note, { from, to: from === 'R1' ? 'R2' : 'R1', label: `PSNP, ${word}`, short: 'PSNP L' + l, pkt: { kind: 'psnp', level: l } }, now);
        lsp('R2', first ? `R2 sends its ${word} LSP, its page of the map at that level.` : `Level 2 has a database of its own, so the exchange happens again. R2 sends its ${word} LSP.`);
        ack('R1', first ? 'On a point-to-point link every LSP is acknowledged, with a PSNP that names it.' : 'R1 acknowledges it.', { R1: `Up, ${l === up[0] ? 'L' + l : 'L1 L2'}` });
        lsp('R1', cut ? `R1’s LSP lists ${BULK} prefixes and takes ${o.big} bytes. R2’s MTU is ${cfg.R2.mtu}, so R2 drops it.` : first ? `R1’s LSP lists ${BULK} prefixes and takes ${o.big} bytes. It fits.` : `R1 sends its ${word} LSP.`, cut);
        if (!cut) ack('R2', i === up.length - 1 ? `R2 acknowledges it. Both databases match. ${up.length > 1 ? 'The routers now hold two maps each, one per level.' : up[0] === 2 ? 'This is a backbone link.' : 'Neither router knows anything outside this area yet.'}` : 'R2 acknowledges it.', { R2: `Up, ${l === up[0] ? 'L' + l : 'L1 L2'}` });
      });
      if (cut) { const l = up[up.length - 1];
        add(`No PSNP came back, so R1 sends the LSP again after ${RETRY} seconds, and again after that.`, { from: 'R1', to: 'R2', label: `LSP again, level ${l}`, short: 'LSP again', drop: true, pkt: { kind: 'lsp', level: l } });
        add('Both routers show the neighbor as Up, because the small Hellos still pass. But R2 never gets R1’s LSP, so it has no routes through R1. Padding would have caught this on the first Hello.');
      }
    }
    return { o, cfg, ev, up, why, giant, stuck: !why && !giant && o.big > cfg.R2.mtu };
  }

  /* ---- Flooding on one link. Times in seconds. ---- */
  const RS = ['R1', 'R2', 'R3'], macOf = r => `02:00:00:00:10:0${r[1]}`, AT = 5, HOLD = 30, DISHOLD = 10, DISHELLO = 10 / 3, CSNP = 10;
  /* Highest priority, then highest MAC. */
  const elect = (pri, alive) => [...alive].sort((a, b) => pri[b] - pri[a] || (macOf(b) > macOf(a) ? 1 : -1))[0];
  const list = a => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0]);

  /* o = { link: 'lan' | 'p2p', event: 'ok' | 'loss' | 'dead' | 'raise', pri: { R1, R2, R3 } } */
  function lan(o) {
    const L = o.link === 'lan', on = L ? RS : ['R1', 'R2'], log = [], notes = [], dis = [], db = [], pris = [], dead = [];
    const say = (t, text) => notes.push({ t, text });
    const send = (t, from, kind, x = {}) => log.push({ t, from, kind, to: on.filter(r => r !== from && !dead.some(d => d.id === r && d.t <= t)), lost: [], ...x });
    const pri = { ...o.pri }, D = L ? elect(pri, on) : null;
    pris.push({ t: 0, pri: { ...pri } }); dis.push({ t: 0, id: D });
    const seq = { R1: 0x11, R2: 0x0b, R3: 0x0e }, start = Object.fromEntries(on.map(r => [r + '.00', seq[r]])); if (L) start[D + '.01'] = 4;
    on.forEach(r => db.push({ t: 0, at: r, set: { ...start } }));
    const learn = (t, at, key, n) => db.push({ t, at, set: { [key]: n } });
    /* An LSP from its author reaches everybody except the unlucky ones. n null is a purge. */
    const flood = (t, from, key, n, lost = [], again) => { send(t, from, n === null ? 'purge' : 'lsp', { key, seq: n, lost, again }); if (!again) learn(t, from, key, n); log[log.length - 1].to.filter(r => !lost.includes(r)).forEach(r => learn(t + 0.6, r, key, n)); };
    const hellos = (id, from, to) => { for (let t = from; t < to; t += DISHELLO) send(t, id, 'hello', { hold: DISHOLD }); };
    let end;
    if (!L) {
      on.forEach((r, i) => send(1 + i * 0.8, r, 'hello', { hold: HOLD }));
      say(0, 'Two routers on a point-to-point link. There is no DIS here and no pseudonode. The databases match, and only Hellos cross the link.');
      const lost = o.event === 'loss';
      flood(AT, 'R1', 'R1.00', 0x12, lost ? ['R2'] : []);
      const ack = t => send(t, 'R2', 'psnp', { key: 'R1.00', seq: 0x12, ack: true });
      if (lost) {
        say(AT, 'R1 has a new network, so it writes version 0x12 of its LSP and sends it. The frame is lost. R1 notes that it is owed an acknowledgment.');
        say(AT + RETRY, `No PSNP has come after ${RETRY} seconds, the default on IOS, so R1 sends the same LSP again.`); flood(AT + RETRY, 'R1', 'R1.00', 0x12, [], true);
        say(AT + RETRY + 1.6, 'R2 acknowledges it with a PSNP. The sender noticed the loss, so no periodic list was needed.'); ack(AT + RETRY + 1.6); end = 15;
      } else { say(AT, 'R1 has a new network, so it writes version 0x12 of its LSP and sends it.'); say(AT + 1.6, 'R2 acknowledges it with a PSNP that names the LSP and its version. R1 stops waiting. On a LAN nobody would have answered.'); ack(AT + 1.6); end = 11; }
    } else {
      const rest = on.filter(r => r !== D), U = rest.find(r => r !== 'R1'), top = Math.max(...on.map(r => pri[r])), tie = on.filter(r => pri[r] === top).length > 1;
      const why = tie ? `Of the routers with priority ${top}, it has the highest MAC address` : `It has the highest priority, ${top}`;
      say(0, `${D} is the DIS. ${why}. ${top === 0 ? 'Even priority 0 can win. ' : ''}All three routers are neighbors of each other, and ${D} also writes ${D}.01, an LSP that stands for the LAN itself.`);
      rest.forEach((r, i) => send(1 + i * 0.7, r, 'hello', { hold: HOLD }));
      if (o.event === 'ok' || o.event === 'loss') {
        const lost = o.event === 'loss' ? [U] : [];
        say(2.6, `Every ${CSNP} seconds the DIS multicasts a CSNP, a list of every LSP it holds. Nobody sees a difference, so nobody answers.`); send(2.6, D, 'csnp', { set: { ...start } });
        flood(AT, 'R1', 'R1.00', 0x12, lost); hellos(D, 0.2, 2); hellos(D, 7, 9);
        say(AT, lost.length ? `R1 has a new network and multicasts version 0x12 of its LSP. ${U} misses it. Nobody acknowledges LSPs on a LAN, so R1 can’t know.` : 'R1 has a new network and multicasts version 0x12 of its LSP. One frame reaches everybody. Nobody acknowledges it.');
        const c = 2.6 + CSNP; send(c, D, 'csnp', { set: { ...start, 'R1.00': 0x12 } });
        if (lost.length) {
          say(c, `The next CSNP lists R1’s LSP with version 0x12. ${U} holds 0x11. For ${(c - AT).toFixed(1)} seconds it has computed routes from an old map.`);
          say(c + 1.6, `${U} multicasts a PSNP that lists the version it has. On a LAN a PSNP is a request.`); send(c + 1.6, U, 'psnp', { key: 'R1.00', seq: 0x11 });
          say(c + 3.2, `The DIS sees that ${U} is behind and sends the LSP to the LAN. ${D === 'R1' ? 'This time it arrives.' : 'R1, who wrote it, isn’t needed.'} ${U} is up to date again.`); flood(c + 3.2, D, 'R1.00', 0x12, [], true); end = c + 5.6;
        } else { say(c, 'The next CSNP lists version 0x12. Everybody has it already, so the LAN stays quiet. Silence is the acknowledgment.'); end = c + 2.4; }
      } else if (o.event === 'dead') {
        hellos(D, 0.4, AT); const last = Math.max(...log.filter(e => e.from === D && e.kind === 'hello').map(e => e.t)), t = last + DISHOLD, N = elect(pri, rest), other = rest.find(r => r !== N);
        say(AT, `${D} loses power. The others can’t tell yet. There is no backup DIS, unlike OSPF.`); dead.push({ id: D, t: AT }); dis.push({ t: AT, id: D, gone: true });
        log.forEach(e => { if (e.t > AT) e.to = e.to.filter(r => r !== D); });
        say(t, `${list(rest)} last heard ${D} ${DISHOLD} seconds ago, so its hold time is over. A DIS sends Hellos every 3.3 seconds, so that it is missed three times as fast as the others. ${N} is next in line and becomes the DIS at once.`);
        dis.push({ t, id: N }); send(t, N, 'hello', { hold: DISHOLD, dis: N });
        say(t + 1.6, `${N} writes ${N}.01, a new LSP for the LAN, which lists ${list([N, other].sort())}.`); flood(t + 1.6, N, N + '.01', 1);
        say(t + 3.2, `${list([N, other].sort())} each write a new LSP that points to ${N}.01.`); flood(t + 3.2, N, N + '.00', seq[N] + 1); flood(t + 4.4, other, other + '.00', seq[other] + 1);
        say(t + 5.6, `${N} purges ${D}.01, the old LSP for the LAN. The survivors were neighbors all along, so nothing had to be synchronized. That is why IS-IS gets by without a backup.`); flood(t + 5.6, N, D + '.01', null); end = t + 7.4;
      } else {
        const N = U, p = Math.min(127, top + 10), third = on.find(r => r !== D && r !== N); hellos(D, 0.4, AT);
        say(AT, `You raise ${N}’s priority from ${pri[N]} to ${p}. Its next Hello says so, and everybody compares again.`); pri[N] = p; pris.push({ t: AT, pri: { ...pri } });
        send(AT + 0.6, N, 'hello', { hold: HOLD, dis: D }); const t = AT + 2.2;
        say(t, `${N} takes over from ${D} at once. The DIS role is preemptive. An OSPF DR would have stayed until it failed.`); dis.push({ t, id: N }); send(t, N, 'hello', { hold: DISHOLD, dis: N });
        say(t + 1.6, `The LAN gets a new name, so its LSP has to be written again: ${N} floods ${N}.01.`); flood(t + 1.6, N, N + '.01', 1);
        say(t + 3.2, `${D} purges ${D}.01, which nobody needs any more.`); flood(t + 3.2, D, D + '.01', null);
        say(t + 4.8, `All three write a new LSP that points to ${N}.01. That is five LSPs and new SPF runs for a change of role. A flapping DIS costs more than a wrong one.`); on.forEach((r, i) => flood(t + 4.8 + i * 1.1, r, r + '.00', seq[r] + 1)); end = t + 9.6;
      }
    }
    log.sort((a, b) => a.t - b.t); db.sort((a, b) => a.t - b.t);
    const last = (a, t) => a.filter(x => x.t <= t + 1e-6).pop() || a[0];
    const m = { o, on, log, notes, end, D, macOf,
      dis: t => last(dis, t), pri: t => last(pris, t).pri, note: t => last(notes, t).text, alive: (r, t) => !dead.some(d => d.id === r && d.t <= t + 1e-6),
      /* The LSPs that a router holds, as { 'R1.00': version }. */
      db: (r, t) => { const s = {}; db.filter(x => x.at === r && x.t <= t + 1e-6).forEach(x => Object.entries(x.set).forEach(([k, n]) => { if (n === null) delete s[k]; else s[k] = n; })); return s; },
      fresh: (r, k, t, w = 1.5) => db.some(x => x.at === r && x.t > 0 && k in x.set && x.t <= t + 1e-6 && t - x.t < w), disLog: dis,
      /* Who r still counts as a neighbor: the dead router stays until its hold time ends. */
      sees: (r, t) => on.filter(x => x !== r && (!dead.some(d => d.id === x) || t < (dis.find(d => d.t > AT)?.t ?? Infinity))) };
    m.stale = L && o.event === 'loss' ? CSNP + 2.6 + 3.8 - AT : 0;
    return m;
  }

  const api = { adjacency, lan, elect, macOf, levels, WORD, OFFER, AREA, BULK, AT, HOLD, DISHOLD, CSNP, RETRY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Isis = api;
})(typeof self !== 'undefined' ? self : this);
