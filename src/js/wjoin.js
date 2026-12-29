/* Joining a wireless network. No drawing code.
   join() is the whole way in, from beacon to DHCP, with one thing wrong. shake() is the four-way handshake alone, with what each side knows after each step.
   The keys are real: they come from the passphrase below through wjoin-crypto.js. Only the random numbers are fixed. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, C = node ? require('./wjoin-crypto.js') : root.WjoinCrypto;
  const SSID = 'Corp', PASS = 'paper-otter-lantern-42', TYPO = 'paper-otter-lantern-24', GUESS = 'some-other-passphrase';
  /* Phone is the client of the DHCP chapter, so its packets fit. */
  const MAC = { Phone: '02:00:00:00:00:0a', AP1: '02:00:00:00:a1:36', gw: '02:00:00:00:10:01', all: 'ff:ff:ff:ff:ff:ff' };
  const bytes = s => s.split(':').map(x => parseInt(x, 16)), rnd = (s, n) => [...C.sha1(C.chars(s)), ...C.sha1(C.chars(s + '*'))].slice(0, n);
  const ANONCE = rnd('access point', 32), SNONCE = rnd('phone', 32), GTK = rnd('group key', 16);
  const memo = {}, pmk = pass => memo[pass] || (memo[pass] = C.pbkdf2(pass, SSID));
  const ptk = pass => memo['ptk ' + pass] || (memo['ptk ' + pass] = C.ptk(pmk(pass), bytes(MAC.AP1), bytes(MAC.Phone), ANONCE, SNONCE));
  /* What the WLAN announces and what the client can do. */
  const WLAN = { ch: 36, rates: [[6, 1], [9], [12, 1], [18], [24, 1], [36], [48], [54]], rsn: { akm: [2], mfp: 'no' } }, STA = { rates: WLAN.rates.map(([m]) => [m]), rsn: { akm: [2], mfp: 'no' } };
  const OLD = { wlan: { ...WLAN, ch: 6, rates: [[11, 1], [12, 1], [24], [48]] }, sta: { ...STA, rates: [[1], [2], [5.5], [11]] } };
  const RETRY = 1, TRIES = 3, LEARN = 120;

  const CODE = { status: { 0: 'success', 17: 'the AP can’t take more clients', 18: 'a required rate is missing', 43: 'the login method isn’t valid here' }, reason: { 3: 'the sender is leaving', 15: 'four-way handshake timeout', 17: 'the security settings don’t match the beacon' } };

  /* o = { fault: 'none' | 'hidden' | 'rates' | 'security' | 'full' | 'pass' | 'dhcp' } */
  function join({ fault = 'none' } = {}) {
    const f = fault, me = f === 'rates' ? 'Scanner' : 'Phone', wlan = f === 'rates' ? OLD.wlan : f === 'security' ? { ...WLAN, rsn: { akm: [8], mfp: 'required' } } : WLAN, sta = f === 'rates' ? OLD.sta : STA;
    const ev = [], s = { step: 'scan', state: 1, port: 'none', keys: 'none', wlc: 'not known', ip: 'none', user: `looking for ${SSID}`, fail: false }; let t = 0;
    const add = (note, x = {}, y = {}) => { Object.assign(s, y); ev.push({ t, note, ...x, s: { ...s } }); };
    const send = (from, to, label, short, pkt, note, y = {}, x = {}) => { add(note, { from, to, label, short, pkt, ...x }, y); t += 0.005; };
    const pass = f === 'pass' ? TYPO : PASS;

    send('AP1', me, f === 'hidden' ? 'Beacon, no name' : 'Beacon', 'Beacon', { kind: 'beacon', ssid: f === 'hidden' ? '' : SSID }, f === 'hidden'
      ? `AP1 sends a beacon about ten times a second, but the name field is empty. ${me} sees a network and can’t tell which one it is.`
      : `AP1 sends a beacon about ten times a second. It holds everything a client needs to decide: the name ${SSID}, the rates and the kind of security.${f === 'rates' ? ' Scanner is an old device on the 2.4 GHz band.' : ' Hearing it is called passive scanning.'}`);
    send(me, 'AP1', 'Probe request', 'Probe', { kind: 'probe', ssid: '' }, f === 'hidden' ? `${me} asks who is there without naming a network. AP1 is told to hide ${SSID}, so it stays silent.` : `${me} doesn’t wait for a beacon on every channel. It asks “who is there?” and listens for a few milliseconds. This is active scanning.`, {}, { drop: f === 'hidden' });
    if (f === 'hidden') {
      t = 20; add(`${me} still says that ${SSID} isn’t in range. Nothing is broken. Its owner now adds the network by hand and marks it as hidden.`, {}, { user: `${SSID} not in range` });
      send(me, 'AP1', `Probe for ${SSID}`, SSID + '?', { kind: 'probe', ssid: SSID }, `Now ${me} asks for ${SSID} by name. It will do so wherever it goes, in the clear, so the hidden name leaks out of every phone that knows it.`, { user: `looking for ${SSID}` });
    }
    send('AP1', me, 'Probe response', 'Answer', { kind: 'presp', ssid: SSID }, f === 'security' ? `AP1 answers with the same facts as in the beacon. The RSN element demands WPA3 with SAE and protected management frames.` : f === 'rates' ? `AP1 answers. It requires 11 and 12 Mb/s, and Scanner only knows 1, 2, 5.5 and 11.` : `AP1 answers ${me} directly, with the same facts as in the beacon. ${me} compares them with what it can do and with the network its owner saved.`);
    if (f === 'security') {
      t = 1; add(`${me} saved ${SSID} as a WPA2 network and can’t do SAE. It stops here without sending a frame. WLC has no trace of it, so a missing entry is itself a clue: look at the client and at the beacon.`, {}, { user: `can’t join ${SSID}`, fail: true });
      return { f, me, ev, wlan, sta, pass };
    }
    send(me, 'AP1', 'Authentication', 'Auth', { kind: 'auth', n: 1 }, `${me} asks to authenticate with the “open” method. No password, no name, no proof. The step is left over from 1997, and it only shows that the two radios can hear each other.`, { step: 'open', user: 'connecting' });
    send('AP1', me, 'Authentication, OK', 'OK', { kind: 'auth', n: 2 }, `AP1 says yes to everybody. In the words of the standard, ${me} is now authenticated. In ordinary words, nothing has been checked.`, { state: 2 });
    send(me, 'WLC', 'Association request', 'Associate', { kind: 'areq' }, `${me} asks to become a member of the cell and says which rates and which security it has picked. AP1 passes the frame to WLC, the wireless controller, which decides.`, { step: 'associate', wlc: 'Associating' });
    if (f === 'rates' || f === 'full') {
      const st = f === 'rates' ? 18 : 17;
      send('WLC', me, `Refused, status ${st}`, `Status ${st}`, { kind: 'aresp', status: st }, f === 'rates'
        ? 'Status 18: a required rate is missing. The network can’t do anything about 12 Mb/s that Scanner never learned. Many old devices see the same numbers in the beacon and don’t even ask.'
        : `Status 17: the AP can’t take any more clients. ${me}’s settings are all correct, so changing them won’t help. It may try another AP of ${SSID}, or the same one again and again.`, { wlc: 'refused', user: `can’t join ${SSID}`, fail: true });
      return { f, me, ev, wlan, sta, pass };
    }
    send('WLC', me, 'Accepted, AID 1', 'Accepted', { kind: 'aresp', status: 0 }, `Status 0. ${me} is associated, and that is the same as a cable plugged into a port with 802.1X. The port exists, but it lets nothing through except EAPOL, the messages that build the keys.`, { state: 3, port: 'blocked', wlc: 'Authenticating' });
    const m1 = (n, note) => send('WLC', me, 'Message 1', 'Msg 1', { kind: 'key', n: 1, replay: n }, note, { step: 'keys' }), m2 = (n, note, y) => send(me, 'WLC', 'Message 2', 'Msg 2', { kind: 'key', n: 2, replay: n, pass }, note, y);
    m1(1, 'The four-way handshake begins. WLC sends a random number, the ANonce.');
    if (f === 'pass') {
      m2(1, `${me} derives keys and answers with its own random number and an integrity code. WLC computes the same code and gets something else. It can’t know why, so it drops the message and says nothing.`);
      t += RETRY - 0.01; m1(2, `No valid answer after ${RETRY} second, so WLC sends message 1 again.`); m2(2, `${me} answers in the same way, and the code is still wrong.`);
      t += RETRY - 0.01; m1(3, 'The third and last try.'); m2(3, 'Wrong again. The passphrase on one side is different, and more tries can’t fix that.');
      t += RETRY - 0.01; send('WLC', me, 'Deauth, reason 15', 'Reason 15', { kind: 'deauth', reason: 15 }, `Reason 15: four-way handshake timeout. This is how a wrong passphrase looks from outside. ${me} was associated without a problem and failed ${Math.round(t)} seconds later, always after message 2.`, { state: 1, port: 'none', wlc: 'deleted', user: 'wrong password, or can’t join', fail: true });
      return { f, me, ev, wlan, sta, pass };
    }
    m2(1, `${me} mixes both random numbers with the passphrase and gets the session keys. It sends its own number and an integrity code, which proves that it knows the passphrase.`);
    send('WLC', me, 'Message 3', 'Msg 3', { kind: 'key', n: 3, replay: 2, pass }, `The code was right. WLC proves itself in the same way and adds the group key, encrypted.`);
    send(me, 'WLC', 'Message 4', 'Msg 4', { kind: 'key', n: 4, replay: 2, pass }, `${me} confirms. Both sides install the keys and the port opens. From here on, everything between ${me} and AP1 is encrypted.`, { state: 4, port: 'open', keys: 'installed', wlc: 'IP Learn', user: 'getting an address' });
    s.step = 'DHCP'; const d = (from, to, type, note, y, x) => send(from, to, type === 'Ack' ? 'ACK' : type, type === 'Ack' ? 'ACK' : type, { kind: 'dhcp', type }, note, y, { data: true, ...x });
    if (f === 'dhcp') {
      [0, 4, 12].forEach((at, i) => { t += i ? at - [0, 4, 12][i - 1] - 0.005 : 0; d(me, 'DHCP', 'Discover', [`${me} asks for an address. No answer comes. The radio, the keys and the port are all fine, so the fault is behind the AP: VLAN, relay or server.`, 'Another Discover after 4 seconds.', 'And one after 8 more. A capture on the air shows only encrypted frames, so look on the wire.'][i], {}, { drop: true }); });
      t += 16; add(`${me} gives up and picks 169.254.77.21 for itself. Its owner sees full signal bars and no internet. WLC says IP Learn, which means that it hasn’t seen ${me} use a proper address yet.`, {}, { ip: '169.254.77.21', user: 'connected, no internet', fail: true });
      t = LEARN; add(`After ${LEARN} seconds without an address, WLC deletes the client. ${me} starts again at the scan. In a log this looks like a phone that leaves every two minutes.`, {}, { state: 1, port: 'none', keys: 'none', wlc: 'deleted', ip: 'none' });
      return { f, me, ev, wlan, sta, pass };
    }
    d(me, 'DHCP', 'Discover', `${me} asks for an address, encrypted on the air and as ordinary DHCP on the wire. The DHCP chapter has the details.`);
    d('DHCP', me, 'Offer', 'The server offers 10.0.10.21. WLC reads along, because it wants to know which address belongs to which client.');
    d(me, 'DHCP', 'Request', `${me} asks for the address it was offered.`);
    d('DHCP', me, 'Ack', `${me} has an address, and WLC moves it to the state Run. ${f === 'hidden' ? 'Hiding the name has cost everybody some effort and protected nothing.' : 'Apart from the scan, all of this usually takes well under a second.'}`, { ip: '10.0.10.21', wlc: 'Run', user: 'connected' });
    return { f, me, ev, wlan, sta, pass };
  }

  const brief = b => (b ? C.hex(b.slice(0, 4)) + '…' : '');
  /* o = { fault: 'none' | 'pass' | 'fake' | 'beacon' | 'lost' }. know[side] fills up as the messages arrive. */
  function shake({ fault = 'none' } = {}) {
    const f = fault, mixed = { akm: [2, 8], mfp: 'capable' }, wlan = f === 'beacon' ? { ...WLAN, rsn: mixed } : WLAN, pass = { Phone: f === 'pass' ? TYPO : PASS, AP1: f === 'fake' ? GUESS : PASS };
    const ev = [], know = { Phone: { pmk: pmk(pass.Phone) }, AP1: { pmk: pmk(pass.AP1) } }, state = { Phone: '', AP1: '' }; let port = 'blocked', t = 0;
    const add = (note, x = {}, y = {}) => { for (const id of ['Phone', 'AP1']) Object.assign(know[id], y[id]); Object.assign(state, y.state); port = y.port || port; ev.push({ t, note, ...x, state: { ...state }, know: { Phone: { ...know.Phone }, AP1: { ...know.AP1 } }, port }); };
    const send = (from, label, short, pkt, note, y, x = {}) => add(note, { from, to: from === 'AP1' ? 'Phone' : 'AP1', label, short, pkt, ...x }, y);
    const key = (n, replay, by) => ({ kind: 'key', n, replay, pass: pass[by] }), gone = r => ({ kind: 'deauth', reason: r });
    const M1 = 'Message 1: ANonce', M2 = 'Message 2: SNonce, code', M3 = 'Message 3: group key, code', M4 = 'Message 4: code';

    add({ fake: 'This AP announces the name Corp but doesn’t know the passphrase, so it has made up a PMK. Phone doesn’t know that yet.', pass: 'Somebody typed the last two digits the wrong way round. That gives a completely different PMK. Neither side can tell yet, because neither has said anything about it.', beacon: 'The network offers WPA3 and WPA2. Somebody has sent Phone a forged beacon that lists only WPA2, so Phone joined with the weaker one. The passphrase is right.' }[f]
      || 'Phone is associated and the port is blocked. Both sides hold a PMK, the pairwise master key, made from the passphrase and the network name. They will never send it.', {}, { AP1: { an: ANONCE } });
    send('AP1', M1, 'Msg 1', key(1, 1), 'AP1 sends its ANonce, a random number used once. Anyone may read it. There is no integrity code, because Phone couldn’t check one yet.', { Phone: { an: ANONCE } });
    add('Phone picks a random number too, the SNonce. It mixes the PMK, both numbers and both MAC addresses into the PTK, the pairwise transient key. The first part, the KCK, makes integrity codes.', {}, { Phone: { sn: SNONCE, ptk: ptk(pass.Phone) }, state: { Phone: 'has keys' } });
    send('Phone', M2, 'Msg 2', key(2, 1, 'Phone'), 'Phone sends the SNonce in the clear, with an integrity code that covers the whole message. It also repeats the security settings that it asked for.', { AP1: { sn: SNONCE } });
    const bad = () => ({ state: { AP1: 'code bad' } });
    if (f === 'pass') {
      add('AP1 computes its own PTK and checks the code. It doesn’t fit. AP1 can’t tell a typo from an attack or a damaged frame, so it drops the message without a reply.', {}, { AP1: { ptk: ptk(pass.AP1) }, ...bad() });
      t = 1; send('AP1', M1, 'Msg 1', key(1, 2), 'After one second without a valid answer, AP1 sends message 1 again, with replay counter 2.'); send('Phone', M2, 'Msg 2', key(2, 2, 'Phone'), 'Phone answers as before. The code is wrong again.');
      t = 2; send('AP1', M1, 'Msg 1', key(1, 3), 'The third and last try.'); send('Phone', M2, 'Msg 2', key(2, 3, 'Phone'), 'And the third wrong code.');
      t = 3; send('AP1', 'Deauth, reason 15', 'Reason 15', gone(15), 'Reason 15: handshake timeout. The TK and the group key were never used, and the port never opened.', { state: { AP1: 'gave up', Phone: 'out' }, port: 'gone' });
    } else if (f === 'fake') {
      add('AP1 can’t check the code, because it needs the right PMK for that. It pretends that all is well.', {}, { AP1: { ptk: ptk(pass.AP1) }, state: { AP1: 'pretends' } });
      send('AP1', M3, 'Msg 3', key(3, 2, 'AP1'), 'AP1 has to send a code as well, and the only one it can make comes from the wrong key.', {});
      add('Phone checks the code, and it is wrong. It drops the message, installs nothing and sends nothing. The proof works in both directions.', {}, { state: { Phone: 'code bad' } });
      t = 1; send('AP1', M3, 'Msg 3', key(3, 3, 'AP1'), 'Another try, with the same result.', {});
      t = 4; send('Phone', 'Deauth, reason 3', 'Reason 3', gone(3), 'Phone gives up and leaves. The false AP got no traffic. It did get message 2, and somebody can test guesses against that later. The chapter on wireless security starts there.', { state: { Phone: 'left', AP1: 'nothing' }, port: 'gone' });
    } else {
      add('Now AP1 has everything too. It computes the same PTK and checks the code. It fits, so Phone knows the PMK.', {}, { AP1: { ptk: ptk(PASS), gtk: GTK }, state: { AP1: 'code OK' } });
      if (f === 'lost') {
        send('AP1', M3, 'Msg 3', key(3, 2, 'AP1'), 'AP1 sends message 3, but every attempt on the air is lost. AP1 knows that Phone is genuine. Phone knows nothing about AP1 yet.', {}, { drop: true });
        t = 1; send('AP1', M3, 'Msg 3', key(3, 3, 'AP1'), 'No message 4 after one second, so AP1 sends message 3 again. The keys stay the same. Only the replay counter goes up, and with it the integrity code changes.', {});
      } else send('AP1', M3, 'Msg 3', key(3, 2, 'AP1'), 'AP1 proves itself with a code of its own. The message also carries the group key, the GTK, encrypted with the KEK, and a copy of the security settings from the real beacon.', {});
      if (f === 'beacon') {
        add('The code is right, so this message really comes from an AP that knows the passphrase. But it says that the network offers WPA3, and the beacon said that it doesn’t. One of the two was forged, and it can’t be this one.', {}, { state: { Phone: 'mismatch' } });
        send('Phone', 'Deauth, reason 17', 'Reason 17', gone(17), 'Reason 17: the security settings don’t match the beacon. Phone leaves before it installs anything. Beacons usually aren’t signed, so this check is what catches the forgery.', { state: { Phone: 'left' }, port: 'gone' });
      } else {
        add('Phone checks the code, compares the settings with the beacon, and unpacks the group key. Everything fits, so AP1 knows the PMK as well.', {}, { Phone: { gtk: GTK }, state: { Phone: 'code OK' } });
        send('Phone', M4, 'Msg 4', key(4, f === 'lost' ? 3 : 2, 'Phone'), 'Message 4 only confirms. After it, Phone encrypts with the TK.', { state: { Phone: 'installed' } });
        add('AP1 installs the TK and opens the port. The passphrase and the PMK never crossed the air. The next session gets new random numbers and so new keys.', {}, { state: { AP1: 'installed' }, port: 'open' });
      }
    }
    return { f, ev, pass, wlan, heard: f === 'beacon' ? WLAN.rsn : wlan.rsn, sta: STA };
  }
  const api = { SSID, PASS, TYPO, GUESS, MAC, ANONCE, SNONCE, GTK, WLAN, STA, CODE, RETRY, TRIES, LEARN, bytes, pmk, ptk, brief, join, shake };
  if (node) module.exports = api; else root.Wjoin = api;
})(typeof self !== 'undefined' ? self : this);
