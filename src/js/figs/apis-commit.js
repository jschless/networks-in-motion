/* A NETCONF session as a ladder, with the draft, the running configuration, the lock and the connection below it. */
{
  const { commit, PORTS } = Apis, fig = Kit.mount('apis-commit', { read: true });
  if (fig) {
    const { $, player } = fig, s = { target: 'cand', lock: 'on', commit: 'conf', fault: 'uplink', view: 'open' }, ST = 1.4, ladder = new Kit.Ladder($('stage'), ['M', 'R1', 'Bob'], fig.choose, { M: 'host', Bob: 'host' });
    const SHORT = { 'commit, confirmed': 'confirmed', 'discard-changes': 'discard', 'unlock, close': 'unlock', 'close-session': 'close', 'lock candidate': 'lock', 'lock running': 'lock', 'edit-config': 'edit', 'lock-denied': 'denied', 'rpc-error': 'error' };
    const load = at => {
      const m = commit(s), n = m.ev.length, T = n * ST + 0.6, C = s.target === 'cand';
      /* The state after an event counts from the moment its arrow has arrived. */
      const runs = f => { const out = []; m.ev.forEach((e, i) => { const x = f(e.st), a = i ? (i + 0.6) * ST : 0, l = out[out.length - 1]; if (l && l.text === x[1]) return; if (l) l.b = a; out.push({ a, b: T, kind: x[0], text: x[1] }); }); return out.filter(o => o.kind); };
      const diff = (a, b) => Object.keys(a).some(k => a[k] !== b[k]);
      const lanes = [{ label: 'Lock', segs: runs(x => (x.lock ? [x.lock === 'M' ? 'done' : 'wait', x.lock] : [null, ''])) }, ...(C ? [{ label: 'Draft', segs: runs(x => (diff(x.cand, x.run) ? ['wait', 'has edits'] : ['done', 'same as running'])) }] : []),
        { label: 'Run', segs: runs(x => (x.trial ? ['loop', x.reach ? 'on trial' : 'on trial, uplink off'] : !x.reach ? ['gap', 'uplink off'] : PORTS.some(p => x.run[p] === 'off') ? ['work', 'new'] : ['done', 'old'])) }, { label: 'M to R1', segs: runs(x => (x.reach ? ['done', 'path works'] : ['gap', 'cut off'])) }];
      const draw = (p, playing) => {
        const po = Math.min(n - 0.001, p / ST), i = Math.floor(po), arrived = po - i >= 0.6 || !i || p >= T - 0.01, e = m.ev[i], st = arrived ? e.st : m.ev[i - 1].st, was = e.end ? e.was : i ? m.ev[i - 1].st : e.st, hot = (a, b) => arrived && a !== b;
        const list = m.ev.map((x, k) => ({ x, key: String(k) })).filter((o, k) => o.x.pkt && k <= po).reverse().map(o => ({ key: o.key, text: o.x.label, sub: `${o.x.from} to ${o.x.to}${o.x.drop ? ', lost' : ''}` }));
        let key; if (!playing) key = fig.packets(list, k => ApisPackets.commitPacket(m, +k, s.view), JSON.stringify(s));
        const say = m.ev.map(x => (x.wait ? { state: { R1: `${x.wait} s later` } } : { from: x.from || undefined, to: x.to, label: x.label, short: SHORT[x.label], drop: x.drop, state: x.end || x.from ? {} : { [/script/.test(x.note) ? 'M' : 'R1']: /script/.test(x.note) ? 'gone' : '' } }));
        ladder.update(say, po, key); fig.say(e.note, playing);
        const names = [...new Set([...PORTS, ...Object.keys(st.cand)])], sh = x => x.replace('GigabitEthernet', 'Gi');
        fig.table(Kit.table(C ? ['Port', 'Running', 'Candidate'] : ['Port', 'Running'], [...names.map(k => ({ hot: hot(st.run[k], was.run[k]) || (C && hot(st.cand[k], was.cand[k])), cells: [`${sh(k)}${k === PORTS[0] ? ', uplink' : ''}`, st.run[k] || 'no entry', ...(C ? [k in st.run || st.cand[k] !== 'off' ? st.cand[k] : 'off, no type'] : [])] })), { hot: hot(st.lock, was.lock), cells: ['Lock', st.lock ? (st.lock === 'M' ? 'M, session 21' : 'Bob, session 22') : 'nobody', ...(C ? [''] : [])] }]));
        const line = (k, ip) => ({ hot: hot(st.run[k], was.run[k]), text: `${k.padEnd(23)}${ip.padEnd(16)}YES ${st.run[k] === 'on' ? 'NVRAM  up                    up' : 'manual administratively down down'}` });
        const sess = [st.M === 'open' ? '21' : st.M === 'frozen' ? '21' : '', st.Bob === 'open' ? '22' : ''].filter(Boolean);
        fig.cli((st.reach ? '' : 'On R1’s console:\n') + Kit.cli('R1', 'show ip interface brief', [{ text: 'Interface              IP-Address      OK? Method Status                Protocol' }, line(PORTS[0], '10.0.12.1'), line(PORTS[1], 'unassigned'), line(PORTS[2], 'unassigned')]) + '\n\n'
          + Kit.cli('R1', 'show netconf-yang sessions', [{ text: 'R: Global-lock on running datastore' }, { text: 'C: Global-lock on candidate datastore' }, { text: `Number of sessions : ${sess.length}` }, ...(sess.length ? [{ text: 'session-id  transport    username   source-host   global-lock' }] : []), ...sess.map(x => ({ text: `${x}          netconf-ssh  ${x === '21' ? 'ops   ' : 'bob   '}     ${x === '21' ? '10.0.9.10' : '10.0.9.50'}     ${st.lock === (x === '21' ? 'M' : 'Bob') ? (C ? 'C' : 'R') : 'None'}` }))]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'open' ? (n - 1) * ST - 0.05 : Math.min(at, T));
      $('set').querySelectorAll('[name=apis-commit-commit]').forEach(x => (x.disabled = !C));
    };
    fig.set((k, v) => { s[k] = v; if (k === 'view') return load(player.t); load(0); player.play(); });
    load('open');
  }
}
