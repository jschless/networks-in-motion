/* WireGuard between a laptop and a gateway: handshake, cryptokey routing, roaming and keepalives. No drawing here.
   RemoteWg.run({ scene: 'open' | 'move' | 'idle', keep: 'off' | 'on', fault }) returns { ev, works }.
   Each event holds what both ends know at that moment: clock in seconds, GW's view, PC's view, R's NAT entry and the counters. */
(function (root) {
  const ADDR = { PC: '192.168.1.50', Rout: '203.0.113.50', Min: '10.64.3.9', Mout: '192.0.2.77', GW: '198.51.100.1', tun: '10.99.0.10', gwTun: '10.99.0.1', S: '10.20.0.10' };
  const PORT = { PC: 51333, R: 51333, M: 40112, GW: 51820 }, SIZE = { init: 148, resp: 92, data: 96, keep: 32 };
  const LIFE = { rekey: 120, reject: 180, retry: 5, attempts: 90, passive: 10, keep: 25, nat: 120 };
  const KEY = { PC: 'PCexampleKeyNotReal000000000000000000000000=', GW: 'GWexampleKeyNotReal000000000000000000000000=', B: 'B2exampleKeyNotReal000000000000000000000000=', old: 'PColdexampleKeyNotReal000000000000000000000=' };
  const ends = { R: `${ADDR.Rout}:${PORT.R}`, M: `${ADDR.Mout}:${PORT.M}` }, clock = t => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  /* What AllowedIPs decides. peers: [{ key, allowed: [net] }]. An address belongs to one peer at most. */
  const covers = (net, a) => { const n = x => x.split('.').reduce((m, y) => m * 256 + +y, 0), [b, l] = net.split('/'), size = 2 ** (32 - l); return Math.floor(n(b) / size) === Math.floor(n(a) / size); };
  const owner = (peers, a) => peers.flatMap(p => p.allowed.map(net => ({ p, net }))).filter(x => covers(x.net, a)).sort((x, y) => y.net.split('/')[1] - x.net.split('/')[1])[0]?.p || null;
  function peers(fault) {
    const gw = [{ id: 'PC', key: fault === 'key' ? KEY.old : KEY.PC, allowed: [{ typo: '10.99.0.100/32' }[fault] || '10.99.0.10/32'] }, { id: 'B', key: KEY.B, allowed: ['10.99.0.20/32'] }];
    /* Giving B the address takes it away from PC. */
    if (fault === 'dup') { gw[0].allowed = []; gw[1].allowed = ['10.99.0.10/32']; }
    return { gw, pc: [{ id: 'GW', key: KEY.GW, allowed: fault === 'short' ? ['10.99.0.0/24'] : ['10.20.0.0/16', '10.99.0.0/24'] }] };
  }
  function run(s) {
    const tab = peers(s.fault), ev = [], on = s.keep === 'on';
    const st = { t: 0, endpoint: '', shake: null, rx: 0, tx: 0, prx: 0, ptx: 0, nat: false, where: 'R', counter: { PC: 0, GW: 0 }, pcShake: null };
    const add = (path, pkt, note, x = {}) => { Object.assign(st, x.set); ev.push({ path, pkt: pkt && { ...pkt, via: st.where }, note, lostAt: x.lostAt, drop: x.drop, ...st, counter: { ...st.counter }, session: st.shake !== null }); };
    const out = () => ['PC', st.where, 'ISP', 'GW'], home = () => ['GW', 'ISP', st.where, 'PC'];
    const up = (kind, note, x = {}) => { const n = SIZE[kind]; st.ptx += n; if (x.lostAt === undefined) st.rx += n; const ctr = kind === 'data' || kind === 'keep' ? st.counter.PC++ : undefined; add(out(), { kind, dir: 'up', ctr, ...x.pkt }, note, x); };
    const down = (kind, note, x = {}) => { const n = SIZE[kind]; st.tx += n; if (x.lostAt === undefined) st.prx += n; const ctr = kind === 'data' || kind === 'keep' ? st.counter.GW++ : undefined; add(home(), { kind, dir: 'down', ctr, ...x.pkt }, note, x); };
    const plain = (path, back, note, x = {}) => add(path, { kind: 'plain', back, clear: x.clear }, note, x);
    const done = (works, why = '') => ({ ev, s, tab, works, why });
    const shake = first => {
      up('init', first ? `PC sends a handshake message, 148 bytes. It names PC’s public key, encrypted so that only GW can read it.` : 'PC starts a new handshake.', { set: { nat: true } });
    };
    if (s.scene === 'open') {
      if (s.fault === 'short') {
        add(null, null, 'PC wants to reach S. Its list of AllowedIPs has only 10.99.0.0/24, and wg-quick made its routes from that list. So 10.20.0.10 isn’t a matter for the tunnel.');
        plain(['PC', 'R', 'ISP'], false, 'The packet follows the default route out of the Wi-Fi, readable by everyone. The provider drops it, because the address is private. The tunnel looks healthy and isn’t involved.', { lostAt: 1, clear: true, set: { nat: true } });
        return done(false, 'short');
      }
      add(null, null, 'PC wants to reach S, 10.20.0.10. The route points to wg0, and AllowedIPs says which peer owns that address: GW. There is no session yet, so the packet waits.');
      shake(true);
      if (s.fault === 'key') {
        Object.assign(ev[ev.length - 1], { note: 'PC sends a handshake message. GW decrypts PC’s public key from it and finds no peer with that key. It drops the message and says nothing.', drop: 'GW' });
        st.rx = 0; ev[ev.length - 1].rx = 0;
        up('init', 'After 5 seconds PC tries again, and then every 5 seconds or so for 90 seconds. Port scans get the same silence, which is intended and makes this fault look like a blocked port.', { drop: 'GW', set: { t: LIFE.retry } }); st.rx = 0; ev[ev.length - 1].rx = 0;
        return done(false, 'key');
      }
      down('resp', 'GW knows the key. It notes where the message came from, R’s public address, and answers with 92 bytes. Both can now compute the session keys.', { set: { endpoint: ends.R } });
      st.shake = 0; st.pcShake = 0;
      const o = owner(tab.gw, ADDR.tun), good = o?.id === 'PC';
      up('data', good ? 'Now the waiting packet goes, encrypted. GW decrypts it and checks the source inside: 10.99.0.10 is in PC’s AllowedIPs, so it may pass.' : s.fault === 'dup' ? 'GW decrypts the packet without a problem and looks up the source, 10.99.0.10. That address now belongs to peer B, because B was configured last. The packet came from PC, so GW drops it.' : 'GW decrypts the packet without a problem and looks up the source, 10.99.0.10. PC’s list says 10.99.0.100, so GW drops the packet. Nobody is told.', good ? {} : { drop: 'GW' });
      if (!good) {
        down('keep', 'Ten seconds later GW sends an empty packet, because it received data and had none to send. PC takes it as a sign of life. Both ends show a fresh handshake, and no data passes.', { set: { t: LIFE.passive } });
        return done(false, s.fault);
      }
      plain(['GW', 'S'], false, 'GW forwards the packet to S by its normal routing table.');
      plain(['S', 'GW'], true, 'S replies to 10.99.0.10. Its route for the tunnel addresses points to GW.');
      down('data', 'GW looks up 10.99.0.10 in AllowedIPs, this time as a destination. It finds PC, and with it the key and the endpoint, and sends the reply there.');
      return done(true);
    }
    /* The other scenes start with a working session. */
    Object.assign(st, { endpoint: ends.R, shake: 0, pcShake: 0, rx: 244, ptx: 244, tx: 188, prx: 188, nat: true, counter: { PC: 1, GW: 1 } });
    if (s.scene === 'move') {
      add(null, null, `The session is up. GW sends everything for PC to ${ends.R}, the place where the last valid packet came from.`, { set: { t: 30 } });
      st.where = 'M';
      add(null, null, `PC leaves the Wi-Fi and joins the cell phone network. Its address outside is new, and its address in the tunnel isn’t. GW knows nothing about this yet.`, { set: { t: 40 } });
      st.where = 'R'; plain(['S', 'GW'], true, 'S sends something to PC.', { set: { t: 42 } });
      down('data', `GW sends it to ${ends.R}, and PC is no longer there. The packet is lost.`, { lostAt: 2 });
      st.where = 'M';
      up(on ? 'keep' : 'data', `${on ? 'PC’s next keepalive leaves, at the latest 25 seconds after the last one' : 'PC sends its next packet'}. It arrives from ${ends.M} and passes the check with the same keys, so GW replaces the endpoint. There is no new handshake.`, { set: { t: on ? 55 : 50, endpoint: ends.M } });
      plain(['S', 'GW'], true, 'S sends again.'); down('data', 'GW uses the new endpoint, and PC gets the packet. A TCP connection through the tunnel survives this, because neither of its addresses changed.');
      return done(true);
    }
    /* idle: five quiet minutes, then S calls. */
    if (!on) {
      add(null, null, `The session is up and nobody sends anything. WireGuard is silent when it has nothing to do. R keeps its NAT entry for ${LIFE.nat} seconds.`, { set: { t: 0 } });
      add(null, null, 'Two minutes without a packet: R deletes the entry. Neither end notices.', { set: { t: 120, nat: false } });
      plain(['S', 'GW'], true, 'After five minutes S calls PC, for example for remote support.', { set: { t: 300 } });
      down('init', 'The old keys are past their limit of 180 seconds, so GW starts a handshake itself. R has no entry for that port anymore and drops it.', { lostAt: 1 });
      down('init', 'GW tries again every 5 seconds and gives up after 90. PC can’t be reached from inside, although everything is configured correctly.', { lostAt: 1, set: { t: 305 } });
      st.shake = null; up('init', 'Then the user clicks something. PC starts a handshake, R makes a new entry, and all is well. “It works whenever I look at it” is the typical report.', { set: { t: 420, nat: true } });
      down('resp', 'GW answers. From now on S can reach PC, until the next quiet two minutes.'); ev[ev.length - 1].shake = 420; ev[ev.length - 1].session = true;
      return done(false, 'idle');
    }
    add(null, null, 'The session is up and nobody sends anything. PC has PersistentKeepalive set to 25 seconds.', { set: { t: 0 } });
    up('keep', 'After 25 seconds PC sends an empty packet of 32 bytes. Its only purpose is that R sees traffic and keeps the entry.', { set: { t: 25 } });
    up('keep', 'And again, every 25 seconds. That is shorter than the life of a UDP entry in nearly every NAT device.', { set: { t: 50 } });
    up('init', 'The keys are now older than 120 seconds, so the next thing PC sends is followed by a new handshake.', { set: { t: 125 } });
    down('resp', 'GW answers, and both have fresh keys. This repeats about every two minutes while there is traffic, and keepalives count as traffic.'); st.shake = st.pcShake = 125; Object.assign(ev[ev.length - 1], { shake: 125, pcShake: 125 });
    st.shake = st.pcShake = 250; st.ptx += 148 * 1 + 32 * 11; st.rx += 148 * 1 + 32 * 11; st.tx += 92; st.prx += 92; st.counter = { PC: 2, GW: 0 };
    plain(['S', 'GW'], true, 'After five minutes S calls PC.', { set: { t: 300 } });
    down('data', 'The endpoint still works and the keys are fresh, so the packet arrives.');
    up('data', 'PC replies. The price is a packet every 25 seconds, which a phone pays with its battery. Use it where PC must be reachable, not everywhere.');
    return done(true);
  }
  const api = { ADDR, PORT, SIZE, LIFE, KEY, ends, clock, owner, peers, run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RemoteWg = api;
})(typeof self !== 'undefined' ? self : this);
