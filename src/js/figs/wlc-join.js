/* An AP finds and joins its controller */
{
  const { join, IP, CLOCK } = Wlc, fig = Kit.mount('wlc-join', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { learn: 'opt43', fault: 'none' }, ST = 1.5;
    /* A packet that DTLS hides has a second key, with an o at the end, for the readable copy. Both mark the same arrow. */
    const ladder = new Kit.Ladder($('stage'), ['S1', 'AP1', 'WLC'], k => fig.choose(m.ev[k].pkt.sealed ? k + 'o' : k), { S1: 'host', AP1: 'ap', WLC: 'sw' });
    const KIND = { Run: 'done', 'No address': 'gap' }, WK = { Registered: 'done', Refused: 'gap', Gone: 'gap' }; let m;
    /* The left half is empty after the first messages, so AP1’s states go there and not under the next arrow. Resizing calls update as well. */
    const plain = ladder.update; ladder.update = (...a) => { plain.apply(ladder, a); for (const e of $('stage').querySelectorAll('.st')) { e.setAttribute('x', +e.getAttribute('x') - 22); e.setAttribute('text-anchor', 'end'); } };
    const marks = ev => { let shown = ''; return ev.map((e, i) => { const nx = ev[i + 1], side = x => x && (x.from === 'S1' || x.to === 'S1'); if (i && !side(nx)) shown = e.state.AP1; return { ...e, state: { AP1: shown } }; }); };
    const load = at => {
      m = join(s); const n = m.ev.length, T = n * ST;
      const segs = (id, kind) => { const out = []; m.ev.forEach((e, i) => { const a = i ? (i + 0.6) * ST : 0, text = e.state[id], l = out[out.length - 1]; if (l && l.text === text) return; if (l) l.b = a; out.push({ a, b: T, kind: kind[text] || 'wait', text }); }); return out.filter(x => x.text); };
      const got = (id, data) => m.ev.flatMap((e, i) => (e.to === id && !e.drop && e.data === data ? [(i + 0.6) * ST] : []));
      const lanes = [{ label: 'AP1', segs: segs('AP1', KIND), ticks: got('AP1', false) }, { label: 'WLC', segs: segs('WLC', WK), ticks: got('WLC', false) }];
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], c = pos - i >= 0.6 || p >= T || !i ? e : m.ev[i - 1], was = i ? m.ev[i - 1] : e, hot = f => c === e && f(e) !== f(was);
        const list = m.ev.flatMap((x, k) => { if (!x.pkt || k > pos) return []; const sub = `${x.from} to ${x.pkt.how === 'broadcast' || x.pkt.kind === 'dhcpreq' ? 'everyone' : x.to}${x.drop ? ', dropped' : ''}`; return x.pkt.sealed ? [{ key: String(k), text: x.label, sub: sub + ', as sent' }, { key: k + 'o', text: x.label, sub: 'the same, decrypted' }] : [{ key: String(k), text: x.label, sub }]; }).reverse();
        let key; if (!playing) key = fig.packets(list, k => WlcPackets.make({ ...m.ev[parseInt(k)].pkt, opened: k.endsWith('o') }), JSON.stringify(s), list[0]?.key);
        ladder.update([...marks(m.ev), {}], pos, key === undefined ? undefined : String(parseInt(key)));
        fig.say(e.note, playing);
        const src = x => x.knows.wlc || 'nothing yet', reg = c.state.WLC;
        fig.table(Kit.table(['AP1', 'Now'], [{ hot: hot(x => x.state.AP1), cells: ['State', c.state.AP1] }, { hot: hot(x => x.knows.ip), cells: ['Address', c.knows.ip ? IP.AP1 : 'none'] }, { hot: hot(src), cells: ['Knows the controller from', src(c)] }, { hot: hot(x => x.radio), cells: ['Radios', c.radio] }])
          + '<h4>On WLC</h4>' + Kit.table(['', 'Now'], [{ cells: ['Address', m.WLC] }, { cells: ['Clock', s.fault === 'clock' ? CLOCK : 'correct'] }, { hot: hot(x => x.state.WLC), cells: ['Knows AP1 as', reg || 'never heard of it'] }]));

        const done = m.ev.slice(0, m.ev.indexOf(c) + 1), has = f => done.some(f), kind = k => done.find(x => x.pkt?.kind === k), log = [], L = (text, x) => log.push({ text, hot: x });
        if (c.knows.ip) L(`Got IP address ${IP.AP1}`);
        if (s.learn === 'opt43' && c.knows.ip) L(`Got WLC address ${m.WLC} from DHCP`);
        if (kind('dnsr')) L(s.learn === 'dns' ? `Got WLC address ${m.WLC} from DNS` : 'Could not resolve CISCO-CAPWAP-CONTROLLER.example.com', s.learn !== 'dns');
        if (c.knows.ip) L('CAPWAP State: Discovery');
        for (const x of done) if (x.pkt?.kind === 'discreq') L(`Discovery Request sent to ${x.pkt.how === 'broadcast' ? IP.ALL : m.WLC}`);
        if (kind('discresp')) L(`Discovery Response from ${m.WLC}`);
        if (kind('hello')) L('CAPWAP State: DTLS Setup');
        if (kind('alert')) L('DTLS: received a fatal alert, session closed', true);
        if (kind('finished')) L('DTLS connection created successfully');
        if (kind('joinreq')) L('CAPWAP State: Join'); if (kind('joinresp')) L(`Join Response from ${m.WLC}`);
        if (kind('cfgreq')) L('CAPWAP State: Configure');
        if (s.fault === 'country' && kind('chgreq')) L('Country domain mismatch detected. Setting 1 radio down', true);
        if (m.end === 'data' && c === m.ev[n - 1]) L('Failed to receive data keep-alive', true);
        if (c.state.AP1 === 'Run') { L('CAPWAP State: Run'); L('AP has joined controller WLC', !c.radio.startsWith('2.4')); }
        if (done.length === n && c.state.AP1 === 'Discovery') L('CAPWAP State: Discovery', true);
        if (!log.length) L('Waiting for an address');
        const acl = !m.near && (s.fault === 'ctl' || s.fault === 'data') ? [Kit.cli('R1', 'show ip access-lists FROM-APS', [{ text: 'Extended IP access list FROM-APS' }, { hot: c.hits > 0, text: `    10 deny udp any any eq ${s.fault === 'ctl' ? 5246 : 5247}${c.hits ? ` (${c.hits} match)` : ''}` }, { text: '    20 permit ip any any' }])] : [];
        const joined = reg === 'Registered', fail = { clock: ['Not Joined', 'DTLS handshake'], data: ['Not Joined', 'Run'] }[m.end], ended = fail && ['Refused', 'Gone'].includes(reg);
        const summary = reg && reg !== 'DTLS setup' ? [{ text: 'Ethernet MAC    AP Name   IP Address      Status       Last failure phase' }, { hot: hot(x => x.state.WLC), text: `0200.0000.a101  ${(reg === 'Seen' || reg === 'Refused' ? 'NA' : 'AP1').padEnd(10)}${IP.AP1.padEnd(16)}${(ended ? fail[0] : reg === 'Seen' ? 'Not Joined' : 'Joined').padEnd(13)}${ended ? fail[1] : 'NA'}` }] : [{ text: reg ? '(session being set up)' : '(no entry for AP1)' }];
        const slots = joined ? '\n\n' + Kit.cli('WLC', 'show ap summary', [{ text: 'AP Name   Slots  Model     IP Address      State' }, { text: `AP1       2      EX-AP-1   ${IP.AP1.padEnd(16)}Registered` }]) + '\n\n' + Kit.cli('WLC', 'show ap dot11 5ghz summary', [{ text: 'AP Name   Slot  Admin State  Oper State' }, { hot: m.end === 'country', text: `AP1       1     Enabled      ${m.end === 'country' ? 'Down' : 'Up'}` }]) : '';
        fig.cli([...acl, Kit.cli('WLC', 'show wireless stats ap join summary', summary) + slots, `<b>AP1 console</b>\n${log.map(l => (l.hot ? `<mark>${Kit.esc(l.text)}</mark>` : Kit.esc(l.text))).join('\n')}`].join('\n\n'));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(4 * ST + 1.4);
  }
}
