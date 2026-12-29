/* Six APs, and who holds back for whom */
{
  const M = Rf, R = Radio, P = RfPackets, fig = Kit.mount('rf-plan', { read: true });
  if (fig) {
    const { $, player } = fig, s = { band: 2.4, set: 'four', dfs: 'no', width: 20, power: 14 }, ST = 2, EAR = { x: 40, y: 22 }; let places = {}, chan = {}, sel = 'AP3', v, strip = null, mode = '', live = null;
    const choose = id => { if (sel === id) return; sel = id; label(); player.show(); };
    const floor = new Floor($('stage'), { size: M.FLOOR, walls: M.FW, onMove: (id, x, y) => { places[id] = { x, y }; sel = id; load(player.t); } });
    floor.svg.addEventListener('pointerdown', e => { const g = e.target.closest('[data-id]'); if (g) { player.pause(); choose(g.dataset.id); } });
    floor.svg.addEventListener('focusin', e => { const g = e.target.closest('[data-id]'); if (g) choose(g.dataset.id); });
    /* A narrow floor drops the notes under the APs, but here the channel is the point. */
    const paint = floor.set; floor.set = function (view) { paint.call(this, view); if (!this.k) return; const k = this.k; this.over.innerHTML = this.w < 480 ? Object.values(view.things).map(o => `<text x="${o.x * k}" y="${o.y * k + 35}" text-anchor="middle" style="font-size:13px;font-weight:600;paint-order:stroke;stroke:var(--bg);stroke-width:4px">${Kit.esc(o.note)}</text>`).join('') : ''; };
    /* The sender's reach is filled and its outline is strong. At the end all outlines are equal. */
    floor.update = function () { if (!this.k || !this.view) return; Kit.setHTML(this.heard, live ? `<path class="ack" d="${this.shape[live]}"/>` : ''); [...this.edge.children].forEach((e, i) => (e.style.opacity = !live || M.IDS[i] === live ? 1 : 0.3)); };
    const list = () => (s.band === 2.4 ? Array.from({ length: 11 }, (_, i) => M.two4(i + 1)) : M.channels(s.band, { set: s.dfs, width: s.width }));
    const label = () => { $('who').textContent = `${sel}’s channel`; $('ch').textContent = v.c[sel].ch; };
    const turn = d => { const l = list(), i = l.findIndex(c => c.ch === v.c[sel].ch); chan[sel] = l[(i + d + l.length) % l.length]; load(M.IDS.indexOf(sel) * ST + 1.5); };
    $('less').onclick = () => turn(-1); $('more').onclick = () => turn(1);
    const hide = () => { for (const [k, on] of [['only24', s.band === 2.4], ['only5', s.band === 5], ['wide', s.band !== 2.4]]) $(k).style.display = on ? '' : 'none'; };
    /* 2.4 GHz is drawn to scale. In the other bands the strip shows one box for each block. */
    const bandOf = () => {
      const want = v.band === 2.4 ? '2.4' : 'blocks'; if (mode !== want) { strip?.svg.remove(); mode = want; strip = new Band($('stage'), v.band === 2.4 ? { lo: 2398, hi: 2476, marks: [] } : []); }
      if (v.band === 2.4) { const used = [...new Set(M.IDS.map(i => v.c[i].ch))].sort((a, b) => a - b); strip.list.marks = used.map(c => ({ at: 2407 + 5 * c, text: String(c) })); }
      else { const all = list().map(c => c.ch); strip.list = all.length <= 9 ? all : [...new Set(M.IDS.map(i => v.c[i].ch))].sort((a, b) => a - b); }
      return on => strip.update(M.IDS.map(id => ({ id, span: v.band === 2.4 ? [v.c[id].mhz - 10, v.c[id].mhz + 10] : [v.c[id].ch, v.c[id].ch], on: on === id ? 'ack' : undefined })));
    };
    const LEVEL = p => 1 + Math.round((23 - p) / 3), WORD = { waits: 'waits', energy: 'waits', noise: 'noise' };
    const load = at => {
      v = M.plan({ band: s.band, set: s.band === 5 ? s.dfs : s.set, width: s.width, power: s.power, chan, places }); hide(); label(); const T = 7 * ST, show = bandOf(), things = {};
      for (const id of M.IDS) things[id] = { ...v.P[id], ap: true, note: `ch ${v.c[id].ch}` }; floor.set({ things });
      const lanes = M.IDS.map((id, i) => ({ label: id, segs: M.IDS.flatMap((o, j) => { const k = o === id ? 'sends' : WORD[v.pairs[id + o].kind]; return k ? [{ a: j * ST, b: (j + 1) * ST, text: k, kind: { sends: 'work', waits: 'wait', noise: 'gap' }[k] }] : []; }) }));
      const draw = (t, playing) => {
        const i = Math.min(6, Math.floor(t / ST + 1e-6)), a = M.IDS[i];
        /* A beacon is for everybody, so it has no beam. */
        live = a; floor.update();
        show(a); fig.say(M.sayPlan(v, i), playing);
        const names = (id, ks) => M.IDS.filter(o => o !== id && ks.includes(v.pairs[id + o].kind)).join(', ') || 'nobody';
        fig.table(Kit.table(['AP', 'Channel', 'Waits for', 'Noise from'], M.IDS.map(id => ({ hot: id === a, sel: id === sel, cells: [id, v.c[id].ch, names(id, ['waits', 'energy']), names(id, ['noise'])] })))
          + Kit.table(['The whole floor', ''], [{ cells: ['APs that can send at once', `${v.together} of 6`], hot: i === 6 }, { cells: ['Phone hears AP at −67 dBm', `${v.good}%`] }, { cells: ['AP hears phone at −67 dBm', `${v.back}%`] }, { cells: ['Rough total speed', `${v.carry.toLocaleString('en-US')} Mb/s`], hot: i === 6 }]));
        const seen = M.IDS.slice(0, i + 1).map(id => ({ id, sig: R.rssi(v.P[id], EAR, M.FW) })).reverse();
        if (!playing) fig.packets(seen.map(x => ({ key: x.id, text: `Beacon from ${x.id}`, sub: `channel ${v.c[x.id].ch}, ${M.dbm(x.sig)}` })), k => P.beacon({ ap: k, band: v.band, chan: v.c[k], power: v.power, signal: seen.find(x => x.id === k).sig, seq: 40 + M.IDS.indexOf(k) }), JSON.stringify([s, places, Object.values(chan)]), a);
        const parts = c => Array.from({ length: c.width / 20 }, (_, n) => c.lo + 4 * n), G = { 2.4: '24ghz', 5: '5ghz', 6: '6ghz' }[v.band];
        fig.cli(Kit.cli('WLC', `show ap dot11 ${G} summary`, [{ text: 'AP Name  Oper State  Channel              Width  Txpwr' }, ...M.IDS.map(id => { const c = v.c[id], p = parts(c); return { hot: id === a, text: `${id.padEnd(9)}Up          ${`(${[c.ch, ...p.filter(x => x !== c.ch)].join(',')})${chan[id] ? '' : '*'}`.padEnd(21)}${String(c.width).padEnd(7)}${LEVEL(v.power)}/8 (${v.power} dBm)` }; })]));
      };
      player.load({ duration: T, stops: [0, 1, 2, 3, 4, 5, 6, 7].map(n => n * ST), lanes, axis: M.IDS.map((id, n) => ({ t: n * ST, text: `${id} sends` })).concat({ t: 6 * ST, text: 'Sum' }), draw }, at === 'start' ? 0 : at);
    };
    fig.set((k, x) => { s[k] = k === 'band' || k === 'width' || k === 'power' ? +x : x; if (k !== 'power') chan = {}; load('start'); player.play(); });
    load(2 * ST + 1.5);
  }
}
