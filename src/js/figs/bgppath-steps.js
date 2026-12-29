/* Four paths to one prefix fall through the decision */
{
  const B = BgpPath, fig = Kit.mount('bgppath-steps', { read: true, tall: true });
  if (fig) {
    const { $, player } = fig, IDS = ['A', 'B', 'C', 'D'], ST = 1.4, NET = '203.0.113.0/24', s = { os: 'ios', start: 'med', med: 'same', path: 'B', row: 'med' };
    let paths = B.start(s.start);
    const SHORT = { nh: 'Next hop', weight: 'Weight', pref: 'Preference', lp: 'Local pref', local: 'Local', as: 'AS path', origin: 'Origin', med: 'MED', type: 'e/iBGP', igp: 'Metric', age: 'Oldest', rid: 'Router ID', cluster: 'Clusters', peer: 'Address' };
    const LANE = { nh: 'NH', weight: 'Wt', pref: 'Pref', lp: 'LP', local: 'Loc', as: 'AS', origin: 'Org', med: 'MED', type: 'e/i', igp: 'IGP', age: 'Age', rid: 'RID', cluster: 'Cl', peer: 'Addr' };
    const TINY = { reachable: 'yes', 'no route': 'no', incomplete: 'inc' };
    const board = new BgpPathBoard($('stage'), { cols: IDS, label: 'Four paths and the steps of the decision', onCell: (c, r) => { s.path = c; if (r) s.row = r; label(); player.pause(); player.show(); } });
    const P = id => paths.find(p => p.id === id), list = l => (l.length < 2 ? l[0] : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);
    const label = () => { $('who').textContent = `${B.STEP[s.row].name} of ${s.path}`; $('val').value = B.STEP[s.row].show(P(s.path)); const ok = B.ORDER[s.os].includes(s.row) && B.canEdit(P(s.path), s.row); $('less').disabled = $('more').disabled = !ok; };
    const val = (id, x) => B.STEP[x].show(P(id)), n = k => ['No', 'One', 'Two', 'Three', 'Four'][k];
    const WHY = {
      nh: ['Before any preference counts, R1 needs a route to the next hop.', 'has no route to its next hop, so it isn’t even a candidate'], weight: ['Weight is a number on this router only. The highest wins.', 'has a lower weight'], pref: ['Junos has no weight. It compares the protocol preference, 170 for every BGP route.', ''],
      lp: ['Local preference speaks for the whole AS. The highest wins.', 'has a lower local preference'], local: ['A route that R1 put into BGP itself would win here. All of these came from neighbors.', ''], as: ['The shortest AS path wins.', 'has a longer AS path'],
      origin: ['Origin says how the route got into BGP: igp is best, then egp, then incomplete.', 'has a worse origin'], med: ['The lowest MED wins.', 'has a higher MED'], type: ['eBGP beats iBGP: leave the AS here rather than carry the packet to another exit.', 'came over iBGP'],
      igp: ['The nearest exit wins: the lowest metric to the next hop.', 'has a farther next hop'], age: ['The oldest route wins, to keep things calm.', 'is newer'], rid: ['The lowest router ID wins.', 'comes from a router with a higher ID'], cluster: ['The shortest cluster list wins. It counts the route reflectors on the way.', 'passed more reflectors'], peer: ['The lowest neighbor address wins. This is the last step.', 'has a higher neighbor address'] };
    const note = st => {
      const m = s.med, sep = st.id === 'med' && (m === 'same' || m === 'worst'), miss = st.id === 'med' && st.before.some(id => P(id).med === null), all = new Set(st.before.map(id => val(id, st.id))).size === 1;
      let t = WHY[st.id][0];
      if (st.id === 'med') { const group = new Set(st.before.map(id => P(id).as[0])).size < st.before.length;
        if (sep && !group) return 'MED counts only between paths from the same AS, and no two of these share one. The step is skipped.';
        if (st.before.every(id => P(id).med === null)) return `${sep ? 'MED counts only between paths from the same AS.' : 'With always-compare-med, every MED is compared.'} None of these has one, so nothing is decided.`;
        t = sep ? `MED counts only between paths from the same AS. The lowest wins.` : 'With always-compare-med, every MED is compared, whoever sent it. The lowest wins.';
        if (miss) t += s.os === 'junos' ? ' A missing MED counts as 0. IOS XE and EOS can change that. We found no such setting in Junos.' : m === 'worst' || m === 'both' ? ' A missing MED counts as the worst.' : ' A missing MED counts as 0, the best there is.'; }
      if (st.id === 'age' && s.os === 'eos') t = 'EOS keeps the path that it received first.';
      if (!st.out.length) {
        if (st.id === 'type') return `${t} ${st.before.length > 2 ? 'All' : 'Both'} came over ${val(st.before[0], 'type')}, so nothing is decided.`;
        if (st.id === 'age' && s.os !== 'eos') return `Age counts only between eBGP paths from different routers. ${P(st.before[0]).ext ? 'These have the same router ID' : 'These are iBGP'}, so ${B.OS[s.os]} skips the step.`;
        return st.id === 'nh' ? `${t} All four next hops are reachable.` : st.id === 'pref' || st.id === 'local' ? t : all ? `${t} ${st.before.length > 2 ? 'All' : 'Both'} have ${val(st.before[0], st.id)}, so nothing is decided.` : `${t} Nobody is out.`;
      }
      return `${t} ${list(st.out)} ${st.out.length > 1 ? WHY[st.id][1].replace(/^has /, 'have ').replace(/^is /, 'are ').replace(/^comes /, 'come ').replace('isn’t even a candidate', 'aren’t even candidates').replace(' its next hop', ' their next hops').replace('so it', 'so they') : WHY[st.id][1]}.`;
    };
    const REASON = { junos: { lp: 'Local Preference', as: 'AS path', origin: 'Origin', med: 'Not Best in its group - Route Metric or MED comparison', type: 'Interior > Exterior > Exterior via Interior', igp: 'IGP metric', age: 'Active preferred', rid: 'Router ID', cluster: 'Cluster list length', peer: 'Update source' },
      eos: { weight: 'Path weight', lp: 'Local Preference', as: 'AS path length', origin: 'Origin', med: 'Path MED', type: 'eBGP path preferred', igp: 'IGP cost', age: 'ECMP-Fast configured', rid: 'Router ID', cluster: 'Cluster list length', peer: 'Peer IP address' } };
    const cli = (stop, best, last) => {
      const byAge = [...paths].sort((a, b) => a.age - b.age), OUT = [], put = (text, hot) => OUT.push({ text, hot });
      if (s.os === 'junos') { const show = byAge.filter(p => p.nh); put(`${NET} (${paths.length} entries, ${best ? 1 : 0} announced)`);
        for (const p of show) { put(`        ${p.id === best ? '*' : ' '}BGP    Preference: 170/-${p.lp + 1}`, p.id === best); put(`                Source: ${p.peer}`); if (stop[p.id]) put(`                Inactive reason: ${REASON.junos[stop[p.id]]}`, stop[p.id] === last); put(`                Age: ${val(p.id, 'age').replace(' ', '')}${p.med !== null ? `     Metric: ${p.med}` : ''}${p.ext ? '' : `     Metric2: ${p.igp}`}`); put(`                AS path: ${p.as.join(' ')} ${{ igp: 'I', egp: 'E', incomplete: '?' }[p.origin]}`); put(`                Localpref: ${p.lp}`); put(`                Router ID: ${p.rid}`); }
        if (show.length < paths.length) put(`${paths.length - show.length} hidden: next hop unusable. See show route hidden.`);
        return ['show route 203.0.113.0/24 detail', OUT]; }
      const eos = s.os === 'eos', O = { igp: 'IGP', egp: 'EGP', incomplete: 'incomplete' };
      put(`BGP routing table entry for ${NET}`); put(eos ? ` Paths: ${paths.length} available` : `Paths: (${paths.length} available, ${best ? `best #${byAge.findIndex(p => p.id === best) + 1}` : 'no best path'}, table default)`);
      for (const p of byAge) { put(`  ${p.as.join(' ')}`); put(`    ${p.peer}${p.nh ? (!p.ext && !eos ? ` (metric ${p.igp})` : '') : ' (inaccessible)'} from ${p.peer} (${p.rid})`);
        put(`      Origin ${O[p.origin]}${p.med !== null || eos ? `, metric ${p.med ?? 0}` : ''}, localpref ${p.lp}${eos ? `${p.ext ? '' : `, IGP metric ${p.igp}`}, weight ${p.weight}` : p.weight ? `, weight ${p.weight}` : ''}${p.nh ? ', valid' : ''}, ${p.ext ? 'external' : 'internal'}${p.id === best ? ', best' : ''}`, p.id === best);
        if (p.cluster) put(`      Originator: ${p.rid}, Cluster list: ${Array.from({ length: p.cluster }, (_, i) => `10.0.0.${101 + i}`).join(eos ? ' ' : ', ')}`);
        if (eos && stop[p.id] && stop[p.id] !== 'nh') put(`      Not best: ${REASON.eos[stop[p.id]]}`, stop[p.id] === last); }
      return [eos ? `show ip bgp ${NET} detail` : `show bgp ipv4 unicast ${NET}`, OUT];
    };
    const load = at => {
      const m = B.decide(paths, { os: s.os, med: s.med }), k = m.steps.length, T = (k + 2) * ST, order = B.ORDER[s.os], gone = {}, where = {}; m.steps.forEach((st, i) => st.out.forEach(id => { gone[id] = i; where[id] = st.id; }));
      const left = order.length - k, by = m.by && B.STEP[m.by].name;
      const win = m.best ? `${m.best} is best, decided by ${{ nh: 'the next hop alone', type: 'eBGP over iBGP', igp: 'the metric to the next hop', age: 'age', rid: 'router ID', as: 'AS path length', cluster: 'the cluster list', peer: 'the neighbor’s address', med: 'MED' }[m.by] || by.toLowerCase()}. ${left ? `${left === 1 ? 'The last step was' : `The other ${left} steps were`} never looked at, so a change there does nothing.` : 'That was the last step.'} R1 uses this path and offers it, and no other, to its neighbors.` : 'No path has a reachable next hop. R1 has four routes in BGP and none in its routing table, and it tells nobody.';
      const lanes = IDS.map(id => { const g = gone[id]; return { label: id, segs: [{ a: 0, b: g === undefined ? T : (g + 1.6) * ST, kind: id === m.best ? 'path' : 'done', text: g === undefined ? 'best path' : g > 1 ? 'still in' : '' }] }; });
      const draw = (t, playing) => {
        const i = Math.min(k + 1, Math.floor(t / ST + 1e-6)), now = Math.min(k - 1, i - 1), fin = i > k, stop = {}, seen = {}; IDS.forEach(id => { if (gone[id] !== undefined && gone[id] <= now) { stop[id] = gone[id]; seen[id] = where[id]; } });
        const best = fin ? m.best : undefined, cur = m.steps[now];
        board.update({ now, stop, best: fin ? m.best : undefined, end: `Decided. ${left ? 'Nothing below was compared.' : ''}`, endShort: left ? 'Decided. Rest not compared.' : 'Decided.', heads: Object.fromEntries(paths.map(p => [p.id, ['AS ' + p.as[0], p.ext ? 'eBGP' : 'iBGP']])),
          rows: order.map(id => ({ id, name: B.STEP[id].name, short: SHORT[id], cells: Object.fromEntries(paths.map(p => { const text = val(p.id, id); return [p.id, { text, short: TINY[text] || text.replace(/^10\.0\./, '…'), edit: B.canEdit(p, id), sel: s.path === p.id && s.row === id }]; })) })) });
        fig.say(fin ? win : now < 0 ? `R1 has heard about ${NET} from four neighbors. It may use only one path. It goes down the list and stops as soon as one is left.` : note(cur), playing);
        const st = id => (fin && id === m.best ? 'best, in use' : stop[id] === undefined ? 'still in' : `out: ${B.STEP[seen[id]].name.toLowerCase().replace('ebgp over ibgp', 'came over iBGP').replace('med', 'MED').replace('as path', 'AS path').replace(' id', ' ID').replace('oldest', 'newer')}`);
        fig.table(Kit.table(['Path', 'From', 'Now'], IDS.map(id => ({ sel: id === s.path, hot: fin ? id === m.best : stop[id] === now && now >= 0, cells: [id, `${P(id).peer}, AS ${P(id).as[0]}`, st(id)] })))
          + `<p class="none">${B.STEP[s.row].name} ${{ weight: 'is set on R1 and never sent.', lp: 'is set on the way in and sent only inside the AS.', as: 'is in every UPDATE between ASs.', med: 'is sent by the neighbor AS and goes no farther than ours.', igp: 'comes from OSPF or IS-IS. It isn’t in the UPDATE.', age: 'is when R1 received the route. It isn’t in the UPDATE.', nh: 'needs a route of its own in R1’s table.', origin: 'was written once, where the route entered BGP.', rid: 'is in the neighbor’s OPEN, or the ORIGINATOR_ID after a reflector.', cluster: 'grows by one at each route reflector.' }[s.row] || ''}</p>`);
        const [cmd, lines] = cli(seen, best, cur?.id); fig.cli(Kit.cli('R1', cmd, lines));
        if (!playing) fig.packets(paths.map(p => ({ key: p.id, text: `UPDATE, path ${p.id}`, sub: `from ${p.peer}` })), id => BgpPathPackets.path(P(id), s.row), JSON.stringify([paths, s.row]), s.path);
      };
      player.load({ duration: T, stops: [...Array(k + 2).keys()].map(i => i * ST).concat(T), lanes, axis: [{ t: 0, text: 'start' }, ...m.steps.map((x, i) => ({ t: (i + 1) * ST, text: LANE[x.id] })), { t: (k + 1) * ST, text: 'best' }], draw }, at === 'end' ? T : Math.min(at, T));
    };
    const FOCUS = { plain: ['A', 'age'], weight: ['C', 'weight'], lp: ['D', 'lp'], nh: ['D', 'nh'], med: ['B', 'med'], hot: ['D', 'igp'], twin: ['B', 'rid'] };
    fig.set((k, v) => { if (!['os', 'start', 'med'].includes(k)) return; s[k] = v; if (k === 'start') { paths = B.start(v); [s.path, s.row] = FOCUS[v]; } if (!B.ORDER[s.os].includes(s.row)) s.row = 'lp'; label(); if (k === 'start') { load(0); player.play(); } else load('end'); });
    const step = d => { B.edit(P(s.path), s.row, d); label(); load('end'); }; $('less').onclick = () => step(-1); $('more').onclick = () => step(1);
    label(); load('end');
  }
}
