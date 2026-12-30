/* An edge router joins the overlay */
{
  const { join, SITE, CTRL, ORG } = Sdwan, fig = Kit.mount('sdwan-join', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'none' }, ST = 1.7, WHO = { VAL: 'Validator', MGR: 'Manager', CTL: 'Controller' };
    const ladder = new Kit.Ladder($('stage'), ['E1', 'VAL', 'MGR', 'CTL'], fig.choose, { VAL: 'sw', MGR: 'sw', CTL: 'sw' });
    const load = at => {
      const m = join(s.fault), n = m.ev.length, T = n * ST + 0.6, KIND = { up: 'done', connect: 'wait', tear_down: 'gap' };
      const lanes = ['VAL', 'MGR', 'CTL'].map(x => { const segs = []; m.ev.forEach((e, i) => { const c = e.conn[x], a = i ? (i + 0.6) * ST : 0, l = segs[segs.length - 1]; if (l && l.text === c) return; if (l) l.b = a; segs.push({ a, b: T, kind: KIND[c], text: c }); }); return { label: x, segs: segs.filter(z => z.text).map(z => ({ ...z, text: { tear_down: 'ended', connect: 'opening' }[z.text] || z.text })) }; });
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), done = pos - i >= 0.6 || p >= T - 0.01, e = m.ev[i], was = m.ev[i - 1] || { ...e, conn: { VAL: '', MGR: '', CTL: '' }, port: e.port, nat: false, config: 'bootstrap only', omp: 'no', error: '' }, c = done ? e : was;
        const list = m.ev.map((x, k) => ({ x, k })).filter(o => o.x.pkt && o.k <= i).reverse().flatMap(({ x, k }) => { const sub = `${x.from} to ${x.to}${x.drop ? ', lost' : ''}`, one = { key: String(k), text: x.label, sub }; return x.pkt[0] === 'hello' && !x.drop ? [{ ...one, sub: 'as E1 sends it' }, { key: k + 'n', text: x.label, sub: 'as VAL gets it, after NAT' }] : [one]; });
        const make = key => { const [kind, ...a] = m.ev[parseInt(key, 10)].pkt; return kind === 'hello' ? SdwanPackets.hello(a[0], key.endsWith('n')) : kind === 'server' ? SdwanPackets.server() : SdwanPackets.sealed(...a); };
        let key; if (!playing) key = fig.packets(list, make, s.fault);
        ladder.update(m.ev, pos, key); fig.say(e.note, playing);
        const h = f => done && i > 0 && f(e) !== f(was);
        fig.table(Kit.table(['Session to', 'State'], ['VAL', 'MGR', 'CTL'].map(x => ({ hot: h(z => z.conn[x]), cells: [WHO[x], { '': c.done && x === 'VAL' ? 'closed' : 'none', connect: 'opening', up: 'up', tear_down: 'ended' }[c.conn[x]]] })))
          + '<h4>What E1 knows</h4>' + Kit.table(['', 'Now'], [{ hot: s.fault === 'org' && !!c.error, cells: ['Organization', s.fault === 'org' ? 'example-net 4712' : ORG] }, { hot: s.fault === 'udp' && h(z => z.port), cells: ['Source port', c.port] }, { hot: h(z => z.nat), cells: ['Public address', c.nat ? `${SITE.E1.pub}, port ${SITE.E1.pubPort}` : 'unknown'] }, { hot: h(z => z.config), cells: ['Configuration', c.config] }, { hot: h(z => z.omp), cells: ['OMP', c.omp === 'yes' ? 'up' : 'none'] }]));
        const line = x => `${CTRL[x].cli.padEnd(8)} dtls  ${CTRL[x].sys.padEnd(12)} ${CTRL[x].ip.padEnd(11)} 12346  biz-internet  `, rows = ['MGR', 'CTL', 'VAL'].filter(x => c.conn[x] === 'up' || c.conn[x] === 'connect');
        fig.cli(Kit.cli('E1', 'show sdwan control connections', [{ text: 'PEER     PEER  PEER         PEER                                 ' }, { text: 'TYPE     PROT  SYSTEM IP    PUBLIC IP   PORT   LOCAL COLOR   STATE' }, ...(rows.length ? rows.map(x => ({ hot: h(z => z.conn[x]), text: line(x) + c.conn[x] })) : [{ text: '(none)' }])])
          + (c.error ? '\n\n' + Kit.cli('E1', 'show sdwan control connections-history', [{ text: 'PEER TYPE  PEER PUBLIC IP  STATE      LOCAL ERROR  REMOTE ERROR' }, { hot: true, text: `vbond      192.0.2.10      ${(s.fault === 'udp' ? 'connect' : 'tear_down').padEnd(10)} ${(c.side === 'local' ? c.error : 'NOERR').padEnd(12)} ${c.side === 'remote' ? c.error : 'NOERR'}` }]) : ''));
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load(ST * 3.9);
  }
}
