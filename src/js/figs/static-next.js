/* What a static route's next hop resolves to */
{
  const { DEST, FORM, next } = Statics, { Topology } = Kit, fig = Kit.mount('static-next', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2, s = { form: 'if', cond: 'ok' };
    const topo = new Topology($('stage'), { nodes: { R1: { x: 0.34, y: 0.5 }, R2: { x: 0.68, y: 0.17, up: 1 }, R3: { x: 0.68, y: 0.48 }, R4: { x: 0.68, y: 0.84 } }, hosts: [{ id: 'A', x: 0.07, y: 0.5 }, { id: 'B', x: 0.94, y: 0.3 }], links: [['A', 'R1'], ['R1', 'R2'], ['R1', 'R3'], ['R1', 'R4'], ['R2', 'B'], ['R3', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode: () => player.show(), onPacket: fig.choose });
    const load = at => {
      const m = next(s), n = m.ev.length, T = n * ST, lane = (label, fn) => ({ label, segs: m.ev.flatMap((e, i) => { const x = fn(e); return x ? [{ a: i * ST + 0.1, b: (i + 1) * ST - 0.1, ...x }] : []; }) });
      const lanes = [{ label: 'Route', segs: [{ a: 0, b: T, kind: 'path', text: m.primary ? 'static, distance 1' : 'floating static, distance 250' }] },
        lane('Lookup', e => (e.kind === 'look' ? { kind: 'wait', text: 'route' } : e.kind === 'look2' ? { kind: 'wait', text: 'next hop' } : null)), lane('ARP', e => (e.kind === 'arpq' ? { kind: e.dead ? 'gap' : 'work', text: e.dead ? 'no answer' : 'request' } : e.kind === 'arpr' ? { kind: 'work', text: 'reply' } : null)),
        lane('Packet', e => (e.kind === 'send' ? { kind: 'done', text: `to ${e.to}` } : e.kind === 'drop' ? { kind: 'gap', text: 'dropped' } : null))];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST)), q = playing ? Math.min(1, (p - i * ST) / ST / 0.7) : 0.55, e = m.ev[i], v = { links: {}, nodes: {}, moving: [] }, k = e.known;
        for (const [id, c, sh] of [['R1-R2', 'Gi0/1', '0/1'], ['R1-R3', 'Gi0/2', '0/2'], ['R1-R4', 'Gi0/3', '0/3']]) v.links[id] = { cost: c, short: sh, band: id === 'R1-' + m.via };
        v.links['R1-R2'].cut = m.down; if (m.works) v.links[m.via + '-B'] = { band: true };
        v.nodes = { R1: { sel: true }, R2: { badge: s.cond === 'proxy' ? 'proxy ARP off' : 'proxy ARP on' }, R3: { badge: 'backup' }, R4: { badge: 'default route' } };
        if (e.kind === 'arpq' || e.kind === 'arpr') { v.moving.push({ kind: 'slip', key: 'e' + i, from: e.from, to: e.to, p: 0.2 + 0.6 * q, text: e.kind === 'arpq' ? `Who has ${e.ip}?` : `${e.ip} is at R2`, short: e.kind === 'arpq' ? 'Who has?' : 'Reply' }); if (e.dead && (!playing || q > 0.9)) v.moving.push({ kind: 'dot', lost: true, from: 'R1', to: 'R2', p: 0.88 }); }
        if (e.kind === 'send' && q < 1) v.moving.push({ kind: 'dot', key: 'e' + i, from: e.from, to: e.to, p: q });
        if (e.kind === 'drop') v.moving.push(e.to === 'net' ? { kind: 'dot', lost: true, from: 'R4', to: 'R1', p: 0.16 } : { kind: 'dot', lost: true, from: 'R1', to: 'R2', p: 0.24 });
        if (e.kind === 'look') v.moving.push({ kind: 'dot', from: 'A', to: 'R1', p: playing ? q * 0.8 : 0.7 });
        topo.update(v); fig.say(e.note, playing);
        const mac = m.down ? (m.via === 'R4' ? 'R4' : 'R3') : e.arp[s.form === 'if' ? k.dst : '10.0.12.2'];
        fig.table(`<h4>What R1 works out${k.dst ? ' for ' + k.dst : ''}</h4>` + Kit.table(['Question', 'Answer'], [{ hot: e.kind === 'look', cells: ['Which route?', k.route ? `${DEST}, ${k.route}` : '–'] }, { cells: ['Next hop', k.hop || '–'] }, { hot: e.kind === 'look2', cells: ['Interface', k.port || '–'] }, { hot: e.kind === 'arpr' || (e.kind === 'drop' && !m.down), cells: ['Frame goes to', !k.hop || k.port === 'not known yet' ? '–' : mac === 'Incomplete' ? 'nobody: ARP incomplete' : mac ? mac + '’s MAC address' : 'not known yet'] }]));
        const line = m.primary ? 'S        ' + FORM[s.form].show : `S        ${DEST} [250/0] via 10.0.13.3, GigabitEthernet0/2`, ips = Object.keys(e.arp);
        fig.cli(Kit.cli('R1', 'show ip route static | include /', [{ text: 'S*    0.0.0.0/0 [1/0] via 10.0.14.4, GigabitEthernet0/3' }, { hot: e.kind === 'fault' || e.kind === 'look2', text: line }]) + '\n\n' + Kit.cli('R1', 'show ip arp GigabitEthernet0/1', [{ text: 'Protocol  Address          Age (min)  Hardware Addr   Type   Interface' }, ...(m.down ? [] : [{ text: 'Internet  10.0.12.1               -   0200.0000.1201  ARPA   GigabitEthernet0/1' }]),
          ...(m.down ? [] : ips.map(a => ({ hot: (e.ip === a || (e.kind === 'drop' && e.dst === a)) && e.kind !== 'arpq', text: `Internet  ${a.padEnd(16)}${'0'.padStart(9)}   ${e.arp[a] === 'R2' ? '0200.0000.1202  ARPA   GigabitEthernet0/1' : 'Incomplete      ARPA'}` })))]));
        if (!playing) {
          const list = m.ev.map((x, j) => ({ key: 'e' + j, x, j })).filter(({ x, j }) => j <= i && ['arpq', 'arpr', 'send'].includes(x.kind)).map(({ key, x }) => ({ key, text: x.kind === 'arpq' ? 'ARP request' : x.kind === 'arpr' ? 'ARP reply' : 'Ping ' + x.seq, sub: x.kind === 'send' ? `${x.from} to ${x.to}` : x.ip })).reverse();
          fig.packets(list, key => StaticPackets.next(m.ev[+key.slice(1)]), s.form + s.cond);
        }
      };
      player.load({ duration: T, stops: m.ev.map((x, j) => j * ST).concat(T), lanes, axis: m.ev.map((x, j) => ({ t: j * ST, text: String(j + 1) })), draw }, at);
      $('cmd').textContent = FORM[s.form].cmd;
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(2 * ST + 1);
  }
}
