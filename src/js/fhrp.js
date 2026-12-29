/* First-hop redundancy: HSRP version 2 and VRRP version 3 on one LAN. No drawing code.
   run() plays a failure second by second. elect() is a message ladder for a fresh start with one fault. */
(function (root) {
  const RS = ['R1', 'R2'], other = { R1: 'R2', R2: 'R1' }, IP = { R1: '10.0.10.2', R2: '10.0.10.3' }, VIP = '10.0.10.1', GROUP = 10;
  const PROTO = {
    hsrp: { name: 'HSRP', active: 'Active', standby: 'Standby', msg: 'Hello', every: 3, vmac: g => '00:00:0c:9f:' + (0xf000 + g).toString(16).replace(/(..)(..)/, '$1:$2') },
    vrrp: { name: 'VRRP', active: 'Active', standby: 'Backup', msg: 'Advertisement', every: 1, vmac: g => '00:00:5e:00:01:' + g.toString(16).padStart(2, '0') } };
  const HOLD = 10, WAIT = 30, BOOT = 20, CUT = 20, FAULT = 4.4, HOP = 0.2;
  /* RFC 9568: three advertisement intervals plus a skew that is shorter for a higher priority. */
  const skew = (pri, adv = 1) => ((256 - pri) * adv) / 256, downInterval = (pri, adv = 1) => 3 * adv + skew(pri, adv);
  const dots = m => m.replace(/:/g, '').replace(/(.{4})(?=.)/g, '$1.');
  const secs = n => String(Math.round(n * 10) / 10);

  /* o = { proto, event: 'power' | 'uplink' | 'back', pri: { R1, R2 }, preempt: 'off' | 'on' | 'wait', uplink: 'none' | 'detour' | 'track' } */
  function run(o) {
    const P = PROTO[o.proto], H = o.proto === 'hsrp', vmac = P.vmac(GROUP), log = [], notes = [], seg = { R1: [], R2: [] }, macs = [], pris = { R1: [], R2: [] };
    const q = []; let n = 0, now = 0, port = null;
    const at = (t, fn) => { q.push({ t, k: n++, fn }); q.sort((a, b) => a.t - b.t || a.k - b.k); };
    const back = o.event === 'back', r = {};
    for (const id of RS) r[id] = { id, state: 'Off', pri: o.pri[id], timers: {} };
    const net = { lan: { R1: !back, R2: true }, wan: { R1: !back, R2: true } };
    const say = (note, stop = true) => { const l = notes[notes.length - 1]; if (l && Math.abs(l.t - now) < 0.01) l.text += ' ' + note; else notes.push({ t: now, text: note, stop }); };
    const set = (x, state) => { if (x.state === state) return; x.state = state; const s = seg[x.id], l = s[s.length - 1]; if (l) l.b = now; s.push({ a: now, b: Infinity, state }); };
    const setPri = (x, pri) => { x.pri = pri; pris[x.id].push({ t: now, pri }); };
    const learn = p => { if (port !== p) { port = p; macs.push({ t: now, port: p }); } };
    const timer = (x, name, s, fn) => { const id = (x.timers[name] = {}); at(now + s, () => { if (x.timers[name] === id && net.lan[x.id]) fn(); }); };
    const stop = (x, ...names) => names.forEach(k => delete x.timers[k]);
    /* An equal priority never preempts. The address breaks a tie only while nobody is active. */
    const beats = (a, ap, b, bp) => ap > bp || (ap === bp && IP[a] > IP[b]);
    const mayPreempt = x => o.preempt !== 'off' && !(x.waitUntil > now + 1e-6);

    const send = (x, op = 'hello') => {
      const m = { t: now, kind: op === 'coup' ? 'coup' : 'hello', from: x.id, to: other[x.id], state: x.state, pri: x.pri, op };
      log.push(m); if (x.state === 'Active') learn(x.id);
      if (net.lan[m.to]) hear(r[m.to], m);
    };
    const beat = x => { if (!['Active', ...(H ? ['Standby', 'Speak'] : [])].includes(x.state)) return; send(x); timer(x, 'beat', P.every, () => beat(x)); };
    const garp = x => { log.push({ t: now, kind: 'garp', from: x.id }); learn(x.id); };
    const activate = (x, why, coup) => {
      set(x, 'Active'); stop(x, 'active', 'standby', 'down'); say(why);
      if (coup) send(x, 'coup');
      garp(x); beat(x);
    };
    const speak = x => { set(x, 'Speak'); stop(x, 'active'); beat(x); timer(x, 'standby', HOLD, () => { set(x, 'Standby'); say(`${x.id} heard no better candidate for ${HOLD} seconds, so it becomes Standby.`); beat(x); }); };
    const activeGone = x => { if (x.state === 'Standby') activate(x, `${x.id} last heard a Hello ${HOLD} seconds ago, so its hold timer has run out. It becomes Active and broadcasts a gratuitous ARP from ${dots(vmac)}, which moves that address to its own port on S1.`); else if (x.state === 'Listen') speak(x); };
    const vrrpDown = x => timer(x, 'down', downInterval(x.pri), () => activate(x, (x.ignored
      ? `${x.id}’s down timer runs out, ${secs(downInterval(x.pri))} seconds after the last event that reset it, and ${x.id} becomes Active. `
      : `${x.id} has heard nothing for ${secs(downInterval(x.pri))} seconds: three advertisement intervals plus a skew of ${secs(skew(x.pri))}. ${x.id} becomes Active. `) + `Its gratuitous ARP from ${dots(vmac)} moves that address to its own port on S1.`));

    function hear(x, m) {
      if (!H) {
        if (x.state === 'Active') { if (beats(m.from, m.pri, x.id, x.pri)) { set(x, 'Backup'); stop(x, 'beat'); vrrpDown(x); say(`${x.id} hears priority ${m.pri} against its own ${x.pri} and steps back to Backup.`); } return; }
        if (m.pri < x.pri && mayPreempt(x)) { if (!x.ignored) { x.ignored = m.pri; say(`${x.id} hears priority ${m.pri} from ${m.from}, lower than its own ${x.pri}. With preemption on, it ignores the advertisement and lets its down timer run.`); } return; }
        x.ignored = 0; vrrpDown(x); return;
      }
      if (m.op === 'coup') { if (x.state === 'Active') { stop(x, 'beat'); say(`The Coup sends ${x.id} back to Speak.`); speak(x); timer(x, 'active', HOLD, () => activeGone(x)); } return; }
      if (m.state === 'Active') {
        if (x.state === 'Active') return;
        timer(x, 'active', HOLD, () => activeGone(x));
        if (m.pri < x.pri && mayPreempt(x)) return activate(x, `${x.id} hears an active router with priority ${m.pri}, lower than its own ${x.pri}. Preemption is on, so it takes over at once with a Coup message and a gratuitous ARP.`, true);
      } else if (x.state === 'Listen') timer(x, 'standby', HOLD, () => speak(x));
      else if (x.state !== 'Active' && beats(m.from, m.pri, x.id, x.pri)) { stop(x, 'beat', 'standby'); set(x, 'Listen'); timer(x, 'standby', HOLD, () => speak(x)); }
    }

    /* ---- The settled LAN just before the fault ---- */
    const first = back ? 'R2' : beats('R1', o.pri.R1, 'R2', o.pri.R2) ? 'R1' : 'R2', second = other[first];
    for (const id of RS) pris[id].push({ t: 0, pri: o.pri[id] });
    set(r[first], 'Active'); learn(first);
    if (back) seg.R1.push({ a: 0, b: Infinity, state: 'Off' }); else { set(r[second], P.standby); if (!H) vrrpDown(r[second]); else timer(r[second], 'active', HOLD, () => activeGone(r[second])); }
    const stay = `A pings B once a second through its gateway, ${VIP}.`;
    say(back ? `R1 is off and R2 is Active. ${stay}` : `${first} is Active${o.pri.R1 === o.pri.R2 ? ' because the priorities are equal and it has the higher address' : ' with the higher priority'}, and ${second} is ${P.standby}. ${stay}`);
    if (!back && H) at(2, () => beat(r[second]));
    beat(r[first]);

    /* ---- The fault ---- */
    const r1Active = () => r.R1.state === 'Active';
    at(FAULT, () => {
      if (o.event === 'power') {
        const was = r1Active(); net.lan.R1 = net.wan.R1 = false; r.R1.timers = {}; set(r.R1, 'Off'); if (port === 'R1') { port = null; macs.push({ t: now, port: null }); }
        say(was ? `R1 loses power. S1 clears that port, so frames for ${dots(vmac)} are flooded, and nobody takes them. R2 can’t tell yet that R1 is gone.` : 'R1 loses power. It wasn’t the active gateway, so A’s pings don’t notice.');
      } else if (o.event === 'uplink') {
        net.wan.R1 = false; const on = r1Active();
        if (o.uplink === 'track') { const p = Math.max(H ? 0 : 1, o.pri.R1 - CUT); setPri(r.R1, p); r.R1.ignored = 0;
          say(`R1’s uplink fails. Tracking lowers R1’s priority from ${o.pri.R1} to ${p}, and the next ${P.msg.toLowerCase()} will say so.` + (!on ? ' R1 wasn’t active, so pings aren’t affected.' : p > o.pri.R2 ? ` That is still above R2’s ${o.pri.R2}, so R1 will stay active with nowhere to send traffic. The decrement is too small.` : p === o.pri.R2 ? ` That is a tie with R2, and a tie never preempts.` : o.preempt === 'off' ? ' But R2 isn’t allowed to preempt, so it will stay where it is.' : ''));
        } else say(!on ? 'R1’s uplink fails. R1 wasn’t the active gateway, so A’s pings don’t notice.' : o.uplink === 'detour'
          ? `R1’s uplink fails and R1 stays Active, because ${P.name} doesn’t watch the uplink. R1 has a route through R2, so pings still arrive. They cross S1 twice.`
          : `R1’s uplink fails and R1 stays Active, because ${P.name} doesn’t watch the uplink. Its Hellos are perfect and its virtual MAC still answers. It drops every ping.`.replace('Hellos', H ? 'Hellos' : 'advertisements'));
      } else {
        net.lan.R1 = true; r.R1.waitUntil = o.preempt === 'wait' ? now + WAIT : 0; set(r.R1, H ? 'Listen' : 'Backup');
        say(`R1 is powered on again and its LAN port is up. Its routing table is still empty, and will be for ${BOOT} seconds.`);
        if (H) { timer(r.R1, 'active', HOLD, () => activeGone(r.R1)); timer(r.R1, 'standby', HOLD, () => speak(r.R1)); } else vrrpDown(r.R1);
        at(now + BOOT, () => { net.wan.R1 = true; say(`R1’s routing has converged, so it can now reach B.${r1Active() ? ' Pings through R1 work again.' : ''}`); });
        if (o.preempt === 'wait' && o.pri.R1 > o.pri.R2) at(now + WAIT, () => say(`R1’s ${WAIT}-second preemption delay is over. By now it has all its routes.`));
      }
    });

    /* ---- Pings. The path is judged at the moment the ping is sent. ---- */
    const pings = [];
    const ready = id => net.lan[id] && net.wan[id];
    const ping = () => {
      const g = port && net.lan[port] && r[port].state === 'Active' ? port : null, base = { t: now, n: pings.length + 1, gw: g };
      const home = ready('R1') ? 'R1' : 'R2', reply = ['B', 'R3', home, 'S1', 'A'];
      if (!g) pings.push({ ...base, ok: false, path: ['A', 'S1'], why: 'flooded' });
      else if (ready(g)) pings.push({ ...base, ok: true, path: ['A', 'S1', g, 'R3', 'B'], reply });
      else if (o.uplink === 'detour' && o.event === 'uplink') pings.push({ ...base, ok: true, path: ['A', 'S1', g, 'S1', other[g], 'R3', 'B'], reply, detour: true });
      else pings.push({ ...base, ok: false, path: ['A', 'S1', g], why: 'no route' });
    };
    const end = { power: H ? 20 : 14, uplink: H ? 20 : 14, back: H ? 42 : 42 }[o.event];
    for (let t = 0.5; t < end - 2; t++) at(t, ping);
    while (q.length && q[0].t < end - 1.5 + 1e-6) { const e = q.shift(); now = e.t; e.fn(); }
    now = end - 1.5;
    const lost = pings.filter(p => !p.ok).length, stuck = lost && !pings[pings.length - 1].ok;
    say(stuck ? `Pings are still being lost, and nothing here will fix it. ${lost} so far.` : lost ? `${lost} pings were lost. A changed nothing: its gateway is still ${VIP} at ${dots(vmac)}.` : pings.some(p => p.detour) ? `No pings were lost, but ${pings.filter(p => p.detour).length} of them took the detour. The active gateway no longer has the best path, and nothing reports that.` : `No pings were lost. A still uses ${VIP} at ${dots(vmac)}.`);
    for (const id of RS) seg[id].forEach(s => (s.b = Math.min(s.b, end)));
    const look = (list, t) => { let v = list[0]; for (const x of list) if ((x.t ?? x.a) <= t + 1e-6) v = x; return v; };
    return { o, P, vmac, end, log, notes, seg, pings, lost, stuck, macs,
      state: (id, t) => look(seg[id], t).state, pri: (id, t) => look(pris[id], t).pri, port: t => look(macs, t).port, note: t => look(notes, t).text,
      wan: (id, t) => (id === 'R2' ? 'up' : o.event === 'back' ? (t < FAULT ? 'off' : t < FAULT + BOOT ? 'up, no routes' : 'up') : t < FAULT ? 'up' : o.event === 'power' ? 'off' : 'down'),
      changed: (t, w = 1.2) => new Set(RS.filter(id => seg[id].some(s => s.a > 0 && s.a <= t + 1e-6 && t - s.a < w))) };
  }

  /* ---- The election as a ladder. Both routers start together. fault is what differs on R2. ---- */
  function elect(proto, fault) {
    const P = PROTO[proto], H = proto === 'hsrp', ev = [], pri = { R1: 110, R2: 100 };
    const cfg = Object.fromEntries(RS.map(id => [id, { pri: pri[id], group: fault === 'group' && id === 'R2' ? 20 : 10, vip: fault === 'vip' && id === 'R2' ? '10.0.10.254' : VIP,
      auth: H ? (fault === 'auth' && id === 'R2' ? 'other' : 'cisco') : 'none exists', path: fault === 'l2' ? 'broken' : 'fine' }]));
    const st = { R1: '', R2: '' }, deaf = fault === 'group' || fault === 'l2' || (H && fault === 'auth');
    const add = (t, note, x = {}, now = {}) => { Object.assign(st, now); ev.push({ t, note, ...x, state: { ...st } }); };
    const why = { group: 'a group it isn’t in', auth: 'the wrong password', l2: '' }[fault];
    const lose = (a, b) => (fault === 'l2' ? `The frame dies in the switch, so ${b} hears nothing.` : `${b} gets it and drops it: ${fault === 'group' ? `it is for group ${cfg[a].group}, and ${b} is in group ${cfg[b].group}` : 'the authentication string doesn’t match'}.`);
    const msg = (t, from, state, label, note, now) => add(t, note, { from, to: other[from], label, short: label.replace('Advert', 'Adv'), drop: deaf, pkt: { kind: 'hello', state } }, now);
    const arp = (t, from, note, now) => add(t, note, { from, to: other[from], label: 'Gratuitous ARP', short: 'GARP', drop: fault === 'l2', pkt: { kind: 'garp' } }, now);
    if (H) {
      add(0, 'Both interfaces are down, so both routers are in Initial.', {}, { R1: 'Initial', R2: 'Initial' });
      add(0, `The interfaces come up. Both routers know the virtual address from their configuration, so they go to Listen and wait up to ${HOLD} seconds for a Hello.`, {}, { R1: 'Listen', R2: 'Listen' });
      msg(10, 'R2', 'Speak', 'Hello, Speak, 100', `Nobody spoke, so both move to Speak and send Hellos. This is R2’s. ${deaf ? lose('R2', 'R1') : 'R1 has the higher priority, so it carries on.'}`, { R1: 'Speak', R2: 'Speak' });
      msg(10, 'R1', 'Speak', 'Hello, Speak, 110', deaf ? `R1’s Hello has the higher priority, but R2 never learns that. ${lose('R1', 'R2')}` : 'R1’s Hello has the higher priority. R2 stops talking and goes back to Listen.', deaf ? {} : { R2: 'Listen' });
      msg(20, 'R1', 'Standby', 'Hello, Standby, 110', `After ${HOLD} seconds with no better candidate, R1 becomes Standby. There is no active router either.${deaf ? ' R2 does the same at the same moment.' : ''}`, deaf ? { R1: 'Standby', R2: 'Standby' } : { R1: 'Standby' });
      msg(20, 'R1', 'Active', 'Hello, Active, 110', `The active timer has run out too, so R1 becomes Active. It took about ${2 * HOLD} seconds from link up.`, { R1: 'Active' });
      if (deaf) {
        msg(20, 'R2', 'Active', 'Hello, Active, 100', `R2 becomes Active as well. ${fault === 'l2' ? 'Neither router reports a fault, because silence is exactly what a dead neighbor sounds like.' : 'Each believes it is alone.'}`, { R2: 'Active' });
        arp(20, 'R2', split(fault));
      } else {
        arp(20, 'R1', 'R1 broadcasts a gratuitous ARP, so that switches and hosts learn where the virtual address lives.');
        msg(30, 'R2', 'Speak', 'Hello, Speak, 100', `R2 has heard no standby router for ${HOLD} seconds, so it speaks up for that seat.`, { R2: 'Speak' });
        msg(40, 'R2', 'Standby', 'Hello, Standby, 100', fault === 'vip' ? 'R2 becomes Standby, and the election looks perfect. But the two routers hold different virtual addresses. A host that uses R2’s, 10.0.10.254, gets no answer. R2 logs the mismatch.' : 'R2 becomes Standby. From now on, both send a Hello every 3 seconds, and either one would miss the other within 10.', { R2: 'Standby' });
      }
    } else {
      add(0, 'Both interfaces are down, so both routers are in Initialize.', {}, { R1: 'Init', R2: 'Init' });
      add(0, `The interfaces come up, and both start as Backup. R1’s down timer is ${downInterval(110).toFixed(3)} seconds and R2’s is ${downInterval(100).toFixed(3)}. The better priority waits a little less.`, {}, { R1: 'Backup', R2: 'Backup' });
      msg(downInterval(110), 'R1', 'Active', 'Advert, 110', `R1’s timer runs out first. It becomes Active and advertises. ${deaf ? lose('R1', 'R2') : fault === 'vip' ? 'R2 accepts it and restarts its timer. RFC 9568 makes the check on the address list optional.' : 'R2 hears it in time and restarts its own timer.'}${fault === 'auth' ? ' There is no password to get wrong: VRRP version 3 has no authentication.' : ''}`, { R1: 'Active' });
      if (!deaf) arp(downInterval(110), 'R1', 'R1 broadcasts a gratuitous ARP, so that switches and hosts learn where the virtual address lives.');
      if (deaf) {
        msg(downInterval(100), 'R2', 'Active', 'Advert, 100', `R2’s timer runs out 0.039 seconds later, and R2 becomes Active too. ${fault === 'l2' ? 'Neither router reports a fault, because silence is exactly what a dead neighbor sounds like.' : 'Each believes it is alone.'}`, { R2: 'Active' });
        arp(downInterval(100), 'R2', split(fault));
      } else {
        msg(downInterval(110) + 1, 'R1', 'Active', 'Advert, 110', { vip: 'The election looks perfect, but the two routers hold different virtual addresses. A host that uses R2’s, 10.0.10.254, gets no answer. Some platforms drop the mismatched advertisement instead, and then both routers become Active.',
          auth: 'The election is normal. Any device on the VLAN could send priority 255 and take the gateway, so keep untrusted devices off it, or filter protocol 112 on access ports.', none: 'R1 advertises every second. R2 says nothing at all: only the Active router talks. If R1 goes quiet, R2 takes over in 3.609 seconds.' }[fault]);
      }
    }
    function split(f) {
      return f === 'l2' ? 'Now two routers use the same virtual IP and the same virtual MAC on the same VLAN. Hosts on each side of the break use the router they can reach. If the break is one-way or partial, the MAC address flaps between switch ports.'
        : f === 'group' ? `R2 announces ${VIP} from ${dots(P.vmac(20))}, while R1 announces it from ${dots(P.vmac(10))}. The groups don’t see each other, but the two MAC addresses fight over one IP address, and R1 logs a duplicate.`
        : 'Both routers use the same virtual IP and virtual MAC, so S1 moves that MAC address from port to port with every Hello. Both routers log bad authentication.';
    }
    return { ev, cfg, P, proto, fault, deaf, vmac: id => P.vmac(cfg[id].group) };
  }

  const api = { RS, IP, VIP, GROUP, PROTO, FAULT, HOP, HOLD, BOOT, WAIT, CUT, other, skew, downInterval, dots, run, elect };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Fhrp = api;
})(typeof self !== 'undefined' ? self : this);
