/* The server changes its mind about a connected device */
{
  const M = Ise, fig = Kit.mount('ise-coa', { read: true });
  /* The ladder has no room for the states of S1 and NAC on a phone. The lanes show them. */
  if (fig) {
    const { $, player } = fig, s = { act: 'reauth', change: 'vlan', fault: 'none' }, ST = 1.5, NAME = { P: 'Printer', S1: 'S1', NAC: 'NAC' };
    const ladder = new Kit.Ladder($('stage'), Object.values(NAME), fig.choose, ['Printer', 'NAC']);
    const word = sw => (!sw.up ? 'down' : !sw.auth ? 'closed' : `VLAN ${sw.vlan}`), clock = t => (t < 60 ? `${t.toFixed(1)} s` : '');
    const off = e => e.sw.vlan && +e.ip.split('.')[2] !== e.sw.vlan;
    const load = at => {
      const m = M.flow(s), n = m.ev.length, T = n * ST + 0.9, V = s.change === 'vlan';
      const ev = m.ev.map(e => ({ ...e, from: NAME[e.from], to: NAME[e.to], state: Object.fromEntries(Object.entries(e.state).filter(([k]) => k === 'P').map(([k, v]) => [NAME[k], v])) }));
      const run = (key, kind) => { const segs = []; m.ev.forEach((e, i) => { const a = i ? (i + 0.6) * ST : 0, l = segs[segs.length - 1], v = key(e); if (l && l.text === v) return; if (l) l.b = a; segs.push({ a, b: T, text: v, kind: kind(v, e) }); }); return segs; };
      const lanes = [{ label: 'Port', segs: run(e => word(e.sw) + (e.sw.dacl === 'LIMITED' ? ', limited' : ''), (v, e) => (!e.sw.up ? 'gap' : !e.sw.auth ? 'wait' : e.sw.dacl === 'PRINT' ? 'done' : 'work')) }, { label: 'IP', segs: run(e => (!e.ip ? 'none' : off(e) ? 'wrong subnet' : e.ip), (v, e) => (!e.ip ? 'gap' : off(e) ? 'loop' : 'done')) }, { label: 'Profile', segs: run(e => e.know.profile, v => (v === 'Unknown' ? 'wait' : 'done')) }];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], done = pos - i >= 0.6 || p >= T || !i, x = done ? e : m.ev[i - 1], was = m.ev[i - 1] || e, sw = x.sw;
        const list = m.ev.map((o, k) => ({ key: String(k), text: o.label, sub: `${NAME[o.from]} to ${NAME[o.to]}, ${clock(o.t)}${o.drop && o.pkt.kind !== 'arp' ? ', ignored' : o.drop ? ', no answer' : ''}` })).filter((o, k) => k <= pos).reverse();
        let key; if (!playing) key = fig.packets(list, k => IsePackets.build(m, m.ev[k]), JSON.stringify(s), list[0].key);
        ladder.update(ev, pos, key); fig.say(e.note, playing);
        const fits = !x.ip || !sw.vlan ? '' : +x.ip.split('.')[2] === sw.vlan ? 'fits the VLAN' : 'wrong subnet';
        fig.table(Kit.table(['', 'Now'], [{ hot: done && x.know.profile !== was.know.profile, cells: ['Profile', `${x.know.profile}, ${x.know.cf} points`] }, { hot: done && word(sw) !== word(was.sw), cells: ['Port', !sw.up ? 'link down' : !sw.auth ? 'no access yet' : `VLAN ${sw.vlan}`] }, { hot: done && sw.dacl !== was.sw.dacl, cells: ['Filter', sw.auth ? sw.dacl || 'none' : 'none'] }, { hot: fits === 'wrong subnet', cells: ['Printer’s address', x.ip ? `${x.ip}${fits ? ', ' + fits : ''}` : 'none'] }, { cells: ['Should have', V ? 'VLAN 40, dACL PRINT, 10.0.40.x' : 'VLAN 40, dACL PRINT'] }]) + `<p class="none">About ${x.t.toFixed(1)} seconds after the link came up.</p>`);
        const L = (a, b, hot) => ({ hot, text: `${a.padStart(21)}:  ${b}` }), sid = IsePackets.sid(sw.n);
        const seen = m.ev.slice(0, i + (done ? 1 : 0)), hits = seen.filter(o => o.pkt.kind === 'coa' && !['off', 'port'].includes(s.fault)).length, acks = seen.filter(o => o.pkt.kind === 'ack').length, naks = seen.filter(o => o.pkt.kind === 'nak').length;
        fig.cli(Kit.cli('S1', 'show access-session interface GigabitEthernet1/0/1 details', !sw.up || (!sw.auth && x.t > 1) ? [{ text: 'No sessions match supplied criteria.' }] : [L('Interface', 'GigabitEthernet1/0/1'), L('MAC Address', '0200.0000.040a'), L('IPv4 Address', x.ip || 'Unknown'), L('Status', sw.auth ? 'Authorized' : 'Unauthorized'), L('Common Session ID', s.fault === 'session' && x.t >= 4 ? IsePackets.sid(2) : sid), ...(sw.auth ? [{ text: '' }, { text: 'Server Policies:' }, L('Vlan Group', 'Vlan: ' + sw.vlan, done && sw.vlan !== was.sw.vlan), ...(sw.dacl ? [L('ACS ACL', `xACSACLx-IP-${sw.dacl}-5f3c2a10`, done && sw.dacl !== was.sw.dacl)] : [])] : [])])
          + `\n\n<b>! What S1 has done with messages from the server so far</b>\nReached the listener: ${hits}   Agreed: ${acks}   Refused: ${naks}   Discarded, bad hash: ${s.fault === 'secret' ? hits : 0}`);
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
