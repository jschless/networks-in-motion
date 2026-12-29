/* The arithmetic of WPA2-Personal: SHA-1, HMAC, PBKDF2, the 802.11 PRF, AES, key wrap and CCMP's CCM. Bytes in, bytes out.
   Written for clarity on small inputs. test/wjoin.test.js compares every function with Node's own crypto. */
(function (root) {
  const u32 = n => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], rol = (x, n) => (x << n) | (x >>> (32 - n));
  const chars = s => [...s].map(c => c.charCodeAt(0)), hex = b => b.map(x => x.toString(16).padStart(2, '0')).join('');
  const IV = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0], W = new Int32Array(80);
  /* One 64-byte block, given as 16 words. */
  function round(h, m) {
    for (let i = 0; i < 16; i++) W[i] = m[i];
    for (let i = 16; i < 80; i++) W[i] = rol(W[i - 3] ^ W[i - 8] ^ W[i - 14] ^ W[i - 16], 1);
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? ((b & c) | (~b & d)) + 0x5a827999 : i < 40 ? (b ^ c ^ d) + 0x6ed9eba1 : i < 60 ? ((b & c) | (b & d) | (c & d)) + 0x8f1bbcdc : (b ^ c ^ d) + 0xca62c1d6;
      const t = (rol(a, 5) + f + e + W[i]) | 0; e = d; d = c; c = rol(b, 30); b = a; a = t;
    }
    return [(h[0] + a) | 0, (h[1] + b) | 0, (h[2] + c) | 0, (h[3] + d) | 0, (h[4] + e) | 0];
  }
  const words = (b, o) => Array.from({ length: 16 }, (_, i) => (b[o + 4 * i] << 24) | (b[o + 4 * i + 1] << 16) | (b[o + 4 * i + 2] << 8) | b[o + 4 * i + 3]);
  /* h and done let a hash go on from a state that has already read `done` bytes. */
  function hash(msg, h = IV, done = 0) {
    const m = [...msg, 0x80]; while (m.length % 64 !== 56) m.push(0);
    m.push(0, 0, 0, 0, ...u32((msg.length + done) * 8));
    for (let o = 0; o < m.length; o += 64) h = round(h, words(m, o));
    return h;
  }
  const sha1 = msg => hash(msg).flatMap(u32);
  const pads = key => { const k = key.length > 64 ? sha1(key) : [...key]; while (k.length < 64) k.push(0); return [0x36, 0x5c].map(x => round(IV, words(k.map(b => b ^ x), 0))); };
  const mac = ([i, o], msg) => hash(hash(msg, i, 64).flatMap(u32), o, 64);
  const hmac = (key, msg) => mac(pads(key), msg).flatMap(u32);
  /* 802.11 turns a passphrase into the PMK with PBKDF2: 4,096 rounds, the SSID as salt, 32 bytes. */
  function pbkdf2(pass, salt, rounds = 4096, len = 32) {
    const p = pads(chars(pass)), out = [];
    for (let n = 1; out.length < len; n++) {
      let u = mac(p, [...chars(salt), ...u32(n)]); const x = [...u];
      /* A 20-byte message behind a 64-byte key block fits in one block, so the padding never changes. */
      const tail = [0x80000000 | 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 672];
      for (let r = 1; r < rounds; r++) { u = round(p[1], round(p[0], u.concat(tail)).concat(tail)); for (let i = 0; i < 5; i++) x[i] ^= u[i]; }
      out.push(...x.flatMap(u32));
    }
    return out.slice(0, len);
  }
  const less = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
  const sorted = (a, b) => (less(a, b) ? [...a, ...b] : [...b, ...a]);
  /* The 802.11 PRF: HMAC-SHA1 over a label, a zero byte, the data and a counter. */
  const prf = (key, label, data, len) => { const out = []; for (let i = 0; out.length < len; i++) out.push(...hmac(key, [...chars(label), 0, ...data, i])); return out.slice(0, len); };
  const ptk = (pmk, aa, spa, anonce, snonce) => { const k = prf(pmk, 'Pairwise key expansion', [...sorted(aa, spa), ...sorted(anonce, snonce)], 48); return { kck: k.slice(0, 16), kek: k.slice(16, 32), tk: k.slice(32), all: k }; };

  const x2 = a => ((a << 1) ^ (a & 128 ? 0x1b : 0)) & 255, S = [];
  { let p = 1, q = 1; do { p = p ^ x2(p); q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 128) q ^= 9; const r = n => ((q << n) | (q >> (8 - n))) & 255; S[p] = (q ^ r(1) ^ r(2) ^ r(3) ^ r(4) ^ 0x63) & 255; } while (p !== 1); S[0] = 0x63; }
  function expand(key) { const w = [...key]; let c = 1; for (let i = 16; i < 176; i += 4) { let t = w.slice(i - 4, i); if (i % 16 === 0) { t = [S[t[1]] ^ c, S[t[2]], S[t[3]], S[t[0]]]; c = x2(c); } for (let j = 0; j < 4; j++) w.push(w[i - 16 + j] ^ t[j]); } return w; }
  function aes(key, block) {
    const w = expand(key); let s = block.map((b, i) => b ^ w[i]);
    for (let r = 1; r <= 10; r++) {
      s = s.map((_, i) => S[s[(i + 4 * (i % 4)) % 16]]);
      if (r < 10) s = s.map((a, i) => { const c = i & 12, n = k => s[c + ((i + k) & 3)]; return x2(a) ^ x2(n(1)) ^ n(1) ^ n(2) ^ n(3); });
      s = s.map((b, i) => b ^ w[16 * r + i]);
    }
    return s;
  }
  /* RFC 3394. The data is a multiple of 8 bytes, at least 16. The result is 8 bytes longer. */
  function wrap(kek, data) {
    let a = Array(8).fill(0xa6); const r = []; for (let i = 0; i < data.length; i += 8) r.push(data.slice(i, i + 8));
    for (let j = 0; j < 6; j++) r.forEach((x, i) => { const b = aes(kek, [...a, ...x]); a = b.slice(0, 8); a[7] ^= r.length * j + i + 1; r[i] = b.slice(8); });
    return [...a, ...r.flat()];
  }
  /* CCM with an 8-byte check and a 2-byte length, as CCMP uses it. Returns the encrypted data and the check. */
  function ccm(key, nonce, aad, data) {
    const pad = b => [...b, ...Array((16 - (b.length % 16)) % 16).fill(0)], len = n => [n >> 8, n & 255], xor = (a, b) => a.map((x, i) => x ^ b[i]);
    const m = [0x59, ...nonce, ...len(data.length), ...pad([...len(aad.length), ...aad]), ...pad(data)], ctr = i => aes(key, [1, ...nonce, ...len(i)]);
    let x = Array(16).fill(0); for (let i = 0; i < m.length; i += 16) x = aes(key, xor(x, m.slice(i, i + 16)));
    const out = []; for (let i = 0; i < data.length; i += 16) { const b = data.slice(i, i + 16); out.push(...xor(b, ctr(i / 16 + 1))); }
    return { data: out, mic: xor(x, ctr(0)).slice(0, 8) };
  }
  const api = { chars, hex, sha1, hmac, pbkdf2, prf, ptk, aes, wrap, ccm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WjoinCrypto = api;
})(typeof self !== 'undefined' ? self : this);
