/* What a listener in the parking lot gets from one join */
{
  const M = Wsec, P = WsecPackets, fig = Kit.mount('wsec-listen', { read: true });
  if (fig) {
    const { $, player } = fig, ST = 1.8, AIR = 1.3, s = { net: 'wpa2', secret: 'later' }; let at = null, m;
    const PL = { AP1: M.PLACE.AP1, P: M.PLACE.P }, floor = new Floor($('stage'), { size: M.FLOOR, walls: M.WALLS, onMove: (id, x, y) => { if (id !== 'L') return; at = { x, y }; load('keep'); } });
    const minus = n => `−${-n} dBm`;
    const outside = () => { if (floor.k) Kit.setHTML(floor.over, `<text x="${45 * floor.k}" y="${2.2 * floor.k + 6}" text-anchor="middle" style="font-size:13px;fill:var(--soft)">Parking lot</text>`); };
    new ResizeObserver(outside).observe($('stage'));
    const VIEW = {
      login: v => v.login || (s.net === 'ent' ? 'Not yet' : 'There is no login'),
      content: v => (v.content === null ? 'Nothing yet' : v.content === 'sealed' ? 'No, encrypted' : `Yes: ${v.content}`),
      guess: v => ({ none: s.net === 'ent' ? 'No passphrase in use' : 'There is no passphrase', notyet: 'Not with this recording', yes: 'Yes, unseen and offline', no: 'No, only live at the AP', known: 'No need, L knows it' }[v.guess]),
      later: v => (!v.data ? 'Nothing recorded yet' : v.opens ? (s.net === 'open' ? 'Always readable' : 'Readable') : 'Stays closed'),
    };
    const load = where => {
      m = M.listen({ ...s, at: at || M.PLACE.L }); const n = m.ev.length, T = n * ST;
      floor.set({ things: { AP1: { ...m.P.AP1, ap: true, note: M.NETS[s.net].ssid }, P: { ...m.P.P, note: 'laptop' }, L: { ...m.P.L, note: m.hears('AP1') || m.hears('P') ? `hears ${[m.hears('AP1') && 'AP1', m.hears('P') && 'P'].filter(Boolean).join(' and ')}` : 'hears nothing' } } }); outside();
      const lane = id => ({ label: id, segs: m.ev.flatMap((e, i) => (e.from === id ? [{ a: i * ST, b: i * ST + AIR, kind: e.id === 'dns' ? 'done' : 'work', text: M.LABEL[e.id] }] : [])), ticks: [] });
      const L = { label: 'L', ticks: [], segs: m.ev.flatMap((e, i) => { if (!e.from) return [{ a: i * ST, b: T, kind: e.view.data ? (e.view.opens ? 'done' : 'hush') : 'hush', text: e.view.data ? (e.view.opens ? 'reads it' : 'closed') : 'nothing' }]; const shut = e.id === 'dns' && e.view.content === 'sealed'; return [{ a: i * ST, b: i * ST + AIR, kind: !e.heard ? 'gap' : shut ? 'hush' : 'done', text: !e.heard ? 'misses' : shut ? 'sealed' : 'reads' }]; }) };
      const draw = (t, playing) => {
        const i = Math.min(n - 1, Math.floor(t / ST + 1e-6)), e = m.ev[i], was = i ? m.ev[i - 1].view : null, q = (t - i * ST) / AIR, v = e.view;
        floor.update(e.from && q < 1 ? [{ from: e.from, to: e.to, kind: e.id === 'dns' ? 'data' : 'ack', p: q }] : []);
        fig.say(e.note, playing);
        const row = (name, k) => ({ hot: !!was && VIEW[k](v) !== VIEW[k](was), cells: [name, VIEW[k](v)] });
        fig.table(Kit.table(['Can L', M.NETS[s.net].name], [{ cells: ['see names and addresses?', v.any ? 'Yes, always' : 'Not from here'] }, row('see who logs in?', 'login'), row('read P’s data now?', 'content'), row('check guesses alone?', 'guess'), row('read this recording?', 'later')]));
        if (!playing) { const list = m.ev.slice(0, i + 1).filter(x => x.from).reverse(); fig.packets(list.map(x => ({ key: x.id, text: M.LONG[x.id], sub: `${x.from} to ${x.id === 'beacon' ? 'everyone' : x.to}${x.heard ? '' : ', L misses it'}` })), k => P.heard(m, m.ev.find(x => x.id === k)), s.net + m.sig.AP1 + m.sig.P); }
        const up = i >= m.ev.findIndex(x => x.id === (s.net === 'open' ? 'join' : 'm3')), later = e.id === 'later';
        const F = { open: ['N/A', 'N/A', 'No'], owe: ['WPA3', 'OWE', 'Yes'], wpa2: ['WPA2', 'PSK', 'Yes'], wpa3: ['WPA3', 'SAE', 'Yes'], ent: ['WPA3', '802.1x-SHA256', 'Yes'] }[s.net];
        fig.cli(Kit.cli('WLC', 'show wireless client mac-address 0200.0000.0b0b detail', later ? [{ text: '(P left long ago. The controller never knew about L.)' }] : up ? [{ text: `Policy Type : ${F[0]}` }, { text: `Authentication Key Management : ${F[1]}`, hot: s.net === 'wpa2' }, { text: `Protected Management Frame - 802.11w : ${F[2]}` }] : [{ text: '(P isn’t connected yet)' }]));
      };
      const start = { start: 0, keep: Math.min(player.t, T), mid: m.ev.findIndex(e => e.id === 'm2') * ST + 0.7 }[where];
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes: [lane('AP1'), lane('P'), L], axis: m.ev.map((e, i) => ({ t: i * ST, text: e.id === 'later' ? 'A year on' : String(i + 1) })), draw }, start);
    };
    fig.set((k, v) => { s[k] = v; load('start'); player.play(); });
    load('mid');
  }
}
