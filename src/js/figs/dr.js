/* DR election */
{
  const { election, pairState, RS } = Segment, { Topology } = Kit, fig = Kit.mount('dr', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 2, s = { scene: 'boot', look: 'R1', pri: { R1: 1, R2: 1, R3: 1, R4: 1 } }, id = r => Array(4).fill(r[1]).join('.');
    let ev;
    const topo = new Topology($('stage'), { nodes: { R1: { x: 0.2, y: 0.24, up: 1 }, R2: { x: 0.2, y: 0.76 }, R3: { x: 0.8, y: 0.24, up: 1 }, R4: { x: 0.8, y: 0.76 } }, hosts: [{ id: 'SW', x: 0.5, y: 0.5 }],
      links: RS.map(r => ({ id: r + '-SW', a: r, b: 'SW' })), onNode: r => { s.look = r; label(); player.show(); }, onPacket: fig.choose });
    const label = () => { $('who').textContent = `Priority of ${s.look}`; $('pri').value = s.pri[s.look]; };
    const role = (r, e) => (!e.alive.includes(r) ? 'off' : e.dr === r ? 'DR' : e.bdr === r ? 'BDR' : e.dr ? 'DROther' : 'waiting');
    const load = at => {
      ev = election(s.scene, s.pri); const T = ev.length * ST;
      const lanes = RS.map(r => { const segs = []; ev.forEach((e, i) => { const t = role(r, e), p = segs[segs.length - 1]; if (p && p.text === t) p.b = (i + 1) * ST; else segs.push({ a: i * ST, b: (i + 1) * ST, text: t, kind: { off: 'gap', DR: 'work', BDR: 'done', DROther: 'wait', waiting: 'wait' }[t] }); }); return { label: r, segs }; });
      const draw = (p, playing) => {
        const i = Math.min(ev.length - 1, Math.floor(p / ST)), e = ev[i], q = (p - i * ST) / ST, v = { links: {}, nodes: {}, moving: [] };
        RS.forEach(r => { const t = role(r, e); v.nodes[r] = { sel: r === s.look, badge: t, tone: { DR: 'told', BDR: 'done' }[t] || '' }; v.links[r + '-SW'] = { cut: t === 'off' }; });
        if (q < 0.8 && p < T) e.hello.forEach(r => { const u = q / 0.8, m = { kind: 'slip', key: i + '.' + r, text: 'Hello', short: 'Hi' };
          if (u < 0.5) v.moving.push({ ...m, from: r, to: 'SW', p: 0.2 + u * 1.3 }); else e.alive.filter(x => x !== r).forEach(x => v.moving.push({ ...m, from: 'SW', to: x, p: 0.15 + (u - 0.5) * 1.3 })); });
        topo.update(v); fig.say(e.note, playing);
        const L = s.look, on = e.alive.includes(L), st = r => (!e.alive.includes(r) ? (e.alive.length < 4 && i && ev[i - 1].alive.includes(r) ? 'still listed' : 'not seen') : pairState(L, r, e));
        fig.table(Kit.table(['Router', 'Priority', 'Role', `State on ${L}`], RS.map(r => ({ sel: r === L, hot: i > 0 && role(r, e) !== role(r, ev[i - 1]), cells: [r, s.pri[r], role(r, e), r === L || !on ? '–' : st(r)] }))));
        fig.cli(Kit.cli(L, 'show ip ospf neighbor', !on ? [{ text: '(powered off)' }] : [{ text: 'Neighbor ID     Pri   State           Dead Time   Address         Interface' }, ...RS.filter(r => r !== L && e.alive.includes(r)).map(r => ({
          text: `${id(r).padEnd(16)}${String(s.pri[r]).padStart(3)}   ${(st(r) === 'Full' ? 'FULL/' : '2WAY/').concat(role(r, e) === 'waiting' ? 'DROTHER' : role(r, e).toUpperCase()).padEnd(16)}00:00:3${r[1]}    10.1.0.${r[1]}        GigabitEthernet0/1` }))]));
        if (!playing) fig.packets(e.hello.map(r => ({ key: i + '.' + r, text: 'Hello', sub: `from ${r}` })), k => { const [n, r] = k.split('.'); return Packets.drHello(r, ev[n], s.pri); }, s.scene + JSON.stringify(s.pri));
      };
      player.load({ duration: T, stops: ev.map((e, i) => i * ST).concat(T), lanes, axis: ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { if (k === 'scene') { s.scene = v; load(0); player.play(); } });
    const setPri = n => { s.pri[s.look] = Math.max(0, Math.min(255, Math.round(n) || 0)); label(); load(0); player.play(); };
    $('pri').onchange = () => setPri(+$('pri').value); $('less').onclick = () => setPri(0); $('more').onclick = () => setPri(255);
    label(); load('end');
  }
}
