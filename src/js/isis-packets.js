/* IS-IS on the wire: 802.3 with LLC, then a header shared by all PDUs, then TLVs. No drawing code. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports, W = node ? require('./wire.js') : root.Wire;
  const { u16, u32, ip, mac, hex } = W;
  const ALL = { p2p: '09:00:2b:00:00:05', 1: '01:80:c2:00:00:14', 2: '01:80:c2:00:00:15' };
  const WHO = { p2p: 'All intermediate systems. On a point-to-point circuit one group serves both levels.', 1: 'All level 1 routers on this LAN.', 2: 'All level 2 routers on this LAN.' };
  /* R3 is 0100.0000.0003: its loopback 10.0.0.3 written as 010.000.000.003 and regrouped. */
  const sid = r => `0100.0000.000${r[1]}`, sys = r => [1, 0, 0, 0, 0, +r[1]], lo = r => `10.0.0.${r[1]}`;
  const areaBytes = a => a.split('.').flatMap(x => (x.length === 2 ? [parseInt(x, 16)] : u16(parseInt(x, 16))));
  const h2 = n => n.toString(16).padStart(2, '0'), lspName = L => `${L.id}.${h2(L.pn || 0)}-00`, lspId = L => [...sys(L.id), L.pn || 0, 0];
  const PDU = { 15: ['LAN Hello, level 1', 27], 16: ['LAN Hello, level 2', 27], 17: ['point-to-point Hello', 20], 18: ['LSP, level 1', 27], 20: ['LSP, level 2', 27], 24: ['CSNP, level 1', 33], 25: ['CSNP, level 2', 33], 26: ['PSNP, level 1', 17], 27: ['PSNP, level 2', 17] };
  const LEVELS = { 1: 'level 1 only', 2: 'level 2 only', 3: 'levels 1 and 2' };
  const fletcher = (b, off) => { let c0 = 0, c1 = 0; for (const x of b) { c0 = (c0 + x) % 255; c1 = (c1 + c0) % 255; } let x = ((b.length - off - 1) * c0 - c1) % 255; if (x <= 0) x += 255; let y = 510 - c0 - x; if (y > 255) y -= 255; return (x << 8) | y; };

  /* h = { smac, to: 'p2p' | 1 | 2 }. body gets the packet and a function that fills in the PDU length. */
  function frame({ smac, to }, type, body) {
    const p = new W.Packet(), dmac = ALL[to], [name, head] = PDU[type];
    p.layer('IEEE 802.3', `${smac} → ${dmac}`);
    p.f('Destination', dmac, mac(dmac), WHO[to] + ' There is no IP address to route to, so nobody outside this link can send you one of these.');
    p.f('Source', smac, mac(smac), 'The sending interface. IS-IS calls it the SNPA, and on a LAN it breaks a tie in the DIS election.');
    const len = p.f('Length', '', [0, 0], 'Values up to 1500 are a length, not an EtherType. That caps an 802.3 frame at 1500 bytes of payload.'), at = p.bytes.length;
    p.layer('LLC', 'ISO network layer'); p.f('DSAP, SSAP and control', 'fe fe 03', [0xfe, 0xfe, 3], 'Identifies an ISO protocol. IP isn’t involved, so an IP ACL never sees IS-IS.');
    const start = p.bytes.length;
    p.layer('IS-IS header', name);
    p.f('Protocol discriminator', '0x83, IS-IS', [0x83], 'Every IS-IS PDU starts with this byte.');
    p.f('Header length', head, [head], 'The fixed part. TLVs start right after it.');
    p.f('Version', 1, [1], 'Always 1.'); p.f('System ID length', '0, meaning 6 bytes', [0], 'Everyone uses 6.');
    p.f('PDU type', `${type}, ${name}`, [type], 'Hellos, LSPs, CSNPs and PSNPs each have a type per level. The point-to-point Hello is the one type that serves both levels.');
    p.f('Version and reserved', '1, 0', [1, 0], 'Fixed.'); p.f('Maximum areas', '0, meaning 3', [0], 'How many area addresses a router may hold. More than one is useful only while you renumber or merge areas.');
    let pduLen; p.isisLength = () => (pduLen = p.f('PDU length', '', [0, 0], 'The whole IS-IS message, without the LLC and Ethernet headers.'));
    body(p, start);
    p.patch(pduLen, p.bytes.length - start, u16(p.bytes.length - start));
    p.size = p.bytes.length - at; p.patch(len, p.size, u16(p.size));
    return p;
  }
  const tlv = (p, t, name, sum, n, open) => { p.layer(`TLV ${t}, ${name}`, sum, open); p.f(`TLV ${t} type and length`, `${t}, ${n} bytes`, [t, n], 'Type, length, value. A router skips a type that it doesn’t know, which is how IS-IS took on IPv6 and more without a new version.'); };
  const areas = (p, a) => { const b = areaBytes(a); tlv(p, 1, 'area addresses', a, b.length + 1, true); p.f('Area address length', b.length, [b.length], 'Areas have no fixed length, from 1 to 13 bytes.'); p.f('Area address', a, b, 'Level 1 needs at least one area in common with the neighbor. Level 2 ignores this.'); };
  const nlpid = p => { tlv(p, 129, 'protocols supported', 'IPv4', 1); p.f('Protocol', '0xcc, IPv4', [0xcc], 'What this router routes. IPv6 would add 0x8e.'); };
  const ifAddr = (p, a) => { tlv(p, 132, 'IP interface address', a, 4); p.f('IP interface address', a, ip(a), 'Becomes the next hop in the neighbor’s routing table. IOS XE also checks that it is in the same subnet.'); };
  /* Fills the frame up to size bytes after the Ethernet header. */
  const padTo = (p, size) => { let r = size - (p.bytes.length - 14), n = 1; if (r < 2) return; p.layer('TLV 8, padding', `${r} bytes, to fill the MTU`); while (r >= 2) { let k = Math.min(257, r); if (r - k === 1) k--; p.f(`Padding ${n++}`, `${k} bytes`, [8, k - 2, ...Array(k - 2).fill(0)], 'Carries nothing. It makes the Hello as large as the MTU, so that a link that can’t carry large frames fails now and not later.'); r -= k; } };
  const holding = (p, s) => p.f('Holding time', s + ' s', u16(s), 'Written by the sender: how long to keep it without another Hello. The two ends don’t have to match, unlike OSPF.');

  /* m = { from, levels: [1, 2], area, addr, state, seen, pad: bytes or 0 } */
  const STATE = { Up: 0, Init: 1, Down: 2 };
  const hello = (h, m) => frame({ ...h, to: 'p2p' }, 17, p => {
    const ct = m.levels.reduce((x, l) => x | l, 0);
    p.layer('Hello', `${m.from}, ${LEVELS[ct]}`, true);
    p.f('Circuit type', `${ct}, ${LEVELS[ct]}`, [ct], 'The levels that this router offers on this link. The two ends need one in common.');
    p.f('Source ID', `${sid(m.from)} (${m.from})`, sys(m.from), 'The sender’s system ID. It must be unique in the whole domain.');
    holding(p, 30); p.isisLength(); p.f('Local circuit ID', 1, [1], 'The sender’s number for this interface.');
    tlv(p, 240, 'three-way handshake', m.state, m.seen ? 15 : 5, true);
    p.f('Adjacency state', `${STATE[m.state]}, ${{ Init: 'Initializing' }[m.state] || m.state}`, [STATE[m.state]], 'What the sender thinks of this link. Down: heard nobody. Initializing: heard you. Up: you confirmed that you hear it too.');
    p.f('Extended circuit ID', 1, u32(1), 'A longer number for the interface.');
    if (m.seen) { p.f('Neighbor system ID', `${sid(m.seen)} (${m.seen})`, sys(m.seen), 'Who the sender hears. When you find yourself here, traffic works in both directions.'); p.f('Neighbor circuit ID', 1, u32(1), 'The neighbor’s own circuit number, sent back.'); }
    nlpid(p); areas(p, m.area); ifAddr(p, m.addr); if (m.pad) padTo(p, m.pad);
  });
  /* m = { from, level, area, addr, pri, dis, neighbors: [mac], hold, pad } */
  const lanHello = (h, m) => frame({ ...h, to: m.level }, 14 + m.level, p => {
    p.layer('LAN Hello', `${m.from}, priority ${m.pri}, DIS ${m.dis}`, true);
    p.f('Circuit type', `${m.level}, ${LEVELS[m.level]}`, [m.level], 'The levels that this router offers here. On a LAN each level has Hellos of its own.');
    p.f('Source ID', `${sid(m.from)} (${m.from})`, sys(m.from), 'The sender’s system ID.');
    holding(p, m.hold); p.isisLength();
    p.f('Priority', m.pri, [m.pri], 'The highest becomes the DIS. 64 is the default and 127 the maximum. Zero is only the lowest value, not a way to opt out.');
    p.f('LAN ID', `${sid(m.dis)}.01 (${m.dis}.01)`, [...sys(m.dis), 1], 'The DIS’s system ID plus a number of its choice. It names the pseudonode.');
    areas(p, m.area); nlpid(p); ifAddr(p, m.addr);
    tlv(p, 6, 'neighbors', `${m.neighbors.length} heard`, 6 * m.neighbors.length, true); m.neighbors.forEach(x => p.f('Neighbor MAC', x, mac(x), 'A router that the sender hears. Finding your own address here completes the adjacency.'));
    padTo(p, m.pad);
  });

  /* L = { id, pn, level, seq, life, att, ol, both, area, addr, nbrs: [{ id, pn, metric }], prefixes: [{ p, len, metric, down }], bulk: extra prefixes, purge } */
  function lspTlvs(p, L) {
    if (L.purge) return;
    if (!L.pn) {
      areas(p, L.area); nlpid(p);
      tlv(p, 137, 'dynamic hostname', L.id, L.id.length); p.f('Hostname', L.id, [...L.id].map(c => c.charCodeAt(0)), 'Lets every router show names instead of system IDs.');
      if (L.addr) ifAddr(p, L.addr);
    }
    const ns = L.nbrs || [], ps = L.prefixes || [];
    if (ns.length) { tlv(p, 22, 'extended IS reachability', ns.map(n => n.id).join(', '), 11 * ns.length, true);
      ns.forEach(n => { const m = n.metric; p.f('Neighbor', `${n.id}.${h2(n.pn || 0)}`, [...sys(n.id), n.pn || 0], n.pn ? 'A pseudonode: the LAN itself.' : 'A router that this one is adjacent to at this level.'); p.f('Neighbor metric', m, [0, ...u16(m)], m ? 'Three bytes, up to 16,777,215. The older TLV 2 has room for 63.' : 'Zero. A pseudonode adds nothing, so crossing the LAN is counted once.'); p.f('Sub-TLV length', 0, [0], 'No extra details about this link, such as its bandwidth.'); }); }
    if (ps.length) { tlv(p, 135, 'extended IP reachability', `${ps.length} prefix${ps.length > 1 ? 'es' : ''}`, ps.reduce((n, x) => n + 5 + Math.ceil(x.len / 8), 0), true);
      ps.forEach(x => { p.f('Prefix metric', x.metric, u32(x.metric), 'The sender’s own cost to this prefix.'); p.f(x.down ? 'Down bit and length' : 'Up bit and length', `${x.down ? 'down' : 'up'}, /${x.len}`, [(x.down ? 0x80 : 0) + x.len], x.down ? 'Down: this prefix came from level 2 into level 1. No other L1/L2 router may send it back up, which prevents a loop.' : 'Up: not leaked from level 2.'); p.f('Prefix', `${x.p}/${x.len}`, ip(x.p).slice(0, Math.ceil(x.len / 8)), 'Only the bytes that matter are sent.'); }); }
    for (let k = 1, n = 0; n < (L.bulk || 0); k++) { const m = Math.min(31, L.bulk - n), first = n; p.layer(`TLV 135, extended IP reachability, block ${k}`, `${m} prefixes`); p.f(`Block ${k}`, `10.${20 + (first >> 8)}.${first & 255}.0/24 and ${m - 1} more`, [135, m * 8, ...Array.from({ length: m }, () => { const q = n++; return [...u32(10), 24, 10, 20 + (q >> 8), q & 255]; }).flat()], `A TLV holds at most 255 bytes, so a long list needs several. This one has ${m} prefixes of 8 bytes each.`); }
  }
  const bits = L => (L.att ? 8 : 0) | (L.ol ? 4 : 0) | (L.level === 1 && !L.both ? 1 : 3);
  function checksum(L) { const q = new W.Packet(); q.layer(''); lspTlvs(q, L); return fletcher([...lspId(L), ...u32(L.seq), 0, 0, bits(L), ...q.bytes], 12); }
  const lsp = (h, L) => frame(h, L.level === 1 ? 18 : 20, p => {
    p.layer('LSP', `${lspName(L)}, sequence ${hex(L.seq, 8)}`, true); p.isisLength();
    p.f('Remaining lifetime', `${L.purge ? 0 : L.life ?? 1199} s`, u16(L.purge ? 0 : L.life ?? 1199), L.purge ? 'Zero: a purge. Every router removes this LSP.' : 'Counts down to zero, where OSPF counts up. IOS starts at 1200 and refreshes after 900.');
    p.f('LSP ID', `${sid(L.id)}.${h2(L.pn || 0)}-00 (${lspName(L)})`, lspId(L), 'System ID, pseudonode number, then fragment number. A pseudonode number other than zero means that the LSP describes a LAN.');
    p.f('Sequence number', hex(L.seq, 8), u32(L.seq), 'Goes up with every new version. The higher number wins.');
    const ck = checksum(L); p.f('Checksum', hex(ck, 4), u16(ck), 'Covers everything from the LSP ID on. The lifetime isn’t included, so it can count down.');
    const b = bits(L), on = [L.att && 'attached', L.ol && 'overload'].filter(Boolean);
    p.f('Attached, overload and type', `${hex(b, 2)}, ${on.length ? on.join(', ') : 'neither'}, ${b & 2 ? 'level 2 capable' : 'level 1 only'}`, [b], 'Attached: I can reach other areas. Overload: don’t send transit traffic through me. The last two bits say what kind of router wrote this.');
    lspTlvs(p, L);
  });

  const entries = (p, list, req) => { if (!list.length) return; tlv(p, 9, 'LSP entries', `${list.length} listed`, 16 * list.length, true);
    list.forEach(L => { const n = lspName(L), c = L.missing ? 0 : checksum(L); p.f(`${n}, lifetime`, `${L.life ?? 1199} s`, u16(L.life ?? 1199), 'Zero would mean that it was purged.'); p.f(`${n}, LSP ID`, `${sid(L.id)}.${h2(L.pn || 0)}-00`, lspId(L), 'Which LSP.'); p.f(`${n}, sequence`, hex(L.seq, 8), u32(L.seq), req || 'Compared with the receiver’s own copy. Lower than yours: send yours. Higher: ask for it.'); p.f(`${n}, checksum`, hex(c, 4), u16(c), 'Tells apart two versions with the same number.'); }); };
  const snp = (h, level, from, list, full, why) => frame(h, (full ? 23 : 25) + level, p => {
    p.layer(full ? 'Complete sequence numbers' : 'Partial sequence numbers', full ? `everything ${from} has` : list.map(lspName).join(', '), true); p.isisLength();
    p.f('Source ID', `${sid(from)}.00 (${from})`, [...sys(from), 0], 'Who sends this list.');
    if (full) { p.f('Start LSP ID', 'all zeros', Array(8).fill(0), 'The range that this list covers. A large database takes several CSNPs.'); p.f('End LSP ID', 'all ones', Array(8).fill(255), 'Zeros to ones is the whole database. An LSP that is in range but not listed is one the sender lacks.'); }
    entries(p, list, why);
  });
  const csnp = (h, level, from, list) => snp(h, level, from, list, true), psnp = (h, level, from, list, why) => snp(h, level, from, list, false, why);

  /* ---- Packets for the figures. m is what the models in isis.js and isis-areas.js return. ---- */
  const other = { R1: 'R2', R2: 'R1' };
  const adjLsp = (m, r, level) => ({ id: r, level, both: m.cfg[r].levels.length > 1, seq: r === 'R1' ? 5 : 3, area: m.cfg[r].area, addr: lo(r), nbrs: [{ id: other[r], metric: 10 }], prefixes: [{ p: lo(r), len: 32, metric: 0 }], bulk: r === 'R1' ? 170 : 0 });
  function adj(m, e) {
    const r = e.from, c = m.cfg[r], h = { smac: `02:00:00:00:12:0${r[1]}`, to: 'p2p' }, k = e.pkt;
    if (k.kind === 'lsp') return lsp(h, adjLsp(m, r, k.level)).look(e.drop ? 'Length' : 'LSP ID');
    if (k.kind === 'psnp') { const L = adjLsp(m, e.to, k.level); return psnp(h, k.level, r, [L], 'Repeats the version that arrived. That is the acknowledgment.').look(`${lspName(L)}, sequence`); }
    return hello(h, { from: r, levels: c.levels, area: c.area, addr: `10.0.12.${r[1]}`, state: k.state, seen: k.seen, pad: m.o.pad === 'on' ? c.mtu : 0 }).look(m.giant && r === 'R1' ? 'Length' : m.why === 'area' ? 'Area address' : m.why === 'level' ? 'Circuit type' : 'Adjacency state');
  }
  /* The sizes that decide whether a frame fits: R1's LSP and a Hello without padding. */
  const sizes = { big: lsp({ smac: '02:00:00:00:12:01', to: 'p2p' }, adjLsp({ cfg: { R1: { levels: [2], area: '49.0001' } } }, 'R1', 2)).size, small: hello({ smac: '02:00:00:00:12:01', to: 'p2p' }, { from: 'R1', levels: [2], area: '49.0001', addr: '10.0.12.1', state: 'Down' }).size };

  const FIRST = { R1: 0x11, R2: 0x0b, R3: 0x0e };
  function lanLsp(m, key, seq) {
    const [id, x] = key.split('.'), L = { id, pn: +x, level: 2, seq, area: '49.0001', addr: lo(id) }, moved = ['dead', 'raise'].includes(m.o.event), D = moved && seq > FIRST[id] ? m.dis(99).id : m.D;
    if (+x) { const on = m.o.event === 'dead' && id !== m.D ? m.on.filter(r => r !== m.D) : m.on; return { ...L, nbrs: on.map(r => ({ id: r, pn: 0, metric: 0 })) }; }
    return { ...L, nbrs: [m.D ? { id: D, pn: 1, metric: 10 } : { id: other[id], metric: 10 }], prefixes: [{ p: lo(id), len: 32, metric: 0 }, ...(id === 'R1' && !moved && seq > FIRST.R1 ? [{ p: '10.0.50.0', len: 24, metric: 10 }] : [])] };
  }
  function lan(m, e) {
    const h = { smac: m.macOf(e.from), to: m.D ? 2 : 'p2p' }, order = s => Object.keys(s).sort().map(k => lanLsp(m, k, s[k]));
    if (e.kind === 'hello') return m.D ? lanHello(h, { from: e.from, level: 2, area: '49.0001', addr: `10.0.10.${e.from[1]}`, pri: m.pri(e.t)[e.from], dis: e.dis || m.dis(e.t).id, hold: e.hold, neighbors: m.sees(e.from, e.t).map(m.macOf), pad: 1500 }).look('Priority')
      : hello(h, { from: e.from, levels: [2], area: '49.0001', addr: `10.0.10.${e.from[1]}`, state: 'Up', seen: other[e.from], pad: 0 }).look('Adjacency state');
    if (e.kind === 'csnp') return csnp(h, 2, e.from, order(e.set)).look('R1.00-00, sequence');
    if (e.kind === 'psnp') return psnp(h, 2, e.from, [lanLsp(m, e.key, e.seq)], e.ack ? 'Repeats the version that arrived. That is the acknowledgment.' : 'The version the sender still has. It is older than the DIS’s copy, so the DIS sends the new one.').look(`${e.key}-00, sequence`);
    if (e.kind === 'purge') return lsp(h, { ...lanLsp(m, e.key, 4), purge: true }).look('Remaining lifetime');
    return lsp(h, lanLsp(m, e.key, e.seq)).look(e.key.endsWith('.01') ? 'LSP ID' : 'Sequence number');
  }

  const port = (a, b) => `02:00:00:00:${[a[1], b[1]].sort().join('')}:0${a[1]}`;
  const areaLsp = (L, from, to, focus = 'Attached, overload and type') => lsp({ smac: port(from, to), to: 'p2p' }, L).look(focus);
  const leg = (path, i, reply) => W.ping({ smac: port(path[i], path[i + 1]), dmac: port(path[i + 1], path[i]), src: lo(reply ? 'R6' : 'R1'), dst: lo(reply ? 'R1' : 'R6'), ttl: 255 - i, seq: 1, reply });

  const api = { adj, sizes, lanLsp, lan, areaLsp, leg, sid, lo, lspName, checksum, fletcher, hello, lanHello, lsp, csnp, psnp, ALL };
  if (node) module.exports = api; else root.IsisPackets = api;
})(typeof self !== 'undefined' ? self : this);
