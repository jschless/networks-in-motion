/* Two PEs signal a pseudowire, and the first frames cross it */
{
  const M = L2vpn, fig = Kit.mount('l2vpn-pw', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'none', tags: 'none' }, ST = 1.5, ids = ['A', 'PE1', 'P', 'PE2', 'B'];
    const ladder = new Kit.Ladder($('stage'), ids, fig.choose, { A: 'host', B: 'host' });
    /* Labels sit on P's line, so give them a margin in the color of the stage. */
    const css = document.createElement('style'); css.textContent = '#l2vpn-pw-stage .ladder text.say{paint-order:stroke;stroke:var(--wash);stroke-width:7px;stroke-linejoin:round}'; $('stage').append(css);
    const load = at => {
      const m = M.pw(s), ev = m.ev, n = ev.length, T = n * ST, first = f => ev.findIndex(f), a = first(e => e.st.sess), up = first(e => e.st.up), dead = m.up ? -1 : ev.findIndex(e => e.state?.PE1 === 'PW down'), data = first(e => e.data);
      const lanes = [{ label: 'LDP', segs: [{ a: 0, b: a * ST, kind: 'wait', text: 'Hellos' }, { a: a * ST, b: T, kind: 'done', text: 'session up' }] }, { label: 'PW', segs: m.up ? [{ a: a * ST, b: up * ST, kind: 'wait', text: 'offers' }, { a: up * ST, b: T, kind: 'done', text: 'up' }] : [{ a: a * ST, b: dead * ST, kind: 'wait', text: 'offers' }, { a: dead * ST, b: T, kind: 'gap', text: 'down' }] }, { label: 'Frames', segs: [{ a: data * ST, b: T, kind: m.up ? 'path' : 'gap', text: m.up ? 'A and B talk' : 'lost' }] }];
      const sigs = k => ev.slice(0, k).filter(e => e.sig).map(e => e.sig), NO = ['none', 'id', 'mtu', 'type', 'cw'].indexOf(s.fault);
      const look = { mtu: 'Interface MTU', type: 'Control word and type', cw: 'Control word and type' }[s.fault], frame = e => L2vpnPackets.hop({ ...e.frame, tags: s.tags });
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = ev[i], q = p >= T - 1e-6 ? 0.999 : Math.max(0, Math.min(0.999, p / ST - i)), st = e.st, was = ev[i - 1]?.st || st;
        let key;
        if (!playing) { const list = ev.map((o, k) => ({ o, k })).filter(x => x.k <= i && (x.o.sig || x.o.frame)).reverse(); key = fig.packets(list.map(({ o, k }) => ({ key: String(k), text: o.sig ? { hello: 'Targeted Hello', map: `Label ${o.sig.m?.label} offered`, withdraw: 'Label withdrawn', release: 'Label released' }[o.sig.kind] : o.label, sub: `${o.from} to ${o.to}${o.drop ? ', dropped' : ''}` })), k => { const o = ev[+k]; return o.sig ? L2vpnPackets.sig({ ...o.sig, look }, sigs(+k), NO) : frame(o); }, JSON.stringify(s)); }
        ladder.update(p >= T ? [...ev, {}] : ev, i + q, key); fig.say(e.note, playing);
        const mine = m.cfg.PE1, far = st.got.PE1, sent = st.sent.PE1, hot = far && !was.got.PE1, cw = x => (x ? 'wanted' : 'no'), show = (x, f) => (x ? f(x) : 'no offer yet'), diff = f => hot && far && f(far) !== f(mine);
        fig.table(Kit.table(['PE1 compares', 'Its own', 'From PE2'], [{ cells: ['Pseudowire ID', mine.id, show(far, x => x.id)], hot: diff(x => x.id) }, { cells: ['Type', `${mine.type}, ${M.TYPE[mine.type]}`, show(far, x => `${x.type}, ${M.TYPE[x.type]}`)], hot: diff(x => x.type) }, { cells: ['Customer port MTU', mine.mtu, show(far, x => x.mtu)], hot: diff(x => x.mtu) }, { cells: ['Control word', cw(sent ? sent.cw : mine.cw), show(far, x => cw(x.cw))], hot: diff(x => x.cw) || (sent && was.sent.PE1 && sent.cw !== was.sent.PE1.cw) }, { cells: ['Label', sent ? sent.label : 'none', far ? far.label : 'none'], hot: hot || (!!sent !== !!was.sent.PE1) }])
          + '<h4>Room for a 1500-byte customer packet</h4>' + Kit.table(['', 'Bytes'], [{ cells: ['Tags from A', M.TAGS[s.tags].length] }, { cells: ['The core’s MPLS MTU has to be', m.need] }]));
        const line = text => ({ text }), un = far && m.reason !== 'unknown' ? far : null, rl = un ? String(un.label) : 'unassigned', bad = !m.up && i >= dead;
        fig.cli(Kit.cli('PE1', 'show mpls l2transport vc 100 detail', [line('Local interface: Gi0/0/0 up, line protocol up, Ethernet up'), { hot: st.up !== was.up || i === dead, text: `  Destination address: ${M.LO.PE2}, VC ID: 100, VC status: ${st.up ? 'up' : 'down'}` }, line(`    Output interface: ${st.up ? 'Gi0/0/1' : 'none'}, imposed label stack ${st.up ? `{${M.LSP.PE2} ${M.VC.PE2}}` : '{}'}`),
          line(`  Signaling protocol: LDP, peer ${st.sess ? `${M.LO.PE2}:0 up` : 'unknown'}`), line(`    Targeted Hello: ${M.LO.PE1}(LDP Id) -> ${M.LO.PE2}`), { hot: !!hot || (!!sent !== !!was.sent.PE1), text: `    MPLS VC labels: local ${sent ? sent.label : 'unassigned'}, remote ${rl}` }, { hot: bad && s.fault === 'mtu' && i === dead, text: `    MTU: local ${mine.mtu}, remote ${un ? un.mtu : 'unknown'}` }, line(`  Control Word: ${st.up ? (st.cw ? 'On' : 'Off') : 'not decided yet'}`)])
          + (s.fault === 'id' || s.fault === 'type' ? `\n\n<b>PE1#</b> show mpls l2transport binding\n${far ? `<mark>  Destination Address: ${M.LO.PE2},VC ID: ${far.id}</mark>\n    Local Label:  ${far.id === 100 ? `${sent.label}, VC Type: Ethernet` : 'unassigned'}\n    Remote Label: ${far.label}, VC Type: ${far.type === 4 ? 'Eth VLAN' : 'Ethernet'}` : '(no label from PE2 yet)'}` : ''));
      };
      player.load({ duration: T, stops: ev.map((e, i) => i * ST).concat(T), lanes, axis: ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; load(0); player.play(); });
    load(ST * 5.95);
  }
}
