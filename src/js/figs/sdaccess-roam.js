/* A device moves to another edge while somebody keeps sending to it */
{
  const { RLOC, HOST, roam } = Sdaccess, fig = Kit.mount('sdaccess-roam', { read: true });
  if (fig) {
    const { $, player } = fig, s = { what: 'normal', to: 'edge' }, ST = 1.8, line = text => ({ text }), box = {};
    for (const T of ['E3', 'B1']) { const d = document.createElement('div'); $('stage').append(d); box[T] = { d, ladder: new Kit.Ladder(d, ['E1', 'CP1', 'E2', T], fig.choose, { E1: 'sw', CP1: 'sw', E2: 'sw', [T]: 'sw' }) }; }
    const load = at => {
      const m = roam(s), n = m.ev.length, T = n * ST + 0.6, who = m.T; for (const k in box) box[k].d.hidden = k !== who;
      const seg = (pick, first) => { const out = []; m.ev.forEach((e, i) => { const v = pick(e, i), a = i ? (i + 0.6) * ST : 0, l = out[out.length - 1]; if (l && l.text === v[0]) return; if (l) l.b = a; out.push({ a, b: T, text: v[0], kind: v[1] }); }); return out; };
      const say = b => (b === 'E1' ? ['E1, old', 'wait'] : b === 'E2' ? ['E2', 'done'] : ['nothing', 'gap']);
      let up = true; const reach = m.ev.map((e, i) => { if (!e.from && i === 1) up = false; if (e.got) up = true; return up; });
      const lanes = [{ label: 'CP1', segs: seg((e, i) => (i ? say(e.belief.CP1) : ['E1', 'done'])) }, { label: who, segs: seg((e, i) => (i ? say(e.belief[who]) : ['E1', 'done'])) }, { label: 'A gets', segs: seg((e, i) => (reach[i] ? ['data', 'path'] : ['nothing', 'gap'])) }];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], done = pos - i >= 0.6 || !i || p >= T, st = done ? e : m.ev[i - 1], old = i ? m.ev[i - 1] : e;
        const seen = m.ev.map((x, k) => ({ x, k })).filter(o => o.k <= i && o.x.from).reverse(); let key;
        if (!playing) key = fig.packets(seen.map(({ x, k }) => ({ key: String(k), text: x.data ? 'Ping, VNI 4099' : x.label === 'SMR' ? 'Solicit-Map-Request' : x.label === 'publication' ? 'Map-Notify, publication' : x.label, sub: `${x.from} to ${x.to}${x.drop ? ', lost' : ''}` })), k => { const x = m.ev[k]; return x.data ? SdaccessPackets.flow(who, x.to) : SdaccessPackets.last(x.pkt); }, JSON.stringify(s));
        box[who].ladder.update(m.ev, pos, key); fig.say(e.note, playing);
        const b = st.belief, o = old.belief, word = k => (k === 'E1' ? { port: 'on my port', away: 'gone', off: 'no power' }[b.E1] : k === 'E2' ? (b.E2 ? 'on my port' : 'nothing') : b[k] ? `behind ${b[k]}` : 'unknown'), true_ = i ? 'E2' : 'E1';
        fig.table(Kit.table(['Who', 'What it knows about A'], ['E1', 'CP1', 'E2', who].map(k => ({ hot: done && i > 0 && b[k] !== o[k], cells: [k, word(k) + ((k === who || k === 'CP1') && b[k] && b[k] !== true_ ? ', wrong' : '')] }))) + `<p class="none">A is on ${true_}. Packets lost so far in this picture: ${st.lost}.</p>`);
        const c = b[who], cp = b.CP1;
        fig.cli(Kit.cli(who, `show lisp instance-id 4099 ipv4 map-cache ${HOST.A.ip}`, c ? [{ hot: c !== o[who] && done, text: `${HOST.A.ip}/32, uptime: ${c === 'E1' ? '03:12:40' : '00:00:01'}, expires: ${who === 'B1' ? 'never, via pub-sub' : `${c === 'E1' ? '20:47:20' : '23:59:59'}, via map-reply`}, complete` }, line('  Locator      Uptime    State  Pri/Wgt     Encap-IID'), line(`  ${RLOC[c].padEnd(12)} ${c === 'E1' ? '03:12:40' : '00:00:01'}  up      10/10        -`)] : [{ hot: true, text: `(the only locator, ${RLOC.E1}, is unreachable)` }])
          + '\n\n' + Kit.cli('CP1', 'show lisp site', [line('Site Name      Last      Up     Who Last             Inst     EID Prefix'), { hot: done && cp !== o.CP1, text: `campus         00:00:01  yes#   ${(RLOC[cp] + ':4342').padEnd(21)}4099     ${HOST.A.ip}/32` }]));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(6.7 * ST);
  }
}
