/* Multicast. tree() runs PIM sparse mode or SSM on six routers, one message or data packet at a time.
   snoop() runs IGMP on the last switch, second by second. No drawing code.
   The PIM rules follow RFC 7761: macros such as inherited_olist and Update_SPTbit keep their meaning here.
   Reverse paths come from an ordinary unicast shortest path that knows nothing about multicast. */
(function (root) {
  const S = '10.0.1.10', ASM = '239.1.1.1', SSM = '232.1.1.1', ROUTERS = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'], LAST = { A: 'R4', B: 'R5' }, HOST = { S: '10.0.1.10', A: '10.0.4.10', B: '10.0.5.10' };
  /* The backup link is up and carries unicast, but nobody enabled PIM on it. */
  const LINKS = [['R1', 'R2'], ['R1', 'R3'], ['R2', 'R3'], ['R2', 'R4'], ['R3', 'R5'], ['R4', 'R6'], ['R5', 'R6'], ['R1', 'R5']], BACKUP = 'R1-R5';
  const PORT = { R1: { S: 'Gi0/0', R2: 'Gi0/1', R3: 'Gi0/2', R5: 'Gi0/3' }, R2: { R1: 'Gi0/1', R4: 'Gi0/2', R3: 'Gi0/3' }, R3: { R1: 'Gi0/1', R5: 'Gi0/2', R2: 'Gi0/3' }, R4: { A: 'Gi0/0', R2: 'Gi0/1', R6: 'Gi0/2' }, R5: { B: 'Gi0/0', R3: 'Gi0/1', R6: 'Gi0/2', R1: 'Gi0/3' }, R6: { R4: 'Gi0/1', R5: 'Gi0/2' } };
  const linkId = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`), loop = r => `10.255.0.${r[1]}`;
  const addr = (r, peer) => (peer in HOST ? `10.0.${{ S: 1, A: 4, B: 5 }[peer]}.1` : `10.0.${[r[1], peer[1]].sort().join('')}.${r[1]}`);
  const ipNum = a => a.split('.').reduce((n, x) => n * 256 + +x, 0);
  /* The low 23 bits of the group go into the MAC address. Five bits are lost. */
  const groupMac = g => { const b = g.split('.').map(Number); return ['01', '00', '5e', ...[b[1] & 127, b[2], b[3]].map(x => x.toString(16).padStart(2, '0'))].join(':'); };

  /* Shortest unicast paths from every router to one destination: { router: next hop }. A tie goes to the higher neighbor address. */
  function unicast(dest, cost) {
    const dist = { [dest]: 0 }, open = new Set(ROUTERS), next = {};
    while (open.size) {
      const r = [...open].filter(x => x in dist).sort((a, b) => dist[a] - dist[b])[0]; if (!r) break; open.delete(r);
      for (const [a, b] of LINKS) { const o = a === r ? b : b === r ? a : null; if (o && dist[r] + cost(linkId(a, b)) < (dist[o] ?? Infinity)) dist[o] = dist[r] + cost(linkId(a, b)); }
    }
    for (const r of ROUTERS) if (r !== dest) next[r] = LINKS.filter(l => l.includes(r)).map(l => (l[0] === r ? l[1] : l[0])).filter(o => dist[o] + cost(linkId(r, o)) === dist[r]).sort((a, b) => ipNum(addr(b, r)) - ipNum(addr(a, r)))[0];
    return { dist, next };
  }

  /* o = { rp: 'R2' | 'R3' | 'R6', who: 'AB' | 'A' | 'B' | 'none', mode: 'switch' | 'stay' | 'ssm', fault: 'none' | 'reach' | 'mismatch' | 'move' | 'pim' } */
  function tree(o) {
    const ssm = o.mode === 'ssm', G = ssm ? SSM : ASM, RP = o.rp, rpa = loop(RP), who = o.who === 'none' ? [] : [...o.who];
    const cost = id => (id === BACKUP ? (o.fault === 'move' ? 1 : 100) : 10), pim = (a, b) => { const id = linkId(a, b); return id !== BACKUP && !(o.fault === 'pim' && id === 'R1-R3'); };
    /* R1 is the router that disagrees about the RP. */
    const rpOf = r => (o.fault === 'mismatch' && r === 'R1' ? (RP === 'R2' ? 'R3' : 'R2') : RP), known = r => o.fault !== 'reach' || r === RP;
    const toS = unicast('R1', cost), toRP = Object.fromEntries(ROUTERS.map(r => [r, unicast(r, cost)]));
    const rpfS = r => (r === 'R1' ? 'S' : toS.next[r]), rpfRP = r => (r === rpOf(r) || !known(r) ? null : toRP[rpOf(r)].next[r]);
    const nbr = (r, x) => (x && x !== 'S' && pim(r, x) ? x : null), isRP = r => !ssm && rpOf(r) === r;
    const route = (from, to) => { const p = [from]; while (p[p.length - 1] !== to) p.push(toRP[to].next[p[p.length - 1]]); return p; };

    /* starOil: who joined the shared tree here. sgOil: who joined the source tree. rpt: who pruned this source off the shared tree. */
    const st = Object.fromEntries(ROUTERS.map(r => [r, { starOil: [], sgOil: [], rpt: [], kat: false, spt: false, sent: { star: false, sg: false, rpt: false }, stuck: {}, registering: false }]));
    const inhRpt = r => st[r].starOil.filter(x => !st[r].rpt.includes(x)), inherited = r => [...new Set([...inhRpt(r), ...st[r].sgOil])];
    const wantStar = r => !ssm && st[r].starOil.length > 0, wantSg = r => st[r].sgOil.length > 0 || (st[r].kat && inherited(r).length > 0);
    const wantRpt = r => wantStar(r) && !isRP(r) && (inhRpt(r).length === 0 || (st[r].spt && nbr(r, rpfS(r)) !== nbr(r, rpfRP(r))));
    const hasSg = r => wantSg(r) || (r === 'R1' && st.R1.registering);
    const view = () => Object.fromEntries(ROUTERS.map(r => { const x = st[r]; return [r, {
      star: wantStar(r) ? { iif: isRP(r) ? null : rpfRP(r), up: isRP(r) ? null : nbr(r, rpfRP(r)), oil: [...x.starOil], rp: known(r) } : null,
      sg: hasSg(r) || (x.spt && r === 'R1') ? { iif: rpfS(r), up: nbr(r, rpfS(r)), oil: inherited(r).filter(y => y !== rpfS(r)), spt: x.spt, reg: r === 'R1' && x.registering } : x.rpt.length ? { rptOnly: true, iif: rpfRP(r), oil: inhRpt(r) } : null, rpt: [...x.rpt] }]; }));
    const ev = [], told = new Set(), first = k => !told.has(k) && !!told.add(k);
    const push = e => ev.push({ dur: 3, ...e, after: view() });
    const tag = k => (k === 'star' ? `(*, ${G})` : `(${S}, ${G})`), and = l => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : l[0]), port = (r, x) => PORT[r][x];

    /* ---- Control messages, hop by hop ---- */
    function settle(r) {
      const x = st[r];
      for (const [k, want, via] of [['star', wantStar(r) && !isRP(r), rpfRP(r)], ['sg', wantSg(r) && r !== 'R1', rpfS(r)]]) {
        if (want === x.sent[k]) continue;
        const up = nbr(r, via);
        if (!up) { if (want && !x.stuck[k]) { x.stuck[k] = true; push({ kind: 'stuck', phase: 'stuck', at: r, what: k, note: stuckNote(r, k, via) }); } continue; }
        x.sent[k] = want; send(r, up, want ? 'join' : 'prune', k);
      }
      const p = wantRpt(r), up = nbr(r, rpfRP(r));
      if (x.sent.star && up && p !== x.sent.rpt) { x.sent.rpt = p; send(r, up, p ? 'prune' : 'join', 'rpt'); }
    }
    function stuckNote(r, k, via) {
      if (k === 'star' && !known(r)) return `${r} has a receiver, so it needs a path to the RP, ${rpa}. Its unicast table has no route to that address, so there is no reverse path and no Join. ${r} keeps a (*, ${G}) entry with an empty incoming interface.`;
      const to = k === 'star' ? `the RP, ${rpa},` : `the source, ${S},`, why = linkId(r, via) === BACKUP ? 'the backup link' : `its link to ${via}`;
      return `${r}’s best unicast route to ${to} uses ${why}, and PIM has no neighbor there. ${r} has nobody to send a Join to, so it can’t build this branch. A ping to ${k === 'star' ? rpa : S} still works.`;
    }
    function send(r, up, op, k) {
      const u = st[up]; let note; const via = port(r, up), got = port(up, r), had = wantStar(up) || wantSg(up);
      const list = k === 'star' ? 'starOil' : k === 'sg' ? 'sgOil' : 'rpt', add = k === 'rpt' ? op === 'prune' : op === 'join', on = !add && u[list].includes(r);
      if (add) { if (!u[list].includes(r)) u[list].push(r); } else u[list] = u[list].filter(x => x !== r);
      if (k === 'star') {
        note = first('star') ? `The shared tree starts at the RP, so ${r} looks up ${rpa} in its unicast table. The way there is ${via}, so the (*, ${G}) Join goes out there to ${up}. ${up} adds ${got} to its outgoing interfaces.` : `${r} sends its own (*, ${G}) Join toward the RP, to ${up}. ${up} adds ${got}.`;
        note += up === RP ? ` ${up} is the RP, so this branch is complete.` : had ? ` ${up} was already on the tree, so the Join stops here.` : '';
      } else if (k === 'sg' && op === 'join') {
        note = (ssm ? (first('sg') ? `The report named the source, so ${r} needs no RP. It looks up ${S} in its unicast table and sends an (S,G) Join out of ${via} to ${up}.` : `${r} does the same: the source is behind ${up}, so the (S,G) Join goes there.`)
          : isRP(r) ? `The RP now knows the source. It looks up ${S} and sends an (S,G) Join out of ${via} to ${up}, so that the stream can arrive without the Register tunnel.`
            : Object.values(LAST).includes(r) && st[r].kat && first('spt' + r) ? `${r} read the source address, ${S}, in the first packet. By default it now leaves the shared tree, so it sends an (S,G) Join out of ${via} toward the source, to ${up}.`
              : `${r} passes the (S,G) Join on toward the source, to ${up}.`) + (up === 'R1' ? ` ${up} is next to the source, so the branch is complete.` : had && u.sent.sg ? ` ${up} already gets this source, so the Join stops here.` : '');
      } else if (k === 'sg') note = `${r} has nobody left who needs this source from it, so it sends an (S,G) Prune to ${up}. ${up} removes ${got}${on ? '' : ', which it had already done'}.`;
      else note = op === 'prune' ? (first('rpt') ? `The two trees reach ${r} on different interfaces: the source tree from ${rpfS(r)}, the shared tree from ${up}. ${r} sends ${up} a Prune with the RPT bit. It means: keep me on the shared tree, but without source ${S}.` : `${r} also gets this source over its own source tree now, so it prunes the source off the shared tree toward ${up}.`) : `${r} asks ${up} to send this source over the shared tree again.`;
      push({ kind: op, phase: op === 'prune' ? 'prune' : k === 'star' ? 'join' : ssm ? 'join' : isRP(r) || st[r].forRP ? 'native' : 'switch', from: r, to: up, what: k, note, pkt: { kind: op, from: r, to: up, what: k, G, rp: rpa } });
      if (k === 'sg' && op === 'join' && (isRP(r) || st[r].forRP)) u.forRP = true;
      settle(up);
    }

    /* The routers that one receiver's copy went through, from the last one back to R1. */
    const way = (hops, w) => { const p = []; let x = w; while (x !== 'S' && p.length < 12) { const h = hops.find(y => y.to === x && y.end !== 'rpf' && y.end !== 'spare' && y.end !== 'refused'); if (!h) break; if (h.path) { p.tunnel = true; p.push(...h.path.slice(0, -1).reverse()); x = 'S'; } else { if (h.from !== 'S') p.push(h.from); x = h.from; } } return p; };

    /* ---- One data packet. Each copy moves one hop per unit of time ---- */
    let n = 0; const wantSwitch = [];
    function packet() {
      n++; const hops = [], q = [], got = { A: 0, B: 0 }; let stop = false, wrong = false, changed = false;
      const put = (from, to, t, ttl, more = {}) => { const h = { from, to, a: t, b: t + 1, ttl, ...more }; hops.push(h); q.push(h); };
      const out = (r, list, iif, t, ttl) => { for (const x of list.filter(y => y !== iif)) put(r, x, t, ttl - 1); };
      put('S', 'R1', 0, 16);
      while (q.length) {
        q.sort((a, b) => a.b - b.b); const h = q.shift(), r = h.to, x = st[r];
        if (hops.length > 60) throw new Error('loop');
        if (r in got) { got[r]++; h.end = 'host'; continue; }
        if (h.reg) { /* The RP takes the packet out of the Register. A router that isn’t the RP refuses. */
          h.end = 'rp';
          if (!isRP(r) || rpOf('R1') !== RP) { stop = wrong = true; h.end = 'refused'; continue; }
          if (x.spt || !inherited(r).length) stop = true;
          if (inherited(r).length && !x.kat) { x.kat = true; changed = true; }
          if (!x.spt) out(r, inhRpt(r), null, h.b, h.ttl); else h.end = 'spare';
          continue;
        }
        if (r === 'R1') {
          if (!x.kat) { x.kat = true; }
          if (!ssm && !x.stopped && known('R1')) { if (!x.registering) { x.registering = true; changed = true; } }
          x.spt = true; out(r, inherited(r), 'S', h.b, h.ttl);
          if (x.registering) { const p = route('R1', rpOf('R1')); hops.push({ from: 'R1', to: rpOf('R1'), path: p, a: h.b, b: h.b + p.length - 1 + 0.5, ttl: h.ttl - 1, reg: true }); q.push(hops[hops.length - 1]); }
          continue;
        }
        const iif = h.from, atS = iif === rpfS(r), atRP = !ssm && !isRP(r) && iif === rpfRP(r);
        if (atS && x.sent.sg) x.kat = true;
        if (atS && wantSg(r) && !x.spt && (ssm || rpfS(r) !== rpfRP(r) || !inhRpt(r).length || nbr(r, rpfS(r)) === nbr(r, rpfRP(r)))) { x.spt = true; changed = true; }
        if (atS && x.spt) out(r, inherited(r), iif, h.b, h.ttl);
        else if (atRP && !x.spt) { out(r, inhRpt(r), iif, h.b, h.ttl);
          if (o.mode === 'switch' && !x.switched && Object.keys(LAST).some(k => LAST[k] === r && x.starOil.includes(k))) { x.switched = true; wantSwitch.push(r); changed = true; } }
        else h.end = 'rpf';
      }
      const reg = hops.find(h => h.reg), rpf = hops.filter(h => h.end === 'rpf'), ok = who.filter(w => got[w]), no = who.filter(w => !got[w]), end = Math.max(...hops.map(h => h.b));
      const m = { n, hops, got, stop, wrong, reg: !!reg, end, on: Object.fromEntries(who.map(w => [w, !got[w] ? 'none' : way(hops, w).every(x => st[x].spt) && !way(hops, w).tunnel ? 'source' : 'shared'])) };
      push({ kind: 'data', phase: reg ? 'register' : 'data', data: m, dur: Math.max(3, end * 0.9 + 0.6), note: dataNote(m, reg, rpf, ok, no) });
      return { ...m, changed };
    }
    function dataNote(m, reg, rpf, ok, no) {
      let s;
      if (m.n === 1 && ssm) s = `S sends packet 1. R1 ${st.R1.sgOil.length ? 'already has an (S,G) entry, so the packet follows the tree at once' : 'has no (S,G) entry, because no Join arrived, so it drops the packet'}.`;
      else if (m.n === 1 && !reg) s = `S sends packet 1. R1 should tunnel it to the RP, but it has no route to ${rpa}. The packet ends here.`;
      else if (reg && m.wrong) s = `S sends packet ${m.n}. R1 believes the RP is ${rpOf('R1')}, wraps the packet in a Register and sends it there. ${rpOf('R1')} isn’t the RP and refuses it.`;
      else if (reg && m.n === 1) s = `S sends packet 1 without asking anyone. R1 wraps it in a Register, an ordinary unicast packet to the RP. ${!who.length ? `The RP has no receivers, so it drops the packet` : inhRpt(RP).length ? `${RP} unwraps it and sends it down the shared tree` : `${RP} unwraps it, but no Join ever arrived there, so it drops the packet`}.`;
      else if (reg && m.stop) s = `R1 sends packet ${m.n} twice: natively on the new branch and in a Register. The RP gets the native copy first and forwards it. It doesn’t need the tunneled one any more.`;
      else if (reg) s = `Packet ${m.n} still travels inside a Register, because no native copy ever reaches the RP. The RP unwraps every single packet, usually in its CPU.`;
      else if (rpf.length) s = `Packet ${m.n} travels on both trees.`;
      else s = no.length || !who.length ? `Packet ${m.n} goes where the entries lead.` : `Packet ${m.n} needs no tunnel, and no copy is thrown away.`;
      if (rpf.length) s += ` ${rpf[0].to} gets its copy from ${rpfS(rpf[0].to)} and another one from ${rpf[0].from}. Its entry says that this source arrives from ${rpfS(rpf[0].to)}, so the second one fails the reverse path check and is dropped.`;
      if (who.length) s += no.length ? (ok.length ? ` ${ok[0]} gets one copy and ${no[0]} gets nothing.` : ` ${no.length > 1 ? 'Neither A nor B gets' : no[0] + ' doesn’t get'} it.`) : ` ${ok.length > 1 ? 'A and B each get' : ok[0] + ' gets'} exactly one copy.`;
      return s;
    }

    /* ---- The story ---- */
    const off = ssm ? '' : ` The RP for ${G} is ${RP}, at ${rpa}.`;
    const bad = { none: '', reach: ` But that address was never put into the routing protocol, so no other router has a route to it.`, mismatch: ` But R1 was given ${rpOf('R1')} instead.`, move: ' The backup link from R1 to R5 has just become the cheapest path in unicast.', pim: ' But PIM is missing on R1’s interface to R3.' }[o.fault];
    push({ kind: 'hello', phase: 'hello', dur: 3, note: `The routers find each other with PIM Hellos, on every link where PIM is on.${off}${ssm && (o.fault === 'reach' || o.fault === 'mismatch') ? ' The RP is misconfigured, but SSM never uses one.' : bad} There is no tree yet.`, slips: LINKS.filter(([a, b]) => pim(a, b)) });
    for (const w of who) {
      const r = LAST[w], x = st[r]; (ssm ? x.sgOil : x.starOil).push(w);
      const note = ssm ? (first('igmp') ? `${w} wants ${G}, but only from ${S}, and says both in an IGMPv3 report. ${r} creates an (S,G) entry with ${port(r, w)} as an outgoing interface.` : `${w} asks for the same source and group. ${r} creates its own (S,G) entry.`)
        : first('igmp') ? `${w} wants ${G} and says so in an IGMP report. It doesn’t know who sends. ${r} creates a (*, ${G}) entry, where the star means any source, with ${port(r, w)} as an outgoing interface.` : `${w} reports the same group. ${r} creates its own (*, ${G}) entry.`;
      push({ kind: 'igmp', phase: 'igmp', from: w, to: r, note, pkt: { kind: 'igmp', from: w, G, ssm } });
      settle(r);
    }
    for (let round = 0; round < 8; round++) {
      const m = packet(); let act = m.changed || m.stop;
      if (m.reg && !m.wrong && st[RP].kat && !st[RP].sent.sg) settle(RP);
      if (m.stop && st.R1.registering) {
        const rp = rpOf('R1'); st.R1.registering = false; st.R1.stopped = true;
        push({ kind: 'stop', phase: 'register', from: rp, to: 'R1', path: route(rp, 'R1'), pkt: { kind: 'stop', from: rp, G },
          note: m.wrong ? `${rp} answers with a Register-Stop, so R1 stops the tunnel. R1 tries again about once a minute and gets the same answer. The real RP, ${RP}, never learns that a source exists.`
            : inherited(RP).length ? `${rp} gets the stream natively now, so it sends R1 a Register-Stop. R1 ends the tunnel.` : `${rp} has nobody to send this to, so it answers with a Register-Stop. R1 ends the tunnel and checks again about once a minute. The stream stops at R1.` });
      }
      ROUTERS.forEach(settle);
      if (!st.R1.registering || !m.changed) while (wantSwitch.length) { const r = wantSwitch.shift(); st[r].kat = true; settle(r); act = true; }
      if (wantSwitch.length) act = true;
      if (!act || ssm) break;
    }
    const lastData = [...ev].reverse().find(e => e.kind === 'data').data, dead = who.filter(w => !lastData.got[w]);
    const links = Object.fromEntries(who.map(w => [w, lastData.got[w] ? way(lastData.hops, w).length - 1 : null]));
    /* Links between routers on the shortest unicast path from the source. */
    const best = Object.fromEntries(who.map(w => { let c = 0, x = LAST[w]; while (x !== 'R1') { x = toS.next[x]; c++; } return [w, c]; }));
    const longer = who.filter(w => links[w] > best[w]), broken = ROUTERS.filter(x => st[x].stuck.sg), detour = longer.map(w => `${w}’s copies cross ${links[w]} links between routers instead of ${best[w]}`).join(', and ');
    const spare = o.fault === 'move' || o.fault === 'pim' ? ' The link without PIM isn’t on any path in use.' : '';
    const tail = !who.length ? 'With no receivers, nothing flows beyond R1. That is the idea of sparse mode: no Join, no traffic.'
      : dead.length ? endDead() : ssm ? 'Done. One tree per source, always on the shortest path, with no RP, no tunnel and no switch.' + spare
        : lastData.reg ? `This is the final state. The stream arrives, so nobody complains, but ${RP} has to unwrap every packet${longer.length ? `, and ${detour}` : ''}. On R1, show ip mroute gives it away: it still says Registering.`
          : broken.length && who.some(w => lastData.on[w] === 'shared') && o.mode === 'switch' ? `This is the final state. ${broken.join(' and ')} can’t join the source tree. The stream still arrives over the shared tree, so the fault stays hidden${longer.length ? `, and ${detour}` : ''}.`
            : o.mode === 'stay' ? `This is the final state. The last routers never ask for the source tree. ${longer.length ? `The price is a detour past the RP: ${detour}.` : 'Here that costs nothing, because the stream runs along the shortest path anyway.'}`
              : `Done. Each receiver is on the shortest path from the source${lastData.hops.some(h => h.from === RP || h.to === RP) ? '' : ', and the RP no longer carries the stream'}.${spare}`;
    function endDead() {
      const w = and(dead), v = dead.length > 1 ? 'have' : 'has';
      const why = { reach: `every router can ping the others, but nobody can reach ${rpa}. Check show ip rpf ${rpa} first.`, mismatch: `the shared tree and the source meet at different RPs. Compare show ip pim rp mapping on every router.`, move: 'unicast prefers a link without PIM. Compare show ip rpf with show ip pim neighbor.', pim: 'R3 has no PIM neighbor toward the source. Compare show ip rpf with show ip pim neighbor.' }[o.fault];
      return `${w} ${v} no stream: ${why}`;
    }
    push({ kind: 'end', phase: 'end', dur: 1.2, note: tail });
    let t = 0; for (const e of ev) { e.a = t; t += e.dur; e.b = t; }
    return { o, ev, end: t, G, RP, rpa, ssm, who, links, best, rpOf, pim, isRP, rpfS, rpfRP, nbr, known, toS, final: lastData, st, works: who.length > 0 && !dead.length };
  }

  /* ---- The last switch ----
     o = { snoop: 'on' | 'flood' | 'off', querier: 'yes' | 'no', other: 'none' | 'same' | 'mac' }
     Timers are the standard's defaults: a query every 125 s, up to 10 s to answer, and an entry that lives 2 × 125 + 10 = 260 s. */
  const QUERY = 125, RESPONSE = 10, LIFE = 2 * QUERY + RESPONSE, TWIN = '238.129.1.1', SWPORT = { S: 'Gi1/0/1', B: 'Gi1/0/2', C: 'Gi1/0/3', D: 'Gi1/0/4', R1: 'Gi1/0/24' }, PC = ['B', 'C', 'D'];
  function snoop(o) {
    const END = 400, on = o.snoop !== 'off', Q = o.querier === 'yes', wants = { B: ASM, C: null, D: { none: null, same: ASM, mac: TWIN }[o.other] }, log = [], notes = [];
    const say = (t, text) => notes.push({ t, text }), joinAt = { B: 8, D: 24 }, start = 42;
    const two = o.other === 'mac', streams = two ? [ASM, TWIN] : [ASM];
    const report = (t, w) => log.push({ t, kind: 'report', from: w, group: wants[w] });
    report(joinAt.B, 'B'); if (wants.D) report(joinAt.D, 'D');
    if (Q) for (let t = QUERY; t < END; t += QUERY) { log.push({ t, kind: 'query', from: 'R1' }); report(t + 4, 'B');
      /* On a flooding switch D hears B's answer for the same group and stays silent. Snooping hides it, so both answer. */
      if (wants.D && (on || wants.D !== ASM)) report(t + 8, 'D'); }
    log.sort((a, b) => a.t - b.t);
    const last = (w, t) => log.reduce((m, e) => (e.kind === 'report' && e.from === w && e.t <= t + 1e-6 ? e.t : m), -Infinity), member = (w, t) => t - last(w, t) < LIFE - 1e-6;
    /* The switch in this model keeps one entry for each MAC address, so two groups with one MAC share it. */
    const entry = t => (on ? PC.filter(w => wants[w] && member(w, t)) : []), left = t => Math.max(0, Math.round(LIFE - (t - Math.max(...PC.map(w => last(w, t))))));
    const mrouter = Q; /* The router port is learned from its queries and Hellos. */
    const gets = t => { const e = entry(t); return Object.fromEntries(['R1', ...PC].map(w => [w, !on || (w === 'R1' ? mrouter : e.includes(w)) || (!e.length && o.snoop === 'flood')])); };
    const flows = t => (t < start - 1e-6 ? [] : streams), wanted = (w, t) => flows(t).filter(g => g === wants[w]), extra = (w, t) => (gets(t)[w] ? flows(t).filter(g => g !== wants[w]) : []);
    const state = (w, t) => { const f = flows(t).length > 0; if (!f) return 'idle'; const g = gets(t)[w]; return wants[w] ? (g ? (extra(w, t).length ? 'both' : 'ok') : 'lost') : g ? 'junk' : 'quiet'; };

    const mode = { on: 'S1 snoops: it reads IGMP and keeps a list of ports for each group.', flood: 'S1 snoops, but floods any group that it has no entry for.', off: 'Snooping is off, so S1 treats multicast like a broadcast.' }[o.snoop];
    say(0, `${mode} ${Q ? 'R1 runs PIM on this VLAN, so it also asks every 125 seconds who still wants what.' : 'No router runs multicast here and nobody sends queries.'}`);
    say(joinAt.B, `B’s video program starts, so B sends an IGMP report for ${ASM}. ${on ? `S1 adds B’s port, ${SWPORT.B}, to the entry for ${groupMac(ASM)}, and the entry will live for ${LIFE} seconds.` + (Q ? '' : ' With no router port, S1 has nobody to pass the report to.') : 'S1 floods the report like any other multicast frame and learns nothing from it.'}`);
    if (wants.D) say(joinAt.D, o.other === 'mac' ? `D asks for another group, ${TWIN}. Its MAC address is also ${groupMac(TWIN)}, because only 23 bits of the group fit into it.${on ? ' S1 forwards by MAC address here, so D’s port joins the same entry.' : ''}` : `D asks for ${ASM} as well.${on ? ' S1 adds D’s port to the entry.' : ''}`);
    const unwanted = PC.filter(w => gets(start)[w] && extra(w, start).length), list = l => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : l[0]);
    say(start, `S sends ${two ? 'both streams' : 'the stream'}. ` + (!on ? `S1 sends every frame out of every port. ${list(unwanted)} ${unwanted.length > 1 ? 'get' : 'gets'} frames they didn’t ask for.`.replace(/^(.*\. )([BCD]) gets frames they/, '$1$2 gets frames it') : two ? 'S1 sends both to B and to D, because it sees one MAC address. Each host keeps one stream and has to throw the other away in software. C is left alone.' : `S1 sends it only to ${list(entry(start))}${mrouter ? ' and to the router port' : ''}. C is left alone.`));
    if (Q) {
      say(QUERY, `R1 sends a general query: who still wants a group? ${on ? 'S1 floods it to every port and notes that a router is behind ' + SWPORT.R1 + '. ' : ''}Members answer after a random wait of up to ${RESPONSE} seconds.`);
      say(QUERY + 4, `B answers.${on ? ` S1 starts B’s ${LIFE} seconds again and passes the report to the router port only.` + (wants.D ? ' D can’t hear it, so D will answer as well.' : '') : o.other === 'same' ? ' The report is flooded, so D hears it and stays silent. One answer for the group is enough.' : ' The report is flooded to everyone.'}`);
      if (wants.D && (on || two)) say(QUERY + 8, `D answers for ${wants.D}.${on ? ' Its time starts again too.' : ''}`);
      say(2 * QUERY, on ? 'The next query comes, and members answer again. As long as this goes on, the entry never runs out.' : 'The next query comes, and members answer again. S1 floods all of it.');
      if (on) say(joinAt.B + LIFE, `This is when B’s port would have been removed if nobody had asked. The queries kept it alive.`);
    } else if (on) {
      const tB = joinAt.B + LIFE, tD = joinAt.D + LIFE;
      say(150, 'Everything looks healthy. But hosts report on their own only when they join. After that they wait to be asked, and nobody asks.');
      say(tB, `${LIFE} seconds have passed since B’s only report, so S1 removes B’s port. ${wants.D ? 'D still has 16 seconds left. B’s picture freezes.' : o.snoop === 'flood' ? 'The entry is gone and S1 now floods the group. B still sees its video, and everyone else gets it too.' : 'B’s picture freezes. S still sends and B still wants the stream.'}`);
      if (wants.D) say(tD, `D’s time is up too, and the entry is gone. ${o.snoop === 'flood' ? `S1 now floods ${two ? 'both groups' : 'the group'}, so B’s picture comes back and everyone gets every frame.` : `Now nobody gets ${two ? 'either stream' : 'the stream'}.`}`);
      say(350, o.snoop === 'flood' ? 'Snooping is on in the configuration and does nothing for this group. You would notice the load, not a failure.' : `Restart the program on B and the video returns, for another ${LIFE} seconds. A stream that always dies after the same few minutes points to a missing querier.`);
    } else say(150, 'Nothing times out, because S1 keeps no state. The price is that every port carries every stream.');
    return { o, END, on, Q, wants, log, notes, streams, start, entry, left, member, gets, extra, wanted, state, mrouter, last, note: t => notes.filter(x => x.t <= t + 1e-6).pop().text };
  }
  const api = { S, ASM, SSM, TWIN, ROUTERS, LAST, HOST, LINKS, BACKUP, PORT, SWPORT, PC, QUERY, RESPONSE, LIFE, linkId, loop, addr, groupMac, unicast, tree, snoop };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Multicast = api;
})(typeof self !== 'undefined' ? self : this);
