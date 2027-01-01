/* One request read against policy sets, login rules and access rules */
{
  const M = Ise, fig = Kit.mount('ise-policy', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, ST = 1.4, stage = $('stage'), esc = Kit.esc, KIND = ['set', 'authc', 'authz'], TITLE = { set: '1  Policy set', authc: '2  Login: who is it?', authz: '3  Access: what may it do?' };
    const s = { dev: 'printer', fault: 'none', missing: 'continue', pick: 'printers', p: M.start() };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('role', 'group'); svg.setAttribute('aria-label', 'The policy. Select a rule to move it or turn it off.'); svg.style.cssText = 'display:block;width:100%'; stage.append(svg);
    let w = 0, last = null;
    new ResizeObserver(() => { if (stage.clientWidth && stage.clientWidth !== w) { w = stage.clientWidth; if (last) paint(last); } }).observe(stage);
    const choose = id => { s.pick = id; names(); player.show(); };
    for (const e of ['click', 'keydown']) svg.addEventListener(e, x => { const g = x.target.closest('[data-id]'); if (!g || (e === 'keydown' && x.key !== 'Enter' && x.key !== ' ')) return; x.preventDefault(); choose(g.dataset.id); });
    /* rows: { head } or { id, name, text, gives, mark, look: now | yes | off | '' } */
    function paint(rows) {
      last = rows; if (!w) return;
      const slim = w < 560, pad = slim ? 10 : 16, row = slim ? 38 : 25, held = document.activeElement?.closest?.('[data-id]')?.dataset.id; let y = 4, out = '';
      for (const r of rows) {
        if (r.head) { out += `<text x="${pad}" y="${y + 18}" style="font-weight:700;font-size:14px">${r.head}</text><line class="base" x1="${pad}" x2="${w - pad}" y1="${y + 25}" y2="${y + 25}"/>`; y += 29; continue; }
        const now = r.look === 'now', ink = now ? 'var(--bg)' : r.look === 'off' ? 'var(--soft)' : 'var(--ink)', on = r.id === s.pick, what = r.text + (r.gives ? ' → ' + r.gives : ''), fs = slim ? Math.min(13, (w - 2 * pad - 8) / what.length / 0.53) : 14;
        out += `<g class="linkbox" role="button" tabindex="0" data-id="${r.id}" aria-pressed="${on}" aria-label="Select ${esc(r.name)}: ${esc(what)}${r.mark ? ', ' + r.mark : ''}"><rect x="${pad - 6}" y="${y}" width="${w - 2 * pad + 12}" height="${row - 2}" rx="3" style="fill:${now ? 'var(--ink)' : r.look === 'yes' ? 'var(--data-wash)' : 'transparent'};stroke:${on ? 'var(--ink)' : 'none'};stroke-width:2"/>`
          + `<text x="${pad + 2}" y="${y + 16}" style="font-size:14px;font-weight:700;fill:${ink}">${esc(r.name)}</text><text x="${slim ? pad + 2 : pad + 142}" y="${y + (slim ? 31 : 16)}" style="font-size:${fs}px;fill:${ink}">${esc(what)}</text>`
          + `<text x="${w - pad}" y="${y + 16}" style="text-anchor:end;font-size:13px;fill:${ink}${r.look ? ';font-weight:700' : ''}">${esc(r.mark)}</text></g>`; y += row;
      }
      y += 6; svg.setAttribute('viewBox', `0 0 ${w} ${y}`); svg.style.height = y + 'px'; svg.innerHTML = out;
      if (held) svg.querySelector(`[data-id="${held}"]`)?.focus({ preventScroll: true });
    }
    const names = () => { const r = M.RULES[s.pick], l = s.p[r.kind], i = l.indexOf(s.pick), off = s.p.off.includes(s.pick); $('who').textContent = `Selected: ${r.name}${r.fixed ? ', always last' : ''}`; $('toggle').textContent = off ? 'Turn on' : 'Turn off';
      $('up').disabled = r.fixed || i < 1; $('down').disabled = r.fixed || i >= l.length - 2; $('toggle').disabled = !!r.fixed; for (const k of ['up', 'down', 'toggle']) $(k).style.opacity = $(k).disabled ? 0.45 : 1; };
    const load = at => {
      const W = M.walk(s.p, s.dev, s), n = W.steps.length, T = (n + 1) * ST, seen = M.reached(s.p, s);
      const lanes = ['set', 'authc', 'authz'].map((k, j) => ({ label: ['Set', 'Login', 'Access'][j], segs: W.steps.flatMap((x, i) => (x.kind === k ? [{ a: (i + 1) * ST, b: (i + 2) * ST, kind: x.ok ? (x.id === 'authzdef' || x.id === 'setdef' || x.id === 'authcdef' ? 'gap' : 'done') : 'loop', text: x.ok ? 'match' : 'no' }] : k === 'authc' && x.kind === 'store' ? [{ a: (i + 1) * ST, b: (i + 2) * ST, kind: x.act === 'continue' ? 'done' : 'gap', text: x.state }] : [])) }));
      lanes.push({ label: 'Answer', segs: [{ a: n * ST, b: T, kind: W.answer === 'accept' ? 'work' : 'gap', text: { accept: 'Accept', reject: 'Reject', drop: 'silence' }[W.answer] }] });
      const draw = (p, playing) => {
        const i = Math.min(n - 1, Math.floor(p / ST + 1e-6) - 1), cur = W.steps[i], end = i === n - 1, done = W.steps.slice(0, i + 1);
        const rows = KIND.flatMap(k => [{ head: TITLE[k] }, ...s.p[k].map(id => { const r = M.RULES[id], t = done.find(x => x.id === id && x.kind === k), off = s.p.off.includes(id), store = done.find(x => x.kind === 'store' && x.id === id), live = cur && cur.id === id;
          return { id, name: r.name, text: r.text, gives: r.gives && r.gives !== 'deny' ? M.RESULTS[r.gives].name : r.gives || '', look: off ? 'off' : live && !end ? 'now' : t?.ok ? 'yes' : '', mark: off ? 'off' : store ? store.state : t ? (t.ok ? 'match' : 'no') : k === 'authz' && !r.fixed && !seen.has(id) ? 'never reached' : '' }; })]);
        paint(rows); fig.say(M.note(s.p, s.dev, s, i), playing);
        const all = Object.keys(M.DEVICES).map(k => ({ k, x: M.walk(s.p, k, { missing: s.missing, fault: s.fault }) }));
        const got = x => (x.answer === 'accept' ? M.RESULTS[x.result].name : x.answer === 'drop' ? 'no answer' : 'rejected');
        fig.table('<h4>What all five get from this policy</h4>' + Kit.table(['Device', 'Gets', 'Intended?'], all.map(({ k, x }) => ({ sel: k === s.dev, hot: !M.right(x), cells: [x.d.name, got(x), M.right(x) ? 'yes' : 'no'] }))) + (cur?.field && !end ? `<h4 style="margin-top:12px">This test</h4>` + Kit.table(['', 'Value'], [{ cells: [cur.field + ' of the request', String(cur.has)] }, { cells: ['Rule wants', [].concat(cur.want).join(' or ')] }]) : ''));
        const r = W.result && M.RESULTS[W.result], d = W.d, dash = d.mac.slice(3).replace(/:/g, ''), wifi = M.port(d) === 'wireless', L = (a, b) => ({ text: `${a.padStart(21)}:  ${b}` });
        if (wifi) fig.cli(Kit.cli('WLC', `show wireless client mac-address ${'0200.' + d.mac.slice(6).replace(/:/g, '').replace(/(.{4})(.{4})/, '$1.$2')} detail | include VLAN|User`, end && W.answer === 'accept' ? [{ text: `Client Username : ${d.id}` }, { hot: true, text: `VLAN : ${r.vlan}` }] : [{ text: end ? '(no client: it never got past authentication)' : '(authentication in progress)' }]));
        else {
          const head = [L('Interface', 'GigabitEthernet1/0/1'), L('MAC Address', '0200.' + dash.slice(2).replace(/(.{4})(.{4})/, '$1.$2')), L('User-Name', d.method === 'mab' ? IsePackets.bare(d.mac) : d.id)];
          const ok = end && W.answer === 'accept';
          fig.cli(Kit.cli('S1', 'show access-session interface GigabitEthernet1/0/1 details', [...head, { ...L('Status', ok ? 'Authorized' : 'Unauthorized'), hot: end }, L('Common Session ID', IsePackets.sid(1)), ...(ok ? [{ text: '' }, { text: 'Server Policies:' }, L('Vlan Group', 'Vlan: ' + r.vlan), ...(r.dacl ? [L('ACS ACL', `xACSACLx-IP-${r.dacl}-5f3c2a10`)] : []), ...(r.sgt ? [L('SGT Value', r.sgt)] : []), ...(r.url ? [L('URL Redirect ACL', 'NAC-REDIRECT'), L('URL Redirect', `https://${M.NAC}:8443/portal/gateway?…`)] : [])] : []), { text: '' }, { text: 'Method status list:' }, { text: '       Method           State' }, { text: `          ${d.method === 'mab' ? 'mab  ' : 'dot1x'}         ${!end ? 'Running' : ok ? 'Authc Success' : 'Authc Failed'}` }]));
        }
        if (!playing) fig.packets([...(end && W.answer !== 'drop' ? [{ key: 'out', text: W.answer === 'accept' ? 'Access-Accept' : 'Access-Reject', sub: 'the server’s answer' }] : []), { key: 'in', text: 'Access-Request', sub: d.method === 'mab' ? 'the whole question' : 'the first of several' }], k => (k === 'in' ? IsePackets.asked(W) : IsePackets.answered(W)), JSON.stringify([s.dev, W.answer, W.result]));
      };
      player.load({ duration: T, stops: Array.from({ length: n + 1 }, (_, i) => i * ST).concat(T), lanes, axis: Array.from({ length: n + 1 }, (_, i) => ({ t: i * ST, text: i ? (i === n ? 'answer' : String(i)) : 'start' })), draw }, at === 'end' ? T : at);
    };
    const go = () => { load(0); player.play(); };
    fig.set((k, v) => { if (!['dev', 'fault', 'missing'].includes(k)) return; s[k] = v; go(); });
    /* An edit shows its effect at once. Play walks through it. */
    for (const k of ['up', 'down', 'toggle']) $(k).onclick = () => { s.p = M.edit(s.p, s.pick, k); names(); load('end'); };
    $('reset').onclick = () => { s.p = M.start(); s.pick = 'printers'; names(); load('end'); };
    names(); load('end');
  }
}
