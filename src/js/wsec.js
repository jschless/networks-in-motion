/* Wireless security: what a listener gets, what protected management frames do, and who can join which network. No DOM. */
(function (root) {
  const R = typeof module !== 'undefined' && module.exports ? require('./radio.js') : root.Radio;

  /* ---- 1. A listener outside the building ---- */
  const FLOOR = { w: 56, h: 26 }, WALLS = [{ x1: 34, y1: 0, x2: 34, y2: 26, db: 8 }, { x1: 11, y1: 0, x2: 11, y2: 8, db: 3 }, { x1: 0, y1: 8, x2: 11, y2: 8, db: 3 }, { x1: 23, y1: 18, x2: 34, y2: 18, db: 3 }, { x1: 23, y1: 18, x2: 23, y2: 26, db: 3 }];
  const PLACE = { AP1: { x: 17, y: 13, dbm: 17 }, P: { x: 26, y: 7, dbm: 14 }, L: { x: 43, y: 17, dbm: 14 } };
  const NETS = { open: { name: 'Open', ssid: 'Guest', akm: null }, owe: { name: 'OWE', ssid: 'Guest', akm: 18 }, wpa2: { name: 'WPA2-Personal', ssid: 'Corp', akm: 2 }, wpa3: { name: 'WPA3-Personal', ssid: 'Corp', akm: 8 }, ent: { name: 'WPA3-Enterprise', ssid: 'Corp', akm: 5 } };
  const SITE = 'bank.example', OUTER = 'anonymous@example.com';
  const FRAMES = {
    open: ['beacon', 'join', 'dns'], owe: ['beacon', 'join', 'dh', 'm1', 'm2', 'm3', 'dns'], wpa2: ['beacon', 'join', 'm1', 'm2', 'm3', 'dns'],
    wpa3: ['beacon', 'commitP', 'commitA', 'confirmP', 'confirmA', 'join', 'm1', 'm2', 'm3', 'dns'], ent: ['beacon', 'join', 'name', 'tls', 'proof', 'success', 'm1', 'm2', 'm3', 'dns'],
  };
  const UP = ['join', 'commitP', 'confirmP', 'name', 'proof', 'm2'];
  const LABEL = { beacon: 'Beacon', join: 'Join', dh: 'Answer', commitP: 'Commit', commitA: 'Commit', confirmP: 'Confirm', confirmA: 'Confirm', name: 'Name', tls: 'TLS', proof: 'Proof', success: 'Success', m1: 'Key 1', m2: 'Key 2', m3: 'Key 3', dns: 'Data', later: 'Later' };
  const LONG = { beacon: 'Beacon', join: 'Association request', dh: 'Association response', commitP: 'SAE commit', commitA: 'SAE commit', confirmP: 'SAE confirm', confirmA: 'SAE confirm', name: 'EAP identity', tls: 'EAP-TLS start', proof: 'End of the TLS handshake', success: 'EAP success', m1: 'EAPOL-Key 1 of 4', m2: 'EAPOL-Key 2 of 4', m3: 'EAPOL-Key 3 of 4', dns: 'DNS answer' };

  /* secret: 'never' | 'later' | 'now', when L gets the passphrase, or P's login in the Enterprise network. at: where L stands. */
  function listen({ net, secret, at = PLACE.L }) {
    const P = { ...PLACE, L: { ...PLACE.L, ...at } }, sig = { AP1: R.rssi(P.AP1, P.L, WALLS), P: R.rssi(P.P, P.L, WALLS) }, hears = id => sig[id] >= R.SENSE;
    const got = new Set(), ev = [], word = secret === 'later' ? 'later' : secret;
    /* One recording of a WPA2 join holds both random numbers and one integrity code. That is all a guess needs. */
    const proof = () => net === 'wpa2' && got.has('m2') && (got.has('m1') || got.has('m3'));
    const view = late => {
      const knows = secret === 'now' || (late && secret === 'later'), any = got.size > 0, data = got.has('dns'), opens = net === 'open' || (proof() && knows);
      return {
        any, data, opens, knows, guess: net === 'wpa2' ? (proof() ? (knows ? 'known' : 'yes') : 'notyet') : net === 'wpa3' ? (knows ? 'known' : 'no') : 'none',
        login: net === 'ent' && got.has('name') ? OUTER : null, content: !data ? null : opens ? SITE : 'sealed',
      };
    };
    for (const id of [...FRAMES[net], 'later']) {
      const from = id === 'later' ? null : UP.includes(id) ? 'P' : 'AP1', heard = from ? hears(from) : false;
      if (heard) got.add(id);
      const v = view(id === 'later');
      ev.push({ id, from, to: from === 'P' ? 'AP1' : 'P', heard, view: v, note: '' });
      ev[ev.length - 1].note = text(net, id, word, heard, v, from);
    }
    return { net, secret, P, sig, hears, ev, both: hears('AP1') && hears('P') };
  }
  function text(net, id, secret, heard, v, from) {
    if (id === 'later') return after(net, secret, v);
    const T = {
      beacon: { open: 'AP1 announces the network Guest. The beacon asks for no security at all, and everyone in range can read that.', owe: 'AP1 announces Guest and offers OWE, opportunistic wireless encryption. There is no passphrase, but there will be keys.', wpa2: 'AP1 announces Corp and asks for a pre-shared key. The name, the address and the kind of security are always public.', wpa3: 'AP1 announces Corp, asks for SAE and requires management frame protection. All of that is public.', ent: 'AP1 announces Corp and asks for 802.1X, so each user logs in as themselves.' },
      join: { open: 'P asks to join and is in. Nobody proved anything, and no key was made.', owe: 'P joins and sends a public number inside its request. The secret number it was made from stays inside P.', wpa2: 'P joins. Nothing secret has been used yet.', wpa3: 'Only now does P associate. Both sides already share a fresh master key that nobody else has.', ent: 'P associates, but gets no further than the login.' },
      dh: 'AP1 answers with a public number of its own. Each side mixes its secret with the other’s public number, and both get the same key. L has both public numbers and still can’t work out the key.',
      commitP: 'P starts SAE. It sends two numbers made from the passphrase and from a secret that it picked just now. They look random, and no guess at the passphrase can be checked against them.',
      commitA: 'AP1 does the same with its own secret. The two sides now have a common key, if they used the same passphrase.',
      confirmP: 'P proves that it has the key. The proof depends on both secrets, and L has neither. A wrong guess and the right one look the same to L.',
      confirmA: 'AP1 proves itself too, so P knows that this network has the passphrase. Somebody who guesses has to do it live, one try for each exchange, and AP1 sees every try.',
      name: `P gives a name for the login. The real one belongs inside the encrypted tunnel, so a careful setup sends ${OUTER} here.`,
      tls: 'The server behind AP1 starts TLS. Certificates cross next. Up to TLS 1.2 L can read them, and in EAP-TLS that includes the name in P’s certificate. TLS 1.3 hides them.',
      proof: 'The handshake ends, encrypted. P has checked the server’s certificate and shown its own. No password was sent, so there is nothing to guess.',
      success: 'The server accepts P. Both now have a master key from the TLS session, and the server hands a copy to the controller.',
      m1: { owe: 'The four-way handshake starts with AP1’s random number. It is public, as always.', wpa2: 'The four-way handshake starts. AP1 sends its random number in the clear.', wpa3: 'The four-way handshake is the same as in WPA2. But it starts from the fresh master key and not from the passphrase.', ent: 'The four-way handshake starts from the master key of this login.' },
      m2: { owe: 'P answers with its own random number and an integrity code. The code comes from a key with full strength, so guessing is hopeless.', wpa2: secret === 'now' ? 'P answers with its random number and an integrity code. L works here and knows the passphrase. With both random numbers, L now computes the same keys as P.' : 'P answers with its random number and an integrity code. The code is computed from the passphrase and from things that L just heard. So L can take the recording home and check guesses there, unseen and as fast as its hardware allows.', wpa3: secret === 'now' ? 'P answers. L knows the passphrase, and it doesn’t help: the key also depends on two secret numbers that never crossed the air.' : 'P answers with an integrity code. It comes from a random master key and not from the passphrase, so there is nothing here to check a guess against.', ent: 'P answers with an integrity code, made from a random master key. There is nothing to guess.' },
      m3: { owe: 'AP1 confirms, and P’s last message closes the handshake. From here on, frames are encrypted.', wpa2: 'AP1 confirms, and P’s last message closes the handshake. From here on, frames are encrypted.', wpa3: 'AP1 confirms, and P’s last message closes the handshake. From here on, frames are encrypted.', ent: 'AP1 confirms, and P’s last message closes the handshake. From here on, frames are encrypted.' },
      dns: v.content === SITE ? (net === 'open' ? `P looks up a website, and L reads the answer: ${SITE}. HTTPS would hide the pages, but not which sites P visits.` : `P looks up ${SITE}. The frame is encrypted, and L decrypts it. Everyone who knows the passphrase and heard the join can do that.`)
        : net === 'open' ? 'P looks up a website. The answer crosses the air unencrypted.' : net === 'wpa2' && secret === 'now' ? 'P looks up a website, and the answer is encrypted. L knows the passphrase but missed part of the join, so this recording stays closed.' : 'P looks up a website. L sees that a frame of this length went to P, and nothing of what is in it.',
    }[id];
    const s = typeof T === 'string' ? T : T[net], miss = `${from} is too far from L, so L misses this one.`;
    if (heard) return s;
    /* The sentences that speak of L would be wrong when L hears nothing. */
    return { beacon: 'AP1 announces the network. ', join: 'P asks to join. ', m2: 'P answers with its random number and an integrity code. ', dns: 'P looks up a website. ' }[id] ? { beacon: 'AP1 announces the network. ', join: 'P asks to join. ', m2: 'P answers with its random number and an integrity code. ', dns: 'P looks up a website. ' }[id] + miss : `${LONG[id]}: ${miss}`;
  }
  function after(net, secret, v) {
    if (!v.any) return 'A year later. L has recorded nothing, because no signal reached it. Don’t count on that: a better antenna brings the network back.';
    if (net === 'open') return v.data ? 'A year later, the recording is as readable as on the first day.' : 'A year later. L recorded no data, so there is nothing to read. Closer to the building there would be.';
    if (net === 'owe') return 'A year later. There is no passphrase that could leak, and both secret numbers were deleted when P left. The recording stays closed.';
    if (net === 'ent') return secret === 'never' ? 'A year later. The recording stays closed. When P’s owner leaves, one account is switched off and nobody else notices.' : secret === 'now' ? 'A year later. L has a login of its own on this network, and it opens nothing of P’s. Every login has its own keys.' : 'A year later, P’s private key leaks. The recording stays closed, because TLS made its keys from numbers that both sides have deleted. The stolen key does allow new logins, so revoke the certificate.';
    if (net === 'wpa3') return secret === 'never' ? 'A year later. The recording is still closed, and nothing in it helps to guess the passphrase.' : `A year later${secret === 'later' ? ', the passphrase leaks' : '. L has known the passphrase all along'}. The recording stays closed, because the secret numbers behind its key are gone. This is forward secrecy.${secret === 'later' ? ' But L can join now, so change the passphrase.' : ''}`;
    if (v.opens) return secret === 'later' ? 'A year later, the passphrase leaks. L computes the old keys from the recorded handshake and reads everything it saved.' : 'A year later, L still reads every recording for which it heard the join.';
    if (v.guess === 'yes') return 'A year later. L may still be guessing. A long random passphrase holds out. A company name with a year at the end does not.';
    return secret === 'never' ? 'A year later. L didn’t hear both sides of the handshake, so it has nothing to check guesses against. A better antenna would change that.' : 'A year later. L has the passphrase but only half of the handshake, so this recording stays closed. A better antenna would have changed that.';
  }

  /* ---- 2. Protected management frames ---- */
  /* SA Query times are the defaults of the standard's MIB, in time units of 1.024 ms. */
  const SAQ = { retry: 201, max: 1000 }, TU = 1.024, tries = Math.floor(SAQ.max / SAQ.retry) + 1;
  function deauth({ net, client, event }) {
    const can = client === 'yes', on = net !== 'off' && can, ev = [], st = { Phone: 'Down', AP1: 'Down' };
    const add = (note, x = {}, now = {}) => { Object.assign(st, now); ev.push({ note, ...x, state: { Phone: st.Phone, AP1: st.AP1 } }); };
    const msg = (from, to, label, short, kind, note, now, x = {}) => add(note, { from, to, label, short, pkt: { kind, ...x.pkt }, ...x.ev }, now);
    const mfp = can ? 'capable' : 'no';
    if (net === 'required' && !can) {
      msg('Phone', 'AP1', 'Association request', 'Join', 'assoc', 'The phone asks to join. The security element in its request says that it can’t protect management frames.', {}, { pkt: { mfp } });
      msg('AP1', 'Phone', 'Refused, status 31', 'Refused', 'answer', 'AP1 refuses it with status 31, “robust management frame policy violation”. The passphrase was never the problem, but the user will type it again and again.', {}, { pkt: { status: 31 } });
      add('The phone stays off the network, whatever anybody forges. This is the price of “required”. Find such devices while the setting is still “optional”.');
      return { ev, on, can, refused: true, net, event };
    }
    msg('Phone', 'AP1', 'Association request', 'Join', 'assoc', on ? 'The phone joins. Its request says that it can protect management frames. The network offers that too, so both will do it.' : net === 'off' ? `The phone joins. ${can ? 'It could protect management frames, but the network doesn’t offer it.' : 'Neither side protects management frames.'}` : 'The phone joins. The network offers protection, but this phone can’t do it. “Optional” lets it in without.', { Phone: 'Up', AP1: 'Up' }, { pkt: { mfp } });
    const back = note => msg('Phone', 'AP1', 'Association request', 'Join', 'assoc', note, { Phone: 'Up', AP1: 'Up' }, { pkt: { mfp } });
    if (event === 'forged') {
      if (!on) {
        msg('Stranger', 'Phone', 'Deauthentication', 'Deauth', 'deauth', 'A stranger sends a goodbye with AP1’s address as the sender. The phone has no way to check it, so it believes it and drops the connection.', { Phone: 'Down' });
        back('The phone joins again. That takes a moment, and a voice call breaks off. AP1 only sees a client that comes and goes.');
        msg('Stranger', 'Phone', 'Deauthentication', 'Deauth', 'deauth', 'Nothing stops the next one. Users report Wi-Fi that drops every few seconds, while the signal is perfect. A sensor finds it by the frames that carry AP1’s address and that AP1 never sent.', { Phone: 'Down' });
      } else {
        msg('Stranger', 'Phone', 'Deauthentication', 'Deauth', 'deauth', 'A stranger sends a goodbye with AP1’s address. It isn’t encrypted, and AP1 encrypts its goodbyes to this phone. So the phone doesn’t obey. But an AP that has lost its keys would sound the same, so the phone checks.', { Phone: 'Asks' }, { ev: { drop: true } });
        msg('Phone', 'AP1', 'SA Query request', 'Query', 'query', 'The phone sends an SA Query: “do we still share keys?” SA means security association. The question is encrypted and holds a random number.', {}, { pkt: { up: true } });
        msg('AP1', 'Phone', 'SA Query response', 'Answer', 'query', 'AP1 sends the number back, encrypted. Only somebody with the session key can do that, so the goodbye was a fake. The user noticed nothing.', { Phone: 'Up' });
        msg('Stranger', 'Phone', 'Deauthentication', 'Deauth', 'deauth', 'The next forged goodbye is ignored too. The phone doesn’t ask every time, so a flood of them doesn’t cause a flood of queries.', {}, { ev: { drop: true } });
      }
    } else if (event === 'join') {
      if (!on) {
        msg('Stranger', 'AP1', 'Association request', 'Join', 'assoc', 'A stranger asks to join with the phone’s address. AP1 thinks that the phone has started over, and throws away its keys.', { AP1: 'Down' }, { pkt: { mfp, forged: true } });
        msg('Phone', 'AP1', 'Data', 'Data', 'data', 'The phone knows nothing about it and keeps sending. AP1 no longer has the key and drops everything.', { Phone: 'Down' }, { ev: { drop: true, data: true } });
        back('The phone has to join again. Without protection, anyone can end a session from either side.');
      } else {
        msg('Stranger', 'AP1', 'Association request', 'Join', 'assoc', 'A stranger asks to join with the phone’s address. AP1 already has a protected session with that address, so it changes nothing yet. It checks first.', { AP1: 'Asks' }, { pkt: { mfp, forged: true } });
        msg('AP1', 'Phone', 'Try later, status 30', 'Later', 'answer', 'AP1 answers “try again later” with status 30, and says how long to wait. A phone that really restarted would wait and come back. This one didn’t ask, so it ignores the answer.', {}, { pkt: { status: 30 } });
        msg('AP1', 'Phone', 'SA Query request', 'Query', 'query', 'Meanwhile AP1 asks the phone, encrypted: “do we still share keys?” A phone that had restarted couldn’t read this and would stay silent.', {});
        msg('Phone', 'AP1', 'SA Query response', 'Answer', 'query', 'The phone answers with the same number. AP1 keeps the session and forgets the request. No answer within about a second would have ended the old session instead.', { AP1: 'Up' }, { pkt: { up: true } });
      }
    } else {
      add('AP1’s radio restarts for a moment and forgets every session. The phone hasn’t noticed. No attacker is involved.', {}, { AP1: 'Down' });
      msg('Phone', 'AP1', 'Data', 'Data', 'data', 'The phone keeps sending, but AP1 has no key for these frames and no record of the phone.', {}, { ev: { drop: true, data: true } });
      msg('AP1', 'Phone', 'Deauthentication', 'Deauth', 'deauth', on ? 'AP1 tells the phone to join again. It can’t encrypt this, because the keys are gone. To the phone, it looks exactly like a forged one, so the phone checks.' : 'AP1 tells the phone to join again. The phone believes it at once. This is the honest use of the frame, and why it can’t simply be ignored.', { Phone: on ? 'Asks' : 'Down' });
      if (on) {
        msg('Phone', 'AP1', 'SA Query request', 'Query', 'query', 'The phone asks whether they still share keys. AP1 can’t read the question.', {}, { pkt: { up: true }, ev: { drop: true } });
        msg('Phone', 'AP1', `SA Query, ${tries - 1} more`, `${tries - 1} more`, 'query', `No answer. The phone repeats the question about every ${Math.round((SAQ.retry * TU) / 10) * 10} milliseconds, ${tries} times in all.`, {}, { pkt: { up: true, n: tries - 1 }, ev: { drop: true } });
        add('After about a second of silence, the phone accepts that AP1 has lost the keys, and gives up the session.', {}, { Phone: 'Down' });
      }
      back(on ? 'The phone joins again. Protection made this honest case about a second slower. That is what it costs to be sure.' : 'The phone joins again and is back in a moment.');
    }
    return { ev, on, can, refused: false, net, event };
  }

  /* ---- 3. Who can join what ---- */
  const CLIENT = {
    S: { name: 'Barcode scanner', akm: [2], pmf: false, h2e: false, td: false },
    P: { name: 'Older phone', akm: [2], pmf: true, h2e: false, td: false },
    E: { name: 'Early WPA3 phone', akm: [8, 2], pmf: true, h2e: false, td: false },
    N: { name: 'New laptop', akm: [8, 2], pmf: true, h2e: true, td: true },
  };
  const MODE = { wpa2: { name: 'WPA2', akm: [2] }, both: { name: 'WPA2 and WPA3', akm: [8, 2] }, wpa3: { name: 'WPA3 only', akm: [8] }, h2e: { name: 'WPA3 with H2E only', akm: [8], h2e: true } };
  const AKM = { 2: 'PSK', 8: 'SAE' };
  /* What a network may be configured as. SAE requires protection, so a network without it can't offer SAE. */
  const valid = (mode, pmf) => mode === 'wpa2' || (mode === 'both' ? pmf !== 'off' : pmf === 'required');
  /* tried: the client sends a request. A client that finds nothing it can do in the beacon stays silent. */
  function match(mode, pmf, c) {
    const m = MODE[mode], akm = c.akm.find(a => m.akm.includes(a));
    if (!akm) return { ok: false, tried: false, why: 'akm' };
    if (m.h2e && !c.h2e) return { ok: false, tried: false, why: 'h2e' };
    if (pmf === 'required' && !c.pmf) return { ok: false, tried: true, why: 'pmf' };
    return { ok: true, tried: true, akm, pmf: pmf !== 'off' && c.pmf };
  }
  function mix({ mode, pmf, td }) {
    const ok = valid(mode, pmf), m = MODE[mode], res = {}, ev = [], name = id => `The ${CLIENT[id].name.replace(/^[A-Z](?=[a-z])/, x => x.toLowerCase())}, ${id},`;
    if (!ok) { ev.push({ id: 'bad', note: `This network can’t exist. SAE requires protected management frames, so ${mode === 'both' ? 'the setting has to be “optional” or “required”' : 'a network with SAE alone has to require them'}. The controller doesn’t bring it up.` }); return { ok, ev, res, mode, pmf, td }; }
    ev.push({ id: 'beacon', from: 'AP1', note: { wpa2: 'AP1’s beacon offers one way in: PSK, the pre-shared key of WPA2.', both: 'AP1’s beacon offers two ways in, SAE and PSK, with the same name and the same passphrase. Each client picks the best one that it knows.', wpa3: 'AP1’s beacon offers only SAE. It allows both ways to turn the passphrase into numbers: the first one, and hash-to-element, or H2E.', h2e: 'AP1’s beacon offers only SAE, and only with hash-to-element, or H2E. That is the rule on 6 GHz.' }[mode] });
    for (const id in CLIENT) {
      const c = CLIENT[id], r = (res[id] = match(mode, pmf, c));
      const how = !r.ok ? { akm: `${name(id)} knows only PSK. It finds nothing in the beacon that it can do, so it doesn’t even ask. The controller logs nothing, and the user sees a network that won’t connect.`, h2e: `${name(id)} knows SAE but not H2E. A marker in the beacon tells it to stay away.`, pmf: `${name(id)} asks for PSK without protected management frames. AP1 requires them and refuses with status 31.` }[r.why]
        : `${name(id)} joins with ${AKM[r.akm]} and ${r.pmf ? 'protected management frames' : 'no protection for its management frames'}. ${r.akm === 8 ? 'Nobody can check guesses against this join.' : c.akm.includes(8) ? 'It could do better, but the network doesn’t offer it.' : mode === 'both' ? 'Its join still gives a listener something to check guesses against, and the passphrase is the same for everybody.' : 'A listener can check guesses against this join.'}`;
      ev.push({ id: 'try' + id, client: id, from: r.tried ? id : null, r, note: how });
    }
    if (mode === 'both') {
      ev.push({ id: 'twin', from: 'X', note: 'A stranger’s AP, X, uses the same network name and offers only WPA2. This is an evil twin. What do the WPA3 clients do when it is louder than AP1?' });
      ev.push({ id: 'fallE', client: 'E', from: 'E', to: 'X', fall: true, note: `E remembers this network as “WPA2 or WPA3”, so it may accept WPA2 from X. The login fails, but its second key message has given X something to check guesses against.${td === 'on' ? ' It is too old to know Transition Disable.' : ''}` });
      ev.push(td === 'on' ? { id: 'fallN', client: 'N', from: null, note: 'N stays away from X. During its first login, AP1 told it under encryption to use only WPA3 here from now on. That is Transition Disable. The passphrase is still only as safe as the weakest client.' }
        : { id: 'fallN', client: 'N', from: 'N', to: 'X', fall: true, note: 'N does the same. Two modern devices were pushed back to WPA2. A network that offers both is a step on the way to WPA3 only, and not a place to stay.' });
    }
    return { ok, ev, res, mode, pmf, td };
  }

  const api = { FLOOR, WALLS, PLACE, NETS, SITE, OUTER, FRAMES, LABEL, LONG, listen, SAQ, TU, tries, deauth, CLIENT, MODE, AKM, valid, match, mix };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Wsec = api;
})(typeof self !== 'undefined' ? self : this);
