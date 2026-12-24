// Fails when any JavaScript in the site would not parse: every .js and .mjs file, every inline <script> in the
// HTML pages, and the scripts of the modern platform kept as base64 in index.html (#dtp-src). Nothing is run.
// Usage: node scripts/check-syntax.mjs   (exit code 1 and a list of files when something is broken)
import { readFile, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git']);

async function files(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await files(p, out); else out.push(p);
  }
  return out;
}

// Parses without running. Module syntax (import/export) is tried as a module.
function parse(code) {
  try { new vm.Script(code); return null; } catch (e) {
    if (/import|export|await/.test(e.message) || /^\s*(import|export)\s/m.test(code)) {
      try { new vm.SourceTextModule(code); return null; } catch (e2) { return e2.message; }
    }
    return e.message;
  }
}
const inlineScripts = html => [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .filter(m => !/\bsrc=/i.test(m[1] || '') && !/type=["']?(text\/plain|application\/(ld\+)?json|module)/i.test(m[1] || '')).map(m => m[2]);

export async function check(root = ROOT) {
  const bad = [];
  for (const f of await files(root)) {
    const rel = path.relative(root, f);
    if (/\.(m?js)$/.test(f)) {
      try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); }
      catch (e) { bad.push(`${rel}: ${String(e.stderr).split('\n').find(l => /Error/.test(l)) || 'does not parse'}`); }
    } else if (f.endsWith('.html')) {
      const html = await readFile(f, 'utf8');
      inlineScripts(html).forEach((s, i) => { const err = parse(s); if (err) bad.push(`${rel} inline script ${i + 1}: ${err}`); });
      const embedded = html.match(/<script[^>]*id="dtp-src"[^>]*>([\s\S]*?)<\/script>/);
      if (embedded) {
        let page;
        try { page = Buffer.from(embedded[1].replace(/\s+/g, ''), 'base64').toString('utf8'); } catch { bad.push(`${rel} #dtp-src: not base64`); continue; }
        if (!/<\/html>\s*$/i.test(page)) bad.push(`${rel} #dtp-src: the embedded page is cut short`);
        inlineScripts(page).forEach((s, i) => { const err = parse(s); if (err) bad.push(`${rel} #dtp-src script ${i + 1}: ${err}`); });
      }
    }
  }
  return bad;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const bad = await check();
  if (bad.length) { console.error('JavaScript that does not parse:\n' + bad.map(b => '  ' + b).join('\n')); process.exit(1); }
  console.log('All JavaScript parses.');
}
