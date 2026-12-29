const test = require('node:test'), assert = require('node:assert');
const M = require('../src/js/wsec.js'), P = require('../src/js/wsec-packets.js'), T = require('./tshark.js');
const SECRET = ['never', 'later', 'now'], AT = [undefined, { x: 49, y: 3 }, { x: 55, y: 1 }, { x: 30, y: 10 }];
const listens = []; for (const net in M.NETS) for (const secret of SECRET) for (const at of AT) listens.push({ net, secret, at, m: M.listen({ net, secret, at }) });
const near = (net, secret) => listens.find(x => x.net === net && x.secret === secret && !x.at).m, end = m => m.ev.at(-1).view;
const deauths = []; for (const net of ['off', 'optional', 'required']) for (const client of ['yes', 'no']) for (const event of ['forged', 'join', 'reboot']) deauths.push(M.deauth({ net, client, event }));
const mixes = []; for (const mode in M.MODE) for (const pmf of ['off', 'optional', 'required']) for (const td of ['off', 'on']) mixes.push(M.mix({ mode, pmf, td }));
const mix = (mode, pmf, td = 'off') => mixes.find(m => m.mode === mode && m.pmf === pmf && m.td === td);

test('only WPA2-Personal gives a listener something to check guesses against', () => {
  for (const s of SECRET) assert.ok(near('wpa2', s).both);
  assert.equal(end(near('wpa2', 'never')).guess, 'yes'); assert.equal(end(near('wpa3', 'never')).guess, 'no');
  for (const n of ['open', 'owe', 'ent']) assert.equal(end(near(n, 'never')).guess, 'none');
  const m = near('wpa2', 'never'), i = m.ev.findIndex(e => e.id === 'm2'); assert.equal(m.ev[i - 1].view.guess, 'notyet'); assert.equal(m.ev[i].view.guess, 'yes');
});
test('forward secrecy: a leak opens old WPA2 recordings and no others', () => {
  for (const net in M.NETS) for (const s of SECRET) assert.equal(end(near(net, s)).opens, net === 'open' || (net === 'wpa2' && s !== 'never'), net + s);
  const dns = (n, s) => near(n, s).ev.find(e => e.id === 'dns').view.content;
  assert.equal(dns('wpa2', 'now'), M.SITE); assert.equal(dns('wpa2', 'later'), 'sealed'); assert.equal(dns('wpa3', 'now'), 'sealed'); assert.equal(dns('open', 'never'), M.SITE);
});
test('a WPA2 recording needs both ends of the handshake', () => {
  const half = listens.filter(x => x.net === 'wpa2' && x.m.hears('AP1') !== x.m.hears('P')); assert.ok(half.length, 'some place hears only one side');
  for (const x of half) { assert.equal(end(x.m).opens, false); assert.equal(end(x.m).guess, 'notyet'); }
  for (const x of listens.filter(x => !x.m.hears('AP1') && !x.m.hears('P'))) assert.equal(end(x.m).any, false);
});
test('management frame protection', () => {
  for (const m of deauths) {
    assert.equal(m.on, m.net !== 'off' && m.can); assert.equal(m.refused, m.net === 'required' && !m.can);
    if (m.refused) { assert.ok(m.ev.every(e => e.state.Phone === 'Down')); continue; }
    if (m.event !== 'reboot') assert.equal(m.ev.some(e => e.state.Phone === 'Down'), !m.on, 'forged frames end only unprotected sessions');
    else { assert.equal(m.ev.at(-1).state.Phone, 'Up'); assert.equal(m.ev.some(e => /SA Query/.test(e.label)), m.on); }
  }
  assert.equal(M.tries, 5); assert.ok((M.tries - 1) * M.SAQ.retry <= M.SAQ.max && M.tries * M.SAQ.retry > M.SAQ.max);
});
test('who joins what', () => {
  const ok = m => Object.keys(m.res).filter(k => m.res[k].ok).join('');
  assert.equal(ok(mix('wpa2', 'off')), 'SPEN'); assert.equal(ok(mix('both', 'optional')), 'SPEN'); assert.equal(ok(mix('both', 'required')), 'PEN'); assert.equal(ok(mix('wpa3', 'required')), 'EN'); assert.equal(ok(mix('h2e', 'required')), 'N');
  for (const m of mixes) { assert.equal(m.ok, m.mode === 'wpa2' || m.pmf === 'required' || (m.mode === 'both' && m.pmf === 'optional')); for (const k in m.res) if (m.res[k].akm === 8) assert.ok(m.res[k].pmf, 'SAE always has protected management frames'); }
  assert.equal(mix('both', 'optional').res.P.akm, 2); assert.equal(mix('both', 'optional').res.P.pmf, true); assert.equal(mix('both', 'optional').res.S.pmf, false);
  assert.equal(mix('both', 'optional', 'off').ev.filter(e => e.fall).length, 2); assert.deepEqual(mix('both', 'optional', 'on').ev.filter(e => e.fall).map(e => e.client), ['E']);
});
test('narration is clean and short', () => { for (const m of [...listens.map(x => x.m), ...deauths, ...mixes]) for (const e of m.ev) { assert.ok(e.note.length > 20 && !/undefined|NaN|null|—/.test(e.note), e.note); assert.ok(e.note.split(/[.?] /).length <= 4, e.note); } });
test('Wireshark reads every frame', { skip: T.missing }, () => {
  const all = [];
  for (const x of listens.filter(x => !x.at && x.secret === 'never')) for (const e of x.m.ev) if (e.from) all.push(P.heard(x.m, e));
  for (const m of deauths) for (const e of m.ev) if (e.from) all.push(P.managed(m, e));
  for (const m of mixes) for (const e of m.ev) if (e.from) { all.push(P.mixed(m, e)); if (e.r) all.push(P.mixed(m, e, true)); }
  T.wellFormed(all); const text = T.judge(all, { link: 127, prefs: ['wlan.check_checksum:TRUE'] }), has = T.has(text);
  assert.equal((text.match(/FCS Status: Good/g) || []).length, all.length);
  has(/SAE/); has(/Opportunistic Wireless Encryption|OWE/i); has(/anonymous@example\.com/); has(/bank\.example/); has(/Reason code: .*0x0007/i); has(/Status code: .*0x001f/i); has(/Status code: .*0x001e/i); has(/1\.\. \.\.\.\. = Management Frame Protection Required/i); has(/Message number: 2/); has(/SAE Message Type: Commit/i); has(/SAE Message Type: Confirm/i); has(/Hash.to.element/i); has(/203\.0\.113\.80/);
});
