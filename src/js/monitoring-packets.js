/* Turns monitoring events into packets: NTP, syslog, SNMPv2c in BER, and NetFlow version 9. */
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const W = node ? require('./wire.js') : root.Wire, M = node ? require('./monitoring.js') : root.Monitoring;
  const { IP } = M, MAC = { A: '02:00:00:00:00:0a', R1A: '02:00:00:00:10:00', R1: '02:00:00:00:10:02', M: '02:00:00:00:00:4d', NTP: '02:00:00:00:00:7b' };
  const chars = s => Array.from(new TextEncoder().encode(s)), u32 = n => W.u32(n % M.TWO32), u64 = n => [...W.u32(Math.floor(n / M.TWO32)), ...u32(n)];
  const way = (from, to) => ({ smac: MAC[from], dmac: MAC[to], src: IP[from], dst: IP[to], df: false });

  /* SHA-1, for the NTP digest: SHA-1 of the key followed by the 48-byte header. */
  function sha1(msg) {
    const rol = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0, b = [...msg, 0x80]; while (b.length % 64 !== 56) b.push(0); b.push(...u64(msg.length * 8));
    let H = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
    for (let i = 0; i < b.length; i += 64) {
      const w = []; for (let t = 0; t < 80; t++) w[t] = t < 16 ? ((b[i + 4 * t] << 24) | (b[i + 4 * t + 1] << 16) | (b[i + 4 * t + 2] << 8) | b[i + 4 * t + 3]) >>> 0 : rol(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1);
      let [a, c, d, e, f] = H;
      for (let t = 0; t < 80; t++) { const [g, k] = t < 20 ? [(c & d) | (~c & e), 0x5a827999] : t < 40 ? [c ^ d ^ e, 0x6ed9eba1] : t < 60 ? [(c & d) | (c & e) | (d & e), 0x8f1bbcdc] : [c ^ d ^ e, 0xca62c1d6], x = (rol(a, 5) + (g >>> 0) + f + k + w[t]) >>> 0; f = e; e = d; d = rol(c, 30); c = a; a = x; }
      H = [a, c, d, e, f].map((x, k) => (x + H[k]) >>> 0);
    }
    return H.flatMap(W.u32);
  }

  /* ---- NTP. ms counts from the start of the chapter's clock. 2,208,988,800 seconds lie between 1900 and 1970. ---- */
  const KEY = { R1: 'Time4R1x', NTP: 'Time4all' };
  const stamp = ms => { const s = Math.floor(ms / 1000), f = Math.round(((ms - s * 1000) / 1000) * M.TWO32); return [...W.u32(M.EPOCH + s + 2208988800), ...W.u32(f)]; };
  function ntp(m, i) {
    const e = m.ev[i], r = m.rounds[e.round], req = e.pkt === 'req', o = m.o, none = !req && o.server === 'none', nak = !req && o.auth === 'differ', [t1, t2, t3] = r.t, say = ms => M.clock(ms / 1000, 1);
    const fresh = req && !r.synced, li = fresh || none ? 3 : 0, st = fresh || none ? 0 : req ? 3 : 2;
    return W.udp({ ...way(req ? 'R1' : 'NTP', req ? 'NTP' : 'R1'), tos: 0xb8, tosName: 'EF' }, { sport: 123, dport: 123, name: 'NTP' }, p => {
      p.layer('NTP version 4', req ? `client, T1 ${say(t1)}` : `server, stratum ${st || 16}`, true); const at = p.bytes.length;
      p.f('Leap, version and mode', `${li}, 4, ${req ? '3 client' : '4 server'}`, [(li << 6) | (4 << 3) | (req ? 3 : 4)], li === 3 ? 'Leap indicator 3 means that the sender’s own clock isn’t synchronized. In a request that is normal. In a reply it makes the server useless.' : 'Two bits warn of a leap second, three hold the version and three the mode. Mode 3 is a client, 4 a server.');
      p.f('Stratum', st ? st : '0, unspecified', [st], st ? `The distance from a reference clock. ${req ? 'R1 is one below its server.' : 'This server learned the time from a stratum 1 server, which has a GPS or atomic clock attached.'} The highest usable value is 15.` : 'Zero on the wire stands for 16: no usable time.');
      p.f('Poll', '6, 64 s', [6], 'The interval as a power of two. It grows to 1024 seconds once the clock is steady.');
      p.f('Precision', '−20, about 1 µs', [0xec], 'How finely the sender can read its own clock, as a power of two.');
      p.f('Root delay', fresh || none ? 0 : '15 ms', u32(fresh || none ? 0 : Math.round(0.015 * 65536)), 'The round trip from the sender all the way to the reference clock, added up over every stratum.');
      p.f('Root dispersion', fresh || none ? 'unknown, 16 s' : '10 ms', u32(fresh || none ? 16 * 65536 : Math.round(0.01 * 65536)), 'How far the sender’s clock may have drifted in the meantime. A client rejects a source when this and half the root delay add up to too much.');
      p.f('Reference ID', fresh || none ? 'INIT' : req ? IP.NTP : '192.0.2.123', fresh || none ? chars('INIT') : W.ip(req ? IP.NTP : '192.0.2.123'), fresh || none ? 'At stratum 0 this is a code, not an address. INIT: the association hasn’t synchronized yet.' : 'The source that the sender follows. It lets two servers notice that they follow each other, which would be a timing loop.');
      const ref = req ? (r.synced ? BEGIN(m) : 0) : t2 - 20000;
      p.f('Reference timestamp', fresh || none ? 'never' : say(ref), fresh || none ? Array(8).fill(0) : stamp(ref), 'When the sender’s clock was last set or corrected.');
      p.f('Origin timestamp (T1)', req ? 'empty' : say(t1), req ? Array(8).fill(0) : stamp(t1), req ? 'Empty in this request. In the reply, the server copies T1 here.' : 'A copy of T1 from the request. The client compares it, so a reply to a question that it never asked is dropped.');
      p.f('Receive timestamp (T2)', req ? 'empty' : say(t2), req ? Array(8).fill(0) : stamp(t2), req ? 'Empty in this request.' : 'When the request arrived, by the server’s clock.');
      p.f(req ? 'Transmit timestamp (T1)' : 'Transmit timestamp (T3)', say(req ? t1 : t3), stamp(req ? t1 : t3), `${req ? 'When the request left, by the client’s clock.' : 'When the reply left, by the server’s clock.'} The first four bytes count seconds since 1900, the last four are the fraction. T4 is never sent: the client reads its clock when the reply arrives.`);
      if (o.auth !== 'off') {
        p.layer('Message authentication code', nak ? 'crypto-NAK' : 'key 1, SHA-1', true);
        const header = p.bytes.slice(at, at + 48);
        p.f('Key ID', nak ? '0, crypto-NAK' : 1, u32(nak ? 0 : 1), nak ? 'Key 0 with no digest is how a server says that it couldn’t verify the request.' : 'Which key made the digest. The number and the key must match on both sides.');
        if (!nak) p.f('Digest', '20 bytes', sha1([...chars(KEY[o.auth === 'match' ? 'NTP' : req ? 'R1' : 'NTP']), ...header]), 'SHA-1 over the key and the 48 bytes above. The time itself isn’t secret, so nothing is encrypted.');
      }
    }).look(nak ? 'Key ID' : none ? 'Leap, version and mode' : req ? (o.auth === 'differ' ? 'Digest' : 'Transmit timestamp (T1)') : 'Receive timestamp (T2)');
  }
  const BEGIN = m => m.ev.find(e => e.fix).t + m.left;

  /* ---- Syslog, the way IOS writes it. ---- */
  const syslog = e => W.udp(way('R1', 'M'), { sport: 57611, dport: 514, name: 'syslog' }, p => {
    const pri = M.pri(23, e.sev), [, stamp, mnemonic, text] = e.text.match(/^<\d+>\d+: (.*? UTC: )(%\S+: )(.*)$/);
    p.layer('Syslog', `severity ${e.sev}`, true);
    p.f('PRI', `<${pri}>`, chars(`<${pri}>`), `Facility × 8 + severity. 23 × 8 + ${e.sev} = ${pri}. Facility 23 is local7, the IOS default. To decode one, divide by 8: the whole part is the facility, the rest the severity.`);
    p.f('Sequence number', e.line, chars(`${e.line}: `), 'IOS counts its messages. A gap in the numbers is the only sign that one was lost.');
    p.f('Timestamp', stamp.slice(0, -2), chars(stamp), 'By R1’s own clock. An asterisk in front means that the clock isn’t synchronized. The year is missing, and without “show-timezone” so is the zone.');
    p.f('Mnemonic', mnemonic.slice(0, -2), chars(mnemonic), `Facility, severity and a name: the severity appears here again, ${e.sev}. Build alerts on this string, not on the free text.`);
    p.f('Text', text, chars(text), 'Free text for people. It changes between platforms and releases.');
  }).look('PRI');

  /* ---- BER: type, length, value. A sequence is a value made of more of them. ---- */
  const size = n => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, ...W.u16(n)]), tlv = (tag, v) => [tag, ...size(v.length), ...v];
  const int = n => { const b = []; do { b.unshift(n % 256); n = Math.floor(n / 256); } while (n > 0); if (b[0] > 127) b.unshift(0); return b; };
  const oid = s => { const [a, b, ...r] = s.split('.').map(Number); return [40 * a + b, ...r.flatMap(n => { const o = [n % 128]; while ((n = Math.floor(n / 128))) o.unshift((n % 128) | 128); return o; })]; };
  const TAG = { INTEGER: 2, OID: 6, Counter32: 0x41, TimeTicks: 0x43, Counter64: 0x46, unSpecified: 0x80 }, UPS = '1.3.6.1.2.1.1.3.0';
  const IF = { 8: 'ifOperStatus', 7: 'ifAdminStatus', 1: 'ifIndex', 9: 'ifLastChange', 16: 'ifOutOctets' };
  const col = (n, i = 2) => ({ oid: `1.3.6.1.2.1.2.2.1.${n}.${i}`, name: `${IF[n]}.${i}` });
  const COMMUNITY = 'watch-ro';
  /* pdu = { tag, name, note, req, vars: [{ oid, name, type, v, show, note }] } */
  function snmp(h, seg, d) {
    const vars = d.vars.map(v => { const o = tlv(6, oid(v.oid)), x = v.type === 'unSpecified' ? [5, 0] : tlv(TAG[v.type], v.type === 'OID' ? oid(v.v) : int(v.v)); return { ...v, o, x, head: [0x30, ...size(o.length + x.length)] }; });
    const list = vars.flatMap(v => [...v.head, ...v.o, ...v.x]), lead = [...tlv(2, int(d.req)), 2, 1, 0, 2, 1, 0], body = [...lead, 0x30, ...size(list.length), ...list], com = tlv(4, chars(COMMUNITY)), all = [2, 1, 1, ...com, d.tag, ...size(body.length), ...body];
    return W.udp(h, seg, p => {
      p.layer('SNMP message', 'version 2c', true);
      p.f('Message header', `sequence, ${all.length} bytes`, [0x30, ...size(all.length)], 'Everything in SNMP is type, length, value (BER encoding). 30 is the type of a sequence, and its length follows.');
      p.f('Version', '1, v2c', [2, 1, 1], 'Type 02 is an integer, one byte long. The value is 0 for v1, 1 for v2c and 3 for v3.');
      p.f('Community', COMMUNITY, com, 'The only thing that protects v2c, and it is right here in clear text. Anyone who captures one packet has it.');
      p.layer(d.name, d.sum, true);
      p.f('PDU header', `${d.name}, ${body.length} bytes`, [d.tag, ...size(body.length)], d.note);
      p.f('Request ID', d.req, tlv(2, int(d.req)), d.idNote || 'The answer repeats it, so that the manager can match the two.');
      p.f('Error status', '0, no error', [2, 1, 0], 'An agent reports a problem here, such as a value that is too big for one packet.'); p.f('Error index', 0, [2, 1, 0], 'Which object caused the error.');
      p.f('Variable bindings', `sequence, ${list.length} bytes`, [0x30, ...size(list.length)], 'A list of pairs: an object and its value.');
      vars.forEach((v, i) => { p.layer(v.name, v.type === 'unSpecified' ? 'empty' : String(v.show ?? v.v), true);
        p.f(`Object ${i + 1}`, v.oid, [...v.head, ...v.o], v.oidNote || `${v.name}. The path through the MIB tree, in type 06. The last number is the instance: ${v.oid.endsWith('.0') ? '0 for an object that exists only once.' : 'here the ifIndex, 2.'}`);
        p.f(`Value ${i + 1}`, v.type === 'unSpecified' ? 'null' : `${v.show ?? v.v}, ${v.type}`, v.x, v.note || 'Empty in a request. The agent fills it in.'); });
    }).look(d.look);
  }
  const ticks = s => Math.round(s * 100), upNote = 'Hundredths of a second since R1’s SNMP agent started. It wraps after 497 days, and a smaller value than last time usually means a reboot.';
  const uptime = s => ({ oid: UPS, name: 'sysUpTime.0', type: 'TimeTicks', v: ticks(M.UPTIME + s), show: `${M.num(ticks(M.UPTIME + s))} (${Math.floor((M.UPTIME + s) / 86400)} days ${M.clock(s - 36000)})`, note: upNote });
  function notice(e, answer) {
    const down = e.s === 'down', inform = e.kind === 'inform', st = down ? 2 : 1;
    const vars = [uptime(e.up), { oid: '1.3.6.1.6.3.1.1.4.1.0', name: 'snmpTrapOID.0', type: 'OID', v: down ? '1.3.6.1.6.3.1.1.5.3' : '1.3.6.1.6.3.1.1.5.4', show: down ? 'linkDown' : 'linkUp', note: 'What happened, as an OID: 1.3.6.1.6.3.1.1.5.3 is linkDown and .5.4 is linkUp.', oidNote: 'snmpTrapOID.0. Version 2 traps always start with the uptime and then this object. Version 1 had fixed header fields instead.' },
      { ...col(1), type: 'INTEGER', v: 2, note: 'Which interface, as a number. It can change at a reboot, and then the poller’s graph belongs to another port.' }, { ...col(7), type: 'INTEGER', v: 1, show: '1, up', note: 'What the configuration asks for. Down here would mean that someone shut the port.' }, { ...col(8), type: 'INTEGER', v: st, show: down ? '2, down' : '1, up', note: 'What the port really does. Admin up with oper down is a failure, not a decision.' }];
    const base = { req: e.req, vars, sum: down ? 'linkDown' : 'linkUp', look: 'Value 2' };
    if (answer) return snmp(way('M', 'R1'), { sport: 162, dport: 53044 }, { ...base, tag: 0xa2, name: 'Response', note: 'Type a2 is a Response. For an inform, it just repeats the content, and that is the confirmation.', look: 'Request ID', idNote: 'The same as in the inform. This is what stops R1 from sending it again.' });
    return snmp(way('R1', 'M'), { sport: 53044, dport: 162, name: 'SNMP trap' }, { ...base, tag: inform ? 0xa6 : 0xa7, name: inform ? 'InformRequest' : 'SNMPv2-Trap', note: inform ? 'Type a6 is an inform. The receiver must answer with a Response, or it is sent again.' : 'Type a7 is a version 2 trap. No answer is expected, so nobody learns when it is lost.', idNote: inform ? 'M repeats it in its Response.' : 'Present, but nobody answers a trap.' });
  }
  function poll(e, bits, answer) {
    const out = bits === 64 ? { oid: '1.3.6.1.2.1.31.1.1.1.10.2', name: 'ifHCOutOctets.2', type: 'Counter64' } : { ...col(16), type: 'Counter32' };
    const vars = [uptime(e.t), { ...col(8), type: 'INTEGER', v: e.oper, show: e.oper === 1 ? '1, up' : '2, down', note: 'The state at this moment. What happened between two polls isn’t in here.' }, { ...col(9), type: 'TimeTicks', v: ticks(M.UPTIME + e.last), show: M.num(ticks(M.UPTIME + e.last)), note: 'The uptime at which the interface last changed state. Compare it with the last poll, and a short flap can’t hide.' },
      { ...out, v: e.val, show: M.num(e.val), note: bits === 64 ? 'Bytes sent, in 64 bits. At 100 Gb/s it would take decades to wrap. Version 1 of SNMP can’t carry this type.' : 'Bytes sent, in 32 bits. After 4,294,967,295 it starts again at zero. At 1 Gb/s that takes 34 seconds.' }];
    const base = { req: 21000 + e.t };
    return answer ? snmp(way('R1', 'M'), { sport: 161, dport: 50161 }, { ...base, vars, tag: 0xa2, name: 'Response', sum: `${out.name} = ${M.num(e.val)}`, note: 'Type a2 is a Response. It repeats the objects, now with values.', look: 'Value 4' })
      : snmp(way('M', 'R1'), { sport: 50161, dport: 161, name: 'SNMP' }, { ...base, vars: vars.map(v => ({ oid: v.oid, name: v.name, type: 'unSpecified' })), tag: 0xa0, name: 'GetRequest', sum: '4 objects', note: 'Type a0 is GET: exactly these objects. a1 is GETNEXT, the first object after each of these. a5 is GETBULK, many of them in one answer.', look: 'Object 4' });
  }

  /* ---- NetFlow version 9 ---- */
  const FIELDS = [['IPV4_SRC_ADDR', 8, 4], ['IPV4_DST_ADDR', 12, 4], ['PROTOCOL', 4, 1], ['SRC_TOS', 5, 1], ['L4_SRC_PORT', 7, 2], ['L4_DST_PORT', 11, 2], ['INPUT_SNMP', 10, 2], ['OUTPUT_SNMP', 14, 2], ['IN_BYTES', 1, 8], ['IN_PKTS', 2, 8], ['FIRST_SWITCHED', 22, 4], ['LAST_SWITCHED', 21, 4]];
  /* f = { t, off, seq, recs, template, unread } */
  function netflow(f) {
    const up = s => Math.round((M.UPTIME + s) * 1000), recs = f.recs || [], unix = M.EPOCH + f.t + (f.off || 0);
    return W.udp(way('R1', 'M'), { sport: 50101, dport: 2055, name: 'NetFlow' }, p => {
      p.layer('NetFlow version 9', `sequence ${f.seq}`, true);
      p.f('Version', 9, W.u16(9), 'IPFIX is the standard that grew out of version 9, and it says 10 here. Version 5 had one fixed record and no IPv6.');
      p.f('Count', recs.length + (f.template ? 1 : 0), W.u16(recs.length + (f.template ? 1 : 0)), 'Records in this packet, templates and data together.');
      p.f('System uptime', `${M.num(up(f.t))} ms`, u32(up(f.t)), 'The start and end times below use the same scale, so the collector needs this value and the next one to turn them into a time of day.');
      p.f('Export time', M.clock(f.t + (f.off || 0)), u32(unix), 'By the exporter’s clock, in seconds since 1970. If that clock is wrong, so is every time that the collector computes.');
      p.f('Sequence number', f.seq, u32(f.seq), 'Counts export packets. A gap is the collector’s only sign of a loss. IPFIX counts data records instead.');
      p.f('Source ID', 0, u32(0), 'Tells several exporters inside one device apart. Template numbers are only valid within one source.');
      if (f.template) {
        p.layer('Template 256', `${FIELDS.length} fields`, true);
        p.f('Flow set ID', '0, template', W.u16(0), '0 announces templates. Data uses the number of its template, 256 or higher.'); p.f('Length', 8 + FIELDS.length * 4, W.u16(8 + FIELDS.length * 4), 'Bytes in this flow set, with its header.');
        p.f('Template ID', 256, W.u16(256), 'The name that data flow sets will use.'); p.f('Field count', FIELDS.length, W.u16(FIELDS.length), 'How many type and length pairs follow.');
        const key = 7; FIELDS.forEach(([n, type, len], i) => p.f(`Field ${i + 1}`, `${n}, ${len} byte${len > 1 ? 's' : ''}`, [...W.u16(type), ...W.u16(len)], `Type ${type}, length ${len}. ` + (i < key ? 'Part of the flow key. Packets that agree in all seven key fields belong to one flow.' : n === 'IN_BYTES' ? 'Eight bytes, because 4 GB pass quickly on a fast link. The template lets the exporter choose.' : 'Not part of the key. It is collected for each flow.')));
      }
      if (recs.length) {
        const fixed = 42, len = 4 + fixed * recs.length, fill = (4 - (len % 4)) % 4;
        p.layer('Data flow set', `template 256${f.unread ? ', which M doesn’t have' : ''}`, true);
        p.f('Flow set ID', 256, W.u16(256), f.unread ? 'M has no template 256, so everything below is bytes without a meaning. You can read it here only because this page knows the template.' : 'Look up template 256 to read what follows. The record itself has no names and no types.'); p.f('Flow set length', len + fill, W.u16(len + fill), 'With its header and padding.');
        for (const r of recs) {
          const mb = r.last > r.first ? `, ${Math.round((r.bytes * 8) / (r.last - r.first) / 1e5) / 10} Mb/s` : '';
          p.layer('Flow record', `${r.src} → ${r.dst}${mb}`, true);
          p.f('Source address', r.src, W.ip(r.src), 'Key field. This is who, the one thing that a counter can’t tell you.'); p.f('Destination address', r.dst, W.ip(r.dst), 'Key field.');
          p.f('Protocol', r.proto === 6 ? '6, TCP' : '17, UDP', [r.proto], 'Key field.'); p.f('Type of service', 0, [0], 'Key field. It shows whether a flow is marked as you planned.');
          p.f('Source port', r.sport, W.u16(r.sport), 'Key field.'); p.f('Destination port', r.dport, W.u16(r.dport), 'Key field. Usually the best hint at the application.');
          p.f('Input interface', r.input, W.u16(r.input), 'Key field, as an ifIndex. The collector asks SNMP for the name.'); p.f('Output interface', r.output, W.u16(r.output), 'Also an ifIndex. Not a key here. 0 often means that the packets were dropped.');
          p.f('Bytes', M.num(r.bytes), u64(r.bytes), 'Counted at layer 3, so it is a little less than the interface counter shows.'); p.f('Packets', M.num(r.pkts), u64(r.pkts), 'Bytes divided by packets gives the average size. Many flows with one small packet each look like a scan.');
          p.f('First packet', `uptime ${M.num(up(r.first))} ms`, u32(up(r.first)), 'In uptime milliseconds, which wrap after 49.7 days.'); p.f('Last packet', `uptime ${M.num(up(r.last))} ms`, u32(up(r.last)), 'The rate is the bytes divided by last minus first.');
        }
        if (fill) p.f('Padding', `${fill} bytes`, Array(fill).fill(0), 'Fills the flow set to a multiple of four bytes.');
      }
    }).look(f.look || (f.unread ? 'Flow set ID' : recs.length ? 'Bytes' : 'Template ID'));
  }

  /* The packets that belong to one event of incident(). part 0 is the first packet, part 1 the answer. */
  const report = (m, e, part) => (e.kind === 'syslog' ? syslog(e) : e.kind === 'flow' ? netflow({ t: e.t, off: m.off, seq: e.seq, recs: e.recs, template: true }) : e.kind === 'poll' ? poll(e, m.o.bits, part) : notice(e, part));
  const DATA = { A: MAC.A };
  function first(f) {
    const h = { smac: DATA.A, dmac: MAC.R1A, src: f.src, dst: f.dst };
    if (f.proto === 6) return W.tcp(h, { sport: f.sport, dport: f.dport, seq: 1000, flags: ['SYN'], mss: 1460, open: true }).look('Source port');
    return W.udp(h, { sport: f.sport, dport: 53, name: 'DNS', open: true }, p => {
      p.layer('DNS', 'query for www.example.com'); p.f('Identifier', '0x2a01', [0x2a, 1], 'Matches the answer to the question.'); p.f('Flags', 'query, recursion desired', [1, 0], 'A question, and please find the answer for me.'); p.f('Counts', '1 question', [0, 1, 0, 0, 0, 0, 0, 0], 'Questions, answers, authority and additional records.');
      p.f('Question', 'www.example.com, A', [3, ...chars('www'), 7, ...chars('example'), 3, ...chars('com'), 0, 0, 1, 0, 1], 'NetFlow doesn’t look this deep. It counts the packet and never sees the name.');
    }).look('Source port');
  }
  const flow = (e, known) => (e.kind === 'data' ? first(e.f) : netflow({ t: e.t, seq: e.seq, recs: e.recs, template: e.kind === 'template', unread: e.kind === 'flow' && !known }));
  const api = { ntp, syslog, notice, poll, netflow, report, flow, sha1, oid, tlv };
  if (node) module.exports = api; else root.MonitoringPackets = api;
})(typeof self !== 'undefined' ? self : this);
