/* Policy-based routing on one interface of R1, packet by packet. A and B send. R2 is provider 1 and the default route, R3 is provider 2
   behind the switch SW, R4 leads to the inside server D. No drawing code. */
(function (root) {
  const IP = { A: '10.1.1.10', B: '10.1.2.10', S: '203.0.113.10', D: '10.9.0.10' }, NH = { R2: '192.0.2.1', R3: '198.51.100.1', R4: '10.1.4.4' };
  /* R1's routing table. It never changes in this figure, except that a dead interface takes its connected subnet along. */
  const RIB = [{ prefix: '10.9.0.0/24', via: 'R4' }, { prefix: '0.0.0.0/0', via: 'R2' }];
  const lookup = dst => (dst === IP.D ? RIB[0] : RIB[1]), WAY = { R2: ['R1', 'R2'], R3: ['R1', 'SW', 'R3'], R4: ['R1', 'R4'] };
  /* st: { fault: false | 'link' | 'far', tracked: is the check in use, up: does the track object say up } */
  function decide(policy, from, to, st) {
    const table = lookup(IP[to]), byTable = why => ({ by: 'table', via: table.via, why });
    if (from !== 'A') return { ...byTable('arrives on another interface, which has no policy'), entry: null };
    if (policy === 'except' && to === 'D') return { ...byTable('entry 10 says deny, and here that means: use the routing table'), entry: 10 };
    const entry = policy === 'except' ? 20 : 10;
    if (policy === 'default' && table.prefix !== '0.0.0.0/0') return { ...byTable(`the table has a specific route, ${table.prefix}, and this policy steps back for one`), entry };
    if (st.fault === 'link') return { ...byTable('the next hop’s interface is down, so R1 skips the set line'), entry };
    if (st.tracked && !st.up) return { ...byTable('track 1 is down, so R1 skips the set line'), entry };
    return { by: 'policy', via: 'R3', entry, why: `entry ${entry} matches the source` };
  }
  function send(policy, from, to, st) {
    const d = decide(policy, from, to, st), path = [from, ...WAY[d.via]]; let end = 'ok', at = null;
    if (d.via === 'R3' && st.fault === 'far') { end = 'dead'; at = 'SW'; } else if (d.via === 'R3' && to === 'D') { end = 'noroute'; at = 'R3'; } else path.push(to);
    return { from, to, ...d, path, end, at };
  }
  const NAME = { S: 'the Internet server S', D: 'the inside server D' }, THEN = { R2: 'provider 1', R3: 'provider 2', R4: 'the inside' };
  const tell = (p, soft, again) => p.end === 'dead' ? (again ? `${p.from} tries S again, with the same result. This goes on until somebody notices.` : `${p.from} sends to ${NAME[p.to]}. The policy still points to R3, and R1’s interface is up, so R1 sends the packet into the dead link behind SW. ${soft ? 'The working default route loses to this policy.' : 'The working default route is never asked.'}`)
    : p.end === 'noroute' ? `${p.from} sends to ${NAME[p.to]}. The policy matches the source and doesn’t care where the packet is going, so R1 hands it to R3. Provider 2 has never heard of 10.9.0.10 and drops it.`
      : p.by === 'policy' ? `${p.from} sends to ${NAME[p.to]}. The source matches the policy, ${soft ? 'and the table has nothing better than a default route, so R1 sends the packet to R3.' : 'so R1 sends the packet to R3. The routing table says R2, but nobody looked.'}`
        : again ? `${p.from} sends to S again. Nothing has changed for ${p.from}: the packet goes to ${p.via} and arrives.` : p.entry === null ? `${p.from} sends to ${NAME[p.to]}. This packet ${p.why}. The routing table decides, and it goes to ${p.via}.`
          : `${p.from} sends to ${NAME[p.to]}. The packet meets the policy, but ${p.why}. It goes to ${p.via}, toward ${THEN[p.via]}.`;
  function run({ policy = 'plain', fault = 'far', check = 'none' } = {}) {
    if (policy === 'default') check = 'none';
    const st = { fault: false, tracked: check === 'track', up: true }, steps = [], add = (note, x = {}) => steps.push({ note, st: { ...st }, ...x }), fly = (from, to) => { const pkt = send(policy, from, to, st), old = steps.some(x => x.pkt && x.pkt.from === from && x.pkt.to === to && x.pkt.why === pkt.why && x.pkt.end === pkt.end); add(tell(pkt, policy === 'default', old), { pkt }); };
    add(`R1 has a policy on the interface toward A. ${{ plain: 'Packets from 10.1.1.0/24 go to R3, provider 2.', except: 'Entry 10 leaves packets to 10.9.0.0/24 alone. Entry 20 sends the rest from 10.1.1.0/24 to R3, provider 2.', default: 'Packets from 10.1.1.0/24 go to R3, provider 2, but only if the table has nothing better than a default route.' }[policy]} The routing table has a default route to R2 and knows nothing about the policy.`);
    fly('A', 'S'); fly('A', 'D'); fly('B', 'S');
    st.fault = fault; add(fault === 'link' ? 'The link between R1 and SW goes down. R1 sees it at once, because the interface goes down with it.' : 'The link between SW and R3 goes down. R1’s own interface stays up, and nothing tells R1.', { event: true });
    fly('A', 'S');
    if (check === 'track') { st.up = false; add(`The probe to R3 gets no answer${fault === 'link' ? ', which only confirms what the interface already said' : ''}. After a 1-second timeout, track 1 goes down. R1 skips the set line that depends on it.`, { event: true, probe: true }); }
    else add(fault === 'link' ? 'Nobody had to check anything. That works only because the failure was on R1’s own interface.' : 'Time passes, and nothing happens. The routing table is correct, the interface is up, and no log mentions a problem.', { event: true });
    fly('A', 'S'); fly('B', 'S');
    return { o: { policy, fault, check }, steps };
  }
  const api = { IP, NH, RIB, WAY, lookup, decide, send, run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RoutecontrolPbr = api;
})(typeof self !== 'undefined' ? self : this);
