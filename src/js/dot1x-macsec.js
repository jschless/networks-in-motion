/* MACsec on one link with a device M in the middle. No drawing code.
   run() plays the key agreement (MKA), then a ping in both directions. */
(function (root) {
  const C = typeof module !== 'undefined' && module.exports ? require('./dot1x-macsec-crypto.js') : root.Dot1xMacsecCrypto;
  const bytes = s => s.match(/../g).map(x => parseInt(x, 16)), hex = b => b.map(x => x.toString(16).padStart(2, '0')).join(''), macb = m => bytes(m.replace(/:/g, ''));
  const MAC = { A: '02:00:00:00:00:0a', B: '02:00:00:00:00:0b', SW1: '02:00:00:00:51:01', SW1h: '02:00:00:00:51:05', SW2: '02:00:00:00:52:01' }, IP = { A: '10.0.10.21', B: '10.0.10.22' };
  const HELLO = 2, LIFE = 6, TAG = 16, ICV = 16, VLAN = 10;
  /* Invented keys. The typo is in the last digit. */
  const PSK = { cak: bytes('0011223344556677889900aabbccdd10'), typo: bytes('0011223344556677889900aabbccdd11'), ckn: bytes('10000000000000000000000000000000') };
  const MSK = bytes('5a1e0c77d2b94f3866a0c1e25b7d9f04'), SESSION = [13, ...bytes('68c1f0a29b3e4d5786950a1b2c3d4e5f'), ...bytes('71d2e3f40516273849a0b1c2d3e4f506')];
  const MI = { SW1: bytes('b7430e52c18a96fd2071e4a8'), P: bytes('4c9d1fa86235e07b93ce5410') }, NONCE = bytes('9e2b7710c4f35ad8016e8c42b95d37fa');
  /* Which faults make sense on which link. Without EAPOL there is no 802.1X, so that fault and a wrong typed key belong to the link between switches. */
  const NEEDS = { none: ['sw', 'host'], keys: ['sw'], nomac: ['sw', 'host'], eapol: ['sw'], ether: ['sw', 'host'], replay: ['sw', 'host'] };
  /* SecY receive rule: with replay protection, a packet number below the lowest acceptable one is dropped. */
  const late = (pn, next, window = 0) => pn < Math.max(1, next - window);

  function facts(pair) {
    const host = pair === 'host', port = host ? MAC.SW1h : MAC.SW1, peer = host ? MAC.A : MAC.SW2, both = [macb(MAC.A), macb(MAC.SW1h)].flat();
    const cak = host ? C.kdf(MSK, 'IEEE8021 EAP CAK', both) : PSK.cak, ckn = host ? C.kdf(MSK, 'IEEE8021 EAP CKN', [...SESSION, ...both]) : PSK.ckn;
    const sak = C.kdf(cak, 'IEEE8021 SAK', [...NONCE, ...MI.SW1, ...MI.P, ...C.u32(1)]);
    return { host, K: 'SW1', P: host ? 'A' : 'SW2', cak, ckn, sak, prio: host ? { K: 16, P: 255 } : { K: 10, P: 16 }, mac: { K: port, P: peer }, sci: { K: [...macb(port), 0, 1], P: [...macb(peer), 0, 1] } };
  }

  /* o = { pair: 'sw' | 'host', fault: 'none' | 'keys' | 'nomac' | 'eapol' | 'ether' | 'replay', policy: 'must' | 'should' } */
  function run(o) {
    const { pair, fault, policy } = o; if (!NEEDS[fault].includes(pair)) throw new Error(`${fault} doesn’t fit ${pair}`);
    const F = facts(pair), { host, K, P } = F, must = policy === 'must', steps = [], tag = host ? 0 : VLAN;
    const S = { mka: 'no peer', sak: false, K: { tx: 0, next: 1, rx: 0, clearDrop: 0, late: 0 }, P: { tx: 0, next: 1, rx: 0, clearDrop: 0, late: 0 }, port: must ? 'blocked' : 'clear', M: null, ping: 'not sent' };
    const add = (kind, text, x = {}) => steps.push({ kind, text, hops: [], ...x, now: JSON.parse(JSON.stringify(S)) });
    const E = { [K]: 'K', [P]: 'P' };
    /* Over the link through M. stop says who throws the frame away. */
    const over = (kind, from, to, pkt, text, stop) => {
      S.M = { ...pkt, stopped: stop === 'M' };
      add(kind, text, { from, to, pkt, dropAt: stop, hops: stop === from ? [] : stop === 'M' ? [[from, 'M', 'drop']] : [[from, 'M'], ['M', to, ...(stop === to ? ['drop'] : [])]] });
    };
    const mka = (who, mn, x = {}) => ({ mka: true, who, mn, ks: who === 'K', bad: fault === 'keys' && who === 'P', ...x });

    /* ---- Keys ---- */
    if (host) {
      add('start', 'A has logged in with a certificate, and the server has said yes. The login has left a secret, the MSK, on A and on the server. The server hands it to SW1 inside the Accept.');
      over('eap', K, P, { eap: true }, `SW1 tells A that the login worked. ${fault === 'nomac' ? 'SW1 turns the MSK into a CAK, the long-lived key of this link. A could too, but its supplicant doesn’t do MACsec.' : 'Both now turn the MSK into the same CAK, the long-lived key of this link. Nobody had to type it.'}`);
    } else add('start', `The link between SW1 and SW2 comes up. ${fault === 'keys' ? 'Both have a pre-shared key with the same name, but somebody mistyped the last digit on SW2.' : fault === 'nomac' ? 'SW1 has a pre-shared key. Nobody has configured MACsec on SW2.' : 'Both have the same pre-shared key, called the CAK, and the same name for it, the CKN.'} ${must ? `Until there is a session key, ${fault === 'nomac' ? 'SW1 refuses' : 'both ports refuse'} data.` : 'Until there is a session key, data passes in the clear.'}`);

    const first = mka('K', 1);
    let secured = false;
    if (fault === 'keys') {
      over('hello', K, P, first, `SW1 sends its first MKA message with the name of the key. SW2 knows that name. But SW2’s key gives another check value, so SW2 drops the message without an answer.`, P);
      over('hello', P, K, mka('P', 1), 'SW2 sends its own first message, and SW1 drops it for the same reason. Neither end tells the other what is wrong.', K);
      over('again', K, P, mka('K', 2), `This repeats every ${HELLO} seconds, for as long as the link is up. Each end still counts zero peers.`, P);
    } else if (fault === 'nomac') {
      over('hello', K, P, first, `SW1 sends its first MKA message. ${P} doesn’t run MACsec and ignores it.`, P);
      over('again', K, P, mka('K', 2), `SW1 tries again every ${HELLO} seconds and never hears a word. To SW1, this looks exactly like a cable that loses its messages.`, P);
    } else if (fault === 'eapol') {
      over('hello', K, P, first, 'SW1 sends its first MKA message. It is an EAPOL frame to a reserved multicast address. M is an ordinary switch, and an ordinary switch must not forward those.', 'M');
      over('hello', P, K, mka('P', 1), 'SW2’s message ends at M as well. Both configurations are right, and neither end can see the other.', 'M');
      over('again', K, P, mka('K', 2), `Every ${HELLO} seconds, both try again.`, 'M');
    } else {
      secured = true;
      over('hello', K, P, first, `SW1 sends its first MKA message. It holds the name of the CAK, a random member number for SW1, and a check value that only somebody with the CAK can compute.`);
      S.mka = 'one way'; over('answer', P, K, mka('P', 1, { potential: [['K', 1]] }), `${P} checks the value with its own CAK, and it fits. ${P} answers and lists SW1 as a potential peer. Now SW1 knows that ${P} has the CAK too.`);
      S.mka = 'live'; over('sak', K, P, mka('K', 2, { live: [['P', 1]], use: { rx: 1, tx: 0 }, sak: true }), `${host ? 'The switch that checked A is the key server' : `SW1 has the lower priority number, ${F.prio.K} against ${F.prio.P}, so it is the key server`}. It invents the SAK, the key that will encrypt data, wraps it with a key made from the CAK, and sends it.`);
      S.sak = true; over('ready', P, K, mka('P', 2, { live: [['K', 2]], use: { rx: 1, tx: 0 } }), `${P} unwraps the SAK, installs it and reports that it is ready to receive. SW1 waits for this, so that no frame arrives before the key does.`);
      S.mka = 'secured'; S.port = 'encrypted'; over('go', K, P, mka('K', 3, { live: [['P', 2]], use: { rx: 1, tx: 1 } }), `SW1 says that it is now sending with the SAK, and ${P} does the same. The link is secured. From here on, MKA only says “still here” every ${HELLO} seconds. After ${LIFE} seconds of silence, a peer is gone.`);
    }

    /* ---- A ping from A to B ---- */
    const plain = (dir, tagged) => ({ data: true, dir, tag: tagged ? tag : 0 }), size = x => 74 + (x.tag ? 4 : 0) + (x.sec ? TAG + ICV : 0);
    const seal = (who, dir) => ({ ...plain(dir, true), sec: true, who, pn: ++S[who].tx });
    const near = host ? 'A' : K, far = host ? K : P;
    if (!host) { S.ping = 'on the way'; add('in', `A pings B. The frame reaches SW1 without protection, ${size(plain('out'))} bytes long. MACsec has nothing to do with this cable.`, { from: 'A', to: K, pkt: plain('out'), hops: [['A', K]] }); }
    const deliver = text => { S.ping = 'arrived'; add('out', text, { from: far, to: 'B', pkt: plain('out'), hops: [[far, 'B']] }); };
    if (secured) {
      const x = seal(E[near], 'out');
      if (fault === 'ether') {
        S.ping = 'lost'; over('lost', near, far, x, `${near} encrypts the ping. The frame now has EtherType 0x88e5. M forwards EAPOL but doesn’t know this type, or filters it, and drops the frame. MKA stays healthy, so ${must ? 'both ends go on reporting a secured link' : 'should-secure sees no reason to fall back to clear text'}.`, 'M');
        add('end', `Both ends say “secured”, and no data gets through. MKA and data have different EtherTypes, so one can pass without the other. Look for a counter that rises on ${near} as encrypted packets and stays at zero on ${far} as received ones.`);
      } else {
        over('secure', near, far, x, `${near} encrypts everything after the two MAC addresses${tag ? ', the VLAN tag included,' : ''} and sends the frame through M. It is ${size(x)} bytes instead of ${size(x) - 32}. The packet number, ${x.pn}, goes up by one with each frame.`);
        S[E[far]].next = x.pn + 1; S[E[far]].rx++;
        deliver(`${far} checks the value at the end, decrypts, and removes all 32 bytes. ${host ? 'The next cable carries' : 'B gets'} the same 74 bytes that A ${host ? 'would have sent without MACsec' : 'sent'}. Inside ${far}, the frame is readable.`);
        if (fault === 'replay') {
          S[E[far]].late++; S.M = { ...x, copy: true };
          add('replay', `M has kept a copy and sends it again. The key is right and the check value is right, because it is the same frame. But ${far} has already had packet number ${x.pn} and now expects ${x.pn + 1} or higher. It drops the copy.`, { from: 'M', to: far, pkt: { ...x, copy: true }, dropAt: far, hops: [['M', far, 'drop']] });
          add('end', `M can record frames but not replay them. ${far} counts the copy as late. With the replay window at 0, a frame that overtakes another is dropped as well. That is why a carrier link that reorders frames needs a wider window.`);
        } else {
          const y = seal(E[far], 'back'); S[E[near]].next = y.pn + 1; S[E[near]].rx++; S.M = { ...y, stopped: false };
          add('back', `B’s reply comes back in the same way. ${far} counts its own packet numbers, starting at 1, and names itself in the tag. Both directions use the same key, and the name keeps their numbers apart.`, { from: far, to: near, pkt: y, hops: [['B', far], [far, 'M'], ['M', near], ...(host ? [] : [[near, 'A']])], serial: true });
          add('end', `M has seen both frames and has learned that A and B talk, when, and how much. It can’t read or change what they say. ${must ? '' : 'Here should-secure made no difference. It only matters when MKA fails. '}Click SW1 for its counters.`.trim());
        }
      }
    } else {
      const x = plain('out', true), why = { keys: 'the keys differ', nomac: `${P} has no MACsec`, eapol: 'M swallows EAPOL' }[fault];
      if (must) {
        if (host) { S.K.clearDrop++; S.ping = 'lost'; over('refused', near, far, x, 'A pings B in the clear, because it knows nothing else. SW1 accepts only protected frames on this port and drops the ping.', K); }
        else {
          S.K.clearDrop++; S.ping = 'lost'; add('refused', `SW1 has no key for the way to SW2, and must-secure forbids clear text. It drops the ping.`, { from: K, to: P, dropAt: K, hops: [] });
          if (fault === 'nomac') { S.K.clearDrop++; over('refused', P, K, plain('back', true), 'Meanwhile B sends to A. SW2 forwards in the clear and suspects nothing. SW1 drops what isn’t protected. On SW2, everything looks fine.', K); }
        }
        add('end', `The port is up and the link is dead, because ${why}. That is what must-secure means: ${host ? 'no MACsec, no network' : 'better no link than a readable one'}. ${{ keys: 'Compare the key on both ends, digit by digit.', nomac: host ? 'Before you demand MACsec on access ports, find out which devices can do it.' : 'Configure both ends in one go, from a path that doesn’t cross this link.', eapol: 'M has to pass EAPOL, or the two switches have to use another address for it.' }[fault]}`);
      } else {
        over('clear', near, far, x, `There is no key, and should-secure prefers a readable link to a dead one. ${near} sends the ping in the clear, ${size(x)} bytes. M can read all of it and could change it.`);
        deliver(`${far} accepts it, and the ping arrives. ${host ? 'A' : 'Every user'} is happy.`);
        add('end', `Everything works, and nothing is encrypted, because ${why}. No user will ever report this. ${fault === 'eapol' ? 'Worse, anyone in the middle can cause it on purpose by dropping one kind of frame.' : 'You find it only if you watch the MKA session.'} Use should-secure while you migrate, and must-secure afterward.`);
      }
    }
    return { o, F, steps, secured, end: steps[steps.length - 1].now, size };
  }
  const api = { run, facts, late, NEEDS, MAC, IP, PSK, MI, HELLO, LIFE, TAG, ICV, VLAN, bytes, hex, macb };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Dot1xMacsec = api;
})(typeof self !== 'undefined' ? self : this);
