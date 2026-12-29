/* Roaming, three models. No drawing code.
   walk(): a phone walks past three APs and decides by itself when to change.
   gap(): what one change costs a voice call, by how the keys are found.
   move(): what two controllers do when the client changes from one to the other. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, R = node ? require('./radio.js') : root.Radio;
  const dB = n => (n < 0 ? '−' : '') + Math.abs(n), f = n => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10), S = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  /* 1. The walk. Metres and seconds. */
  const w = (x1, y1, x2, y2, db = 3) => ({ x1, y1, x2, y2, db });
  const FLOOR = { w: 100, h: 34 }, WALLS = [w(0, 9, 14, 9), w(18, 9, 38, 9), w(42, 9, 62, 9), w(66, 9, 86, 9), w(90, 9, 100, 9), w(0, 24, 26, 24), w(30, 24, 50, 24), w(54, 24, 74, 24), w(78, 24, 100, 24), ...[24, 48, 72].map(x => w(x, 0, x, 9)), ...[14, 38, 62, 86].map(x => w(x, 24, x, 34))];
  const PATH_Y = 20.5, AP_Y = 12.5, SPEED = 1.25, DT = 0.1, IDS = ['AP1', 'AP2', 'AP3'], CHANNEL = { AP1: 36, AP2: 44, AP3: 48 };
  const POWER = { high: 17, mid: 11, low: 5 }, PHONE = 14;
  /* look: the phone starts to search below this signal. better: a new AP must be this much louder. */
  const CLIENT = { normal: { look: -70, better: 8, listens: true }, sticky: { look: -80, better: 8, listens: true }, deaf: { look: -80, better: 8, listens: false }, nervous: { look: -55, better: 1, listens: true, rest: 0.3 } };
  /* A phone hears nothing of its call's AP while it listens elsewhere. 25 channels of 20 MHz in the 5 GHz band, a little over one beacon interval on each. */
  const CHANNELS = 25, DWELL = 0.11, REST = 2, NAG = -78, REJOIN = 1.5;
  const home = gap => Object.fromEntries(IDS.map((id, i) => [id, { x: 50 + (i - 1) * gap, y: AP_Y }]));
  /* Walls, bodies and doors move the signal by a few dB, from place to place and from second to second. The same on every walk. */
  const wobble = (i, x, t) => 1.4 * Math.sin(x / 1.6 + 2.1 * i) + 2.2 * Math.sin(t / 0.62 + 2.6 * i) + 1.2 * Math.sin(t / 0.23 + 4 * i), STOP = 14;
  function walk({ client = 'normal', power = 'high', gap = 30, help = 'none', places = {} } = {}) {
    const c = CLIENT[client], P = {}, at = { ...home(+gap), ...places }, h = home(+gap); for (const id of IDS) P[id] = { ...at[id], dbm: POWER[power] };
    const x0 = Math.max(3, h.AP1.x - 5), x1 = Math.min(97, h.AP3.x + 5), stand = 50 - gap / 2, t1 = (stand - x0) / SPEED, n = Math.round(((x1 - x0) / SPEED + STOP) / DT), T = n * DT, X = t => (t < t1 ? x0 + t * SPEED : t < t1 + STOP ? stand : Math.min(x1, x0 + (t - STOP) * SPEED));
    const sig = (id, x, t) => Math.round(P[id].dbm - R.loss(P[id], { x, y: PATH_Y }, WALLS) + wobble(IDS.indexOf(id), x, t));
    const best = (s, not) => IDS.filter(id => id !== not).reduce((a, b) => (s[b] > s[a] ? b : a)), rate = v => (v < R.SENSE ? null : R.best(v, 20)), mb = v => rate(v)?.mbps ?? 0;
    const k = help !== 'none', v = help === 'kv', scan = k ? 2 * DWELL : CHANNELS * DWELL, steps = [], log = [], seen = {}, first = key => !seen[key] && (seen[key] = true);
    let cur, phase = 'stay', until = 1, nagged = false, passed = false, reply = null, left = null;
    const put = (t, kind, text, more = {}) => log.push({ t, kind, text, ap: cur, ...more });
    const go = (t, to, s, why) => {
      const from = cur, back = left === to, d = s[to] - s[from]; left = from; cur = to; phase = 'stay'; until = t + (c.rest ?? 1); nagged = passed = false;
      put(t, 'roam', `${why || (back ? `Back to ${to}, which is now ${d} dB louder than ${from}.` : `${to} is at ${dB(s[to])} dBm, ${d} dB louder than ${from}, so the phone moves.`)} ` + (first('roam') ? `It sends its reassociation request to ${to}, and ${from} hears about it from the network. ` : '') + (mb(s[to]) === mb(s[from]) ? 'The rate stays the same.' : `The rate goes from ${mb(s[from])} to ${mb(s[to])} Mb/s.`), { from, to, signal: s[to], back });
    };
    for (let i = 0; i <= n; i++) {
      const t = i * DT, x = X(t), s = {}; for (const id of IDS) s[id] = sig(id, x, t);
      if (!i) { cur = best(s); put(0, 'start', `The phone is on ${cur} at ${dB(s[cur])} dBm. It watches the signal by itself. ` + (client === 'nervous' ? 'This one looks for something better almost all the time, and 1 dB is enough.' : `It will look for another AP only below ${dB(c.look)} dBm, and will move only for one that is ${c.better} dB louder.`)); }
      if (phase === 'lost') {
        if (t >= until) { const b = best(s); if (s[b] >= R.SENSE + 6) { cur = b; phase = 'stay'; until = t + 1; nagged = passed = false; left = null; put(t, 'join', `The phone finds ${b} at ${dB(s[b])} dBm and joins from the start, with a new call.`, { to: b, signal: s[b] }); } }
      } else if (s[cur] < R.SENSE) {
        const b = best(s, cur), here = s[b] >= R.GOOD; phase = 'lost'; until = t + REJOIN;
        put(t, 'lost', !first('lost') ? `${cur} is too weak again, and the call drops. ${here ? `${b} is at ${dB(s[b])} dBm, and the phone never moved.` : `The best other AP is ${b} at ${dB(s[b])} dBm.`}` : `${cur} is below ${dB(R.SENSE)} dBm, too weak for even the slowest rate. The call drops. ` + (here ? `${b} is right here at ${dB(s[b])} dBm. The phone just never moved.` : `The best other AP is ${b} at ${dB(s[b])} dBm. ${s[b] < -75 ? 'This is a hole in the coverage, and no roaming setting fills it.' : 'The phone looked too late.'}`), { from: cur }); cur = null;
      } else if (reply) {
        if (t >= reply.t - 1e-9) { const r = reply; reply = null; if (r.ok) { go(t, r.to, s, `The phone accepts and moves to ${r.to} at ${dB(s[r.to])} dBm.`); log[log.length - 1].asked = true; } else { put(t, 'no', `The phone says no and stays on ${cur}. The standard leaves the decision to the client, so ${cur} can only watch.`, { to: r.to }); phase = 'stay'; } }
      } else {
        const b = best(s, cur), d = s[b] - s[cur], up = R.rssi({ x, y: PATH_Y, dbm: PHONE }, P[cur], WALLS), upB = R.rssi({ x, y: PATH_Y, dbm: PHONE }, P[b], WALLS);
        if (v && !nagged && up <= NAG && upB - up >= 8) { nagged = true; phase = 'stay'; reply = { t: t + 1, to: b, ok: c.listens }; put(t, 'nag', `${cur} hears the phone at only ${dB(up)} dBm, and the controller knows that ${b} hears it better. So ${cur} sends an 802.11v request: please move to ${b}.`, { to: b, signal: up }); }
        else if (phase === 'scan') {
          if (t >= until - 1e-9) {
            if (d >= c.better) go(t, b, s); else { phase = 'stay'; until = t + (c.rest ?? REST); if (first('none' + cur)) put(t, 'none', `It finds ${b} at ${dB(s[b])} dBm, and ${cur} is now at ${dB(s[cur])}. ` + (d < 0 ? `${cur} is still the best, so the phone stays and looks again soon.` : `That is less than ${c.better} dB better, so the phone stays and looks again soon.`)); }
          }
        } else if (s[cur] < c.look && t >= until) {
          phase = 'scan'; until = t + scan;
          if (first('look' + cur) && client !== 'nervous') put(t, 'look', `${cur} is down to ${dB(s[cur])} dBm, so the phone starts to look. ` + (k ? (first('k') ? `It asks ${cur} for a neighbor list first (802.11k), and then listens on the two channels in the answer.` : 'It has a neighbor list and listens on two channels.') : first('all') ? `Nobody told it where the other APs are, so it listens on ${CHANNELS} channels in turn. That takes almost three seconds.` : `It goes through all ${CHANNELS} channels again.`));
          else if (client === 'nervous' && first('look')) put(t, 'look', k ? `The phone looks around already at ${dB(s[cur])} dBm${s[cur] >= -62 ? ', which is a very good signal' : ''}. It asks ${cur} for a neighbor list (802.11k) and listens on two channels.` : `The phone looks around already at ${dB(s[cur])} dBm${s[cur] >= -62 ? ', which is a very good signal' : ''}. Each search through ${CHANNELS} channels takes it away from its call.`);
        } else if (!passed && d >= 15 && s[cur] >= c.look && client !== 'nervous') { passed = true; put(t, 'pass', `${b} is now ${d} dB louder than ${cur}, but the phone hasn’t looked. ${cur} is above its limit of ${dB(c.look)} dBm, so as far as the phone knows, all is well. It gets ${mb(s[cur])} Mb/s and could have ${mb(s[b])}.`); }
      }
      steps.push({ t, x, s, cur, phase, rate: cur ? mb(s[cur]) : 0 });
    }
    const roams = log.filter(e => e.kind === 'roam'), weak = steps.filter(q => !q.cur || q.s[q.cur] < R.GOOD), miss = weak.filter(q => q.s[best(q.s)] >= R.GOOD), pc = l => Math.round((100 * l.length) / steps.length), avg = steps.reduce((a, q) => a + q.rate, 0) / steps.length, drops = log.filter(e => e.kind === 'lost').length;
    const sum = { roams: roams.length, back: roams.filter(e => e.back).length, weak: pc(weak), miss: pc(miss), avg: f(avg), drops };
    put(T, 'end', `${S(sum.roams, 'roam')}${drops ? ` and ${S(drops, 'dropped call')}` : ''}, and ${sum.avg} Mb/s on average. ` + (!sum.weak ? 'The signal never fell below −67 dBm.' : `The phone was below −67 dBm for ${sum.weak}% of the walk. ` + (sum.weak <= 25 ? 'Around a change, that is normal.' : sum.miss * 2 > sum.weak ? 'Most of that time, another AP was loud enough. That is a roaming problem.' : 'For most of that, no AP was loud enough. That is a coverage problem.')) + (sum.back > 1 ? ` It went back ${sum.back === 2 ? 'twice' : sum.back + ' times'} to an AP it had just left, and each change interrupts the call.` : ''));
    return { P, T, x0, x1, t1, t2: t1 + STOP, stand, steps, log, sum, sig, client: c, k, v, at: t => steps[Math.max(0, Math.min(n, Math.round(t / DT)))], event: t => log.filter(e => e.t <= t + 1e-6).pop() };
  }

  /* 2. The gap. Milliseconds. Typical values, not measurements. */
  const AIR = 5, HOP = 10, SERVER = 8, ROUNDS = 9, VOICE = 20, RTT = { lan: 2, wan: 60 }, METHOD = { full: 'Full 802.1X', cache: 'PMK cache', okc: 'OKC', ft: '802.11r' };
  /* Does AP2 already have a key for this phone? */
  const ready = (how, where) => ({ full: false, cache: where === 'back', okc: where !== 'group', ft: where !== 'group' }[how]);
  function gap({ how = 'full', where = 'new', server = 'lan' } = {}) {
    const ok = ready(how, where), rtt = RTT[server], ev = []; let t = 0;
    const add = (from, to, label, short, ms, note, pkt, more = {}) => { ev.push({ from, to, label, short, a: t, b: t + ms, note, pkt, ...more }); t += ms; }, P = 'Phone', A = 'AP2', AS = 'AS';
    t = -40; add(P, 'AP1', 'voice', 'voice', 40, 'The call runs through AP1, with one voice packet every 20 ms each way. The phone has already found AP2 and decides to move.', null, { data: true });
    t = HOP; const fast = ok && how === 'ft';
    if (fast) {
      add(P, A, 'FT authentication 1', 'FT auth 1', AIR, 'The phone has left AP1’s channel, and the voice stops. In 802.11r, the first frame to AP2 already carries the key exchange: a random number, and the name of a key that the phone got at its first login.', 'ft1');
      add(A, P, 'FT authentication 2', 'FT auth 2', AIR, 'AP2 answers with its own random number. Both sides now have all the ingredients, so both compute the session key. Nobody asks the login server.', 'ft2');
      add(P, A, 'FT reassociation', 'reassoc', AIR, 'The reassociation request carries an integrity code made with the new key. It proves that the phone has the right key.', 'ft3');
      add(A, P, 'FT reassociation OK', 'OK', AIR, 'AP2 proves the same and adds the group key. The four-way handshake was packed into these four frames.', 'ft4');
    } else {
      add(P, A, 'open authentication', 'auth', AIR, 'The phone has left AP1’s channel, and the voice stops. This first pair of frames is a leftover from the first standard and proves nothing.', 'auth1');
      add(A, P, 'open authentication OK', 'OK', AIR, 'AP2 says yes. It says yes to everybody at this point.', 'auth2');
      const offer = how === 'cache' ? 'The phone remembers a key from an earlier visit' + (ok ? ' to AP2 and sends its name, the PMKID.' : ', but not from this AP. So it has nothing to offer.') : how === 'okc' ? (ok ? 'The phone has never logged in through AP2, but it bets that AP2’s controller shares keys between its APs. It computes the name the key would have here and sends it.' : 'The phone bets that AP2 shares keys with AP1 and sends the name that the key would have here.') : how === 'ft' ? 'AP2 announces another mobility domain than AP1. The phone’s 802.11r keys are worth nothing here, so it asks for an ordinary login.' : 'The phone asks to join and names AP1 as its current AP. It offers no key.';
      add(P, A, 'reassociation', 'reassoc', AIR, offer, how === 'okc' || (how === 'cache' && ok) ? 're1k' : 're1');
      add(A, P, 'reassociation OK', 'OK', AIR, ok ? 'AP2 knows the key by that name, so it skips the whole login. Only the four-way handshake is left.' : how === 'okc' ? 'AP2 belongs to another mobility group and doesn’t know the key. It doesn’t complain. It just starts a full login.' : 'The radio part is done, but AP2 blocks everything except the login.', 're2');
      if (!ok) {
        add(A, P, 'who are you? (EAP)', 'EAP who?', AIR, 'Now 802.1X begins, as on a switch port. The call has been silent for a while already.', 'eap1');
        add(P, A, 'identity (EAP)', 'identity', AIR, 'The phone answers with its name. Its certificate comes later, inside TLS.', 'eap2');
        add(A, AS, 'Access-Request', 'request', rtt / 2, `The controller hands the login to the RADIUS server${server === 'wan' ? ', which is in another city. Each question costs a 60 ms round trip.' : ' in the same building.'}`, 'rad1');
        add(AS, A, 'Access-Challenge', 'challenge', SERVER + rtt / 2, 'The server wants to start EAP-TLS. The controller passes that on to the phone without reading it.', 'rad2');
        add(P, AS, `${ROUNDS - 1} more round trips`, `${ROUNDS - 1} more`, 2 * AIR + (ROUNDS - 1) * (2 * AIR + rtt + SERVER) - SERVER - rtt / 2, `The certificates don’t fit into one message, so it takes about ${ROUNDS - 1} more trips to the server and back. ${server === 'wan' ? 'The distance to the server is almost the whole gap.' : 'This is most of the gap, even with a server next door.'}`, null);
        add(AS, A, 'Access-Accept', 'accept', SERVER + rtt / 2, 'The server accepts and sends the master key (PMK) to the controller. The phone has computed the same key by itself. This key is what the other methods save.', 'rad3');
        add(A, P, 'EAP success', 'success', AIR, 'The login is over, but the traffic keys don’t exist yet.', 'eap3');
      }
      [`The four-way handshake turns the ${ok ? 'cached' : 'new'} master key into a session key. AP2 sends its random number.`, 'The phone sends its own random number and proves that it has the master key.', 'AP2 proves the same and sends the group key.', 'The phone confirms and starts to use the keys.'].forEach((note, i) => add(i % 2 ? P : A, i % 2 ? A : P, `key message ${i + 1}`, `key ${i + 1}`, AIR, note, 'key' + (i + 1)));
    }
    const ms = t, lost = Math.round(ms / VOICE);
    add(P, A, 'voice', 'voice', 40, `The voice is back after about ${ms} ms, or ${S(lost, 'lost packet')} each way. ` + (ms > 150 ? 'That is a hole in a word, and everybody on the call notices.' : ms > 50 ? 'Some people hear a click.' : 'The phone fills such a short gap with a guess, and nobody notices.') + (!ok && how !== 'full' ? ` ${METHOD[how]} was on, and it didn’t help here.` : ''), null, { data: true });
    return { ev, ms, lost, ok, air: ev.filter(e => !e.data && (e.from === A || e.to === A) && ![e.from, e.to].includes(AS)).length + (ok ? 0 : 2 * (ROUNDS - 1)), trips: ok ? 0 : ROUNDS, how, where, server };
  }

  /* 3. Two controllers. VLAN 20 has the subnet 10.0.20.0/24 behind WLC1. */
  const IP = '10.0.20.57', GUEST = '192.168.200.57';
  function move({ kind = 'same', tunnel = 'up' } = {}) {
    const g = kind === 'guest', up = tunnel === 'up', ev = [], ip = g ? GUEST : IP;
    const old = g ? ['P', 'AP1', 'WLC1', 'GA'] : ['P', 'AP1', 'WLC1', 'S1'];
    let s = { ap: 'AP1', path: old, ip, role: g ? { WLC1: 'Export Foreign', GA: 'Export Anchor' } : { WLC1: 'Local' }, works: true };
    const add = (note, change = {}, slip = null) => { s = { ...s, ...change }; ev.push({ note, s, slip }); };
    add(g ? `A guest is on AP1. WLC1 puts all its traffic into a tunnel to GA, the guest anchor in the DMZ. The address ${ip} comes from there, and the campus never sees a guest packet in the open.` : `The phone is on AP1 with the address ${ip} from VLAN 20. Its traffic enters the wired network at WLC1.`);
    add(`The phone moves to AP2, which belongs to WLC2. WLC2 has never heard of it.`, { ap: 'AP2', path: null, works: false }, { from: 'P', to: 'AP2', text: 'reassociation', short: 'reassoc' });
    if (!g) {
      if (up) {
        add('WLC2 asks its mobility peers whether anyone knows this client. This goes over UDP 16666.', {}, { from: 'WLC2', to: 'WLC1', text: 'who has it?', short: 'who?' });
        add('WLC1 does, and it hands over the client’s record: who it is, its keys, its address and VLAN 20.', {}, { from: 'WLC1', to: 'WLC2', text: 'client record', short: 'record' });
        if (kind === 'same') {
          add('WLC2 also has VLAN 20. So it takes over the client, and WLC1 deletes its entry. This is a layer 2 roam. The switch learns the phone’s MAC address on another port.', { role: { WLC2: 'Local' }, path: ['P', 'AP2', 'WLC2', 'S1'], works: true });
          add(`The phone keeps ${ip}, and its traffic now enters at WLC2. Nothing passes through WLC1 any more.`);
        } else {
          add(`WLC2 has VLAN 30 here, where ${ip} doesn’t fit. So WLC1 stays responsible for the address and becomes the anchor. WLC2 becomes the foreign controller, which only runs the radio side. This is a layer 3 roam.`, { role: { WLC1: 'Export Anchor', WLC2: 'Export Foreign' }, path: ['P', 'AP2', 'WLC2', 'WLC1', 'S1'], works: true });
          add(`The phone keeps ${ip} and notices nothing. Its traffic crosses the tunnel on UDP 16667 and still enters the network at WLC1, for as long as the phone stays connected. If WLC1 fails now, this phone loses its connection too.`);
        }
      } else {
        add('WLC2 asks its mobility peer, but a firewall drops UDP 16666. No answer comes.', {}, { from: 'WLC2', to: 'WLC1', text: 'who has it?', short: 'who?', lost: true });
        add('So WLC2 treats the phone as a new client, with a full login. Meanwhile WLC1 still lists the phone as its own.', { role: { WLC1: 'Local', WLC2: 'Local' } });
        if (kind === 'same') add(`Both controllers use VLAN 20, so ${ip} still fits. The phone works again after the login. The only trace is a long gap at the border between the two controllers.`, { path: ['P', 'AP2', 'WLC2', 'S1'], works: true });
        else add(`WLC2 puts the phone into VLAN 30, where ${ip} is useless. Every call and session breaks, and the phone must ask DHCP for a new address. The signal is perfect the whole time.`, { path: null, works: false });
      }
    } else if (up) {
      add('Guests of WLC2 have the same anchor. WLC2 passes the client to GA over its own tunnel.', {}, { from: 'WLC2', to: 'GA', text: 'client joins', short: 'joins' });
      add('GA already knows this guest and accepts. WLC2 becomes the foreign controller.', { role: { WLC2: 'Export Foreign', GA: 'Export Anchor' }, path: ['P', 'AP2', 'WLC2', 'GA'], works: true }, { from: 'GA', to: 'WLC2', text: 'accepted', short: 'OK' });
      add(`The guest keeps ${ip}, because the address never lived on WLC1 or WLC2. The anchor doesn’t move, whatever AP the guest uses.`);
    } else {
      add('Guests of WLC2 have the same anchor, but a firewall blocks the tunnel from WLC2 to GA.', {}, { from: 'WLC2', to: 'GA', text: 'client joins', short: 'joins', lost: true });
      add('WLC2 has nowhere to put the guest. The network name is on the air and the signal is good, but there is no address and no internet on AP2. Guests on AP1 are fine.', { role: { WLC1: 'Export Foreign', GA: 'Export Anchor' }, works: false });
    }
    return { ev, kind, up };
  }

  const api = { FLOOR, WALLS, PATH_Y, IDS, CHANNEL, POWER, PHONE, CLIENT, CHANNELS, DWELL, STOP, METHOD, RTT, ROUNDS, VOICE, walk, gap, ready, move, IP, GUEST, dB, f };
  if (node) module.exports = api; else root.Roam = api;
})(typeof self !== 'undefined' ? self : this);
