/* A path gets worse without dying: how long until voice leaves it */
{
  const { aware, COLOR, SLA } = Sdwan, fig = Kit.mount('sdwan-sla', { read: true });
  if (fig) {
    const { $, player } = fig, s = { fault: 'loss', timers: '600x6', miss: 'any', look: 'E1' }, ST = 1.8, P = SdwanPackets;
    const links = [['A', 'E1'], ['E1', 'MPLS'], ['E1', 'INET'], ['MPLS', 'E2'], ['INET', 'E2'], ['E2', 'B']].map(([a, b]) => ({ id: a + '-' + b, a, b }));
    const topo = new Kit.Topology($('stage'), { nodes: { E1: { x: 0.23, y: 0.5 }, E2: { x: 0.77, y: 0.5 }, MPLS: { x: 0.5, y: 0.18, sw: 1 }, INET: { x: 0.5, y: 0.78, sw: 1 } }, hosts: [{ id: 'A', x: 0.06, y: 0.5 }, { id: 'B', x: 0.94, y: 0.5 }], links, onNode: x => { s.look = x; player.show(); }, onPacket: fig.choose });
    const pct = x => `${+x.toFixed(2)}%`;
    const load = at => {
      const m = aware(s), n = m.ev.length, T = n * ST, NAME = { mpls: 'mpls', inet: 'inet', any: 'all', drop: 'dropped' };
      const segs = f => { const out = []; m.ev.forEach((e, i) => { const [kind, text] = f(e), l = out[out.length - 1]; if (l && l.text === text) l.b = (i + 1) * ST; else out.push({ a: i * ST, b: (i + 1) * ST, kind, text }); }); return out; };
      const lanes = [{ label: 'mpls', segs: segs(e => (e.bfd === 'down' ? ['gap', 'BFD down'] : e.mpls.meets ? ['done', 'meets SLA'] : ['wait', 'misses SLA'])) }, { label: 'inet', segs: segs(e => (e.inet.meets ? ['done', 'meets SLA'] : ['wait', 'misses SLA'])) }, { label: 'Voice', segs: segs(e => (e.voice === 'drop' ? ['gap', 'dropped'] : ['path', NAME[e.voice]])) }, { label: 'Callers', segs: segs(e => (e.suffers ? ['gap', 'complain'] : ['done', 'fine'])) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), e = m.ev[i], prev = m.ev[i - 1] || e, q = p >= T - 1e-6 ? 1 : Math.max(0, Math.min(1, (p / ST - i) / 0.85)), v = { links: {}, nodes: { E1: {}, E2: {}, MPLS: {}, INET: {} }, moving: [] }, via = e.voice === 'inet' ? 'INET' : 'MPLS';
        v.nodes[s.look].sel = true; const use = e.voice === 'drop' ? [] : e.voice === 'any' ? ['MPLS', 'INET'] : [via]; links.forEach(l => (v.links[l.id] = { band: use.some(x => l.id.includes(x)) || (!!use.length && (l.id === 'A-E1' || l.id === 'E2-B')) }));
        const sick = c => (e.sick && (c === 'MPLS' || s.fault === 'both') ? { loss: ['drops 5%', '−5%'], both: ['drops 5%', '−5%'], slow: ['200 ms', '200 ms'], blip: ['lost one', 'lost 1'] }[s.fault] : null);
        for (const c of ['MPLS', 'INET']) { const x = sick(c); if (x) Object.assign(v.links[`${c}-E2`], { cost: x[0], short: x[1] }); } if (e.sick && s.fault === 'dead') { v.links['MPLS-E2'].cut = true; if (e.bfd !== 'down') { v.links['MPLS-E2'].band = false; v.links['E2-B'].band = false; } }
        const way = e.voice === 'drop' ? ['A', 'E1'] : e.lost ? ['A', 'E1', 'MPLS', 'E2'] : ['A', 'E1', via, 'E2', 'B'], legs = way.length - 1, x = Math.min(legs - 1e-6, q * legs), j = Math.floor(x), u = x - j, dead = e.lost && j === legs - 1 && u > 0.4;
        v.moving.push({ kind: 'dot', key: j === 0 ? `${i}.lan` : `${i}.s`, from: way[j], to: way[j + 1], p: dead ? (e.voice === 'drop' ? 0.55 : 0.3) : 0.15 + 0.7 * u, lost: dead });
        if (e.probe && q < 1) { const half = q < 0.5 ? 0 : 1; v.moving.push({ kind: 'slip', key: `${i}.b`, text: 'BFD', short: 'BFD', from: half ? 'MPLS' : 'E1', to: half ? 'E2' : 'MPLS', p: s.fault === 'dead' && half ? 0.2 : 0.2 + 0.6 * (q * 2 - half) }); }
        topo.update(v); fig.say(e.note, playing);
        const row = c => { const t = e[c], b = prev[c], down = c === 'mpls' && e.bfd === 'down', h = i > 0 && (t.meets !== b.meets || (down && prev.bfd !== 'down')); return { hot: h, cells: [COLOR[c], down ? 'no answer' : pct(t.loss), down ? 'no answer' : `${Math.round(t.lat)} ms`, down ? 'tunnel down' : t.meets ? 'yes' : 'no'] }; };
        fig.table(Kit.table(['Color', 'Mean loss', 'Mean latency', 'Meets SLA'], [row('mpls'), row('inet')]) + `<p class="none">Limits: ${SLA.loss}% loss, ${SLA.lat} ms latency, ${SLA.jit} ms jitter. Mean of the last ${m.N} polls, ${(m.N * m.P).toLocaleString('en-US')} Hellos.</p>`
          + '<h4>Voice</h4>' + Kit.table(['', 'Now'], [{ hot: i > 0 && e.voice !== prev.voice, cells: ['Leaves E1 on', { mpls: 'mpls', inet: 'biz-internet', any: 'any tunnel', drop: 'nothing, dropped' }[e.voice]] }, { hot: i > 0 && e.suffers !== prev.suffers, cells: ['Callers', e.suffers ? (e.voice === 'drop' || (s.fault === 'dead') ? 'hear nothing' : 'complain') : 'are happy'] }]));
        const stat = c => { const t = e[c]; return [{ text: ` local-color ${COLOR[c]}, remote-color ${COLOR[c]}` }, { hot: i > 0 && t.meets !== prev[c].meets, text: `  sla-class-index ${t.meets ? '0,1' : '0'}` }, { text: `  mean-loss       ${t.loss.toFixed(3)}` }, { text: `  mean-latency    ${Math.round(t.lat)}` }, { text: `  mean-jitter     ${t.jit}` }]; };
        const L = s.look, up = c => (c === 'mpls' && e.bfd === 'down' ? 'down' : 'up'), dark = L === 'MPLS' && s.fault === 'dead' && e.sick;
        if (L === 'E2') fig.cli(Kit.cli('E2', 'show sdwan bfd sessions system-ip 10.255.0.1', [{ text: 'SYSTEM IP    SITE ID  STATE  LOCAL COLOR   REMOTE COLOR  DETECT MULT  INTERVAL' }, ...['mpls', 'inet'].map(c => ({ hot: up(c) === 'down', text: `10.255.0.1   100      ${up(c).padEnd(6)} ${COLOR[c].padEnd(13)} ${COLOR[c].padEnd(13)} 7            1000` }))]));
        else if (L !== 'E1') fig.cli(Kit.cli(L, 'show interfaces description', [{ text: 'Interface                      Status         Protocol Description' }, { text: 'Gi0/0/1                        up             up       to E1' }, { text: 'Gi0/0/2                        up             up       to E2' }, { text: dark ? '(Both ports are up. The fault is between them, so no router sees a link go down.)' : '(The ports are up. They say nothing about loss or latency on the way.)' }]));
        else fig.cli(Kit.cli('E1', 'show sdwan app-route stats remote-system-ip 10.255.0.2', [{ text: '(shortened. Class 1 is VOICE, and 0 is the default that everything meets.)' }, ...(e.bfd === 'down' ? [{ hot: prev.bfd !== 'down', text: ' (the mpls tunnel is gone from the list)' }] : stat('mpls')), ...stat('inet')]));
        if (!playing) { const c = via === 'INET' ? 'inet' : 'mpls', list = [{ key: `${i}.lan`, text: 'Voice', sub: 'A to E1' }]; if (e.voice !== 'drop') list.unshift({ key: `${i}.s`, text: 'Voice, sealed', sub: `E1 to E2, ${COLOR[c]}` }, { key: `${i}.o`, text: 'Voice, opened', sub: 'what E1 and E2 see' }); list.push({ key: `${i}.b`, text: 'BFD in the tunnel', sub: 'E1 to E2, mpls' });
          fig.packets(list, k => { const w = k.split('.')[1]; return w === 'lan' ? P.lan('voice', 'A', 'E1', 100 + i, 64) : w === 'b' ? P.bfd('E1', 'E2', 'mpls', 400 + i) : P.data('voice', 'E1', 'E2', c, 100 + i, 0, w === 'o'); }, JSON.stringify(s)); }
      };
      player.load({ duration: T, stops: m.ev.map((e, i) => i * ST).concat(T), lanes, axis: m.ev.map((e, i) => ({ t: i * ST, text: e.label })), draw }, Math.min(at, T));
    };
    fig.set((k, v) => { s[k] = v; if (k === 'miss' && s.fault !== 'both') { s.fault = 'both'; $('set').querySelector('input[name="sdwan-sla-fault"][value="both"]').checked = true; } load(0); player.play(); });
    load(ST * 3.5);
  }
}
