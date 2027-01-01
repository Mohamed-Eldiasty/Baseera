// The company's new name is Trackstations (Jan 1, 2027, his request): the old names Baseera / بصيرة and the
// two-word spelling chosen first are on no page,
// screen, file name or message people see. Code names stay as they are, because saved data and settings depend on them:
// BASEERA_* variables, window.Baseera*, BaseeraAssistant, the "Baseera Sans/Kufi/Logo" font names, hash prefixes,
// baseeraPlan, the backup tag app:'baseera' (old backups still restore), storage keys and tables. Comments are not shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const dir = d => { try { return readdirSync(new URL(d, root)).filter(f => /\.(js|mjs)$/.test(f)).map(f => d + f); } catch { return []; } };
const files = readdirSync(root).filter(f => /\.(html|webmanifest)$/.test(f) || /^(assistant|lead-form|sw)\.js$/.test(f))
  .concat(dir('assets/'), dir('api/'));

function codeLines(src) {
  const out = []; let block = false;
  src.split('\n').forEach((l, i) => {
    const was = block, o = /(^|[\s;{}>])\/\*/.exec(l);
    if (!block && o && !l.slice(o.index + o[0].length).includes('*/')) block = true;
    else if (block && l.includes('*/')) { block = false; return; }
    if (was || /^\s*(\/\/|\*|\/\*|<!--)/.test(l) || /^\s*import /.test(l)) return;
    l = l.replace(/\/\*.*?\*\//g, '');
    const c = /(?:^|(?<=[\s;{}),]))\/\/\s/.exec(l);
    out.push([i + 1, c && c.index > 0 ? l.slice(0, c.index) : l]);
  });
  return out;
}
const ALLOWED = /BASEERA_\w+|window\.Baseera\w*|BaseeraAssistant|__baseeraBot|["']Baseera (Sans|Kufi|Logo)["']|baseeraPlan|'baseera(-apikey|-share)?\||app:'baseera'|app!=='baseera'|baseera_test|baseera-store\.json|base64,[A-Za-z0-9+/=]+|w:\['بصيره'/g;

test('no page, screen, file name or message shows the old name', () => {
  const hits = [];
  for (const f of files) {
    let src; try { src = readFileSync(new URL(f, root), 'utf8'); } catch { continue; }
    for (const [n, l] of codeLines(src)) {
      const s = l.replace(ALLOWED, '');
      if (/baseera|بصير/i.test(s) || /Track\s+Station\b/.test(s)) hits.push(f + ':' + n + ': ' + s.trim().slice(0, 120));
    }
  }
  assert.deepEqual(hits, [], 'the old name shows in text people can see');
});

test('the new name is on the main pages, and the old backups still restore', () => {
  for (const f of ['index.html', 'app.html', 'platform.html', 'manifest.webmanifest']) {
    assert.match(readFileSync(new URL(f, root), 'utf8'), /Trackstations/, f);
  }
  const app = readFileSync(new URL('app.html', root), 'utf8');
  assert.match(app, /app:'baseera'/, 'backups keep their tag, so files saved before the new name still restore');
  assert.doesNotMatch(readFileSync(new URL('sw.js', root), 'utf8'), /'baseera-v\d/, 'a new cache name, so browsers fetch the renamed pages');
});
