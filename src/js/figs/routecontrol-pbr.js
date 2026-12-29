/* A policy on R1's interface sends some packets past the routing table */
{
  const P = RoutecontrolPbr, PK = RoutecontrolPackets, fig = Kit.mount('routecontrol-pbr', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { policy: 'plain', fault: 'far', check: 'none', look: 'R1' }, ST = 2.2;
    const links = [['A', 'R1'], ['B', 'R1'], ['R1', 'R2'], ['R1', 'SW'], ['SW', 'R3'], ['R1', 'R4'], ['R2', 'S'], ['R3', 'S'], ['R4', 'D']].map(([a, b]) => ({ id: a + '-' + b, a, b })), id = (a, b) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)).id;
    const topo = new Kit.Topology($('stage'), { nodes: { R1: { x: 0.3, y: 0.52 }, R2: { x: 0.62, y: 0.16, up: 1 }, SW: { x: 0.52, y: 0.52, sw: 1, up: 1 }, R3: { x: 0.74, y: 0.52 }, R4: { x: 0.62, y: 0.86 } }, hosts: [{ id: 'A', x: 0.06, y: 0.36 }, { id: 'B', x: 0.06, y: 0.7 }, { id: 'S', x: 0.94, y: 0.34 }, { id: 'D', x: 0.94, y: 0.86 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const load = at => {
      const m = P.run(s), n = m.steps.length, T = n * ST, sent = m.steps.map((e, i) => ({ e, i })).filter(x => x.e.pkt); sent.forEach((x, k) => (x.e.pkt.n = k + 1));
      const lane = (label, f) => ({ label, segs: sent.map(({ e, i }) => ({ a: i * ST, b: (i + 1) * ST, ...f(e.pkt) })) }), fault = m.steps.findIndex(e => e.event), seg = (a, b, kind, text) => ({ a: a * ST, b: b * ST, kind, text }), down = m.steps.findIndex(e => !e.st.up);
      const lanes = [lane('Packet', p => ({ kind: 'done', text: `${p.from} to ${p.to}` })), lane('Choice', p => ({ kind: p.by === 'policy' ? 'wait' : 'done', text: p.by })), lane('Result', p => ({ kind: p.end === 'ok' ? 'done' : 'gap', text: p.end === 'ok' ? `via ${p.via}` : 'lost' })), { label: 'To R3', segs: [seg(0, fault, 'done', 'up'), seg(fault, n, 'gap', 'down')] }];
      if (m.o.check === 'track') lanes.push({ label: 'Track', segs: [seg(0, down, 'done', 'up'), seg(down, n, 'gap', 'down')] });
      const draw = (t, playing) => {
        const i = Math.min(n - 1, Math.floor(t / ST + 1e-6)), e = m.steps[i], q = t >= T - 1e-6 ? 1 : Math.min(1, (t / ST - i) / 0.8), k = e.pkt, v = { links: {}, nodes: {}, moving: [] }, bad = e.st.fault;
        links.forEach(l => (v.links[l.id] = {})); if (k) k.path.slice(1).forEach((x, j) => (v.links[id(k.path[j], x)].band = true)); if (bad) v.links[bad === 'link' ? 'R1-SW' : 'SW-R3'].cut = true;
        v.nodes = { R1: { badge: 'policy' }, R2: { badge: 'provider 1, default' }, SW: {}, R3: { badge: 'provider 2' }, R4: { badge: 'inside' } }; if (k) v.nodes[k.via].tone = k.end === 'ok' ? 'done' : ''; if (e.probe && !e.st.up) v.nodes.R1.tone = 'told'; v.nodes[s.look].sel = true;
        if (k) { const legs = k.path.length - 1 + (k.end === 'dead' ? 1 : 0), way = k.end === 'dead' ? [...k.path.slice(0, k.path.indexOf('SW') + 1), 'R3'] : k.path, last = way.length - 1, x = Math.min(last - 0.001, k.end === 'dead' ? 0.4 + q * (last - 0.9) : 0.4 + q * (last - 0.6)), a = Math.floor(x), stop = k.end !== 'ok' && q > 0.92; v.moving.push({ kind: 'dot', key: `p${i}.${a}`, from: way[a], to: way[a + 1], p: k.end === 'noroute' && stop ? 0.72 : x - a, lost: stop }); }
        if (e.probe) { v.moving.push({ kind: 'slip', key: 'probe', from: 'R1', to: 'SW', p: 0.4 + 0.1 * q, text: 'Probe', short: 'SLA' }); }
        topo.update(v); fig.say(e.note, playing);

        const done = m.steps.slice(0, i + 1).filter(x => x.pkt), hit = seq => done.filter(x => x.pkt.entry === seq).length, one = done.at(-1)?.pkt;
        fig.table('<h4>R1’s last decision</h4>' + Kit.table(['Question', 'Answer'], one ? [{ cells: ['Packet', `${one.from} to ${P.IP[one.to]}`] }, { cells: ['Policy on this interface', one.entry === null ? 'no' : `yes, entry ${one.entry}`] }, { hot: !!k, cells: ['Who decides', one.by === 'policy' ? 'the policy' : 'the routing table'] }, { cells: ['Next hop', `${one.via}, ${P.NH[one.via]}`] }, { cells: ['Table would say', P.lookup(P.IP[one.to]).via] }, { cells: ['Result', { ok: 'arrives', dead: 'lost behind SW', noroute: 'dropped by R3' }[one.end]] }] : [{ cells: ['Packet', 'none yet'] }]) + '<h4 style="margin-top:12px">What R1 knows</h4>' + Kit.table(['', 'Now'], [{ hot: bad === 'link' && e.event, cells: ['Interface to SW', bad === 'link' ? 'down' : 'up'] }, ...(m.o.check === 'track' ? [{ hot: !!e.probe, cells: ['Track 1', e.st.up ? 'up' : 'down'] }] : [{ cells: ['Is R3 alive?', 'nobody checks'] }])]));

        const L = [], x = m.o.policy === 'except', ent = (act, seq, match, set) => { const c = hit(seq); L.push({ text: `route-map FROM-A, ${act}, sequence ${seq}` }, { text: '  Match clauses:' }, { text: `    ip address (access-lists): ${match}` }, { text: '  Set clauses:' }, ...set.map(z => ({ text: `    ${z}`, hot: !!e.probe }))); L.push({ hot: !!k && k.entry === seq, text: `  Policy routing matches: ${c} packets, ${c * 74} bytes` }); };
        if (x) ent('deny', 10, 'TO-INSIDE', []); ent('permit', x ? 20 : 10, 'LAN-A', [m.o.policy === 'default' ? `ip default next-hop ${P.NH.R3}` : m.o.check === 'track' ? `ip next-hop verify-availability ${P.NH.R3} 10 track 1  [${e.st.up ? 'up' : 'down'}]` : `ip next-hop ${P.NH.R3}`]);
        const none = { text: '% Network not in table' };
        fig.cli(s.look === 'R1' ? Kit.cli('R1', 'show route-map FROM-A', L) + '\n\n' + Kit.cli('R1', 'show ip route | begin Gateway', [{ text: `Gateway of last resort is ${P.NH.R2} to network 0.0.0.0` }, { text: `S*    0.0.0.0/0 [1/0] via ${P.NH.R2}` }, { text: `S     10.9.0.0/24 [1/0] via ${P.NH.R4}` }, ...(bad === 'link' ? [] : [{ text: 'C     198.51.100.0/30 is directly connected, GigabitEthernet0/2' }])])
          : s.look === 'SW' ? Kit.cli('SW', 'show interfaces status', [{ text: 'Port      Name     Status' }, { hot: bad === 'link', text: `Gi0/1     to R1    ${bad === 'link' ? 'notconnect' : 'connected'}` }, { hot: bad === 'far', text: `Gi0/2     to R3    ${bad === 'far' ? 'notconnect' : 'connected'}` }])
            : Kit.cli(s.look, 'show ip route 10.9.0.10', s.look === 'R4' ? [{ text: 'Routing entry for 10.9.0.0/24' }, { text: '  Known via "connected", distance 0, metric 0 (connected, via interface)' }] : [none]));

        if (!playing) { const list = []; m.steps.slice(0, i + 1).forEach((z, j) => { if (z.pkt) z.pkt.path.slice(0, -1).forEach((_, h) => list.push({ key: `p${j}.${h}`, text: `Ping ${z.pkt.n}, ${z.pkt.from} to ${z.pkt.to}`, sub: `${z.pkt.path[h]} to ${z.pkt.path[h + 1]}${z.pkt.end === 'dead' && h === z.pkt.path.length - 2 ? ', lost' : ''}` })); if (z.probe) list.push({ key: 'probe', text: 'Probe', sub: 'R1 to R3, no answer' }); }); list.reverse(); const g = k ? k.path.indexOf('R1') : 0; fig.packets(list.slice(0, 14), key => { if (key === 'probe') return PK.probe(); const [j, h] = key.slice(1).split('.').map(Number); return PK.policy(m.steps[j].pkt, h); }, JSON.stringify(m.o), k ? `p${i}.${g}` : undefined); }
      };
      player.load({ duration: T, stops: m.steps.map((e, i) => i * ST).concat(T), lanes, pace: () => 0.75, axis: m.steps.map((e, i) => ({ t: i * ST, text: i === fault ? 'fault' : String(i + 1) })), draw }, at * ST);
    };
    const only = () => { const r = document.querySelector('input[name="routecontrol-pbr-check"][value="track"]'), off = s.policy === 'default'; r.disabled = off; r.parentElement.style.opacity = off ? 0.45 : 1; if (off && s.check === 'track') { s.check = 'none'; document.querySelector('input[name="routecontrol-pbr-check"][value="none"]').checked = true; } };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; only(); load(k === 'policy' ? 0 : m0()); player.play(); });
    const m0 = () => 4; load(1.4);
  }
}
