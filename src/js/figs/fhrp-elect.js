/* HSRP and VRRP states as a ladder */
{
  const { RS, IP, VIP, other, dots, elect } = Fhrp, fig = Kit.mount('fhrp-elect', { read: true });
  if (fig) {
    const { $, player } = fig, s = { proto: 'hsrp', fault: 'none' }, ST = 1.5, ladder = new Kit.Ladder($('stage'), RS, fig.choose);
    const KIND = { Active: 'work', Standby: 'done', Backup: 'done' }, IOS = { Active: 'MASTER', Backup: 'BACKUP', Init: 'INIT' };
    const load = at => {
      const m = elect(s.proto, s.fault), H = s.proto === 'hsrp', n = m.ev.length, T = n * ST + 0.9;
      const lanes = RS.map(id => { const segs = []; m.ev.forEach((e, i) => { const a = i ? (i + 0.6) * ST : 0, l = segs[segs.length - 1], x = e.state[id]; if (l && l.text === x) return; if (l) l.b = a; segs.push({ a, b: T, kind: KIND[x] || 'wait', text: x }); }); return { label: id, segs, ticks: m.ev.flatMap((e, i) => (e.to === id && !e.drop ? [(i + 0.6) * ST] : [])) }; });
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], st = pos - i >= 0.6 || p >= T || !i ? e.state : m.ev[i - 1].state, was = i ? m.ev[i - 1].state : st;
        const list = m.ev.map((x, k) => ({ key: String(k), x })).filter((o, k) => o.x.pkt && k <= pos).map(o => ({ key: o.key, text: o.x.label.replace('Advert,', 'Advertisement,'), sub: `${o.x.from} to ${o.x.to}${o.x.drop ? ', dropped' : ''}` }));
        let key; if (!playing) key = fig.packets(list, k => FhrpPackets.elected(m, m.ev[k]), s.proto + s.fault, list[list.length - 1]?.key);
        ladder.update(m.ev, pos, key); fig.say(e.note, playing);
        const c = m.cfg, row = (name, f, bad) => ({ hot: bad, cells: [bad ? name + ' ≠' : name, f('R1'), f('R2')] });
        fig.table(Kit.table(['', 'R1', 'R2'], [{ hot: RS.some(r => st[r] !== was[r]), cells: ['State', st.R1, st.R2] }, row('Priority', r => c[r].pri), row('Group', r => c[r].group, s.fault === 'group'), row('Virtual IP', r => c[r].vip, s.fault === 'vip'), row('Password', r => (H ? c[r].auth : 'not in v3'), H && s.fault === 'auth'), row('Virtual MAC', r => dots(m.vmac(r)), s.fault === 'group')])
          + `<p class="none">${e.t ? `About ${H ? e.t : e.t.toFixed(3)} seconds after the interfaces came up.` : 'At link up.'}</p>`);
        const said = (r, state) => m.ev.some((x, k) => k <= pos && !x.drop && x.from === r && x.pkt?.kind === 'hello' && x.pkt.state === state) && st[r] === state;
        const one = r => { const o = other[r], log = [];
          const garp = m.ev.some((x, k) => k <= pos && x.pkt?.kind === 'garp' && x.from === o);
          if (H && s.fault === 'auth' && m.ev.some((x, k) => k <= pos && x.from === o && x.pkt?.kind === 'hello')) { const l = [...m.ev].filter((x, k) => k <= pos && x.from === o && x.pkt?.kind === 'hello').pop(); log.push(`%HSRP-4-BADAUTH: Bad authentication from ${IP[o]}, group ${c[r].group}, remote state ${l.pkt.state}`); }
          if (H && s.fault === 'vip' && r === 'R2' && said('R1', 'Active')) log.push(`%HSRP-4-DIFFVIP1: GigabitEthernet0/0 Grp 10 active routers virtual IP address ${VIP} is different to the locally configured address ${c.R2.vip}`);
          if (s.fault === 'group' && garp) log.push(`%IP-4-DUPADDR: Duplicate address ${VIP} on GigabitEthernet0/0, sourced by ${dots(m.vmac(o))}`);
          return Kit.cli(r, H ? 'show standby brief' : 'show vrrp brief', [...(H ? [{ text: 'Interface   Grp  Pri P State   Active          Standby         Virtual IP' }, { hot: st[r] === 'Active' && st[o] === 'Active', text: `Gi0/0       ${c[r].group}   ${c[r].pri} P ${st[r].replace('Initial', 'Init').padEnd(8)}${(st[r] === 'Active' ? 'local' : said(o, 'Active') ? IP[o] : 'unknown').padEnd(16)}${(st[r] === 'Standby' ? 'local' : said(o, 'Standby') ? IP[o] : 'unknown').padEnd(16)}${c[r].vip}` }]
            : [{ text: '  Interface          Grp  A-F Pri  Time Own Pre State   Master addr/Group addr' }, { hot: st[r] === 'Active' && st[o] === 'Active', text: `  Gi0/0               ${c[r].group} IPv4 ${c[r].pri}     0  N   Y  ${IOS[st[r]].padEnd(8)}${st[r] === 'Active' ? IP[r] + '(local)' : said(o, 'Active') ? IP[o] : '0.0.0.0'} ${c[r].vip}` }]), ...log.map(text => ({ text }))]); };
        fig.cli(one('R1') + '\n\n' + one('R2'));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
