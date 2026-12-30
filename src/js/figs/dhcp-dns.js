/* A DNS lookup, from the host to the authoritative server */
{
  const { IP, ASKS, run, span, dot } = DhcpDns, fig = Kit.mount('dhcp-dns', { read: true });
  if (fig) {
    const { $, player } = fig, s = { ask: 'first', ttl: '300', servers: 'one' }, ST = 1.5;
    const ladder = new Kit.Ladder($('stage'), ['PC', 'DNS1', 'Root', '.com', 'Auth'], fig.choose, { PC: 'host', DNS1: 'host', DNS2: 'host', Root: 'host', '.com': 'host', Auth: 'host' });
    /* Labels cross other lifelines here, so they get a border in the background color. A row without a message says what happened instead. */
    let rows = []; const plain = ladder.update;
    ladder.update = (...a) => {
      plain.apply(ladder, a); if (!ladder.w) return; const svg = $('stage').querySelector('svg');
      const idle = rows.map((e, i) => (e.label && !e.from && i <= Math.floor(a[1]) ? `<text class="say" style="fill:var(--ink)" x="${ladder.w / 2}" y="${64 + i * 34}">${Kit.esc(e.label)}</text>` : '')).join('');
      if (idle) svg.insertAdjacentHTML('beforeend', idle);
      for (const e of svg.querySelectorAll('.say')) e.style.cssText += ';paint-order:stroke;stroke:var(--wash);stroke-width:6px';
    };
    const load = at => {
      const m = run(s), n = m.ev.length, T = n * ST + 0.9; rows = m.ev; ladder.ids = m.ids;
      const view = [...m.ev.map(e => ({ ...e, state: {} })), {}], hitAt = i => (i && m.ev[i].from ? (i + 0.6) * ST : i * ST);
      const segs = get => { const out = []; m.ev.forEach((e, i) => { const x = get(e, i), a = hitAt(i), l = out[out.length - 1]; if (l && l.text === x.text && l.kind === x.kind) return; if (l) l.b = a; out.push({ ...x, a, b: T }); }); return out.filter(x => x.text); };
      const mine = e => e.cache.find(r => r.name === m.name), tag = d => (d === 'NXDOMAIN' ? 'no such name' : dot(d)), down = s.ask === 'servfail';
      const lanes = [{ label: 'PC', segs: segs(e => (e.pc.state === 'waits' ? { kind: 'wait', text: 'waits' } : e.pc.state === 'failed' ? { kind: 'gap', text: e.pc.got } : { kind: 'done', text: e.pc.got ? tag(e.pc.got) : '' })) }];
      if (s.ask === 'silent') lanes.push({ label: 'DNS1', segs: [{ a: 0, b: T, kind: 'gap', text: 'off' }] });
      else lanes.push({ label: 'DNS1', segs: segs(e => { const r = mine(e); if (!r) return { kind: 'done', text: '' }; const old = r.data !== (e.truth || 'NXDOMAIN'); return { kind: old ? 'wait' : 'done', text: tag(r.data) + (old ? ', out of date' : '') }; }) }, { label: 'Auth', segs: down ? [{ a: 0, b: T, kind: 'gap', text: 'no answer' }] : segs(e => ({ kind: 'done', text: tag(e.truth || 'NXDOMAIN') })) });
      const draw = (p, playing) => {
        const pos = Math.min(n - 0.001, p / ST), i = Math.floor(pos), e = m.ev[i], c = !e.from || pos - i >= 0.6 || p >= T || !i ? e : m.ev[i - 1], was = i ? m.ev[i - 1] : e, hot = f => c === e && i > 0 && f(e) !== f(was);
        const list = m.ev.map((x, k) => ({ x, k })).filter(({ x, k }) => x.pkt && k <= pos).map(({ x, k }) => ({ key: String(k), text: x.pkt.resp ? (x.pkt.rcode ? x.label : x.pkt.an.length ? `Answer ${x.label}` : `Referral, ${x.label}`) : 'Question', sub: `${x.from} to ${x.to}${x.drop ? ', no answer' : ''}` })).reverse();
        let key; if (!playing) key = fig.packets(list, k => DhcpDnsPackets.build(m.ev[k].pkt), JSON.stringify(s), list[0]?.key);
        ladder.update(view, pos, key); fig.say(e.note, playing);
        const r = mine(c), left = x => (x ? x.data : ''), silent = s.ask === 'silent';
        const clock = c.t < 0.0005 ? 'the start' : c.t < 1 ? `${Math.round(c.t * 1000)} ms` : c.t < 60 ? `${+c.t.toFixed(1)} s` : span(c.t);
        fig.table(Kit.table(['', 'Now'], [{ cells: ['Time', clock] }, { hot: hot(x => x.pc.state + x.pc.got), cells: ['PC has', c.pc.state === 'waits' ? 'no answer yet' : c.pc.got || 'nothing yet'] }, { cells: ['DNS1', silent ? 'switched off' : 'running'] }, { hot: hot(x => String(x.truth)), cells: ['Auth says', down ? 'nothing' : c.truth || 'no such name'] }])
          + (silent ? '' : '<h4>DNS1’s cache</h4>' + (c.cache.length ? Kit.table(['Name', 'Holds', 'Time left'], c.cache.map(x => ({ hot: hot(y => left(y.cache.find(z => z.name === x.name && z.type === x.type))), cells: [x.type === 'NS' ? `${x.name}, NS` : `${x.name}, A`, x.data, x.left >= 172000 ? '2 days' : x.left > 86400 ? 'over a day' : span(x.left)] }))) : '<p class="none">Empty.</p>')));

        const L = text => ({ text }), short = 'dig +tries=2 ' + m.name, q = c.pc, status = { NXDOMAIN: 'NXDOMAIN', SERVFAIL: 'SERVFAIL' }[q.got] || 'NOERROR', ok = status === 'NOERROR', dead = x => L(`;; communications error to ${x}#53: timed out`); let out;
        const answer = (nm, st, id, fl, body, ms, srv) => [{ hot: st !== 'NOERROR', text: `;; ->>HEADER<<- opcode: QUERY, status: ${st}, id: ${id}` }, L(`;; flags: ${fl}`), ...body, L(''), L(`;; Query time: ${ms} msec`), L(`;; SERVER: ${srv}#53(${srv}) (UDP)`)];
        const rec = (t, a) => ({ hot: true, text: `${m.name}.${String(t).padStart(9)}  IN  A  ${a}` }), soa = t => ({ hot: true, text: `example.com.${String(t).padStart(9)}  IN  SOA  ns1.example.com. admin.example.com. 2026030201 7200 900 1209600 ${m.ttl}` });
        if (q.state === 'waits' || q.state === 'idle') out = Kit.cli('PC', short, [...(silent && c.t >= 5 ? [dead(IP.DNS1)] : []), L(q.state === 'idle' ? '(not asked yet)' : '(waiting)')]);
        else if (q.got === 'no answer') out = Kit.cli('PC', short, [dead(IP.DNS1), dead(IP.DNS1), { hot: true, text: ';; no servers could be reached' }]) + '\n\n' + Kit.cli('PC', 'ping -c 1 203.0.113.80', [L('64 bytes from 203.0.113.80: icmp_seq=1 ttl=54 time=38.2 ms')]);
        else out = Kit.cli('PC', short, [...(q.server === 'DNS2' ? [dead(IP.DNS1)] : []), ...answer(m.name, status, q.id, 'qr rd ra', status === 'SERVFAIL' ? [] : [ok ? rec(q.ttl, q.got) : soa(q.ttl)], q.ms, IP[q.server])]);
        if (['again', 'changed', 'missing'].includes(s.ask)) out += '\n\n' + Kit.cli('PC', `dig @${IP.Auth} +norecurse ${m.name}`, answer(m.name, c.truth ? 'NOERROR' : 'NXDOMAIN', 21077, 'qr aa', [c.truth ? rec(m.ttl, c.truth) : soa(m.ttl)], 41, IP.Auth));
        if (down && q.state === 'failed') out += '\n\n' + Kit.cli('PC', `dig @${IP.Auth} +norecurse +tries=2 ${m.name}`, [dead(IP.Auth), dead(IP.Auth), { hot: true, text: ';; no servers could be reached' }]);
        fig.cli(out);
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: String(i + 1) })), draw }, at === 'end' ? T : at);
    };
    const check = (k, v) => { const e = $('set').querySelector(`input[name="dhcp-dns-${k}"][value="${v}"]`); if (e) e.checked = true; s[k] = v; };
    /* A second server matters only when the first is silent, and the TTL only when something is cached. */
    fig.set((k, v) => { if (!(k in s)) return; s[k] = v; if (k === 'servers') check('ask', 'silent'); if (k === 'ttl' && ['silent', 'servfail'].includes(s.ask)) check('ask', 'changed'); load(0); player.play(); });
    load(5 * ST + 1.2);
  }
}
