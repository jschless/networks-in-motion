/* An IPv6-only host reaches an IPv4-only server */
{
  const M = V6mix, N = M.N, fig = Kit.mount('v6mix-nat64', { read: true });
  if (fig) {
    const { $, player } = fig, s = { app: 'name', host: 'plain', fault: 'none' }, ST = 1.5;
    const ladder = new Kit.Ladder($('stage'), ['DNS', 'A', 'N64', 'S'], fig.choose, { DNS: 'host', A: 'host', S: 'host' });
    const pre = $('wire').querySelector('pre'); pre.style.maxHeight = '460px'; pre.style.overflowY = 'auto'; pre.tabIndex = 0; pre.setAttribute('aria-label', 'Bytes of the packet');
    const load = at => {
      const m = M.nat64(s), ev = m.ev, n = ev.length, T = n * ST, size = k => V6mixPackets.nat64(m, k).bytes.length - 14;
      const lane = f => ev.flatMap((e, i) => { const k = f(e); return k ? [{ a: i * ST, b: (i + 1) * ST, kind: e.drop ? 'gap' : k, text: e.drop ? 'lost' : String(size(i)) }] : []; });
      const dnsSeg = []; ev.forEach((e, i) => { if (!e.pk || (e.pk.kind !== 'q' && e.pk.kind !== 'r')) return; const l = dnsSeg[dnsSeg.length - 1]; if (l && l.b === i * ST) l.b += ST; else dnsSeg.push({ a: i * ST, b: (i + 1) * ST, kind: 'done', text: 'lookup' }); });
      const lanes = [{ label: 'DNS', segs: dnsSeg }, { label: 'IPv6', segs: lane(e => e.pk && (e.pk.side === 6 || e.pk.side === 'native') && 'done') }, { label: 'IPv4', segs: lane(e => e.pk && e.pk.side === 4 && 'done') }];
      const draw = (p, playing) => {
        const end = p >= T - 1e-6, i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = ev[i], prev = ev[i - 1] || e; let key;
        if (!playing) key = fig.packets(ev.map((x, j) => ({ x, j })).filter(z => z.x.pk && z.j <= i).reverse().map(({ x, j }) => ({ key: String(j), text: x.label, sub: `${x.from} to ${x.to}, ${size(j)} bytes${x.drop ? ', lost' : ''}` })), k => V6mixPackets.nat64(m, +k), JSON.stringify(s));
        ladder.update(end ? [...ev, {}] : ev, end ? n : p / ST, key); fig.say(e.note, playing);
        const seen = ev.slice(0, i + 1), sent = seen.some(x => x.pk && x.pk.side === 6), clat = seen.some(x => x.state?.A === 'CLAT'), new6 = sent && !ev.slice(0, i).some(x => x.pk && x.pk.side === 6), new4 = e.entry && !prev.entry, src6 = (ev.find(x => x.pk && x.pk.side === 6) || { pk: {} }).pk.src;
        const col = (f6, f4) => [sent ? f6 : '', e.entry ? f4 : ''];
        fig.table('<h4>The same packet on both sides of N64</h4>' + Kit.table(['A to S', 'A to N64', 'N64 to S'], [['Header', 'IPv6, 40 bytes', 'IPv4, 20 bytes'], ['From', src6, N.out], ['To', m.s64, N.S4], ['Port', String(V6mixPackets.PORT.a), String(V6mixPackets.PORT.n)], ['TTL', '64', '63']].map(([a, x, y]) => ({ cells: [a, ...col(x, y)], hot: new6 || new4 })))
          + Kit.table(['', 'Now'], [{ cells: ['Address from DNS', s.app === 'literal' ? 'never asked' : clat && e.got === N.S4 ? N.S4 : e.got], hot: e.got !== prev.got }, { cells: ['The program sees', clat ? `IPv4, from ${N.app4}` : s.host === 'clat' ? 'IPv6 and IPv4' : 'IPv6 only'] }, { cells: ['Connection', e.ok || seen.some(x => x.open) ? 'open' : e.end ? 'failed' : 'not yet'], hot: !!e.end && !e.ok }]));
        const b = V6mixPackets.PORT, rows = e.entry ? [{ hot: new4, text: `tcp    ${`${N.S4}:80`.padEnd(22)}[${m.s64}]:80` }, { hot: new4, text: `       ${`${N.out}:${b.n}`.padEnd(22)}[${src6}]:${b.a}` }] : [];
        fig.cli(Kit.cli('N64', 'show nat64 translations', [{ text: 'Proto  Original IPv4         Translated IPv4' }, { text: '       Translated IPv6       Original IPv6' }, { text: '-'.repeat(60) }, ...rows, { text: '' }, { text: `Total number of translations: ${e.entry ? 1 : 0}` }]));
      };
      player.load({ duration: T, stops: ev.map((e, i) => i * ST).concat(T), lanes, axis: ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load('end');
  }
}
