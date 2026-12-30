/* A dual-stack host opens a page: two DNS answers, a sorted list, and a race or a wait. */
{
  const M = V6mix, fig = Kit.mount('v6mix-race', { read: true });
  if (fig) {
    const { $, player } = fig, s = { client: 'eyes', addr: 'global', fault: 'hole' }, ST = 1.5;
    const ladder = new Kit.Ladder($('stage'), ['DNS', 'A', 'S'], fig.choose, ['DNS', 'A', 'S']);
    const pre = $('wire').querySelector('pre'); pre.style.maxHeight = '460px'; pre.style.overflowY = 'auto'; pre.tabIndex = 0; pre.setAttribute('aria-label', 'Bytes of the packet');
    const WHY = { label: 'IPv4: only its labels match', precedence: 'the higher precedence' };
    const load = at => {
      const m = M.race(s), ev = m.ev, n = ev.length, T = n * ST;
      const lane = f => { const out = []; ev.forEach((e, i) => { const st = e.sock[f], k = st === 'ESTAB' ? (e.drop ? 'gap' : 'path') : st ? (ev.some(x => x.sock[f] === 'ESTAB') ? 'done' : 'gap') : null; if (!k) return; const text = k === 'path' ? 'connected' : k === 'gap' && st === 'ESTAB' ? 'stuck' : k === 'gap' ? 'no answer' : 'SYN', l = out[out.length - 1]; if (l && l.text === text && Math.abs(l.b - i * ST) < 1e-6) l.b += ST; else out.push({ a: i * ST, b: (i + 1) * ST, kind: k, text }); }); return out; };
      const lanes = [{ label: 'IPv6', segs: lane(6) }, { label: 'IPv4', segs: lane(4) }, { label: 'User', segs: m.page ? [{ a: 0, b: T - ST, kind: 'gap', text: 'waits' }, { a: T - ST, b: T, kind: 'done', text: 'page' }] : [{ a: 0, b: T, kind: 'gap', text: 'waits, with an empty page' }] }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = ev[i], prev = ev[i - 1] || e, pos = p >= T - 1e-6 ? n - 1 + 0.99 : p / ST; let key;
        if (!playing) key = fig.packets(ev.slice(0, i + 1).filter(x => x.pk).reverse().map(x => ({ key: String(x.i), text: x.label, sub: `${x.from} to ${x.to}, ${M.clock(x.t)}${x.drop ? ', lost' : ''}` })), k => V6mixPackets.race(m, +k), JSON.stringify(s));
        ladder.update(p >= T - 1e-6 ? [...ev, {}] : ev, p >= T - 1e-6 ? n : pos, key); fig.say(e.note, playing);
        const row = x => { const six = x.dst.includes(':'), known = e.known.includes(x.dst); return { cells: [known ? (six ? 'IPv6' : 'IPv4') : `${six ? 'IPv6' : 'IPv4'}, no answer yet`, x.dst, known ? `${x.srcLabel}, ${x.label}` : '', known ? String(x.precedence) : ''], hot: e.sorted && !prev.sorted && known }; };
        const list = e.sorted ? m.sort.list : [...m.sort.list].sort((a, b) => b.dst.includes(':') - a.dst.includes(':'));
        const usedNow = Object.entries(e.sock).map(([f, st]) => `IPv${f} ${st === 'ESTAB' ? 'open' : 'trying'}`).join(', ') || 'none';
        fig.table(`<h4>${e.sorted ? 'A’s list, in this order' : 'What A knows so far'}</h4>` + Kit.table(['', 'S has', 'Labels: A, S', 'Precedence'], list.map(row)) + (e.sorted && e.known.length === 2 ? `<p class="none">Decided by ${WHY[m.sort.rule]}.</p>` : '')
          + Kit.table(['', 'Now'], [{ cells: ['Clock', M.clock(e.t)], hot: i > 0 && e.t - prev.t > 900 }, { cells: ['A’s IPv6 address', m.a6] }, { cells: ['Connections', usedNow] }, { cells: ['Page', e.page ? `after ${M.clock(e.page)}, over IPv${e.via}` : 'waiting'], hot: !!e.page }]));
        const rows = Object.entries(e.sock).map(([f, st]) => { const a = m.addr(+f), b = x => (x.includes(':') ? `[${x}]` : x); return { hot: st !== prev.sock[f], text: `${st.padEnd(9)} ${`${b(a.src)}:${f === '6' ? 50006 : 50004}`.padEnd(32)} ${b(a.dst)}:80` }; });
        fig.cli(Kit.cli('A', 'ss -tn | grep :80', rows.length ? rows : [{ text: '(no connections)' }]) + (e.sorted && e.known.length === 2 ? '\n\n' + Kit.cli('A', `getent ahosts ${M.NAME} | grep STREAM`, m.sort.list.map((x, j) => ({ text: `${x.dst.padEnd(24)} STREAM${j ? '' : ` ${M.NAME}`}` }))) : ''));
      };
      player.load({ duration: T, stops: ev.map((e, i) => i * ST).concat(T), lanes, axis: ev.map((e, i) => ({ t: i * ST, text: M.clock(e.t) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load('end');
  }
}
