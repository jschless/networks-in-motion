const test = require('node:test'), assert = require('node:assert');
const W = require('../src/js/wire.js'), B = require('../src/js/bgp-wire.js'), L = require('../src/js/labels.js'), T = require('./tshark.js'), A = B.A;
const mac = { smac: '02:00:00:00:00:01', dmac: '02:00:00:00:00:02' };
let port = 50000;
const one = body => B.send({ ...mac, src: '10.0.0.1', dst: '10.0.0.2', ttl: 255 }, { sport: port++, seq: 1000, ack: 2000 }, body);
const base = (nh = '10.0.0.1') => [A.nextHop(nh), A.asPath([65001, 4200000001]), A.origin()];
const all = [
  one(p => B.open(p, { as: 65001, id: '10.255.0.1', hold: 90, caps: ['ipv4', 'ipv6', 'vpnv4', 'evpn', 'refresh', 'as4', { gr: 120 }] })), one(p => B.open(p, { as: 4200000001, id: '10.255.0.2' })),
  one(B.keepalive), one(p => B.refresh(p, { family: 'vpnv4' })), one(p => B.notification(p, { code: 2, sub: 2, data: [0xfd, 0xe9] })), one(p => B.notification(p, { code: 4 })), one(p => B.notification(p, { code: 6, sub: 1 })),
  one(p => B.update(p, { withdrawn: ['10.9.0.0/16'], attrs: [...base(), A.med(50), A.localPref(200), A.communities(['65001:300', 'no-export', 'blackhole']), A.largeCommunities(['4200000001:1:2']), A.originator('10.255.0.9'), A.clusterList(['10.255.0.7', '10.255.0.8'])], routes: ['10.1.0.0/16', '10.2.3.0/24', '0.0.0.0/0'] })),
  one(p => B.update(p, { attrs: [A.origin('incomplete'), A.asPath([65001, [65010, 65020]]), A.nextHop('10.0.0.1'), A.atomic(), A.aggregator(65001, '10.255.0.1')], routes: ['10.0.0.0/8'] })),
  one(p => B.update(p, { withdrawn: ['10.1.0.0/16'] })), one(p => B.update(p, {})),
  one(p => { B.update(p, { attrs: [A.origin(), A.asPath([]), A.nextHop('10.0.0.1'), A.localPref(100)], routes: ['10.7.0.0/16'] }); B.keepalive(p); }),
  one(p => B.update(p, { attrs: [A.origin(), A.asPath([65001]), A.reach('ipv6', '2001:db8::1', ['2001:db8:1::/48'])] })), one(p => B.update(p, { attrs: [A.unreach('ipv6', ['2001:db8:1::/48'])] })),
  one(p => B.update(p, { attrs: [A.origin(), A.asPath([]), A.localPref(100), A.extCommunities([{ rt: '65000:10' }, { soo: '65000:7' }]), A.reach('vpnv4', '10.255.0.1', [{ prefix: '10.1.1.0/24', rd: '65000:10', label: 24001 }, { prefix: '10.1.2.0/24', rd: '10.255.0.1:10', label: 24002 }])] })),
  one(p => B.update(p, { attrs: [A.unreach('vpnv4', [{ prefix: '10.1.1.0/24', rd: '65000:10' }])] })),
  one(p => B.update(p, { attrs: [A.origin(), A.asPath([]), A.localPref(100), A.extCommunities([{ rt: '65000:10100' }, { rt: '65000:50001' }, { encap: 'VXLAN' }, { rmac: '02:00:00:00:0a:01' }, { mobility: 3 }]), A.reach('evpn', '10.255.0.1', [{ type: 2, rd: '10.255.0.1:100', mac: '02:00:00:00:00:aa', ip: '10.1.1.10', vni: 10100, l3vni: 50001 }, { type: 2, rd: '10.255.0.1:100', mac: '02:00:00:00:00:ab', vni: 10100 }])] })),
  one(p => B.update(p, { attrs: [A.origin(), A.asPath([]), A.localPref(100), A.extCommunities([{ rt: '65000:10100' }, { encap: 'VXLAN' }]), A.pmsi({ vni: 10100, ip: '10.255.0.1' }), A.reach('evpn', '10.255.0.1', [{ type: 3, rd: '10.255.0.1:100', ip: '10.255.0.1' }])] })),
  one(p => B.update(p, { attrs: [A.origin(), A.asPath([]), A.localPref(100), A.extCommunities([{ rt: '65000:50001' }]), A.reach('evpn', '10.255.0.1', [{ type: 5, rd: '10.255.0.1:1', prefix: '10.8.0.0/16', vni: 50001 }])] })),
  L.frame(mac, [{ label: 16004, ttl: 62 }, { label: 24001, ttl: 63, tc: 5 }], p => W.udpOn(p, { src: '10.1.1.10', dst: '10.2.2.20', ttl: 63 }, { sport: 40000, dport: 5001 }, p => { p.layer('Data', '20 bytes'); p.f('Data', '20 bytes', Array(20).fill(65), 'Filler.'); }))].map(p => p.look(p.layers[2] && p.layers[p.layers.length - 1].fields[0].n));

test('refuses what it doesn’t know', () => { assert.throws(() => one(p => B.open(p, { as: 1, id: '10.0.0.1', caps: ['typo'] }))); assert.throws(() => one(p => B.update(p, { attrs: [A.reach('evpn', '10.0.0.1', [{ type: 9, rd: '1:1' }])] }))); });
test('packets', { skip: T.missing }, () => {
  T.wellFormed(all); const text = T.judge(all), has = T.has(text);
  /* Wireshark shows the VNI fields of types 2 and 5 as MPLS labels, which are the upper 20 of the same 24 bits: 10100 >> 4 is 631 and 50001 >> 4 is 3125. */
  for (const r of [/My AS: 23456/i, /AS number: 4200000001/i, /Hold time: 90\b/i, /BGP identifier: 10\.255\.0\.1/i, /Multiple exit discriminator: 50\b|MULTI_EXIT_DISC: 50\b/i, /Local preference: 200\b|LOCAL_PREF: 200\b/i, /65001:300\b/, /NO_EXPORT/i, /4200000001:1:2/, /10\.255\.0\.7/, /10\.2\.3\.0\/24/, /10\.9\.0\.0\/16/, /AS_SET/i, /2001:db8:1::\/48/i, /Label Stack=24001|24001/i, /65000:10\b/, /24002/, /VNI: 10100\b/i, /Label 1: 631\b/i, /Label 2: 3125\b/i, /02:00:00:00:00:aa/i, /10\.1\.1\.10/, /Sequence number: 3\b/i, /IP prefix: 10\.8\.0\.0|10\.8\.0\.0/i, /MPLS Label: 16004|Label: 16004/i, /Bad Peer AS/i, /Hold Timer Expired/i])
    has(r);
});
