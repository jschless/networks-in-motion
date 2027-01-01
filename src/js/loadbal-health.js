/* Health checks against what users get. Three servers behind a balancer, one database behind them. No drawing code.
   A check starts every INTER seconds. FALL failures in a row take a server out, RISE successes bring it back. These are HAProxy's defaults. */
(function (root) {
  const INTER = 2, FALL = 3, RISE = 2, FAULT = 3, FIXED = 19, END = 27, GAP = 0.5, WORK = 2.5, HANG = 5, S = ['S1', 'S2', 'S3'];
  const IP = { LB: '10.0.20.5', S1: '10.0.20.21', S2: '10.0.20.22', S3: '10.0.20.23' };
  const hurt = (fail, s) => fail === 'db' || s === 'S1';
  /* What a check finds: 'ok', or the reason in HAProxy's words. */
  function probe(check, fail, s, sick) {
    const pass = check === 'tcp' ? 'L4OK' : 'L7OK';
    if (!sick || !hurt(fail, s)) return { ok: true, code: pass };
    if (fail === 'process') return { ok: false, code: 'L4CON' };
    if (fail === 'power') return { ok: false, code: 'L4TOUT' };
    return check === 'deep' ? { ok: false, code: 'L7STS' } : { ok: true, code: pass };
  }
  /* What a user gets. kind: 'home' needs no database, 'cart' does. */
  function serve(fail, s, kind, sick) {
    if (!sick || !hurt(fail, s)) return 'ok';
    return fail === 'process' ? 'refused' : fail === 'power' ? 'hangs' : fail === 'app' ? '500' : kind === 'cart' ? '500' : 'ok';
  }
  function run(o) {
    const { fail, check, algo } = o, sickAt = t => t >= FAULT && t < FIXED, checks = [], seg = {}, last = {};
    for (const s of S) {
      let up = true, bad = 0, good = 0, t = 0; seg[s] = [{ a: 0, up: true }];
      if (check === 'none') continue;
      while (t < END) {
        const r = probe(check, fail, s, sickAt(t)), done = r.code === 'L4TOUT' ? t + INTER : t;
        if (r.ok) { bad = 0; good++; } else { good = 0; bad++; }
        const c = { s, t, done, ...r, count: r.ok ? good : bad };
        if (up && bad >= FALL) { up = false; c.turn = 'down'; seg[s].push({ a: done, up }); } else if (!up && good >= RISE) { up = true; c.turn = 'up'; seg[s].push({ a: done, up }); }
        checks.push(c); t += INTER;
      }
    }
    const state = (s, t) => { let r; for (const x of seg[s]) if (x.a <= t + 1e-9) r = x; return r.up; };
    const reqs = []; let turn = 0;
    for (let n = 0, t = 0.25; t < END; n++, t += GAP) {
      const kind = n % 2 ? 'home' : 'cart', pool = S.filter(s => state(s, t)); let s = null, got = '503';
      if (pool.length) {
        const load = x => reqs.filter(r => r.s === x && r.until > t).length, least = Math.min(...pool.map(load));
        const fit = algo === 'rr' ? pool : pool.filter(x => load(x) === least);
        do { s = S[turn % 3]; turn++; } while (!fit.includes(s));
        got = serve(fail, s, kind, sickAt(t));
      }
      reqs.push({ n, t, kind, s, got, until: t + (got === 'ok' ? WORK : got === 'hangs' ? HANG : 0) });
    }
    checks.sort((a, b) => a.done - b.done || S.indexOf(a.s) - S.indexOf(b.s));
    const errors = (a = 0, b = END) => reqs.filter(r => r.t >= a && r.t < b && r.got !== 'ok').length, count = (a, b) => reqs.filter(r => r.t >= a && r.t < b).length;
    const down = (seg.S1.find(x => !x.up) || {}).a, up = (seg.S1.find((x, i) => i && x.up) || {}).a;
    /* Story */
    const notes = [], say = (t, text) => notes.push({ t, text }), pct = (a, b) => `${errors(a, b)} of ${count(a, b)}`, share = Math.round(100 * reqs.filter(r => r.t > 6 && r.t < FIXED && r.s === 'S1').length / count(6, FIXED));
    const part = algo === 'rr' ? 'a third' : share + '%', C = { none: 'The balancer doesn’t check its servers at all.', tcp: 'Every 2 seconds the balancer opens a TCP connection to each server. If that works, the server counts as healthy.', page: 'Every 2 seconds the balancer asks each server for /health.html, a small file on the web server’s disk.', deep: 'Every 2 seconds the balancer asks each server for /ready. The application answers that itself, after a test query to the database.' }[check];
    say(0, `${C} Users send two requests a second, and every second one needs the database.`);
    say(FAULT, { process: 'The web server on S1 stops. Port 80 is closed, and S1 answers every SYN with a RST.', power: 'S1 loses power. Nothing answers on its address anymore.', app: 'The application on S1 breaks. Its web server still runs, still accepts connections, and now answers every page with error 500.', db: 'The database stops. All three servers are fine, but every page that needs data ends in error 500. The home page still works.' }[fail]);
    if (check === 'none') {
      say(6, fail === 'db' ? 'Half of all requests fail. The balancer could do nothing about it even if it knew.' : `The balancer keeps S1 in the pool and sends it ${part} of the requests. ${fail === 'power' ? 'Those users wait and see nothing.' : 'Each of them fails.'} Nothing will change until somebody notices.`);
      if (algo === 'lc' && fail !== 'db') say(12, lc());
      say(FIXED, 'The fault is repaired, and the errors stop at once. No log on the balancer ever said that something was wrong.');
    } else if (down === undefined) {
      say(4, { tcp: `The next check opens a connection to S1, and the operating system completes the handshake. The balancer writes down “healthy”. It tested the port, not the ${fail === 'db' ? 'service' : 'application'}.`, page: 'The next check asks for /health.html and gets it, with code 200. A file on disk says nothing about the application or its database.' }[check]);
      say(8, fail === 'db' ? 'All servers stay in the pool, and here that is right. The home page still works for everybody. An alarm on the error rate has to find this fault, not the balancer.' : `The third check passes as well. S1 stays in the pool, gets ${part} of the requests and fails all of them. The dashboard is green.`);
      if (algo === 'lc' && fail !== 'db') say(12, lc());
      say(FIXED, `The fault is repaired. ${pct(FAULT, FIXED)} requests failed since it began, and the balancer never noticed.`);
    } else {
      say(4, fail === 'power' ? 'The next check gets no answer at all. The balancer has to wait 2 seconds before it can call that a failure, so each check takes longer.' : `The next check fails: ${fail === 'process' ? 'connection refused' : 'code 500, where 200 was expected'}. One failure proves little, so ${fail === 'db' ? 'every server' : 'S1'} stays in for now. Requests keep going there.`);
      if (fail === 'db') { say(down, 'Third failure in a row, on all three servers at once. The balancer takes all of them out, and now even the home page gets error 503. The check turned half an outage into a whole one.'); say(12, 'Every server told the truth about the same shared database, so they all failed together. A check should ask “would another server do better?”. Here the answer is no.'); }
      else { say(down, `Third failure in a row, ${down - FAULT} seconds after the fault. The balancer takes S1 out of the pool. ${pct(FAULT, down)} requests failed in the meantime.`); say(down + 2.5, `S2 and S3 now carry everything, half again as much as before. ${check === 'deep' ? '' : 'This check can see this fault. Try one where the port stays open.'}`.trim()); }
      say(FIXED, fail === 'db' ? 'The database is back. The pool is still empty, because no server has passed a check yet.' : 'S1 is repaired. The balancer doesn’t use it yet: one good answer proves as little as one bad one.');
      say(up, `Second good check in a row. ${fail === 'db' ? 'All servers return at the same moment.' : 'S1 is back in the pool.'} A server with empty caches may now drown in new requests, which is why many balancers can raise its share slowly.`);
    }
    say(END - 1.5, `In total, ${errors()} of ${reqs.length} requests failed. ${down === undefined ? (fail === 'db' ? 'A check through to the database would have made it worse.' : 'Choose the check that runs the application and compare.') : fail === 'db' ? 'Compare it with a check that leaves the database out.' : 'The time between fault and removal is the price of waiting for three failures.'}`);
    function lc() { return fail === 'power' ? `Least connections helps a little here. Requests to S1 hang, so S1 looks busy, and it gets ${share}% of the requests, not a third.` : `Least connections makes it worse. S1 fails in an instant, so it always has the fewest open connections and looks like the best choice. It now gets ${share}% of all requests.`; }
    notes.sort((a, b) => a.t - b.t);
    return { o, checks, reqs, seg, state, errors, count, down, up, notes, share, note: t => [...notes].reverse().find(n => n.t <= t + 1e-6).text, lastCheck: (s, t) => [...checks].reverse().find(c => c.s === s && c.done <= t + 1e-6), sick: sickAt };
  }
  const api = { INTER, FALL, RISE, FAULT, FIXED, END, GAP, S, IP, run, probe, serve };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LoadbalHealth = api;
})(typeof self !== 'undefined' ? self : this);
