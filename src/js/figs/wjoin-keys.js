/* The four-way handshake: a ladder, and under it what each side has. */
{
  const { shake, brief, ANONCE } = Wjoin, fig = Kit.mount('wjoin-keys', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'none' }, ST = 1.5, IDS = ['Phone', 'AP1'], other = { Phone: 'AP1', AP1: 'Phone' }, esc = Kit.esc, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const ladder = new Kit.Ladder($('stage'), IDS, fig.choose, { Phone: 'host', AP1: 'ap' }), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'topo'); svg.setAttribute('role', 'img'); $('stage').append(svg);
    /* The key tree. PMK and two random numbers make the PTK, which is cut into KCK, KEK and TK. The KEK unlocks the GTK. */
    let args = null, W = 0; const H = 214;
    const VAL = { pmk: k => k.pmk, an: k => k.an, sn: k => k.sn, kck: k => k.ptk?.kck, kek: k => k.ptk?.kek, tk: k => k.ptk?.tk, gtk: k => k.gtk };
    const tree = (now, was) => {
      args = [now, was]; if (!W) return; svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.height = H + 'px';
      const half = W / 2, pad = W < 480 ? 6 : 22, w = half - 2 * pad, third = w / 3, words = [];
      const one = (id, x0) => {
        const chip = (k, col, y, name) => { const v = VAL[k](now[id]), diff = v && VAL[k](now[other[id]]) && !same(v, VAL[k](now[other[id]])), fresh = v && !same(v, VAL[k](was[id])), x = x0 + col * third + 2, cx = x + third / 2 - 2;
          words.push(`${id} ${v ? 'has' : 'lacks'} ${name}${diff ? ', different' : ''}`);
          const fill = fresh ? 'var(--ink)' : diff ? 'url(#hatch)' : v ? 'var(--data-wash)' : 'none';
          return `<rect x="${x}" y="${y}" width="${third - 4}" height="28" rx="3" style="fill:${fill};stroke:${v ? 'var(--ink)' : 'var(--soft)'};stroke-width:1.5${v ? '' : ';stroke-dasharray:4 4'}"/><text x="${cx}" y="${y + 19}" style="font-weight:600;fill:${fresh ? 'var(--bg)' : v ? 'var(--ink)' : 'var(--soft)'}${diff && !fresh ? ';paint-order:stroke;stroke:var(--bg);stroke-width:5px' : ''}">${name}${diff ? ' ≠' : ''}</text>`; };
        const at = c => x0 + c * third + third / 2, ln = (x1, y1, x2, y2) => `<line class="base" style="stroke:var(--soft)" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`, note = (x, y, t) => `<text x="${x}" y="${y}" style="font-size:12.5px;fill:var(--soft)">${esc(t)}</text>`;
        return `<text x="${x0 + w / 2}" y="20" style="font-weight:700">What ${id} has</text>` + [0, 1, 2].map(c => ln(at(c), 58, x0 + w / 2, 80)).join('') + chip('pmk', 0, 30, 'PMK') + chip('an', 1, 30, 'ANonce') + chip('sn', 2, 30, 'SNonce')
          + [0, 1, 2].map(c => ln(x0 + w / 2, 98, at(c), 114)).join('') + `<text x="${x0 + w / 2}" y="94" style="font-weight:600;fill:${now[id].ptk ? 'var(--ink)' : 'var(--soft)'}">PTK</text>`
          + chip('kck', 0, 114, 'KCK') + chip('kek', 1, 114, 'KEK') + chip('tk', 2, 114, 'TK') + note(at(0), 156, 'proves') + note(at(1), 156, 'unlocks') + note(at(2), 156, 'encrypts') + ln(at(1), 162, at(1), 172) + chip('gtk', 1, 172, 'GTK');
      };
      svg.innerHTML = one('Phone', pad) + `<line class="base" x1="${half}" x2="${half}" y1="8" y2="${H - 8}"/>` + one('AP1', half + pad); svg.setAttribute('aria-label', words.join('; '));
    };
    new ResizeObserver(() => { const n = $('stage').clientWidth; if (n && n !== W) { W = n; if (args) tree(...args); } }).observe($('stage'));
    const load = at => {
      const m = shake(s), n = m.ev.length, T = n * ST + 0.9, none = { Phone: m.ev[0].know.Phone, AP1: m.ev[0].know.AP1 };
      const when = f => { const i = m.ev.findIndex(f); return i < 0 ? null : (i + (m.ev[i].from ? 0.6 : 0)) * ST; };
      const lanes = [...IDS.map(id => { const a = when(e => e.know[id].ptk), b = when(e => /installed/.test(e.state[id])), z = when(e => /left|out|gave up|nothing/.test(e.state[id])); return { label: id, segs: [{ a: 0, b: a ?? T, kind: 'wait', text: 'PMK only' }, ...(a === null ? [] : [{ a, b: b ?? z ?? T, kind: 'work', text: 'has keys' }]), ...(b === null ? [] : [{ a: b, b: T, kind: 'done', text: 'uses them' }]), ...(z === null ? [] : [{ a: z, b: T, kind: 'gap', text: 'failed' }])] }; }),
        { label: 'Port', segs: (o => [{ a: 0, b: o ?? when(e => e.port === 'gone') ?? T, kind: 'wait', text: 'blocked' }, ...(o === null ? [] : [{ a: o, b: T, kind: 'done', text: 'open' }])])(when(e => e.port === 'open')) }];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], c = pos - i >= (e.from ? 0.6 : 0) || p >= T || !i ? e : m.ev[i - 1], prev = c === e && i ? m.ev[i - 1].know : c === e ? none : c.know;
        const list = m.ev.map((x, k) => ({ key: String(k), x })).filter((o, k) => o.x.pkt && k <= pos).map(o => ({ key: o.key, text: o.x.label.split(':')[0], sub: `${o.x.from} to ${o.x.to}${o.x.drop ? ', lost' : ''}` })).reverse();
        let key; if (!playing) key = fig.packets(list, k => WjoinPackets.build(m, +k), s.fault, list[0]?.key);
        ladder.update(m.ev, pos, key); tree(c.know, prev); fig.say(e.note, playing);
        const row = (name, k) => { const [a, b] = IDS.map(id => VAL[k](c.know[id])), diff = a && b && !same(a, b); return { hot: IDS.some(id => !same(VAL[k](c.know[id]), VAL[k](prev[id]))), cells: [name + (diff ? ' ≠' : ''), brief(a) || 'none', brief(b) || 'none'] }; };
        fig.table(Kit.table(['Starts with', 'Phone', 'AP1'], [row('PMK', 'pmk'), row('ANonce', 'an'), row('SNonce', 'sn'), row('KCK', 'kck'), row('KEK', 'kek'), row('TK', 'tk'), row('GTK', 'gtk'), { hot: m.f === 'beacon' && c === e && c.state.Phone === 'mismatch', cells: ['Offers' + (m.f === 'beacon' ? ' ≠' : ''), ...(m.f === 'beacon' ? ['WPA2, says the beacon', 'WPA3 and WPA2'] : ['WPA2', 'WPA2'])] }]) + `<p class="none">The port is ${c.port === 'gone' ? 'gone, and so is the association' : c.port}.</p>`);
        /* The last message with a code that has arrived, checked by the side that got it. */
        const k = m.ev.findLastIndex((x, j) => x.pkt?.kind === 'key' && x.pkt.n > 1 && !x.drop && j <= pos && (j < i || pos - i >= 0.6)), q = m.ev[k], phr = m.pass[q?.to], z = q && WjoinPackets.mics(m, q.pkt, phr), can = q && c.know[q.to].ptk;
        const calc = ['PMK  = PBKDF2-SHA1(passphrase, “Corp”, 4096 rounds, 32 bytes)', 'PTK  = PRF-384(PMK, both MAC addresses, ANonce, SNonce)', '       first 16 bytes KCK, next 16 KEK, last 16 TK', 'Code = first 16 bytes of HMAC-SHA1(KCK, message with an empty code field)'];
        fig.cli(`<b>The arithmetic, done in this page</b>\n${calc.join('\n')}\n\n` + (q ? `Message ${q.pkt.n} carries  ${WjoinCrypto.hex(z.sent)}\n${can ? `${same(z.sent, z.mine) ? '' : '<mark>'}${`${q.to} computes`.padEnd(19)}${WjoinCrypto.hex(z.mine)}   ${same(z.sent, z.mine) ? 'the same' : 'different</mark>'}` : `${q.to} can’t check it before it has a KCK`}` : 'No message with a code yet.')
          + '\n\n' + Kit.cli('WLC', 'show wireless client summary', c.port === 'gone' ? [{ text: 'Number of Clients: 0' }] : [{ text: 'MAC Address    AP Name   Type ID  State' }, { hot: c === e && c.port === 'open', text: `0200.0000.000a AP1       WLAN 10  ${c.port === 'open' ? 'IP Learn' : 'Authenticating'}` }]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(4 * ST + 1);
  }
}
