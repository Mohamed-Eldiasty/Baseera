// The tracking server's engine is not named on any screen or in any error message (Dec 30, his request).
// Code names (traccarId, TRACCAR_* variables, the /api/traccar path) and code comments are not text people see.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const files = ['app.html', 'index.html', 'platform.html', 'devices.html', 'status.html', 'support.html', 'pricing.html', 'privacy.html']
  .concat(readdirSync(new URL('assets/', root)).filter(f => f.endsWith('.js')).map(f => 'assets/' + f))
  .concat(readdirSync(new URL('api/', root)).filter(f => f.endsWith('.js')).map(f => 'api/' + f));

// Lines of code with comments taken out: whole comment lines, /* */ blocks and a trailing // comment.
function codeLines(src) {
  const out = []; let block = false;
  src.split('\n').forEach((l, i) => {
    const was = block, o = /(^|[\s;{}])\/\*/.exec(l);
    if (!block && o && !l.slice(o.index + o[0].length).includes('*/')) block = true;
    else if (block && l.includes('*/')) { block = false; return; }
    if (was || /^\s*(\/\/|\*|\/\*)/.test(l) || /console\.(error|log|warn)|^\s*import /.test(l)) return;
    const c = /(?:^|(?<=[\s;{}),]))\/\/\s/.exec(l);
    out.push([i + 1, c && c.index > 0 ? l.slice(0, c.index) : l]);
  });
  return out;
}

test('no page, screen or error message names Traccar', () => {
  const hits = [];
  for (const f of files) {
    let src; try { src = readFileSync(new URL(f, root), 'utf8'); } catch { continue; }
    for (const [n, l] of codeLines(src)) {
      if (/\bTraccar\b|TRACCAR_URL is not configured|'traccar-/.test(l)) hits.push(f + ':' + n + ': ' + l.trim().slice(0, 120));
    }
  }
  assert.deepEqual(hits, [], 'the name shows in text people can see');
});

test('the sign-in screen still tells a server that is not set up from a wrong password', () => {
  const app = readFileSync(new URL('assets/platform-app.js', root), 'utf8');
  assert.match(app, /\/not configured\|503\/\.test\(err\.message\)/);
  for (const f of ['api/traccar.js', 'api/registry.js', 'api/vehicles.js']) {
    assert.match(readFileSync(new URL(f, root), 'utf8'), /The tracking server is not configured/);
  }
});
