/* Two sites: an address that changes, or one that is in two places */
{
  const M = LoadbalSites, { NAME, VIP, AS, STEER, run, words } = M, fig = Kit.mount('loadbal-site', { read: true });
  if (fig) {
    const { $, player } = fig, s = { steer: 'any', tied: 'no', fail: 'svc', look: 'R1' }, ST = 1.6, opt = (x = {}) => ({ ...s, tied: s.tied === 'yes', ...x });
    const links = [['C', 'R1'], ['N1', 'R1'], ['N2', 'R1'], ['R1', 'RE'], ['R1', 'RW'], ['RE', 'RW'], ['RE', 'E'], ['RW', 'W']].map(([a, b]) => ({ id: a + '-' + b, a, b })), id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.3, y: 0.52, up: 1 }, RE: { x: 0.66, y: 0.24, up: 1 }, RW: { x: 0.66, y: 0.8 } }, hosts: [{ id: 'C', x: 0.06, y: 0.52 }, { id: 'N1', x: 0.18, y: 0.88 }, { id: 'N2', x: 0.42, y: 0.88 }, { id: 'E', x: 0.93, y: 0.24 }, { id: 'W', x: 0.93, y: 0.8 }], links,
      onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const word = e => (e.kind === 'dns' ? (e.q ? 'DNS question' : 'DNS answer') : e.kind === 'bgp' ? (e.m.gone ? 'Withdraw' : 'Update') : e.kind === 'check' ? 'Check' : { syn: 'SYN', rst: 'RST', rst2: 'RST', get: 'Request', get2: 'Request', ok: 'Page', ok2: 'Page' }[e.what]);
    const load = at => {
      const m = run(opt()), { ev, any } = m, n = ev.length, T = n * ST, pinned = s.steer === 'pin';
      const join = f => { const out = []; ev.forEach((e, i) => { const x = f(e, i), l = out[out.length - 1]; if (!x) return; if (l && l.text === x.text && l.kind === x.kind && Math.abs(l.b - i * ST) < 1e-6) l.b += ST; else out.push({ a: i * ST, b: (i + 1) * ST, ...x }); }); return out; };
      const lanes = [{ label: 'E', segs: join(e => ({ kind: e.st.e === 'up' ? 'done' : 'gap', text: { up: 'up', dead: 'program dead', off: 'no power' }[e.st.e] })) },
        any ? { label: 'R1 uses', segs: join(e => ({ kind: 'path', text: 'path to ' + e.st.route })) } : { label: 'N2', segs: join(e => ({ kind: 'wait', text: e.st.rec })) },
        ...(any ? [] : [{ label: 'N1', segs: join(e => e.st.cache && { kind: 'wait', text: e.st.cache }) }]),
        { label: 'User', segs: join(e => { const st = e.st; return st.users === 'none' || (e.fault && s.fail !== 'path') ? { kind: 'gap', text: 'no service' } : e.what === 'rst2' ? { kind: 'gap', text: 'reset' } : e.t >= 1 ? { kind: 'done', text: 'on ' + st.users } : null; }) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = ev[i], q = p >= T - 1e-6 ? 1 : Math.min(1, Math.max(0, p / ST - i) / 0.85), z = e.st, t = e.t, v = { links: {}, nodes: {}, moving: [] }, off = z.e === 'off', prev = (ev[i - 1] || e).st;
        links.forEach(l => (v.links[l.id] = {})); v.links['R1-RE'].cut = !z.r1re; if (off) v.links['RE-RW'].cut = v.links['RE-E'].cut = true; if (z.e === 'dead') { v.links['RE-E'].cost = 'port closed'; v.links['RE-E'].short = 'closed'; }
        const good = any ? z.route : z.users === 'W' ? 'W' : 'E', way = good === 'W' ? ['C', 'R1', 'RW', 'W'] : z.r1re ? ['C', 'R1', 'RE', 'E'] : off ? [] : ['C', 'R1', 'RW', 'RE', 'E'];
        way.slice(1).forEach((x, k) => (v.links[id(way[k], x)].band = true));
        ['R1', 'RE', 'RW'].forEach(x => (v.nodes[x] = { sel: s.look === x, badge: x === 'RE' && off ? 'off' : 'AS ' + AS[x] }));
        if (e.way) { const k = e.way.length - 1, u = Math.min(k - 1e-6, 0.14 + q * (k - 0.36)), a = Math.floor(u), slip = e.kind !== 'web', b = { key: String(i), from: e.way[a], to: e.way[a + 1], p: u - a };
          if (e.lost && u > k - 0.9) v.moving.push({ kind: 'dot', lost: true, from: 'R1', to: 'RE', p: 0.25 }); else v.moving.push(slip ? { ...b, kind: 'slip', text: word(e), short: e.kind === 'dns' ? 'DNS' : word(e) } : { ...b, kind: 'dot' }); }
        topo.update(v); fig.say(e.note, playing);

        const holds = pinned ? VIP.E : z.cache ? VIP[z.cache] : 'nothing', left = z.exp - t, hot = k => i > 0 && prev[k] !== z[k];
        fig.table(Kit.table(['', `At ${t} s`], [...(any ? [{ hot: hot('route'), cells: [`R1’s best path to ${VIP.any}`, `to ${z.route}`] }] : [{ hot: hot('rec'), cells: ['N2 would answer', VIP[z.rec]] }, { hot: hot('cache'), cells: ['C uses', holds] }, { cells: ['N1’s copy', z.cache ? `${Math.max(0, left)} s left` : 'none'] }]), { hot: hot('conn'), cells: ['First connection', z.conn] }])
          + '<h4>The same fault, four ways</h4>' + Kit.table(['Method', 'New connections fail', 'Open ones'], Object.keys(STEER).map(k => { const r = run(opt({ steer: k })); return { sel: k === s.steer, hot: k === s.steer && i === n - 1, cells: [STEER[k], words(r.outage), r.openKept ? 'kept' : 'lost'] }; })));
        const ln = (text, h) => ({ text, hot: h }), nbr = (ip, as, up, pfx) => `${ip.padEnd(15)} 4 ${String(as).padStart(11)}  ${up ? '3w2d            ' + pfx : 'never           Active'}`; let out;
        if (s.look === 'R1' && any) { const paths = [...(z.alt && s.fail !== 'none' && z.route === 'E' ? [['65001 65101', '10.0.1.2', 200]] : []), ...(z.route === 'W' && z.r1re ? [['65001 65002 65102', '10.0.1.2', 100]] : []), ['65002 65102', '10.0.2.2', 100]], best = z.route === 'E' ? '10.0.1.2' : '10.0.2.2';
          out = [`show ip bgp ${VIP.any}`, [ln(`BGP routing table entry for ${VIP.any}/32`), ln(`Paths: (${paths.length} available)`), ...paths.flatMap(([as, nh, lp]) => [ln('  ' + as), ln(`    ${nh} from ${nh}`), ln(`      Origin IGP, localpref ${lp}, valid, external${nh === best ? ', best' : ''}`, nh === best && hot('route'))])]]; }
        else if (s.look === 'R1') out = [`show ip route ${VIP.E}`, off ? [ln('% Subnet not in table', true)] : [ln('Routing entry for 10.1.0.0/24'), ln(`  Known via "bgp 65000", distance 20, metric 0`), ln(`  * ${z.r1re ? '10.0.1.2, from 10.0.1.2' : '10.0.2.2, from 10.0.2.2'}`, hot('r1re')), ln(`      AS Hops ${z.r1re ? 1 : 2}`)]];
        else if (s.look === 'RE') { const pfx = any && !(z.route === 'W' && z.e === 'dead') ? 1 : 0; out = ['show ip bgp summary', off ? [ln('(powered off)')] : [ln('Neighbor        V           AS  Up/Down         State/PfxRcd'), ...(any ? [ln(nbr('10.1.0.2', AS.E, true, pfx), z.e === 'dead')] : []), ln(z.r1re ? nbr('10.0.1.1', AS.R1, true, 4) : `${'10.0.1.1'.padEnd(15)} 4       65000  00:00:0${Math.min(9, Math.max(1, t - 10))}        Idle`, hot('r1re'))]]; }
        else out = ['show ip bgp summary', [ln('Neighbor        V           AS  Up/Down         State/PfxRcd'), ...(any ? [ln(nbr('10.2.0.2', AS.W, true, 1))] : []), ln(nbr('10.0.2.1', AS.R1, true, 4))]];
        fig.cli(Kit.cli(s.look, ...out) + (any ? '' : '\n\n' + Kit.cli('C', `dig +noall +answer ${NAME}`, [z.cache ? ln(`${NAME}.  ${Math.max(0, left)}  IN  A  ${VIP[z.cache]}`, hot('cache')) : ln(`(a new question would return ${VIP[z.rec]})`)])));
        if (!playing) fig.packets(ev.map((x, j) => ({ x, j })).filter(o => o.x.kind && o.j <= i).reverse().map(({ x, j }) => ({ key: String(j), text: word(x), sub: `${x.way[0]} to ${x.lost ? (x.kind === 'check' ? 'E' : x.to) : x.way.at(-1)}, ${x.t} s${x.lost ? ', lost' : ''}` })), k => LoadbalPackets.site(ev[k]), JSON.stringify([s.steer, s.tied, s.fail]));
      };
      player.load({ duration: T, stops: ev.map((e, i) => i * ST).concat(T), lanes, axis: ev.map((e, i) => ({ e, i })).filter(({ e, i }) => !i || ev[i - 1].t !== e.t).map(({ e, i }) => ({ t: i * ST, text: `${e.t} s` })), draw }, at < 0 ? T : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(7.9 * ST);
  }
}
