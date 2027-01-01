/* One login and two commands, as the messages between a person, a device and an AAA server */
{
  const { login, KEY, OLD } = Aaa, P = AaaPackets, fig = Kit.mount('aaa-login', { read: true });
  if (fig) {
    const { $, player } = fig, s = { proto: 'tac', fault: 'deny', view: 'clear' }, ST = 1.4, ladder = new Kit.Ladder($('stage'), ['Ana', 'R1', 'T1'], fig.choose, ['Ana', 'T1']);
    const load = at => {
      const m = login(s), n = m.ev.length, T = n * ST + 0.9, msgs = m.ev.filter(e => e.msg).map(e => e.msg), nth = k => msgs.indexOf(m.ev[k].msg);
      /* One bar per run of messages in the same stage or on the same connection. */
      const dead = e => e.drop || (m.R && s.fault === 'key');
      const runs = (is, kind, text) => { const out = []; m.ev.forEach((e, i) => { const id = is(e); if (!id) return; const l = out[out.length - 1]; if (l && l.id === id) l.b = (i + 1) * ST; else out.push({ id, a: i * ST, b: (i + 1) * ST, kind: dead(e) ? 'gap' : kind, text: dead(e) ? 'no answer' : text(e) }); }); return out; };
      const stage = x => runs(e => (e.stage === x || (e.stage === 'both' && x !== 'acct')) && e.msg.sess, 'work', e => (e.stage === 'both' ? 'in the Accept' : ''));
      const lanes = [{ label: 'Authen', segs: stage('authen') }, { label: 'Author', segs: stage('author') }, { label: 'Acct', segs: stage('acct') }];
      if (!m.R) lanes.push({ label: 'TCP', segs: runs(e => e.msg?.conn, 'done', e => (m.one ? 'one connection for everything' : `${e.msg.conn}`)).map((x, i, a) => (m.one && s.fault !== 'down' ? { ...x, b: T } : x)) });
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], full = pos - i >= 0.6 || p >= T, seen = full ? e.seen : m.ev[i - 1]?.seen || e.seen, was = m.ev[i - 1]?.seen || {};
        const list = m.ev.map((x, k) => ({ x, k })).filter(o => o.x.msg && o.k <= pos).map(o => ({ key: String(o.k), text: o.x.label, sub: `${o.x.from} to ${o.x.to}${o.x.drop ? ', lost' : m.R ? '' : `, session ${o.x.msg.sess}`}` })).reverse();
        const make = k => P.make(msgs, nth(+k), s.view === 'clear');
        const key = playing ? list[0]?.key : fig.packets(list, make, s.proto + s.fault + s.view);
        ladder.update(m.ev, pos, playing ? undefined : key); fig.say(e.note, playing);
        const row = (k, q) => ({ hot: full && seen[k] !== was[k] && i > 0, cells: [q, seen[k]] }), x = key && m.ev[+key].msg;
        let wire = '';
        if (x && !m.R && x.kind !== 'syn') {
          const b = P.plain(x).slice(0, 8), k = P.pad(x, b.length), bad = x.other && P.misread(x);
          wire = '<h4 style="margin-top:14px">The start of this body</h4>' + Kit.table(['', 'Bytes'], [{ cells: ['Body', P.hexs(b)] }, { cells: ['MD5 pad', P.hexs(k)] }, { cells: ['Sent: body XOR pad', P.hexs(P.xor(b, k))] }, ...(bad ? [{ hot: true, cells: ['Read with the other key', P.hexs(bad.bytes.slice(0, 8))] }] : [])])
            + (bad?.sum ? `<p class="none">The lengths in what T1 reads add up to ${bad.sum}. The header says ${bad.length}.</p>` : '');
        }
        fig.table(Kit.table(['Question', 'Answer from T1'], [row('who', 'Who are you?'), row('shell', 'May you open a shell?'), row('show', 'May you run show run?'), row('conf', 'May you run conf t?'), row('log', 'What did you do?')]) + wire);

        const past = m.ev.slice(0, full ? i + 1 : i), got = past.filter(o => o.msg), num = f => got.filter(f).length, screen = [];
        for (const o of past) {
          if (o.label === 'Access denied') screen.push('ana@10.0.99.1: Permission denied, please try again.');
          if (o.label.startsWith('SSH')) screen.push('$ ssh ana@10.0.99.1', 'Password:');
          if (o.seen.shell.startsWith('yes') && !screen.includes('')) screen.push('');
          if (o.from === 'Ana' && !o.label.startsWith('SSH')) screen.push('R1#' + o.label);
          if (o.label === 'Command authorization failed') screen.push('Command authorization failed.');
          if (m.R ? o.label === 'show running-config' : o.label === 'Stop record: show run') screen.push('Building configuration...');
          if (m.R ? o.label === 'configure terminal' : o.label === 'Stop record: conf t') screen.push('R1(config)#');
        }
        let out;
        if (m.R) { const req = num(o => o.msg.kind === 'req'), a = k => num(o => o.msg.kind === k), lost = s.fault === 'key' || s.fault === 'down', over = lost && past.some(o => o.label === 'Access denied');
          out = ['show aaa servers', [`RADIUS: id 1, priority 1, host 10.0.99.10, auth-port 1812, acct-port 1813`, `     Authen: request ${Math.min(1, req)}, timeouts ${over ? 4 : Math.max(0, req - 1)}, failover 0, retransmission ${Math.max(0, req - 1)}`, `             Response: accept ${a('accept')}, reject ${a('reject')}, challenge 0`, `     Account: request ${a('racct')}, timeouts 0, failover 0, retransmission 0`].map((text, k) => ({ text, hot: k === 1 && lost && req > 1 }))]; }
        else { const conns = new Set(got.filter(o => !o.drop).map(o => o.msg.conn)).size, closing = ['pass', 'fail', 'error', 'yes', 'no', 'ok'], closed = m.one && s.fault !== 'key' ? 0 : num(o => closing.includes(o.msg.kind)), failed = s.fault === 'down' && past.some(o => o.label === 'Access denied') ? 1 : 0;
          out = ['show tacacs', ['Tacacs+ Server -  public  :', '               Server name: T1', '            Server address: 10.0.99.10', '               Server port: 49', `              Socket opens: ${conns}`, `             Socket closes: ${closed}`, `   Failed Connect Attempts: ${failed}`, `        Total Packets Sent: ${num(o => o.from === 'R1' && !o.drop)}`, `        Total Packets Recv: ${num(o => o.from === 'T1')}`].map((text, k) => ({ text, hot: k === 6 && failed > 0 }))]; }
        fig.cli('<b>What Ana sees</b>\n' + screen.map(Kit.esc).join('\n') + '\n\n' + Kit.cli('R1', ...out));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; if (k === 'view') { const t = player.t; load(t); return; } load(0); player.play(); });
    load('end');
  }
}
