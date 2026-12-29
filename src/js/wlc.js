/* Access points and controllers. join(): how an AP finds its controller. path(): where a client's frame goes. No drawing here. */
(function (root) {
  const IP = { AP1: '10.1.10.21', gw: '10.1.10.1', S1: '10.0.99.5', ALL: '255.255.255.255' }, NAME = 'CISCO-CAPWAP-CONTROLLER.example.com', CLOCK = 'Jan 1 2018';
  const wlcOf = learn => (learn === 'same' ? '10.1.10.20' : '10.0.99.20');

  /* learn: how AP1 gets the address: opt43 | dns | stored | same (broadcast in the same VLAN) | none.
     fault: none | ctl (UDP 5246 blocked on R1) | data (UDP 5247 blocked on R1) | clock | country */
  function join({ learn = 'opt43', fault = 'none' } = {}) {
    const near = learn === 'same', WLC = wlcOf(learn), ev = [], st = { AP1: 'No address', WLC: '' }, knows = { ip: false, wlc: '' };
    const blocked = p => !near && ((fault === 'ctl' && p === 5246) || (fault === 'data' && p === 5247));
    let reached = '', radio = 'off', hits = 0, end = 'up';
    const add = (from, to, label, short, kind, note, next = {}, x = {}) => {
      if (next.AP1) { st.AP1 = next.AP1; reached = next.AP1; } if (next.WLC !== undefined) st.WLC = next.WLC;
      if (x.drop === 'acl') hits++;
      ev.push({ from, to, label, short, note, drop: !!x.drop, data: !!x.data, state: { ...st }, knows: { ...knows }, radio: x.radio || radio, hits, pkt: kind && { kind, from, to, WLC, ...x } });
    };
    const up = (...a) => add('AP1', 'WLC', ...a), down = (...a) => add('WLC', 'AP1', ...a);

    add('AP1', 'S1', 'DHCP Request', 'DHCP', 'dhcpreq', 'AP1 has power and a link. It asks for an address like any host, and option 60 says that it is an access point. The Discover and the Offer came before this.');
    knows.ip = true; if (learn === 'opt43') knows.wlc = 'DHCP option 43';
    add('S1', 'AP1', learn === 'opt43' ? 'DHCP ACK, option 43' : 'DHCP ACK', 'DHCP ACK', 'dhcpack', learn === 'opt43' ? `AP1 gets ${IP.AP1}. Option 43 holds one more address, ${WLC}: the controller.` : `AP1 gets ${IP.AP1} and a gateway. The ACK says nothing about a controller.`, { AP1: 'Discovery' }, { opt43: learn === 'opt43' });
    if (learn === 'dns' || learn === 'none') {
      add('AP1', 'S1', 'DNS: controller?', 'DNS query', 'dnsq', 'AP1 looks up a fixed name, CISCO-CAPWAP-CONTROLLER, in the domain that DHCP gave it.', {}, { ok: learn === 'dns' });
      if (learn === 'dns') knows.wlc = 'DNS';
      add('S1', 'AP1', learn === 'dns' ? `DNS: ${WLC}` : 'DNS: no such name', learn === 'dns' ? 'DNS answer' : 'no name', 'dnsr', learn === 'dns' ? `Somebody created the record, so the answer is ${WLC}.` : 'Nobody created that record. The DNS server says that the name doesn’t exist.', {}, { ok: learn === 'dns' });
    }
    if (learn === 'stored') knows.wlc = 'an earlier join';
    if (near) knows.wlc = 'its answer to a broadcast';
    up('Discovery, broadcast', 'Discovery', 'discreq', near ? 'AP1 shouts into its own VLAN: is there a controller? This time there is one.' + (fault === 'ctl' || fault === 'data' ? ' R1 isn’t on the way, so its access list does nothing.' : '') : 'AP1 shouts into its own VLAN. WLC is behind R1, and a router doesn’t forward a broadcast.', {}, { how: 'broadcast', drop: !near && 'router' });
    if (!near && learn !== 'none') up('Discovery, unicast', 'Discovery', 'discreq', { opt43: `AP1 also asks the address from option 43, ${WLC}. `, dns: `AP1 also asks the address from DNS, ${WLC}. `, stored: `AP1 also asks ${WLC}, the controller it joined last time. It kept that address in its own memory. ` }[learn] + (blocked(5246) ? 'R1’s access list drops UDP 5246 without a word.' : 'A unicast packet crosses R1.'), {}, { how: learn, drop: blocked(5246) && 'acl' });
    if (learn === 'none' || blocked(5246)) {
      end = 'lost';
      add(null, null, '', '', null, learn === 'none' ? 'Nobody answers, so AP1 waits and starts over, for as long as it takes. WLC has never heard of AP1 and shows nothing. Look at DHCP and DNS, not at the controller.' : 'AP1 hears nothing and starts over. A ping from AP1’s VLAN to WLC still works, which makes the network look fine. Only the counter on R1’s access list gives it away.');
      return done();
    }
    down('Discovery Response', 'Response', 'discresp', 'WLC answers with its name, how many APs it holds and how many it could hold. AP1 collects answers for a while and then picks one controller.', { WLC: 'Seen' });
    up('DTLS ClientHello', 'ClientHello', 'hello', 'AP1 opens an encrypted session, DTLS, which is TLS for UDP. The port stays 5246.', { AP1: 'DTLS setup', WLC: 'DTLS setup' });
    down('WLC’s certificate', 'WLC’s cert', 'srvcert', 'WLC shows its certificate and asks for AP1’s. AP1 checks who signed it and whether it is valid today.');
    up('AP1’s certificate', 'AP1’s cert', 'apcert', 'AP1 sends the certificate it got in the factory. It is valid from March 2021 to March 2031.');
    if (fault === 'clock') {
      end = 'clock';
      down('Alert: expired', 'Alert', 'alert', `WLC’s clock says ${CLOCK}. By that clock AP1’s certificate isn’t valid yet, so WLC refuses it and ends the session.`, { AP1: 'Discovery', WLC: 'Refused' });
      add(null, null, '', '', null, 'AP1 goes back to discovery and will fail the same way each time. Every AP of that age fails at once, so it looks like a dead controller. Fix WLC’s clock with NTP and nothing else.');
      return done();
    }
    down('DTLS Finished', 'Finished', 'finished', 'Both certificates are good and both sides have keys. From here on, all control traffic is encrypted.');
    up('Join Request', 'Join Req', 'joinreq', 'AP1 gives its name, model, serial number and software version. On the wire this is noise. The packet list also has a copy without the encryption.', { AP1: 'Join' }, { sealed: true });
    down('Join Response', 'Join Resp', 'joinresp', 'WLC accepts. If the software versions differed, AP1 would now download WLC’s image, restart and begin again.', { WLC: 'Joined' }, { sealed: true });
    up('Configuration Status', 'Config', 'cfgreq', 'AP1 reports the settings it has now.', { AP1: 'Configure' }, { sealed: true });
    down('Configuration Response', 'Config resp', 'cfgresp', 'WLC sends what AP1 should use: timers here, and on a real controller channels, power and WLANs too.', {}, { sealed: true });
    const bad = fault === 'country'; if (bad) radio = '2.4 GHz only'; else radio = 'both ready';
    up('Change State Event', 'State', 'chgreq', bad ? 'AP1 was built for another part of the world. It isn’t allowed to use its 5 GHz radio with WLC’s country code, and reports that radio as down.' : 'AP1 reports that both radios accept the settings.', {}, { sealed: true, bad });
    down('Change State Response', 'State resp', 'chgresp', 'WLC confirms. The control channel is ready.', { AP1: 'Data check' }, { sealed: true });
    const dead = blocked(5247);
    up('Keep-alive, UDP 5247', 'Keep-alive', 'keep', dead ? 'Now AP1 tests the other port, 5247, which carries the clients’ frames. R1’s access list drops it.' : 'Now AP1 tests the other port, 5247, which carries the clients’ frames.', {}, { drop: dead && 'acl', data: true });
    if (dead) {
      end = 'data'; radio = 'off'; st.AP1 = 'Discovery'; st.WLC = 'Gone';
      add(null, null, '', '', null, 'No keep-alive comes back. After a while AP1 closes the session and starts discovery again. WLC sees an AP that joins and leaves over and over, and the control channel looks perfect each time.');
      return done();
    }
    radio = bad ? '2.4 GHz only' : 'on';
    down('Keep-alive', 'Keep-alive', 'keep', bad ? 'WLC answers, and AP1 is registered. Everything looks healthy in the list of APs, but no client will ever see a 5 GHz network here. Compare WLC’s country list with AP1’s model.' : 'WLC answers. AP1 switches its radios on and clients can join. It took no configuration on AP1 at all.', { AP1: 'Run', WLC: 'Registered' }, { data: true });
    if (bad) end = 'country';
    return done();
    function done() { return { ev, WLC, near, learn, fault, end, reached, applies: fault === 'none' || (learn !== 'none' && !(near && (fault === 'ctl' || fault === 'data'))) }; }
  }

  /* ---- where a frame goes ---- */
  const V = { mgmt: 10, local: 20, printer: 30, central: 120, wlc: 99 };
  const ADDR = { A: { central: '10.0.120.50', local: '10.1.20.50' }, S: '10.0.50.10', P: '10.1.30.9', AP1: '10.1.10.21', WLC: '10.0.99.20' };
  /* mode: central | local. to: S | P. port: trunk | access. fault: none | wlc | wan. */
  function path({ mode = 'central', to = 'S', port = 'trunk', fault = 'none' } = {}) {
    const C = mode === 'central', ev = [], me = ADDR.A[mode], you = ADDR[to], cut = { wlc: fault === 'wlc' ? 'WLC' : '', wan: fault === 'wan' };
    let ap = 'Connected', broken = false, crossed = 0;
    const link = (a, b) => [a, b].sort().join('-');
    const say = (note, x = {}) => ev.push({ note, ap, broken, crossed, ...x });
    /* One hop of the ping. h.form: air | tunnel | plain. */
    const hop = (from, to2, h, note) => { if (link(from, to2) === 'CORE-SW1' && !h.lost) crossed++; ev.push({ from, to: to2, ap, broken, crossed, note, pkt: { from, to: to2, mode, dst: h.reply ? me : you, src: h.reply ? you : me, ...h } }); return !h.lost; };
    const trip = () => {
      const T = (from, to2, ttl, inner, tag, note, reply, lost) => hop(from, to2, { form: 'tunnel', ttl, inner, tag, reply, lost }, note), P = (from, to2, ttl, tag, note, reply, lost) => hop(from, to2, { form: 'plain', ttl, tag, reply, lost }, note);
      const noWan = broken && fault === 'wan', noWlc = broken && fault === 'wlc';
      hop('A', 'AP1', { form: 'air', ttl: 64 }, `A sends a ping to ${to === 'S' ? 'the server S at head office' : 'the printer P, in the same building'}. Over the air the frame is encrypted. AP1 removes the encryption.`);
      if (C) {
        T('AP1', 'SW1', 64, 64, 0, 'AP1 doesn’t look at the destination. It puts the whole wireless frame into a CAPWAP packet to WLC, UDP port 5247. SW1 sees only AP1 talking to WLC.');
        if (!T('SW1', 'CORE', 63, 64, 0, noWan ? 'The packet to WLC needs the WAN, and the WAN is down.' + (to === 'P' ? ' The printer is a few meters away, and A can’t reach it.' : '') : 'SW1 routes the outer packet over the WAN like any other. It can’t filter A’s traffic, because it can’t see A.', false, noWan)) return false;
        if (!T('CORE', 'WLC', 62, 64, V.wlc, noWlc ? 'CORE has nobody to hand the packet to. WLC is dead.' : 'CORE hands it to WLC. The tunnel ends here.', false, noWlc)) return false;
        P('WLC', 'CORE', 64, V.central, `WLC unpacks the frame and puts it into VLAN ${V.central}. This is where A enters the wired network: at head office, whatever building A is in.`);
        if (to === 'S') P('CORE', 'S', 63, 0, 'CORE is A’s gateway. It routes the ping to S.'); else { P('CORE', 'SW1', 63, 0, 'P is back in the branch. The same ping crosses the WAN a second time.'); P('SW1', 'P', 62, 0, 'SW1 delivers it. A ping across the corridor went to head office and back.'); }
        if (to === 'S') P('S', 'CORE', 64, 0, 'S answers.', true); else { P('P', 'SW1', 64, 0, 'P answers. Its reply has the same long way ahead.', true); P('SW1', 'CORE', 63, 0, `A’s address belongs to VLAN ${V.central} at head office, so the reply goes there.`, true); }
        const r = to === 'S' ? 63 : 62;
        P('CORE', 'WLC', r, V.central, 'CORE learned A’s MAC address from WLC, so the reply goes to WLC.', true);
        T('WLC', 'CORE', 64, r, V.wlc, 'WLC packs the reply for AP1.', true); T('CORE', 'SW1', 63, r, 0, 'The WAN again.', true); T('SW1', 'AP1', 62, r, 0, 'SW1 delivers a packet for AP1. It still knows nothing about A.', true);
        hop('AP1', 'A', { form: 'air', ttl: r, reply: true }, `AP1 unpacks the reply, encrypts it and sends it to A. The ping crossed the WAN ${to === 'S' ? 'twice, once each way' : 'four times'}.`);
      } else {
        if (!P('AP1', 'SW1', 64, V.local, port === 'access' ? `AP1 bridges the frame itself and tags it with VLAN ${V.local}. SW1’s port is an access port for VLAN ${V.mgmt}, so it drops the tagged frame. A’s DHCP dies the same way, and WLC shows no problem at all.` : `AP1 bridges the frame itself and tags it with VLAN ${V.local}. No tunnel: the frame enters the wired network at AP1’s switch port.`, false, port === 'access')) return false;
        if (to === 'P') { P('SW1', 'P', 63, 0, 'SW1 is A’s gateway. It routes the ping to P, and the ping never leaves the building.'); P('P', 'SW1', 64, 0, 'P answers.', true); P('SW1', 'AP1', 63, V.local, `SW1 learned A’s MAC address on this port, in VLAN ${V.local}.`, true); hop('AP1', 'A', { form: 'air', ttl: 63, reply: true }, 'AP1 encrypts the reply and sends it to A. The WAN carried none of it.'); }
        else {
          if (!P('SW1', 'CORE', 63, 0, noWan ? 'S is on the other side of the WAN, and the WAN is down. A lost the server, but not the network: P and everything else in the branch still answer.' : 'SW1 is A’s gateway. It routes the ping over the WAN with no extra headers.', false, noWan)) return false;
          P('CORE', 'S', 62, 0, 'CORE routes it to S. WLC wasn’t involved at all.'); P('S', 'CORE', 64, 0, 'S answers.', true); P('CORE', 'SW1', 63, 0, `A’s address belongs to VLAN ${V.local} in the branch, so the reply comes here.`, true); P('SW1', 'AP1', 62, V.local, `SW1 learned A’s MAC address on this port, in VLAN ${V.local}.`, true); hop('AP1', 'A', { form: 'air', ttl: 62, reply: true }, 'AP1 encrypts the reply and sends it to A.');
        }
      }
      return true;
    };
    let works;
    if (fault === 'none') works = trip();
    else {
      say(C ? 'All is well. AP1 is in local mode: every WLAN goes through the tunnel to WLC.' : 'All is well. AP1 is a FlexConnect AP in connected mode. WLC controls it, and AP1 switches the frames.');
      broken = true; say(fault === 'wlc' ? 'WLC loses power. Nothing on AP1’s side changed: its cable, its switch and the WAN are all fine.' : 'The WAN fails. WLC is fine, but AP1 can’t reach it. AP1 doesn’t know that yet.', { event: true });
      works = trip();
      if (C) { ap = 'Discovery'; say('AP1’s heartbeats go unanswered. With common defaults it repeats them and gives up after 30 to 45 seconds. An AP in local mode then drops its clients and looks for a controller. A loses the network.', { down: true, event: true }); }
      else { ap = 'Standalone'; say(`AP1’s heartbeats go unanswered, so it changes to standalone mode. ${port === 'access' ? 'That changes nothing for A, whose port was wrong before.' : 'A stays connected and doesn’t notice.'}`, { event: true });
        say('A new client on a WPA2 password network can still join, because AP1 has the password. A new client with 802.1X can’t, unless AP1 may ask a RADIUS server in the branch or holds the users itself.'); }
    }
    return { ev, mode, to, port, fault, me, you, works, end: { ap, crossed }, cut, client: C ? 'WLC' : 'AP1', vlan: C ? V.central : V.local };
  }
  const api = { IP, NAME, CLOCK, V, ADDR, wlcOf, join, path };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Wlc = api;
})(typeof self !== 'undefined' ? self : this);
