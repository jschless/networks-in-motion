/* Shared parts for access control: MD5, RADIUS, EAP and EAPOL. No DOM. Needs Wire. */
(function (root) {
  const Wire = root.Wire || require('./wire.js');
  const u16 = n => [n >> 8 & 255, n & 255], u32 = n => [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255];
  const chars = s => [...s].map(c => c.charCodeAt(0)), hexs = b => b.map(x => x.toString(16).padStart(2, '0')).join('');
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
  const R = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];
  /* Bytes in, 16 bytes out. */
  function md5(msg) {
    const m = [...msg, 0x80]; while (m.length % 64 !== 56) m.push(0);
    const bits = msg.length * 8; m.push(bits & 255, bits >>> 8 & 255, bits >>> 16 & 255, bits >>> 24, 0, 0, 0, 0);
    const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
    for (let o = 0; o < m.length; o += 64) {
      let [a, b, c, d] = h;
      for (let i = 0; i < 64; i++) {
        const r = i >> 4, g = [i, 5 * i + 1, 3 * i + 5, 7 * i][r] % 16;
        const f = [b & c | ~b & d, d & b | ~d & c, b ^ c ^ d, c ^ (b | ~d)][r];
        const x = a + f + K[i] + (m[o + g * 4] | m[o + g * 4 + 1] << 8 | m[o + g * 4 + 2] << 16 | m[o + g * 4 + 3] << 24) | 0, s = R[r][i % 4];
        [a, d, c, b] = [d, c, b, b + (x << s | x >>> 32 - s) | 0];
      }
      [a, b, c, d].forEach((x, i) => { h[i] = h[i] + x | 0; });
    }
    return h.flatMap(x => [x & 255, x >>> 8 & 255, x >>> 16 & 255, x >>> 24]);
  }
  function hmac(key, msg) {
    const k = key.length > 64 ? md5(key) : [...key]; while (k.length < 64) k.push(0);
    return md5([...k.map(x => x ^ 0x5c), ...md5([...k.map(x => x ^ 0x36), ...msg])]);
  }

  /* RADIUS. attrs: [{ type, name, shown, bytes, note }], value bytes only, 1 to 253 of them.
     Requests: auth is the 16-byte random authenticator. Answers: reqAuth is the authenticator of the request they answer.
     CoA and Disconnect requests (43, 40) and Accounting-Request (4) need neither. mac: false leaves out Message-Authenticator. */
  const CODES = { 1: 'Access-Request', 2: 'Access-Accept', 3: 'Access-Reject', 4: 'Accounting-Request', 5: 'Accounting-Response', 11: 'Access-Challenge', 40: 'Disconnect-Request', 41: 'Disconnect-ACK', 42: 'Disconnect-NAK', 43: 'CoA-Request', 44: 'CoA-ACK', 45: 'CoA-NAK' };
  function radius(h, { code, id, sport = 1812, dport = 1812, secret, auth, reqAuth, attrs = [], mac = code !== 4 && code !== 5, summary, open = true }) {
    const zero = Array(16).fill(0), key = chars(secret), list = mac ? [...attrs, { type: 80, name: 'Message-Authenticator', bytes: zero }] : attrs;
    const n = 20 + list.reduce((s, a) => s + a.bytes.length + 2, 0), head = [code, id, ...u16(n)], seed = code === 1 ? auth : reqAuth || zero;
    const body = () => list.flatMap(a => [a.type, a.bytes.length + 2, ...a.bytes]);
    if (mac) list[list.length - 1] = { type: 80, name: 'Message-Authenticator', shown: 'HMAC-MD5', bytes: hmac(key, [...head, ...seed, ...body()]), note: 'A keyed hash over the whole message. Without it, somebody on the path could change the answer. Check that both sides require it.' };
    const sum = code === 1 ? auth : md5([...head, ...seed, ...body(), ...key]);
    return Wire.udp(h, { sport, dport, name: 'RADIUS' }, p => {
      p.layer('RADIUS', summary || CODES[code], open);
      p.f('Code', `${code}, ${CODES[code]}`, [code], 'What kind of message this is.');
      p.f('Identifier', id, [id], 'Pairs an answer with its request.');
      p.f('Length', n, u16(n), 'The whole RADIUS message, attributes included.');
      p.f('Authenticator', hexs(sum), sum, code === 1 ? 'Random for each request. It also hides the User-Password attribute.' : 'An MD5 hash over this message and the shared secret. If the secrets differ, the check fails and the receiver drops the message without a word.');
      for (const a of list) p.f(a.name, a.shown ?? hexs(a.bytes), [a.type, a.bytes.length + 2, ...a.bytes], `Attribute ${a.type}. ${a.note}`);
    }).look('Code');
  }
  /* Attribute values that need more than plain bytes. */
  const text = s => chars(s), int = u32;
  const password = (pw, secret, auth) => { const b = chars(pw); while (b.length % 16 || !b.length) b.push(0); let prev = auth, out = []; for (let i = 0; i < b.length; i += 16) { prev = md5([...chars(secret), ...prev]).map((x, j) => x ^ b[i + j]); out.push(...prev); } return out; };
  const vendor = (id, type, bytes) => [...u32(id), type, bytes.length + 2, ...bytes];

  /* EAP as bytes, for the EAP-Message attribute, and as an Ethernet frame between supplicant and authenticator. */
  const EAP = { 1: 'Request', 2: 'Response', 3: 'Success', 4: 'Failure' };
  const TYPES = { 1: 'Identity', 3: 'Nak', 4: 'MD5-Challenge', 13: 'EAP-TLS', 25: 'PEAP' };
  const eap = ({ code, id, type, data = [] }) => { const n = code > 2 ? 4 : 5 + data.length; return [code, id, ...u16(n), ...(code > 2 ? [] : [type, ...data])]; };
  const PAE = '01:80:c2:00:00:03';
  /* e: { code, id, type, data, shown, note }, or null for EAPOL-Start (type 1) and EAPOL-Logoff (type 2). */
  function eapol({ smac, dmac = PAE }, { type = 0, version = 2, e = null }) {
    const p = new Wire.Packet(), n = e ? eap(e).length : 0, T = { 0: 'EAP packet', 1: 'Start', 2: 'Logoff' };
    Wire.ether(p, { smac, dmac }, 0x888e, '802.1X');
    p.layer('802.1X', T[type], !e);
    p.f('Version', version, [version], '1 is the standard of 2001, 2 of 2004 and 3 of 2010. Receivers accept a number they don’t know.');
    p.f('Type', `${type}, ${T[type]}`, [type], type === 1 ? 'The device asks the switch to begin.' : type === 2 ? 'The device says goodbye, and the port closes.' : 'Carries one EAP message.');
    p.f('Length', n, u16(n), 'Bytes that follow in this message, without padding.');
    if (e) {
      p.layer('EAP', `${EAP[e.code]}${e.code < 3 ? ', ' + TYPES[e.type] : ''}`, true);
      p.f('Code', `${e.code}, ${EAP[e.code]}`, [e.code], e.code > 2 ? 'The final word to the device. It carries nothing else.' : 'Requests come from the network side, responses from the device.');
      p.f('Identifier', e.id, [e.id], 'A response repeats the number of its request.');
      p.f('Length', n, u16(n), 'The EAP message, from the code to the end.');
      if (e.code < 3) { p.f('Type', `${e.type}, ${TYPES[e.type]}`, [e.type], 'The method, or 1 for the question of who this is.'); if (e.data?.length) p.f('Data', e.shown ?? hexs(e.data), e.data, e.note || 'Depends on the method.'); }
    }
    Wire.pad(p); return p.look('Type');
  }
  const api = { md5, hmac, chars, hexs, radius, text, int, password, vendor, eap, eapol, CODES, PAE };
  if (typeof module !== 'undefined') module.exports = api; else root.Auth = api;
})(typeof window === 'undefined' ? globalThis : window);
