/* The arithmetic of MACsec: AES-CMAC, the 802.1X key derivation and AES-GCM. Bytes in, bytes out. AES and the key wrap come from WjoinCrypto.
   Written for clarity on small inputs. test/dot1x-macsec.test.js compares every function with Node's own crypto. */
(function (root) {
  const C = typeof module !== 'undefined' && module.exports ? require('./wjoin-crypto.js') : root.WjoinCrypto;
  const { aes, chars } = C, xor = (a, b) => a.map((x, i) => x ^ b[i]), zero = n => Array(n).fill(0);
  const u16 = n => [n >> 8 & 255, n & 255], u32 = n => [...u16(n >>> 16), ...u16(n & 65535)];
  /* RFC 4493. */
  function cmac(key, msg) {
    const dbl = b => { const o = b.map((x, i) => (x << 1 | (b[i + 1] || 0) >> 7) & 255); if (b[0] & 128) o[15] ^= 0x87; return o; };
    const k1 = dbl(aes(key, zero(16))), k2 = dbl(k1), n = Math.max(1, Math.ceil(msg.length / 16)), whole = msg.length > 0 && msg.length % 16 === 0;
    const last = msg.slice(16 * (n - 1)), end = whole ? xor(last, k1) : xor([...last, 128, ...zero(15 - last.length)], k2);
    let x = zero(16); for (let i = 0; i < n - 1; i++) x = aes(key, xor(x, msg.slice(16 * i, 16 * i + 16)));
    return aes(key, xor(x, end));
  }
  /* IEEE 802.1X, 6.2.1, for 128 bits: one round of CMAC over a counter, a label, a zero byte, the context and the length in bits. */
  const kdf = (key, label, context) => cmac(key, [1, ...chars(label), 0, ...context, ...u16(128)]);
  /* Everything that comes from one CAK. The first 16 bytes of its name go into the derivation. */
  const keys = (cak, ckn) => { const id = [...ckn, ...zero(16)].slice(0, 16); return { kek: kdf(cak, 'IEEE8021 KEK', id), ick: kdf(cak, 'IEEE8021 ICK', id) }; };
  const big = b => b.reduce((s, x) => s << 8n | BigInt(x), 0n), small = n => Array.from({ length: 16 }, (_, i) => Number(n >> BigInt(120 - 8 * i) & 255n));
  /* NIST SP 800-38D with a 12-byte IV and a 16-byte check. */
  function gcm(key, iv, aad, data) {
    const H = big(aes(key, zero(16))), R = 0xe1n << 120n, ctr = n => aes(key, [...iv, ...u32(n)]);
    const mul = x => { let z = 0n, v = H; for (let i = 127n; i >= 0n; i--) { if (x >> i & 1n) z ^= v; v = v & 1n ? v >> 1n ^ R : v >> 1n; } return z; };
    const out = []; for (let i = 0; i < data.length; i += 16) out.push(...xor(data.slice(i, i + 16), ctr(i / 16 + 2)));
    const pad = b => [...b, ...zero((16 - b.length % 16) % 16)], all = [...pad(aad), ...pad(out), ...u32(0), ...u32(aad.length * 8), ...u32(0), ...u32(data.length * 8)];
    let y = 0n; for (let i = 0; i < all.length; i += 16) y = mul(y ^ big(all.slice(i, i + 16)));
    return { data: out, icv: xor(small(y), ctr(1)) };
  }
  const api = { cmac, kdf, keys, gcm, wrap: C.wrap, u16, u32 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Dot1xMacsecCrypto = api;
})(typeof self !== 'undefined' ? self : this);
