// Item 6: Traccar alarm codes get an Arabic and an English name, in the alerts sent out (api/events-hook.js) and in the
// platform (app.html). One table, kept the same in both places. An unknown code is shown as it came, never guessed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { ALARMS, alarmName } from '../api/_alarms.js';
import { startTraccar, startBaseera } from './helpers.mjs';

const NEW = {
  accident: ['حادث', 'Accident'], tow: ['سحب المركبة', 'Towing'], idle: ['تشغيل المحرك دون حركة', 'Idling'],
  overspeed: ['سرعة زائدة', 'Overspeed'], vibration: ['اهتزاز', 'Vibration'], temperature: ['درجة حرارة خارج الحد', 'Temperature out of range'],
  lowPower: ['جهد كهرباء المركبة منخفض', 'Low vehicle power'], fault: ['عطل', 'Fault'], door: ['فتح الباب', 'Door opened']
};
for (const [code, [ar, en]] of Object.entries(NEW))
  test('alarm ' + code + ' has its Arabic and English name', () => {
    assert.equal(alarmName(code), ar); assert.equal(alarmName(code, 'en'), en);
  });

test('an unknown alarm shows its own code, and several alarms are all named', () => {
  assert.equal(alarmName('io999'), 'io999');
  assert.equal(alarmName('x'.repeat(60)).length, 40);
  assert.equal(alarmName('sos,powerCut'), 'استغاثة، فصل الكهرباء');
  assert.equal(alarmName('sos, unknownThing', 'en'), 'SOS, unknownThing');
  assert.equal(alarmName('toString'), 'toString', 'no names from the object prototype');
  assert.equal(alarmName(undefined), '');
});

const page = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const lit = page.match(/ ALARMS=(\{[^\n]*\});\n/)[1];
const fn = page.match(/\nfunction alarmName\(c\)\{[^\n]*\n/)[0];
test('the platform keeps the same table as the alerts', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInNewContext('(' + lit + ')'))), ALARMS);
  assert.doesNotMatch(page, /\bDALARM\b|\bATAL\b/, 'no second table left behind');
});
test('the platform names alarms in the language shown, and shows an unknown code as it came', () => {
  for (const lang of ['ar', 'en']) {
    const c = vm.createContext({ ALARMS: vm.runInNewContext('(' + lit + ')'), T: (a, e) => lang === 'ar' ? a : e });
    vm.runInContext(fn, c);
    assert.equal(c.alarmName('accident,tow'), lang === 'ar' ? 'حادث، سحب المركبة' : 'Accident, Towing');
    assert.equal(c.alarmName('io999'), 'io999');
  }
});

test('the alert that goes out names the alarm in Arabic', async t => {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, FORWARD_SECRET: 'fw', ALERT_WEBHOOK: 'http://127.0.0.1:' + traccar.port + '/hook' });
  t.after(() => { s.stop(); traccar.close(); });
  const send = alarm => s.call('/api/events-hook?secret=fw', { body: { event: { type: 'alarm', attributes: { alarm } }, device: { name: 'Truck A1' } } });
  await send('accident'); await send('io999'); await send('');
  assert.match(traccar.hooks[0].text, /إنذار: حادث/);
  assert.match(traccar.hooks[1].text, /إنذار: io999/);
  assert.match(traccar.hooks[2].text, /إنذار: غير محدد/);
});
