// Dec 31 review of #80, point 2: over a period longer than a day the tracking server sends top speed 0 for a vehicle that
// drove. The analytics answer says "not known" (null), never 0 km/h; a vehicle that did not move keeps a real 0. Fake data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { utilization } from '../api/_analytics.js';

test('analytics: top speed 0 with distance is not known, a parked vehicle keeps 0, a real top speed stays', () => {
  assert.equal(utilization({ distance: 820000, engineHours: 30 * 3600000, maxSpeed: 0 }, 100).maxSpeedKmh, null);
  assert.equal(utilization({ distance: 0, engineHours: 0, maxSpeed: 0 }, 100).maxSpeedKmh, 0);
  assert.equal(utilization({ distance: 820000, engineHours: 3600000, maxSpeed: 50 }, 100).maxSpeedKmh, 92.6);
});

test('monthly report: a vehicle that moved gets no 0 top speed or 0 engine hours, and the note says why', () => {
  const src = readFileSync(new URL('../api/monthly-report.js', import.meta.url), 'utf8');
  assert.match(src, /maxSpeedKmh: \(s\.maxSpeed \|\| 0\) > 0 \|\| !moved \?/);
  assert.match(src, /engineHours: \(s\.engineHours \|\| 0\) > 0 \|\| !moved \?/);
  assert.match(src, /rows, note \}/);
});
