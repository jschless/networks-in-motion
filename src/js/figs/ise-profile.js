/* Certainty adds up, probe by probe */
{
  const M = Ise, fig = Kit.mount('ise-profile', { read: true, wire: false });
  if (fig) {
    const { $, player } = fig, ST = 2, stage = $('stage'), esc = Kit.esc, s = { thing: 'printer', probes: 'dhcp' }, SHORT = { oui: 'MAC', class: 'class', host: 'name', lldp: 'LLDP', agent: 'browser', scan: 'scan' };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('role', 'img'); svg.style.cssText = 'display:block;width:100%'; stage.append(svg);
    let w = 0, last = null;
    new ResizeObserver(() => { if (stage.clientWidth && stage.clientWidth !== w) { w = stage.clientWidth; if (last) paint(last); } }).observe(stage);
    function paint(L) {
      last = L; if (!w) return;
      const pad = 16, u = (w - 2 * pad) / 72, H = 300; let out = '', y = 18;
      svg.setAttribute('aria-label', L.all.map(p => `${p.name}: ${p.cf} of ${p.min} needed`).join('; '));
      for (const p of L.all) {
        const win = L.profile === p.name; let x = pad;
        out += `<text x="${pad}" y="${y + 10}" style="font-weight:700;font-size:15px">${esc(p.name)}</text><text x="${w - pad}" y="${y + 10}" style="text-anchor:end;font-size:14px${win ? ';font-weight:700' : ''}">${p.cf} points${win ? ', the profile' : p.cf >= p.min ? ', enough' : ''}</text><rect x="${pad}" y="${y + 20}" width="${70 * u}" height="34" style="fill:var(--bg);stroke:var(--rule)"/>`;
        for (const [f, , c] of p.hits) { const fresh = L.fresh.includes(f), word = `${SHORT[f]} ${c}`, bw = c * u; out += `<rect x="${x}" y="${y + 20}" width="${bw}" height="34" style="fill:${fresh ? 'var(--ink)' : 'var(--data-wash)'};stroke:var(--ink);stroke-width:1.5"/><text x="${x + bw / 2}" y="${y + 42}" style="text-anchor:middle;font-size:13px;fill:${fresh ? 'var(--bg)' : 'var(--ink)'}">${bw > word.length * 7.6 ? word : c}</text>`; x += bw; }
        out += `<line x1="${pad + p.min * u}" x2="${pad + p.min * u}" y1="${y + 14}" y2="${y + 60}" style="stroke:var(--ink);stroke-width:2.5;stroke-dasharray:4 3"/><text x="${pad + p.min * u}" y="${y + 74}" style="text-anchor:middle;font-size:13px;fill:var(--soft)">minimum ${p.min}</text>`; y += 94;
      }
      svg.setAttribute('viewBox', `0 0 ${w} ${H}`); svg.style.height = H + 'px'; svg.innerHTML = out;
    }
    const load = at => {
      const steps = M.learn(s.thing, s.probes), n = steps.length, T = n * ST, D = M.THINGS[s.thing];
      const run = key => { const segs = []; steps.forEach((x, i) => { const l = segs[segs.length - 1], v = key(x); if (l && l.text === v) l.b = (i + 1) * ST; else segs.push({ a: i * ST, b: (i + 1) * ST, text: v, kind: v === 'Unknown' || v === 'VLAN 90' ? 'wait' : 'done' }); }); return segs; };
      const lanes = [{ label: 'Profile', segs: run(x => x.profile) }, { label: 'Access', segs: run(x => 'VLAN ' + x.vlan) }, { label: 'CoA', segs: steps.flatMap((x, i) => (x.changed ? [{ a: i * ST, b: i * ST + 0.9, kind: 'work', text: 'change' }] : [])) }];
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6)), L = steps[i]; paint(L); fig.say(M.learned(s.thing, s.probes, i), playing);
        fig.table(Kit.table(['Fact', 'Value', 'Probe'], Object.entries(M.FACTS).map(([f, [name, probe]]) => ({ hot: L.fresh.includes(f), cells: [name, L.facts[f] || (steps.slice(0, i + 1).some(x => x.probe === probe) ? 'nothing seen' : 'not known'), { radius: 'RADIUS', dhcp: 'DHCP', web: f === 'lldp' ? 'accounting' : 'HTTP', scan: 'scan' }[probe]] }))));
        fig.cli(Kit.cli('S1', 'show access-session interface GigabitEthernet1/0/1 details | include Address|Status|Vlan', [{ text: '          MAC Address:  0200.0000.040' + { printer: 'a', phone: 'b', copy: 'a', better: 'a' }[s.thing] }, { text: '               Status:  Authorized' }, { hot: L.changed, text: `           Vlan Group:  Vlan: ${L.vlan}` }]));
      };
      player.load({ duration: T, stops: steps.map((x, i) => i * ST).concat(T), lanes, axis: steps.map((x, i) => ({ t: i * ST, text: x.label })), draw }, at === 'end' ? T : at);
    };
    fig.set((k, v) => { s[k] = v; load(0); player.play(); });
    load('end');
  }
}
