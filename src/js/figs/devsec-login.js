/* One login, gate by gate */
{
  const D = Devsec, fig = Kit.mount('devsec-login', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 1.5, s = { from: 'mgmt', app: 'ssh', acl: 'in', input: 'ssh', copp: 'off', key: 'known' }, ladders = {}, fp = k => DevsecKeys.host[k].fp;
    const GATE = { copp: ['Policy', 'Control-plane policy'], port: ['Port', 'Transport input'], acl: ['ACL', 'VTY access list'], key: ['Key', 'Host key, checked by the client'], login: ['Login', 'Name and password'] };
    /* One ladder per client name, because the names head the columns. */
    const ladder = who => { for (const k in ladders) ladders[k].host.hidden = k !== who; if (!ladders[who]) { const d = document.createElement('div'); $('stage').append(d); ladders[who] = new Kit.Ladder(d, [who, 'R1'], fig.choose, [who]); } return ladders[who]; };
    function screen(m, out) {
      const c = m.c, ssh = m.o.app === 'ssh', cmd = ssh ? `ssh ana@${c.to}` : `telnet ${c.to}`, port = ssh ? 22 : 23, open = [{ text: `Trying ${c.to}...` }, { text: `Connected to ${c.to}.` }, { text: "Escape character is '^]'." }];
      const fail = why => (ssh ? [{ hot: true, text: `ssh: connect to host ${c.to} port ${port}: ${why}` }] : [{ text: `Trying ${c.to}...` }, { hot: true, text: `telnet: Unable to connect to remote host: ${why}` }]), at = '@'.repeat(59);
      const L = { wait: ssh ? [{ text: '' }] : [open[0]], timeout: fail('Connection timed out'), refused: fail('Connection refused'), open, telnet: [...open, { text: '' }, { text: '' }, { text: 'User Access Verification' }, { text: '' }, { text: 'Username: ana' }, { hot: true, text: 'Password: ' }],
        ask: [{ text: `The authenticity of host '${c.to} (${c.to})' can't be established.` }, { hot: true, text: `RSA key fingerprint is ${fp('old')}.` }, { text: 'This key is not known by any other names.' }, { text: 'Are you sure you want to continue connecting (yes/no/[fingerprint])?' }],
        changed: [at, '@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @', at, 'IT IS POSSIBLE THAT SOMEONE IS DOING SOMETHING NASTY!', 'Someone could be eavesdropping on you right now (man-in-the-middle attack)!', 'It is also possible that a host key has just been changed.', 'The fingerprint for the RSA key sent by the remote host is', fp('new') + '.', 'Host key verification failed.'].map((text, i) => ({ text, hot: i === 1 || i === 7 })),
        prompt: [...(m.o.key === 'first' ? [{ text: `Warning: Permanently added '${c.to}' (RSA) to the list of known hosts.` }] : []), { hot: true, text: `(ana@${c.to}) Password:` }] }[out];
      return Kit.cli(m.c.name, cmd, L).replace('#</b>', '$</b>');
    }
    function router(m, done) {
      const o = m.o, bad = done && m.gate, acl = o.acl === 'none' ? [] : [{ hot: bad === 'acl' && m.outcome === 'refused' && m.c.vrf !== 'default', text: ` access-class MGMT-SRC in${o.acl === 'vrf' ? ' vrf-also' : ''}` }];
      const line = Kit.cli('R1', 'show running-config | section line vty', [{ text: 'line vty 0 15' }, ...acl, { text: ' exec-timeout 10 0' }, { text: ' login local' }, { hot: bad === 'port', text: ` transport input ${o.input === 'ssh' ? 'ssh' : 'telnet ssh'}` }]);
      const list = o.acl === 'none' ? '' : '\n\n' + Kit.cli('R1', 'show running-config | section ip access-list standard', [{ text: 'ip access-list standard MGMT-SRC' }, { text: ' 10 permit 10.0.9.0 0.0.0.255' }, { text: ' 20 permit 10.0.250.0 0.0.0.255' }, { hot: bad === 'acl' && m.outcome === 'refused' && o.from === 'user', text: ' 30 deny   any log' }]);
      const pol = o.copp === 'off' ? '' : '\n\n' + Kit.cli('R1', 'show running-config | section ip access-list extended', [{ text: 'ip access-list extended MGMT-OTHERS' }, { text: ' 10 deny   tcp 10.0.9.0 0.0.0.255 any range 22 telnet' }, { text: ' 20 deny   tcp 10.0.250.0 0.0.0.255 any range 22 telnet' }, { hot: bad === 'copp', text: ' 30 permit tcp any any range 22 telnet' }]) + '\n\n' + Kit.cli('R1', 'show running-config | section policy-map', [{ text: 'policy-map COPP' }, { text: ' class MGMT-OTHERS' }, { hot: bad === 'copp', text: '  drop' }]);
      return line + list + pol;
    }
    const load = at => {
      const m = D.login(s), n = m.ev.length, T = n * ST + 0.9, who = m.c.name, view = ladder(who);
      const span = g => { const i = m.ev.map((e, k) => (e.gate === g ? k : -1)).filter(k => k >= 0), r = m.gates[g]; if (!r || (!i.length && r.i >= n)) return []; if (!i.length) return [{ a: Math.max(0.05, r.i - 0.35) * ST, b: r.i * ST, kind: 'done', text: r.res }]; const end = i[i.length - 1] === n - 1, bad = end && m.outcome !== 'prompt' && m.outcome !== 'telnet'; return [{ a: i[0] * ST, b: end ? T : (i[i.length - 1] + 1) * ST, kind: bad ? 'gap' : 'done', text: r.res }]; };
      /* A gate that let the packet through without a message of its own is marked where the answer came. */
      const lanes = D.GATES.map(g => ({ label: GATE[g][0], segs: span(g) }));
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], late = pos - i >= 0.6 || p >= T, end = i === n - 1 && late;
        const list = m.ev.map((x, k) => ({ x, k })).filter(y => y.x.pkt && y.k <= pos).map(y => ({ key: String(y.k), text: y.x.label, sub: `${y.x.from} to ${y.x.to}${y.x.drop ? ', dropped' : ''}` })).reverse();
        let key; if (!playing) key = fig.packets(list, k => DevsecPackets.login(m, +k), JSON.stringify(s), list[0]?.key);
        view.update(m.ev, pos, key); fig.say(e.note, playing);
        fig.table(Kit.table(['Gate', 'Setting or test', 'Result'], D.GATES.map(g => { const r = m.gates[g], past = r && (r.i < i || (r.i === i && late)) ; return { hot: !!past && g === e.gate, cells: [GATE[g][1], past ? r.why : '', past ? r.res : !r && end ? 'never reached' : ''] }; })));
        fig.cli(screen(m, late ? e.out : m.ev[Math.max(0, i - 1)].out) + '\n\n' + router(m, end));
      };
      player.load({ duration: T, stops: m.ev.map((x, k) => k * ST).concat(T), lanes, axis: m.ev.map((x, k) => ({ t: k * ST, text: x.t || String(k + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
