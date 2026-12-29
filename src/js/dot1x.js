/* 802.1X, MAB and RADIUS on one switch port. No drawing code.
   join() is a message ladder for one device with one thing wrong. hosts() plays several devices behind one port.
   wait() plays the timers for a device that has no supplicant. */
(function (root) {
  const PORT = 'Gi1/0/5', VLAN = { data: 10, voice: 20, mab: 30, critical: 40, other: 50 };
  const TX = 30, REAUTH = 2, RADIUS_TIMEOUT = 5, RETRANSMIT = 3, QUIET = 60;
  /* Cisco: the first request plus max-reauth-req repeats, each followed by tx-period seconds of waiting. */
  const eapGiveUp = (tx = TX, reauth = REAUTH) => tx * (reauth + 1), radiusGiveUp = RADIUS_TIMEOUT * (RETRANSMIT + 1);
  const NAME = { tls: 'host/pc7.example.com', peap: 'alice', mab: '02000000000a' };

  /* o = { dev: 'tls' | 'peap' | 'mab', fault: 'none' | 'cert' | 'reject' | 'dead' | 'secret' } */
  function join(o) {
    const { dev, fault } = o, mab = dev === 'mab', D = mab ? 'Printer' : 'PC', ev = [], lost = fault === 'dead' || fault === 'secret';
    const s = { port: 'blocked', vlan: null, method: mab ? 'none yet' : '802.1X', who: 'unknown', as: 'not asked yet' };
    let t = 0;
    const add = (note, x = {}) => ev.push({ t, note, ...x, s: { ...s } });
    const msg = (from, to, label, short, pkt, note, x = {}) => { t += x.dt ?? 0.02; Object.assign(s, x.now); add(note, { from, to, label, short, pkt, drop: x.drop }); };
    const up = (label, short, pkt, note, x) => msg(D, 'SW1', label, short, pkt, note, x), down = (label, short, pkt, note, x) => msg('SW1', D, label, short, pkt, note, x);
    const ask = (label, short, pkt, note, x) => msg('SW1', 'AS', label, short, pkt, note, x), tell = (label, short, pkt, note, x) => msg('AS', 'SW1', label, short, pkt, note, x);
    const turn = (mark, note, now) => { Object.assign(s, now); add(note, { state: { SW1: mark } }); };
    /* No usable answer: the same request four times, then the critical VLAN. */
    const silence = (label, short, pkt) => {
      for (let n = 0; n <= RETRANSMIT; n++) ask(label, short, pkt, n === 0
        ? (fault === 'dead' ? 'SW1 asks the server. AS is down, so nothing comes back. SW1 can’t tell a dead server from a lost packet, so it waits.' : 'SW1 asks the server, but its shared secret has a typo. AS computes a different hash for Message-Authenticator and drops the request without a reply. AS is healthy.')
        : `${RADIUS_TIMEOUT} seconds without an answer, so SW1 sends the same request again. This is try ${n + 1} of ${RETRANSMIT + 1}.${n === 1 && fault === 'secret' ? ' AS logs a bad Message-Authenticator each time. SW1 logs only timeouts.' : ''}`, { drop: true, dt: n ? RADIUS_TIMEOUT : 0.02, now: { as: n ? 'no answer' : 'waiting' } });
      t += RADIUS_TIMEOUT;
      turn('AS is dead', `After ${radiusGiveUp} seconds SW1 marks AS as dead.${fault === 'secret' ? ' That is wrong: AS runs, and only the secret differs.' : ''} The port has a server-dead action, so the ${D === 'PC' ? 'PC' : 'printer'} may go into the critical VLAN.`, { as: 'dead' });
      if (!mab) down('EAP-Success', 'EAP-Success', { eap: { code: 3, id: 1 }, note: 'critical' }, 'SW1 sends this Success itself, so that the supplicant stops asking. Nobody has checked the PC.');
      turn(`open, VLAN ${VLAN.critical}`, `The port opens in VLAN ${VLAN.critical} for a device that nobody has checked.${fault === 'secret' ? ' One typo has turned access control off on this switch.' : ' When AS answers again, SW1 starts over.'} Give this VLAN only the access that you would give a stranger.`, { port: 'open', vlan: VLAN.critical, method: 'critical' });
    };

    turn('blocked', `The link comes up, and SW1 blocks the port in both directions. Only 802.1X messages pass between the ${mab ? 'printer' : 'PC'} and SW1.`);
    if (mab) {
      for (let n = 0; n <= REAUTH; n++) down('EAP-Request, identity', 'Request, identity', { eap: { code: 1, id: 1, type: 1 } }, [`SW1 asks who is there. The printer has no supplicant and doesn’t know this protocol, so it ignores the question.`, `${TX} seconds later, SW1 asks again. The printer sends DHCP Discovers meanwhile, and SW1 drops all of them.`, `This is the third and last try. SW1 waits another ${TX} seconds.`][n], { dt: n ? TX : 0.5 });
      t = 0.5 + eapGiveUp();
      turn('MAB starts', `${eapGiveUp()} seconds have passed with no answer. SW1 falls back to MAB, MAC authentication bypass. It needs one frame from the printer to learn its MAC address.`, { method: 'MAB' });
      up('First frame, a Discover', 'Discover', { dhcp: 1 }, `The printer sends its next DHCP Discover. SW1 reads the source address, 0200.0000.000a, and drops the frame.`, { dt: 34, now: { who: NAME.mab } });
      const req = ['Access-Request, MAC', 'Request, MAC', { rad: 1, id: 21 }];
      if (lost) { silence(...req); return done(); }
      ask(...req, `SW1 uses the MAC address as both user name and password. ${fault === 'cert' ? 'There is no certificate to distrust here, and no proof of anything either.' : 'It proves nothing: anyone can read that address on a label or set it on a laptop.'}`, { now: { as: 'asked' } });
      if (fault === 'reject') {
        tell('Access-Reject', 'Reject', { rad: 3, id: 21 }, 'AS doesn’t have this MAC address in its list, so it says no.', { now: { as: 'answers' } });
        turn('blocked', 'The port stays blocked. The printer was never told, because it doesn’t speak the protocol. It looks like a printer with a bad cable.', { method: 'MAB failed' });
      } else {
        tell(`Access-Accept, VLAN ${VLAN.mab}`, `Accept, VLAN ${VLAN.mab}`, { rad: 2, id: 21, vlan: VLAN.mab }, `AS knows the address and says VLAN ${VLAN.mab}. That VLAN should reach the print server and nothing else.`, { now: { as: 'answers' } });
        turn(`open, VLAN ${VLAN.mab}`, `The port opens in VLAN ${VLAN.mab}, about ${Math.round(t)} seconds after link up. The printer’s next Discover gets through, if it is still trying.`, { port: 'open', vlan: VLAN.mab, method: 'MAB' });
      }
      return done();
    }

    const T = dev === 'tls', type = T ? 13 : 25;
    up('EAPOL-Start', 'Start', { start: 1 }, 'The PC has a supplicant, the software that speaks 802.1X. It asks SW1 to begin, so nobody has to wait for a timer.');
    down('EAP-Request, identity', 'Request, identity', { eap: { code: 1, id: 1, type: 1 } }, 'SW1 asks who is there. This is the only question that SW1 writes itself.');
    up('EAP-Response, identity', 'Response, identity', { eap: { code: 2, id: 1, type: 1 } }, `The PC answers “${NAME[dev]}”. Nothing is proven yet, and the name crosses the cable in clear text.`, { now: { who: NAME[dev] } });
    const req = ['Access-Request, identity', 'Request, identity', { rad: 1, id: 21, eap: { code: 2, id: 1, type: 1 } }];
    if (lost) { silence(...req); return done(); }
    ask(...req, 'SW1 copies the EAP message into a RADIUS packet and adds its own address and the port. From here on it only carries messages.', { now: { as: 'asked' } });
    tell('Access-Challenge, certificate', 'Challenge, cert', { rad: 11, id: 22, eap: { code: 1, id: 3, type, blob: 'server' } }, `AS picks ${T ? 'EAP-TLS' : 'PEAP'} and sends its certificate. A Challenge means “not finished, pass this on”. The TLS start and the client’s hello came first and aren’t drawn.`, { now: { as: 'answers' } });
    down('EAP-Request, certificate', 'Request, cert', { eap: { code: 1, id: 3, type, blob: 'server' } }, 'SW1 passes the same bytes on. It doesn’t know what a certificate is, so a new method needs no change on the switch.');
    let finish = 24, last = 4;
    if (fault === 'cert') {
      up('EAP-Response, unknown CA', 'Response, alert', { eap: { code: 2, id: 3, type, blob: 'alert' } }, `The PC doesn’t trust the CA that signed this certificate, so it stops. ${T ? 'It hasn’t sent its own certificate.' : 'It hasn’t sent anything about the password.'} That is the point of the check.`);
      ask('Access-Request, unknown CA', 'Request, alert', { rad: 1, id: 23, eap: { code: 2, id: 3, type, blob: 'alert' } }, 'SW1 carries the TLS alert to AS. Look for “unknown CA” in the log of AS. SW1 can’t name the reason.');
      finish = 23; last = 3;
    } else if (T) {
      up('EAP-Response, certificate', 'Response, cert', { eap: { code: 2, id: 3, type, blob: 'client' } }, 'The PC trusts the server’s certificate and sends its own, with a signature that only its private key can make. No password exists.');
      ask('Access-Request, certificate', 'Request, cert', { rad: 1, id: 23, eap: { code: 2, id: 3, type, blob: 'client' } }, 'SW1 carries it to AS. A long EAP message is split over several RADIUS attributes, because one holds 253 bytes at most.');
    } else {
      up('EAP-Response, password proof', 'Response, proof', { eap: { code: 2, id: 6, type, blob: 'inner' } }, 'The PC trusts the certificate, so a TLS tunnel now runs to AS. Inside it goes the MSCHAPv2 answer, computed from alice’s password. The steps that built the tunnel aren’t drawn.');
      ask('Access-Request, password proof', 'Request, proof', { rad: 1, id: 26, eap: { code: 2, id: 6, type, blob: 'inner' } }, 'SW1 carries it to AS and can’t read it. Neither can anyone on the cable.');
      finish = 28; last = 8;
    }
    const say = { cert: 'The handshake failed, so AS rejects the request and closes the EAP conversation.', reject: T ? 'The certificate is valid, but this computer’s account is disabled. A valid certificate says who you are, not that you may come in.' : 'The password was wrong, so AS says no.' }[fault];
    if (say) {
      tell('Access-Reject', 'Reject', { rad: 3, id: finish, eap: { code: 4, id: last } }, say);
      down('EAP-Failure', 'EAP-Failure', { eap: { code: 4, id: last } }, 'SW1 passes on the bad news. It carries no reason, so the PC can’t show one.');
      turn('blocked', `The port stays blocked, and SW1 waits ${QUIET} seconds before it tries again. It doesn’t fall back to MAB, because the PC did answer. MAB is for silence, unless you configure otherwise.`, { method: '802.1X failed' });
    } else {
      tell(`Access-Accept, VLAN ${VLAN.data}`, `Accept, VLAN ${VLAN.data}`, { rad: 2, id: finish, vlan: VLAN.data, eap: { code: 3, id: last } }, `AS says yes. The Accept carries an EAP-Success for the PC and VLAN ${VLAN.data} for SW1. The end of the ${T ? 'TLS handshake' : 'PEAP conversation'} isn’t drawn.`);
      down('EAP-Success', 'EAP-Success', { eap: { code: 3, id: last } }, 'SW1 takes the EAP part out and passes it on. The VLAN isn’t in it, so the PC never learns which VLAN it is in.');
      turn(`open, VLAN ${VLAN.data}`, `The port opens in VLAN ${VLAN.data}, less than a second after link up. Now the PC can use DHCP.`, { port: 'open', vlan: VLAN.data });
    }
    return done();
    function done() { return { o, D, ev, ids: [D, 'SW1', 'AS'], name: NAME[dev], end: ev[ev.length - 1] }; }
  }

  /* ---- Several devices behind one port ---- */
  const MODES = { single: 'single-host', domain: 'multi-domain', auth: 'multi-auth', multi: 'multi-host' };
  const SETS = { phone: ['PH', 'A'], hub: ['A', 'B'], all: ['PH', 'A', 'B'] };
  const WHO = { PH: 'the phone', A: 'PC A', B: 'laptop B' }, cap = s => s[0].toUpperCase() + s.slice(1);
  const STEP = 4, ASK = 0.8, TELL = 2.4;
  /* o = { set, mode, open: 'closed' | 'low' | 'monitor', b: 'unknown' | 'colleague', viol: 'shut' | 'restrict' }
     access: all, acl (DHCP, DNS and TFTP only) or none. */
  function hosts(o) {
    const list = SETS[o.set], notes = [], dev = {}, auths = [], port = [{ t: 0, state: o.open === 'closed' ? 'blocked' : o.open === 'low' ? 'limited' : 'open' }];
    const pre = { closed: 'none', low: 'acl', monitor: 'all' }[o.open], say = (t, text) => notes.push({ t, text });
    let up = true, opener = null, dataVlan = null; const taken = [];
    list.forEach(d => (dev[d] = { log: [{ t: 0, access: 'none', status: 'not plugged in', vlan: null }] }));
    const set = (d, t, access, status, vlan) => dev[d].log.push({ t, access, status, vlan: access === 'none' ? null : vlan });
    const portIs = (t, state) => { if (port[port.length - 1].state !== state) port.push({ t, state }); };
    say(0, { closed: 'Nothing is plugged in. The port is in closed mode: only 802.1X messages will pass until somebody is authorized.', low: 'Nothing is plugged in. The port is in low-impact mode: an ACL lets DHCP, DNS and TFTP through before anybody is authorized.', monitor: 'Nothing is plugged in. The port is in monitor mode: it authenticates and logs, but it lets everything through.' }[o.open]);
    list.forEach((d, i) => {
      const t = 1 + i * STEP, W = WHO[d], voice = d === 'PH', dom = voice ? 'voice' : 'data', native = voice ? VLAN.voice : VLAN.data;
      if (!up) { set(d, t, 'none', 'port is down', null); say(t, `${cap(W)} is plugged in, but the port is err-disabled. Nothing works until somebody or a recovery timer brings it back.`); return; }
      const clash = o.mode === 'single' ? taken[0] : o.mode === 'domain' ? taken.find(x => x.dom === dom) : null;
      if (clash) {
        const why = o.mode === 'single' ? `Single-host allows one MAC address, and ${WHO[clash.d]} has it.` : `Multi-domain allows one ${dom} device, and ${WHO[clash.d]} is it.`;
        if (o.viol === 'shut') {
          up = false; portIs(t, 'down'); set(d, t, 'none', 'violation', null); taken.forEach(x => set(x.d, t, 'none', 'port is down', null));
          say(t, `SW1 sees a frame from ${W}. ${why} That is a violation, so SW1 shuts the port down${o.open === 'monitor' ? '. Monitor mode doesn’t prevent it' : ''}, and ${taken.length > 1 ? 'everybody on it loses the network' : WHO[clash.d] + ' loses the network too'}.`);
        } else { set(d, t, 'none', 'violation', null); say(t, `SW1 sees a frame from ${W}. ${why} That is a violation. SW1 logs it and drops frames from ${W} only.`); }
        return;
      }
      if (o.mode === 'multi' && opener) { set(d, t, 'all', 'never asked', native); say(t, `${cap(W)} sends a frame, and it goes straight through. ${cap(WHO[opener])} opened the port, and multi-host asks nobody after that.${d === 'B' ? (o.b === 'unknown' ? ' AS would have refused this laptop.' : ' AS would have chosen another VLAN for it.') : ''}`); return; }
      taken.push({ d, dom });
      set(d, t, pre, 'being checked', native);
      say(t, `${cap(W)} is plugged in, and SW1 starts to authenticate it. ${{ closed: 'Until AS answers, everything else that it sends is dropped.', low: 'It can already use DHCP, DNS and TFTP. The rest is dropped.', monitor: 'Its traffic passes meanwhile.' }[o.open]}`);
      const ok = d !== 'B' || o.b === 'colleague', at = t + TELL, sent = o.open === 'closed' ? (voice ? null : d === 'B' ? VLAN.other : VLAN.data) : null, acl = o.open === 'low';
      const a = { d, t: at - ASK, back: at, ok, how: d === 'PH' || (d === 'B' && !ok) ? 'mab' : 'tls', vlan: sent, acl: ok && acl, voice }; auths.push(a);
      if (!ok) { taken.pop(); set(d, at, pre, 'rejected', native); say(at, `AS doesn’t know ${W} and rejects it. ${{ closed: `SW1 drops its frames${i ? ' and keeps the others going' : ''}, because it checks each MAC address by itself.`, low: 'The port ACL still applies, so it can use DHCP and DNS and nothing more.', monitor: 'Its traffic still passes. The log now shows you a device that closed mode would have cut off.' }[o.open]}`); return; }
      if (sent && dataVlan && sent !== dataVlan) { set(d, at, 'none', 'VLAN conflict', null); a.conflict = true; say(at, `AS accepts ${W} and says VLAN ${sent}. The port is already in VLAN ${dataVlan} for ${WHO.A}, and here a port has one data VLAN, so SW1 refuses. AS logs a success while the user has no network.`); return; }
      if (sent && !voice) dataVlan = sent;
      opener = opener || d; set(d, at, 'all', 'authorized', sent || native); portIs(at, 'open');
      say(at, `AS accepts ${W}${voice ? ' and marks it as a voice device, so it may use the voice VLAN' : sent ? ` and says VLAN ${sent}` : ''}${acl ? ', with an ACL that permits everything for this address' : ''}. ${o.mode === 'multi' ? 'The port is now open for everybody behind it.' : acl ? 'The port ACL still limits everybody else.' : o.open === 'monitor' ? 'Nothing changes for the user. That is the idea of this mode.' : `SW1 lets this MAC address through${i ? ' as well' : ' and no other'}.`}`);
    });
    const end = 1 + list.length * STEP + 2, look = (l, t) => { let v = l[0]; for (const x of l) if (x.t <= t + 1e-6) v = x; return v; };
    list.forEach(d => (dev[d].frames = Array.from({ length: 40 }, (_, k) => 1 + list.indexOf(d) * STEP + 0.35 * list.indexOf(d) + k * 1.3).filter(t => t < end - 0.4)));
    return { o, list, dev, auths, port, notes, end, at: (d, t) => look(dev[d].log, t), portAt: t => look(port, t).state, note: t => look(notes, t).text };
  }

  /* ---- The timers for a device without a supplicant ---- */
  const DHCP_QUIT = 60, DHCP_AGAIN = 300;
  /* When the device would send a Discover if nobody ever answered. RFC 2131: 4 seconds, then double, up to 64. */
  const discovers = (kind, until) => {
    const out = [];
    if (kind === 'keep') for (let t = 0, w = 4; t <= until; t += w, w = Math.min(64, w * 2)) out.push(t);
    if (kind === 'pc') for (let r = 0; r <= until; r += DHCP_QUIT + DHCP_AGAIN) out.push(...[0, 4, 12, 28].map(x => r + x).filter(x => x <= until));
    return out;
  };
  /* o = { dev: 'pc' | 'keep' | 'quiet', tx, reauth, start: 'dot1x' | 'mab' | 'low' } */
  function wait(o) {
    const quiet = o.dev === 'quiet', low = o.start === 'low', first = o.start === 'mab' ? 0 : eapGiveUp(o.tx, o.reauth), notes = [], log = [], say = (t, text) => { const l = notes[notes.length - 1]; if (l && Math.abs(l.t - t) < 0.01) l.text += ' ' + text; else notes.push({ t, text }); };
    const all = discovers(o.dev, 1000);
    const early = low && !quiet;
    /* In low-impact mode the device gets an address at once, so it talks. Its first frame after the timeout serves MAB. */
    const poke = quiet && low, frame = poke ? first + 30 : quiet ? Infinity : early ? first + 1 : all.find(t => t >= first);
    const accept = frame + 0.3, address = poke ? accept : quiet ? Infinity : early ? 0.3 : all.find(t => t > accept);
    const tries = quiet ? [] : early ? [0] : all.filter(t => t <= address);
    const self = o.dev === 'pc' && address > DHCP_QUIT ? DHCP_QUIT : Infinity;
    const end = quiet && !poke ? Math.max(120, first + 60) : Math.max(40, Math.ceil((Math.max(accept, address) + 12) / 10) * 10);
    if (o.start !== 'mab') for (let k = 0; k <= o.reauth; k++) log.push({ t: k * o.tx, kind: 'eap', n: k + 1 });
    tries.forEach((t, k) => log.push({ t, kind: 'dhcp', n: k + 1, ok: t === address || early, mab: t === frame && !early }));
    if (early || poke) log.push({ t: frame, kind: 'frame' });
    if (!quiet || poke) log.push({ t: frame + 0.05, kind: 'mab' }, { t: accept, kind: 'accept' });
    log.sort((a, b) => a.t - b.t);
    const n1 = x => (Math.round(x * 10) / 10).toString(), sec = x => `${n1(x)} second${x === 1 ? '' : 's'}`;
    say(0, o.start === 'mab' ? (quiet ? 'The link is up, and SW1 is ready for MAB. It needs a frame to learn the MAC address, and this device says nothing.' : 'The link is up. MAB comes first here, so the first frame is enough. SW1 reads the MAC address from the Discover, drops the frame and asks AS.')
      : low ? (quiet ? `The link is up. The port ACL would let DHCP through, but this device has a fixed address and sends nothing.` : 'The link is up. The port ACL lets DHCP through before anybody is authorized, so the device gets its address at once. SW1 asks for 802.1X at the same time.')
        : `The link is up, and SW1 asks for 802.1X. ${quiet ? 'The device doesn’t answer, and it sends nothing by itself either.' : 'The device doesn’t understand and sends a DHCP Discover, which SW1 drops.'}`);
    if (o.start !== 'mab') for (let k = 1; k <= o.reauth; k++) say(k * o.tx, `No answer for ${o.tx} seconds, so SW1 asks again. This is try ${k + 1} of ${o.reauth + 1}.`);
    if (first) say(first, `${o.reauth + 1} tries of ${o.tx} seconds are over, so 802.1X has timed out after ${first} seconds. ${quiet ? 'SW1 is ready for MAB, but there is no frame to learn an address from.' : early ? 'SW1 turns to MAB.' : frame === first ? 'SW1 turns to MAB.' : `SW1 turns to MAB and waits for a frame. The next Discover is ${sec(frame - first)} away.`}`);
    if (self < Infinity) say(self, self === first ? 'The device gives up as well and takes an address from 169.254.0.0/16.' : `The device has sent four Discovers in ${DHCP_QUIT} seconds. It gives itself an address from 169.254.0.0/16 and rests for ${DHCP_AGAIN / 60} minutes.`);
    if (!quiet) {
      if (!early && frame > 0) say(frame, 'A Discover arrives. SW1 reads its source address for MAB and drops the frame.');
      say(accept, early ? 'AS accepts the MAC address and sends an ACL that opens the rest. The address stays valid, because the VLAN didn’t change.' : `AS accepts the MAC address, and the port opens ${accept < 1 ? 'at once' : sec(Math.round(accept)) + ' after link up'}. ${address - accept > 60 ? `The device doesn’t know that. Its next Discover is ${sec(Math.round(address - accept))} away.` : `The next Discover is ${sec(Math.round(address - accept))} away.`}`);
      if (!early) say(address, `The Discover gets through, and the device has an address after ${sec(address)}.${address > 120 ? ' By now the user has called the help desk.' : address > 40 ? ' Many people would have unplugged the cable by now.' : ''}`);
    } else if (poke) {
      say(frame, 'Somebody prints. In this mode the port may send, so the ARP request reaches the device. Its reply gives SW1 the MAC address for MAB.');
      say(accept, 'AS accepts the MAC address and sends an ACL that opens the rest. The device works, because somebody spoke to it first.');
    } else say(first + 40, o.start === 'dot1x' ? 'Nothing happens, and nothing will. A print job would need an ARP request to reach the device, and the port blocks that too. Letting the port send while it is blocked is one way out.' : 'Nothing happens, and nothing will. Moving MAB to the front doesn’t help a device that never speaks. Letting the port send while it is blocked gives the device a reason to answer.');
    notes.sort((a, b) => a.t - b.t);
    const look = t => { let v = notes[0]; for (const x of notes) if (x.t <= t + 1e-6) v = x; return v.text; };
    return { o, first, frame, accept, address, self, end, log, notes, tries, early, note: look, open: t => t >= accept, hasIp: t => t >= address, selfIp: t => t >= self && t < address };
  }

  const api = { PORT, VLAN, TX, REAUTH, RADIUS_TIMEOUT, RETRANSMIT, QUIET, NAME, MODES, SETS, WHO, STEP, ASK, TELL, eapGiveUp, radiusGiveUp, discovers, join, hosts, wait };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Dot1x = api;
})(typeof self !== 'undefined' ? self : this);
