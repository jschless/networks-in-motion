/* MACsec on one link, with a device M in the middle. One diagram for two switches, one for a host and a switch. */
{
  const M = Dot1xMacsec, fig = Kit.mount('dot1x-macsec', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2.4, s = { pair: 'sw', fault: 'none', policy: 'must', look: 'SW1' }, dots = b => M.hex(b.slice(0, 6)).replace(/(.{4})(?=.)/g, '$1.');
    const onNode = x => { s.look = x; player.show(); }, make = (nodes, hosts, links) => { const d = document.createElement('div'); $('stage').append(d); return { d, links, topo: new Kit.Topology(d, { nodes, hosts, links: links.map(([a, b]) => ({ id: a + '-' + b, a, b })), onNode, onPacket: fig.choose }) }; };
    const T2 = {
      sw: make({ SW1: { x: 0.2, y: 0.36, sw: 1, up: 1 }, M: { x: 0.5, y: 0.36, sw: 1, up: 1 }, SW2: { x: 0.8, y: 0.36, sw: 1, up: 1 } }, [{ id: 'A', x: 0.2, y: 0.84 }, { id: 'B', x: 0.8, y: 0.84 }], [['A', 'SW1'], ['SW1', 'M'], ['M', 'SW2'], ['SW2', 'B']]),
      host: make({ M: { x: 0.46, y: 0.36, sw: 1, up: 1 }, SW1: { x: 0.8, y: 0.36, sw: 1, up: 1 } }, [{ id: 'A', x: 0.1, y: 0.36 }, { id: 'B', x: 0.8, y: 0.84 }], [['A', 'M'], ['M', 'SW1'], ['SW1', 'B']])
    };
    const name = k => (k.eap ? ['EAP success', 'EAP'] : k.mka ? [k.sak ? 'MKA with SAK' : k.use ? (k.use.tx ? 'MKA, sending' : 'MKA, ready') : k.potential ? 'MKA answer' : `MKA ${k.mn}`, k.sak ? 'SAK' : 'MKA'] : [k.copy ? 'The same frame again' : k.sec ? `MACsec, packet ${k.pn}` : `${k.dir === 'out' ? 'Ping' : 'Reply'}, readable`]);
    const PORT = { blocked: ['wait', 'no data'], clear: ['loop', 'readable'], encrypted: ['done', 'encrypted'] }, STATE = { 'no peer': 'wait', 'one way': 'work', live: 'work', secured: 'done' }, SAY = { 'no peer': 'no peer', 'one way': 'one way', live: 'peer is live', secured: 'secured' };
    const load = at => {
      const m = M.run(s), F = m.F, steps = m.steps, n = steps.length, T = n * ST, { topo, links } = T2[s.pair], id = (a, b) => links.map(l => l.join('-')).find(x => x === `${a}-${b}` || x === `${b}-${a}`), has = w => w !== 'P' || s.fault !== 'nomac';
      for (const k in T2) T2[k].d.style.display = k === s.pair ? '' : 'none'; if (!topo.nodes[s.look]) s.look = 'SW1';
      const lane = (label, get) => { const segs = []; steps.forEach((x, i) => { const v = get(x), l = segs[segs.length - 1]; if (!v) return; if (l && l.text === v[1] && Math.abs(l.b - i * ST) < 1e-6) l.b = (i + 1) * ST; else segs.push({ a: i * ST, b: (i + 1) * ST, kind: v[0], text: v[1] }); }); return { label, segs }; };
      const lanes = [lane('MKA', x => [STATE[x.now.mka], SAY[x.now.mka]]), lane('Link', x => PORT[x.now.port]), lane('Ping', x => (x.now.ping === 'not sent' ? null : [{ lost: 'gap', arrived: 'done' }[x.now.ping] || 'wait', x.now.ping]))];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), x = steps[i], q = p >= T - 1e-6 ? 1 : Math.min(1, Math.max(0, p / ST - i) / 0.6), now = x.now, was = i ? steps[i - 1].now : now, v = { links: {}, nodes: {}, moving: [] };
        const sec = now.port === 'encrypted', word = { blocked: ['', ''], clear: ['readable', 'clear'], encrypted: ['encrypted', 'MACsec'] }[now.port];
        links.forEach(([a, b]) => { const l = v.links[`${a}-${b}`] = {}; if (a === 'M' || b === 'M') { l.cost = word[0]; l.short = word[1]; if (now.port === 'blocked') l.block = [a, b].filter(z => z === 'SW1' || (z === 'SW2' && s.fault !== 'nomac')); } });
        if (x.pkt?.data) x.hops.forEach(([a, b, drop]) => { if (!drop) v.links[id(a, b)].band = true; });
        const badge = w => (now.mka === 'secured' ? 'secured' : has(w) ? (now.mka === 'no peer' ? 'no MKA peer' : 'MKA running') : 'no MACsec'), tone = sec ? 'done' : '';
        v.nodes.SW1 = { badge: badge('K'), tone, sel: s.look === 'SW1' }; if (s.pair === 'sw') v.nodes.SW2 = { badge: badge('P'), tone: has('P') ? tone : '', sel: s.look === 'SW2' };
        v.nodes.M = { badge: { eapol: 'drops EAPOL', ether: 'drops 0x88e5', replay: 'keeps copies' }[s.fault] || 'in the middle', sel: s.look === 'M' };
        if (x.hops.length) { const k = Math.min(x.hops.length - 0.001, q * x.hops.length), h = Math.floor(k), z = k - h, [a, b, drop] = x.hops[h], [text, short] = name(x.pkt), kind = x.pkt.data ? 'dot' : 'slip';
          if (drop && z > 0.7) v.moving.push({ kind: 'dot', lost: true, from: a, to: b, p: 0.66 }); else v.moving.push({ kind, key: String(i), text, short, from: a, to: b, p: 0.2 + 0.6 * Math.min(1, drop ? z : z * 1.02) }); }
        topo.update(v); fig.say(x.text, playing);

        const hot = f => i > 0 && f(now) !== f(was), end = k => `…${M.hex(k).slice(-6)}`, cak = [F.cak, has('P') ? (s.fault === 'keys' ? M.PSK.typo : F.cak) : null], sent = w => (has(w) && now.sak ? now[w].tx : '–');
        const eapDone = !F.host || i > 0, K = Kit.table(['', F.K, F.P], [{ hot: s.fault === 'keys' && !i, cells: ['CAK ends in', eapDone ? end(cak[0]) : 'none yet', cak[1] ? (eapDone ? end(cak[1]) : 'none yet') : 'none'] }, { hot: hot(o => o.mka), cells: ['MKA', now.mka, has('P') ? now.mka : 'off'] }, { hot: hot(o => o.sak), cells: ['Data key (SAK)', now.sak ? end(F.sak) : 'none', now.sak ? end(F.sak) : 'none'] }, { hot: hot(o => o.K.tx + '/' + o.P.tx), cells: ['Protected frames sent', sent('K'), sent('P')] }, { hot: hot(o => o.K.next + '/' + o.P.next), cells: ['Next number accepted', ...['K', 'P'].map(w => (now.sak ? now[w].next : '–'))] }]);
        const t = now.M, leak = x.pkt?.data && !x.pkt.sec && x.hops.some(h => h.includes('M')), seen = !t ? [] : t.eap || t.mka ? [['MAC addresses', 'readable'], ['What it is', t.eap ? 'a login that worked' : 'an MKA message'], ['Key', t.eap ? 'not in it' : t.sak ? 'wrapped, no use to M' : 'only its name']] : [['MAC addresses', t.dir === 'out' ? 'A to B' : 'B to A'], ...(F.host ? [] : [['VLAN', t.sec ? 'hidden' : t.tag]]), ['IP addresses', t.sec ? 'hidden' : t.dir === 'out' ? `${M.IP.A} to ${M.IP.B}` : `${M.IP.B} to ${M.IP.A}`], ['Content', t.sec ? 'hidden' : 'readable'], ['Length', `${m.size(t)} bytes`]];
        fig.table('<h4>What the two ends have</h4>' + K + '<h4>What M can read in the last frame</h4>' + (seen.length ? Kit.table(['', 'M'], seen.map((c, k) => ({ hot: leak && k > 0, cells: c }))) : '<p class="none">Nothing has passed yet.</p>'));

        const IF = F.host ? 'Gi1/0/5' : 'Te1/1/1', L = (text, h) => ({ text, hot: h }), out = [];
        if (s.look === 'M') out.push(`<b>What a capture on M shows, summary</b>\n` + (steps.slice(0, i + 1).filter(y => y.pkt && y.hops.some(h => h.includes('M'))).map((y, k, all) => { const g = y.pkt, sm = g.data ? (g.dir === 'out' ? M.MAC.A : M.MAC.B) : F.mac[g.eap ? 'K' : g.who], line = `${sm}  ${g.data ? (g.sec ? `0x88e5  MACsec, PN ${g.pn}, ${m.size(g)} bytes` : `${g.tag ? '0x8100  VLAN ' + g.tag + ', ' : '0x0800  '}ICMP echo ${g.dir === 'out' ? 'request' : 'reply'}, ${m.size(g)} bytes`) : g.eap ? '0x888e  EAP Success' : '0x888e  EAPOL-MKA'}${y.dropAt === 'M' ? '  (dropped here)' : ''}`; return k === all.length - 1 && y === x ? `<mark>${line}</mark>` : line; }).join('\n') || '(nothing yet)'));
        else {
          const w = s.look === 'SW1' ? 'K' : 'P', o = w === 'K' ? 'P' : 'K', on = has(w) && eapDone, live = ['live', 'secured'].includes(now.mka) || (now.mka === 'one way' && w === 'K'), ok = now.mka === 'secured', key = M.hex(F.ckn);
          const sci = z => `${dots(F.sci[z])}/0001`;
          out.push(Kit.cli(s.look, 'show mka sessions', !on ? [L('Total MKA Sessions....... 0')] : [L('Total MKA Sessions....... 1'), L(`      Secured Sessions... ${ok ? 1 : 0}`, hot(q => q.mka) && ok), L(`      Pending Sessions... ${ok ? 0 : 1}`), L(''), L('Interface  Local-TxSCI          Peer-RxSCI           Peers  Status   Key-Server'), L(`${IF.padEnd(11)}${sci(w).padEnd(21)}${(live ? sci(o) : '*** NO PEERS ***').padEnd(21)}${live ? 1 : 0}      ${(ok ? 'Secured' : 'Init').padEnd(9)}${w === 'K' || !live ? 'YES' : 'NO'}`, hot(q => q.mka)), L(`CKN: ${key}`)]));
          const a = now[w], b = was[w];
          out.push(Kit.cli(s.look, `show macsec statistics interface ${IF}`, !has(w) ? [L('MACsec is not enabled on this interface')] : [L(' Transmit'), L(`  Encrypt Pkts:             ${a.tx}`, a.tx !== b.tx), L(' Receive'), L(`  Valid Pkts:               ${a.rx}`, a.rx !== b.rx), L(`  Late Pkts:                ${a.late}`, a.late !== b.late), L(`  Ingress No Tag Pkts:      ${w === 'K' && s.policy === 'must' ? steps.slice(0, i + 1).filter(y => y.kind === 'refused' && y.hops.length).length : 0}`, w === 'K' && x.kind === 'refused' && !!x.hops.length)]));
        }
        fig.cli(out.join('\n\n'));
        if (!playing) fig.packets(steps.map((y, k) => ({ y, k })).filter(z => z.y.pkt && z.k <= i).map(({ y, k }) => ({ key: String(k), text: name(y.pkt)[0], sub: `${y.pkt.copy ? 'M' : y.pkt.data ? (y.pkt.dir === 'out' ? 'A to B' : 'B to A') : `${y.from} to ${y.to}`}${y.dropAt ? `, dropped at ${y.dropAt}` : ''}` })).reverse(), k => Dot1xMacsecPackets.build(F, steps[+k].pkt), JSON.stringify([s.pair, s.fault]));
      };
      const start = at === 'act' ? steps.findIndex(x => x.kind === 'secure') : 0;
      player.load({ duration: T, stops: steps.map((x, i) => i * ST).concat(T), lanes, axis: steps.map((x, i) => ({ t: i * ST, text: String(i + 1) })), draw }, start * ST + (at === 'act' ? ST * 0.17 : 0));
    };
    const show = () => ['pair', 'fault', 'policy'].forEach(k => { const e = $('set').querySelector(`input[name="dot1x-macsec-${k}"][value="${s[k]}"]`); if (e) e.checked = true; });
    /* Two faults exist only between switches, so each choice moves the other when they don't fit. */
    fig.set((k, v) => { s[k] = v; if (!M.NEEDS[s.fault].includes(s.pair)) { if (k === 'fault') s.pair = 'sw'; else s.fault = 'none'; } show(); load(0); player.play(); });
    load('act');
  }
}
