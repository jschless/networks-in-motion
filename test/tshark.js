/* Shared packet checks. wellFormed: every byte belongs to one explained field. judge: Wireshark finds nothing wrong. */
const { after } = require('node:test');
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const missing = !!spawnSync('tshark', ['-v']).error;
function wellFormed(all) {
  for (const p of all) {
    let at = 0;
    for (const l of p.layers) for (const f of l.fields) { assert.equal(f.o, at, `${l.name}, ${f.n}`); at += f.l; assert.ok(f.note, f.n); }
    assert.equal(at, p.bytes.length);
    assert.ok(p.bytes.every(b => Number.isInteger(b) && b >= 0 && b < 256));
    assert.ok(p.layers.some(l => l.fields.some(f => f.n === p.focus)), `focus ${p.focus}`);
  }
}
/* allow: warnings to accept. prefs: extra Wireshark preferences, such as 'vrrp.v3_checksum_as_in_v2:TRUE'.
   link: the pcap link type, 1 for Ethernet and 127 for 802.11 with radiotap. A packet with .wire was longer than the bytes it kept.
   Returns the -V text, so a test can also assert that Wireshark read the values the page shows. */
function judge(all, { allow = [], prefs = [], link = 1 } = {}) {
  const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const parts = [Buffer.from('d4c3b2a1020004000000000000000000ffff0000', 'hex'), u32(link)];
  all.forEach((p, i) => parts.push(u32(i), u32(0), u32(p.bytes.length), u32(p.wire || p.bytes.length), Buffer.from(p.bytes)));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wire-')), file = path.join(dir, 'all.pcap');
  fs.writeFileSync(file, Buffer.concat(parts));
  const run = (...a) => execFileSync('tshark', ['-r', file, '-o', 'ip.check_checksum:TRUE', '-o', 'tcp.check_checksum:TRUE', '-o', 'udp.check_checksum:TRUE', ...prefs.flatMap(p => ['-o', p]), ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1e9 });
  const text = run('-V');
  assert.equal(run('-Y', '_ws.malformed || ip.checksum.status == 0 || icmp.checksum.status == 0 || tcp.checksum.status == 0 || udp.checksum.status == 0 || icmpv6.checksum.status == 0').trim(), '');
  const bad = text.split('\n').filter(l => /\[incorrect|incorrect, should|Malformed|Expert Info \((Error|Warning)/i.test(l) && !allow.some(a => l.includes(a)));
  assert.deepEqual(bad, []);
  fs.rmSync(dir, { recursive: true });
  return text;
}
/* has(text) returns a check that gathers every miss and reports them together, with the lines that look nearest,
   so one run against another Wireshark version shows everything that differs. */
function has(text) {
  const misses = [];
  /* Older versions write "Type: 3 (Name)", newer ones "Type: Name (3)". Search a copy with the older order too. */
  text += '\n' + text.replace(/^([^:\n]+: )(.+) \((\d+|0x[0-9a-f]+)\)$/gmi, '$1$3 ($2)');
  after(() => assert.equal(misses.join('\n'), ''));
  return re => {
    if (re.test(text)) return;
    const word = (re.source.match(/[a-z]{4,}/gi) || ['']).sort((a, b) => b.length - a.length)[0].toLowerCase();
    misses.push(`${re} not found. Near: ${[...new Set(text.split('\n').filter(l => l.toLowerCase().includes(word)).map(l => l.trim()))].slice(0, 6).join(' | ')}`);
  };
}
module.exports = { wellFormed, judge, has, missing };
