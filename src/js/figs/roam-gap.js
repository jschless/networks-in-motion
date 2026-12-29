/* One roam in the middle of a call. The ladder shows the messages, the lanes compare the four methods on one scale. */
{
  const M = Roam, fig = Kit.mount('roam-gap', { read: true });
  if (fig) {
    const { $, player } = fig, s = { how: 'full', where: 'new', server: 'lan' }, HOWS = Object.keys(M.METHOD), LAB = { full: '802.1X', cache: 'Cache', okc: 'OKC', ft: '11r' };
    const ladder = new Kit.Ladder($('stage'), ['AP1', 'Phone', 'AP2', 'AS'], fig.choose, { AP1: 'ap', Phone: 'host', AP2: 'ap', AS: 'host' });
    const load = at => {
      const all = Object.fromEntries(HOWS.map(how => [how, M.gap({ ...s, how })])), m = all[s.how], ev = m.ev, n = ev.length, lead = 40, U = 25, end = all.full.ms + 40, T = (end + lead) / U, x = ms => (ms + lead) / U, stop = ev[n - 1].b;
      const lanes = HOWS.map(how => { const g = all[how], on = how === s.how ? 'path' : 'done'; return { label: LAB[how], segs: [{ a: 0, b: x(0), kind: on, text: '' }, { a: x(0), b: x(g.ms), kind: 'gap', text: `${g.ms} ms` }, { a: x(g.ms), b: T, kind: on, text: how === s.how ? 'voice via AP2' : '' }] }; });
      const many = ev.find(e => !e.data && !e.pkt); lanes.push({ label: 'Frames', segs: many ? [{ a: x(many.a), b: x(many.b), kind: 'work', text: many.label }] : [], ticks: ev.filter(e => e.pkt).map(e => x((e.a + e.b) / 2)) });
      const last = p => { const t = p * U - lead; let i = 0; ev.forEach((e, k) => { if (e.a <= t + 1e-6) i = k; }); return { t, i }; };
      const draw = (p, playing) => {
        const { t, i } = last(p), e = ev[i], pos = i + Math.min(0.999, Math.max(0, (t - e.a) / (e.b - e.a)) * 0.75), seen = ev.map((o, k) => ({ o, k })).filter(z => z.k <= i && z.o.pkt).reverse();
        let key; if (!playing) key = fig.packets(seen.map(({ o, k }) => ({ key: String(k), text: o.label, sub: `${o.from} to ${o.to}` })), k => RoamPackets.MAKE[ev[+k].pkt](), JSON.stringify(s));
        ladder.update(p >= T ? [...ev, {}] : ev, pos, key); fig.say(e.note, playing);
        fig.table(Kit.table(['Method', 'Frames on air', 'Trips to AS', 'Voice gap'], HOWS.map(how => ({ sel: how === s.how, hot: how === s.how && i === n - 1, cells: [M.METHOD[how], all[how].air, all[how].trips, `about ${all[how].ms} ms`] }))) + `<p class="none">Voice packets lost so far with ${M.METHOD[s.how]}: ${Math.round(Math.max(0, Math.min(t, m.ms)) / M.VOICE)}, each way.</p>`);
        const done = i === n - 1, type = !m.ok ? '802.11i' : s.how === 'ft' ? '802.11R' : '802.11i Fast';
        fig.cli(Kit.cli('WLC1', 'show wireless client mac-address 0200.0000.0b0b mobility history', [{ text: 'Recent association history (most recent on top):' }, { text: 'AP Name  Assoc Time  Mobility Role  Dot11 Roam Type' }, ...(done ? [{ hot: true, text: `AP2      10:04:31    Local          ${type}` }] : []), ...(s.where === 'group' ? [] : [{ text: 'AP1      10:02:07    Local          N/A' }])])
          + `\n\n<b>Log of the RADIUS server AS</b>\n${m.ok || i < 7 ? 'no new login from this phone' : ev.slice(0, i + 1).some(o => o.pkt === 'rad3') ? '<mark>host/phone7.example.com, EAP-TLS, accepted, called station …:Corp on AP2</mark>' : 'host/phone7.example.com, EAP-TLS, in progress'}`);
      };
      /* A frame lasts 5 ms, so playback is stretched there. The long part runs at a steady pace. */
      const pace = p => { const { i } = last(p + 1e-6), e = ev[i], len = (e.b - e.a) / U; return i === n - 1 ? 1 : Math.min(1, len / (e.pkt ? 1.8 : 4)); };
      player.load({ duration: T, stops: [...ev.map(e => x(e.a)), x(stop)].filter(t => t <= T), lanes, axis: (s.server === 'lan' ? [0, 50, 100, 150, 200, 250] : [0, 150, 300, 450, 600, 750]).map(ms => ({ t: x(ms), text: `${ms} ms` })), draw, pace }, at === 'end' ? x(m.ms) + 1.5 : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
