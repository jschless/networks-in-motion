/* Shared packet checks. wellFormed: every byte belongs to one explained field. judge: Wireshark finds nothing wrong. */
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
   Returns the -V text, so a test can also assert that Wireshark read the values the page shows. */
function judge(all, { allow = [], prefs = [] } = {}) {
  const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const parts = [Buffer.from('d4c3b2a1020004000000000000000000ffff000001000000', 'hex')];
  all.forEach((p, i) => parts.push(u32(i), u32(0), u32(p.bytes.length), u32(p.bytes.length), Buffer.from(p.bytes)));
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
module.exports = { wellFormed, judge, missing };
