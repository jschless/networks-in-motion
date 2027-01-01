/* One device joins a port, as a ladder. The header shows the port itself. */
{
  const { join, VLAN, PORT } = Dot1x, fig = Kit.mount('dot1x-join', { read: true });
  if (fig) {
    const { $, player } = fig, s = { dev: 'tls', fault: 'none' }, ST = 1.5, ladder = new Kit.Ladder($('stage'), ['PC', 'SW1', 'AS'], fig.choose, ['PC', 'Printer', 'SW1', 'AS']);
    /* The cable between the device and SW1: a solid bar while the port blocks, the yellow band while it is open. */
    let open = false; const plain = ladder.update;
    ladder.update = (...a) => { plain.apply(ladder, a); if (!ladder.w) return; const w = ladder.w, side = Math.max(48, w * 0.1), x0 = side + (ladder.ids[0] === 'PC' ? 19 : 39), x1 = w / 2 - 22;
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.innerHTML = (open ? `<line x1="${x0}" x2="${x1}" y1="24" y2="24" style="stroke:var(--path);stroke-width:18"/>` : '') + `<line class="link" x1="${x0}" x2="${x1}" y1="24" y2="24"/>` + (open ? '' : `<g class="bars"><line x1="${x1 - 14}" x2="${x1 - 14}" y1="12" y2="36"/></g>`);
      ladder.svg.insertBefore(g, ladder.svg.firstChild); };
    const load = at => {
      const m = join(s), n = m.ev.length, T = n * ST + 0.9, view = [...m.ev, {}]; ladder.ids = m.ids;
      const segs = (get, kind) => { const out = []; m.ev.forEach((e, i) => { const a = i ? (i + 0.6) * ST : 0, text = get(e.s), l = out[out.length - 1]; if (l && l.text === text) return; if (l) l.b = a; out.push({ a, b: T, kind: kind(text), text }); }); return out; };
      const lanes = [{ label: 'Port', segs: segs(x => (x.vlan ? `VLAN ${x.vlan}` : 'blocked'), x => (x === 'blocked' ? 'wait' : 'done')) }, { label: 'Method', segs: segs(x => x.method, x => (/failed/.test(x) ? 'gap' : /none/.test(x) ? 'wait' : 'done')) }, { label: 'AS', segs: segs(x => x.as, x => (/no answer|dead/.test(x) ? 'gap' : x === 'answers' ? 'done' : 'wait')).filter(x => x.text !== 'not asked yet') }];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], c = pos - i >= 0.6 || p >= T || !i ? e : m.ev[i - 1], was = i ? m.ev[i - 1].s : c.s, hot = k => c === e && c.s[k] !== was[k];
        open = c.s.port === 'open';
        const list = m.ev.map((x, k) => ({ key: String(k), x })).filter((o, k) => o.x.pkt && k <= pos).map(o => ({ key: o.key, text: o.x.label, sub: `${o.x.from} to ${o.x.to}${o.x.drop ? ', no answer' : ''}` })).reverse();
        let key; if (!playing) key = fig.packets(list, k => Dot1xPackets.join(m, +k), JSON.stringify(s), list[0]?.key);
        ladder.update(view, pos, key); fig.say(e.note, playing);
        const x = c.s, time = c.t < 1 ? 'Less than a second' : `About ${Math.round(c.t)} seconds`;
        fig.table(Kit.table([`SW1, port ${PORT}`, 'Now'], [{ hot: hot('port'), cells: ['Port', x.port] }, { hot: hot('vlan'), cells: ['VLAN', x.vlan ? `${x.vlan}, ${{ 10: 'office', 30: 'printers', 40: 'critical' }[x.vlan]}` : 'none'] }, { hot: hot('method'), cells: ['Method', x.method] }, { hot: hot('who'), cells: ['Name', x.who] }, { hot: hot('as'), cells: ['Server AS', x.as] }]) + `<p class="none">${time} after link up.</p>`);
        const st = x.port === 'open' ? 'Authorized' : 'Unauthorized', dead = x.as === 'dead', mabOn = /MAB/.test(x.method), seen = x.who !== 'unknown' || !/none/.test(x.method) && s.dev !== 'mab';
        const state = k => { const on = k === 'dot1x' ? s.dev !== 'mab' : mabOn; if (k === 'mab' && !on) return 'Not run'; if (k === 'dot1x' && s.dev === 'mab') return mabOn || x.method === 'critical' ? 'Stopped' : 'Running'; return x.method === 'critical' || dead ? 'Authc Failed' : x.port === 'open' ? 'Authc Success' : /failed/.test(x.method) ? 'Authc Failed' : 'Running'; };
        const L = (k, v, h) => ({ hot: h, text: `${k.padStart(21)}:  ${v}` });
        const ses = Kit.cli('SW1', 'show authentication sessions interface Gi1/0/5 details', c.t === 0 && !i ? [{ text: 'No sessions match supplied criteria.' }] : [L('Interface', 'GigabitEthernet1/0/5'), L('MAC Address', seen ? '0200.0000.000a' : 'Unknown', hot('who') && s.dev === 'mab'), L('User-Name', x.who === 'unknown' ? 'Unknown' : x.who, hot('who')), L('Status', st, hot('port')), L('Domain', x.port === 'open' ? 'DATA' : 'UNKNOWN'), L('Oper host mode', 'multi-domain'), L('Oper control dir', 'both'), ...(x.vlan ? [{ text: '' }, { text: 'Server Policies:'.replace('Server', x.vlan === VLAN.critical ? 'Local' : 'Server') }, L('Vlan Group', `Vlan: ${x.vlan}`, hot('vlan'))] : []), { text: '' }, { text: 'Method status list:' }, { text: '       Method           State' }, { hot: hot('method') && s.dev !== 'mab', text: `        dot1x           ${state('dot1x')}` }, { hot: hot('method') && s.dev === 'mab', text: `          mab           ${state('mab')}` }]);
        const drops = m.ev.filter((q, k) => q.drop && k <= pos).length;
        const aaa = Kit.cli('SW1', 'show aaa servers | include host|State', [{ text: 'RADIUS: id 1, priority 1, host 10.0.99.20, auth-port 1812, acct-port 1813' }, { hot: dead, text: `     State: current ${dead ? 'DEAD' : 'UP'}` }]);
        const why = s.fault === 'secret' && drops ? `Dropped ${drops} request${drops > 1 ? 's' : ''} from 10.0.99.2: Message-Authenticator is wrong. Check the shared secret.` : s.fault === 'reject' && x.as === 'answers' && m.ev.some((q, k) => k <= pos && q.pkt?.rad === 3) ? { tls: 'host/pc7.example.com: account disabled. Rejected.', peap: 'alice: wrong password. Rejected.', mab: '02000000000a: unknown MAC address. Rejected.' }[s.dev] : s.fault === 'cert' && s.dev !== 'mab' && m.ev.some((q, k) => k <= pos && q.pkt?.rad && q.pkt.eap?.blob === 'alert') ? `${m.name}: the client sent TLS alert “unknown CA”. Rejected.` : null;
        fig.cli([ses, aaa, s.fault === 'dead' ? '' : `<b>Log of AS</b>\n${why ? `<mark>${why}</mark>` : 'nothing unusual'}`].filter(Boolean).join('\n\n'));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
