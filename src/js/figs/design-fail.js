/* A campus block in three designs: fail a part, see who is cut off, for how long, and which mechanism ends it */
{
  const M = Design, { CLOSETS, DIST, USERS, VLAN, V } = M, fig = Kit.mount('design-fail', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, ST = 3.6, s = { design: 'l2', fail: 'D1', how: 'dark', set: 'default', old: [], neu: 'D1', look: 'D1', closet: 'A1' };
    const P = (x, y, up) => ({ x, y, sw: 1, up }), topo = new Kit.Topology($('stage'), { nodes: { DC: P(0.5, 0.09), C1: P(0.4, 0.32, 1), C2: P(0.6, 0.32, 1), D1: P(0.2, 0.58, 1), D2: P(0.8, 0.58, 1), A1: P(0.12, 0.84), A2: P(0.88, 0.84) }, links: M.LINKS, linkVerb: 'Fail',
      onNode: n => { s.look = n; if (n[0] === 'A') s.closet = n; label(); player.show(); }, onLink: id => hit(id) });
    /* The next thing to fail, or to repair if it has failed already. */
    const hit = id => { const all = [...s.old, ...(s.neu && s.neu !== 'up' ? [s.neu] : [])]; if (all.includes(id)) { s.old = all.filter(x => x !== id); s.neu = null; } else { s.old = all; s.neu = id; } mark(); load(s.neu ? ST * 0.6 : 0); player.play(); };
    const mark = () => { const id = s.old.length ? '' : s.neu; $('set').querySelectorAll('[name=design-fail-fail]').forEach(r => (r.checked = r.value === id)); label(); };
    const down = id => s.old.includes(id) || s.neu === id, label = () => { const n = s.look; $('node').textContent = n === 'DC' ? 'Fail a switch' : `${down(n) ? 'Repair' : s.old.length || s.neu ? 'Also fail' : 'Fail'} ${n}`; $('node').disabled = n === 'DC'; };
    const cfg = () => ({ design: s.design, old: s.old, neu: s.neu, silent: s.how === 'lit', tuned: s.set === 'tuned' }), big = n => Math.round(n).toLocaleString('en-US');
    const PORT = { D1: { A1: 'Te1/0/1', A2: 'Te1/0/2', C1: 'Te1/0/23', C2: 'Te1/0/24', D2: 'Te1/0/22' }, D2: { A1: 'Te1/0/1', A2: 'Te1/0/2', C1: 'Te1/0/23', C2: 'Te1/0/24', D1: 'Te1/0/22' }, A1: { D1: 'Te1/1/1', D2: 'Te1/1/2' }, A2: { D1: 'Te1/1/1', D2: 'Te1/1/2' }, C1: { DC: 'Te1/0/1', C2: 'Te1/0/2', D1: 'Te1/0/3', D2: 'Te1/0/4' }, C2: { DC: 'Te1/0/1', C1: 'Te1/0/2', D1: 'Te1/0/3', D2: 'Te1/0/4' }, DC: { C1: 'Te1/0/1', C2: 'Te1/0/2' } };
    const NUM = { DC: 0, C1: 1, C2: 2, D1: 3, D2: 4, A1: 5, A2: 6 }, addr = (n, me) => { const a = Math.min(NUM[n], NUM[me]), b = Math.max(NUM[n], NUM[me]); return `10.1.${a}${b}.${NUM[n] === a ? 0 : 1}`; };
    const load = at => {
      const m = M.run(cfg()), all = M.all(cfg()), n = m.steps.length, T = Math.max(1, n) * ST, idx = p => Math.min(n - 1, Math.floor(p / ST + 1e-6));
      const views = m.steps.map(x => m.look(x.t));
      const lane = A => ({ label: A, segs: views.reduce((o, v, i) => { const k = v[A].lost, l = o.at(-1); if (l && l.k === k) l.b = (i + 1) * ST; else o.push({ k, a: i * ST, b: (i + 1) * ST, kind: k ? 'gap' : 'path', text: k ? `${k} cut off` : 'all working' }); return o; }, []) });
      const lanes = [lane('A1'), lane('A2'), { label: 'Repair', segs: m.steps.flatMap((x, i) => (['before', 'failure', 'after'].includes(x.tag) ? [] : [{ a: i * ST, b: (i + 1) * ST, kind: 'work', text: x.tag }])) }];
      const draw = (p, playing) => {
        const i = idx(p), step = m.steps[i], t = step.t, x = views[i], was = views[Math.max(0, i - 1)], F = m.real(t), v = { links: {}, nodes: {}, moving: [] }, hung = m.hush && t >= 0 && s.neu;
        const mine = x[s.closet], good = [...mine.up, ...mine.down].filter(w => w.ok), used = new Set(good.flatMap(w => w.path.slice(1).map((b, k) => M.linkId(w.path[k], b))));
        const blocked = s.design === 'l2' ? CLOSETS.flatMap(A => m.L[A].tree(t).blocked.map(l => [l, A])) : [];
        M.LINKS.forEach(l => { const ok = M.up(F, l.a, l.b), lit = !ok && (hung === l.id || ((hung === l.a || hung === l.b) && M.up(new Set([...F].filter(z => z !== hung)), l.a, l.b)));
          v.links[l.id] = { cut: !ok && !lit, cost: lit && hung === l.id ? 'lit, dead' : '', short: lit && hung === l.id ? 'dead' : '', band: ok && used.has(l.id), block: blocked.filter(([b]) => b === l.id && ok).map(([, A]) => A) }; });
        const role = d => { if (s.design === 'l2') { const vl = CLOSETS.filter(A => m.L[A].gate(t) === d).map(A => VLAN[A]); return vl.length === 2 ? 'active' : vl.length ? `active ${vl[0]}` : 'standby'; }
          if (s.design === 'stack') { const other = d === 'D1' ? 'D2' : 'D1'; if (F.has(other)) return 'active'; return (t >= V.sso ? m.act(m.now) : m.act(m.old)) === d ? 'active' : 'standby'; } return ''; };
        const off = d => (hung === d ? 'hangs' : s.neu === 'up' && t >= 0 && t < V.reload ? 'reloading' : s.design === 'stack' && !down(d) ? 'ports shut' : 'failed');
        M.NODES.forEach(d => { const dead = F.has(d), user = d[0] === 'A' && x[d].lost; v.nodes[d] = { sel: d === s.look, tone: !dead && d[0] === 'A' && !user ? 'done' : '', badge: dead ? off(d) : d[0] === 'A' ? (user ? `${user} cut off` : `${USERS} working`) : d[0] === 'D' && d !== 'DC' ? role(d) : '' }; });
        const show = l => { const o = []; for (const w of [...l].sort((a, b) => a.ok - b.ok)) if (o.length < 3 && !o.some(z => z.path.join() === w.path.join())) o.push(w); return o; };
        [...show(mine.up), ...show(mine.down)].forEach((w, k) => { const len = w.path.length - 1, end = w.ok ? len : len - (w.cut ? 0.45 : 0), z = (p * 1.2 + k * 0.9) % (len + 1.6); if (!len) return; if (z < end) { const j = Math.floor(z); v.moving.push({ kind: 'dot', from: w.path[j], to: w.path[j + 1], p: z - j }); } else if (!w.ok && !v.links[M.linkId(w.path[len - 1], w.path[len])].cut) v.moving.push({ kind: 'dot', lost: true, from: w.path[len - 1], to: w.path[len], p: w.cut ? 0.55 : 0.8 }); });
        topo.update(v); fig.say(step.note, playing);
        const gate = A => (s.design === 'l3' ? A : s.design === 'stack' ? 'the pair' : m.L[A].gate(t) || 'none');
        fig.table(Kit.table(['Now', 'A1', 'A2'], [{ hot: CLOSETS.some(A => was[A].lost !== x[A].lost), cells: ['Users cut off', ...CLOSETS.map(A => `${x[A].lost} of ${USERS}`)] }, { cells: ['Gateway', ...CLOSETS.map(gate)] }])
          + '<h4>The same failure in each design</h4>' + Kit.table(['', 'Most cut off', 'Last one back', 'Added up'], Object.keys(M.DESIGNS).map(d => { const r = all[d]; return { sel: d === s.design, cells: [M.DESIGNS[d], r.worst, r.forever ? `never: ${r.forever}` : s.neu ? (r.worst ? M.dur(r.back) : 'not needed') : '–', r.wait < 10 && r.wait ? `${r.wait.toFixed(1)} s` : `${big(r.wait)} s`] }; })));
        fig.cli(cli(s.look, t, F, m, hung, m.steps[Math.max(0, i - 1)].t));
      };
      const cli = (d, t, F, m, hung, t1) => {
        if (F.has(d) && !(s.design === 'stack' && !down(d) && s.neu !== 'up')) return Kit.esc(hung === d ? `${d} doesn’t answer, although its LEDs are on.` : s.neu === 'up' && t >= 0 ? `${d} is reloading.` : `${d} is down. Its console is silent.`);
        const via = (to, net, time) => { const h = m.fib(d, to, t).filter(x => PORT[d][x]), h0 = m.fib(d, to, t1), hot = JSON.stringify(m.fib(d, to, t)) !== JSON.stringify(h0); return h.length ? h.map((x, i) => ({ hot, text: `${i ? ' '.repeat(12 + net.length) : `O        ${net}  `} via ${addr(x, d)}, ${hot ? '00:00:01' : '01:12:40'}, ${PORT[d][x]}` })) : [{ hot, text: `(no OSPF route to ${net})` }]; };
        const nets = CLOSETS.map(A => [A, `10.0.${VLAN[A]}.0/24`]);
        if (d === 'C1' || d === 'C2' || d === 'DC') return Kit.cli(d, 'show ip route ospf | include 10.0.[12]0.0|via', nets.flatMap(([A, net]) => via(A, net)));
        if (s.design === 'l3') return Kit.cli(d, 'show ip route ospf | include 10.0.99.0|via', via('DC', '10.0.99.0/24'));
        if (d[0] === 'A' && s.design === 'l2') { const T = m.L[d].tree(t), T0 = m.L[d].tree(t1), one = (Q, o) => { const l = M.linkId(d, o); return Q.links.has(l) ? (Q.par[d] === o ? 'Root FWD' : 'Desg FWD') : Q.blocked.includes(l) ? 'Altn BLK' : ''; };
          return Kit.cli(d, `show spanning-tree vlan ${VLAN[d]} | begin Interface`, [{ text: 'Interface           Role Sts Cost      Prio.Nbr Type' }, { text: '------------------- ---- --- --------- -------- ----' }, ...DIST.filter(o => one(T, o)).map((o, k) => ({ hot: one(T, o) !== one(T0, o), text: `${PORT[d][o].padEnd(20)}${one(T, o)} 2         128.${o === 'D1' ? 49 : 50}   P2p` }))]); }
        if (d[0] === 'A') { const on = new Set(m.members(d, t)), on0 = new Set(m.members(d, t1)); return Kit.cli(d, 'show etherchannel 10 summary | include Po10', [{ hot: on.size !== on0.size, text: `10     Po10(${on.size ? 'SU' : 'SD'})       LACP        ${DIST.map(o => `${PORT[d][o]}(${on.has(o) ? 'P' : 'D'})`).join('  ')}` }]); }
        if (s.design === 'l2') { const o = d === 'D1' ? 'D2' : 'D1', line = (A, t) => { const g = m.L[A].gate(t), mine = m.isSvi(d, A, t), alone = !mine || F.has(o) && g === d, pri = M.PREF[A][0] === d ? 110 : 100, act = g === d, ip = n => `10.0.${VLAN[A]}.${n === 'D1' ? 2 : 3}`;
            return `Vl${VLAN[A]}        ${VLAN[A]}   ${pri} P ${(!mine ? 'Init' : act ? 'Active' : 'Standby').padEnd(8)}${(!mine ? 'unknown' : act ? 'local' : ip(o)).padEnd(16)}${(!mine ? 'unknown' : act ? (alone ? 'unknown' : ip(o)) : 'local').padEnd(16)}10.0.${VLAN[A]}.1`; };
          return Kit.cli(d, 'show standby brief', [{ text: '                     P indicates configured to preempt.' }, { text: '                     |' }, { text: 'Interface   Grp  Pri P State   Active          Standby         Virtual IP' }, ...CLOSETS.map(A => ({ hot: line(A, t) !== line(A, t1), text: line(A, t) }))]); }
        const act = t >= V.sso ? m.act(m.now) || m.act(m.old) : m.act(m.old), solo = F.has(d === 'D1' ? 'D2' : 'D1') || t >= V.sso && m.svl;
        const row = (o, k) => { const gone = o !== d && solo; return { hot: t > 0 && gone && t1 < V.sso, text: `${o === d ? '*' : ' '}${k}       ${(gone ? 'Member' : F.has(o) || solo || act === o ? 'Active' : 'Standby').padEnd(9)}${gone ? '0000.0000.0000' : `0200.0000.00d${k}`}     ${gone ? ' 0' : k === 1 ? '15' : ' 1'}             ${gone ? 'Removed' : 'Ready'}` }; };
        return Kit.cli('D', 'show switch', [{ text: 'Switch#   Role     Mac Address     Priority    State' }, { text: '---------------------------------------------------' }, ...DIST.map((o, i) => row(o, i + 1))]);
      };
      const show = ms => (ms < 0 ? '' : ms ? M.dur(ms).replace(' minutes', ' min') : '0');
      player.load({ duration: T, stops: m.steps.map((x, i) => i * ST).concat(T), lanes, axis: m.steps.map((x, i) => ({ t: i * ST, text: x.tag === 'after' ? 'after' : show(x.t) || 'before' })), draw }, Math.min(at, T));
    };
    $('node').onclick = () => hit(s.look); $('clear').onclick = () => { s.old = []; s.neu = null; mark(); load(0); };
    fig.set((k, v) => { s[k] = v; if (k === 'fail') { s.old = []; s.neu = v; if (M.CAN.includes(v)) s.look = v; label(); } load(s.neu ? ST * 0.6 : 0); player.play(); });
    label(); load(ST * 2.5);
  }
}
