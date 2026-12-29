const test = require('node:test'), assert = require('node:assert');
const W = require('../src/js/wire.js'), U = require('../src/js/tunnel.js'), T = require('./tshark.js');
const L = { smac: '02:00:00:00:00:01', dmac: '02:00:00:00:00:02' }, out = { src: '203.0.113.1', dst: '198.51.100.2', ttl: 255 }, inn = { src: '10.1.1.10', dst: '10.2.2.20', ttl: 63 };
const start = () => { const p = new W.Packet(); W.ether(p, L, 0x800, 'IPv4'); return p; };
const data = p => W.udpOn(p, inn, { sport: 40000, dport: 5001 }, p => { p.layer('Data', '37 bytes'); p.f('Data', '37 bytes', Array(37).fill(65), 'Filler.'); });
const esp = o => U.esp(start(), out, { spi: 0xc0ffee01, seq: 7, ...o }, o.next === 47 ? p => U.greHeader(p, {}, data) : data).look('Sequence number');
const gre = o => U.gre(start(), out, o, data).look('Protocol type');
const shown = [gre({}), gre({ key: 100 }), esp({}), esp({ next: 47, seq: 8 }), esp({ natt: true, seq: 9 })];
const tagged = Object.assign(new W.Packet()); W.ether(tagged, { ...L, tag: 20, pcp: 5 }, 0x800, 'IPv4'); data(tagged).look('Priority and VLAN ID');

test('sizes', () => {
  assert.equal(gre({}).bytes.length, 14 + 24 + 65); assert.equal(gre({ key: 1 }).bytes.length, 14 + 28 + 65);
  for (const natt of [false, true]) assert.equal(esp({ natt }).bytes.length, 14 + 20 + U.espBytes(65, natt));
  for (const o of [{}, { next: 47 }, { natt: true }]) assert.equal(esp(o).bytes.length, esp({ ...o, opened: true }).bytes.length, 'opening a packet doesn’t change its size');
  for (let n = 1; n < 1500; n++) assert.equal((U.espBytes(n) - 32) % 4, 0);
});
test('packets', { skip: T.missing }, () => {
  T.wellFormed([...shown, tagged, esp({ opened: true }), esp({ next: 47, opened: true })]);
  const has = T.has(T.judge([...shown, tagged]));
  has(/Generic Routing Encapsulation/i); has(/Key: 0x0*64\b/i); has(/SPI: 0xc0ffee01/i); has(/Sequence: 7\b/i); has(/UDP Encapsulation of IPsec/i); has(/Destination Address: 10\.2\.2\.20|Dst: 10\.2\.2\.20/i); has(/101\. .*\(5\)|101\. .*= Priority: .*5/i); has(/ID: 20\b/);
});
