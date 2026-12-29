/* DHCP for IPv4 through one relay. No drawing code.
   dora() is a message ladder for one client with one thing wrong. lease() plays 16 hours of a lease.
   A message is { type, hops, xid, secs, bcast, ciaddr, yiaddr, giaddr, req, sid, ... }. A frame adds the addresses for one link. */
(function (root) {
  const ZERO = '0.0.0.0', ALL = '255.255.255.255', FF = 'ff:ff:ff:ff:ff:ff';
  const MAC = { PC: '02:00:00:00:00:0a', Printer: '02:00:00:00:00:50', lan: '02:00:00:00:10:01', srv: '02:00:00:00:99:01', S1: '02:00:00:00:99:05', S2: '02:00:00:00:99:06' };
  const IP = { gw: '10.0.10.1', srv: '10.0.99.1', S1: '10.0.99.5', S2: '10.0.99.6' };
  const LEASE = 28800, T1 = LEASE * 0.5, T2 = LEASE * 0.875, FROM_SERVER = ['Offer', 'Ack', 'Nak'], WORD = { Ack: 'ACK', Nak: 'NAK' };
  const net = ip => ip.split('.').slice(0, 3).join('.'), word = t => WORD[t] || t;
  /* RFC 2131 4.1: wait 4 seconds, then double up to 64. Real clients add up to a second of random time either way. */
  const backoff = n => Math.min(64, 4 * 2 ** n);
  /* RFC 2131 4.4.5: half of the time left until the deadline, but at least 60 seconds. */
  const nextTry = (t, deadline) => t + Math.max(60, (deadline - t) / 2);

  /* ---- One frame on one link ---- */
  const fromClient = d => ({ smac: MAC.PC, dmac: FF, src: d.ciaddr, dst: ALL, ttl: 64, sport: 68, dport: 67, d });
  /* The relay changes two fields, may add option 82, and sends the message to every helper. */
  const relayed = (d, r) => ({ ...d, hops: d.hops + 1, giaddr: d.giaddr === ZERO ? r.primary : d.giaddr, o82: r.o82, was: { hops: d.hops, giaddr: d.giaddr } });
  const toServer = (d, r, s) => ({ smac: MAC.srv, dmac: MAC[s], src: r.primary, dst: IP[s], ttl: 64, sport: 67, dport: 67, d: relayed(d, r) });
  /* With giaddr set, a server answers the relay on port 67, not the client. */
  const toRelay = (d, s) => ({ smac: MAC[s], dmac: MAC.srv, src: IP[s], dst: d.giaddr, ttl: 64, sport: 67, dport: 67, d });
  const toClient = (d, r) => { const b = d.bcast || d.yiaddr === ZERO; return { smac: MAC.lan, dmac: b ? FF : MAC.PC, src: r.primary, dst: b ? ALL : d.yiaddr, ttl: 64, sport: 67, dport: 68, d: { ...d, o82: false, stripped: d.o82 } }; };
  const arp = (from, tip, sip = ZERO) => ({ arp: { op: 1, smac: from === 'R1' ? MAC.srv : MAC[from], dmac: FF, sip, tip } });

  /* ---- A server. It picks the scope by giaddr and nothing else. ---- */
  const server = (id, x = {}) => ({ id, ip: IP[id], scopes: [{ net: '10.0.10', first: id === 'S1' ? 21 : 121, last: id === 'S1' ? 120 : 220, gw: x.gw || IP.gw, full: x.full }, { net: '10.0.20', first: 21, last: 120, gw: '10.0.20.1' }], bad: new Set(), held: {}, got: {}, sent: {} });
  const count = (o, k) => (o[k] = (o[k] || 0) + 1);
  const base = d => ({ hops: 0, xid: d.xid, secs: 0, bcast: d.bcast, ciaddr: ZERO, yiaddr: ZERO, giaddr: d.giaddr, o82: d.o82 });
  function serve(s, d) {
    count(s.got, d.type);
    const scope = s.scopes.find(c => c.net === net(d.giaddr)), out = (type, x) => { count(s.sent, type); return { ...base(d), type, sid: s.ip, ...x }; };
    const give = ip => ({ yiaddr: ip, lease: LEASE, gw: scope.gw });
    if (d.type === 'Decline') { if (d.sid === s.ip) { s.bad.add(d.req); delete s.held.PC; } return null; }
    if (d.type === 'Discover') {
      if (!scope || scope.full) return null;
      if (!s.held.PC) { let n = scope.first; while (s.bad.has(scope.net + '.' + n)) n++; s.held.PC = { ip: scope.net + '.' + n, state: 'offered' }; }
      return out('Offer', give(s.held.PC.ip));
    }
    if (d.sid && d.sid !== s.ip) { delete s.held.PC; return null; }
    const want = d.req || d.ciaddr;
    /* The client may not know a usable address, so a NAK is always broadcast. */
    if (scope && net(want) !== scope.net) return out('Nak', { bcast: true });
    if (!scope || !s.held.PC || s.held.PC.ip !== want) return null;
    s.held.PC.state = 'leased';
    return out('Ack', { ...give(want), ciaddr: d.ciaddr });
  }

  /* o = { fault, reply: 'unicast' | 'broadcast', o82: 'on' | 'off' } */
  function dora(o) {
    const f = o.fault, ev = [], two = f === 'two', r = { primary: f === 'giaddr' ? '10.0.11.1' : IP.gw, o82: o.o82 === 'on', helpers: f === 'norelay' ? [] : f === 'helper' ? ['10.0.99.50'] : two ? [IP.S1, IP.S2] : [IP.S1] };
    const S = { S1: server('S1', { full: f === 'full', gw: f === 'gw' ? '10.0.10.254' : null }), ...(two ? { S2: server('S2') } : {}) };
    const pc = { state: 'Init', ip: ZERO, gw: 'none' }, bcast = o.reply === 'broadcast'; let t = 0, xid = 0x3d1e5a01, giaddr = '';
    const add = (note, x = {}) => ev.push({ t, note, ...x, state: { PC: pc.state }, pc: { ...pc }, giaddr, srv: Object.fromEntries(Object.entries(S).map(([k, s]) => [k, { got: { ...s.got }, sent: { ...s.sent }, held: s.held.PC ? { ...s.held.PC } : null, bad: [...s.bad] }])) });
    const label = d => { const v = d.type === 'Offer' ? d.yiaddr : d.type === 'Request' ? d.req : ''; return { label: word(d.type) + (v ? ' ' + v : '') , short: word(d.type) }; };
    const send = (from, to, pkt, note, x = {}) => { t += 0.01; add(note, { from, to, pkt, ...(pkt.arp ? { label: pkt.arp.op === 2 ? 'ARP reply' : pkt.arp.sip === ZERO ? 'ARP probe' : 'ARP request', short: pkt.arp.op === 2 ? 'Reply' : 'ARP' } : label(pkt.d)), ...(x.relay ? { label: word(pkt.d.type) + ', relayed' } : {}), drop: x.drop }); };
    const msg = (type, x = {}) => ({ type, hops: 0, xid, secs: 0, bcast, ciaddr: ZERO, yiaddr: ZERO, giaddr: ZERO, ...x });
    const each = (d, notes) => r.helpers.flatMap(h => { const s = Object.keys(S).find(k => IP[k] === h), p = toServer(d, r, s); giaddr = p.d.giaddr; const reply = serve(S[s], p.d); send('R1', s, p, notes[s], { relay: true }); return reply ? [{ s, reply }] : []; });
    const flagNote = bcast ? 'PC set the broadcast flag, so R1 sends it to 255.255.255.255.' : 'PC can’t answer ARP for an address it doesn’t have yet, so R1 takes the MAC address from the packet itself.';

    const giveUp = why => { pc.state = 'Self-assigned'; pc.ip = '169.254.77.21'; send('PC', 'R1', arp('PC', pc.ip), `Nobody answered, so PC picks 169.254.77.21 for itself and checks with ARP that nobody has it. ${why}`); };
    /* Three Discovers, at 0, 4 and 12 seconds. The next would come 16 seconds later. */
    const tries = fn => { for (let n = 0, at = 0; n < 3; at += backoff(n++)) { t = at; pc.state = 'Selecting'; fn(n, msg('Discover', { secs: at })); } t = 28; };

    /* Discover to ACK, ending with the client's own check for a duplicate. */
    const lease = first => {
      const d = msg('Discover'); pc.state = 'Selecting';
      send('PC', 'R1', fromClient(d), first || 'PC has no address, so it broadcasts a Discover from 0.0.0.0. The transaction ID, 0x' + xid.toString(16) + ', will tie every reply to this attempt.');
      const via = `R1 writes ${r.primary} into giaddr, raises hops to 1${r.o82 ? ', adds option 82' : ''} and sends the message on as unicast.`;
      const offers = each(d, { S1: two ? `${via} It has two helper addresses, so S1 gets a copy.` : `${via} From giaddr, S1 knows which scope to use.`, S2: 'S2 gets a copy too. A relay sends to all its helpers, not to the first one that works.' });
      t += 1;
      for (const { s, reply } of offers) {
        send(s, 'R1', toRelay(reply, s), s === 'S2' ? `S2 has its own half of the subnet, so it offers a different address, ${reply.yiaddr}.` : `S1 pings ${reply.yiaddr}, gets no answer, and offers it for 8 hours. The Offer goes to giaddr, on UDP port 67.${f === 'gw' ? ' Look at option 3: the scope hands out 10.0.10.254 as the gateway.' : ''}`);
      }
      offers.forEach(({ reply }, i) => send('R1', 'PC', toClient(reply, r), i ? 'The second Offer reaches PC as well. Most clients take the first one, and so does PC.' : `R1 delivers the Offer. ${flagNote}`));
      const pick = offers[0].reply, q = msg('Request', { req: pick.yiaddr, sid: pick.sid }); pc.state = 'Requesting';
      send('PC', 'R1', fromClient(q), `PC asks for ${pick.yiaddr}, still from 0.0.0.0 and still by broadcast. Option 54 names S1${two ? ', which tells S2 at the same time that it lost' : ', in case other servers made offers too'}.`);
      const acks = each(q, { S1: `R1 relays the Request in the same way. S1 sees its own address in option 54 and records the lease.`, S2: 'S2 reads 10.0.99.5 in option 54, not its own address. It puts its offer back in the pool and says nothing.' });
      const ack = acks[0].reply;
      send('S1', 'R1', toRelay(ack, 'S1'), 'S1 confirms with an ACK. Only now does the lease exist. It carries the times and the options again, and these are the ones that count.');
      send('R1', 'PC', toClient(ack, r), `PC has its ACK, but it isn’t finished. It still has to check that nobody else uses ${ack.yiaddr}.`);
      if (f === 'dup') return ack;
      pc.state = 'Bound'; pc.ip = ack.yiaddr; pc.gw = ack.gw;
      send('PC', 'R1', arp('PC', ack.yiaddr), { gw: 'Nobody else has the address, so PC uses it. DHCP has worked perfectly.', two: `Nobody else has the address, so PC uses ${ack.yiaddr}. If both servers gave out the same range without talking to each other, this check would be the only protection against duplicates.`,
        nak: `Nobody else has the address, so PC uses ${ack.yiaddr}. The NAK cost it one round trip instead of a long wait with a useless address.` }[f] || `PC asks with ARP whether anyone has ${ack.yiaddr}. Nobody answers, so PC starts to use it. Its timers count from the moment it sent the Request.`);
      return ack;
    };

    if (f === 'nak') pc.state = 'Init-reboot';
    add(f === 'nak' ? 'PC had 10.0.20.35 in VLAN 20 and has been plugged into VLAN 10. Its old lease hasn’t run out, so it will ask to keep it.' : 'PC’s port has just come up, and PC has no address. Its DHCP client is about to start.');
    if (f === 'norelay') { tries((n, d) => send('PC', 'R1', fromClient(d), ['PC broadcasts a Discover. R1 hears it, has no helper address, and drops it. Routers don’t forward broadcasts.', 'No answer after 4 seconds, so PC sends it again. The seconds field now says 4.', 'PC waits 8 seconds this time. S1 is healthy and has free addresses, but it hasn’t received a single packet.'][n], { drop: true })); giveUp('S1’s counters are all zero, which means that the request never got there.'); }
    else if (f === 'helper') { tries((n, d) => { giaddr = r.primary; send('PC', 'R1', fromClient(d), ['PC broadcasts a Discover, and R1 has a helper address, so R1 accepts it.', 'PC tries again after 4 seconds.', 'PC tries again after 8 more seconds.'][n]); send('R1', 'S1', arp('R1', '10.0.99.50', IP.srv), ['The helper address is 10.0.99.50, and nothing has that address. R1 asks for its MAC address and can’t send the Discover without it.', 'R1 asks for 10.0.99.50 again. S1 hears the ARP request and ignores it, because it is 10.0.99.5.', 'Still no 10.0.99.50. One wrong digit, and no error message anywhere.'][n]); }); giveUp('S1’s counters are zero, the same as with no relay at all.'); }
    else if (f === 'giaddr' || f === 'full') {
      tries((n, d) => { send('PC', 'R1', fromClient(d), ['PC broadcasts a Discover.', 'No Offer after 4 seconds, so PC sends it again.', 'PC tries again after 8 more seconds.'][n]);
        each(d, { S1: (f === 'giaddr' ? ['R1’s interface has 10.0.11.1 as its primary address and 10.0.10.1 as a secondary. The relay uses the primary, so giaddr is 10.0.11.1. S1 has no scope for that subnet and stays silent.', 'The same again. S1 has plenty of free addresses in 10.0.10.0/24, but nobody asked for that subnet.', 'S1 would behave in exactly the same way if the scope were missing.']
          : ['R1 relays it, and giaddr picks the right scope. But all 100 addresses in the range are leased, so S1 has nothing to offer and stays silent.', 'The same again. DHCP has no message for “I’m full”.', 'It will stay like this until a lease ends or somebody makes the range larger.'])[n] }); });
      giveUp(f === 'full' ? 'Clients that already have a lease don’t notice anything.' : 'S1 has received every Discover and has sent no Offer.');
    } else if (f === 'acl') {
      tries((n, d) => { send('PC', 'R1', fromClient(d), ['PC broadcasts a Discover.', 'No Offer arrived, so PC tries again after 4 seconds.', 'PC tries again after 8 more seconds.'][n]);
        const [{ reply }] = each(d, { S1: ['R1 relays it. Everything in this direction works.', 'S1 gets the second Discover as well.', 'And the third.'][n] });
        send('S1', 'R1', toRelay(reply, 'S1'), ['S1 answers, but an ACL on R1’s server port drops the Offer. It permits UDP port 68, for DHCP clients. A server answers a relay on port 67.', 'S1 offers the same address again, and R1 drops it again.', 'S1 believes that all is well. It has made three offers.'][n], { drop: true }); });
      giveUp('S1 has sent Offers, and no Request has followed. That pattern points to the way back.');
    } else {
      if (f === 'nak') {
        const q = msg('Request', { req: '10.0.20.35' });
        send('PC', 'R1', fromClient(q), 'PC skips the Discover and asks for its old address right away. There is no option 54, because it isn’t answering an Offer.');
        const [{ reply }] = each(q, { S1: 'R1 relays it with its VLAN 10 address in giaddr. S1 sees a client in 10.0.10.0/24 that wants 10.0.20.35, and that can’t work.' });
        send('S1', 'R1', toRelay(reply, 'S1'), 'S1 sends a NAK. It turns on the broadcast flag, because PC may have no address that works here.');
        pc.state = 'Init'; send('R1', 'PC', toClient(reply, r), 'R1 broadcasts the NAK. PC has to forget the old address and start from the beginning.');
        xid = 0x3d1e5a02; lease('PC sends a normal Discover with a new transaction ID.');
      } else {
        const ack = lease();
        if (f === 'gw') { t += 1; send('PC', 'R1', arp('PC', ack.gw, ack.yiaddr), 'PC looks for its gateway, 10.0.10.254, and nobody has that address. PC reaches its own VLAN and nothing else. The real gateway is 10.0.10.1, so option 3 in the scope is wrong.'); }
        if (f === 'dup') {
          send('PC', 'Printer', arp('PC', ack.yiaddr), `PC asks whether anyone already uses ${ack.yiaddr}.`);
          send('Printer', 'PC', { arp: { op: 2, smac: MAC.Printer, dmac: MAC.PC, sip: ack.yiaddr, tip: ZERO, tmac: MAC.PC } }, `A printer does. Somebody typed ${ack.yiaddr} into it by hand. S1 had pinged the address before it made the offer, but this printer doesn’t answer pings.`);
          const x = msg('Decline', { req: ack.yiaddr, sid: ack.sid }); pc.state = 'Init';
          send('PC', 'R1', fromClient(x), 'PC refuses the lease with a Decline. It is a broadcast from 0.0.0.0, because PC never had a usable address.');
          each(x, { S1: `S1 marks ${ack.yiaddr} as a conflict and stops offering it. A server doesn’t answer a Decline.` });
          t += 10; const next = serve(S.S1, { ...relayed(msg('Discover'), r) });
          add(`PC waits at least 10 seconds and starts again. S1 will offer ${next.yiaddr} next. On IOS, the conflict stays on the list until somebody clears it.`);
        }
      }
    }
    return { o, f, ev, r, S, ids: f === 'dup' ? ['Printer', 'PC', 'R1', 'S1'] : two ? ['PC', 'R1', 'S1', 'S2'] : ['PC', 'R1', 'S1'] };
  }

  /* ---- Sixteen hours of a lease. Times are in seconds. ---- */
  const H = 3600, END = 16 * H, OUR = '10.0.10.21', AGAIN = 300;
  const span = s => { const h = Math.floor(s / H + 1e-9), m = Math.round((s - h * H) / 60); return m === 60 ? `${h + 1} h` : h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`; };
  /* o = { dies: 'never' | '2' | '6', down: '3' | '5.25' | '8' | 'good', renew: 'open' | 'acl', partner: 'no' | 'yes' } */
  function lease(o) {
    const off = o.dies === 'never' ? Infinity : +o.dies * H, back = off === Infinity || o.down === 'good' ? Infinity : off + o.down * H;
    const up = (s, t) => (s === 'S2' ? o.partner === 'yes' : !(t >= off && t < back)), r = { primary: IP.gw, o82: true, helpers: o.partner === 'yes' ? ['S1', 'S2'] : ['S1'] };
    const ex = [], notes = [], terms = [], seg = []; let xid = 0x51aa0001;
    const say = (t, text) => t <= END && notes.push({ t, text }), set = (t, state) => { if (t > END) return; const l = seg[seg.length - 1]; if (l?.state === state) return; if (l) l.b = t; seg.push({ a: t, b: END, state }); };
    const anyone = t => (up('S1', t) ? 'S1' : up('S2', t) ? 'S2' : null);
    const start = (t, srv) => { terms.push({ a: t, srv, t1: t + T1, t2: t + T2, end: t + LEASE }); set(t, 'Bound'); };
    let t = 0; start(0, 'S1');
    say(0, `PC has just received ${OUR} from S1 for 8 hours. It will ask for more time after 4 hours.`);
    while (t < END) {
      const L = terms[terms.length - 1]; let done = null, why = '', n = 0;
      const ask = (kind, at, ok, x = {}) => ex.push({ kind, t: at, ok, srv: ok || L.srv, xid: xid++, ...x });
      for (let at = L.t1; at < L.t2 && at <= END; at = nextTry(at, L.t2), n++) {
        set(at, 'Renewing'); const ok = o.renew === 'open' && up(L.srv, at) ? L.srv : null; ask('renew', at, ok, { acl: o.renew === 'acl' });
        const nx = nextTry(at, L.t2);
        if (ok) { done = at; why = n ? `${ok} answers this time. PC has a full 8 hours again, and nobody noticed the outage.` : `Half the lease is over, so PC sends a Request straight to ${ok}. ${ok} answers with an ACK, and the 8 hours start again.`; break; }
        if (!n) say(at, o.renew === 'acl' ? `Half the lease is over, and PC sends a Request straight to ${L.srv}. An ACL on R1 drops it, because it permits DHCP only as a broadcast. PC keeps using the address.` : `Half the lease is over. PC asks ${L.srv} for more time and gets no answer. It keeps using the address, so users notice nothing.`);
        else if (n < 3) say(at, `PC tries ${L.srv} again. It waits half of the time left until T2, so the next attempt is ${nx < L.t2 ? `in ${span(nx - at)}` : 'the rebind'}.`);
      }
      if (!done) for (let at = L.t2, k = 0; at < L.end && at <= END; at = nextTry(at, L.end), k++) {
        set(at, 'Rebinding'); const ok = anyone(at); ask('rebind', at, ok);
        if (ok) { done = at; why = `${k ? 'PC broadcasts again' : 'At 87.5% of the lease PC stops asking only one server and broadcasts its Request'}, and R1 relays it${o.partner === 'yes' ? ' to both servers' : ''}. ${ok} answers${o.renew === 'acl' ? '. The broadcast gets past the ACL that blocks unicast' : ok !== L.srv ? ', because it shares its lease data with S1' : ''}. PC keeps ${OUR}.`; break; }
        if (!k) say(at, '87.5% of the lease is over. PC now broadcasts, so that any server can answer. Nobody does, and one hour is left.');
        else if (k === 1) say(at, 'PC broadcasts again after half of the time that was left. Its address still works.');
      }
      if (!done && L.end <= END) {
        set(L.end, 'No address'); let at = L.end;
        say(at, 'The lease is over. PC must stop using the address at once, and every open connection breaks. PC goes back to sending a Discover, once every 5 minutes. Users notice only now, 4 hours after the first failed renewal.');
        for (; at <= END; at += AGAIN) { const ok = anyone(at); ask('discover', at, ok); if (ok) { done = at; why = `PC has been sending a Discover every 5 minutes. ${ok} answers, and it gives PC the same address as before.`; break; } }
      }
      if (done === null) break;
      t = done; start(t, ex[ex.length - 1].ok); say(t, why);
    }
    const wait = off < END && terms.filter(x => x.a <= off).pop().t1 - off;
    if (off < END) say(off, `S1 loses power. ${wait > 0 ? `PC doesn’t know, and it has no reason to find out for another ${span(wait)}` : 'PC sees no difference, because its renewals were failing already'}. Clients without a lease notice at once${o.partner === 'yes' ? ', unless S2 serves them' : ''}.`);
    if (back < END) { const after = ex.find(x => x.t >= back), s = seg.find(x => back >= x.a && back < x.b).state; notes.unshift({ t: back, text: `S1 is back, with its lease data intact.${after?.t === back ? '' : ' ' + (s === 'Bound' ? 'PC has a valid lease and isn’t asking for anything.' : `PC finds out at its next attempt${after ? `, in ${span(after.t - back)}` : ''}.`)}` }); }
    notes.sort((a, b) => a.t - b.t);
    for (let i = 1; i < notes.length; i++) if (notes[i].t === notes[i - 1].t) { notes[i - 1].text += ' ' + notes[i].text; notes.splice(i--, 1); }
    /* A request that is answered at once takes no time on this scale. */
    for (let i = seg.length - 1; i >= 0; i--) if (seg[i].b <= seg[i].a) seg.splice(i, 1);
    for (let i = seg.length - 1; i > 0; i--) if (seg[i].state === seg[i - 1].state) { seg[i - 1].b = seg[i].b; seg.splice(i, 1); }
    const last = (l, x) => { let v = l[0]; for (const e of l) if ((e.t ?? e.a) <= x + 1e-6) v = e; return v; };
    const m = { o, ex, notes, terms, seg, off, back, up, r, note: x => last(notes, x).text, state: x => last(seg, x).state, term: x => last(terms, x) };
    ex.forEach(x => (x.legs = legs(x, m)));
    return m;
  }
  /* Every frame of one exchange, in order. lost: it never arrives. */
  function legs(x, m) {
    const out = [], r = m.r, S = x.srv, put = (from, to, pkt, lost) => out.push({ from, to, pkt, lost, type: pkt.d.type });
    const req = v => ({ type: 'Request', hops: 0, xid: x.xid, secs: 0, bcast: false, ciaddr: OUR, yiaddr: ZERO, giaddr: ZERO, ...v }), rep = (type, d, s) => ({ type, hops: 0, xid: x.xid, secs: 0, bcast: false, ciaddr: d.ciaddr, yiaddr: OUR, giaddr: d.giaddr, o82: d.o82, sid: IP[s], lease: LEASE, gw: IP.gw });
    if (x.kind === 'renew') {
      const d = req(), f = { smac: MAC.PC, dmac: MAC.lan, src: OUR, dst: IP[S], ttl: 64, sport: 68, dport: 67, d };
      put('PC', 'R1', f, x.acl); if (x.acl) return out;
      put('R1', S, { ...f, smac: MAC.srv, dmac: MAC[S], ttl: 63 }, !x.ok); if (!x.ok) return out;
      const a = { smac: MAC[S], dmac: MAC.srv, src: IP[S], dst: OUR, ttl: 64, sport: 67, dport: 68, d: rep('Ack', d, S) };
      put(S, 'R1', a); put('R1', 'PC', { ...a, smac: MAC.lan, dmac: MAC.PC, ttl: 63 }); return out;
    }
    const round = (d, type) => { put('PC', 'R1', fromClient(d)); r.helpers.forEach(s => put('R1', s, toServer(d, r, s), !m.up(s, x.t))); if (!x.ok) return; const a = rep(type, relayed(d, r), S); if (type === 'Offer') a.ciaddr = ZERO; put(S, 'R1', toRelay(a, S)); put('R1', 'PC', toClient(a, r)); };
    if (x.kind === 'rebind') round(req(), 'Ack');
    else { round(req({ type: 'Discover', ciaddr: ZERO }), 'Offer'); if (x.ok) round(req({ ciaddr: ZERO, req: OUR, sid: IP[S] }), 'Ack'); }
    return out;
  }

  const FAULTS = ['none', 'norelay', 'helper', 'giaddr', 'full', 'acl', 'gw', 'two', 'dup', 'nak'];
  const api = { ZERO, ALL, FF, MAC, IP, LEASE, T1, T2, H, END, OUR, FAULTS, FROM_SERVER, backoff, nextTry, relayed, serve, server, dora, lease, span, word };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Dhcp = api;
})(typeof self !== 'undefined' ? self : this);
