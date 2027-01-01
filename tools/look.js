#!/usr/bin/env node
/* Builds one chapter by itself, uses every control in a real browser and reports what broke.
     node tools/look.js NAME --out DIR [--only FIGURE] [--quick]
   Prints script errors, sideways overflow, empty figures and every narration sentence, by figure.
   Saves a picture of each figure (wide light, 390 px dark) and of the whole page. --quick skips the walk through the controls. */
const { chromium } = require('playwright'), { execFileSync } = require('node:child_process'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const args = process.argv.slice(2), opt = k => { const i = args.indexOf('--' + k); return i < 0 ? null : args[i + 1]; };
const name = args[0], out = path.resolve(opt('out') || '.'), one = opt('only'), quick = args.includes('--quick'), root = path.join(__dirname, '..');
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', [path.join(root, 'build.py'), '--only', name, '--out', path.join(out, 'site')], { stdio: 'inherit' });
const kind = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => { const f = path.join(out, 'site', path.basename(path.dirname(q.url)) === '' ? q.url : q.url); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': kind[path.extname(f)] || 'text/plain' }); r.end(e ? '' : d); }); });
let bad = 0; const fail = (...x) => { bad++; console.log('PROBLEM', ...x); };
server.listen(0, async () => {
  const url = `http://localhost:${server.address().port}/${name}.html`, b = await chromium.launch();
  const open = async (w, colorScheme, tag) => { const p = await b.newPage({ viewport: { width: w, height: 900 }, colorScheme }); p.on('pageerror', e => fail(tag, e.message)); p.on('console', m => { if (m.type() === 'warning') fail(tag, m.text()); }); await p.goto(url); await p.waitForTimeout(400); return p; };
  try {
    await Promise.all([[1280, 'light'], [720, 'light'], [390, 'dark'], [360, 'dark']].map(async ([w, c]) => {
      const p = await open(w, c, w), sw = await p.evaluate(() => document.documentElement.scrollWidth); if (sw > w) fail(w, 'page is', sw, 'px wide');
      const off = await p.evaluate(() => [...document.querySelectorAll('.stage svg')].flatMap(s => { const R = s.getBoundingClientRect(); return [...s.querySelectorAll('text')].filter(t => t.textContent && (t.getBoundingClientRect().left < R.left - 1 || t.getBoundingClientRect().right > R.right + 1)).map(t => s.closest('.body').id + ': ' + t.textContent); }));
      if (off.length) fail(w, 'text cut off at the edge of the diagram:', off.join(' | '));
      if (w === 1280 || w === 390) { for (const f of await p.locator('figure').all()) { const id = await f.locator('.body').getAttribute('id'); if (one && id !== one) continue; if (!(await f.locator('.stage svg').count())) { fail('figure', id, 'is empty'); continue; } await f.screenshot({ path: path.join(out, `${id}-${w}.png`) }); }
        if (!one) await p.screenshot({ path: path.join(out, `page-${w}.png`), fullPage: true }); }
      await p.close();
    }));
    if (!quick) {
      const p = await open(1280, 'light', 'controls');
      for (const f of await p.locator('figure').all()) {
        const id = await f.locator('.body').getAttribute('id'); if (one && id !== one) continue;
        const said = new Set(), walk = async () => (await p.evaluate(i => { const r = document.getElementById(i + '-scrub'), t = document.getElementById(i + '-say'), s = new Set(); if (!r) return ['no timeline']; for (let k = 0; k <= 40; k++) { r.value = (r.max * k) / 40; r.dispatchEvent(new Event('input')); s.add(t.textContent); } if (/undefined|NaN|\[object/.test(document.getElementById(i).textContent)) s.add('!! undefined, NaN or [object on screen'); return [...s]; }, id)).forEach(t => said.add(t));
        await walk();
        const press = async sel => { const n = await f.locator(sel).count(); for (let k = 0; k < n; k++) { await f.locator(sel).nth(k).evaluate(e => (e.matches('input') ? e.click() : e.dispatchEvent(new MouseEvent('click', { bubbles: true })))).catch(() => {}); await walk(); } };
        await press('.fighead input[type=radio]'); await press('.linkbox'); await press('.topo .node'); await press('.fighead button'); await press('.plist button');
        console.log(`\n## ${id}`); said.forEach(t => { if (t.startsWith('!!') || !t) fail(id, t || 'empty narration'); console.log('  ' + t); });
      }
    }
  } catch (e) { fail(e.message); }
  await b.close(); server.close(); console.log(`\n${bad} problems. Pictures in ${out}`); process.exitCode = bad ? 1 : 0;
});
