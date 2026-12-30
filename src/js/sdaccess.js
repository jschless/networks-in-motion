/* An SD-Access fabric: two or three edges, an intermediate node that only routes, a border, a control plane node.
   find(): how an edge finds the other edge with LISP. roam(): what happens to old answers when a device moves. tags(): who decides about a packet, and from which group tags.
   Rules: RFC 9300 and 9301 (LISP), RFC 9437 (subscriptions), draft-smith-vxlan-group-policy (the tag in the VXLAN header). */
(function (root) {
  const RLOC = { E1: '10.255.2.1', E2: '10.255.2.2', E3: '10.255.2.3', B1: '10.255.2.11', CP1: '10.255.2.21' }, ISE = '10.0.99.20', IID = { CAMPUS: 4099, IOT: 4100 };
  const HOST = { A: { ip: '10.2.10.11', mac: '02:00:00:00:0a:0a' }, P: { ip: '10.2.30.15', mac: '02:00:00:00:0f:0f' }, X: { ip: '203.0.113.10' }, C: { ip: '10.2.20.12', mac: '02:00:00:00:0c:0c' }, V: { ip: '10.3.50.7', mac: '02:00:00:00:07:07' } };
  /* What the control plane node accepts: one prefix for each address pool. */
  const POOLS = ['10.2.10.0/24', '10.2.30.0/24'], DAY = 1440, HOLE = 15, SHORT = 1;
  const num = ip => ip.split('.').reduce((n, x) => n * 256 + +x, 0), dot = n => [24, 16, 8, 0].map(s => Math.floor(n / 2 ** s) % 256).join('.');
  const covers = (net, len, ip) => Math.floor(num(net) / 2 ** (32 - len)) === Math.floor(num(ip) / 2 ** (32 - len));
  /* The answer for an address that isn't in the fabric: the largest block around it that holds none of the fabric's pools, so that one answer serves many addresses. */
  function hole(ip) { for (let len = 0; len <= 32; len++) { const net = dot(Math.floor(num(ip) / 2 ** (32 - len)) * 2 ** (32 - len)); if (!POOLS.some(p => { const [a, l] = p.split('/'); return covers(a, Math.min(len, +l), net); })) return `${net}/${len}`; } }
  const via = (a, b) => [{ from: a, to: 'I1' }, { from: 'I1', to: b }];

  /* ---- Figure 1. s: { to: 'printer' | 'web' | 'quiet', seen: 'new' | 'seen', fault: 'none' | 'center' | 'cp' | 'key' } ---- */
  function find(ask) {
    const s = { ...ask }; if (s.to === 'quiet' || (s.to === 'printer' && s.fault === 'key')) s.seen = 'new';
    const web = s.to === 'web', far = web ? 'B1' : 'E2', dst = web ? 'X' : 'P', steps = [], S = { site: {}, cache: { E1: {}, E2: {}, B1: {} }, off: [] }; let nonce = 0x51;
    const snap = () => JSON.parse(JSON.stringify(S)), add = (note, tracks = [], o = {}) => steps.push({ note, tracks, state: snap(), ...o });
    const end = (ok, stuck) => ({ s, steps, ok, stuck, far, dst });
    const slip = (text, short, legs, pkt, o) => ({ kind: 'slip', text, short, legs, pkt, ...o }), late = (n, legs) => [...Array(n).fill(null), ...legs];
    const learn = (e, h) => { S.cache[e][h] = { rloc: h === 'A' ? 'E1' : 'E2', eid: HOST[h].ip + '/32', ttl: DAY }; };

    /* Registration */
    const reg = (e, h) => ({ type: 'register', from: e, h, n: nonce++, bad: s.fault === 'key' && e === 'E2' }), ra = reg('E1', 'A'), rp = s.to === 'quiet' ? null : reg('E2', 'P');
    S.site.A = 'E1'; if (rp && !rp.bad) S.site.P = 'E2';
    add(`E1 has seen A on a port, so it tells the control plane node CP1: ${HOST.A.ip} is behind me. ${rp ? `E2 does the same for the printer P, ${HOST.P.ip}.` : 'P has been silent since E2 started. E2 has never seen it and has nothing to report.'}`,
      [slip('register', 'reg', via('E1', 'CP1'), ra), ...(rp ? [slip('register', 'reg', via('E2', 'CP1'), rp)] : [])], { phase: 'register' });
    add(rp?.bad ? 'CP1 confirms A to E1. The message from E2 was signed with another key, so CP1 throws it away. P is up and CP1 doesn’t know it.' : `CP1 checks the signature and confirms with a Map-Notify. It now has a list of addresses and edges. I1 carried the messages and learned nothing from them.`,
      [slip('notify', 'ntf', via('CP1', 'E1'), { type: 'notify', to: 'E1', h: 'A', n: ra.n }), ...(rp && !rp.bad ? [slip('notify', 'ntf', via('CP1', 'E2'), { type: 'notify', to: 'E2', h: 'P', n: rp.n })] : [])], { phase: 'register' });
    if (s.seen === 'seen') { if (web) { S.cache.E1.X = { rloc: 'B1', eid: hole(HOST.X.ip), ttl: HOLE, neg: true }; learn('B1', 'A'); } else { learn('E1', 'P'); learn('E2', 'A'); }
      add(web ? 'A has used this website a minute ago. E1 remembers that the address is outside the fabric, and B1 remembers that A is behind E1.' : 'A has printed today. E1 still holds the answer for P, and E2 the one for A. An edge keeps such an answer for 24 hours by default.'); }
    if (s.fault === 'center') { S.off = ['CC']; add('Catalyst Center loses power. It wrote the configurations and takes no part in forwarding. Watch how little happens.'); }
    if (s.fault === 'cp') { S.off = ['CP1']; add(`CP1, the only control plane node, loses power. ${s.seen === 'seen' ? 'The edges and the border keep the answers they already have.' : 'E1 has no answer for the destination yet.'}`); }

    /* Asking. Returns false when nobody answers. */
    function resolve(e, h, why) {
      const n = nonce++, q = { type: 'request', from: e, h, src: h === 'A' ? dst : 'A', n };
      if (S.off.includes('CP1')) { add(`${why} It asks CP1 for ${HOST[h].ip} and gets no answer. There is no second control plane node, so the packet has nowhere to go.`, [slip('where is?', 'ask', [{ from: e, to: 'I1' }], q, { die: { at: 'I1', to: 'CP1' } })], { phase: 'ask', stuck: true }); return false; }
      add(`${why} It asks CP1 for ${HOST[h].ip} and drops the packet. That is why the first ping is often lost.`, [slip('where is?', 'ask', via(e, 'CP1'), q)], { phase: 'ask' });
      const at = S.site[h], neg = !at, r = { type: 'reply', to: e, h, n, rloc: at, neg, eid: neg ? (h === 'X' ? hole(HOST.X.ip) : HOST[h].ip + '/32') : HOST[h].ip + '/32', ttl: neg ? (h === 'X' ? HOLE : SHORT) : DAY };
      S.cache[e][h] = neg ? { rloc: 'B1', eid: r.eid, ttl: r.ttl, neg } : { rloc: at, eid: r.eid, ttl: r.ttl };
      add(neg ? (h === 'X' ? `CP1 answers: nothing in ${r.eid} belongs to the fabric. E1 sends such traffic to the border. This one answer covers half the internet, so E1 needn’t ask for every website.` : `CP1 answers: nobody has registered ${HOST[h].ip}. The answer is good for one minute. Until then, E1 sends such packets to the border, as for any unknown address.`)
        : `CP1 answers: ${HOST[h].ip} is behind ${RLOC[at]}, which is ${at}. ${e} keeps the answer for 24 hours and won’t ask again.`, [slip(neg ? 'not here' : at, neg ? 'no' : at, via('CP1', e), r)], { phase: 'ask' });
      return true;
    }
    /* Data */
    const pkt = (e, to, h, reply) => ({ type: 'data', from: e, to, h, dst: h === 'A' ? dst : 'A', reply, sgt: h === 'A' ? 20 : h === 'P' ? 40 : 0, vn: 'CAMPUS' });
    if (!S.cache.E1[dst] && !resolve('E1', dst, `A pings ${web ? 'a website' : 'the printer'}. E1, its gateway, finds no answer in its map cache.`)) return end(false, 'ask');
    const go = pkt('E1', S.cache.E1[dst].rloc, 'A', false), out = S.cache.E1[dst].rloc, first = s.seen === 'seen' ? 'A pings' : 'A pings again';
    const legs = [{ from: 'A', to: 'E1' }, ...via('E1', out)];
    if (!web && out === 'B1') { add(`${first}. E1 sends the packet through a tunnel to B1, which has no other route to ${HOST.P.ip} and drops it. ${s.to === 'quiet' ? 'P is plugged in and healthy. It only has to send one packet to be found.' : 'Everything points at the border, but the fault is a key on E2.'}`, [{ kind: 'dot', legs, pkt: go, die: { at: 'B1', to: 'X' } }], { phase: 'data', stuck: true }); return end(false, 'border'); }
    add(`${first}. E1 wraps the packet in VXLAN, addressed to ${RLOC[out]}. I1 sees only the two tunnel addresses. ${out} unwraps the packet and passes it on.`, [{ kind: 'dot', legs: [...legs, { from: out, to: dst }], pkt: go }], { phase: 'data' });
    if (!S.cache[far].A) {
      const n = nonce++, q = { type: 'request', from: far, h: 'A', src: dst, n }, r = { type: 'reply', to: far, h: 'A', n, rloc: 'E1', eid: HOST.A.ip + '/32', ttl: DAY }; learn(far, 'A');
      add(`${web ? 'The website answers' : 'P answers'}. ${far} learned nothing about A from the packet that arrived, so it has to ask CP1 as well. It gets ${RLOC.E1}.`, [slip('where is?', 'ask', via(far, 'CP1'), q), slip('E1', 'E1', late(2, via('CP1', far)), r)], { phase: 'ask' });
    }
    add(`The reply goes straight from ${far} to E1 and to A. ${S.off.includes('CP1') ? 'CP1 is still dead, and this pair doesn’t notice. A new pair would.' : S.off.includes('CC') ? 'Catalyst Center is still off, and new devices and new pairs work too. Only changes and monitoring have to wait.' : 'From now on, CP1 isn’t involved in this conversation.'}`,
      [{ kind: 'dot', legs: [{ from: dst, to: far }, ...via(far, 'E1'), { from: 'E1', to: 'A' }], pkt: pkt(far, 'E1', dst, true) }], { phase: 'data' });
    return end(true);
  }
  /* What a fabric can still do, for the table. */
  const works = off => ({ 'Pairs that have talked': 'yes', 'New pairs': off.includes('CP1') ? 'no' : 'yes', 'A device that moves': off.includes('CP1') ? 'no' : 'yes', 'Changes from the controller': off.includes('CC') ? 'no' : 'yes' });

  /* ---- Figure 2. s: { what: 'normal' | 'smr' | 'dead', to: 'edge' | 'border' }. A moves from E1 to E2 while someone behind T keeps sending to it. ---- */
  function roam(s) {
    const T = s.to === 'edge' ? 'E3' : 'B1', ev = [], b = { E1: 'port', CP1: 'E1', E2: '', [T]: 'E1' }; let lost = 0, n = 0x90;
    const word = x => (x === 'port' ? 'here' : x === 'away' ? 'gone' : x === 'off' ? 'off' : x ? `A: ${x}` : '');
    const add = (note, o = {}) => { if (o.miss) lost += 1; ev.push({ note, ...o, belief: { ...b }, lost, got: !!o.got, state: Object.fromEntries(['E1', 'CP1', 'E2', T].map(k => [k, k === T && !b[k] ? 'A: ?' : word(k === 'CP1' && o.pkt?.type === 'register' ? 'E1' : b[k])])) }); };
    /* The ladder writes CP1's new entry one row later, beside its confirmation, where there is room for it. */
    const data = to => ({ data: true, from: T, to, label: 'data for A', short: 'data' });
    add(`${T === 'E3' ? 'A computer behind E3' : 'A server outside'} keeps sending to A. ${T} has the answer that A is behind E1${T === 'B1' ? ', because B1 has subscribed to all changes at CP1' : ', in its map cache'}.`, { ...data('E1'), got: true });
    if (s.what === 'dead') b.E1 = 'off';
    b.E2 = 'port';
    add(s.what === 'dead' ? 'E1 loses power. Someone moves A’s cable to E2. A keeps its address, because E2 has the same gateway address and MAC.' : 'A moves to E2 and keeps its address. The gateway there has the same IP address and MAC, so A notices nothing.');
    b.CP1 = 'E2'; add('E2 sees A on its port and registers it. CP1 replaces the old entry. The latest registration wins, and no sequence number is needed.', { from: 'E2', to: 'CP1', label: 'Map-Register', short: 'register', pkt: { type: 'register', from: 'E2', h: 'A', n } });
    add('CP1 confirms this to E2.', { from: 'CP1', to: 'E2', label: 'Map-Notify', short: 'notify', pkt: { type: 'notify', to: 'E2', h: 'A', at: 'E2', n } }); n++;
    if (s.what !== 'dead') b.E1 = 'away';
    add(s.what === 'dead' ? 'CP1 also tells the old edge. E1 has no power, so nobody hears it.' : 'CP1 also tells the old edge. E1 removes A from its own list and remembers that it has left.', { from: 'CP1', to: 'E1', drop: s.what === 'dead', label: 'Map-Notify', short: 'notify', pkt: { type: 'notify', to: 'E1', h: 'A', at: 'E2', n, away: true } }); n++;
    if (T === 'B1') {
      b.B1 = 'E2'; add(`B1 is a subscriber, so CP1 sends the change to it at once. B1 didn’t have to ask, and no packet had to go wrong first.${s.what === 'smr' ? ' The filter between the edges doesn’t matter here.' : ''}`, { from: 'CP1', to: 'B1', label: 'publication', short: 'publish', pkt: { type: 'notify', to: 'B1', h: 'A', at: 'E2', n, pub: true } });
      add('The next packet goes to E2.', { ...data('E2'), got: true }); return { s, T, ev, ok: true, lost };
    }
    if (s.what === 'dead') {
      add('Nobody has told E3. It still sends to E1, and the packet dies in the underlay.', { ...data('E1'), drop: true, miss: true });
      b.E3 = ''; add('The underlay’s routing protocol notices that E1 is gone and removes the route to its loopback, 10.255.2.1. E3 sees that its answer for A leads nowhere.');
      add('E3 asks CP1 again.', { from: 'E3', to: 'CP1', label: 'Map-Request', short: 'request', pkt: { type: 'request', from: 'E3', h: 'A', src: 'P', n } });
    } else {
      add('Nobody has told E3. Its answer is good for 24 hours, so it still sends to E1. E1 has no A any more.', { ...data('E1'), miss: true });
      const smr = { from: 'E1', to: 'E3', label: 'SMR', pkt: { type: 'smr', from: 'E1', to: 'E3', h: 'A', src: 'P', n: n++ } };
      if (s.what === 'smr') {
        add('E1 sends E3 a Solicit-Map-Request, SMR: your answer for A is old, ask again. An access list drops UDP 4342 between the edges.', { ...smr, drop: true });
        add('E3 has heard nothing and keeps sending to E1.', { ...data('E1'), miss: true });
        add('A works for everyone who asks for the first time. It is dead for E3 until the old answer expires or somebody clears the map cache there. CP1 has the right answer all the time.'); return { s, T, ev, ok: false, lost };
      }
      add('E1 sends E3 a Solicit-Map-Request, SMR: your answer for A is old, ask again. It doesn’t say where A is now.', smr);
      add('E3 asks CP1 and not E1, so a false SMR can’t send traffic to a wrong place.', { from: 'E3', to: 'CP1', label: 'Map-Request', short: 'request', pkt: { type: 'request', from: 'E3', h: 'A', src: 'P', n, smr: true } });
    }
    b.E3 = 'E2'; add('CP1 answers with E2, and E3 replaces its entry.', { from: 'CP1', to: 'E3', label: 'Map-Reply', short: 'reply', pkt: { type: 'reply', to: 'E3', h: 'A', n, rloc: 'E2', eid: HOST.A.ip + '/32', ttl: DAY } });
    add('The next packet goes to E2, and A is reachable again.', { ...data('E2'), got: true }); return { s, T, ev, ok: true, lost };
  }

  /* ---- Figure 3. s: { who: 'A' | 'C' | 'V', app: 'print' | 'ssh', fault: 'none' | 'src' | 'dst' | 'ise' } ---- */
  const GROUP = { 0: 'Unknown', 20: 'Employees', 30: 'Contractors', 40: 'Printers', 50: 'Cameras' }, TAG = { A: 20, C: 30, V: 50, P: 40 }, PORT = { print: 9100, ssh: 22 };
  const CELLS = { '20-40': { name: 'PRINT_ONLY', port: 9100 }, '30-40': { name: 'Deny IP' } };
  /* The switch looks up one cell. An empty cell means the default rule, which permits here as it does in a new ISE. */
  const judge = (src, dst, port) => { const c = CELLS[`${src}-${dst}`]; return c ? { rule: c.name, ok: c.port === port, cell: true } : { rule: 'default, Permit IP', ok: true, cell: false }; };
  function tags(s) {
    const W = { A: 'the employee A', C: 'the contractor C', V: 'the camera V' }[s.who], Up = W[0].toUpperCase() + W.slice(1), vn = s.who === 'V' ? 'IOT' : 'CAMPUS', port = PORT[s.app], src = s.fault === 'src' ? 0 : TAG[s.who], dst = s.fault === 'dst' ? 0 : 40, steps = [], st = { src: null, dst: null, rules: false, ise: true, wrote: null, done: null };
    const add = (note, tracks = [], o = {}) => steps.push({ note, tracks, state: { ...st }, ...o }), mab = s.who === 'V', named = src ? `group ${src}, ${GROUP[src]}` : '';
    st.src = src; add(`${Up} logs in${mab ? ' with its MAC address' : ' with 802.1X'}. ISE answers with a VLAN and ${src ? `the ${named}` : 'forgets the group tag. A rule without it is easy to write, and the login works'}. The VLAN on E1 belongs to the virtual network ${vn}.`, [{ kind: 'slip', text: src ? `tag ${src}` : 'no tag', short: src ? `${src}` : 'none', legs: via('ISE', 'E1'), pkt: { type: 'accept', to: 'E1', who: s.who, sgt: src } }], { phase: 'login' });
    st.dst = dst; st.rules = !!dst; add(dst ? 'P logs in on E2 and gets group 40, Printers. E2 now has a printer, so it downloads the rules whose destination is group 40, and no others.' : 'P logs in on E2, but no tag comes with it. E2 sees no member of group 40, so it doesn’t download any rules for that group.', [{ kind: 'slip', text: dst ? 'tag 40' : 'no tag', short: dst ? '40' : 'none', legs: via('ISE', 'E2'), pkt: { type: 'accept', to: 'E2', who: 'P', sgt: dst } }], { phase: 'login' });
    if (s.fault === 'ise') { st.ise = false; add('ISE loses power. The tags sit on the ports and the rules on E2, so nothing is lost. But nobody new can log in.'); }
    const pkt = { type: 'syn', who: s.who, port, vn, sgt: src }, svc = s.app === 'print' ? 'to print, on TCP port 9100' : 'to open a login on P, on TCP port 22';
    st.wrote = src; add(`${Up} wants ${svc}. E1 writes ${src ? `tag ${src}` : 'tag 0, which means unknown,'} and VNI ${IID[vn]} into the VXLAN header. ${vn === 'IOT' ? 'It looks for P in the virtual network IOT.' : 'It doesn’t judge the packet, because it knows only the sender’s group.'}`, [{ kind: 'dot', legs: [{ from: s.who, to: 'E1' }], pkt }], { phase: 'data' });
    if (vn === 'IOT') {
      add('In IOT, nobody has registered P. The same address in CAMPUS doesn’t count, because the two networks have separate tables. So the packet goes to the border B1, like anything unknown.', [{ kind: 'dot', legs: via('E1', 'B1'), pkt: { ...pkt, to: 'B1' } }], { phase: 'data' });
      st.done = { ok: false, by: 'F', rule: 'no rule permits it' };
      add('B1 hands it to the firewall F, which connects the virtual networks. F has no rule for cameras to printers and drops it. The tag ended at B1, because a plain link doesn’t carry it.', [{ kind: 'dot', legs: [{ from: 'B1', to: 'F' }], pkt: { ...pkt, to: 'F' }, die: { at: 'F', to: 'B1' } }], { phase: 'data' }); return { s, steps, ok: false, by: 'F', src, dst, port, vn };
    }
    const j = judge(src, dst, port);
    add(`The packet crosses the underlay to E2 with ${src ? `tag ${src}` : 'tag 0'}. It uses the links even if E2 is going to drop it.`, [{ kind: 'dot', legs: via('E1', 'E2'), pkt: { ...pkt, to: 'E2' } }], { phase: 'data' });
    st.done = { ok: j.ok, by: 'E2', rule: j.rule };
    const want = CELLS[`${TAG[s.who]}-40`].port === port, wrong = j.ok && !want, cell = `from ${src} to ${dst}`;
    add(!j.cell ? `E2 looks up ${cell} and finds an empty cell. The default rule permits it. ${wrong ? `${s.who === 'C' ? 'The contractor is in' : 'The login goes through'}, and no log shows an error.` : 'The result looks right, but only by luck. Try a contractor.'}`
      : j.ok ? `E2 looks up ${cell} and finds PRINT_ONLY, which permits port 9100. P gets the packet.${st.ise ? '' : ' ISE is still off, and the rule works.'}` : `E2 looks up ${cell} and finds ${j.rule === 'Deny IP' ? 'Deny IP' : 'PRINT_ONLY, which permits port 9100 and nothing else'}. It drops the packet at P’s door.${st.ise ? '' : ' ISE is still off, and the rule works.'}`,
      [{ kind: 'dot', legs: j.ok ? [{ from: 'E2', to: 'P' }] : [], pkt: { ...pkt, to: 'P' }, ...(j.ok ? {} : { die: { at: 'E2', to: 'P' } }) }], { phase: 'data' });
    return { s, steps, ok: j.ok, by: 'E2', src, dst, port, vn, wrong, rule: j.rule };
  }
  const api = { RLOC, ISE, IID, HOST, POOLS, GROUP, TAG, PORT, CELLS, DAY, HOLE, SHORT, hole, find, works, roam, judge, tags };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Sdaccess = api;
})(typeof self !== 'undefined' ? self : this);
