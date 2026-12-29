/* The native VLAN: what each end of a trunk does with a frame that has no tag, one tag or two.
   Hosts, ports and addresses come from Switching. A and C are on S1, B and D on S2. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const S = node ? require('./switching.js') : root.Switching, W = node ? require('./wire.js') : root.Wire;
  const HOSTS = Object.fromEntries(['A', 'C', 'B', 'D'].map(h => [h, S.HOSTS[h]])), TRUNK = S.TRUNK, ALLOWED = [10, 20], UNUSED = 999, FAKE = '10.0.20.66';
  const other = { S1: 'S2', S2: 'S1' }, and = a => a.join(' and '), on = sw => Object.keys(HOSTS).filter(h => HOSTS[h].sw === sw);

  /* natives = { S1, S2 }. tagNative applies to both switches. send = 'normal' (ARP, A to B) or 'double' (two tags, A to D). */
  function native({ natives, tagNative = false, send = 'normal' }) {
    const T = { S1: {}, S2: {} }, steps = [], snap = () => JSON.parse(JSON.stringify(T));

    /* One frame through the network. Returns the hosts that hear it, with the tags it still carries. */
    function carry(frame, tags, intro) {
      const src = HOSTS[frame.src], dmac = frame.dst ? HOSTS[frame.dst].mac : 'ff:ff:ff:ff:ff:ff', heard = {}, trail = [];
      frame = { ...frame, smac: src.mac, dmac };
      let hop = { from: frame.src, to: src.sw, tags, frame };
      steps.push({ hops: [hop], note: intro, did: {}, tables: snap(), trail: [...trail, hop] });
      while (hop) {
        const sw = hop.to, edge = !!HOSTS[hop.from], port = edge ? src.port : TRUNK, words = [], [outer, ...rest] = hop.tags;
        let vlan, left = hop.tags;
        if (edge) {
          vlan = src.vlan;
          if (outer === undefined) words.push(`${hop.from} is on an access port, so ${sw} files the frame in VLAN ${vlan}.`);
          else { left = rest; words.push(`The outer tag, ${outer}, matches the port’s access VLAN. ${sw} accepts the frame, removes that tag and files the frame in VLAN ${vlan}. It never looks at the second tag.`); }
        } else if (outer === undefined) {
          vlan = natives[sw];
          words.push(`The frame has no tag, so ${sw} files it in its own native VLAN, ${vlan}.` + (vlan !== src.vlan ? ` It has changed VLANs without a router.` : ''));
        } else {
          vlan = outer; left = rest;
          words.push(vlan !== src.vlan ? `${sw} sees one tag, ${vlan}, and files the frame in VLAN ${vlan}. It can’t tell that ${frame.src} is in VLAN ${src.vlan}.`
            : `${sw} reads tag ${vlan} and files the frame in VLAN ${vlan}.` + (left.length ? ` Tag ${left[0]} is still inside, and ${sw} treats it as payload.` : ''));
        }
        trail[trail.length] = { ...hop, into: vlan };
        if (!ALLOWED.includes(vlan)) {
          trail[trail.length - 1].into = 'dropped';
          words.push(`VLAN ${vlan} isn’t allowed on this trunk, so ${sw} drops the frame.`);
          steps.push({ hops: [], lost: hop, note: words.join(' '), did: { [sw]: 'drops' }, tables: snap(), trail: [...trail] });
          break;
        }
        T[sw][vlan + src.mac] = { vlan, mac: src.mac, port, who: frame.src };
        const hit = frame.dst && T[sw][vlan + dmac];
        let hosts = on(sw).filter(h => h !== hop.from && HOSTS[h].vlan === vlan), across = edge;
        if (hit) { hosts = hosts.filter(h => HOSTS[h].port === hit.port); across = across && hit.port === TRUNK; }
        let next = null;
        if (across) {
          const bare = vlan === natives[sw] && !tagNative;
          next = { from: sw, to: other[sw], tags: bare ? left : [vlan, ...left], frame };
          words.push(bare ? `VLAN ${vlan} is ${sw}’s native VLAN, so the frame crosses the trunk ${left.length ? `with only tag ${left[0]} left` : 'untagged'}.`
            : vlan === natives[sw] ? `VLAN ${vlan} is the native VLAN, but native tagging is on, so the frame leaves with tag ${vlan}${left.length ? ` in front of tag ${left[0]}` : ''}.`
              : `VLAN ${vlan} isn’t ${sw}’s native VLAN, so the frame leaves with tag ${vlan}${left.length ? ` in front of tag ${left[0]}` : ''}.`);
        } else if (hit) words.push(`${sw} knows ${frame.dst}, so the frame leaves on ${hit.port} only.`);
        else words.push(!frame.dst ? `It floods the broadcast to ${and(hosts)}.` : `${sw} hasn’t learned ${frame.dst} in VLAN ${vlan}, so it floods the frame to ${and(hosts)}.`);
        const hops = [...hosts.map(h => ({ from: sw, to: h, tags: left, frame })), ...(next ? [next] : [])];
        hosts.forEach(h => (heard[h] = left));
        steps.push({ hops, note: words.join(' '), did: { [sw]: hit ? 'forwards' : 'floods' }, tables: snap(), trail: [...trail, ...hops] });
        hops.forEach(h => { if (HOSTS[h.to]) trail.push({ ...h, into: HOSTS[h.to].vlan }); });
        hop = next;
      }
      return heard;
    }
    const end = (note, out) => { steps.push({ hops: [], note, did: {}, tables: snap(), trail: steps.at(-1).trail.map(h => (h.into === undefined ? { ...h, into: HOSTS[h.to].vlan } : h)), end: true }); return { steps, natives, tagNative, send, ...out }; };
    const { S1: n1, S2: n2 } = natives, differ = n1 !== n2;

    if (send === 'double') {
      const heard = carry({ kind: 'attack', src: 'A', dst: 'D' }, [10, 20], 'A sends a ping to D’s MAC address with two tags. The outer one is A’s own VLAN, 10. The inner one is the VLAN it wants to reach, 20.');
      if (!heard.D) return end(`The attack fails. ${tagNative ? 'Native tagging is on, so' : `VLAN 10 isn’t S1’s native VLAN, so`} S1 put an outer tag back on the frame, and S2 read tag 10 instead of tag 20. B ignores the frame, because it isn’t addressed to B.`, { hopped: false, back: false });
      const back = carry({ kind: 'answer', src: 'D', dst: null }, [], `D got a ping that claims to come from ${FAKE}, an address in its own subnet. To answer, D has to find that host, so it sends an ARP request.`);
      return back.A
        ? end('A hears D’s question, so this pair of native VLANs has a way back too. The mismatch has joined VLANs 10 and 20, and A doesn’t even need the second tag.', { hopped: true, back: true })
        : end(`D’s question stays in VLAN 20, and A never hears it. The attack works in one direction only. Fix it on S1: make an unused VLAN native, or tag the native VLAN.`, { hopped: true, back: false });
    }
    const heard = carry({ kind: 'request', src: 'A', dst: null }, [], 'A wants to talk to B. Both are in VLAN 10. A sends an ARP request to everyone in its VLAN, with no tag.');
    if (!heard.B) return end(heard.D ? 'A gets no answer. D heard the question in VLAN 20, and B never did. The interfaces stay up on both switches.' : `A gets no answer. Its request reached S2 with no tag and landed in VLAN ${n2}, where there is nobody. The interfaces stay up on both switches.`, { ok: false });
    const back = carry({ kind: 'reply', src: 'B', dst: 'A' }, [], 'B hears the question and answers A directly.');
    if (!back.A) return end(`A gets no answer. The request reached B, but the reply came back with no tag, and S1 filed it in VLAN ${n1}.${back.C ? ' C received a copy it never asked for.' : ''} One direction works and the other doesn’t.`, { ok: false });
    return end(!differ ? `A has its answer. ${n1 === 10 && !tagNative ? 'VLAN 10 crossed with no tag, and that worked only because both ends call it native.' : 'VLAN 10 carried its tag all the way across the trunk, so nothing had to be guessed.'}`
      : tagNative ? 'A has its answer. The native VLANs still disagree, but every frame carries a tag, so no switch has to guess.'
        : `A has its answer. VLAN 10 is tagged at both ends, so the mismatch doesn’t touch it. VLAN 20 isn’t so lucky: it is native on one end only, and its untagged frames land in VLAN 999 and are dropped.`, { ok: true });
  }

  /* The frame on one hop, with every tag it carries. */
  const TAG = {
    only: 'The receiving switch files the frame in this VLAN. Three bits of priority and one drop-eligible bit come before the twelve-bit VLAN ID.',
    outer: 'The first tag is the only one a switch acts on. It has to match the access VLAN of A’s port, or S1 rejects the frame.',
    outer2: 'S2 acts on this tag and ignores the one behind it. S1 wrote it, so A has no control over it.',
    inner: 'To a switch that reads the outer tag, this is payload. Remove the outer tag without adding another, and this becomes the tag the next switch obeys.',
    bare: 'This is the tag A hid behind the first one. S1 removed the outer tag, so S2 obeys this one.',
    left: 'The leftover inner tag. B has no use for VLAN 20 and ignores the frame.' };
  function packet({ from, to, tags, frame: f }) {
    const h = { smac: f.smac, dmac: f.dmac }, a = HOSTS[f.src], b = HOSTS[f.dst];
    const base = f.kind === 'attack' ? W.ping({ ...h, ttl: 64, seq: 1, src: FAKE, dst: b.ip }) : f.kind === 'reply' ? W.arp({ ...h, op: 2, sip: a.ip, tmac: b.mac, tip: b.ip }) : W.arp({ ...h, op: 1, sip: a.ip, tip: f.kind === 'answer' ? FAKE : HOSTS.B.ip });
    /* Copy the untagged frame and slip the tags in after the source address. Padding is redone, because the tags count toward the minimum. */
    const p = new W.Packet(), attack = f.kind === 'attack';
    for (const l of base.layers) {
      if (l.name === 'Padding') continue;
      p.layer(l.name, l.sum, l.open && !tags.length);
      for (const x of l.fields) {
        if (l.name === 'Ethernet II' && x.n === 'Type') tags.forEach((t, i) => {
          const two = tags.length > 1, why = !attack ? 'only' : two ? (i ? 'inner' : from === 'A' ? 'outer' : 'outer2') : to === 'S2' ? 'bare' : 'left', lead = two ? (i ? 'Inner ' : 'Outer ') : '';
          p.layer(two ? `802.1Q tag, ${i ? 'inner' : 'outer'}` : '802.1Q tag', `VLAN ${t}`, true);
          p.f(lead ? lead + 'tag type' : 'Tag type', '0x8100', W.u16(0x8100), 'Sits where the EtherType would be and says that a VLAN tag follows.');
          p.f(lead ? lead + 'priority and VLAN ID' : 'Priority and VLAN ID', `priority 0, VLAN ${t}`, W.u16(t), TAG[why]);
        });
        const note = x.n === 'Source' && x.v === FAKE ? 'A made this up. It is an unused address in D’s own subnet, so that D won’t send its answer to a router.' : x.n === 'Type' && l.name === 'Ethernet II' && !tags.length && to[0] === 'S' && from[0] === 'S' ? x.note + ' There is no tag before it, so nothing in this frame says which VLAN it came from.' : x.note;
        p.f(x.n, x.v, base.bytes.slice(x.o, x.o + x.l), note);
      }
    }
    W.pad(p);
    return p.look(tags.length > 1 ? (from === 'A' ? 'Inner priority and VLAN ID' : 'Outer priority and VLAN ID') : tags.length ? 'Priority and VLAN ID' : 'Type');
  }
  const api = { HOSTS, ALLOWED, UNUSED, FAKE, native, packet };
  if (node) module.exports = api; else root.Vlans = api;
})(typeof self !== 'undefined' ? self : this);
