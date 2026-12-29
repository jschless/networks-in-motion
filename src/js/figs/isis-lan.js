/* Flooding on a LAN with a DIS, and on a point-to-point link */
{
  const M = Isis, P = IsisPackets, RS = ['R1', 'R2', 'R3'], fig = Kit.mount('isis-lan', { read: true });
  if (fig) {
    const { $, player } = fig, s = { link: 'lan', event: 'loss', pri: { R1: 64, R2: 64, R3: 64 }, look: 'R2', tune: 'R2' }, FLY = 1.1, v2 = n => '0x' + n.toString(16).padStart(2, '0');
    const pane = { lan: document.createElement('div'), p2p: document.createElement('div') }; $('stage').append(pane.lan, pane.p2p);
    const click = r => { if (!RS.includes(r)) return; s.look = s.tune = r; label(); player.show(); };
    const topo = {
      lan: new Kit.Topology(pane.lan, { nodes: { S1: { x: 0.5, y: 0.42, sw: 1, up: 1 }, R1: { x: 0.16, y: 0.24, up: 1 }, R2: { x: 0.84, y: 0.24, up: 1 }, R3: { x: 0.5, y: 0.84 } }, links: RS.map(r => ({ id: r + '-S1', a: r, b: 'S1' })), onNode: click, onPacket: fig.choose }),
      p2p: new Kit.Topology(pane.p2p, { nodes: { R1: { x: 0.18, y: 0.45 }, R2: { x: 0.82, y: 0.45 } }, links: [{ id: 'R1-R2', a: 'R1', b: 'R2' }], onNode: click, onPacket: fig.choose }) };
    const label = () => { $('who').textContent = `Priority of ${s.tune}`; $('pri').value = s.pri[s.tune]; };
    const NAME = { hello: 'Hello', csnp: 'CSNP', psnp: 'PSNP' }, name = e => (e.kind === 'lsp' ? 'LSP ' + e.key : e.kind === 'purge' ? 'Purge ' + e.key : NAME[e.kind]), brief = e => (e.kind === 'lsp' ? e.key : e.kind === 'purge' ? 'Purge' : NAME[e.kind]);
    const load = at => {
      const L = s.link === 'lan', m = M.lan(s), T = m.end, on = m.on; if (!on.includes(s.look)) s.look = 'R2';
      pane.lan.hidden = !L; pane.p2p.hidden = L;
      const role = m.disLog.map((d, i) => ({ a: d.t, b: m.disLog[i + 1]?.t ?? T, kind: d.gone ? 'gap' : 'work', text: d.gone ? 'nobody' : d.id })), of = k => m.log.filter(e => k.includes(e.kind)).map(e => e.t);
      const old = m.log.find(e => e.lost.length), fix = old && m.log.find(e => e.again);
      const lanes = [...(L ? [{ label: 'DIS', segs: role }] : []), { label: 'Hellos', segs: [], ticks: of(['hello']) }, { label: 'Lists', segs: [], ticks: of(['csnp', 'psnp']) }, { label: 'LSPs', segs: [], ticks: of(['lsp', 'purge']) },
        ...(old ? [{ label: 'Map ' + old.lost[0], segs: [{ a: 0, b: old.t, kind: 'done', text: 'current' }, { a: old.t, b: fix.t + 0.6, kind: 'gap', text: 'out of date' }, { a: fix.t + 0.6, b: T, kind: 'done', text: 'current' }] }] : [])];
      const draw = (t, playing) => {
        const v = { links: {}, nodes: {}, moving: [] }, d = m.dis(t), pri = m.pri(t);
        on.forEach(r => { const up = m.alive(r, t), is = d.id === r && !d.gone; v.nodes[r] = { sel: r === s.look, tone: is ? 'told' : up ? 'done' : '', badge: !up ? 'off' : L ? `${is ? 'DIS, ' : ''}${pri[r]}` : '' }; if (L) v.links[r + '-S1'] = { cut: !up }; });
        if (t < T) m.log.forEach((e, i) => { const u = (t - e.t) / FLY; if (u < 0 || u >= 1) return; const x = { kind: 'slip', key: 'm' + i, text: name(e), short: brief(e) };
          if (!L) { const o = e.to[0]; if (e.lost.length && u > 0.7) v.moving.push({ kind: 'dot', lost: true, from: e.from, to: o, p: 0.72 }); else v.moving.push({ ...x, from: e.from, to: o, p: 0.2 + u * 0.62 }); return; }
          if (u < 0.45) v.moving.push({ ...x, from: e.from, to: 'S1', p: 0.34 + u * 0.8 }); else e.to.forEach(o => { const q = (u - 0.45) / 0.55; if (e.lost.includes(o) && q > 0.55) v.moving.push({ kind: 'dot', lost: true, from: 'S1', to: o, p: 0.62 }); else v.moving.push({ ...x, from: 'S1', to: o, p: 0.3 + q * 0.42 }); }); });
        topo[s.link].update(v); fig.say(m.note(t), playing);
        const base = m.db('R1', 0), dbs = Object.fromEntries(on.map(r => [r, m.db(r, t)])), keys = [...new Set(on.flatMap(r => Object.keys(dbs[r])))].sort(), live = on.filter(r => m.alive(r, t));
        fig.table(Kit.table(['LSP', ...on], keys.map(k => ({ hot: live.some(r => dbs[r][k] !== dbs[live[0]][k]) || live.some(r => m.fresh(r, k, t)), cells: [k + '-00', ...on.map(r => (!m.alive(r, t) ? 'off' : dbs[r][k] === undefined ? 'none' : v2(dbs[r][k])))] })))
          + `<p class="none">The version that each router holds. ${L ? `${d.id}.01 describes the LAN.` : 'No LSP describes the link.'}</p>`);
        const r = s.look;
        if (!m.alive(r, t)) fig.cli(Kit.cli(r, 'show isis neighbors', [{ text: '(powered off)' }]));
        else {
          const hold = x => { const h = m.log.filter(e => e.from === x && e.kind === 'hello' && e.t <= t + 1e-6).pop(), h0 = h || { t: x === m.D ? 0.2 - M.DISHOLD / 3 : -5, hold: x === m.D ? M.DISHOLD : M.HOLD }, every = h0.hold / 3; let left = h0.t + h0.hold - t; if (m.alive(x, t)) while (left < h0.hold - every) left += every; return Math.max(0, Math.floor(left)); };
          const seen = m.sees(r, t), dn = m.dis(t).id;
          fig.cli(Kit.cli(r, 'show isis neighbors', [{ text: 'System Id       Type Interface     IP Address      State Holdtime Circuit Id' }, ...seen.map(x => ({ text: `${x.padEnd(16)}L2   Gi0/0         10.0.10.${x[1].padEnd(8)}UP    ${String(hold(x)).padEnd(9)}${L ? dn + '.01' : '01'}` }))])
            + '\n\n' + Kit.cli(r, 'show isis database level-2', [{ text: 'IS-IS Level-2 Link State Database:' }, { text: 'LSPID                 LSP Seq Num  LSP Checksum  LSP Holdtime/Rcvd      ATT/P/OL' },
              ...Object.keys(dbs[r]).sort().map(k => ({ hot: m.fresh(r, k, t), text: `${(k + '-00').padEnd(20)}${k.startsWith(r + '.') ? '*' : ' '} 0x${dbs[r][k].toString(16).padStart(8, '0').toUpperCase()}   0x${P.checksum(P.lanLsp(m, k, dbs[r][k])).toString(16).padStart(4, '0').toUpperCase()}                1180/${k.startsWith(r + '.') ? '*   ' : '1199'}         0/0/0` }))]));
        }
        if (!playing) { const list = m.log.map((e, i) => ({ e, i })).filter(x => x.e.t <= t + 1e-6).slice(-9).reverse(), news = list.find(x => x.e.kind !== 'hello') || list[0];
          fig.packets(list.map(({ e, i }) => ({ key: 'm' + i, text: name(e), sub: `${e.from} to ${L ? 'the LAN' : e.to[0]}, ${e.t.toFixed(1)} s${e.lost.length ? `, ${L ? `${e.lost[0]} misses it` : 'lost'}` : ''}` })), k => P.lan(m, m.log[+k.slice(1)]), JSON.stringify([s.link, s.event, s.pri]), news && 'm' + news.i); }
      };
      const axis = []; for (let x = 0; x <= T; x += 5) axis.push({ t: x, text: x ? x + ' s' : '0' });
      player.load({ duration: T, stops: [...m.notes.map(n => n.t), T], lanes, axis, draw }, at);
    };
    const check = (k, v) => { const e = $('set').querySelector(`input[name="isis-lan-${k}"][value="${v}"]`); if (e) e.checked = true; s[k] = v; }, again = () => { load(0); player.play(); };
    fig.set((k, v) => { if (!(k in s) || k === 'pri') return; s[k] = v; if (k === 'link' && v === 'p2p' && ['dead', 'raise'].includes(s.event)) check('event', 'loss'); if (k === 'event' && ['dead', 'raise'].includes(v)) check('link', 'lan'); again(); });
    const setPri = n => { s.pri[s.tune] = Math.max(0, Math.min(117, Math.round(n) || 0)); check('link', 'lan'); label(); again(); };
    $('pri').onchange = () => setPri(+$('pri').value); $('less').onclick = () => setPri(s.pri[s.tune] - 10); $('more').onclick = () => setPri(s.pri[s.tune] + 10);
    label(); load(13);
  }
}
