// Every alarm name the receiver can raise has an Arabic and an English name in the platform's table (api/_alarms.js,
// the same table as app.html's ALARMS). tests/receiver-alarms.json lists those names. The receiver's own code is not
// in this repository; where it is at hand, set RECEIVER_BUILD to its build folder (the one holding protocols/ and
// server.patch) and this test reads the decoders itself, so a name added there and missing here fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ALARMS, ALARM_INFO, alarmName } from '../api/_alarms.js';

const LIST = JSON.parse(readFileSync(new URL('./receiver-alarms.json', import.meta.url), 'utf8'));

test('every alarm name the receiver raises has an Arabic and an English name', () => {
  const missing = [...Object.values(LIST.constants), ...LIST.names].filter(n => !Object.hasOwn(ALARMS, n));
  assert.deepEqual(missing, [], 'names the receiver raises with no Arabic and English name');
  for (const n of LIST.names) {
    const [ar, en] = ALARMS[n];
    assert.match(ar, /[\u0600-\u06FF]/, n + ' has Arabic');
    assert.match(en, /^[A-Z][A-Za-z0-9' ]+$/, n + ' has English');
  }
});

test('the camera alarms read as names, and a name the table lacks still shows as it came', () => {
  assert.equal(alarmName('yawning,eyeClosure'), 'تثاؤب، إغلاق العينين');
  assert.equal(alarmName('phoneUse', 'en'), 'Phone use while driving');
  assert.equal(alarmName('someNewCameraAlarm'), 'someNewCameraAlarm');
  for (const n of ALARM_INFO) assert.ok(Object.hasOwn(ALARMS, n), n + ' is in the table');
  assert.ok(!ALARM_INFO.includes('yawning') && ALARM_INFO.includes('seatbeltBuckled'));
});

// What the receiver's decoders raise: addAlarm("x"), addAlarm(c ? "x" : ...), Map.entry(n, "x") in an alarm map,
// "-> x" inside a decode...Alarm function, KEY_ALARM, "x,y", and Position.ALARM_* constants.
function scan(dir) {
  const texts = [];
  const walk = d => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.java') && !f.includes('Test')) texts.push(readFileSync(p, 'latin1'));
      else if (f.endsWith('.patch')) {
        // only what our patches add, and not their tests
        const files = readFileSync(p, 'latin1').split(/^diff --git /m).filter(s => !/^\S*Test\.java/.test(s));
        texts.push(files.map(s => s.split('\n').filter(l => l.startsWith('+') && !l.startsWith('+++')).map(l => l.slice(1)).join('\n')).join('\n'));
      }
    }
  };
  walk(dir);
  const names = new Set(), constants = new Set();
  for (const t of texts) {
    for (const m of t.matchAll(/addAlarm\(\s*"([A-Za-z][A-Za-z0-9]*)"/g)) names.add(m[1]);
    for (const m of t.matchAll(/addAlarm\([^;]*?\?\s*"([A-Za-z][A-Za-z0-9]*)"/g)) names.add(m[1]);
    for (const m of t.matchAll(/KEY_ALARM,\s*"([A-Za-z0-9,]+)"/g)) m[1].split(',').forEach(n => names.add(n));
    for (const m of t.matchAll(/Position\.(ALARM_[A-Z_]+)/g)) constants.add(m[1]);
    for (const m of t.matchAll(/Map<Integer, String> \w*ALARM\w* = Map\.ofEntries\(([\s\S]*?)\);/g))
      for (const e of m[1].matchAll(/Map\.entry\([^,]+,\s*"([A-Za-z][A-Za-z0-9]*)"\)/g)) names.add(e[1]);
    for (const m of t.matchAll(/String\s+decode\w*Alarm\w*\([^)]*\)\s*\{/g)) {
      let depth = 0, i = m.index + m[0].length - 1;
      for (; i < t.length; i++) { if (t[i] === '{') depth++; else if (t[i] === '}' && --depth === 0) break; }
      for (const e of t.slice(m.index, i).matchAll(/->\s*"([A-Za-z][A-Za-z0-9]*)"/g)) names.add(e[1]);
    }
  }
  return { names, constants };
}

const BUILD = process.env.RECEIVER_BUILD;
test('the list matches what the receiver\'s decoders raise', { skip: !(BUILD && existsSync(BUILD)) && 'RECEIVER_BUILD not set' }, () => {
  const { names, constants } = scan(BUILD);
  const unknownConstants = [...constants].filter(c => !Object.hasOwn(LIST.constants, c));
  assert.deepEqual(unknownConstants, [], 'Position.ALARM_* constants missing from tests/receiver-alarms.json');
  const notListed = [...names].filter(n => !LIST.names.includes(n) && !Object.values(LIST.constants).includes(n));
  assert.deepEqual(notListed, [], 'names the receiver raises that tests/receiver-alarms.json lacks');
  const gone = LIST.names.filter(n => !names.has(n));
  assert.deepEqual(gone, [], 'names in tests/receiver-alarms.json that the receiver no longer raises');
});
