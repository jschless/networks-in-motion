/* Four clients, one network name */
{
  const M = Wsec, P = WsecPackets, fig = Kit.mount('wsec-mix', { read: true });
  if (fig) {
    const { $, player } = fig, s = { mode: 'both', pmf: 'optional', td: 'off' }, ST = 1.8, IDS = Object.keys(M.CLIENT); let sel = 'N';
    const pick = id => { if (M.CLIENT[id]) { sel = id; player.pause(); player.show(); } };
    const topo = new Kit.Topology($('stage'), { nodes: { AP1: { x: 0.36, y: 0.2, ap: 1, up: 1 }, X: { x: 0.86, y: 0.2, ap: 1, up: 1 } }, hosts: IDS.map((id, i) => ({ id, x: [0.1, 0.34, 0.58, 0.86][i], y: 0.86 })), links: IDS.map(id => ({ id: 'AP1-' + id, a: 'AP1', b: id })), onNode: () => {}, onLink: l => pick(l.slice(4)), onPacket: fig.choose, linkVerb: 'Show the client on' });
    const load = at => {
      const m = M.mix(s), n = m.ev.length, T = n * ST;
      const seg = (id, f) => ({ label: id, ticks: [], segs: m.ev.flatMap((e, i) => f(e, i)) });
      const lanes = m.ok ? IDS.map(id => { const i = m.ev.findIndex(e => e.id === 'try' + id), r = m.res[id], f = m.ev.findIndex(e => e.id === 'fall' + id && e.fall); return seg(id, (e, k) => (k === i ? [{ a: (i + 0.6) * ST, b: T, kind: r.ok ? 'done' : 'gap', text: r.ok ? `${M.AKM[r.akm]}${r.pmf ? ', protected' : ''}` : 'no way in' }] : k === f ? [{ a: f * ST, b: T, kind: 'loop', text: 'pushed back to PSK' }] : [])).segs; }).map((segs, i) => { if (segs.length > 1) segs[0].b = segs[1].a; return { label: IDS[i], segs, ticks: [] }; }) : [{ label: 'AP1', segs: [{ a: 0, b: T, kind: 'gap', text: 'network not up' }], ticks: [] }];
      const draw = (t, playing) => {
        const i = Math.min(n - 1, Math.floor(t / ST + 1e-6)), e = m.ev[i], q = t >= T ? 1 : (t - i * ST) / ST, done = id => { const k = m.ev.findIndex(x => x.id === 'try' + id); return k >= 0 && (k < i || (k === i && q >= 0.6)); };
        const gone = id => m.ev.slice(0, i + 1).some(x => x.id === 'fall' + id && x.fall), links = {}, moving = [], twin = m.ev.slice(0, i + 1).some(x => x.id === 'twin');
        for (const id of IDS) { const r = m.res[id], d = done(id); links['AP1-' + id] = { cut: !m.ok || (d && !r.ok), cost: d && r.ok && !gone(id) ? M.AKM[r.akm] : '', band: d && r.ok && !gone(id), sel: id === sel }; }
        const slip = (text, from, to, a, b, x = {}) => { if (q >= a && q < b) moving.push({ kind: 'slip', key: String(i), from, to, p: 0.1 + 0.7 * ((q - a) / (b - a)), text, ...x }); };
        if (e.id === 'beacon') for (const id of IDS) slip('Beacon', 'AP1', id, 0, 0.9);
        if (e.id === 'twin') for (const id of ['E', 'N']) slip('Beacon', 'X', id, 0, 0.9);
        if (e.client && e.from && !e.fall) { slip(e.r.ok ? M.AKM[e.r.akm] : 'PSK', e.from, 'AP1', 0, 0.3); slip(e.r.ok ? 'OK' : 'No, 31', 'AP1', e.from, 0.32, 0.6); }
        if (e.fall) slip('PSK', e.from, 'X', 0, 0.9);
        topo.update({ links, nodes: { AP1: { badge: m.ok ? 'Corp' : 'not up' }, X: { badge: twin ? 'also “Corp”' : 'silent' } }, moving });
        fig.say(e.note, playing);
        fig.table(Kit.table(['Client', 'Knows', 'Joins with', 'Protected frames'], IDS.map(id => { const c = M.CLIENT[id], r = m.res[id], d = done(id); return { sel: id === sel, hot: e.client === id, cells: [`${id}, ${c.name.replace(/^[A-Z](?=[a-z])/, x => x.toLowerCase())}`, c.akm.includes(8) ? `PSK, SAE${c.h2e ? ' with H2E' : ''}` : 'PSK', !m.ok ? 'no network' : !d ? 'not yet' : gone(id) ? 'PSK, at X' : r.ok ? M.AKM[r.akm] : { akm: 'nothing fits', h2e: 'nothing fits', pmf: 'refused' }[r.why], !d ? '' : gone(id) ? 'none' : r.ok ? (r.pmf ? 'on' : 'off') : 'none'] }; })));
        if (!playing) {
          const list = m.ev.map((x, k) => ({ x, k })).filter(o => o.x.from && o.k <= i).flatMap(({ x, k }) => [...(x.r && x.from && (k < i || q >= 0.3) ? [{ key: k + 'r', text: x.r.ok ? 'Association response' : 'Refused, status 31', sub: `AP1 to ${x.from}` }] : []), { key: String(k), text: x.client ? 'Association request' : 'Beacon', sub: `${x.from} to ${x.client ? x.to || 'AP1' : 'everyone'}` }].reverse()).reverse();
          fig.packets(list, k => P.mixed(m, m.ev[parseInt(k, 10)], k.endsWith('r')), Object.values(s).join());
        }
        const r = m.res[sel], up = m.ok && done(sel) && r.ok && !gone(sel), mac = P.MAC[sel].replace(/:/g, '').replace(/(....)(?=.)/g, '$1.');
        fig.cli(Kit.cli('WLC', 'show wlan name Corp | include PMF Support', [{ text: m.ok ? `PMF Support : ${{ off: 'Disabled', optional: 'Optional', required: 'Required' }[s.pmf]}` : '(the network isn’t up)' }]) + '\n\n' + Kit.cli('WLC', `show wireless client mac-address ${mac} detail`, up ? [{ text: `Policy Type : ${r.akm === 8 ? 'WPA3' : 'WPA2'}` }, { text: `Authentication Key Management : ${M.AKM[r.akm]}`, hot: r.akm === 2 }, { text: `Protected Management Frame - 802.11w : ${r.pmf ? 'Yes' : 'No'}` }] : [{ text: `(${sel} isn’t connected${!(m.ok && done(sel)) ? ' yet' : gone(sel) ? '. It is trying X' : r.why === 'pmf' ? '. It was refused' : '. A client that never asks leaves no trace here'})` }]));
      };
      const iS = m.ev.findIndex(e => e.id === 'tryE');
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'mid' ? iS * ST + 0.35 : 0);
    };
    fig.set((k, v) => { s[k] = v; load(); player.play(); });
    load('mid');
  }
}
