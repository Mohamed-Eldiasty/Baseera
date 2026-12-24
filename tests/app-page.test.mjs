// The modern platform lives in its own page (app.html), which the site's platform tab loads in a frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check } from '../scripts/check-syntax.mjs';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');

test('the site loads the modern platform from app.html, not from a copy kept inside index.html', () => {
  assert.equal(index.includes('id="dtp-src"'), false);
  assert.match(index, /fr\.src="\/app\.html"/);
  assert.match(app, /window\.DTP=\{setSource:/, 'the frame still offers the calls the site makes (source, theme, language, view)');
  assert.match(app, /var API='api\/fleet'/, 'live data still comes from /api/fleet, relative to the site root');
});

test('every script in the site parses (the same check CI runs)', async () => {
  assert.deepEqual(await check(), []);
});
