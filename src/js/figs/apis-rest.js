/* One RESTCONF request walks through the checks inside R1 and comes back with a code. */
{
  const { rest, CHECKS, REASON, WHY, TARGET } = Apis, fig = Kit.mount('apis-rest', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, s = { method: 'PUT', target: 'port', fault: 'none', fmt: 'json', view: 'open', look: null };
    const pos = { Login: [0.3, 0.27], Type: [0.51, 0.27], URL: [0.72, 0.27], Body: [0.9, 0.5], Rights: [0.72, 0.73], Data: [0.51, 0.73] }, CODE = { Login: '401', Type: '415', URL: '404', Body: '400', Rights: '403', Data: '404, 409' };
    const way = ['M', ...CHECKS], links = [...way.slice(1).map((b, i) => ({ id: way[i] + '-' + b, a: way[i], b })), { id: 'Data-M', a: 'Data', b: 'M' }];
    const topo = new Kit.Topology($('stage'), { nodes: Object.fromEntries(CHECKS.map(c => [c, { x: pos[c][0], y: pos[c][1], sw: 1 }])), hosts: [{ id: 'M', x: 0.08, y: 0.5 }], links, zones: [{ id: 'r1', x0: 0.17, x1: 1, label: 'Checks inside R1' }], onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const ASK = 1.5, HOP = 0.8, load = at => {
      const r = rest(s), stop = r.at ? CHECKS.indexOf(r.at) : 6, t1 = 1.5, t2 = t1 + 1.6, t3 = t2 + (stop + (r.at ? 0.4 : 0)) * HOP + 0.6, t4 = t3 + 1.8, T = t4 + 1.8, start = [0, t1, t2, t3, t4];
      const code = `${r.code} ${REASON[r.code]}`, seg = CHECKS.slice(0, stop + 1).map((c, i) => ({ a: t2 + i * HOP, b: i === stop ? t3 : t2 + (i + 1) * HOP, kind: i === stop ? 'gap' : 'done', text: c }));
      const lanes = [{ label: 'M', segs: [{ a: 0, b: t1, kind: 'wait', text: 'connect' }, { a: t1, b: t2, kind: 'work', text: s.method }] }, { label: 'Checks', segs: seg }, { label: 'Reply', segs: [{ a: t3, b: T, kind: r.at ? 'gap' : 'done', text: code }] }];
      const draw = (p, playing) => {
        let i = 0; start.forEach((x, k) => { if (p >= x - 1e-6) i = k; }); const e = r.ev[i], done = p >= t3 - 1e-6, v = { links: {}, nodes: {}, moving: [], zones: [] };
        const pass = i < 2 ? 0 : Math.min(stop, Math.floor((p - t2) / HOP + 1e-6)), hit = r.at && i >= 2 && pass >= stop;
        links.forEach(l => (v.links[l.id] = {})); if (hit) v.links[way[stop] + '-' + r.at].block = [r.at];
        CHECKS.forEach((c, k) => (v.nodes[c] = { badge: CODE[c], tone: k < pass ? 'done' : hit && k === stop ? 'told' : '', sel: s.look === c }));
        if (i === 0) v.moving.push({ kind: 'slip', key: 'tls', from: 'M', to: 'Login', p: 0.45 + 0.2 * Math.min(1, p / 1.2), text: 'TLS' });
        else if (i === 1) v.moving.push({ kind: 'slip', key: 'ask', from: 'M', to: 'Login', p: 0.3 + 0.45 * Math.min(1, (p - t1) / 1.4), text: s.method });
        else if (i === 2 && !hit && pass < 6) { const q = (p - t2) / HOP - pass, a = CHECKS[pass], b = CHECKS[pass + 1] || 'M'; v.moving.push({ kind: 'slip', key: 'ask', from: a, to: b, p: b === 'M' ? 0.3 * q : 0.25 + 0.5 * q, text: s.method }); }
        else if (i === 3) v.moving.push({ kind: 'slip', key: 'reply', from: r.at || 'Data', to: 'M', p: 0.25 + 0.5 * Math.min(1, (p - t3) / 1.6), text: code, short: String(r.code) });
        topo.update(v); fig.say(e.note, playing);
        const now = done ? r.after : r.before, x = r.before || {}, y = now || {}, rows = [['name', 'name'], ['description', 'description'], ['type', 'type'], ['enabled', 'enabled'], ['ip', 'address'], ['mask', 'mask']], cell = (o, k, any) => (!any ? 'no entry' : o[k] === undefined ? 'not set' : String(o[k]));
        const c = s.look || (hit || done ? r.at : null) || CHECKS[Math.min(5, pass)];
        fig.table(Kit.table([s.target === 'port' ? 'Gi0/0/1' : 'Loopback7', 'Before', 'Now'], rows.slice(1).map(([k, n]) => ({ hot: done && cell(x, k, r.before) !== cell(y, k, now), cells: [n, cell(x, k, r.before), cell(y, k, now)] }))) + `<h4>${c}</h4><p class="none">${Kit.esc(WHY[c])}</p>`);
        const q = r.req, sh = q.url.replace('/restconf/data/ietf-interfaces:interfaces', '…'), shown = i < 1 ? '' : `<b>M$</b> curl -i -u ${q.user}:… -X ${s.method} https://10.0.0.1${Kit.esc(sh)}${q.body ? ' -d @body' : ''}\n` + (done ? `<mark>HTTP/1.1 ${code}</mark>` + (r.tag && r.code !== 403 ? `\nerror-tag: ${r.tag}` : r.code === 201 ? `\nLocation: …/interface=${encodeURIComponent(r.t.name)}` : r.code === 200 ? '\n' + Kit.esc(ApisPackets.data(r.after, s.fmt).map(l => l[1]).join('\n')) : '') : '') + '\n\n';
        const conf = now ? [{ text: `interface ${r.t.name}` }, ...(now.description ? [{ text: ` description ${now.description}`, hot: done && now.description !== x.description }] : []), { text: now.ip ? ` ip address ${now.ip} ${now.mask}` : ' no ip address', hot: done && now.ip !== x.ip }] : s.target === 'port' ? [{ text: `interface ${r.t.name}` }, { text: ' no ip address', hot: true }] : [{ text: '% Invalid input detected at \'^\' marker.' }];
        fig.cli(shown + Kit.cli('R1', `show running-config interface ${r.t.name}`, conf));
        if (!playing) fig.packets([['reply', code, 'R1 to M', 3], ['ask', `${s.method} request`, 'M to R1', 1], ['tls', 'SYN to port 443', 'M to R1', 0]].filter(z => z[3] <= i).map(([key, text, sub]) => ({ key, text, sub })), k => ApisPackets.restPacket(r, k, s.view), JSON.stringify({ ...s, look: 0 }));
      };
      const x = [...start.map((t, i) => ({ t, text: ['TLS', 'request', 'checks', 'reply', 'after'][i] }))];
      player.load({ duration: T, stops: [...start, T], lanes, axis: x, draw }, at === 'end' ? t4 + 1 : at);
    };
    fig.set((k, v) => { s[k] = v; s.look = null; if (k === 'view') return load(player.t); load(0); player.play(); });
    load('end');
  }
}
