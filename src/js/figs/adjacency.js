/* ---- adjacency ---- */
{
  const { ROUTERS, LINKS, spf, cutLink, adjacency, RID, nodes, hosts, names, dur, routeLines } = OspfFig;
  const { Topology, Ladder, Player, Inspector, setHTML, table, cli, choices } = Kit;
  const $ = id => document.getElementById(id);
  const fig = Kit.mount('adj');
  if (fig) {
    let pick = null, pickAt = -1;
    const player = fig.player, choose = k => { player.pause(); pick = k; pickAt = player.t; player.show(); };
    const ladder = new Ladder($('adj-stage'), ['R1', 'R2'], choose), wire = new Inspector($('adj-wire'), 'adj', choose);
    const rows = [['rid', 'Router ID'], ['net', 'Network type'], ['area', 'Area'], ['timers', 'Hello / dead'], ['mtu', 'MTU']], STEP = 1.5;
    const load = (fault, at) => {
      const m = adjacency(fault), n = m.ev.length, T = n * STEP;
      const shown = p => { const i = Math.min(n - 1, Math.floor(p / STEP)); return (p / STEP - i >= 0.6 || i === n - 1 && p >= T ? m.ev[i] : m.ev[i - 1])?.state || { R1: 'Down', R2: 'Down' }; };
      const lanes = ['R1', 'R2'].map(r => { const segs = []; let last = { a: 0, text: 'Down', kind: 'wait' };
        m.ev.forEach((e, i) => { if (e.state[r] !== last.text) { const a = (i + 0.6) * STEP; segs.push({ ...last, b: a }); last = { a, text: e.state[r], kind: e.state[r] === 'Full' ? 'done' : 'wait' }; } });
        return { label: r, segs: [...segs, { ...last, b: T }], ticks: m.ev.flatMap((e, i) => (e.to === r && !e.drop ? [(i + 0.6) * STEP] : [])) }; });
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / STEP), st = shown(p), e = m.ev[Math.floor(pos)];
        if (!playing) {
          if (Math.abs(p - pickAt) > 1e-6) pick = null;
          const list = m.ev.map((e, i) => ({ e, key: String(i) })).filter((x, i) => x.e.from && i <= pos), key = pick ?? list[list.length - 1]?.key;
          wire.show(list.map(x => ({ key: x.key, text: x.e.label, sub: `${x.e.from} to ${x.e.to}${x.e.drop ? ', dropped' : ''}` })), key, () => Packets.adjacent(m.ev[key], m.cfg, fault), fault + key);
          ladder.update(m.ev, pos, key);
        } else ladder.update(m.ev, pos);
        $('adj-say').setAttribute('aria-live', playing ? 'off' : 'polite');
        setHTML($('adj-say'), Kit.esc(e.note));
        setHTML($('adj-table'), table(['', 'R1', 'R2'], [{ cells: ['State', st.R1, st.R2] }, ...rows.map(([k, name]) => ({ hot: m.diff.includes(k), cells: [m.diff.includes(k) ? name + ' ≠' : name, m.cfg.R1[k], m.cfg.R2[k]] }))]));
        const s2 = { Down: '', Init: 'INIT', '2-Way': '2WAY', ExStart: 'EXSTART', Exchange: 'EXCHANGE', Loading: 'LOADING', Full: 'FULL' };
        const one = (r, o) => { const seen = st[r] !== 'Down';
          const role = m.cfg[r].net === 'broadcast' ? '/DROTHER' : '/  -';
          return cli(r, 'show ip ospf neighbor', seen ? [{ text: 'Neighbor ID     Pri   State           Dead Time   Address         Interface' },
            { hot: st[r] === 'Full', text: `${m.cfg[o].rid.padEnd(16)}${(m.cfg[o].net === 'broadcast' ? '1' : '0').padStart(3)}   ${(s2[st[r]] + role).padEnd(16)}00:00:38    10.0.12.${o[1]}       GigabitEthernet0/1` }] : [{ text: '(no neighbors)' }]); };
        setHTML($('adj-cli'), one('R1', 'R2') + '\n\n' + one('R2', 'R1'));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * STEP).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * STEP, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    choices($('adj-set'), (k, v) => { load(v, 0); player.play(); });
    load('mtu', 'end'); choose('3');
  }
}
