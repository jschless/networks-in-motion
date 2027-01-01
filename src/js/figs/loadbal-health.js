/* What a health check sees, next to what users get */
{
  const H = LoadbalHealth, { S, GAP, END, FAULT, FIXED } = H, fig = Kit.mount('loadbal-health', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fail: 'app', check: 'tcp', algo: 'rr' }, SC = 1.5;
    const links = [['C', 'LB'], ...S.map(x => ['LB', x]), ...S.map(x => [x, 'DB'])].map(([a, b]) => ({ id: a + '-' + b, a, b })), Y = { S1: 0.2, S2: 0.5, S3: 0.8 };
    const topo = new Kit.Topology($('stage'), { nodes: { LB: { x: 0.34, y: 0.5, sw: 1, up: 1 } }, hosts: [{ id: 'C', x: 0.07, y: 0.5 }, ...S.map(id => ({ id, x: 0.68, y: Y[id] })), { id: 'DB', x: 0.94, y: 0.5 }], links, onNode: () => {}, onPacket: fig.choose });
    const load = at => {
      const m = H.run(s), T = END / SC, runs = [];
      m.reqs.forEach(r => { const ok = r.got === 'ok', l = runs[runs.length - 1], a = r.t - GAP / 2; if (l && l.ok === ok) l.b = a + GAP; else runs.push({ ok, a, b: a + GAP }); });
      const lanes = [...S.map(x => ({ label: x, segs: m.seg[x].map((g, i) => ({ a: g.a / SC, b: (m.seg[x][i + 1]?.a ?? END) / SC, kind: g.up ? 'done' : 'gap', text: g.up ? 'in the pool' : 'out' })) })),
        { label: 'Checks', segs: [], ticks: m.checks.filter(c => c.s === 'S1' && c.ok).map(c => c.done / SC) }, { label: 'Users', segs: runs.map(r => ({ a: Math.max(0, r.a) / SC, b: Math.min(END, r.b) / SC, kind: r.ok ? 'done' : 'gap', text: '' })) }];
      const draw = (q, playing) => {
        const t = q * SC, v = { links: {}, nodes: { LB: { tone: 'done', sel: true } }, moving: [] }, sick = m.sick(t), up = S.filter(x => m.state(x, t));
        links.forEach(l => (v.links[l.id] = {}));
        S.forEach(x => { const c = m.lastCheck(x, t), l = v.links['LB-' + x]; l.cost = up.includes(x) ? '' : 'out'; l.band = false; if (c && !up.includes(x)) l.cost = 'out'; });
        if (sick && s.fail === 'power') { v.links['LB-S1'].cut = v.links['S1-DB'].cut = true; } if (sick && s.fail === 'db') S.forEach(x => (v.links[x + '-DB'].cut = true));
        if (sick && s.fail === 'process') v.links['LB-S1'].cost = up.includes('S1') ? 'port closed' : 'out'; if (sick && s.fail === 'app') v.links['S1-DB'].cost = 'error 500', (v.links['S1-DB'].short = '500');
        if (q < T) {
          m.checks.forEach((c, i) => { const u = (t - c.t) / SC / 0.8; if (u < 0 || u >= 1) return; const dead = c.code === 'L4TOUT', word = s.check === 'tcp' ? 'SYN' : 'GET', ans = { L4OK: 'SYN-ACK', L7OK: '200', L4CON: 'RST', L7STS: '500' }[c.code];
            if (u < 0.5) v.moving.push({ kind: 'slip', key: `c${i}.0`, text: word, from: 'LB', to: c.s, p: 0.2 + u * 1.2 }); else if (!dead) v.moving.push({ kind: 'slip', key: `c${i}.1`, text: ans, from: c.s, to: 'LB', p: 0.2 + (u - 0.5) * 1.2 }); });
          m.reqs.forEach(r => { const u = (t - r.t) / SC / 0.8; if (u < 0 || u >= 1) return; const k = `r${r.n}.0`; if (!r.s) { if (u < 0.5) v.moving.push({ kind: 'dot', key: k, from: 'C', to: 'LB', p: 0.15 + u * 1.3 }); else v.moving.push({ kind: 'dot', lost: true, from: 'C', to: 'LB', p: 0.8 }); return; }
            if (u < 0.35) v.moving.push({ kind: 'dot', key: k, from: 'C', to: 'LB', p: 0.15 + (u / 0.35) * 0.65 }); else if (u < 0.75 || r.got === 'ok') v.moving.push({ kind: 'dot', key: k, from: 'LB', to: r.s, p: 0.2 + Math.min(1, (u - 0.35) / 0.4) * 0.6 }); else v.moving.push({ kind: 'dot', lost: true, from: 'LB', to: r.s, p: 0.8 }); });
        }
        topo.update(v); fig.say(m.note(t), playing);
        const seen = m.reqs.filter(r => r.t <= t), bad = seen.filter(r => r.got !== 'ok'), truth = x => (!sick || (s.fail !== 'db' && x !== 'S1') ? 'works' : { process: 'web server stopped', power: 'no power', app: 'application broken', db: 'no database' }[s.fail]);
        const found = x => { const c = m.lastCheck(x, t); return !c ? (s.check === 'none' ? 'no check' : 'not yet') : c.ok ? 'passed' : `failed, ${c.count}`; };
        fig.table(Kit.table(['Server', 'In truth', 'Last check', 'Pool'], S.map(x => ({ hot: truth(x) !== 'works' && up.includes(x), cells: [x, truth(x), found(x), up.includes(x) ? 'in' : 'out'] }))) + '<h4>What users got</h4>' + Kit.table(['', 'So far'], [{ cells: ['Requests', String(seen.length)] }, { hot: t > FAULT && bad.length > 0, cells: ['Failed', String(bad.length)] }, { cells: ['Sent to S1', String(seen.filter(r => r.s === 'S1').length)] }]));
        const code = x => { const c = m.lastCheck(x, t); return !c ? (s.check === 'none' ? ['no check', ''] : ['', '']) : [(s.check === 'none' ? '' : c.code), { L7OK: '200', L7STS: '500' }[c.code] || '']; }, stat = x => (s.check === 'none' ? 'no check' : up.includes(x) ? (m.lastCheck(x, t) && !m.lastCheck(x, t).ok ? `UP ${H.FALL - m.lastCheck(x, t).count}/3` : 'UP') : m.lastCheck(x, t)?.ok ? 'DOWN 1/2' : 'DOWN');
        fig.cli(Kit.cli('LB', 'echo "show stat" | socat stdio /run/haproxy/admin.sock', [{ text: '# pxname,svname,status,check_status,check_code' }, ...S.map(x => ({ text: ['farm', x.toLowerCase(), stat(x), ...(s.check === 'none' ? ['', ''] : code(x))].join(','), hot: !up.includes(x) })), { text: `farm,BACKEND,${up.length ? 'UP' : 'DOWN'},,` }]));
        if (!playing) {
          const items = [], make = {}, add = (key, at, text, sub, f) => { items.push({ key, at, text, sub }); make[key] = f; };
          m.checks.map((c, i) => ({ c, i })).filter(({ c }) => c.t <= t && c.s === 'S1').slice(-2).forEach(({ c, i }) => { const port = 42000 + i, seen = c.t + 0.4 <= t || q >= T;
            add(`c${i}.0`, c.t, 'Check', `LB to S1, ${c.t} s`, () => LoadbalPackets.talk('S1', 'ask', s.check, c.code, port)); if (seen && c.code !== 'L4TOUT') add(`c${i}.1`, c.t + 0.1, 'Check answer', `S1 to LB, ${c.ok ? 'pass' : 'fail'}`, () => LoadbalPackets.talk('S1', 'answer', s.check, c.code, port)); });
          const last = seen.filter(r => r.s === 'S1').slice(-1)[0]; if (last) { add(`r${last.n}.0`, last.t, 'Request', `LB to S1, user’s ${last.kind}`, () => LoadbalPackets.talk('S1', 'ask', last.kind, last.got, 50000 + last.n)); if (last.got !== 'hangs') add(`r${last.n}.1`, last.t + 0.1, 'Answer', `S1 to LB, ${last.got === 'ok' ? 'good' : last.got}`, () => LoadbalPackets.talk('S1', 'answer', last.kind, last.got, 50000 + last.n)); }
          m.reqs.concat().filter(r => r.s && r !== last && Math.abs(t - r.t) < SC * 0.8 && r.t <= t).forEach(r => add(`r${r.n}.0`, r.t, 'Request', `LB to ${r.s}, user’s ${r.kind}`, () => LoadbalPackets.talk(r.s, 'ask', r.kind, r.got, 50000 + r.n)));
          m.checks.forEach((c, i) => { if (c.s !== 'S1' && c.t <= t && t - c.t < SC * 0.8) { const port = 42000 + i; add(`c${i}.0`, c.t - 0.01, 'Check', `LB to ${c.s}, ${c.t} s`, () => LoadbalPackets.talk(c.s, 'ask', s.check, c.code, port)); if (c.t + 0.6 <= t) add(`c${i}.1`, c.t, 'Check answer', `${c.s} to LB, ${c.ok ? 'pass' : 'fail'}`, () => LoadbalPackets.talk(c.s, 'answer', s.check, c.code, port)); } });
          items.sort((a, b) => b.at - a.at); fig.packets(items, k => make[k](), JSON.stringify([s.fail, s.check, s.algo]), items.find(x => x.key[0] === 'r' && x.text === 'Answer' && last?.got !== 'ok')?.key);
        }
      };
      const axis = []; for (let x = 0; x <= END; x += 3) axis.push({ t: x / SC, text: x ? x + ' s' : '0' });
      player.load({ duration: T, stops: [...m.notes.map(n => n.t / SC), T], lanes, axis, draw }, at / SC);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(11.95);
  }
}
