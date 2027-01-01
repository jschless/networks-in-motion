/* A method list, walked one method at a time */
{
  const { evaluate, WORDS } = Aaa, P = AaaPackets, fig = Kit.mount('aaa-list', { read: true });
  if (fig) {
    const { $, player } = fig, s = { who: 'ana', servers: 'down', list: 'tacloc', author: 'tacloc', line: 'vty' }, up = { T1: 'down', T2: 'down' };
    const SET = { up: ['up', 'up'], one: ['down', 'up'], down: ['down', 'down'], key: ['key', 'key'] };
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.45, y: 0.5 } }, hosts: [{ id: 'A', x: 0.09, y: 0.26 }, { id: 'C', x: 0.09, y: 0.74 }, { id: 'T1', x: 0.9, y: 0.26 }, { id: 'T2', x: 0.9, y: 0.74 }],
      links: [['A', 'R1'], ['C', 'R1'], ['R1', 'T1'], ['R1', 'T2']].map(([a, b]) => ({ id: a + '-' + b, a, b })), linkVerb: 'Change', onNode: () => {}, onPacket: fig.choose,
      onLink: id => { const h = id.slice(3); if (h in up) { up[h] = up[h] === 'down' ? 'up' : 'down'; const p = Object.keys(SET).find(k => SET[k][0] === up.T1 && SET[k][1] === up.T2); $('set').querySelectorAll('[name="aaa-list-servers"]').forEach(e => (e.checked = e.value === p)); } else check('line', id[0] === 'A' ? 'vty' : s.line === 'vty' ? 'con' : s.line); again(); } });
    const check = (k, v) => { const e = $('set').querySelector(`input[name="aaa-list-${k}"][value="${v}"]`); if (e) e.checked = true; s[k] = v; };
    const WORD = { start: 'START', getpass: 'GETPASS', continue: 'CONTINUE', pass: 'PASS', fail: 'FAIL', error: 'unreadable', ask: 'Shell?', yes: 'PASS_ADD', no: 'FAIL', syn: 'SYN' }, SHORT = { continue: 'CONT', getpass: 'ASK', error: '???', yes: 'PASS' };
    const FULL = { start: 'Authentication START', getpass: 'Authentication REPLY: GETPASS', continue: 'Authentication CONTINUE', pass: 'Authentication REPLY: PASS', fail: 'Authentication REPLY: FAIL', error: 'REPLY: ERROR', ask: 'Authorization REQUEST: shell', yes: 'Authorization RESPONSE: PASS_ADD', no: 'Authorization RESPONSE: FAIL', syn: 'TCP SYN' };
    const load = at => {
      const o = { who: s.who, list: s.list, author: s.author, line: s.line, servers: { ...up } }, m = evaluate(o), SC = m.end > 14 ? 2 : 1, T = m.end / SC, scope = JSON.stringify(o), from = m.con ? 'C' : 'A';
      const bar = { yes: ['work', 'yes'], no: ['work', 'no'], unknown: ['wait', 'not here'], 'no answer': ['gap', 'no answer'], unreadable: ['gap', 'unreadable'] };
      const lanes = ['T1', 'T2', 'Local'].map(id => ({ label: id, segs: m.steps.filter(x => x.id === id && x.a !== undefined).map(x => ({ a: x.a / SC, b: x.b / SC, kind: bar[x.res][0], text: bar[x.res][1] })) }));
      lanes.push({ label: 'Login', segs: [{ a: 0, b: m.done / SC, kind: 'wait', text: 'waiting' }, { a: m.done / SC, b: T, kind: m.ok ? 'done' : 'gap', text: m.ok ? 'in' : 'refused' }] });
      const draw = (q, playing) => {
        const t = q * SC, now = m.at(t), over = t >= m.done - 1e-6, v = { links: {}, nodes: {}, moving: [] };
        v.links['A-R1'] = { cost: 'SSH', band: over && m.ok && !m.con, block: over && !m.ok && !m.con ? ['R1'] : [] }; v.links['C-R1'] = { cost: 'console', band: over && m.ok && m.con, block: over && !m.ok && m.con ? ['R1'] : [] };
        for (const h of ['T1', 'T2']) v.links['R1-' + h] = up[h] === 'down' ? { cut: true } : { cost: up[h] === 'key' ? 'wrong key' : 'answers', short: up[h] === 'key' ? 'bad key' : 'up' };
        const busy = now && t < now.b;
        v.nodes.R1 = { sel: busy && now.id === 'Local', badge: over ? (m.ok ? `level ${m.level}` : 'refused') : !now ? 'login' : busy ? (now.id === 'Local' ? 'own users' : `asking ${now.id}`) : `${now.id}: ${now.res}`, tone: over && m.ok ? 'done' : busy ? 'told' : '' };
        if (t < 1) v.moving.push({ kind: 'slip', from, to: 'R1', p: 0.2 + t * 0.6, text: s.who });
        m.wire.forEach((w, i) => { const u = (t - w.a) / (w.b - w.a); if (u < 0 || u >= 1 || q >= T) return; const [a, b] = w.dir === 'out' ? ['R1', w.server] : [w.server, 'R1'];
          v.moving.push(w.lost && u > 0.6 ? { lost: true, from: a, to: b, p: 0.62 } : { kind: 'slip', key: String(i), from: a, to: b, p: 0.22 + u * (w.lost ? 0.5 : 0.56), text: WORD[w.kind], short: SHORT[w.kind] || WORD[w.kind] }); });
        topo.update(v); fig.say(m.note(t), playing);

        const rows = p => m.steps.filter(x => x.phase === p).map(x => ({ hot: !!x.decided && t >= x.b - 1e-6, cells: [x.id === 'Local' ? 'R1’s own users' : x.id, x.a === undefined ? (t >= m.steps.find(y => y.phase === p && y.decided).b - 1e-6 ? 'not asked' : '') : t < x.a - 1e-6 ? '' : t < x.b - 1e-6 ? 'asking' : (x.res === 'unknown' ? 'no such user' : x.res) + (x.decided ? ', decided' : '')] }));
        const ran = m.steps.some(x => x.phase === 'may' && x.a <= t + 1e-6), passed = m.steps.find(x => x.phase === 'who' && x.decided)?.res === 'yes';
        const none = !passed ? 'Never reached: the login failed first.' : m.con ? 'Not done on the console by default.' : 'Not configured.';
        fig.table(Kit.table(['Who are you?', 'Answer'], rows('who')) + '<h4 style="margin-top:14px">May you open a shell?</h4>' + (ran ? Kit.table(['Method', 'Answer'], rows('may')) : `<p class="none">${over ? none : 'Asked after the login succeeds.'}</p>`)
          + (over ? `<p style="margin-top:12px"><b>${m.still.length ? `Can log in here now: ${m.still.join(', ')}.` : 'Locked out: nobody can log in here.'}</b></p>` : ''));
        const cur = over ? '' : now?.phase, own = s.line === 'own';
        fig.cli(Kit.cli('R1', 'show running-config | include aaa|line|login', [{ text: 'aaa new-model' }, { hot: !own && cur === 'who', text: `aaa authentication login default ${WORDS[s.list]}` }, ...(own ? [{ hot: cur === 'who', text: 'aaa authentication login CONSOLE local' }] : []), ...(s.author === 'off' ? [] : [{ hot: cur === 'may', text: `aaa authorization exec default ${WORDS[s.author]}` }]), { text: 'line con 0' }, ...(own ? [{ text: ' login authentication CONSOLE' }] : []), { text: 'line vty 0 4' }])
          + `\n\n<b>What ${s.who} sees</b>\n` + (over ? (m.ok ? (m.level === 15 ? 'R1#' : 'R1&gt;') : passed ? '% Authorization failed.' : '% Authentication failed') : t < 1 ? 'Password:' : `(waiting, ${Math.floor(t - 1)} s)`));
        if (!playing) fig.packets(m.wire.map((w, i) => ({ w, i })).filter(x => x.w.a <= t + 1e-6).map(({ w, i }) => ({ key: String(i), text: FULL[w.kind], sub: `${w.dir === 'out' ? `R1 to ${w.server}` : `${w.server} to R1`}${w.lost ? ', lost' : ''}` })).reverse(), k => P.make(m.wire, +k, true), scope);
      };
      const step = T > 9 ? 2 : 1, axis = []; for (let x = 0; x <= T; x += step) axis.push({ t: x, text: x ? `${x * SC} s` : '0' });
      player.load({ duration: T, stops: [...new Set([...m.notes.map(n => n.t / SC), T])].sort((a, b) => a - b), lanes, axis, draw }, at === 'end' ? T : at);
    };
    const again = () => { load(0); player.play(); };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; if (k === 'servers') [up.T1, up.T2] = SET[v]; again(); });
    load('end');
  }
}
